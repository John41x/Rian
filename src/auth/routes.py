"""Sign-in, the current user, and admin user management."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, field_validator
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth.users import (
    User,
    UserRole,
    authenticate_user,
    create_access_token,
    create_user,
    delete_user,
    get_current_user,
    list_users,
    require_role,
)
from src.database import get_db_session

router = APIRouter(prefix="/api/v1", tags=["auth"])

Session = Annotated[AsyncSession, Depends(get_db_session)]
Admin = Annotated[User, Depends(require_role(UserRole.ADMIN))]


class LoginRequest(BaseModel):
    email: str
    password: str


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: User


class UserCreateRequest(BaseModel):
    email: str
    password: str
    full_name: str | None = None
    role: UserRole = UserRole.RESCUER

    @field_validator("password")
    @classmethod
    def _fits_bcrypt(cls, password: str) -> str:
        if len(password.encode()) > 72:
            raise ValueError("Password can be at most 72 bytes")
        return password


async def login_details(request: Request) -> LoginRequest:
    """Accepts JSON from the apps and the form the /docs page sends."""
    try:
        if "application/json" in request.headers.get("content-type", ""):
            return LoginRequest.model_validate(await request.json())
        form = await request.form()
        return LoginRequest(email=form.get("username"), password=form.get("password"))
    except ValueError:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT,
                            "Email and password are required")


@router.post("/auth/login")
async def login(details: Annotated[LoginRequest, Depends(login_details)],
                session: Session) -> TokenResponse:
    user = await authenticate_user(session, details.email, details.password)
    if user is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Incorrect email or password",
                            {"WWW-Authenticate": "Bearer"})
    return TokenResponse(access_token=create_access_token(user.email), user=user)


@router.get("/auth/me")
async def me(current_user: Annotated[User, Depends(get_current_user)]) -> User:
    return current_user


@router.get("/admin/users")
async def admin_list_users(session: Session, _: Admin) -> list[User]:
    return await list_users(session)


@router.post("/admin/users", status_code=status.HTTP_201_CREATED)
async def admin_create_user(body: UserCreateRequest, session: Session, _: Admin) -> User:
    return await create_user(session, body.email, body.password, body.role, body.full_name)


@router.delete("/admin/users/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def admin_delete_user(user_id: UUID, session: Session, _: Admin) -> None:
    try:
        deleted = await delete_user(session, user_id)
    except IntegrityError:
        raise HTTPException(status.HTTP_409_CONFLICT,
                            "This person has logged incidents or started searches, so their account is kept")
    if not deleted:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "User not found")
