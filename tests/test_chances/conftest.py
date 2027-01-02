"""A made-up trail in the database with a few sections, and clearing up its searches."""

from dataclasses import replace
from uuid import uuid4

import pytest
from sqlalchemy import text

from src.auth.users import UserRole
from src.database import session_factory
from src.sections.store import save_sections
from src.sources.trails import CATHEDRAL_ROCK, TRAILS
from tests.test_auth.conftest import client, database, make_user  # noqa: F401
from tests.test_auth.conftest import sign_in as any_sign_in  # noqa: F401
from tests.test_chances.maps import BOX, SECTIONS


@pytest.fixture
async def trail(database, monkeypatch):  # noqa: F811
    slug = f"test-{uuid4()}"
    monkeypatch.setitem(TRAILS, slug, replace(CATHEDRAL_ROCK, slug=slug, bbox=BOX))
    # Section ids are the table's key, so each test trail needs its own.
    sections = [{"id": uuid4(), "coordinates": s["geometry"]["coordinates"],
                 **{k: v for k, v in s["properties"].items() if k != "id"},
                 "climb_m": None, "drop_m": None} for s in SECTIONS]
    async with session_factory() as session:
        await save_sections(session, slug, sections)
    yield slug
    async with session_factory() as session:
        for table in ("searches", "sections"):
            await session.execute(text(f"DELETE FROM {table} WHERE trail = :trail"),
                                  {"trail": slug})
        await session.commit()


@pytest.fixture
async def sign_in(any_sign_in):  # noqa: F811
    """As in test_auth, removing the users' searches and reports before the users themselves go."""
    ids = []

    async def sign_in(role=UserRole.LEADER):
        user, header = await any_sign_in(role)
        ids.append(user.id)
        return user, header

    yield sign_in
    async with session_factory() as session:
        for user_id in ids:
            await session.execute(text("DELETE FROM searches WHERE started_by = :id"),
                                  {"id": user_id})
            await session.execute(text("DELETE FROM incidents WHERE logged_by = :id"),
                                  {"id": user_id})
        await session.commit()
