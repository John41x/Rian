"""Users, password hashes and sign-in tokens."""

from datetime import datetime, timedelta, timezone
from enum import Enum
from typing import Annotated, Any
from uuid import UUID

import bcrypt
import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from src.config import settings
from src.database import get_db_session

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/v1/auth/login")


class UserRole(str, Enum):
    ADMIN = "ADMIN"
    LEADER = "LEADER"
    RESCUER = "RESCUER"


class User(BaseModel):
    id: UUID
    email: str
    full_name: str | None = None
    role: UserRole
    is_active: bool
    created_at: datetime


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()


def verify_password(password: str, hashed_password: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode(), hashed_password.encode())
    except ValueError:
        return False


def create_access_token(email: str) -> str:
    expires = datetime.now(timezone.utc) + timedelta(hours=settings.JWT_ACCESS_TOKEN_EXPIRE_HOURS)
    return jwt.encode({"sub": email, "exp": expires}, settings.JWT_SECRET_KEY, algorithm="HS256")


def _unauthorized(detail: str) -> HTTPException:
    return HTTPException(status.HTTP_401_UNAUTHORIZED, detail, {"WWW-Authenticate": "Bearer"})


def decode_access_token(token: str) -> dict[str, Any]:
    try:
        return jwt.decode(token, settings.JWT_SECRET_KEY, algorithms=["HS256"])
    except jwt.ExpiredSignatureError:
        raise _unauthorized("Token has expired")
    except jwt.PyJWTError:
        raise _unauthorized("Could not validate credentials")


def _row_to_user(row: Any) -> User:
    return User(id=row.id, email=row.email, full_name=row.full_name, role=row.role,
                is_active=row.is_active, created_at=row.created_at)


async def get_user_by_email(session: AsyncSession, email: str) -> User | None:
    result = await session.execute(
        text("SELECT id, email, full_name, role, is_active, created_at "
             "FROM users WHERE email = :email"),
        {"email": email.lower()},
    )
    row = result.mappings().first()
    return _row_to_user(row) if row else None


async def authenticate_user(session: AsyncSession, email: str, password: str) -> User | None:
    result = await session.execute(
        text("SELECT id, email, full_name, role, is_active, created_at, hashed_password "
             "FROM users WHERE email = :email"),
        {"email": email.lower()},
    )
    row = result.mappings().first()
    if row is None or not row.is_active or not verify_password(password, row.hashed_password):
        return None
    await session.execute(text("UPDATE users SET last_login = NOW() WHERE id = :id"),
                          {"id": row.id})
    await session.commit()
    return _row_to_user(row)


async def create_user(session: AsyncSession, email: str, password: str, role: UserRole,
                      full_name: str | None = None) -> User:
    if await get_user_by_email(session, email):
        raise HTTPException(status.HTTP_409_CONFLICT, "User with this email already exists")
    result = await session.execute(
        text("INSERT INTO users (email, hashed_password, full_name, role) "
             "VALUES (:email, :hashed_password, :full_name, :role) "
             "RETURNING id, email, full_name, role, is_active, created_at"),
        {"email": email.lower(), "hashed_password": hash_password(password),
         "full_name": full_name, "role": role.value},
    )
    row = result.mappings().one()
    await session.commit()
    return _row_to_user(row)


async def list_users(session: AsyncSession) -> list[User]:
    result = await session.execute(
        text("SELECT id, email, full_name, role, is_active, created_at "
             "FROM users ORDER BY created_at")
    )
    return [_row_to_user(row) for row in result.mappings()]


async def delete_user(session: AsyncSession, user_id: UUID) -> bool:
    result = await session.execute(text("DELETE FROM users WHERE id = :id RETURNING id"),
                                   {"id": user_id})
    deleted = result.scalar_one_or_none()
    await session.commit()
    return deleted is not None


async def get_current_user(
    token: Annotated[str, Depends(oauth2_scheme)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> User:
    email = decode_access_token(token).get("sub")
    user = await get_user_by_email(session, str(email)) if email else None
    if user is None or not user.is_active:
        raise _unauthorized("Inactive or unknown user")
    return user


def require_role(*roles: UserRole):
    async def check(current_user: Annotated[User, Depends(get_current_user)]) -> User:
        if current_user.role not in roles:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Insufficient permissions")
        return current_user

    return check
