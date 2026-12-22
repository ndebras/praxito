"""`praxito-backup`: back up, list and fetch backups of this environment's database.

    praxito-backup run                     back up now, then delete expired backups
    praxito-backup list                    backups in Drive, newest first
    praxito-backup fetch [NAME] DEST       download a backup (default: newest), uncompressed
    praxito-backup fetch-files NAME        put back the attached files of that backup

Runs with the environment of praxis@<env> (systemd unit praxis-backup@<env>).
"""

import argparse
import logging
import sys
from pathlib import Path

import httpx

from praxis.backup.core import BackupError, fetch_backup, fetch_files, list_backups, run_backup
from praxis.backup.drive import DriveClient, DriveError
from praxis.settings import Settings, get_settings


def drive_client(settings: Settings) -> DriveClient:
    if not (
        settings.gdrive_client_id
        and settings.gdrive_client_secret
        and settings.gdrive_refresh_token
    ):
        raise BackupError(
            "PRAXIS_GDRIVE_CLIENT_ID, PRAXIS_GDRIVE_CLIENT_SECRET and "
            "PRAXIS_GDRIVE_REFRESH_TOKEN must be set (docs/backups.md)"
        )
    return DriveClient(
        settings.gdrive_client_id,
        settings.gdrive_client_secret.get_secret_value(),
        settings.gdrive_refresh_token.get_secret_value(),
    )


def ping(settings: Settings) -> None:
    """Tells the supervision that the backup went well; its failure is not the backup's."""
    if settings.backup_ping_url is None:
        return
    try:
        httpx.get(settings.backup_ping_url.get_secret_value(), timeout=10).raise_for_status()
    except httpx.HTTPError as error:  # the URL is a secret: only the kind of error is shown
        print(f"praxito-backup: supervision not told ({type(error).__name__})", file=sys.stderr)


def main(argv: list[str] | None = None, settings: Settings | None = None) -> int:
    parser = argparse.ArgumentParser(prog="praxito-backup", description=__doc__.split("\n")[0])
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("run", help="back up now, then delete expired backups")
    commands.add_parser("list", help="backups in Drive, newest first")
    fetch = commands.add_parser("fetch", help="download a backup, uncompressed and checked")
    fetch.add_argument("names", nargs="+", metavar="[NAME] DEST")
    files = commands.add_parser("fetch-files", help="put back the attached files of a backup")
    files.add_argument("name", help="name of the database backup")
    args = parser.parse_args(argv)

    logging.basicConfig(level=logging.INFO, format="praxito-backup: %(message)s")
    settings = settings or get_settings()
    try:
        drive = drive_client(settings)
        if args.command == "run":
            result = run_backup(settings, drive)
            ping(settings)
            names = " and ".join(f.name for f in (result.uploaded, result.files) if f)
            print(f"{names} uploaded, {len(result.deleted)} expired backup(s) deleted")
        elif args.command == "list":
            for backup in list_backups(settings, drive):
                print(f"{backup.name}\t{backup.size}\t{backup.created.isoformat()}")
        elif args.command == "fetch-files":
            count = fetch_files(settings, drive, args.name)
            print(
                "no attached files in this backup" if count is None else f"{count} file(s) put back"
            )
        else:
            if len(args.names) > 2:
                parser.error("fetch takes [NAME] DEST")
            name = args.names[0] if len(args.names) == 2 else None
            destination = Path(args.names[-1])
            chosen = fetch_backup(settings, drive, name, destination)
            print(f"{chosen.name} -> {destination}")
    except (BackupError, DriveError) as error:
        print(f"praxito-backup: {error}", file=sys.stderr)
        return 1
    return 0


def entrypoint() -> None:  # pragma: no cover - console script
    sys.exit(main())
