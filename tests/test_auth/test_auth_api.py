"""Sign-in and user management over HTTP, against a real database."""

from uuid import uuid4

import pytest

from src.auth.users import UserRole, list_users
from src.database import session_factory
from src.setup_db import create_first_admin

LOGIN = "/api/v1/auth/login"
USERS = "/api/v1/admin/users"


async def test_login_with_json_or_form_returns_a_token_that_works(client, make_user):
    user = await make_user(UserRole.LEADER)
    details = {"email": user.email.upper(), "password": "test-password-123"}
    form = {"username": user.email, "password": "test-password-123"}
    for sent in ({"json": details}, {"data": form}):
        response = await client.post(LOGIN, **sent)
        assert response.status_code == 200
        assert response.json()["user"]["role"] == "LEADER"
        header = {"Authorization": f"Bearer {response.json()['access_token']}"}
        assert (await client.get("/api/v1/auth/me", headers=header)).json()["email"] == user.email


async def test_wrong_password_is_refused(client, make_user):
    user = await make_user(UserRole.RESCUER)
    response = await client.post(LOGIN, json={"email": user.email, "password": "wrong"})
    assert response.status_code == 401


@pytest.mark.parametrize("sent", [
    {"json": {"email": "a@b.c"}},
    {"content": "not json", "headers": {"Content-Type": "application/json"}},
    {"data": {}},
])
async def test_incomplete_login_is_422(client, sent):
    assert (await client.post(LOGIN, **sent)).status_code == 422


@pytest.mark.parametrize("header", [{}, {"Authorization": "Bearer nonsense"}])
async def test_requests_without_a_valid_token_are_refused(client, header):
    assert (await client.get("/api/v1/auth/me", headers=header)).status_code == 401
    assert (await client.get(USERS, headers=header)).status_code == 401


@pytest.mark.parametrize("role", [UserRole.RESCUER, UserRole.LEADER])
async def test_only_admins_manage_users(client, sign_in, role):
    user, header = await sign_in(role)
    new = {"email": "no@rian.internal", "password": "whatever-123"}
    assert (await client.get(USERS, headers=header)).status_code == 403
    assert (await client.post(USERS, headers=header, json=new)).status_code == 403
    assert (await client.delete(f"{USERS}/{user.id}", headers=header)).status_code == 403


async def test_admin_creates_lists_and_deletes_users(client, sign_in):
    _, header = await sign_in(UserRole.ADMIN)
    new = {"email": f"{uuid4().hex}@rian.internal", "password": "new-user-pass"}
    created = await client.post(USERS, headers=header, json=new)
    assert created.status_code == 201
    assert created.json()["role"] == "RESCUER"
    assert (await client.post(USERS, headers=header, json=new)).status_code == 409
    listed = (await client.get(USERS, headers=header)).json()
    assert new["email"] in {user["email"] for user in listed}
    url = f"{USERS}/{created.json()['id']}"
    assert (await client.delete(url, headers=header)).status_code == 204
    assert (await client.delete(url, headers=header)).status_code == 404


async def test_password_too_long_for_bcrypt_is_422(client, sign_in):
    _, header = await sign_in(UserRole.ADMIN)
    new = {"email": "long@rian.internal", "password": "x" * 73}
    assert (await client.post(USERS, headers=header, json=new)).status_code == 422


async def test_deleted_users_token_stops_working(client, sign_in):
    _, admin = await sign_in(UserRole.ADMIN)
    user, header = await sign_in(UserRole.RESCUER)
    await client.delete(f"{USERS}/{user.id}", headers=admin)
    assert (await client.get("/api/v1/auth/me", headers=header)).status_code == 401


async def test_setup_adds_no_admin_when_users_exist(make_user):
    await make_user(UserRole.RESCUER)
    async with session_factory() as session:
        before = await list_users(session)
    assert await create_first_admin() is False
    async with session_factory() as session:
        assert await list_users(session) == before
