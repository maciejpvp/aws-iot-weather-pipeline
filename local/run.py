"""Apply the shared Terraform resources to a dedicated running AWS Emulator."""
import json
import os
import re
import secrets
import ssl
import subprocess
import time
from pathlib import Path
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
INFRA = ROOT / "infra"


def environment(home):
    # Only use a fresh emulator home, never AWS profiles or the real TF workspace.
    config = next((home / ".aws/emulator").glob("*/config"))
    folder = config.parent
    endpoint = f"https://127.0.0.1:{int(folder.name)}"
    return dict(PATH=os.environ["PATH"], HOME=str(home), AWS_EC2_METADATA_DISABLED="true",
                CHECKPOINT_DISABLE="1", AWS_REGION="eu-central-1", AWS_DEFAULT_REGION="eu-central-1", AWS_PAGER="",
                AWS_CONFIG_FILE=str(config), AWS_CA_BUNDLE=str(folder/"ca.pem"),
                AWS_SHARED_CREDENTIALS_FILE=str(folder/"emulator_credentials"), AWS_ENDPOINT_URL=endpoint)


def wait_for_emulator(home):
    for _ in range(150):
        try:
            env = environment(home)
            if all(Path(env[k]).is_file() for k in ("AWS_CA_BUNDLE", "AWS_SHARED_CREDENTIALS_FILE")):
                break
        except StopIteration:
            pass
        time.sleep(.1)
    else:
        raise RuntimeError("Missing emulator configuration. Check emulator.log")
    return env


def terraform_root(home):
    work = home / "infra"
    work.mkdir(exist_ok=True)
    # New AWS-only resources and backends must never enter the emulator by default.
    shared = ("main.tf", "versions.tf", "variables.tf", "iot.tf", "firehose.tf",
              "storage.tf", "glue.tf", "athena.tf", "current.sql", "dynamodb.tf", "observability.tf",
              "api.tf", "map.tf", "routing.tf", "website.tf")
    for name in shared:
        (work / name).symlink_to(INFRA / name)
    for name, source in (("providers.tf", "providers.tf"), ("archive.tf", "routing.tf"),
                         ("override.tf", "emulator.tf")):
        (work / name).symlink_to(ROOT / "local" / source)
    (work/".terraform.lock.hcl").write_bytes((INFRA/".terraform.lock.hcl").read_bytes())
    return work


def deploy(home, devices=None, native=False, plan_only=False):
    env = wait_for_emulator(home)
    work = terraform_root(home)

    def aws(*args):
        return json.loads(subprocess.check_output(
            ["aws", "--endpoint-url", env["AWS_ENDPOINT_URL"], "--output", "json", *args], env=env))

    if aws("sts", "get-caller-identity")["Account"] != "000000000000":
        raise RuntimeError("Unexpected emulator account")

    def certificate(name):
        arn = home/f"{name}.arn"
        if not arn.exists():
            arn.write_text(aws("iot", "create-keys-and-certificate", "--set-as-active",
                               "--certificate-pem-outfile", home/f"{name}.crt",
                               "--private-key-outfile", home/f"{name}.key", "--query", "certificateArn"))
        return arn.read_text()

    inputs = dict(port=int(Path(env["AWS_CONFIG_FILE"]).parent.name), relay=not native,
                  alert_email="local@example.invalid")
    if devices:
        inputs["stations"] = {sid: dict(city=city, certificate_arn=certificate(sid))
                              for sid, city in devices.items()}
    else:
        inputs["gateway_certificate"] = certificate("fleet")
    (work/"terraform.tfvars.json").write_text(json.dumps(inputs))
    print("Planning Terraform for" if plan_only else "Applying Terraform to", env["AWS_ENDPOINT_URL"], flush=True)
    cache = INFRA/".terraform/providers"
    with (home/"terraform.log").open("w") as log:
        for command, *args in [
            ["init", "-lockfile=readonly", *([f"-plugin-dir={cache}"] if cache.exists() else [])],
            ["validate"], ["plan", "-out=local.tfplan"],
        ]:
            subprocess.run(["terraform", command, "-no-color", *args], env=env, cwd=work, stdout=log, check=True)
        if plan_only:
            print("Emulator plan succeeded. No resources applied.")
            return
        subprocess.run(["terraform", "apply", "-no-color", "local.tfplan"], env=env, cwd=work,
                       stdout=log, check=True)
    outputs = {k: v["value"] for k, v in json.loads(subprocess.check_output(
        ["terraform", "output", "-json"], cwd=work, env=env)).items()}
    if not re.fullmatch(r"127\.0\.0\.1:[0-9]+", outputs["mqtt_endpoint"]):
        raise RuntimeError("Expected a loopback MQTT broker")
    if not re.fullmatch(r"https://127\.0\.0\.1:[0-9]+", outputs["website_url"]):
        raise RuntimeError("Expected a loopback CloudFront distribution")
    if not re.fullmatch(r"https://127\.0\.0\.1:[0-9]+/_aws/execute-api/[a-z0-9]+", outputs["api_url"]):
        raise RuntimeError("Expected a loopback API Gateway endpoint")
    (home / "outputs.json").write_text(json.dumps(outputs))
    return outputs


def sign_in(home, outputs):
    # Only the ephemeral emulator user signs in without a hosted UI.
    import boto3
    env = environment(home)
    os.environ.clear()
    os.environ.update(env)
    cognito = boto3.client("cognito-idp", endpoint_url=env["AWS_ENDPOINT_URL"])
    user = dict(UserPoolId=outputs["viewer_pool_id"], Username="viewer")
    password = secrets.token_urlsafe(24) + "aA1!"
    cognito.admin_create_user(**user, MessageAction="SUPPRESS")
    cognito.admin_set_user_password(**user, Password=password, Permanent=True)
    result = cognito.initiate_auth(ClientId=outputs["viewer_client_id"], AuthFlow="USER_PASSWORD_AUTH",
                                   AuthParameters={"USERNAME": user["Username"], "PASSWORD": password})
    token = result["AuthenticationResult"]["AccessToken"]
    (home / "access.token").write_text(token)
    return token


def get(home, outputs, path, token=None, *, direct=False):
    tls = ssl.create_default_context(cafile=environment(home)["AWS_CA_BUNDLE"])
    headers = {"X-Weather-Token": "Bearer " + token} if token else {}
    if path.startswith("/assets/"):
        # Vite emits crossorigin module and stylesheet tags, even on the same origin.
        headers["Origin"] = outputs["website_url"]
    request = Request(outputs["api_url" if direct else "website_url"] + path, headers=headers)
    with urlopen(request, context=tls, timeout=15) as result:
        return result.read()


if __name__ == "__main__":
    import sys
    session = Path(sys.argv[1]).resolve()
    sign_in(session, json.loads((session / "outputs.json").read_text()))
