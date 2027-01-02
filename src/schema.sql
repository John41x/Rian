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

-- Set by a leader when the report may be of the missing person. See chances/sightings.py.
ALTER TABLE incidents ADD COLUMN IF NOT EXISTS sighting VARCHAR(8)
    CHECK (sighting IN ('maybe', 'probably', 'certain'));

CREATE INDEX IF NOT EXISTS incidents_by_trail ON incidents (trail, occurred_at DESC, logged_at DESC);

CREATE TABLE IF NOT EXISTS sections (
    id UUID PRIMARY KEY,  -- made from the section's ends and length, so it keeps its id
    trail VARCHAR(64) NOT NULL,
    name TEXT NOT NULL,
    way_name TEXT,  -- the OpenStreetMap trail name, if it has one
    official BOOLEAN,  -- null when the Forest Service map could not be checked
    geometry geometry(LineString, 4326) NOT NULL,
    length_m DOUBLE PRECISION NOT NULL,
    climb_m DOUBLE PRECISION,  -- null where the line leaves the elevation grid
    drop_m DOUBLE PRECISION,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- A search keeps its own areas and grid, so a change to the map can't move a running search.
CREATE TABLE IF NOT EXISTS searches (
    id UUID PRIMARY KEY,  -- made by the sender, like an incident's
    trail VARCHAR(64) NOT NULL,
    description TEXT NOT NULL,
    seen_at TIMESTAMPTZ NOT NULL,
    seen_location geometry(Point, 4326) NOT NULL,
    seen_on_trail BOOLEAN NOT NULL,
    started_by UUID NOT NULL REFERENCES users (id),
    started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    join_code VARCHAR(8) NOT NULL,
    ended_at TIMESTAMPTZ,
    grid JSONB NOT NULL,  -- where its cells are
    cells BYTEA NOT NULL,  -- the area of each cell and its distance to a trail, compressed
    outside_start DOUBLE PRECISION NOT NULL,  -- the chance they are beyond the grid
    outside_now DOUBLE PRECISION NOT NULL,
    computed_at TIMESTAMPTZ NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS one_open_search_per_trail
    ON searches (trail) WHERE ended_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS open_join_codes ON searches (join_code) WHERE ended_at IS NULL;

CREATE TABLE IF NOT EXISTS search_areas (
    search_id UUID NOT NULL REFERENCES searches (id) ON DELETE CASCADE,
    id UUID NOT NULL,
    position INTEGER NOT NULL,  -- its number in the search's cells
    name TEXT NOT NULL,
    kind VARCHAR(16) NOT NULL CHECK (kind IN ('trail', 'off_trail')),
    geometry geometry(Geometry, 4326) NOT NULL,
    official BOOLEAN,
    length_m DOUBLE PRECISION,  -- of trail; null off trail
    ground_m2 DOUBLE PRECISION NOT NULL,
    hours DOUBLE PRECISION NOT NULL,
    chance_start DOUBLE PRECISION NOT NULL,
    chance_now DOUBLE PRECISION NOT NULL,
    facts JSONB NOT NULL,
    PRIMARY KEY (search_id, id)
);

-- Someone who joined a search with its code. No account: the token stands for them.
CREATE TABLE IF NOT EXISTS rescuers (
    id UUID PRIMARY KEY,  -- made by the phone, so that joining again can't add them twice
    search_id UUID NOT NULL REFERENCES searches (id) ON DELETE CASCADE,
    name VARCHAR(40) NOT NULL,
    token_hash CHAR(64) NOT NULL UNIQUE,  -- SHA-256; the token itself is only on the phone
    joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    left_at TIMESTAMPTZ,
    last_heard_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS rescuers_by_search ON rescuers (search_id);

CREATE TABLE IF NOT EXISTS track_points (
    rescuer_id UUID NOT NULL REFERENCES rescuers (id) ON DELETE CASCADE,
    recorded_at TIMESTAMPTZ NOT NULL,  -- the GPS's time
    location geometry(Point, 4326) NOT NULL,
    accuracy_m DOUBLE PRECISION,
    altitude_m DOUBLE PRECISION,
    speed_ms DOUBLE PRECISION,
    bearing DOUBLE PRECISION,
    received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (rescuer_id, recorded_at)
);

-- Someone sent to an area. It is open until it is searched, declined or cancelled.
CREATE TABLE IF NOT EXISTS assignments (
    id UUID PRIMARY KEY,  -- made by the website, so that sending again can't send twice
    search_id UUID NOT NULL REFERENCES searches (id) ON DELETE CASCADE,
    rescuer_id UUID NOT NULL REFERENCES rescuers (id) ON DELETE CASCADE,
    area_id UUID NOT NULL,
    sent_by UUID NOT NULL REFERENCES users (id),
    sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    heading_at TIMESTAMPTZ,  -- these three are the rescuer's own times, from their reports
    arrived_at TIMESTAMPTZ,
    searched_at TIMESTAMPTZ,
    declined_at TIMESTAMPTZ,
    cancelled_at TIMESTAMPTZ,
    FOREIGN KEY (search_id, area_id) REFERENCES search_areas (search_id, id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS one_open_assignment ON assignments (rescuer_id)
    WHERE searched_at IS NULL AND declined_at IS NULL AND cancelled_at IS NULL;
CREATE INDEX IF NOT EXISTS assignments_by_rescuer ON assignments (rescuer_id);

-- What a rescuer said, as their phone sent it.
CREATE TABLE IF NOT EXISTS reports (
    id UUID PRIMARY KEY,  -- made by the phone
    rescuer_id UUID NOT NULL REFERENCES rescuers (id) ON DELETE CASCADE,
    kind VARCHAR(8) NOT NULL CHECK (kind IN ('heading', 'arrived', 'searched', 'cant_go', 'found')),
    at TIMESTAMPTZ NOT NULL,
    assignment_id UUID,  -- as sent; it only counts when it is one of theirs
    location geometry(Point, 4326),
    accuracy_m DOUBLE PRECISION,
    received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS reports_by_rescuer ON reports (rescuer_id, assignment_id);
