// Daily exchange rate (USD -> CRC, tipo de cambio de referencia de venta del BCCR).
//
// Providers, in order:
//   1. BCCR web service (gee.bccr.fi.cr). Needs a registered email and token
//      (env BCCR_EMAIL, BCCR_TOKEN). Indicator 318 = referencia, venta.
//   2. Ministerio de Hacienda public API (api.hacienda.go.cr/indicadores/tc).
//      Publishes the same BCCR reference rate, no credentials needed.
// If every provider fails, the last saved rate stays in use (policy).
// env.FX_PROVIDER can force one provider: 'bccr' | 'hacienda' | 'auto' (default).

import { saveRate, getLatestRate } from './_calc_store.js';

const pad = (n) => String(n).padStart(2, '0');
const ddmmyyyy = (d) => `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;

function withTimeout(ms) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return { signal: controller.signal, done: () => clearTimeout(timer) };
}

function validRate(value) {
  const rate = Number.parseFloat(String(value).replace(',', '.'));
  // Sanity window: a CRC/USD reference rate outside this range is a parsing error, not a market move.
  return Number.isFinite(rate) && rate > 100 && rate < 2000 ? rate : null;
}

/** Provider 1: BCCR web service (requires credentials). */
export async function fetchFromBccr(env) {
  if (!env.BCCR_EMAIL || !env.BCCR_TOKEN) {
    return { ok: false, provider: 'bccr', reason: 'missing_credentials' };
  }
  const indicator = env.BCCR_INDICATOR || '318';
  const today = new Date();
  const from = new Date(today.getTime() - 7 * 86400000);
  const params = new URLSearchParams({
    Indicador: indicator,
    FechaInicio: ddmmyyyy(from),
    FechaFinal: ddmmyyyy(today),
    Nombre: 'RapiMax',
    SubNiveles: 'N',
    CorreoElectronico: env.BCCR_EMAIL,
    Token: env.BCCR_TOKEN
  });
  const url = `https://gee.bccr.fi.cr/Indicadores/Suscripciones/WS/wsindicadoreseconomicos.asmx/ObtenerIndicadoresEconomicos?${params}`;
  const t = withTimeout(10000);
  try {
    const res = await fetch(url, { headers: { Accept: 'text/xml' }, signal: t.signal });
    if (!res.ok) return { ok: false, provider: 'bccr', reason: `http_${res.status}` };
    const xml = await res.text();
    const values = [...xml.matchAll(/<DES_FECHA>([^<]+)<\/DES_FECHA>[\s\S]*?<NUM_VALOR>([^<]+)<\/NUM_VALOR>/g)];
    if (!values.length) return { ok: false, provider: 'bccr', reason: 'no_data' };
    const [, fecha, valor] = values[values.length - 1];
    const rate = validRate(valor);
    if (!rate) return { ok: false, provider: 'bccr', reason: 'bad_value' };
    return { ok: true, provider: 'bccr', rate, date: fecha.slice(0, 10) };
  } catch (err) {
    return { ok: false, provider: 'bccr', reason: err.name === 'AbortError' ? 'timeout' : 'network' };
  } finally {
    t.done();
  }
}

/** Provider 2: Ministerio de Hacienda public API (same BCCR reference rate, no token). */
export async function fetchFromHacienda(env) {
  const url = env.HACIENDA_TC_URL || 'https://api.hacienda.go.cr/indicadores/tc';
  const t = withTimeout(10000);
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'RapiMax calculadora (rapimaxcr.com)' }, signal: t.signal });
    if (!res.ok) return { ok: false, provider: 'hacienda', reason: `http_${res.status}` };
    const data = await res.json();
    const venta = data?.dolar?.venta;
    const rate = validRate(venta?.valor);
    if (!rate) return { ok: false, provider: 'hacienda', reason: 'bad_value' };
    const date = typeof venta.fecha === 'string' && /^\d{4}-\d{2}-\d{2}/.test(venta.fecha)
      ? venta.fecha.slice(0, 10)
      : new Date().toISOString().slice(0, 10);
    return { ok: true, provider: 'hacienda', rate, date };
  } catch (err) {
    return { ok: false, provider: 'hacienda', reason: err.name === 'AbortError' ? 'timeout' : 'network' };
  } finally {
    t.done();
  }
}

/** Tries the providers in order and returns the first good reading, with the attempts made. */
export async function fetchBccrRate(env) {
  const mode = (env.FX_PROVIDER || 'auto').toLowerCase();
  const chain = mode === 'bccr' ? [fetchFromBccr]
    : mode === 'hacienda' ? [fetchFromHacienda]
    : [fetchFromBccr, fetchFromHacienda];
  const attempts = [];
  for (const provider of chain) {
    const result = await provider(env);
    attempts.push({ provider: result.provider, ok: result.ok, reason: result.reason });
    if (result.ok) return { ...result, attempts };
  }
  return { ok: false, reason: attempts.map((a) => `${a.provider}:${a.reason}`).join(', '), attempts };
}

/** Describes which providers are available, for the admin panel. */
export function describeFxProviders(env) {
  const mode = (env.FX_PROVIDER || 'auto').toLowerCase();
  const bccr = Boolean(env.BCCR_EMAIL && env.BCCR_TOKEN);
  return {
    mode,
    bccrConfigured: bccr,
    haciendaEnabled: mode !== 'bccr',
    active: mode === 'bccr' ? 'bccr' : mode === 'hacienda' ? 'hacienda' : (bccr ? 'bccr' : 'hacienda')
  };
}

/** Called by the daily cron and by the admin button. Saves the rate when it changed or when the day changed. */
export async function updateExchangeRate(env) {
  const db = env.DB;
  const result = await fetchBccrRate(env);
  if (!result.ok) {
    console.log('FX update skipped:', result.reason);
    return result;
  }
  const latest = await getLatestRate(db);
  if (latest && latest.source === result.provider && latest.date === result.date && latest.rate === result.rate) {
    return { ok: true, unchanged: true, provider: result.provider, rate: result.rate, date: result.date, attempts: result.attempts };
  }
  await saveRate(db, { rate: result.rate, date: result.date, source: result.provider });
  console.log(`FX rate saved from ${result.provider}: ${result.rate} (${result.date})`);
  return { ok: true, saved: true, provider: result.provider, rate: result.rate, date: result.date, attempts: result.attempts };
}
