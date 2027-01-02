"""Everything that happened in a search, in order, from what is already recorded."""

from __future__ import annotations

from typing import Any
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

EVENTS = """
WITH s AS (SELECT * FROM searches WHERE id = :id),
r AS (SELECT * FROM rescuers WHERE search_id = :id),
a AS (SELECT a.*, r.name, r.left_at, area.name AS area_name,
             COALESCE(NULLIF(u.full_name, ''), u.email) AS leader
      FROM assignments a JOIN r ON r.id = a.rescuer_id JOIN users u ON u.id = a.sent_by
      JOIN search_areas area ON area.search_id = a.search_id AND area.id = a.area_id)
SELECT started_at AS at, 'started' AS kind, NULL AS name, NULL AS area_name, NULL::uuid AS area_id,
       COALESCE(NULLIF(u.full_name, ''), u.email) AS leader
  FROM s JOIN users u ON u.id = s.started_by
UNION ALL SELECT ended_at, 'ended', NULL, NULL, NULL, NULL FROM s WHERE ended_at IS NOT NULL
UNION ALL SELECT joined_at, 'joined', name, NULL, NULL, NULL FROM r
UNION ALL SELECT left_at, 'left', name, NULL, NULL, NULL FROM r WHERE left_at IS NOT NULL
UNION ALL SELECT sent_at, 'sent', name, area_name, area_id, leader FROM a
-- Leaving closes an assignment too, and that is already its own line.
UNION ALL SELECT cancelled_at, 'called_back', name, area_name, area_id, NULL FROM a
  WHERE cancelled_at IS NOT NULL AND (left_at IS NULL OR cancelled_at < left_at)
-- Their own words at their own times, once each however often they were said.
UNION ALL SELECT MIN(p.at), p.kind, r.name, a.area_name, a.area_id, NULL
  FROM reports p JOIN r ON r.id = p.rescuer_id
  LEFT JOIN a ON a.id = p.assignment_id AND a.rescuer_id = p.rescuer_id
  GROUP BY p.kind, r.id, r.name, a.id, a.area_name, a.area_id
ORDER BY at DESC, kind
"""


async def timeline(session: AsyncSession, search_id: UUID) -> list[dict[str, Any]]:
    """Newest first."""
    return [dict(row) for row in
            (await session.execute(text(EVENTS), {"id": search_id})).mappings()]
