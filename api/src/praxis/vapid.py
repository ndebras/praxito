"""`praxito-vapid`: prints a new pair of Web Push (VAPID) keys, to put in SOPS.

    uv run praxito-vapid

Both go into `deploy/secrets.<env>.env` (docs/notifications.md). Changing them later
makes every browser subscribe again.
"""

from cryptography.hazmat.primitives import serialization
from py_vapid import Vapid02
from py_vapid.utils import b64urlencode


def new_keys() -> tuple[str, str]:
    """The public key (for the browser) and the private key, base64url."""
    vapid = Vapid02()
    vapid.generate_keys()
    public = vapid.public_key.public_bytes(
        serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
    )
    private = vapid.private_key.private_numbers().private_value.to_bytes(32, "big")
    return b64urlencode(public), b64urlencode(private)


def main() -> None:
    public, private = new_keys()
    print(f"PRAXIS_VAPID_PUBLIC_KEY={public}")
    print(f"PRAXIS_VAPID_PRIVATE_KEY={private}")
