-- Editable site text (one row per setting).
CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- People (and pets) shown in "The Family".
CREATE TABLE members (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  role       TEXT NOT NULL DEFAULT '',
  bio        TEXT NOT NULL DEFAULT '',
  photo_key  TEXT,
  sort       INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Gallery photos; the image files live in R2 under photo_key.
CREATE TABLE photos (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  photo_key  TEXT NOT NULL,
  caption    TEXT NOT NULL DEFAULT '',
  width      INTEGER,
  height     INTEGER,
  sort       INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO settings (key, value) VALUES
  ('tagline',       'Est. in Columbus, Ohio'),
  ('intro',         'A little corner of the internet for the Lynch family — where we live, what we love, and how to find us.'),
  ('family_intro',  'The people who make Lynchshire home.'),
  ('gallery_intro', 'A few of our favorite moments.'),
  ('contact_email', 'hello@lynchshire.com');
