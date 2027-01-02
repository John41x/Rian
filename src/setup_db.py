"""Create the database tables and the first admin. Safe to run again.

    python -m src.setup_db
"""

import asyncio
from pathlib import Path

from src.auth.users import UserRole, create_user, list_users
from src.config import settings
from src.database import engine, session_factory

SCHEMA = Path(__file__).with_name("schema.sql")


async def apply_schema() -> None:
    async with engine.connect() as connection:
        # The asyncpg connection underneath can run a file with several statements.
        raw = await connection.get_raw_connection()
        await raw.driver_connection.execute(SCHEMA.read_text())


async def create_first_admin() -> bool:
    """Only when there are no users at all."""
    async with session_factory() as session:
        if await list_users(session):
            return False
        await create_user(session, settings.FIRST_SUPERUSER, settings.FIRST_SUPERUSER_PASSWORD,
                          UserRole.ADMIN, "Rian Administrator")
        return True


async def main() -> None:
    await apply_schema()
    created = await create_first_admin()
    print("Database ready." + (f" Created admin {settings.FIRST_SUPERUSER}." if created else ""))


if __name__ == "__main__":
    asyncio.run(main())
