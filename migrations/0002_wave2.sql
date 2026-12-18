CREATE TABLE friday_schedules (
  id TEXT PRIMARY KEY,
  masjid_id TEXT NOT NULL REFERENCES masjids(id) ON DELETE CASCADE,
  friday_date TEXT NOT NULL,
  khatib TEXT NOT NULL,
  imam TEXT NOT NULL DEFAULT '',
  muazin TEXT NOT NULL DEFAULT '',
  bilal TEXT NOT NULL DEFAULT '',
  topic TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  updated_by_user_id TEXT NOT NULL REFERENCES users(id),
  updated_at TEXT NOT NULL,
  UNIQUE (masjid_id, friday_date)
);
CREATE INDEX idx_friday_schedules_masjid_date ON friday_schedules(masjid_id, friday_date);

CREATE TABLE regular_studies (
  id TEXT PRIMARY KEY,
  masjid_id TEXT NOT NULL REFERENCES masjids(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  day_of_week INTEGER NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  start_time TEXT NOT NULL,
  speaker TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  notes TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_regular_studies_masjid_day ON regular_studies(masjid_id, is_active, day_of_week, start_time);

CREATE TABLE announcements (
  id TEXT PRIMARY KEY,
  masjid_id TEXT NOT NULL REFERENCES masjids(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  starts_at TEXT NOT NULL,
  ends_at TEXT,
  show_on_public INTEGER NOT NULL DEFAULT 1 CHECK (show_on_public IN (0, 1)),
  show_on_tv INTEGER NOT NULL DEFAULT 1 CHECK (show_on_tv IN (0, 1)),
  created_by_user_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  CHECK (ends_at IS NULL OR ends_at >= starts_at)
);
CREATE INDEX idx_announcements_masjid_dates ON announcements(masjid_id, starts_at, ends_at);

CREATE TABLE inventory_items (
  id TEXT PRIMARY KEY,
  masjid_id TEXT NOT NULL REFERENCES masjids(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '',
  quantity INTEGER NOT NULL CHECK (quantity >= 0),
  unit TEXT NOT NULL DEFAULT 'unit',
  location TEXT NOT NULL DEFAULT '',
  condition TEXT NOT NULL DEFAULT 'good' CHECK (condition IN ('good', 'needs_repair', 'damaged', 'disposed')),
  acquired_year INTEGER,
  source TEXT NOT NULL DEFAULT 'beli' CHECK (source IN ('wakaf', 'beli', 'hibah')),
  notes TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  UNIQUE (masjid_id, code)
);
CREATE INDEX idx_inventory_items_masjid_cond ON inventory_items(masjid_id, condition, name);

CREATE TABLE inventory_logs (
  id TEXT PRIMARY KEY,
  masjid_id TEXT NOT NULL REFERENCES masjids(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
  actor_user_id TEXT NOT NULL REFERENCES users(id),
  action TEXT NOT NULL CHECK (action IN ('create', 'update', 'adjust_qty', 'condition_change')),
  delta_qty INTEGER NOT NULL DEFAULT 0,
  condition_after TEXT NOT NULL CHECK (condition_after IN ('good', 'needs_repair', 'damaged', 'disposed')),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX idx_inventory_logs_item_time ON inventory_logs(masjid_id, item_id, created_at);
