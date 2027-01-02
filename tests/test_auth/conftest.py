"""A real PostGIS database and an API client, for the tests that need them."""

import os
from uuid import uuid4

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text

from src.app import app
from src.auth.users import UserRole, create_user, delete_user
from src.database import engine, session_factory
from src.setup_db import apply_schema

PASSWORD = "test-password-123"


@pytest.fixture
async def database():
    try:
        async with engine.connect() as connection:
            await connection.execute(text("SELECT 1"))
    except Exception as error:
        message = f"No PostGIS database reachable: {error}"
        if os.getenv("CI"):
            pytest.fail(message)
        pytest.skip(message)
    await apply_schema()


@pytest.fixture
async def client(database):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        yield client


@pytest.fixture
async def make_user(database):
    """Adds users with their own addresses and removes them afterwards."""
    made = []

    async def make(role):
        async with session_factory() as session:
            user = await create_user(session, f"{uuid4().hex}@rian.internal", PASSWORD, role)
        made.append(user.id)
        return user

    yield make
    async with session_factory() as session:
        for user_id in made:
            await delete_user(session, user_id)


@pytest.fixture
def sign_in(client, make_user):
    """A new user of the given role, and the header that signs requests as them."""
    async def sign_in(role=UserRole.ADMIN):
        user = await make_user(role)
        response = await client.post("/api/v1/auth/login",
                                     json={"email": user.email, "password": PASSWORD})
        assert response.status_code == 200
        return user, {"Authorization": f"Bearer {response.json()['access_token']}"}

    return sign_in
