"""Runtime settings, read from environment variables prefixed with PRAXIS_."""

from pathlib import Path
from typing import Self

from pydantic import SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy.engine import make_url

# Placeholder account of local development and tests, where no GitHub sign-in is needed.
LOCAL_GITHUB_ID = 1


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="PRAXIS_")

    # local, test, dev or prod.
    environment: str = "local"
    database_url: str = "sqlite:///./praxis.db"
    # Commit SHA of the running image, injected at build time.
    version: str = "dev"
    # Built React app (web/dist) served by the API; None in development, where
    # Vite serves it.
    web_dir: Path | None = None

    # Public URL of this environment (https://tasks.example.com), used to build the OAuth
    # callback URL and links in notifications. The web app refuses to start without it in
    # dev and prod (set it in /etc/praxis/<env>.conf on the VPS); defaults to
    # http://localhost:8000 locally.
    base_url: str = ""
    # Signs the session cookie. Without it, a random key is used and sessions do
    # not survive a restart.
    session_secret: SecretStr | None = None
    session_max_age_days: int = 30
    # GitHub OAuth app of this environment; sign-in is disabled until both are set.
    github_client_id: str | None = None
    github_client_secret: SecretStr | None = None
    # GitHub user ids (they never change, unlike logins) that may sign in, as a JSON
    # list: PRAXIS_ALLOWED_GITHUB_IDS=[1234567]. Empty in dev and prod: nobody can.
    allowed_github_ids: list[int] = []

    # Largest file that can be attached to a comment.
    attachment_max_mb: int = 5

    # Backups to Google Drive (docs/backups.md). One OAuth client ("Desktop app") of the
    # Google Cloud project "Praxis", with the drive.file scope: Praxito only sees the
    # folders and files it created itself.
    gdrive_client_id: str | None = None
    gdrive_client_secret: SecretStr | None = None
    gdrive_refresh_token: SecretStr | None = None
    # Folder at the root of the Drive; each environment writes to a subfolder of it.
    backup_drive_folder: str = "Praxis backups"
    backup_retention_days: int = 10
    # Called after each successful backup: the push URL of a monitor that raises an alert
    # when no backup came for a day (docs/supervision.md).
    backup_ping_url: SecretStr | None = None

    # Reminders and notifications (docs/notifications.md). The worker runs inside the
    # app process; it is off in tests.
    worker_enabled: bool = True
    worker_interval_seconds: int = 30
    # Web Push: generate the keys with `praxito-vapid` (see docs). Push is off until set.
    vapid_public_key: str | None = None
    vapid_private_key: SecretStr | None = None
    # Contact the push services may use (VAPID "sub" claim): a mailto: address or an
    # https: URL. Defaults to base_url.
    vapid_subject: str = ""
    # Email reminders through SMTP; off until host, user, password and
    # recipient are set.
    smtp_host: str | None = None
    smtp_port: int = 587
    smtp_user: str | None = None
    smtp_password: SecretStr | None = None
    smtp_from: str | None = None
    notify_email: str | None = None

    @model_validator(mode="after")
    def default_allowed_github_ids(self) -> Self:
        if not self.allowed_github_ids and self.is_local:
            self.allowed_github_ids = [LOCAL_GITHUB_ID]
        return self

    @model_validator(mode="after")
    def default_base_url(self) -> Self:
        if not self.base_url and self.environment not in ("dev", "prod"):
            self.base_url = "http://localhost:8000"
        if not self.vapid_subject:
            self.vapid_subject = self.base_url
        return self

    def require_base_url(self) -> None:
        """Called by the web app: OAuth and notification links need the public URL."""
        if not self.base_url:
            raise RuntimeError(
                f"PRAXIS_BASE_URL is required in {self.environment} "
                f"(set it in /etc/praxis/{self.environment}.conf)"
            )

    @property
    def attachment_max_bytes(self) -> int:
        return self.attachment_max_mb * 1024 * 1024

    @property
    def attachments_path(self) -> Path:
        """Folder of the attached files: always next to the database, with which they are
        backed up and restored."""
        return Path(make_url(self.database_url).database or "praxis.db").parent / "attachments"

    @property
    def is_local(self) -> bool:
        """Local development and tests: no HTTPS, test sign-in allowed."""
        return self.environment in ("local", "test")


def get_settings() -> Settings:
    return Settings()
