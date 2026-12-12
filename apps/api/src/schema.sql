-- FINORA relational schema. Monetary amounts are INTEGER minor units unless
-- noted (investment prices/units are REAL because they need >2 decimals).
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  base_currency TEXT NOT NULL DEFAULT 'EUR',
  timezone TEXT NOT NULL DEFAULT 'Europe/Madrid',
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  user_agent TEXT
);

CREATE TABLE IF NOT EXISTS profiles (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  answers_json TEXT NOT NULL,
  report_json TEXT NOT NULL,
  completed_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  min_balance INTEGER NOT NULL DEFAULT 0,
  emergency_months INTEGER NOT NULL DEFAULT 3,
  income_variable INTEGER NOT NULL DEFAULT 0,
  monthly_saving_target INTEGER NOT NULL DEFAULT 0,
  monthly_income_expected INTEGER NOT NULL DEFAULT 0,
  notify_json TEXT NOT NULL DEFAULT '{"budget":true,"lowBalance":true,"upcoming":true,"categoryIncrease":true,"goals":true,"subscriptions":true,"investments":true}'
);

CREATE TABLE IF NOT EXISTS bank_connections (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  institution TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | active | expired | revoked | error
  consent_expires_at TEXT,
  last_sync_at TEXT,
  external_ref TEXT, -- provider requisition / connection id (never bank credentials)
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'EUR',
  opening_balance INTEGER NOT NULL DEFAULT 0,
  opening_date TEXT NOT NULL,
  institution TEXT,
  source TEXT NOT NULL DEFAULT 'manual', -- manual | bank
  bank_connection_id INTEGER REFERENCES bank_connections(id) ON DELETE SET NULL,
  synced_balance INTEGER, -- last balance reported by the bank (never overwritten by estimates)
  synced_at TEXT,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_accounts_user ON accounts(user_id);

CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'expense', -- expense | income
  grp TEXT NOT NULL DEFAULT 'other',
  color TEXT,
  archived INTEGER NOT NULL DEFAULT 0,
  UNIQUE(user_id, name, kind)
);

CREATE TABLE IF NOT EXISTS budget_limits (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  effective_from TEXT NOT NULL, -- YYYY-MM
  monthly INTEGER,
  weekly INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(category_id, effective_from)
);

CREATE TABLE IF NOT EXISTS import_batches (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  rows_total INTEGER NOT NULL DEFAULT 0,
  rows_imported INTEGER NOT NULL DEFAULT 0,
  rows_duplicates INTEGER NOT NULL DEFAULT 0,
  rows_errors INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS receipts (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | parsed | confirmed | discarded
  merchant TEXT, date TEXT, total INTEGER, tax INTEGER, currency TEXT,
  extracted_json TEXT,
  storage_key TEXT, -- encrypted object storage key; deleted on user request
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  kind TEXT NOT NULL,
  concept TEXT NOT NULL,
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL,
  base_amount INTEGER NOT NULL CHECK (base_amount > 0),
  fx_rate REAL, fx_source TEXT, fx_at TEXT,
  account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  to_account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  to_amount INTEGER,
  payment_method TEXT,
  notes TEXT,
  source TEXT NOT NULL DEFAULT 'manual', -- manual | import | bank | broker | ocr
  import_batch_id INTEGER REFERENCES import_batches(id) ON DELETE SET NULL,
  external_id TEXT,
  fingerprint TEXT,
  receipt_id INTEGER REFERENCES receipts(id) ON DELETE SET NULL,
  scheduled_payment_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_tx_user_date ON transactions(user_id, date);
CREATE INDEX IF NOT EXISTS idx_tx_fp ON transactions(user_id, fingerprint);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tx_external ON transactions(user_id, source, external_id) WHERE external_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS savings_goals (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'other', -- emergency | purchase | home | travel | other
  period TEXT NOT NULL DEFAULT 'custom', -- monthly | annual | custom
  target INTEGER NOT NULL,
  account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  target_date TEXT,
  monthly_contribution INTEGER NOT NULL DEFAULT 0,
  achieved_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS goal_contributions (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  goal_id INTEGER NOT NULL REFERENCES savings_goals(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  amount INTEGER NOT NULL,
  note TEXT
);

CREATE TABLE IF NOT EXISTS wealth_goals (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  measure TEXT NOT NULL DEFAULT 'net_worth', -- net_worth | liquidity | invested
  target INTEGER NOT NULL,
  target_date TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS assets (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'EUR',
  notes TEXT,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS asset_valuations (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  value INTEGER NOT NULL,
  source TEXT NOT NULL DEFAULT 'manual' -- manual | market | estimate
);

CREATE TABLE IF NOT EXISTS liabilities (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'EUR',
  interest_rate REAL,
  monthly_payment INTEGER,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS liability_balances (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  liability_id INTEGER NOT NULL REFERENCES liabilities(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  outstanding INTEGER NOT NULL,
  source TEXT NOT NULL DEFAULT 'manual'
);

-- Exchange rates. user_id NULL = provider rate shared by all users.
CREATE TABLE IF NOT EXISTS currency_rates (
  id INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  base TEXT NOT NULL,
  quote TEXT NOT NULL,
  rate REAL NOT NULL CHECK (rate > 0),
  date TEXT NOT NULL,
  source TEXT NOT NULL, -- manual | ecb | provider name
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_fx ON currency_rates(base, quote, date);

CREATE TABLE IF NOT EXISTS broker_connections (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL, broker TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  last_sync_at TEXT, external_ref TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS investment_positions (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  ticker TEXT, isin TEXT, market TEXT,
  asset_class TEXT NOT NULL DEFAULT 'etf',
  currency TEXT NOT NULL DEFAULT 'EUR',
  -- Broker cash account debited/credited by buys, sells and dividends (optional).
  account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  source TEXT NOT NULL DEFAULT 'manual', -- manual | broker
  broker_connection_id INTEGER REFERENCES broker_connections(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS investment_transactions (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  position_id INTEGER NOT NULL REFERENCES investment_positions(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  type TEXT NOT NULL, -- buy | sell | dividend | fee | split
  units REAL NOT NULL DEFAULT 0,
  price REAL NOT NULL DEFAULT 0,
  fee REAL NOT NULL DEFAULT 0,
  fx_rate REAL NOT NULL DEFAULT 1,
  amount REAL,
  withholding REAL,
  source TEXT NOT NULL DEFAULT 'manual',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Quotes: status tells the user exactly what kind of price it is.
CREATE TABLE IF NOT EXISTS market_quotes (
  id INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, -- set for manual prices
  position_id INTEGER REFERENCES investment_positions(id) ON DELETE CASCADE,
  symbol TEXT,
  price REAL NOT NULL,
  currency TEXT NOT NULL,
  as_of TEXT NOT NULL,
  timezone TEXT,
  market TEXT,
  source TEXT NOT NULL, -- manual | provider name
  status TEXT NOT NULL -- realtime | delayed | close | nav | manual
);

CREATE TABLE IF NOT EXISTS scheduled_payments (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'expense', -- income | expense | saving | investment
  amount INTEGER NOT NULL,
  account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  next_date TEXT NOT NULL,
  frequency TEXT NOT NULL DEFAULT 'monthly', -- once | weekly | monthly | quarterly | yearly
  remind_days_before INTEGER NOT NULL DEFAULT 2,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'detected', -- detected | reviewed | marked_cancelled | ignored
  note TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_id, key)
);

CREATE TABLE IF NOT EXISTS tax_records (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  year INTEGER NOT NULL,
  kind TEXT NOT NULL, -- interest | withholding | corporate_action | other
  description TEXT NOT NULL,
  amount INTEGER NOT NULL,
  date TEXT NOT NULL,
  pending_info INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS financial_health_scores (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  month TEXT NOT NULL,
  total INTEGER,
  complete INTEGER NOT NULL,
  dimensions_json TEXT NOT NULL,
  computed_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_id, month)
);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'info', -- info | warning | critical | success
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  dedupe_key TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  read_at TEXT,
  UNIQUE(user_id, dedupe_key)
);

CREATE TABLE IF NOT EXISTS financial_reports (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  period TEXT NOT NULL, -- month | quarter | year
  period_key TEXT NOT NULL,
  format TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  actor TEXT NOT NULL, -- user | system | import | bank | broker | market | ai
  entity TEXT NOT NULL,
  entity_id INTEGER,
  action TEXT NOT NULL, -- create | update | delete | login | export | ...
  before_json TEXT,
  after_json TEXT,
  source TEXT NOT NULL DEFAULT 'manual'
);
CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_logs(user_id, at);
