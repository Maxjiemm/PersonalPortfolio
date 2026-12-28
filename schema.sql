-- max_with_a_camera — Cloudflare D1 (SQLite) Schema
-- Run locally:  npx wrangler d1 execute max-with-a-camera-db --local --file=./schema.sql
-- Run remote:   npx wrangler d1 execute max-with-a-camera-db --remote --file=./schema.sql

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS admin_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS galleries (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  client_name TEXT NOT NULL,
  shoot_date TEXT NOT NULL,
  hero_layout TEXT NOT NULL DEFAULT 'triptych' CHECK (hero_layout IN ('single', 'split', 'triptych', 'quad')),
  hero_photo_ids TEXT NOT NULL DEFAULT '[]',
  access_pin_hash TEXT,
  allow_proof_download INTEGER NOT NULL DEFAULT 1,
  is_listed INTEGER NOT NULL DEFAULT 0,
  watermark_preset TEXT NOT NULL DEFAULT 'lower-third' CHECK (watermark_preset IN ('lower-third', 'centered', 'diagonal')),
  delivery_token TEXT UNIQUE,
  delivery_scope TEXT NOT NULL DEFAULT 'liked' CHECK (delivery_scope IN ('liked', 'all')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS photos (
  id TEXT PRIMARY KEY,
  gallery_id TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  preview_key TEXT NOT NULL,
  original_key TEXT NOT NULL,
  width INTEGER NOT NULL DEFAULT 1600,
  height INTEGER NOT NULL DEFAULT 1067,
  original_size_bytes INTEGER NOT NULL DEFAULT 0,
  preview_size_bytes INTEGER NOT NULL DEFAULT 0,
  original_bytes INTEGER NOT NULL DEFAULT 0,
  preview_bytes INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_seeded INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (gallery_id) REFERENCES galleries(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS photo_reactions (
  id TEXT PRIMARY KEY,
  photo_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  reaction TEXT NOT NULL CHECK (reaction IN ('like', 'dislike')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (photo_id, session_id),
  FOREIGN KEY (photo_id) REFERENCES photos(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS photo_comments (
  id TEXT PRIMARY KEY,
  photo_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (photo_id) REFERENCES photos(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS portfolio_items (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '',
  client_name TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  year TEXT NOT NULL DEFAULT '',
  image_key TEXT NOT NULL,
  width INTEGER NOT NULL DEFAULT 1600,
  height INTEGER NOT NULL DEFAULT 1200,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  priority INTEGER NOT NULL DEFAULT 0,
  featured INTEGER NOT NULL DEFAULT 0,
  is_seeded INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS gallery_views (
  id TEXT PRIMARY KEY,
  gallery_id TEXT NOT NULL,
  session_id TEXT NOT NULL DEFAULT '',
  view_type TEXT NOT NULL DEFAULT 'proofing' CHECK (view_type IN ('proofing', 'delivery')),
  viewed_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (gallery_id) REFERENCES galleries(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS bookings (
  id TEXT PRIMARY KEY,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  shoot_type TEXT NOT NULL DEFAULT '',
  preferred_date TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'replied', 'booked', 'archived')),
  email_status TEXT NOT NULL DEFAULT 'not_configured' CHECK (email_status IN ('sent', 'not_configured', 'failed')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS nas_shares (
  id TEXT PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  root_path TEXT NOT NULL,
  allow_uploads INTEGER NOT NULL DEFAULT 1,
  max_file_mb INTEGER NOT NULL DEFAULT 50,
  max_total_mb INTEGER NOT NULL DEFAULT 2048,
  total_uploaded_bytes INTEGER NOT NULL DEFAULT 0,
  access_pin_hash TEXT,
  expires_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS site_visits (
  id TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  section TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT 'UNKNOWN',
  session_id TEXT NOT NULL DEFAULT '',
  visited_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS site_errors (
  id TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  status_code INTEGER NOT NULL DEFAULT 500,
  error_kind TEXT NOT NULL DEFAULT 'server_error',
  country TEXT NOT NULL DEFAULT 'UNKNOWN',
  occurred_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_galleries_slug ON galleries(slug);
CREATE INDEX IF NOT EXISTS idx_galleries_delivery_token ON galleries(delivery_token);
CREATE INDEX IF NOT EXISTS idx_photos_gallery_sort ON photos(gallery_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_reactions_photo ON photo_reactions(photo_id);
CREATE INDEX IF NOT EXISTS idx_comments_photo ON photo_comments(photo_id, created_at);
CREATE INDEX IF NOT EXISTS idx_portfolio_sort ON portfolio_items(priority DESC, sort_order ASC);
CREATE INDEX IF NOT EXISTS idx_gallery_views_gallery_date ON gallery_views(gallery_id, viewed_at);
CREATE INDEX IF NOT EXISTS idx_bookings_status_created ON bookings(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_nas_shares_token ON nas_shares(token);
CREATE INDEX IF NOT EXISTS idx_nas_shares_root ON nas_shares(root_path);
CREATE INDEX IF NOT EXISTS idx_site_visits_time ON site_visits(visited_at);
CREATE INDEX IF NOT EXISTS idx_site_visits_path ON site_visits(path, visited_at);
CREATE INDEX IF NOT EXISTS idx_site_visits_country ON site_visits(country, visited_at);
CREATE INDEX IF NOT EXISTS idx_site_errors_time ON site_errors(occurred_at);
