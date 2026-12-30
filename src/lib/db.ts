/**
 * db.ts — Base de datos del panel (SQLite, un archivo en DATA_DIR).
 *
 * La usan el servidor web (Next.js) y el proceso de tareas (scripts/worker.ts)
 * al mismo tiempo: modo WAL y espera de 5 s ante bloqueos.
 *
 * Migraciones: lista ordenada; PRAGMA user_version guarda cuántas se aplicaron.
 * Nunca se edita una migración ya publicada: se agrega otra al final.
 */

import Database from "better-sqlite3";
import fs from "fs";
import path from "path";

export type DB = Database.Database;

const MIGRATIONS: string[] = [
  // 1 — esquema inicial
  `
  CREATE TABLE users (
    id               INTEGER PRIMARY KEY,
    email            TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name             TEXT NOT NULL,
    password_hash    TEXT NOT NULL,
    totp_secret_enc  TEXT,
    totp_enabled_at  TEXT,
    totp_last_counter INTEGER NOT NULL DEFAULT -1,
    created_at       TEXT NOT NULL,
    last_login_at    TEXT,
    disabled_at      TEXT
  );

  CREATE TABLE recovery_codes (
    id         INTEGER PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code_hash  TEXT NOT NULL,
    used_at    TEXT
  );

  -- stage: 'password' = contraseña correcta, falta el código 2FA (o darlo de alta)
  --        'full'     = sesión completa
  CREATE TABLE sessions (
    token_hash    TEXT PRIMARY KEY,
    user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    stage         TEXT NOT NULL CHECK (stage IN ('password','full')),
    created_at    TEXT NOT NULL,
    last_seen_at  TEXT NOT NULL,
    expires_at    TEXT NOT NULL,
    ip            TEXT,
    user_agent    TEXT,
    mfa_attempts  INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX sessions_user ON sessions(user_id);

  CREATE TABLE invites (
    token_hash  TEXT PRIMARY KEY,
    email       TEXT NOT NULL COLLATE NOCASE,
    created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at  TEXT NOT NULL,
    expires_at  TEXT NOT NULL,
    used_at     TEXT,
    revoked_at  TEXT
  );

  CREATE TABLE auth_throttle (
    key           TEXT PRIMARY KEY,
    failures      INTEGER NOT NULL,
    window_start  TEXT NOT NULL,
    locked_until  TEXT
  );

  CREATE TABLE plans (
    id                    INTEGER PRIMARY KEY,
    code                  TEXT NOT NULL UNIQUE,
    name                  TEXT NOT NULL,
    monthly_cents         INTEGER NOT NULL CHECK (monthly_cents >= 0),
    implementation_cents  INTEGER NOT NULL CHECK (implementation_cents >= 0),
    conversations         INTEGER NOT NULL CHECK (conversations >= 0),
    adjustments           INTEGER NOT NULL DEFAULT 0,
    overage_block         INTEGER NOT NULL DEFAULT 100 CHECK (overage_block > 0),
    overage_block_cents   INTEGER NOT NULL DEFAULT 10000 CHECK (overage_block_cents >= 0),
    sort                  INTEGER NOT NULL DEFAULT 0,
    active                INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE clients (
    id                INTEGER PRIMARY KEY,
    name              TEXT NOT NULL,
    business_type     TEXT,
    contact_name      TEXT,
    contact_phone     TEXT,
    contact_email     TEXT,
    bot_domain        TEXT,
    plan_id           INTEGER REFERENCES plans(id),
    monthly_cents     INTEGER NOT NULL CHECK (monthly_cents >= 0),
    status            TEXT NOT NULL CHECK (status IN ('implementacion','activo','suspendido','baja')),
    service_start     TEXT,
    term_months       INTEGER,
    free_first_month  INTEGER NOT NULL DEFAULT 0,
    billing_day       INTEGER NOT NULL DEFAULT 5 CHECK (billing_day BETWEEN 1 AND 28),
    grace_days        INTEGER NOT NULL DEFAULT 10 CHECK (grace_days BETWEEN 0 AND 60),
    ended_on          TEXT,
    notes             TEXT,
    prospect_id       INTEGER,
    created_at        TEXT NOT NULL,
    updated_at        TEXT NOT NULL
  );

  -- Cobros: lo que el cliente debe. Pagado = suma de pagos vigentes ≥ monto.
  CREATE TABLE charges (
    id             INTEGER PRIMARY KEY,
    client_id      INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    kind           TEXT NOT NULL CHECK (kind IN ('implementacion','mensualidad','excedente','otro')),
    concept        TEXT NOT NULL,
    period         TEXT,
    amount_cents   INTEGER NOT NULL CHECK (amount_cents >= 0),
    due_date       TEXT,
    due_note       TEXT,
    auto           INTEGER NOT NULL DEFAULT 0,
    cancelled_at   TEXT,
    cancel_reason  TEXT,
    created_at     TEXT NOT NULL
  );
  CREATE INDEX charges_client ON charges(client_id);
  -- Una sola mensualidad (o excedente) automática por cliente y periodo.
  CREATE UNIQUE INDEX charges_auto_period ON charges(client_id, kind, period)
    WHERE period IS NOT NULL AND kind IN ('mensualidad','excedente') AND cancelled_at IS NULL;

  CREATE TABLE payments (
    id            INTEGER PRIMARY KEY,
    client_id     INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    charge_id     INTEGER REFERENCES charges(id) ON DELETE SET NULL,
    amount_cents  INTEGER NOT NULL CHECK (amount_cents > 0),
    paid_on       TEXT NOT NULL,
    method        TEXT NOT NULL,
    reference     TEXT,
    notes         TEXT,
    created_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at    TEXT NOT NULL,
    voided_at     TEXT,
    void_reason   TEXT
  );
  CREATE INDEX payments_client ON payments(client_id);
  CREATE INDEX payments_charge ON payments(charge_id);

  CREATE TABLE recurring_expenses (
    id            INTEGER PRIMARY KEY,
    client_id     INTEGER REFERENCES clients(id) ON DELETE CASCADE,
    category      TEXT NOT NULL,
    concept       TEXT NOT NULL,
    amount_cents  INTEGER NOT NULL CHECK (amount_cents >= 0),
    currency      TEXT NOT NULL CHECK (currency IN ('MXN','USD')),
    every         TEXT NOT NULL CHECK (every IN ('mensual','anual')),
    next_date     TEXT NOT NULL,
    active        INTEGER NOT NULL DEFAULT 1,
    notes         TEXT,
    created_at    TEXT NOT NULL
  );

  CREATE TABLE expenses (
    id            INTEGER PRIMARY KEY,
    client_id     INTEGER REFERENCES clients(id) ON DELETE SET NULL,
    recurring_id  INTEGER REFERENCES recurring_expenses(id) ON DELETE SET NULL,
    category      TEXT NOT NULL,
    concept       TEXT NOT NULL,
    spent_on      TEXT NOT NULL,
    amount_cents  INTEGER NOT NULL CHECK (amount_cents >= 0),
    currency      TEXT NOT NULL CHECK (currency IN ('MXN','USD')),
    mxn_cents     INTEGER NOT NULL CHECK (mxn_cents >= 0),
    notes         TEXT,
    created_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at    TEXT NOT NULL,
    deleted_at    TEXT
  );
  CREATE INDEX expenses_month ON expenses(spent_on);
  CREATE UNIQUE INDEX expenses_recurring_once ON expenses(recurring_id, spent_on) WHERE recurring_id IS NOT NULL;

  CREATE TABLE prospects (
    id                           INTEGER PRIMARY KEY,
    business_name                TEXT NOT NULL,
    business_type                TEXT,
    contact_name                 TEXT,
    contact_phone                TEXT,
    contact_email                TEXT,
    plan_id                      INTEGER REFERENCES plans(id),
    quoted_monthly_cents         INTEGER,
    quoted_implementation_cents  INTEGER,
    status                       TEXT NOT NULL CHECK (status IN ('cotizado','ganado','perdido')),
    quoted_on                    TEXT,
    next_step                    TEXT,
    next_step_on                 TEXT,
    lost_reason                  TEXT,
    closed_on                    TEXT,
    client_id                    INTEGER REFERENCES clients(id) ON DELETE SET NULL,
    notes                        TEXT,
    created_at                   TEXT NOT NULL,
    updated_at                   TEXT NOT NULL
  );

  CREATE TABLE bots (
    id                INTEGER PRIMARY KEY,
    client_id         INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    name              TEXT NOT NULL,
    token_hash        TEXT NOT NULL UNIQUE,
    token_hint        TEXT NOT NULL,
    created_at        TEXT NOT NULL,
    revoked_at        TEXT,
    last_seen_at      TEXT,
    last_status       TEXT,
    online_state      TEXT NOT NULL DEFAULT 'desconocido'
                      CHECK (online_state IN ('desconocido','en_linea','sin_senal')),
    state_changed_at  TEXT
  );

  -- Conteos del mes que manda cada bot (solo números, nunca datos de pacientes).
  CREATE TABLE bot_usage (
    bot_id                    INTEGER NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
    period                    TEXT NOT NULL,
    conversations             INTEGER NOT NULL DEFAULT 0,
    messages_in               INTEGER NOT NULL DEFAULT 0,
    messages_out              INTEGER NOT NULL DEFAULT 0,
    appointments_created      INTEGER NOT NULL DEFAULT 0,
    appointments_cancelled    INTEGER NOT NULL DEFAULT 0,
    appointments_rescheduled  INTEGER NOT NULL DEFAULT 0,
    handoffs                  INTEGER NOT NULL DEFAULT 0,
    errors                    INTEGER NOT NULL DEFAULT 0,
    ai_cost_usd_micros        INTEGER NOT NULL DEFAULT 0,
    templates_sent            INTEGER NOT NULL DEFAULT 0,
    updated_at                TEXT NOT NULL,
    PRIMARY KEY (bot_id, period)
  );

  CREATE TABLE bot_events (
    id      INTEGER PRIMARY KEY,
    bot_id  INTEGER NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
    at      TEXT NOT NULL,
    kind    TEXT NOT NULL,
    detail  TEXT
  );
  CREATE INDEX bot_events_bot ON bot_events(bot_id, at);

  CREATE TABLE alerts (
    id                INTEGER PRIMARY KEY,
    dedupe_key        TEXT NOT NULL UNIQUE,
    kind              TEXT NOT NULL,
    severity          TEXT NOT NULL CHECK (severity IN ('info','aviso','urgente')),
    title             TEXT NOT NULL,
    body              TEXT,
    href              TEXT,
    created_at        TEXT NOT NULL,
    resolved_at       TEXT,
    seen_at           TEXT,
    notify            INTEGER NOT NULL DEFAULT 1,
    -- 1 = aviso de un solo momento (p. ej. «el bot volvió»): nace resuelto, solo informa.
    one_shot          INTEGER NOT NULL DEFAULT 0,
    telegram_sent_at  TEXT,
    telegram_error    TEXT,
    telegram_tries    INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX alerts_open ON alerts(resolved_at, created_at);

  CREATE TABLE audit_log (
    id           INTEGER PRIMARY KEY,
    at           TEXT NOT NULL,
    user_id      INTEGER REFERENCES users(id) ON DELETE SET NULL,
    actor        TEXT NOT NULL,
    action       TEXT NOT NULL,
    entity_type  TEXT NOT NULL,
    entity_id    INTEGER,
    client_id    INTEGER,
    summary      TEXT NOT NULL,
    details      TEXT
  );
  CREATE INDEX audit_at ON audit_log(at);
  CREATE INDEX audit_client ON audit_log(client_id, at);

  CREATE TABLE documents (
    id            INTEGER PRIMARY KEY,
    client_id     INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    payment_id    INTEGER REFERENCES payments(id) ON DELETE SET NULL,
    kind          TEXT NOT NULL CHECK (kind IN ('contrato','cotizacion','comprobante','otro')),
    title         TEXT NOT NULL,
    filename      TEXT NOT NULL,
    content_type  TEXT NOT NULL,
    size_bytes    INTEGER NOT NULL,
    sha256        TEXT NOT NULL,
    storage_key   TEXT NOT NULL UNIQUE,
    uploaded_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
    uploaded_at   TEXT NOT NULL,
    deleted_at    TEXT
  );
  CREATE INDEX documents_client ON documents(client_id);

  CREATE TABLE settings (
    key         TEXT PRIMARY KEY,
    value       TEXT NOT NULL,
    updated_at  TEXT NOT NULL
  );

  CREATE TABLE worker_state (
    key    TEXT PRIMARY KEY,
    value  TEXT NOT NULL
  );
  `,
  // 2 — desde cuándo el bot reporta «degradado» (encendido, pero sin atender)
  `ALTER TABLE bots ADD COLUMN degraded_since TEXT;`,
];

export function dataDir(): string {
  return path.resolve(/*turbopackIgnore: true*/ process.env.DATA_DIR || path.join(process.cwd(), "data"));
}

/**
 * Aplica las migraciones pendientes. Cada una va en una transacción IMMEDIATE
 * que vuelve a leer la versión adentro: si el panel y el proceso de tareas
 * arrancan al mismo tiempo, el segundo espera y no repite nada.
 */
export function migrate(db: DB): void {
  const step = db.transaction((): boolean => {
    const v = db.pragma("user_version", { simple: true }) as number;
    if (v >= MIGRATIONS.length) return false;
    db.exec(MIGRATIONS[v]);
    db.pragma(`user_version = ${v + 1}`);
    return true;
  });
  while (step.immediate()) { /* siguiente migración */ }
}

export function openDb(file: string): DB {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  db.pragma("synchronous = NORMAL");
  migrate(db);
  return db;
}

const g = globalThis as unknown as { __zyntellAdminDb?: DB };

/** Conexión compartida del proceso (sobrevive a la recarga en desarrollo). */
export function getDb(): DB {
  if (!g.__zyntellAdminDb) {
    g.__zyntellAdminDb = openDb(path.join(dataDir(), "zyntell-admin.db"));
  }
  return g.__zyntellAdminDb;
}

/** @internal Solo pruebas: usa otra conexión (p. ej. una base en memoria). */
export function _setDbForTest(db: DB | undefined): void {
  g.__zyntellAdminDb = db;
}

export const SCHEMA_VERSION = MIGRATIONS.length;
