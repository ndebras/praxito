#!/usr/bin/env python3
"""Gets the Google Drive refresh token used by the Praxis backups (docs/backups.md).

Run it once, on your own computer (Python 3.10+, no dependency):

    python3 deploy/google-drive-authorize.py ~/Downloads/client_secret_XXXX.json

The JSON file is the one downloaded when the OAuth client "Praxis backups" (type
"Desktop app") was created in the Google Cloud project "Praxis". The script opens
Google's consent page in the browser; sign in with the Google account whose Drive
receives the backups and allow access. It then prints the three lines to put in
`sops deploy/secrets.dev.env` and `sops deploy/secrets.prod.env`.

Scope: drive.file only. Praxis sees nothing in the Drive except the folders and
files it created itself.
"""

import base64
import hashlib
import http.server
import json
import secrets
import sys
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from pathlib import Path

AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"  # noqa: S105 - a URL
SCOPE = "https://www.googleapis.com/auth/drive.file"


def read_client(path: Path) -> tuple[str, str]:
    data = json.loads(path.read_text())
    client = data.get("installed")
    if client is None:
        sys.exit("This file is not a 'Desktop app' OAuth client (no 'installed' key).")
    return client["client_id"], client["client_secret"]


def callback_server(state: str) -> tuple[http.server.HTTPServer, dict[str, str]]:
    """Local server for Google's redirect; the dict fills in with its query."""
    result: dict[str, str] = {}

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            query = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            if query.get("state", [""])[0] != state:
                self.send_response(400)
                self.end_headers()
                return
            result.update({k: v[0] for k, v in query.items()})
            ok = "code" in query
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            message = (
                "Praxis: access granted. You can close this tab."
                if ok
                else f"Praxis: access refused ({result.get('error')})."
            )
            self.wfile.write(f"<p>{message}</p>".encode())

        def log_message(self, *args: object) -> None:
            pass

    server = http.server.HTTPServer(("127.0.0.1", 0), Handler)
    redirect_uri = f"http://127.0.0.1:{server.server_port}"
    result["redirect_uri"] = redirect_uri
    return server, result


def main() -> None:
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    client_id, client_secret = read_client(Path(sys.argv[1]).expanduser())

    state = secrets.token_urlsafe(16)
    verifier = secrets.token_urlsafe(64)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest())
    server, result = callback_server(state)
    redirect_uri = result["redirect_uri"]

    url = (
        AUTH_URL
        + "?"
        + urllib.parse.urlencode(
            {
                "client_id": client_id,
                "redirect_uri": redirect_uri,
                "response_type": "code",
                "scope": SCOPE,
                "access_type": "offline",
                "prompt": "consent",
                "state": state,
                "code_challenge": challenge.decode().rstrip("="),
                "code_challenge_method": "S256",
            }
        )
    )
    print("Opening Google's consent page. If no browser opens, visit:\n\n" + url + "\n")
    webbrowser.open(url)
    while "code" not in result and "error" not in result:
        server.handle_request()
    server.server_close()
    if "error" in result:
        sys.exit(f"Access refused: {result['error']}")

    body = urllib.parse.urlencode(
        {
            "grant_type": "authorization_code",
            "code": result["code"],
            "client_id": client_id,
            "client_secret": client_secret,
            "redirect_uri": redirect_uri,
            "code_verifier": verifier,
        }
    ).encode()
    try:
        with urllib.request.urlopen(TOKEN_URL, data=body, timeout=30) as response:
            token = json.load(response)
    except urllib.error.HTTPError as error:
        sys.exit(f"Google refused the code: {error.read().decode()}")
    if "refresh_token" not in token:
        sys.exit("Google returned no refresh token; run the script again.")
    if SCOPE not in token.get("scope", ""):
        sys.exit("The drive.file permission was not granted; run again and allow it.")

    print("Done. Put these three lines in `sops deploy/secrets.dev.env` and")
    print("`sops deploy/secrets.prod.env` (same values in both), then delete the JSON file:\n")
    print(f"PRAXIS_GDRIVE_CLIENT_ID={client_id}")
    print(f"PRAXIS_GDRIVE_CLIENT_SECRET={client_secret}")
    print(f"PRAXIS_GDRIVE_REFRESH_TOKEN={token['refresh_token']}")


if __name__ == "__main__":
    main()
