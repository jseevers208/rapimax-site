// Public calculator API (v3).
//   GET  /api/calc/config   -> active config (public subset), exchange rate, flags, brands, years
//   POST /api/calc/quote    -> server side quote, logs an anonymous row in quotes
//   POST /api/calc/lead     -> preapproval request: validates, recomputes, stores, notifies, creates CRM case
//   GET  /api/features      -> public feature flags
import { corsResponse, handleOptions, errorResponse, autoCreateCase } from './_helpers.js';
import { ensureCalcSchema, getActiveConfig, getPublicFlags, getLatestRate, logQuote, makeRefCode } from './_calc_store.js';
import { quote, listBrands, listYears, formatMoney } from '../../src/lib/calculator/engine.js';

export async function onRequestOptions() { return handleOptions(); }

const previewKeysFrom = (request) => {
  const url = new URL(request.url);
  const q = url.searchParams.get('preview');
  const cookie = request.headers.get('Cookie') || '';
  const m = cookie.match(/rmx_preview=([^;]+)/);
  const keys = [];
  if (q) keys.push(...q.split(','));
  if (m) keys.push(...decodeURIComponent(m[1]).split(','));
  return keys.map((k) => k.trim()).filter(Boolean);
};

const publicConfig = (config) => ({
  schemaVersion: config.schemaVersion,
  label: config.label,
  rateAdjustmentFactor: config.rateAdjustmentFactor,
  minTermMonths: config.minTermMonths,
  termStepMonths: config.termStepMonths,
  maxDownPaymentPct: config.maxDownPaymentPct,
  charges: config.charges,
  productLines: config.productLines,
  brandClasses: config.brandClasses,
  fuelTypes: config.fuelTypes,
  texts: config.texts
});

export async function getFeatures(context) {
  const { env, request } = context;
  await ensureCalcSchema(env.DB);
  const flags = await getPublicFlags(env.DB, previewKeysFrom(request));
  return corsResponse({ flags }, 200);
}

export async function getConfig(context) {
  const { env, request } = context;
  await ensureCalcSchema(env.DB);
  const [active, rate, flags] = await Promise.all([
    getActiveConfig(env.DB),
    getLatestRate(env.DB),
    getPublicFlags(env.DB, previewKeysFrom(request))
  ]);
  const config = active.config;
  const body = {
    version: active.version,
    publishedAt: active.publishedAt,
    config: publicConfig(config),
    brands: listBrands(config),
    years: Object.fromEntries(Object.keys(config.productLines || {}).map((k) => [k, listYears(config, k)])),
    exchangeRate: rate ? { rate: rate.rate, date: rate.date, source: rate.source } : null,
    flags,
    whatsapp: env.WHATSAPP_CONTACT || '50671996622'
  };
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60', 'Access-Control-Allow-Origin': '*' }
  });
}

export async function postQuote(context) {
  const { env, request } = context;
  await ensureCalcSchema(env.DB);
  let data;
  try { data = await request.json(); } catch { return errorResponse('Datos invalidos.'); }
  const [active, rate] = await Promise.all([getActiveConfig(env.DB), getLatestRate(env.DB)]);
  const q = quote(data.input || data, active.config, { exchangeRate: rate });
  const refCode = data.refCode || makeRefCode();
  const ip = request.headers.get('CF-Connecting-IP') || null;
  let quoteId = null;
  if (data.log !== false) {
    try {
      quoteId = await logQuote(env.DB, { sessionId: data.sessionId, refCode, configVersion: active.version, q, ip, blockedReason: q.blocked ? q.reason : null });
    } catch (e) { console.error('quote log error', e); }
  }
  return corsResponse({ quote: q, configVersion: active.version, refCode, quoteId });
}

// ---------- Lead ----------

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const digits = (s) => String(s || '').replace(/\D/g, '');

function validateIdNumber(raw, clientType) {
  const d = digits(raw);
  if (clientType === 'juridica') {
    if (d.length === 10 && d.startsWith('3')) return { ok: true, normalized: `${d.slice(0, 1)}-${d.slice(1, 4)}-${d.slice(4)}` };
    return { ok: false, message: 'La cedula juridica debe tener 10 digitos (formato 3-101-123456).' };
  }
  if (d.length === 9) return { ok: true, normalized: `${d.slice(0, 1)}-${d.slice(1, 5)}-${d.slice(5)}` };
  if (d.length === 11 || d.length === 12) return { ok: true, normalized: d }; // DIMEX
  return { ok: false, message: 'La cedula debe tener 9 digitos (formato 1-2345-6789) o DIMEX de 11 o 12 digitos.' };
}

function validatePhone(raw) {
  const d = digits(raw).replace(/^506/, '');
  if (d.length === 8 && /^[2-8]/.test(d)) return { ok: true, normalized: `${d.slice(0, 4)}-${d.slice(4)}` };
  return { ok: false, message: 'El celular debe tener 8 digitos (ej. 8888-8888).' };
}

async function sendEmail(env, payload) {
  if (!env.RESEND_API_KEY) return;
  try {
    await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env.EMAIL_FROM || 'RapiMax <notificaciones@rapimaxcr.com>', ...payload })
    });
  } catch (e) { console.error('email error', e); }
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function breakdownRows(q) {
  const cur = q.inputs.currency;
  const m = (v) => formatMoney(v, cur);
  const r = q.result;
  const ins = r.insurance;
  const rows = [
    ['Vehiculo', `${esc(q.inputs.brand)} ${q.inputs.year}`],
    ['Precio', m(q.inputs.price)],
    ['Prima', `${m(q.inputs.downPayment)} (${q.inputs.downPaymentPct.toFixed(0)}%)`],
    ['Monto solicitado', m(r.baseAFinanciar)],
    [`Comision financiada (${r.comisionPct}%)`, m(r.montoComision)],
    ['Total financiado', m(r.financiado)],
    ['Plazo', `${q.inputs.termMonths} meses`],
    ['Cuota de financiamiento', m(r.cuotaFija)],
    ['Seguro del vehiculo', ins ? m(ins.seguroActivo) : 'Pendiente'],
    ['Seguro saldo deudor', ins ? m(ins.seguroSaldo) : 'Pendiente'],
    ['Seguro desempleo', ins ? m(ins.seguroDesempleo) : 'Pendiente'],
    ['GPS', ins ? m(ins.gps) : 'Pendiente'],
    [`Total mensual estimado (meses 1 a ${r.n1})`, `<strong>${m(r.totalMensualFijo)}</strong>`]
  ];
  if (r.totalMensualVariable != null) rows.push([`Cuota estimada desde el mes ${r.variableFromMonth}`, m(r.totalMensualVariable)]);
  if (q.exchangeRate) rows.push(['Tipo de cambio BCCR', `${q.exchangeRate.rate} (${q.exchangeRate.date})`]);
  return rows.map(([k, v]) => `<tr><td style="padding:6px 0;color:#666;">${k}</td><td style="text-align:right;font-weight:600;">${v}</td></tr>`).join('');
}

export async function postLead(context) {
  const { env, request } = context;
  await ensureCalcSchema(env.DB);
  let data;
  try { data = await request.json(); } catch { return errorResponse('Datos invalidos.'); }

  // Honeypot: bots fill every field.
  if (data.website) return corsResponse({ success: true, message: 'Recibido.' });

  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const ua = request.headers.get('User-Agent') || 'unknown';

  // Rate limit: 10 leads per IP per hour.
  try {
    const recent = await env.DB.prepare(`SELECT COUNT(*) AS c FROM calc_lead_guard WHERE ip_address = ? AND created_at >= datetime('now', '-1 hour')`).bind(ip).first();
    if ((recent?.c || 0) >= 10) return errorResponse('Demasiados intentos. Intenta de nuevo mas tarde.', 429);
  } catch { /* guard table missing: continue */ }

  const errors = {};
  const fullName = String(data.fullName || '').trim().replace(/\s+/g, ' ');
  if (fullName.length < 5 || !fullName.includes(' ')) errors.fullName = 'Ingresa tu nombre y apellidos.';
  const clientType = data.input?.clientType === 'juridica' ? 'juridica' : 'fisica';
  const idv = validateIdNumber(data.idNumber, clientType);
  if (!idv.ok) errors.idNumber = idv.message;
  const phv = validatePhone(data.phone);
  if (!phv.ok) errors.phone = phv.message;
  const email = String(data.email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email)) errors.email = 'Ingresa un correo valido.';
  if (!data.consent) errors.consent = 'Debes aceptar la autorizacion para continuar.';
  if (Object.keys(errors).length) return corsResponse({ success: false, errors }, 400);

  // Recompute on the server; never trust client numbers.
  const [active, rate] = await Promise.all([getActiveConfig(env.DB), getLatestRate(env.DB)]);
  const q = quote(data.input || {}, active.config, { exchangeRate: rate });
  if (q.blocked) return errorResponse(q.message || 'No es posible cotizar este vehiculo.', 422);
  if (!q.ok) return corsResponse({ success: false, errors: { quote: q.validations.map((v) => v.message).join(' ') } }, 400);

  // Duplicate guard: same id or email in the last 24 hours gets the same friendly answer, no new row.
  const dup = await env.DB.prepare(
    `SELECT id FROM calculator_leads WHERE created_at >= datetime('now', '-1 day') AND (id_number = ? OR email = ?) LIMIT 1`
  ).bind(idv.normalized, email).first().catch(() => null);
  const texts = active.config.texts || {};
  if (dup) {
    return corsResponse({ success: true, duplicate: true, leadId: dup.id, message: texts.leadReceived });
  }

  const i = q.inputs; const r = q.result; const ins = r.insurance;
  const insert = await env.DB.prepare(
    `INSERT INTO calculator_leads
      (email, full_name, phone, id_number, vehicle_type, vehicle_brand, vehicle_model, brand_class, vehicle_use, client_type, fuel_type, currency,
       vehicle_value, vehicle_year, down_payment, down_payment_pct, term_months, commission_amount, financed_amount,
       insurance_asset, insurance_balance, insurance_unemployment, gps_fee, legal_fees,
       monthly_payment, monthly_fixed, monthly_variable, variable_from_month, annual_rate,
       exchange_rate, exchange_rate_date, config_version, quote_id, source, ref_code, consent_at, status, ip_address, user_agent)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), 'nueva', ?, ?)`
  ).bind(
    email, fullName, phv.normalized, idv.normalized, i.productLine, i.brand, String(data.model || '').slice(0, 80) || null, i.brandClass, i.use, i.clientType, i.fuelType, i.currency,
    i.price, i.year, i.downPayment, i.downPaymentPct, i.termMonths, r.montoComision, r.financiado,
    ins?.seguroActivo ?? null, ins?.seguroSaldo ?? null, ins?.seguroDesempleo ?? null, ins?.gps ?? null, r.legalFees,
    r.totalMensualFijo, r.totalMensualFijo, r.totalMensualVariable, r.variableFromMonth, q.params.tasaFija,
    q.exchangeRate?.rate ?? null, q.exchangeRate?.date ?? null, active.version, data.quoteId || null, 'Calculadora web RapiMax', data.refCode || null, ip, ua
  ).run();
  const leadId = insert.meta?.last_row_id;
  await env.DB.prepare(`INSERT INTO calc_lead_guard (ip_address, id_number, email) VALUES (?, ?, ?)`).bind(ip, idv.normalized, email).run().catch(() => {});

  const caseId = await autoCreateCase(env.DB, {
    source: 'calculadora', fullName, email, phone: phv.normalized, linkedLeadId: leadId, estimatedValue: i.price
  });
  await env.DB.prepare(`INSERT INTO activity_log (record_type, record_id, action, new_value, actor) VALUES ('leads', ?, 'created', ?, 'system')`)
    .bind(leadId, `${fullName} · ${i.brand} ${i.year} · ${formatMoney(r.totalMensualFijo, i.currency)}/mes`).run().catch(() => {});

  const siteUrl = env.SITE_URL || 'https://rapimaxcr.com';
  const rows = breakdownRows(q);
  const footer = `<div style="padding:16px;text-align:center;font-size:11px;color:#999;border-top:1px solid #eee;">Rapi Moto Credit S.A. · 3-101-748267 · ${siteUrl}</div>`;

  if (env.NOTIFICATION_EMAIL) {
    await sendEmail(env, {
      to: env.NOTIFICATION_EMAIL.split(',').map((e) => e.trim()),
      subject: `Nueva preaprobacion web: ${fullName} · ${i.brand} ${i.year} · ${formatMoney(r.totalMensualFijo, i.currency)}/mes`,
      html: `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#333;">
        <div style="background:#122941;padding:20px;border-radius:12px 12px 0 0;"><h1 style="color:#d5b584;margin:0;font-size:18px;">Solicitud de preaprobacion desde la calculadora</h1></div>
        <div style="padding:20px;background:#fff;border:1px solid #eee;">
          <table style="width:100%;border-collapse:collapse;">
            <tr><td style="padding:6px 0;color:#666;">Nombre</td><td style="text-align:right;font-weight:600;">${esc(fullName)}</td></tr>
            <tr><td style="padding:6px 0;color:#666;">Cedula</td><td style="text-align:right;">${esc(idv.normalized)} (${clientType === 'juridica' ? 'juridica' : 'fisica'})</td></tr>
            <tr><td style="padding:6px 0;color:#666;">Celular</td><td style="text-align:right;">${esc(phv.normalized)}</td></tr>
            <tr><td style="padding:6px 0;color:#666;">Correo</td><td style="text-align:right;">${esc(email)}</td></tr>
            <tr><td style="padding:6px 0;color:#666;">Uso / combustible</td><td style="text-align:right;">${i.use} / ${i.fuelType}</td></tr>
            ${rows}
          </table>
          <p style="margin-top:16px;text-align:center;"><a href="${siteUrl}/admin" style="display:inline-block;padding:12px 24px;background:#122941;color:#d5b584;border-radius:8px;text-decoration:none;font-weight:bold;">Abrir en el panel</a></p>
        </div>${footer}</div>`
    });
  }

  const flags = await getPublicFlags(env.DB, ['*']);
  if (flags['calc.lead.emailCopy'] !== false) {
    await sendEmail(env, {
      to: [email],
      subject: 'Recibimos tu solicitud de preaprobacion · RapiMax',
      html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#333;">
        <div style="background:#122941;padding:28px;border-radius:12px 12px 0 0;text-align:center;"><h1 style="color:#d5b584;margin:0;font-size:22px;">RapiMax</h1></div>
        <div style="padding:28px;background:#fff;border:1px solid #eee;">
          <h2 style="font-size:18px;color:#122941;margin:0 0 12px;">Hola, ${esc(fullName.split(' ')[0])}</h2>
          <p style="font-size:15px;line-height:1.6;">${esc(texts.leadReceived || 'Recibimos tu solicitud. Un asesor te va a contactar pronto.')}</p>
          <div style="background:#f8f9fa;border-radius:8px;padding:16px;margin:16px 0;"><table style="width:100%;border-collapse:collapse;">${rows}</table></div>
          <p style="font-size:12px;color:#777;line-height:1.5;">${esc(texts.disclaimer || '')} ${esc(texts.disclaimerPublic || '')}</p>
          <p style="font-size:12px;color:#777;">Referencia: ${esc(data.refCode || leadId)}</p>
        </div>${footer}</div>`
    });
  }

  return corsResponse({ success: true, leadId, caseId, message: texts.leadReceived });
}

export async function onRequest(context) {
  const { request } = context;
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  if (method === 'OPTIONS') return handleOptions();
  if (path === '/api/features' && method === 'GET') return getFeatures(context);
  if (path === '/api/calc/config' && method === 'GET') return getConfig(context);
  if (path === '/api/calc/quote' && method === 'POST') return postQuote(context);
  if (path === '/api/calc/lead' && method === 'POST') return postLead(context);
  return errorResponse('Ruta no encontrada.', 404);
}
