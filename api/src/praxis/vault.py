"""Encryption of the secrets users type in Settings, before they reach the database.

The database is copied to Google Drive every night: a password must not be readable there.
The key is derived from PRAXIS_SESSION_SECRET, which is not in the backups; once that
secret changes, what was encrypted has to be typed again.
"""

import base64
import json
from typing import Any

from cryptography.fernet import Fernet, InvalidToken
from cryptography.hazmat.primitives.hashes import SHA256
from cryptography.hazmat.primitives.kdf.hkdf import HKDF


class Vault:
    def __init__(self, secret: str):
        key = HKDF(SHA256(), length=32, salt=None, info=b"praxis user secrets")
        self._fernet = Fernet(base64.urlsafe_b64encode(key.derive(secret.encode())))

    def seal(self, content: dict[str, Any]) -> str:
        return self._fernet.encrypt(json.dumps(content).encode()).decode()

    def open(self, sealed: str) -> dict[str, Any] | None:
        """None when it was sealed with another secret."""
        try:
            content: dict[str, Any] = json.loads(self._fernet.decrypt(sealed))
        except InvalidToken:
            return None
        return content
