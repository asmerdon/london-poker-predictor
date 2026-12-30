"""The private data (league tables with names), encrypted, so the weekly
GitHub Actions update can build on last week's data without it ever being
public. Stored on the repo's `data` branch, replaced each run.

    python -m poker vault pack vault.json      # data/processed/*.csv -> encrypted file
    python -m poker vault unpack vault.json    # and back
"""
from __future__ import annotations

import io
import json
import tarfile
from pathlib import Path

from . import config, crypto

FILES = ["venues.csv", "standings.csv", "results.csv", "finals.csv"]


def _password() -> str:
    pw = crypto.players_password()
    if not pw:
        raise SystemExit("Needs the password: $PLAYERS_PASSWORD or .secrets/players_password")
    return pw


def pack(out: Path) -> None:
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz") as tar:
        for name in FILES:
            path = config.PROCESSED / name
            if path.exists():
                tar.add(path, arcname=name)
    out.write_text(json.dumps(crypto.encrypt(buf.getvalue(), _password())))
    print(f"Packed {', '.join(FILES)} -> {out} ({out.stat().st_size / 1e6:.1f} MB, encrypted)")


def unpack(src: Path) -> None:
    data = crypto.decrypt(json.loads(src.read_text()), _password())
    config.PROCESSED.mkdir(parents=True, exist_ok=True)
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tar:
        for m in tar.getmembers():
            if m.name in FILES and m.isfile():
                (config.PROCESSED / m.name).write_bytes(tar.extractfile(m).read())
    print(f"Unpacked {src} -> {config.PROCESSED}")
