// Daily exchange rate from the Banco Central de Costa Rica.
// Service: Indicadores Economicos (gee.bccr.fi.cr). Requires a registered email and token
// (env BCCR_EMAIL, BCCR_TOKEN). Indicator 318 = tipo de cambio de referencia, venta.
// If credentials are missing or the call fails, the last saved rate stays in use (policy).

import { saveRate, getLatestRate } from './_calc_store.js';

const pad = (n) => String(n).padStart(2, '0');
const ddmmyyyy = (d) => `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;

export async function fetchBccrRate(env) {
  if (!env.BCCR_EMAIL || !env.BCCR_TOKEN) {
    return { ok: false, reason: 'missing_credentials' };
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
  const res = await fetch(url, { headers: { Accept: 'text/xml' } });
  if (!res.ok) return { ok: false, reason: `http_${res.status}` };
  const xml = await res.text();
  // Take the last (most recent) observation.
  const values = [...xml.matchAll(/<DES_FECHA>([^<]+)<\/DES_FECHA>[\s\S]*?<NUM_VALOR>([^<]+)<\/NUM_VALOR>/g)];
  if (!values.length) return { ok: false, reason: 'no_data' };
  const [, fecha, valor] = values[values.length - 1];
  const rate = Number.parseFloat(String(valor).replace(',', '.'));
  if (!Number.isFinite(rate) || rate <= 0) return { ok: false, reason: 'bad_value' };
  const date = fecha.slice(0, 10);
  return { ok: true, rate, date };
}

/** Called by the daily cron. Saves the rate when it changed or when the day changed. */
export async function updateExchangeRate(env) {
  const db = env.DB;
  const result = await fetchBccrRate(env);
  if (!result.ok) {
    console.log('BCCR update skipped:', result.reason);
    return result;
  }
  const latest = await getLatestRate(db);
  if (latest && latest.source === 'bccr' && latest.date === result.date && latest.rate === result.rate) {
    return { ok: true, unchanged: true };
  }
  await saveRate(db, { rate: result.rate, date: result.date, source: 'bccr' });
  console.log(`BCCR rate saved: ${result.rate} (${result.date})`);
  return { ok: true, saved: true, rate: result.rate, date: result.date };
}
