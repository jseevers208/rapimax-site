// RapiMax quote engine v2. Pure, deterministic, isomorphic (browser and Worker).
// Implements the "Politica de Calculo, Calculadora Publica de Cuotas RapiMax" step by step.
// Every parameter comes from a config object (see defaultConfig.js); nothing is hard coded.
//
// quote(input, config, context) -> { ok, blocked?, reason?, message?, inputs, params, result, steps }
//
// input: { productLine, brand, year, use ('personal'|'comercial'), clientType ('fisica'|'juridica'),
//          fuelType, currency ('USD'|'CRC'), price, downPaymentPct?, downPayment?, termMonths? }
// context: { exchangeRate: { rate, date } | null }

const ceil = Math.ceil;

const normalize = (value) =>
  String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

export const toNumber = (value) => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value !== 'string') return 0;
  const parsed = Number.parseFloat(value.replace(/[^\d.-]/g, ''));
  return Number.isFinite(parsed) ? parsed : 0;
};

export const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Resolve a brand name against the config matrix. Returns { classKey, class, brand, matched }. */
export function classifyBrand(brandName, config) {
  const target = normalize(brandName);
  if (!target) return { classKey: null, matched: false };
  for (const [classKey, cls] of Object.entries(config.brandClasses || {})) {
    for (const brand of cls.brands || []) {
      const variants = normalize(brand).split(' / ');
      const whole = normalize(brand);
      if (whole === target || variants.includes(target) || brand.split('/').map(normalize).includes(target)) {
        return { classKey, class: cls, brand, matched: true };
      }
    }
  }
  return { classKey: null, matched: false };
}

/** List of brands for the UI: [{ name, classKey, blocked }] sorted alphabetically. */
export function listBrands(config) {
  const out = [];
  for (const [classKey, cls] of Object.entries(config.brandClasses || {})) {
    for (const name of cls.brands || []) out.push({ name, classKey, blocked: Boolean(cls.blocked) });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

export function getProductLine(config, productLine) {
  const lines = config.productLines || {};
  return lines[productLine] || lines.carro || Object.values(lines)[0] || null;
}

export function listYears(config, productLine) {
  const line = getProductLine(config, productLine);
  return (line?.rows || []).map((r) => r.year).sort((a, b) => b - a);
}

export function getRow(config, productLine, year) {
  const line = getProductLine(config, productLine);
  return (line?.rows || []).find((r) => Number(r.year) === Number(year)) || null;
}

/** Minimum down payment percent for year + brand + currency, per policy. */
export function minDownPaymentPct(config, { productLine, year, brand, currency }) {
  const row = getRow(config, productLine, year);
  if (!row) return null;
  const params = row[currency] || row.USD;
  const base = toNumber(params.primaMinPct);
  const cls = classifyBrand(brand, config);
  if (!cls.matched) return base;
  if (cls.class.blocked) return base;
  if (cls.class.overridePct != null) return Math.max(toNumber(cls.class.overridePct), base);
  return base + toNumber(cls.class.adjustPct || 0);
}

const monthlyRate = (annualPct, factor) => (toNumber(annualPct) / (100 * 12)) * toNumber(factor);

const levelPayment = (principal, r, n) => {
  if (!principal || !n) return 0;
  if (!r) return principal / n;
  return (principal * r) / (1 - Math.pow(1 + r, -n));
};

const toCRC = (usd, rate, roundTo) => ceil((usd * rate) / roundTo) * roundTo;

/**
 * Main entry point. Never throws on business conditions; returns { ok: false, blocked: true } with a message.
 */
export function quote(input, config, context = {}) {
  const steps = [];
  const note = (label, value) => steps.push({ label, value });

  const productLine = input.productLine || 'carro';
  const currency = input.currency === 'CRC' ? 'CRC' : 'USD';
  const use = input.use === 'comercial' ? 'comercial' : 'personal';
  const clientType = input.clientType === 'juridica' ? 'juridica' : 'fisica';
  const fuelType = input.fuelType || 'combustion';
  const year = Number.parseInt(input.year, 10);
  const price = Math.max(toNumber(input.price), 0);
  const texts = config.texts || {};

  // Hard blocks, in priority order (policy: electric prevails over the brand matrix).
  const fuel = (config.fuelTypes || []).find((f) => f.value === fuelType);
  if (fuel && fuel.allowed === false) {
    return { ok: false, blocked: true, reason: 'electric', message: texts.electricBlocked };
  }
  const cls = classifyBrand(input.brand, config);
  if (!cls.matched || cls.class.blocked) {
    return { ok: false, blocked: true, reason: cls.matched ? 'ultraluxury' : 'brand', message: texts.brandBlocked };
  }
  const row = getRow(config, productLine, year);
  if (!row) {
    return { ok: false, blocked: true, reason: 'year', message: texts.yearBlocked };
  }
  if (!price) {
    return { ok: false, blocked: false, reason: 'price', message: 'Ingresa el precio del vehiculo.' };
  }

  const params = row[currency];
  const usdParams = row.USD;
  const factor = toNumber(config.rateAdjustmentFactor) || 1;
  const charges = config.charges || {};
  const crcRound = toNumber(charges.crcRoundTo) || 100;

  // Exchange rate (only needed for CRC quotes).
  const fx = context.exchangeRate && toNumber(context.exchangeRate.rate) > 0 ? context.exchangeRate : null;
  const fxPending = currency === 'CRC' && !fx;
  const priceUSD = currency === 'CRC' ? (fx ? price / fx.rate : null) : price;

  // Steps 1 and 2: down payment.
  const primaMinPct = minDownPaymentPct(config, { productLine, year, brand: input.brand, currency });
  const primaMinima = price * (primaMinPct / 100);
  let downPaymentPct = input.downPaymentPct != null ? toNumber(input.downPaymentPct) : null;
  let downPayment = input.downPayment != null ? toNumber(input.downPayment) : null;
  if (downPayment == null && downPaymentPct == null) downPaymentPct = primaMinPct;
  if (downPayment == null) downPayment = price * (downPaymentPct / 100);
  if (downPaymentPct == null) downPaymentPct = price ? (downPayment / price) * 100 : 0;
  const maxPct = toNumber(config.maxDownPaymentPct) || 90;
  const validations = [];
  if (downPayment + 1e-9 < primaMinima) {
    validations.push({ field: 'downPayment', message: `La prima debe ser igual o mayor a la prima minima: ${primaMinPct}%` });
  }
  if (downPaymentPct > maxPct) validations.push({ field: 'downPayment', message: `La prima no puede superar el ${maxPct}%.` });
  note('Prima minima', `${primaMinPct}% (clase ${cls.class.label})`);

  // Step 3 and 4: financed amount and commission.
  const baseAFinanciar = Math.max(price - downPayment, 0);
  const comisionPct = toNumber(params.comisionPct);
  const montoComision = baseAFinanciar * (comisionPct / 100);
  const legalFees = toNumber(charges.legalFees?.[currency] || 0);
  const financiado = baseAFinanciar + montoComision + legalFees;
  note('Base a financiar', baseAFinanciar);
  note(`Comision ${comisionPct}%`, montoComision);
  if (legalFees) note('Gastos legales', legalFees);
  note('Monto financiado', financiado);

  // Step 6: term split.
  const plazoMax = Number.parseInt(params.plazoMaxMeses, 10);
  const minTerm = Number.parseInt(config.minTermMonths, 10) || 12;
  let plazoTotal = input.termMonths != null ? Number.parseInt(input.termMonths, 10) : plazoMax;
  if (!plazoTotal || plazoTotal < minTerm) plazoTotal = minTerm;
  if (plazoTotal > plazoMax) validations.push({ field: 'termMonths', message: `El plazo no puede superar el plazo maximo de ${plazoMax} meses` });
  const n1 = Math.min(Number.parseInt(params.plazoFijoMeses, 10), plazoTotal);
  const n2 = Math.max(plazoTotal - n1, 0);

  // Step 5, 7, 8, 9: payments.
  const rFija = monthlyRate(params.tasaFija, factor);
  const rVar = monthlyRate(params.tasaVariable, factor);
  const cuotaFija = levelPayment(financiado, rFija, plazoTotal);
  const saldoRestante = n2 > 0
    ? financiado * Math.pow(1 + rFija, n1) - cuotaFija * ((Math.pow(1 + rFija, n1) - 1) / rFija)
    : 0;
  const cuotaVariable = n2 > 0 ? levelPayment(saldoRestante, rVar, n2) : 0;
  note(`Tasa fija ${params.tasaFija}% (mensual ${(rFija * 100).toFixed(6)}%)`, cuotaFija);
  if (n2 > 0) {
    note(`Saldo al mes ${n1}`, saldoRestante);
    note(`Tasa variable ${params.tasaVariable}% (mensual ${(rVar * 100).toFixed(6)}%)`, cuotaVariable);
  }

  // Insurance and charges, always computed in USD first.
  let ins = null;
  if (!fxPending) {
    const financiadoUSD = currency === 'CRC' ? financiado / fx.rate : financiado;
    // For CRC quotes the unemployment formula needs the fixed payment recomputed in USD with the USD fixed rate.
    const cuotaFijaUSD = currency === 'CRC'
      ? levelPayment(financiadoUSD, monthlyRate(usdParams.tasaFija, factor), plazoTotal)
      : cuotaFija;
    const ia = charges.insuranceAsset?.[use] || charges.insuranceAsset?.personal;
    const seguroActivoUSD = ceil((ia.pricePerUSD * priceUSD + ia.perYear * year + ia.intercept) * ia.factor);
    const gpsUSD = toNumber(charges.gpsUSD);
    const juridica = clientType === 'juridica';
    const seguroSaldoUSD = juridica ? 0 : ceil((financiadoUSD * toNumber(charges.insuranceBalancePerMil)) / 1000);
    const seguroDesempleoUSD = juridica ? 0 : ceil(((cuotaFijaUSD + gpsUSD + seguroActivoUSD) * toNumber(charges.insuranceUnemploymentPerMil)) / 1000);
    const conv = (usd) => (currency === 'CRC' ? toCRC(usd, fx.rate, crcRound) : usd);
    ins = {
      usd: { seguroActivo: seguroActivoUSD, seguroSaldo: seguroSaldoUSD, seguroDesempleo: seguroDesempleoUSD, gps: gpsUSD, cuotaFijaUSD, financiadoUSD, priceUSD },
      seguroActivo: conv(seguroActivoUSD),
      seguroSaldo: conv(seguroSaldoUSD),
      seguroDesempleo: conv(seguroDesempleoUSD),
      gps: conv(gpsUSD)
    };
    note('Seguro de activo (USD)', seguroActivoUSD);
    note('Seguro de saldo (USD)', seguroSaldoUSD);
    note('Seguro de desempleo (USD)', seguroDesempleoUSD);
    note('GPS (USD)', gpsUSD);
  }

  const extras = ins ? ins.seguroActivo + ins.seguroSaldo + ins.seguroDesempleo + ins.gps : 0;
  const totalMensualFijo = cuotaFija + extras;
  const totalMensualVariable = n2 > 0 ? cuotaVariable + extras : null;

  return {
    ok: validations.length === 0,
    blocked: false,
    validations,
    inputs: { productLine, brand: cls.brand, brandClass: cls.classKey, year, use, clientType, fuelType, currency, price, downPayment, downPaymentPct, termMonths: plazoTotal },
    params: { ...params, primaMinPct, primaMinima, rateAdjustmentFactor: factor, plazoMax, minTerm, maxDownPaymentPct: maxPct },
    exchangeRate: fx ? { rate: fx.rate, date: fx.date || null, source: fx.source || null } : null,
    exchangePending: fxPending,
    result: {
      baseAFinanciar, comisionPct, montoComision, legalFees, financiado,
      n1, n2, rFija, rVar, cuotaFija, saldoRestante, cuotaVariable,
      insurance: ins,
      extras,
      totalMensualFijo,
      totalMensualVariable,
      variableFromMonth: n2 > 0 ? n1 + 1 : null
    },
    steps
  };
}

/**
 * Reverse mode: largest price whose fixed-period total payment fits a target monthly amount.
 * Keeps every other input (brand, year, pct down payment, term). Binary search on price.
 */
export function maxPriceForPayment(targetMonthly, input, config, context) {
  const target = toNumber(targetMonthly);
  if (!target) return null;
  let lo = 0;
  let hi = 1;
  const pay = (price) => {
    const q = quote({ ...input, price, downPayment: undefined }, config, context);
    return q.blocked || q.exchangePending ? null : q.result.totalMensualFijo;
  };
  if (pay(hi) == null) return null;
  while (pay(hi) < target && hi < 1e12) hi *= 2;
  for (let i = 0; i < 60; i += 1) {
    const mid = (lo + hi) / 2;
    if (pay(mid) <= target) lo = mid; else hi = mid;
  }
  return Math.floor(lo);
}

export function formatMoney(amount, currency = 'USD') {
  const n = Number.isFinite(amount) ? amount : 0;
  if (currency === 'CRC') return new Intl.NumberFormat('es-CR', { style: 'currency', currency: 'CRC', maximumFractionDigits: 0 }).format(Math.round(n));
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
}

/** Basic structural validation of a config object before it is published from the admin. */
export function validateConfig(config) {
  const errors = [];
  if (!config || typeof config !== 'object') return ['La configuracion no es un objeto.'];
  if (!(toNumber(config.rateAdjustmentFactor) > 0)) errors.push('rateAdjustmentFactor debe ser mayor que 0.');
  if (!config.productLines || !Object.keys(config.productLines).length) errors.push('Falta al menos una linea de producto.');
  for (const [key, line] of Object.entries(config.productLines || {})) {
    if (!Array.isArray(line.rows) || !line.rows.length) { errors.push(`La linea ${key} no tiene filas.`); continue; }
    const years = new Set();
    for (const r of line.rows) {
      const y = Number.parseInt(r.year, 10);
      if (!y) errors.push(`Fila sin ano en ${key}.`);
      if (years.has(y)) errors.push(`Ano ${y} repetido en ${key}.`);
      years.add(y);
      for (const cur of ['USD', 'CRC']) {
        const p = r[cur];
        if (!p) { errors.push(`${key} ${y}: falta ${cur}.`); continue; }
        for (const f of ['primaMinPct', 'tasaFija', 'tasaVariable', 'plazoFijoMeses', 'plazoMaxMeses', 'comisionPct']) {
          if (!Number.isFinite(toNumber(p[f])) || toNumber(p[f]) < 0) errors.push(`${key} ${y} ${cur}: ${f} invalido.`);
        }
        if (toNumber(p.plazoFijoMeses) > toNumber(p.plazoMaxMeses)) errors.push(`${key} ${y} ${cur}: plazo fijo mayor que el maximo.`);
      }
    }
  }
  const c = config.charges || {};
  if (!(toNumber(c.gpsUSD) >= 0)) errors.push('charges.gpsUSD invalido.');
  for (const u of ['personal', 'comercial']) {
    const ia = c.insuranceAsset?.[u];
    if (!ia) errors.push(`Falta insuranceAsset.${u}.`);
  }
  if (!config.brandClasses || !Object.keys(config.brandClasses).length) errors.push('Falta la matriz de marcas.');
  return errors;
}
