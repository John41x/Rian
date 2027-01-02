"""The database fixtures from test_auth, and clearing away what these tests log."""

import pytest
from sqlalchemy import text

from src.auth.users import UserRole
from src.database import session_factory
from tests.test_auth.conftest import client, database, make_user  # noqa: F401
from tests.test_auth.conftest import sign_in as any_sign_in  # noqa: F401


@pytest.fixture
async def sign_in(any_sign_in):  # noqa: F811
    """As in test_auth, removing the users' incidents before the users themselves go."""
    ids = []

    async def sign_in(role=UserRole.RESCUER):
        user, header = await any_sign_in(role)
        ids.append(user.id)
        return user, header

    yield sign_in
    async with session_factory() as session:
        for user_id in ids:
            await session.execute(text("DELETE FROM incidents WHERE logged_by = :id"),
                                  {"id": user_id})
        await session.commit()
