-- FINORA relational schema (PostgreSQL). Monetary amounts are BIGINT minor units
-- unless noted (investment prices/units are DOUBLE PRECISION: they need >2 decimals).
-- Idempotent: runs on every start. Later changes go at the end as ALTER ... IF NOT EXISTS.

CREATE OR REPLACE FUNCTION finora_now() RETURNS text LANGUAGE sql STABLE AS
$$ SELECT to_char(timezone('utc', now()), 'YYYY-MM-DD HH24:MI:SS') $$;

CREATE TABLE IF NOT EXISTS users (
  id BIGSERIAL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE, -- stored lower-case
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  base_currency TEXT NOT NULL DEFAULT 'EUR',
  timezone TEXT NOT NULL DEFAULT 'Europe/Madrid',
  is_demo BIGINT NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (finora_now())
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (finora_now()),
  expires_at TEXT NOT NULL,
  user_agent TEXT
);

CREATE TABLE IF NOT EXISTS profiles (
  user_id BIGSERIAL PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  answers_json TEXT NOT NULL,
  report_json TEXT NOT NULL,
  completed_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  user_id BIGSERIAL PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  min_balance BIGINT NOT NULL DEFAULT 0,
  emergency_months BIGINT NOT NULL DEFAULT 3,
  income_variable BIGINT NOT NULL DEFAULT 0,
  monthly_saving_target BIGINT NOT NULL DEFAULT 0,
  monthly_income_expected BIGINT NOT NULL DEFAULT 0,
  notify_json TEXT NOT NULL DEFAULT '{"budget":true,"lowBalance":true,"upcoming":true,"categoryIncrease":true,"goals":true,"subscriptions":true,"investments":true}'
);

CREATE TABLE IF NOT EXISTS bank_connections (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  institution TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | active | expired | revoked | error
  consent_expires_at TEXT,
  last_sync_at TEXT,
  external_ref TEXT, -- provider requisition / connection id (never bank credentials)
  created_at TEXT NOT NULL DEFAULT (finora_now())
);

CREATE TABLE IF NOT EXISTS accounts (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'EUR',
  opening_balance BIGINT NOT NULL DEFAULT 0,
  opening_date TEXT NOT NULL,
  institution TEXT,
  source TEXT NOT NULL DEFAULT 'manual', -- manual | bank
  bank_connection_id BIGINT REFERENCES bank_connections(id) ON DELETE SET NULL,
  synced_balance BIGINT, -- last balance reported by the bank (never overwritten by estimates)
  synced_at TEXT,
  archived BIGINT NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (finora_now())
);
CREATE INDEX IF NOT EXISTS idx_accounts_user ON accounts(user_id);

CREATE TABLE IF NOT EXISTS categories (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'expense', -- expense | income
  grp TEXT NOT NULL DEFAULT 'other',
  color TEXT,
  archived BIGINT NOT NULL DEFAULT 0,
  UNIQUE(user_id, name, kind)
);

CREATE TABLE IF NOT EXISTS budget_limits (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category_id BIGINT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  effective_from TEXT NOT NULL, -- YYYY-MM
  monthly BIGINT,
  weekly BIGINT,
  created_at TEXT NOT NULL DEFAULT (finora_now()),
  UNIQUE(category_id, effective_from)
);

CREATE TABLE IF NOT EXISTS import_batches (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  account_id BIGINT REFERENCES accounts(id) ON DELETE SET NULL,
  rows_total BIGINT NOT NULL DEFAULT 0,
  rows_imported BIGINT NOT NULL DEFAULT 0,
  rows_duplicates BIGINT NOT NULL DEFAULT 0,
  rows_errors BIGINT NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (finora_now())
);

CREATE TABLE IF NOT EXISTS receipts (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | parsed | confirmed | discarded
  merchant TEXT, date TEXT, total BIGINT, tax BIGINT, currency TEXT,
  extracted_json TEXT,
  storage_key TEXT, -- encrypted object storage key; deleted on user request
  created_at TEXT NOT NULL DEFAULT (finora_now())
);

CREATE TABLE IF NOT EXISTS transactions (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  kind TEXT NOT NULL,
  concept TEXT NOT NULL,
  category_id BIGINT REFERENCES categories(id) ON DELETE SET NULL,
  amount BIGINT NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL,
  base_amount BIGINT NOT NULL CHECK (base_amount > 0),
  fx_rate DOUBLE PRECISION, fx_source TEXT, fx_at TEXT,
  account_id BIGINT REFERENCES accounts(id) ON DELETE SET NULL,
  to_account_id BIGINT REFERENCES accounts(id) ON DELETE SET NULL,
  to_amount BIGINT,
  payment_method TEXT,
  notes TEXT,
  source TEXT NOT NULL DEFAULT 'manual', -- manual | import | bank | broker | ocr
  import_batch_id BIGINT REFERENCES import_batches(id) ON DELETE SET NULL,
  external_id TEXT,
  fingerprint TEXT,
  receipt_id BIGINT REFERENCES receipts(id) ON DELETE SET NULL,
  scheduled_payment_id BIGINT,
  created_at TEXT NOT NULL DEFAULT (finora_now()),
  updated_at TEXT NOT NULL DEFAULT (finora_now())
);
CREATE INDEX IF NOT EXISTS idx_tx_user_date ON transactions(user_id, date);
CREATE INDEX IF NOT EXISTS idx_tx_fp ON transactions(user_id, fingerprint);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tx_external ON transactions(user_id, source, external_id) WHERE external_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS savings_goals (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'other', -- emergency | purchase | home | travel | other
  period TEXT NOT NULL DEFAULT 'custom', -- monthly | annual | custom
  target BIGINT NOT NULL,
  account_id BIGINT REFERENCES accounts(id) ON DELETE SET NULL,
  target_date TEXT,
  monthly_contribution BIGINT NOT NULL DEFAULT 0,
  achieved_at TEXT,
  created_at TEXT NOT NULL DEFAULT (finora_now())
);

CREATE TABLE IF NOT EXISTS goal_contributions (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  goal_id BIGINT NOT NULL REFERENCES savings_goals(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  amount BIGINT NOT NULL,
  note TEXT
);

CREATE TABLE IF NOT EXISTS wealth_goals (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  measure TEXT NOT NULL DEFAULT 'net_worth', -- net_worth | liquidity | invested
  target BIGINT NOT NULL,
  target_date TEXT,
  created_at TEXT NOT NULL DEFAULT (finora_now())
);

CREATE TABLE IF NOT EXISTS assets (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'EUR',
  notes TEXT,
  archived BIGINT NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (finora_now())
);

CREATE TABLE IF NOT EXISTS asset_valuations (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  asset_id BIGINT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  value BIGINT NOT NULL,
  source TEXT NOT NULL DEFAULT 'manual' -- manual | market | estimate
);

CREATE TABLE IF NOT EXISTS liabilities (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'EUR',
  interest_rate DOUBLE PRECISION,
  monthly_payment BIGINT,
  archived BIGINT NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (finora_now())
);

CREATE TABLE IF NOT EXISTS liability_balances (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  liability_id BIGINT NOT NULL REFERENCES liabilities(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  outstanding BIGINT NOT NULL,
  source TEXT NOT NULL DEFAULT 'manual'
);

-- Exchange rates. user_id NULL = provider rate shared by all users.
CREATE TABLE IF NOT EXISTS currency_rates (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,
  base TEXT NOT NULL,
  quote TEXT NOT NULL,
  rate DOUBLE PRECISION NOT NULL CHECK (rate > 0),
  date TEXT NOT NULL,
  source TEXT NOT NULL, -- manual | ecb | provider name
  created_at TEXT NOT NULL DEFAULT (finora_now())
);
CREATE INDEX IF NOT EXISTS idx_fx ON currency_rates(base, quote, date);

CREATE TABLE IF NOT EXISTS broker_connections (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL, broker TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  last_sync_at TEXT, external_ref TEXT,
  created_at TEXT NOT NULL DEFAULT (finora_now())
);

CREATE TABLE IF NOT EXISTS investment_positions (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  ticker TEXT, isin TEXT, market TEXT,
  asset_class TEXT NOT NULL DEFAULT 'etf',
  currency TEXT NOT NULL DEFAULT 'EUR',
  -- Broker cash account debited/credited by buys, sells and dividends (optional).
  account_id BIGINT REFERENCES accounts(id) ON DELETE SET NULL,
  source TEXT NOT NULL DEFAULT 'manual', -- manual | broker
  broker_connection_id BIGINT REFERENCES broker_connections(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (finora_now())
);

CREATE TABLE IF NOT EXISTS investment_transactions (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  position_id BIGINT NOT NULL REFERENCES investment_positions(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  type TEXT NOT NULL, -- buy | sell | dividend | fee | split
  units DOUBLE PRECISION NOT NULL DEFAULT 0,
  price DOUBLE PRECISION NOT NULL DEFAULT 0,
  fee DOUBLE PRECISION NOT NULL DEFAULT 0,
  fx_rate DOUBLE PRECISION NOT NULL DEFAULT 1,
  amount DOUBLE PRECISION,
  withholding DOUBLE PRECISION,
  source TEXT NOT NULL DEFAULT 'manual',
  created_at TEXT NOT NULL DEFAULT (finora_now())
);

-- Quotes: status tells the user exactly what kind of price it is.
CREATE TABLE IF NOT EXISTS market_quotes (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT REFERENCES users(id) ON DELETE CASCADE, -- set for manual prices
  position_id BIGINT REFERENCES investment_positions(id) ON DELETE CASCADE,
  symbol TEXT,
  price DOUBLE PRECISION NOT NULL,
  currency TEXT NOT NULL,
  as_of TEXT NOT NULL,
  timezone TEXT,
  market TEXT,
  source TEXT NOT NULL, -- manual | provider name
  status TEXT NOT NULL -- realtime | delayed | close | nav | manual
);

CREATE TABLE IF NOT EXISTS scheduled_payments (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'expense', -- income | expense | saving | investment
  amount BIGINT NOT NULL,
  account_id BIGINT REFERENCES accounts(id) ON DELETE SET NULL,
  category_id BIGINT REFERENCES categories(id) ON DELETE SET NULL,
  next_date TEXT NOT NULL,
  frequency TEXT NOT NULL DEFAULT 'monthly', -- once | weekly | monthly | quarterly | yearly
  remind_days_before BIGINT NOT NULL DEFAULT 2,
  active BIGINT NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (finora_now())
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'detected', -- detected | reviewed | marked_cancelled | ignored
  note TEXT,
  updated_at TEXT NOT NULL DEFAULT (finora_now()),
  UNIQUE(user_id, key)
);

CREATE TABLE IF NOT EXISTS tax_records (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  year BIGINT NOT NULL,
  kind TEXT NOT NULL, -- interest | withholding | corporate_action | other
  description TEXT NOT NULL,
  amount BIGINT NOT NULL,
  date TEXT NOT NULL,
  pending_info BIGINT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS financial_health_scores (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  month TEXT NOT NULL,
  total BIGINT,
  complete BIGINT NOT NULL,
  dimensions_json TEXT NOT NULL,
  computed_at TEXT NOT NULL DEFAULT (finora_now()),
  UNIQUE(user_id, month)
);

CREATE TABLE IF NOT EXISTS notifications (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'info', -- info | warning | critical | success
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  dedupe_key TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (finora_now()),
  read_at TEXT,
  UNIQUE(user_id, dedupe_key)
);

CREATE TABLE IF NOT EXISTS financial_reports (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  period TEXT NOT NULL, -- month | quarter | year
  period_key TEXT NOT NULL,
  format TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (finora_now())
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  at TEXT NOT NULL DEFAULT (finora_now()),
  actor TEXT NOT NULL, -- user | system | import | bank | broker | market | ai
  entity TEXT NOT NULL,
  entity_id BIGINT,
  action TEXT NOT NULL, -- create | update | delete | login | export | ...
  before_json TEXT,
  after_json TEXT,
  source TEXT NOT NULL DEFAULT 'manual'
);
CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_logs(user_id, at);

-- ─── v2: recurring movements, account recovery ─────────────────────────────
-- remind: only shows in the calendar · confirm: asks to confirm when due · auto: registers it when due
ALTER TABLE scheduled_payments ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'remind';
ALTER TABLE scheduled_payments ADD COLUMN IF NOT EXISTS concept TEXT;
-- Destination of recurring saving/investment contributions.
ALTER TABLE scheduled_payments ADD COLUMN IF NOT EXISTS to_account_id BIGINT REFERENCES accounts(id) ON DELETE SET NULL;
-- Hash of the one-time recovery code shown to the user (never the code itself).
ALTER TABLE users ADD COLUMN IF NOT EXISTS recovery_hash TEXT;

-- Email password reset (only active when an email provider is configured).
CREATE TABLE IF NOT EXISTS password_resets (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (finora_now())
);
