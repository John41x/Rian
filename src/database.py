"""Database engine and sessions. Nothing connects until a query runs."""

from collections.abc import AsyncIterator

from fastapi import HTTPException
from sqlalchemy.exc import DBAPIError, InterfaceError, OperationalError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from src.config import settings

engine = create_async_engine(settings.database_url, poolclass=NullPool,
                             connect_args={"timeout": 5})
session_factory = async_sessionmaker(engine, expire_on_commit=False)


async def get_db_session() -> AsyncIterator[AsyncSession]:
    async with session_factory() as session:
        try:
            yield session
        except (OSError, DBAPIError) as error:
            lost = isinstance(error, (OSError, InterfaceError, OperationalError))
            if not (lost or error.connection_invalidated):
                raise
            raise HTTPException(503, "The database is unavailable") from error
