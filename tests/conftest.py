from contextlib import contextmanager
from datetime import datetime, timezone
from uuid import uuid4

from src.common.auth import (
    User,
    UserRole,
    get_current_user,
    require_media_user,
    require_stream_user,
)


def make_test_user(role: UserRole = UserRole.ADMIN) -> User:
    return User(
        id=uuid4(),
        email=f"test-{role.value.lower()}@rian.internal",
        full_name=f"Test {role.value.title()}",
        role=role,
        is_active=True,
        created_at=datetime.now(timezone.utc),
    )


@contextmanager
def override_auth(fastapi_app, role: UserRole = UserRole.ADMIN):
    user = make_test_user(role)

    async def _fake_user() -> User:
        return user

    fastapi_app.dependency_overrides[get_current_user] = _fake_user
    fastapi_app.dependency_overrides[require_stream_user] = _fake_user
    fastapi_app.dependency_overrides[require_media_user] = _fake_user
    try:
        yield user
    finally:
        fastapi_app.dependency_overrides.pop(get_current_user, None)
        fastapi_app.dependency_overrides.pop(require_stream_user, None)
        fastapi_app.dependency_overrides.pop(require_media_user, None)
