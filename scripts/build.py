"""Produce reproducible Linux/arm64 Lambda archives with an executable bootstrap."""
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "bin"
WEB = ROOT / "web"


def add(archive, path, name, mode):
    info = ZipInfo(name)
    info.create_system = 3
    info.external_attr = mode << 16
    archive.writestr(info, path.read_bytes(), compress_type=ZIP_DEFLATED)


def build():
    OUT.mkdir(exist_ok=True)
    subprocess.run(["npm", "run", "build"], cwd=WEB, check=True)
    env = dict(os.environ, GOOS="linux", GOARCH="arm64", CGO_ENABLED="0")
    with TemporaryDirectory() as tmp:
        binary = Path(tmp) / "bootstrap"
        for name in ("api", "ingest", "aggregate"):
            subprocess.run(["go", "build", "-trimpath", "-buildvcs=false", "-tags", "lambda.norpc",
                            "-ldflags=-s -w", "-o", binary, f"./cmd/lambda/{name}"],
                           cwd=ROOT, env=env, check=True)
            with ZipFile(OUT / f"{name}.zip", "w") as archive:
                add(archive, binary, "bootstrap", 0o755)
                if name == "api":
                    dist = WEB / "dist"
                    for file in sorted(dist.rglob("*")):
                        if file.is_file():
                            add(archive, file, "www/" + file.relative_to(dist).as_posix(), 0o644)


if __name__ == "__main__":
    build()
