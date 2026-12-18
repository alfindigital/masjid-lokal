CREATE TABLE zakat_periods (
  id TEXT PRIMARY KEY,
  masjid_id TEXT NOT NULL REFERENCES masjids(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  year INTEGER NOT NULL CHECK (year BETWEEN 2000 AND 2200),
  fitrah_money_per_person INTEGER NOT NULL CHECK (fitrah_money_per_person >= 0),
  fitrah_rice_grams_per_person INTEGER NOT NULL DEFAULT 2500 CHECK (fitrah_rice_grams_per_person >= 0),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_zakat_periods_masjid ON zakat_periods(masjid_id, year, status);

CREATE TABLE zakat_receipts (
  id TEXT PRIMARY KEY,
  masjid_id TEXT NOT NULL REFERENCES masjids(id) ON DELETE CASCADE,
  period_id TEXT NOT NULL REFERENCES zakat_periods(id) ON DELETE CASCADE,
  command_id TEXT NOT NULL,
  date TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('fitrah', 'mal', 'fidyah', 'infak_zakat')),
  muzaki_name TEXT NOT NULL,
  soul_count INTEGER NOT NULL DEFAULT 1 CHECK (soul_count >= 1),
  money_amount INTEGER NOT NULL DEFAULT 0 CHECK (money_amount >= 0),
  rice_grams INTEGER NOT NULL DEFAULT 0 CHECK (rice_grams >= 0),
  note TEXT NOT NULL DEFAULT '',
  created_by_user_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  UNIQUE (masjid_id, command_id),
  CHECK (money_amount > 0 OR rice_grams > 0)
);
CREATE INDEX idx_zakat_receipts_period ON zakat_receipts(masjid_id, period_id, date);

CREATE TABLE zakat_mustahiks (
  id TEXT PRIMARY KEY,
  masjid_id TEXT NOT NULL REFERENCES masjids(id) ON DELETE CASCADE,
  period_id TEXT NOT NULL REFERENCES zakat_periods(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  asnaf TEXT NOT NULL CHECK (asnaf IN ('fakir', 'miskin', 'amil', 'mualaf', 'riqab', 'gharimin', 'fisabilillah', 'ibnu_sabil')),
  area TEXT NOT NULL DEFAULT '',
  priority_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX idx_zakat_mustahiks_period ON zakat_mustahiks(masjid_id, period_id, asnaf);

CREATE TABLE zakat_distributions (
  id TEXT PRIMARY KEY,
  masjid_id TEXT NOT NULL REFERENCES masjids(id) ON DELETE CASCADE,
  period_id TEXT NOT NULL REFERENCES zakat_periods(id) ON DELETE CASCADE,
  mustahik_id TEXT NOT NULL REFERENCES zakat_mustahiks(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  money_amount INTEGER NOT NULL DEFAULT 0 CHECK (money_amount >= 0),
  rice_grams INTEGER NOT NULL DEFAULT 0 CHECK (rice_grams >= 0),
  status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'distributed')),
  distributed_at TEXT,
  actor_user_id TEXT NOT NULL REFERENCES users(id),
  CHECK (money_amount > 0 OR rice_grams > 0)
);
CREATE INDEX idx_zakat_distributions_period ON zakat_distributions(masjid_id, period_id, status);

CREATE TABLE qurban_periods (
  id TEXT PRIMARY KEY,
  masjid_id TEXT NOT NULL REFERENCES masjids(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  year INTEGER NOT NULL CHECK (year BETWEEN 2000 AND 2200),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_qurban_periods_masjid ON qurban_periods(masjid_id, year, status);

CREATE TABLE qurban_animals (
  id TEXT PRIMARY KEY,
  masjid_id TEXT NOT NULL REFERENCES masjids(id) ON DELETE CASCADE,
  period_id TEXT NOT NULL REFERENCES qurban_periods(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  species TEXT NOT NULL CHECK (species IN ('cow', 'goat', 'sheep')),
  max_shares INTEGER NOT NULL CHECK ((species = 'cow' AND max_shares BETWEEN 1 AND 7) OR (species IN ('goat', 'sheep') AND max_shares = 1)),
  price_per_share INTEGER NOT NULL DEFAULT 0 CHECK (price_per_share >= 0),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'full', 'slaughtered', 'distributed')),
  notes TEXT NOT NULL DEFAULT '',
  UNIQUE (masjid_id, period_id, code)
);
CREATE INDEX idx_qurban_animals_period ON qurban_animals(masjid_id, period_id, status);

CREATE TABLE qurban_participants (
  id TEXT PRIMARY KEY,
  masjid_id TEXT NOT NULL REFERENCES masjids(id) ON DELETE CASCADE,
  animal_id TEXT NOT NULL REFERENCES qurban_animals(id) ON DELETE CASCADE,
  participant_name TEXT NOT NULL,
  on_behalf_of TEXT NOT NULL DEFAULT '',
  paid_amount INTEGER NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid', 'partial', 'paid')),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_qurban_participants_animal ON qurban_participants(masjid_id, animal_id);

CREATE TABLE qurban_distributions (
  id TEXT PRIMARY KEY,
  masjid_id TEXT NOT NULL REFERENCES masjids(id) ON DELETE CASCADE,
  period_id TEXT NOT NULL REFERENCES qurban_periods(id) ON DELETE CASCADE,
  recipient_group TEXT NOT NULL,
  packet_count INTEGER NOT NULL CHECK (packet_count > 0),
  distributed_at TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_qurban_distributions_period ON qurban_distributions(masjid_id, period_id);

CREATE TABLE tv_settings (
  masjid_id TEXT PRIMARY KEY REFERENCES masjids(id) ON DELETE CASCADE,
  latitude REAL NOT NULL DEFAULT -6.2088 CHECK (latitude BETWEEN -90 AND 90),
  longitude REAL NOT NULL DEFAULT 106.8456 CHECK (longitude BETWEEN -180 AND 180),
  calc_method TEXT NOT NULL DEFAULT 'kemenag' CHECK (calc_method IN ('kemenag')),
  offset_subuh INTEGER NOT NULL DEFAULT 0 CHECK (offset_subuh BETWEEN -60 AND 60),
  offset_dzuhur INTEGER NOT NULL DEFAULT 0 CHECK (offset_dzuhur BETWEEN -60 AND 60),
  offset_ashar INTEGER NOT NULL DEFAULT 0 CHECK (offset_ashar BETWEEN -60 AND 60),
  offset_maghrib INTEGER NOT NULL DEFAULT 0 CHECK (offset_maghrib BETWEEN -60 AND 60),
  offset_isya INTEGER NOT NULL DEFAULT 0 CHECK (offset_isya BETWEEN -60 AND 60),
  slide_seconds INTEGER NOT NULL DEFAULT 12 CHECK (slide_seconds BETWEEN 5 AND 120),
  show_cash INTEGER NOT NULL DEFAULT 1 CHECK (show_cash IN (0, 1)),
  show_schedules INTEGER NOT NULL DEFAULT 1 CHECK (show_schedules IN (0, 1)),
  show_targets INTEGER NOT NULL DEFAULT 1 CHECK (show_targets IN (0, 1)),
  show_announcements INTEGER NOT NULL DEFAULT 1 CHECK (show_announcements IN (0, 1)),
  show_qris INTEGER NOT NULL DEFAULT 1 CHECK (show_qris IN (0, 1)),
  theme TEXT NOT NULL DEFAULT 'dark_emerald' CHECK (theme IN ('dark_emerald', 'high_contrast_light')),
  updated_at TEXT NOT NULL
);
