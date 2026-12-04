// Admin API for the calculator v3, mounted at /api/admin/calc (same auth as /api/admin).
//   GET  action=calc_overview   -> active config, versions, flags, rates, lead stats
//   GET  action=calc_version&id -> one version with its config
//   POST action=calc_save       -> { config, label, note, publish } new version (draft or active)
//   POST action=calc_activate   -> { id } activate a stored version
//   POST action=calc_preview    -> { config, input } quote with an unsaved config
//   POST action=calc_flag       -> { key, enabled, visibility, description }
//   POST action=calc_rate       -> { rate, date, note } manual exchange rate
//   POST action=calc_rate_fetch -> fetch from BCCR now
import { corsResponse, errorResponse, handleOptions, verifyToken } from './_helpers.js';
import {
  ensureCalcSchema, getActiveConfig, listConfigVersions, getConfigVersion, saveConfigVersion, activateConfigVersion,
  getFlags, setFlag, getLatestRate, saveRate, listRates
} from './_calc_store.js';
import { updateExchangeRate, describeFxProviders } from './_bccr.js';
import { quote, validateConfig } from '../../src/lib/calculator/engine.js';

const canEdit = (user) => user && ['super_admin', 'admin'].includes(user.role);

export async function calcAdminGet(context, action, authUser) {
  const { env, request } = context;
  await ensureCalcSchema(env.DB);
  const db = env.DB;
  if (action === 'calc_overview') {
    const [active, versions, flags, rate, rates, leadStats, quoteStats] = await Promise.all([
      getActiveConfig(db), listConfigVersions(db), getFlags(db), getLatestRate(db), listRates(db, 15),
      db.prepare(`SELECT COUNT(*) AS total, SUM(CASE WHEN created_at >= datetime('now','-7 days') THEN 1 ELSE 0 END) AS week FROM calculator_leads`).first(),
      db.prepare(`SELECT COUNT(*) AS total, SUM(CASE WHEN created_at >= datetime('now','-7 days') THEN 1 ELSE 0 END) AS week, SUM(CASE WHEN blocked_reason IS NOT NULL THEN 1 ELSE 0 END) AS blocked FROM quotes`).first()
    ]);
    const byBrand = await db.prepare(`SELECT brand, COUNT(*) AS c FROM quotes WHERE created_at >= datetime('now','-30 days') AND brand IS NOT NULL GROUP BY brand ORDER BY c DESC LIMIT 10`).all();
    const byCurrency = await db.prepare(`SELECT currency, COUNT(*) AS c FROM quotes WHERE created_at >= datetime('now','-30 days') GROUP BY currency`).all();
    return corsResponse({
      active: { id: active.id, version: active.version, label: active.label, publishedAt: active.publishedAt, config: active.config },
      versions, flags,
      exchangeRate: rate, rates,
      bccrConfigured: Boolean(env.BCCR_EMAIL && env.BCCR_TOKEN),
      fxProviders: describeFxProviders(env),
      stats: { leads: leadStats, quotes: quoteStats, byBrand: byBrand?.results || [], byCurrency: byCurrency?.results || [] }
    });
  }
  if (action === 'calc_version') {
    const id = Number.parseInt(new URL(request.url).searchParams.get('id'), 10);
    const v = await getConfigVersion(db, id);
    if (!v) return errorResponse('Version no encontrada.', 404);
    return corsResponse({ version: v });
  }
  return null;
}

export async function calcAdminPost(context, body, authUser) {
  const { env } = context;
  await ensureCalcSchema(env.DB);
  const db = env.DB;
  const actor = authUser?.email || 'admin';

  if (body.action === 'calc_preview') {
    const config = body.config || (await getActiveConfig(db)).config;
    const errors = validateConfig(config);
    if (errors.length) return corsResponse({ errors }, 400);
    const rate = body.exchangeRate || (await getLatestRate(db));
    return corsResponse({ quote: quote(body.input || {}, config, { exchangeRate: rate }) });
  }

  if (!canEdit(authUser)) return errorResponse('Sin permisos para editar la calculadora.', 403);

  if (body.action === 'calc_save') {
    const errors = validateConfig(body.config);
    if (errors.length) return corsResponse({ success: false, errors }, 400);
    const saved = await saveConfigVersion(db, { config: body.config, label: body.label, note: body.note, createdBy: actor, publish: Boolean(body.publish) });
    await db.prepare(`INSERT INTO activity_log (record_type, record_id, action, new_value, actor) VALUES ('calc_config', ?, ?, ?, ?)`)
      .bind(saved.id, body.publish ? 'published' : 'draft_saved', `v${saved.version} ${body.label || ''}`, actor).run().catch(() => {});
    return corsResponse({ success: true, ...saved });
  }

  if (body.action === 'calc_activate') {
    const ok = await activateConfigVersion(db, Number.parseInt(body.id, 10), actor);
    return ok ? corsResponse({ success: true }) : errorResponse('Version no encontrada.', 404);
  }

  if (body.action === 'calc_flag') {
    if (!body.key) return errorResponse('Falta la clave del flag.');
    await setFlag(db, { key: String(body.key), enabled: body.enabled, visibility: body.visibility, description: body.description, actor });
    return corsResponse({ success: true, flags: await getFlags(db) });
  }

  if (body.action === 'calc_rate') {
    const rate = Number.parseFloat(body.rate);
    if (!(rate > 0)) return errorResponse('Tipo de cambio invalido.');
    const date = body.date || new Date().toISOString().slice(0, 10);
    await saveRate(db, { rate, date, source: 'manual', note: `${actor}${body.note ? ': ' + body.note : ''}` });
    return corsResponse({ success: true, exchangeRate: await getLatestRate(db) });
  }

  if (body.action === 'calc_rate_fetch') {
    const result = await updateExchangeRate(env);
    return corsResponse({ success: result.ok, result, exchangeRate: await getLatestRate(db) });
  }

  return null;
}

// ---------- Auth (mirrors admin.js: JWT first, legacy password second) ----------
async function authenticate(request, env) {
  const token = (request.headers.get('Authorization') || '').replace('Bearer ', '');
  if (!token) return null;
  const secret = env.ADMIN_PASSWORD || 'rapimax-admin-2026';
  const payload = await verifyToken(token, secret);
  if (payload) return payload;
  if (token === secret) return { id: 0, email: 'legacy', role: 'super_admin', name: 'Admin' };
  return null;
}

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method === 'OPTIONS') return handleOptions();
  const user = await authenticate(request, env);
  if (!user) return errorResponse('No autorizado.', 401);
  if (request.method === 'GET') {
    const action = new URL(request.url).searchParams.get('action') || 'calc_overview';
    return (await calcAdminGet(context, action, user)) || errorResponse('Accion no reconocida.', 400);
  }
  if (request.method === 'POST') {
    let body;
    try { body = await request.json(); } catch { return errorResponse('Datos invalidos.', 400); }
    return (await calcAdminPost(context, body, user)) || errorResponse('Accion no reconocida.', 400);
  }
  return errorResponse('Metodo no permitido.', 405);
}
