CREATE TABLE IF NOT EXISTS shop_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS inquiries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  inquiry_no TEXT NOT NULL UNIQUE,
  client_request_id TEXT NOT NULL UNIQUE,
  lookup_hash TEXT NOT NULL,
  ip_hash TEXT NOT NULL DEFAULT '',
  customer_name TEXT NOT NULL DEFAULT '',
  customer_contact TEXT NOT NULL,
  customer_address TEXT NOT NULL DEFAULT '',
  customer_note TEXT NOT NULL DEFAULT '',
  shipping TEXT NOT NULL DEFAULT 'pickup',
  rush INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'new',
  currency TEXT NOT NULL DEFAULT 'CNY',
  total_estimate REAL NOT NULL,
  quoted_price REAL,
  merchant_note TEXT NOT NULL DEFAULT '',
  internal_note TEXT NOT NULL DEFAULT '',
  payload_json TEXT NOT NULL,
  breakdown_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_inquiries_status_created ON inquiries(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_inquiries_created ON inquiries(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_inquiries_ip_rate ON inquiries(ip_hash, created_at);
