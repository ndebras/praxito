from collections.abc import Iterator
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import Engine
from sqlalchemy.orm import Session

from praxis.db import get_engine, get_session_factory, make_engine
from praxis.main import create_app

API_DIR = Path(__file__).resolve().parents[1]


def alembic_config() -> Config:
    return Config(str(API_DIR / "alembic.ini"))


@pytest.fixture
def alembic_cfg() -> Config:
    return alembic_config()


@pytest.fixture
def database_url(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[str]:
    """A fresh SQLite file, migrated to the latest revision."""
    url = f"sqlite:///{tmp_path / 'praxis.db'}"
    monkeypatch.setenv("PRAXIS_DATABASE_URL", url)
    get_engine.cache_clear()
    get_session_factory.cache_clear()
    command.upgrade(alembic_config(), "head")
    yield url
    get_engine.cache_clear()
    get_session_factory.cache_clear()


@pytest.fixture
def engine(database_url: str) -> Iterator[Engine]:
    engine = make_engine(database_url)
    yield engine
    engine.dispose()


@pytest.fixture
def session(engine: Engine) -> Iterator[Session]:
    with Session(engine) as session:
        yield session


@pytest.fixture
def client(database_url: str, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    """The app, signed in through the test login, with its CSRF token."""
    monkeypatch.setenv("PRAXIS_ENVIRONMENT", "test")
    client = TestClient(create_app())
    token = client.post("/auth/test-login").json()["csrf_token"]
    client.headers["X-CSRF-Token"] = token
    return client
