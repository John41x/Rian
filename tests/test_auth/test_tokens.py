"""Passwords, tokens and the production settings checks. No database needed."""

import jwt
import pytest
from fastapi import HTTPException

from src.auth.users import create_access_token, decode_access_token, hash_password, verify_password
from src.config import Settings, settings

SECRET = "a-test-only-secret-that-is-long-enough-123"


def test_password_hash_verifies_only_the_right_password():
    hashed = hash_password("right password")
    assert hashed != "right password"
    assert verify_password("right password", hashed)
    assert not verify_password("wrong", hashed)
    assert not verify_password("right password", "not a hash")


def test_token_names_the_user():
    assert decode_access_token(create_access_token("a@rian.internal"))["sub"] == "a@rian.internal"


def test_expired_token_is_refused(monkeypatch):
    monkeypatch.setattr(settings, "JWT_ACCESS_TOKEN_EXPIRE_HOURS", -1)
    with pytest.raises(HTTPException) as refused:
        decode_access_token(create_access_token("a@rian.internal"))
    assert refused.value.status_code == 401


def test_token_signed_with_another_secret_is_refused():
    forged = jwt.encode({"sub": "a@rian.internal"}, SECRET, algorithm="HS256")
    with pytest.raises(HTTPException):
        decode_access_token(forged)


@pytest.mark.parametrize("secret, password", [
    ("rian-dev-jwt-secret-change-in-production", "a real password"),
    ("too short", "a real password"),
    (SECRET, "rian_admin_secret"),
    (SECRET, ""),
])
def test_production_refuses_weak_secrets(secret, password):
    with pytest.raises(ValueError):
        Settings(_env_file=None, ENVIRONMENT="production", JWT_SECRET_KEY=secret,
                 FIRST_SUPERUSER_PASSWORD=password)


def test_production_accepts_real_secrets():
    Settings(_env_file=None, ENVIRONMENT="production", JWT_SECRET_KEY=SECRET,
             FIRST_SUPERUSER_PASSWORD="a real password")


def test_short_secret_warns_in_development():
    with pytest.warns(UserWarning, match="shorter than 32 bytes"):
        Settings(_env_file=None, ENVIRONMENT="development", JWT_SECRET_KEY="short")
