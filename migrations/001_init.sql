CREATE TABLE admins (
  id            bigserial PRIMARY KEY,
  admin_login   text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE partners (
  id                     bigserial PRIMARY KEY,
  email                  text NOT NULL,
  full_name              text NOT NULL,
  password_hash          text NOT NULL,
  status                 text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  investment             numeric(20,4) NOT NULL DEFAULT 0 CHECK (investment >= 0),
  positions_visible_from timestamptz NOT NULL DEFAULT 'infinity',
  orders_visible_from    timestamptz NOT NULL DEFAULT 'infinity',
  trades_visible_from    timestamptz NOT NULL DEFAULT 'infinity',
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX partners_email_lower_uq ON partners (lower(email));

CREATE TABLE partner_adjustment_totals (
  partner_id bigint PRIMARY KEY REFERENCES partners(id) ON DELETE RESTRICT,
  wallet     numeric(20,4) NOT NULL DEFAULT 0,
  realized   numeric(20,4) NOT NULL DEFAULT 0,
  unrealized numeric(20,4) NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE adjustment_ledger (
  id           bigserial PRIMARY KEY,
  partner_id   bigint NOT NULL REFERENCES partners(id) ON DELETE RESTRICT,
  field        text NOT NULL CHECK (field IN ('wallet','realized','unrealized','investment')),
  direction    text NOT NULL CHECK (direction IN ('increase','decrease','set')),
  amount       numeric(20,4) NOT NULL CHECK (amount >= 0),
  signed_delta numeric(20,4) NOT NULL,
  before_value numeric(20,4) NOT NULL,
  after_value  numeric(20,4) NOT NULL,
  reason       text NOT NULL CHECK (length(btrim(reason)) >= 3),
  admin_id     bigint NOT NULL REFERENCES admins(id),
  admin_login  text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX adjustment_ledger_partner_idx ON adjustment_ledger (partner_id, created_at DESC);

CREATE TABLE audit_log (
  id         bigserial PRIMARY KEY,
  actor_type text NOT NULL,
  actor_id   bigint,
  action     text NOT NULL,
  detail     jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip         text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_created_idx ON audit_log (created_at DESC);

CREATE OR REPLACE FUNCTION forbid_mutation() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'table % is append-only', TG_TABLE_NAME; END; $$ LANGUAGE plpgsql;
CREATE TRIGGER adjustment_ledger_immutable BEFORE UPDATE OR DELETE ON adjustment_ledger
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER audit_log_immutable BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

CREATE TABLE exchange_trades (
  id              bigint PRIMARY KEY,
  traded_at       timestamptz NOT NULL,
  symbol          text NOT NULL,
  side            text,
  order_type      text,
  price           numeric(30,10),
  quantity        numeric(30,10),
  fee             numeric(30,10) NOT NULL DEFAULT 0,
  realized_profit numeric(30,10) NOT NULL DEFAULT 0,
  client_order_id text,
  raw             jsonb NOT NULL
);
CREATE INDEX exchange_trades_time_idx ON exchange_trades (traded_at DESC);

CREATE TABLE exchange_orders (
  client_order_id text PRIMARY KEY,
  created_at_ex   timestamptz NOT NULL,
  updated_at_ex   timestamptz,
  symbol          text NOT NULL,
  side            text,
  order_type      text,
  status          text,
  is_open         boolean NOT NULL DEFAULT false,
  price           numeric(30,10),
  quantity        numeric(30,10),
  filled          numeric(30,10),
  raw             jsonb NOT NULL
);
CREATE INDEX exchange_orders_time_idx ON exchange_orders (created_at_ex DESC);

CREATE TABLE exchange_positions (
  position_id   text PRIMARY KEY,
  symbol        text NOT NULL,
  position_type text,
  status        text NOT NULL,
  entry_price   numeric(30,10),
  quantity      numeric(30,10),
  leverage      numeric(10,2),
  margin        numeric(30,10),
  liquidation   numeric(30,10),
  opened_at     timestamptz NOT NULL,
  updated_at_ex timestamptz,
  raw           jsonb NOT NULL
);
CREATE INDEX exchange_positions_open_idx ON exchange_positions (status, opened_at DESC);

CREATE TABLE feed_status (
  key        text PRIMARY KEY,
  last_ok_at timestamptz,
  last_error text,
  detail     jsonb NOT NULL DEFAULT '{}'::jsonb
);
