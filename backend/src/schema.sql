-- ============================================================
--  SCHEDULR — PostgreSQL Database Schema
--  Run from backend/: psql -d schedulr -f src/schema.sql
-- ============================================================

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ── USERS ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS users (
  id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  first_name    VARCHAR(100) NOT NULL,
  last_name     VARCHAR(100) NOT NULL,
  email         VARCHAR(255) UNIQUE NOT NULL,
  password_hash VARCHAR(255),            -- NULL for OAuth-only accounts
  avatar_url    TEXT,
  bio           TEXT,
  slug          VARCHAR(100) UNIQUE NOT NULL,  -- used in booking URLs
  timezone      VARCHAR(100) NOT NULL DEFAULT 'UTC',
  google_id     VARCHAR(255) UNIQUE,     -- for Google OAuth
  is_active     BOOLEAN DEFAULT TRUE,
  created_at    TIMESTAMPTZ DEFAULT NOW(),
  updated_at    TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_users_email ON users(email);
CREATE INDEX idx_users_slug  ON users(slug);

-- ── EVENT TYPES ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS event_types (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        VARCHAR(200) NOT NULL,
  duration    INT NOT NULL DEFAULT 30,        -- minutes
  color       VARCHAR(20) DEFAULT '#7C6CFC',
  description TEXT,
  location    TEXT,                           -- Zoom link / address
  buffer_time INT DEFAULT 0,                  -- buffer after meeting (minutes)
  is_active   BOOLEAN DEFAULT TRUE,
  created_at  TIMESTAMPTZ DEFAULT NOW(),
  updated_at  TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_event_types_user ON event_types(user_id);

-- ── AVAILABILITY ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS availability (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day_of_week VARCHAR(10) NOT NULL,   -- Monday, Tuesday, ...
  start_time  TIME NOT NULL,
  end_time    TIME NOT NULL,
  is_active   BOOLEAN DEFAULT TRUE,
  created_at  TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(user_id, day_of_week)
);

CREATE INDEX idx_availability_user ON availability(user_id);

-- ── APPOINTMENTS ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS appointments (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_type_id   UUID REFERENCES event_types(id) ON DELETE SET NULL,
  guest_name      VARCHAR(200) NOT NULL,
  guest_email     VARCHAR(255) NOT NULL,
  scheduled_start TIMESTAMPTZ NOT NULL,
  scheduled_end   TIMESTAMPTZ NOT NULL,
  timezone        VARCHAR(100) NOT NULL DEFAULT 'UTC',
  notes           TEXT,
  status          VARCHAR(20) DEFAULT 'confirmed',   -- confirmed | cancelled | completed
  google_event_id TEXT,     -- for Google Calendar sync
  meeting_link    TEXT,     -- Zoom / Meet link
  cancellation_token UUID DEFAULT uuid_generate_v4(),
  created_at      TIMESTAMPTZ DEFAULT NOW(),
  updated_at      TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_appointments_user     ON appointments(user_id);
CREATE INDEX idx_appointments_start    ON appointments(scheduled_start);
CREATE INDEX idx_appointments_status   ON appointments(status);
CREATE INDEX idx_appointments_cancel   ON appointments(cancellation_token);

-- ── CALENDAR INTEGRATIONS ────────────────────────────────────
CREATE TABLE IF NOT EXISTS calendar_integrations (
  id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider      VARCHAR(50) NOT NULL,   -- google | outlook
  access_token  TEXT NOT NULL,
  refresh_token TEXT,
  expires_at    TIMESTAMPTZ,
  calendar_id   TEXT,                   -- which calendar to sync to
  created_at    TIMESTAMPTZ DEFAULT NOW(),
  updated_at    TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(user_id, provider)
);

-- ── BOOKING SETTINGS ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS booking_settings (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id           UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  min_notice_hours  INT DEFAULT 4,      -- minimum notice before booking (hours)
  scheduling_window INT DEFAULT 14,    -- how far ahead can guests book (days)
  require_approval  BOOLEAN DEFAULT FALSE,
  created_at        TIMESTAMPTZ DEFAULT NOW(),
  updated_at        TIMESTAMPTZ DEFAULT NOW()
);

-- ── AUDIT LOG ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS audit_log (
  id         UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id    UUID REFERENCES users(id) ON DELETE SET NULL,
  action     VARCHAR(100) NOT NULL,
  entity     VARCHAR(100),
  entity_id  UUID,
  metadata   JSONB,
  ip_address INET,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ── UPDATED_AT TRIGGER ───────────────────────────────────────
CREATE OR REPLACE FUNCTION trigger_set_updated_at()
RETURNS TRIGGER AS $$
BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER set_updated_at_users         BEFORE UPDATE ON users         FOR EACH ROW EXECUTE FUNCTION trigger_set_updated_at();
CREATE TRIGGER set_updated_at_event_types   BEFORE UPDATE ON event_types   FOR EACH ROW EXECUTE FUNCTION trigger_set_updated_at();
CREATE TRIGGER set_updated_at_appointments  BEFORE UPDATE ON appointments  FOR EACH ROW EXECUTE FUNCTION trigger_set_updated_at();
