CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email VARCHAR(255) UNIQUE NOT NULL,
    hashed_password VARCHAR(255) NOT NULL,
    full_name VARCHAR(128),
    role VARCHAR(32) NOT NULL DEFAULT 'RESCUER',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    last_login TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS incidents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    trail VARCHAR(64) NOT NULL,
    report TEXT NOT NULL,
    reported_by VARCHAR(80),
    occurred_at TIMESTAMPTZ NOT NULL,
    location geometry(Point, 4326) NOT NULL,
    -- No cascade: a user with incidents can't be deleted, so who logged them survives.
    logged_by UUID NOT NULL REFERENCES users (id),
    logged_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS incidents_by_trail ON incidents (trail, occurred_at DESC, logged_at DESC);
