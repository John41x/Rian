"""The database fixtures from test_auth, and a trail name of our own to store under."""

from uuid import uuid4

import pytest
from sqlalchemy import text

from src.database import session_factory
from tests.test_auth.conftest import client, database  # noqa: F401


@pytest.fixture
async def trail(database):  # noqa: F811
    """A made-up trail slug, so a test never touches real sections."""
    slug = f"test-{uuid4()}"
    yield slug
    async with session_factory() as session:
        await session.execute(text("DELETE FROM sections WHERE trail = :trail"), {"trail": slug})
        await session.commit()
