CREATE TABLE comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post TEXT NOT NULL,
  nickname TEXT NOT NULL,
  message TEXT NOT NULL,
  created TEXT NOT NULL,
  approved INTEGER NOT NULL DEFAULT 0 CHECK (approved IN (0, 1)),
  reply TEXT,
  replied TEXT
);

CREATE INDEX comments_per_post ON comments(post, approved, id DESC);
CREATE INDEX comments_for_review ON comments(approved, id DESC);
