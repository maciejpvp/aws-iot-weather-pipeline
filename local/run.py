"""Apply the shared Terraform resources to a dedicated running AWS Emulator."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time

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
              "storage.tf", "glue.tf", "athena.tf", "current.sql", "dynamodb.tf", "observability.tf")
    for folder, files in ((INFRA, shared), (ROOT / "local", ("providers.tf", "routing.tf"))):
        for name in files:
            if not (work / name).exists():
                (work / name).symlink_to(folder / name)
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
    (home/"outputs.json").write_text(json.dumps(outputs))
    return outputs


if __name__ == "__main__":
    home = Path(sys.argv[1]).resolve()
    if "--serve" in sys.argv:
        table = json.loads((home/"outputs.json").read_text())["map_table"]
        os.execve(home/"map", ["map", "-relay"], dict(environment(home), TABLE=table))
    deploy(home)
