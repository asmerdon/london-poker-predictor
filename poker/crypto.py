"""Password encryption for the player names shipped with the public site.

AES-256-GCM with a PBKDF2-SHA256 key: the same scheme the app's WebCrypto code
reverses, so the browser can decrypt with the password. The public repo and
site only ever carry ciphertext.
"""
from __future__ import annotations

import base64
import json
import os
from pathlib import Path

from . import config

PASSWORD_FILE = config.ROOT / ".secrets" / "players_password"
KDF_ITERATIONS = 310_000


def players_password() -> str | None:
    """From $PLAYERS_PASSWORD, else .secrets/players_password (gitignored)."""
    pw = os.environ.get("PLAYERS_PASSWORD") or (PASSWORD_FILE.read_text().strip() if PASSWORD_FILE.exists() else "")
    return pw or None


def encrypt(plaintext: bytes, password: str) -> dict:
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

    salt, iv = os.urandom(16), os.urandom(12)
    key = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt, iterations=KDF_ITERATIONS).derive(password.encode())
    b64 = lambda b: base64.b64encode(b).decode()
    return {"v": 2, "kdf": "PBKDF2-SHA256", "iter": KDF_ITERATIONS, "salt": b64(salt), "iv": b64(iv),
            "ct": b64(AESGCM(key).encrypt(iv, plaintext, None))}


def decrypt(blob: dict, password: str) -> bytes:
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

    salt, iv, ct = (base64.b64decode(blob[k]) for k in ("salt", "iv", "ct"))
    key = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt, iterations=blob["iter"]).derive(password.encode())
    return AESGCM(key).decrypt(iv, ct, None)


def write_names(names: list[str], out: Path) -> None:
    """names[i] is the name of anonymous player i in games.json."""
    password = players_password()
    if not password:
        print(f"No {PASSWORD_FILE.relative_to(config.ROOT)} or $PLAYERS_PASSWORD: skipping player names.")
        return
    payload = json.dumps({"names": names}, ensure_ascii=False, separators=(",", ":")).encode()
    out.write_text("window.PLAYERS_ENC = " + json.dumps(encrypt(payload, password)) + ";\n", encoding="utf-8")
    print(f"  {len(names):,} names -> {out.name} (encrypted)")
