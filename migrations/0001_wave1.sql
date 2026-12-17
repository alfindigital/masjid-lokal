PRAGMA foreign_keys = ON;

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE auth_rate_limits (
  key TEXT PRIMARY KEY,
  failures INTEGER NOT NULL DEFAULT 0,
  window_start_ms INTEGER NOT NULL
);

CREATE TABLE masjids (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  city TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  time_zone TEXT NOT NULL CHECK (time_zone IN ('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura')),
  friday_week_mode TEXT NOT NULL DEFAULT 'sat_fri' CHECK (friday_week_mode IN ('sat_fri', 'fri_thu')),
  start_date TEXT NOT NULL,
  ledger_revision INTEGER NOT NULL DEFAULT 1,
  logo_data_url TEXT,
  qris_data_url TEXT,
  qris_label TEXT NOT NULL DEFAULT '',
  public_enabled INTEGER NOT NULL DEFAULT 1 CHECK (public_enabled IN (0, 1)),
  public_show_cash INTEGER NOT NULL DEFAULT 1 CHECK (public_show_cash IN (0, 1)),
  public_show_targets INTEGER NOT NULL DEFAULT 1 CHECK (public_show_targets IN (0, 1)),
  public_show_schedules INTEGER NOT NULL DEFAULT 1 CHECK (public_show_schedules IN (0, 1)),
  public_show_seasonal INTEGER NOT NULL DEFAULT 0 CHECK (public_show_seasonal IN (0, 1)),
  created_at TEXT NOT NULL
);

CREATE TABLE memberships (
  id TEXT PRIMARY KEY,
  masjid_id TEXT NOT NULL REFERENCES masjids(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('admin', 'treasurer', 'secretary', 'auditor')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  created_at TEXT NOT NULL,
  UNIQUE (masjid_id, user_id)
);
CREATE INDEX idx_memberships_user ON memberships(user_id, status);
CREATE INDEX idx_memberships_masjid ON memberships(masjid_id, status);

CREATE TABLE invites (
  id TEXT PRIMARY KEY,
  masjid_id TEXT NOT NULL REFERENCES masjids(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('admin', 'treasurer', 'secretary', 'auditor')),
  created_by_user_id TEXT NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL,
  used_by_user_id TEXT REFERENCES users(id),
  used_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_invites_masjid ON invites(masjid_id);

CREATE TABLE funds (
  id TEXT PRIMARY KEY,
  masjid_id TEXT NOT NULL REFERENCES masjids(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  is_restricted INTEGER NOT NULL DEFAULT 0 CHECK (is_restricted IN (0, 1)),
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_funds_masjid ON funds(masjid_id, sort_order);

CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  masjid_id TEXT NOT NULL REFERENCES masjids(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_accounts_masjid ON accounts(masjid_id, sort_order);

CREATE TABLE categories (
  id TEXT PRIMARY KEY,
  masjid_id TEXT NOT NULL REFERENCES masjids(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('income', 'expense')),
  icon TEXT NOT NULL DEFAULT 'tag',
  color TEXT NOT NULL DEFAULT 'emerald',
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_categories_masjid ON categories(masjid_id, kind, sort_order);

CREATE TABLE entries (
  id TEXT PRIMARY KEY,
  masjid_id TEXT NOT NULL REFERENCES masjids(id) ON DELETE CASCADE,
  command_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('opening', 'income', 'expense', 'transfer', 'reversal', 'adjustment')),
  date TEXT NOT NULL,
  category_id TEXT REFERENCES categories(id),
  public_note TEXT NOT NULL DEFAULT '',
  private_note TEXT NOT NULL DEFAULT '',
  reversal_of TEXT REFERENCES entries(id),
  replaces_id TEXT REFERENCES entries(id),
  adjustment_of TEXT REFERENCES entries(id),
  reason TEXT,
  donor_name TEXT NOT NULL DEFAULT '',
  created_by_user_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  UNIQUE (masjid_id, command_id)
);
CREATE INDEX idx_entries_masjid_date ON entries(masjid_id, date, created_at, id);

CREATE TABLE postings (
  id TEXT PRIMARY KEY,
  masjid_id TEXT NOT NULL REFERENCES masjids(id) ON DELETE CASCADE,
  entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  fund_id TEXT NOT NULL REFERENCES funds(id),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  amount INTEGER NOT NULL
);
CREATE INDEX idx_postings_entry ON postings(entry_id);
CREATE INDEX idx_postings_masjid_cell ON postings(masjid_id, fund_id, account_id);

CREATE TABLE fund_targets (
  id TEXT PRIMARY KEY,
  masjid_id TEXT NOT NULL REFERENCES masjids(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  fund_id TEXT REFERENCES funds(id),
  category_id TEXT REFERENCES categories(id),
  target_amount INTEGER NOT NULL CHECK (target_amount > 0),
  start_date TEXT NOT NULL,
  end_date TEXT,
  is_public INTEGER NOT NULL DEFAULT 1 CHECK (is_public IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'archived')),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_targets_masjid ON fund_targets(masjid_id, status);

CREATE TABLE audit_events (
  id TEXT PRIMARY KEY,
  masjid_id TEXT NOT NULL REFERENCES masjids(id) ON DELETE CASCADE,
  actor_user_id TEXT NOT NULL REFERENCES users(id),
  module TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_ids_json TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  command_id TEXT NOT NULL,
  revision_after INTEGER,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_audit_masjid_time ON audit_events(masjid_id, created_at);
