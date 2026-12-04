// Data access for the calculator v3: schema bootstrap, versioned config, feature flags,
// exchange rates, anonymous quotes. Everything here is idempotent so the Worker can
// bootstrap its own schema on first use (no manual migrations in demo or production).

import { DEFAULT_CALC_CONFIG, DEFAULT_FEATURE_FLAGS } from '../../src/lib/calculator/defaultConfig.js';

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS calc_configs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    version INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft',
    label TEXT,
    config_json TEXT NOT NULL,
    note TEXT,
    created_by TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    published_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_calc_configs_status ON calc_configs(status)`,
  `CREATE TABLE IF NOT EXISTS feature_flags (
    flag_key TEXT PRIMARY KEY,
    enabled INTEGER NOT NULL DEFAULT 0,
    visibility TEXT NOT NULL DEFAULT 'public',
    description TEXT,
    updated_by TEXT,
    updated_at TEXT DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS exchange_rates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pair TEXT NOT NULL DEFAULT 'USD/CRC',
    rate REAL NOT NULL,
    rate_date TEXT NOT NULL,
    source TEXT NOT NULL,
    note TEXT,
    fetched_at TEXT DEFAULT (datetime('now'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_exchange_rates_pair ON exchange_rates(pair, fetched_at)`,
  `CREATE TABLE IF NOT EXISTS quotes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT DEFAULT (datetime('now')),
    session_id TEXT,
    ref_code TEXT,
    config_version INTEGER,
    product_line TEXT,
    brand TEXT,
    brand_class TEXT,
    vehicle_year INTEGER,
    vehicle_use TEXT,
    client_type TEXT,
    fuel_type TEXT,
    currency TEXT,
    price REAL,
    down_payment REAL,
    down_payment_pct REAL,
    term_months INTEGER,
    financed_amount REAL,
    monthly_fixed REAL,
    monthly_variable REAL,
    blocked_reason TEXT,
    ip_address TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_quotes_created ON quotes(created_at)`,
  `CREATE TABLE IF NOT EXISTS calc_lead_guard (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT DEFAULT (datetime('now')),
    ip_address TEXT,
    id_number TEXT,
    email TEXT
  )`
];

// Columns added to calculator_leads (existing table). ALTER fails if the column exists; we swallow that.
const LEAD_COLUMNS = [
  'id_number TEXT', 'vehicle_brand TEXT', 'vehicle_model TEXT', 'brand_class TEXT', 'client_type TEXT', 'fuel_type TEXT',
  'down_payment_pct REAL', 'commission_amount REAL', 'financed_amount REAL',
  'insurance_asset REAL', 'insurance_balance REAL', 'insurance_unemployment REAL', 'gps_fee REAL', 'legal_fees REAL',
  'monthly_fixed REAL', 'monthly_variable REAL', 'variable_from_month INTEGER',
  'exchange_rate REAL', 'exchange_rate_date TEXT', 'config_version INTEGER', 'quote_id INTEGER',
  'source TEXT', 'ref_code TEXT', 'consent_at TEXT', 'status TEXT',
  // Needed by /api/admin update_status (the v2 table was created without it).
  'updated_at TEXT'
];

let schemaReady = false;

// Bump when SCHEMA or LEAD_COLUMNS change. A cold Worker checks this single row and,
// when it matches, skips the ~30 migration statements (they used to make the first
// /api/features of each cold start take seconds and the public pages fall back to "hidden").
const SCHEMA_VERSION = 2;

export async function ensureCalcSchema(db) {
  if (schemaReady) return;
  try {
    const meta = await db.prepare(`SELECT value FROM calc_meta WHERE key = 'schema_version'`).first();
    if (meta && Number(meta.value) === SCHEMA_VERSION) { schemaReady = true; return; }
  } catch { /* calc_meta missing: first run on this database */ }
  await db.prepare(`CREATE TABLE IF NOT EXISTS calc_meta (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT DEFAULT (datetime('now')))`).run();
  for (const sql of SCHEMA) await db.prepare(sql).run();
  for (const col of LEAD_COLUMNS) {
    try { await db.prepare(`ALTER TABLE calculator_leads ADD COLUMN ${col}`).run(); } catch { /* exists */ }
  }
  // Seed the default config if nothing is active yet.
  const active = await db.prepare(`SELECT id FROM calc_configs WHERE status = 'active' LIMIT 1`).first();
  if (!active) {
    await db.prepare(
      `INSERT INTO calc_configs (version, status, label, config_json, note, created_by, published_at)
       VALUES (1, 'active', ?, ?, 'Semilla inicial desde la politica de calculo', 'system', datetime('now'))`
    ).bind(DEFAULT_CALC_CONFIG.label, JSON.stringify(DEFAULT_CALC_CONFIG)).run();
  }
  // Seed missing flags without touching existing ones.
  for (const f of DEFAULT_FEATURE_FLAGS) {
    await db.prepare(
      `INSERT OR IGNORE INTO feature_flags (flag_key, enabled, visibility, description, updated_by) VALUES (?, ?, ?, ?, 'system')`
    ).bind(f.key, f.enabled ? 1 : 0, f.visibility, f.description).run();
  }
  await db.prepare(`INSERT INTO calc_meta (key, value, updated_at) VALUES ('schema_version', ?, datetime('now'))
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).bind(String(SCHEMA_VERSION)).run();
  schemaReady = true;
}

// ---------- Config ----------

export async function getActiveConfig(db) {
  const row = await db.prepare(`SELECT id, version, label, config_json, published_at FROM calc_configs WHERE status = 'active' ORDER BY version DESC LIMIT 1`).first();
  if (!row) return { version: 0, config: DEFAULT_CALC_CONFIG, publishedAt: null };
  try {
    return { id: row.id, version: row.version, label: row.label, config: JSON.parse(row.config_json), publishedAt: row.published_at };
  } catch {
    return { version: 0, config: DEFAULT_CALC_CONFIG, publishedAt: null };
  }
}

export async function listConfigVersions(db) {
  const rows = await db.prepare(`SELECT id, version, status, label, note, created_by, created_at, published_at FROM calc_configs ORDER BY version DESC LIMIT 50`).all();
  return rows?.results || [];
}

export async function getConfigVersion(db, id) {
  const row = await db.prepare(`SELECT * FROM calc_configs WHERE id = ?`).bind(id).first();
  if (!row) return null;
  return { ...row, config: JSON.parse(row.config_json) };
}

/** Save a new version. status 'active' archives the previous active one. */
export async function saveConfigVersion(db, { config, label, note, createdBy, publish }) {
  const last = await db.prepare(`SELECT MAX(version) AS v FROM calc_configs`).first();
  const version = (last?.v || 0) + 1;
  const status = publish ? 'active' : 'draft';
  if (publish) await db.prepare(`UPDATE calc_configs SET status = 'archived' WHERE status = 'active'`).run();
  const res = await db.prepare(
    `INSERT INTO calc_configs (version, status, label, config_json, note, created_by, published_at) VALUES (?, ?, ?, ?, ?, ?, ${publish ? "datetime('now')" : 'NULL'})`
  ).bind(version, status, label || config.label || `Version ${version}`, JSON.stringify(config), note || null, createdBy || null).run();
  return { id: res.meta?.last_row_id, version, status };
}

export async function activateConfigVersion(db, id, actor) {
  const row = await db.prepare(`SELECT id FROM calc_configs WHERE id = ?`).bind(id).first();
  if (!row) return false;
  await db.prepare(`UPDATE calc_configs SET status = 'archived' WHERE status = 'active'`).run();
  await db.prepare(`UPDATE calc_configs SET status = 'active', published_at = datetime('now') WHERE id = ?`).bind(id).run();
  await db.prepare(`INSERT INTO activity_log (record_type, record_id, action, new_value, actor) VALUES ('calc_config', ?, 'activated', ?, ?)`).bind(id, `config ${id}`, actor || 'system').run().catch(() => {});
  return true;
}

// ---------- Feature flags ----------

export async function getFlags(db) {
  const rows = await db.prepare(`SELECT flag_key, enabled, visibility, description, updated_by, updated_at FROM feature_flags ORDER BY flag_key`).all();
  return (rows?.results || []).map((r) => ({ key: r.flag_key, enabled: r.enabled === 1, visibility: r.visibility, description: r.description, updatedBy: r.updated_by, updatedAt: r.updated_at }));
}

/** Public view: { key: boolean } where private flags are only true with a preview key. */
export async function getPublicFlags(db, previewKeys = []) {
  const flags = await getFlags(db);
  const out = {};
  for (const f of flags) {
    if (!f.enabled) { out[f.key] = false; continue; }
    if (f.visibility === 'public') out[f.key] = true;
    else if (f.visibility === 'private') out[f.key] = previewKeys.includes(f.key) || previewKeys.includes('*');
    else out[f.key] = false; // hidden
  }
  return out;
}

export async function setFlag(db, { key, enabled, visibility, description, actor }) {
  const updates = ['updated_at = datetime(\'now\')', 'updated_by = ?'];
  const binds = [actor || 'admin'];
  if (enabled != null) { updates.push('enabled = ?'); binds.push(enabled ? 1 : 0); }
  if (visibility && ['public', 'private', 'hidden'].includes(visibility)) { updates.push('visibility = ?'); binds.push(visibility); }
  if (description != null) { updates.push('description = ?'); binds.push(description); }
  binds.push(key);
  await db.prepare(`INSERT OR IGNORE INTO feature_flags (flag_key, enabled, visibility, updated_by) VALUES (?, 0, 'public', ?)`).bind(key, actor || 'admin').run();
  await db.prepare(`UPDATE feature_flags SET ${updates.join(', ')} WHERE flag_key = ?`).bind(...binds).run();
  await db.prepare(`INSERT INTO activity_log (record_type, record_id, action, new_value, actor) VALUES ('feature_flag', 0, 'flag_changed', ?, ?)`)
    .bind(`${key}: enabled=${enabled} visibility=${visibility || ''}`, actor || 'admin').run().catch(() => {});
}

// ---------- Exchange rate ----------

export async function getLatestRate(db, pair = 'USD/CRC') {
  const row = await db.prepare(`SELECT rate, rate_date, source, fetched_at, note FROM exchange_rates WHERE pair = ? ORDER BY fetched_at DESC, id DESC LIMIT 1`).bind(pair).first();
  if (!row) return null;
  return { rate: row.rate, date: row.rate_date, source: row.source, fetchedAt: row.fetched_at, note: row.note };
}

export async function saveRate(db, { rate, date, source, note, pair = 'USD/CRC' }) {
  await db.prepare(`INSERT INTO exchange_rates (pair, rate, rate_date, source, note) VALUES (?, ?, ?, ?, ?)`).bind(pair, rate, date, source, note || null).run();
}

export async function listRates(db, limit = 30) {
  const rows = await db.prepare(`SELECT id, pair, rate, rate_date, source, note, fetched_at FROM exchange_rates ORDER BY fetched_at DESC, id DESC LIMIT ?`).bind(limit).all();
  return rows?.results || [];
}

// ---------- Quotes (anonymous funnel) ----------

export function makeRefCode() {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return 'RMX-' + Array.from(bytes, (b) => a[b % a.length]).join('');
}

export async function logQuote(db, { sessionId, refCode, configVersion, q, ip, blockedReason }) {
  const i = q.inputs || {};
  const r = q.result || {};
  const res = await db.prepare(
    `INSERT INTO quotes (session_id, ref_code, config_version, product_line, brand, brand_class, vehicle_year, vehicle_use, client_type, fuel_type, currency, price, down_payment, down_payment_pct, term_months, financed_amount, monthly_fixed, monthly_variable, blocked_reason, ip_address)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    sessionId || null, refCode || null, configVersion || null,
    i.productLine || null, i.brand || null, i.brandClass || null, i.year || null, i.use || null, i.clientType || null, i.fuelType || null,
    i.currency || null, i.price ?? null, i.downPayment ?? null, i.downPaymentPct ?? null, i.termMonths ?? null,
    r.financiado ?? null, r.totalMensualFijo ?? null, r.totalMensualVariable ?? null, blockedReason || null, ip || null
  ).run();
  return res.meta?.last_row_id;
}
