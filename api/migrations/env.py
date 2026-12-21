"""Alembic environment: the database URL comes from PRAXIS_DATABASE_URL."""

from alembic import context

import praxis.models  # noqa: F401  (registers every table on the metadata)
from praxis import search
from praxis.db import Base, make_engine
from praxis.settings import get_settings

target_metadata = Base.metadata


def run_migrations() -> None:
    url = get_settings().database_url
    if context.is_offline_mode():
        context.configure(
            url=url,
            target_metadata=target_metadata,
            render_as_batch=True,
            include_object=search.include_object,
        )
        with context.begin_transaction():
            context.run_migrations()
        return

    engine = make_engine(url)
    with engine.connect() as connection:
        context.configure(
            connection=connection,
            target_metadata=target_metadata,
            render_as_batch=True,
            include_object=search.include_object,
        )
        with context.begin_transaction():
            context.run_migrations()
            # A batch migration of `tasks` drops the search triggers: put them back.
            search.repair(connection)


run_migrations()
