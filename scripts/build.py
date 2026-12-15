"""Package the same Lambda sources and Vite assets for AWS and AWS Emulator."""

import argparse
import shutil
import subprocess
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "web"
SOURCE = ROOT / "cmd/lambda"


def add(archive, path, name):
    info = ZipInfo(name)
    info.create_system = 3
    info.external_attr = 0o644 << 16
    archive.writestr(info, path.read_bytes(), compress_type=ZIP_DEFLATED)


def build(out):
    out.mkdir(exist_ok=True)
    subprocess.run(["npm", "run", "build"], cwd=WEB, check=True)
    site = out / "site"
    if site.exists():
        shutil.rmtree(site)
    shutil.copytree(WEB / "dist", site)
    for name in ("api", "ingest", "aggregate"):
        with ZipFile(out / f"{name}.zip", "w") as archive:
            for module in (name, "storage"):
                add(archive, SOURCE / f"{module}.py", f"{module}.py")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=ROOT / "bin")
    build(parser.parse_args().out)
