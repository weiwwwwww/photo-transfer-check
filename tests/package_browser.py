"""Run the browser suite on files extracted from both local candidate Debs."""
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "packaging"))
import build


def verify(arch):
    pkg = ROOT / "packaging" / "dist" / "CANDIDATE" / f"{build.APP}_{arch}.deb"
    blob = pkg.read_bytes()
    if blob != build.package(arch):
        raise ValueError(f"Candidate is not from this source tree: {arch}")
    build.inspect(blob, arch)
    prefix = build.PREFIX + "bin/"
    contents = build.unpack(build.members(blob)[1], {prefix + "server.py"})
    assets = ["server.py"] + ["web/" + f for f in build.ASSETS]
    with TemporaryDirectory(prefix="ptc-qa-") as tmp:
        # Only materialise the static files and Python entry point. No Deb hooks.
        for name in assets:
            path = Path(tmp) / name
            path.parent.mkdir(exist_ok=True, parents=True)
            path.write_bytes(contents[prefix + name])
        print(f"{arch}: checking {len(assets)} files in a temporary folder", flush=True)
        env = dict(os.environ, APP_DIR=tmp, PYTHON=sys.executable)
        env.pop("STANDALONE", None)
        subprocess.run(["node", str(ROOT / "tests" / "browser.cjs")], check=True, env=env)


if __name__ == "__main__":
    for architecture in build.ARCHES:
        verify(architecture)
