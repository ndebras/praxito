"""Minimal Google Drive v3 client: just what the backups need, over httpx.

Authentication is an OAuth refresh token of the owner's Google account with the
`drive.file` scope, so the client only sees the folders and files it created.
"""

import json
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any

import httpx

TOKEN_URL = "https://oauth2.googleapis.com/token"  # noqa: S105 - a URL, not a secret
API_URL = "https://www.googleapis.com/drive/v3"
UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files"
FOLDER_MIME = "application/vnd.google-apps.folder"
SCOPE = "https://www.googleapis.com/auth/drive.file"


class DriveError(RuntimeError):
    """Google refused a request; the message carries its answer."""


@dataclass(frozen=True)
class DriveFile:
    id: str
    name: str
    created: datetime
    size: int
    md5: str | None = None

    @classmethod
    def from_api(cls, data: dict[str, Any]) -> "DriveFile":
        return cls(
            id=data["id"],
            name=data["name"],
            created=datetime.fromisoformat(data["createdTime"]),
            size=int(data.get("size", 0)),
            md5=data.get("md5Checksum"),
        )


FILE_FIELDS = "id,name,createdTime,size,md5Checksum"


def _quote(value: str) -> str:
    """Escape a value for a Drive query string literal."""
    return value.replace("\\", "\\\\").replace("'", "\\'")


class DriveClient:
    def __init__(
        self,
        client_id: str,
        client_secret: str,
        refresh_token: str,
        http: httpx.Client | None = None,
    ) -> None:
        self._client_id = client_id
        self._client_secret = client_secret
        self._refresh_token = refresh_token
        self._http = http or httpx.Client(timeout=httpx.Timeout(30.0, write=300.0))
        self._access_token: str | None = None

    def _token(self) -> str:
        if self._access_token is None:
            response = self._http.post(
                TOKEN_URL,
                data={
                    "grant_type": "refresh_token",
                    "client_id": self._client_id,
                    "client_secret": self._client_secret,
                    "refresh_token": self._refresh_token,
                },
            )
            if response.status_code != 200:
                raise DriveError(
                    f"Google refused the refresh token ({response.status_code}: "
                    f"{response.text.strip()}). Authorize again: docs/backups.md"
                )
            self._access_token = str(response.json()["access_token"])
        return self._access_token

    def _request(self, method: str, url: str, **kwargs: Any) -> httpx.Response:
        headers = {"Authorization": f"Bearer {self._token()}", **kwargs.pop("headers", {})}
        response = self._http.request(method, url, headers=headers, **kwargs)
        if response.status_code >= 400:
            raise DriveError(f"{method} {url}: {response.status_code} {response.text.strip()}")
        return response

    def _list(self, query: str) -> list[dict[str, Any]]:
        files: list[dict[str, Any]] = []
        page_token: str | None = None
        while True:
            params = {
                "q": query,
                "fields": f"nextPageToken,files({FILE_FIELDS})",
                "pageSize": "1000",
                "spaces": "drive",
            }
            if page_token:
                params["pageToken"] = page_token
            data = self._request("GET", f"{API_URL}/files", params=params).json()
            files.extend(data.get("files", []))
            page_token = data.get("nextPageToken")
            if not page_token:
                return files

    def ensure_folder(self, name: str, parent: str = "root") -> str:
        """Id of the folder `name` in `parent`, created if missing."""
        query = (
            f"name = '{_quote(name)}' and mimeType = '{FOLDER_MIME}' "
            f"and '{_quote(parent)}' in parents and trashed = false"
        )
        found = self._list(query)
        if found:
            return str(sorted(found, key=lambda f: f["createdTime"])[0]["id"])
        created = self._request(
            "POST",
            f"{API_URL}/files",
            params={"fields": "id"},
            json={"name": name, "mimeType": FOLDER_MIME, "parents": [parent]},
        ).json()
        return str(created["id"])

    def list_files(self, folder_id: str) -> list[DriveFile]:
        """Files of a folder, newest first."""
        query = (
            f"'{_quote(folder_id)}' in parents and trashed = false and mimeType != '{FOLDER_MIME}'"
        )
        files = [DriveFile.from_api(f) for f in self._list(query)]
        return sorted(files, key=lambda f: f.created, reverse=True)

    def upload(self, path: Path, folder_id: str, mime_type: str) -> DriveFile:
        """Upload a file in one multipart request (backups are a few MB)."""
        boundary = "praxis-backup-boundary"
        metadata = json.dumps({"name": path.name, "parents": [folder_id]})
        body = b"".join(
            [
                f"--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n".encode(),
                metadata.encode(),
                f"\r\n--{boundary}\r\nContent-Type: {mime_type}\r\n\r\n".encode(),
                path.read_bytes(),
                f"\r\n--{boundary}--\r\n".encode(),
            ]
        )
        data = self._request(
            "POST",
            UPLOAD_URL,
            params={"uploadType": "multipart", "fields": FILE_FIELDS},
            headers={"Content-Type": f"multipart/related; boundary={boundary}"},
            content=body,
        ).json()
        return DriveFile.from_api(data)

    def upload_large(self, path: Path, folder_id: str, mime_type: str) -> DriveFile:
        """Upload a file of any size without loading it in memory (resumable upload,
        sent in one go)."""
        size = path.stat().st_size
        session = self._request(
            "POST",
            UPLOAD_URL,
            params={"uploadType": "resumable", "fields": FILE_FIELDS},
            headers={"X-Upload-Content-Type": mime_type, "X-Upload-Content-Length": str(size)},
            json={"name": path.name, "parents": [folder_id]},
        )
        with path.open("rb") as content:
            data = self._request(
                "PUT",
                session.headers["location"],
                headers={"Content-Type": mime_type, "Content-Length": str(size)},
                content=content,
            ).json()
        return DriveFile.from_api(data)

    def download(self, file_id: str, destination: Path) -> None:
        url = f"{API_URL}/files/{file_id}"
        headers = {"Authorization": f"Bearer {self._token()}"}
        with (
            destination.open("wb") as out,
            self._http.stream("GET", url, params={"alt": "media"}, headers=headers) as response,
        ):
            if response.status_code >= 400:
                response.read()
                raise DriveError(f"GET {url}: {response.status_code} {response.text.strip()}")
            for chunk in response.iter_bytes():
                out.write(chunk)

    def delete(self, file_id: str) -> None:
        self._request("DELETE", f"{API_URL}/files/{file_id}")
