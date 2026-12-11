"""Envelope encryption for published snapshots (login-protected static hosting).

The snapshot is encrypted once with a random 256-bit Data Encryption Key (DEK):

    file = iv (12 bytes) || AES-256-GCM(DEK, iv, gzip(JSON bundle))

Then the DEK is wrapped once per authorized user using a Key Encryption Key (KEK)
derived from their credentials (WebCrypto, see frontend/src/lib/auth/crypto.ts):

    KEK        = PBKDF2-HMAC-SHA256("<username>:<password>", user_salt, iterations) -> 256 bits
    wrappedKey = iv (12 bytes) || AES-256-GCM(KEK, iv, DEK)

Each user gets a random 16-byte salt, and usernames are never published in meta.json
(only a truncated SHA-256 tag `id` for O(1) lookup). Revoking a user is as simple as
removing them from the user list on the next publish.
"""
from __future__ import annotations

import base64
import gzip
import hashlib
import json
import os
from collections.abc import Sequence

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

ITERATIONS = 600_000  # OWASP 2023+ guidance for PBKDF2-HMAC-SHA256


def derive_key(username: str, password: str, salt: bytes, iterations: int = ITERATIONS) -> bytes:
    return hashlib.pbkdf2_hmac("sha256", f"{username}:{password}".encode(), salt, iterations, dklen=32)


def user_tag(username: str) -> str:
    """Non-reversible 16-hex-char tag for O(1) envelope lookup without publishing usernames."""
    return hashlib.sha256(username.encode()).hexdigest()[:16]


def wrap_dek(dek: bytes, username: str, password: str, iterations: int = ITERATIONS) -> dict:
    salt = os.urandom(16)
    kek = derive_key(username, password, salt, iterations)
    iv = os.urandom(12)
    wrapped = iv + AESGCM(kek).encrypt(iv, dek, None)
    return {
        "id": user_tag(username),
        "salt": base64.b64encode(salt).decode(),
        "wrappedKey": base64.b64encode(wrapped).decode(),
    }


def encrypt_bundle(
    bundle: dict,
    users: Sequence[tuple[str, str]] | str,
    password: str | None = None,
) -> tuple[bytes, dict]:
    """Encrypts `bundle` with a random DEK and wraps it for each `(username, password)`.

    Also accepts `(bundle, username, password)` for single-user convenience.
    Returns `(ciphertext_bytes, public_kdf_and_envelopes)`.
    """
    if isinstance(users, str):
        if password is None:
            raise ValueError("password is required when passing a single username")
        user_list: list[tuple[str, str]] = [(users, password)]
    else:
        user_list = list(users)
    if not user_list:
        raise ValueError("at least one user is required")

    dek = os.urandom(32)
    iv = os.urandom(12)
    plaintext = gzip.compress(json.dumps(bundle, separators=(",", ":"), ensure_ascii=False).encode(), mtime=0)
    blob = iv + AESGCM(dek).encrypt(iv, plaintext, None)

    envelopes = [wrap_dek(dek, u, p, ITERATIONS) for u, p in user_list]
    meta_crypto = {
        "kdf": {"name": "PBKDF2", "hash": "SHA-256", "iterations": ITERATIONS},
        "envelopes": envelopes,
    }
    return blob, meta_crypto


def decrypt_bundle(blob: bytes, username: str, password: str, meta_crypto: dict) -> dict:
    """Mirror of the browser's envelope decryption, used by tests."""
    tag = user_tag(username)
    kdf = meta_crypto["kdf"]
    env = next((e for e in meta_crypto["envelopes"] if e["id"] == tag), None)
    if env is None:
        raise ValueError("Invalid username or password")
    kek = derive_key(username, password, base64.b64decode(env["salt"]), kdf["iterations"])
    wrapped = base64.b64decode(env["wrappedKey"])
    dek = AESGCM(kek).decrypt(wrapped[:12], wrapped[12:], None)
    plaintext = AESGCM(dek).decrypt(blob[:12], blob[12:], None)
    return json.loads(gzip.decompress(plaintext))
