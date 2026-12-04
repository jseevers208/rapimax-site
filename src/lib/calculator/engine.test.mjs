// Run with: node src/lib/calculator/engine.test.mjs
import assert from 'node:assert/strict';
import { quote, minDownPaymentPct, maxPriceForPayment, validateConfig, classifyBrand } from './engine.js';
import { DEFAULT_CALC_CONFIG } from './defaultConfig.js';

const cfg = DEFAULT_CALC_CONFIG;
const near = (a, b, eps = 0.01) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);
let passed = 0;
const test = (name, fn) => { fn(); passed += 1; console.log('ok  ', name); };

const anexo = { productLine: 'carro', brand: 'Toyota', year: 2024, use: 'personal', clientType: 'fisica', fuelType: 'combustion', currency: 'USD', price: 25000, downPaymentPct: 20, termMonths: 96 };

test('config por defecto valida', () => assert.deepEqual(validateConfig(cfg), []));

test('anexo A sin factor reproduce 340.73 / 471.73 / 490.14', () => {
  const q = quote(anexo, { ...cfg, rateAdjustmentFactor: 1 });
  assert.equal(q.ok, true);
  near(q.result.financiado, 21000);
  near(q.result.cuotaFija, 340.73);
  assert.equal(q.result.insurance.seguroActivo, 71);
  assert.equal(q.result.insurance.seguroSaldo, 11);
  assert.equal(q.result.insurance.seguroDesempleo, 17);
  assert.equal(q.result.insurance.gps, 32);
  near(q.result.totalMensualFijo, 471.73);
  near(q.result.totalMensualVariable, 490.14);
  assert.equal(q.result.variableFromMonth, 25);
});

test('anexo A con factor de la politica da 342.78 / 361.54', () => {
  const q = quote(anexo, cfg);
  near(q.result.cuotaFija, 342.78);
  near(q.result.cuotaVariable, 361.54);
  near(q.result.totalMensualFijo, 473.78);
});

test('prima minima por clase de marca', () => {
  const base = { productLine: 'carro', year: 2024, currency: 'USD' };
  assert.equal(minDownPaymentPct(cfg, { ...base, brand: 'Toyota' }), 20);
  assert.equal(minDownPaymentPct(cfg, { ...base, brand: 'Ford' }), 25);
  assert.equal(minDownPaymentPct(cfg, { ...base, brand: 'Audi' }), 35);
  assert.equal(minDownPaymentPct(cfg, { ...base, brand: 'BYD' }), 50);
  assert.equal(minDownPaymentPct(cfg, { ...base, year: 2019, brand: 'Chery' }), 50);
  assert.equal(minDownPaymentPct(cfg, { ...base, year: 2019, brand: 'Renault' }), 40);
});

test('clasificacion tolera acentos y alias', () => {
  assert.equal(classifyBrand('citroën', cfg).classKey, 'evitar');
  assert.equal(classifyBrand('Great Wall', cfg).classKey, 'china');
  assert.equal(classifyBrand('kgm', cfg).classKey, 'evitar');
  assert.equal(classifyBrand('Ferrari', cfg).class.blocked, true);
  assert.equal(classifyBrand('MarcaInventada', cfg).matched, false);
});

test('bloqueos: electrico, ultralujo, marca desconocida, ano fuera de tabla', () => {
  assert.equal(quote({ ...anexo, fuelType: 'electrico' }, cfg).reason, 'electric');
  assert.equal(quote({ ...anexo, brand: 'Ferrari' }, cfg).reason, 'ultraluxury');
  assert.equal(quote({ ...anexo, brand: 'Zzz' }, cfg).reason, 'brand');
  assert.equal(quote({ ...anexo, year: 2010 }, cfg).reason, 'year');
});

test('validaciones: prima menor al minimo y plazo mayor al maximo', () => {
  const q = quote({ ...anexo, downPaymentPct: 10, termMonths: 120 }, cfg);
  assert.equal(q.ok, false);
  assert.equal(q.validations.length, 2);
});

test('juridica no paga seguro de saldo ni desempleo', () => {
  const q = quote({ ...anexo, clientType: 'juridica' }, cfg);
  assert.equal(q.result.insurance.seguroSaldo, 0);
  assert.equal(q.result.insurance.seguroDesempleo, 0);
  assert.equal(q.result.insurance.seguroActivo, 71);
});

test('uso comercial usa la otra formula de seguro de activo', () => {
  const q = quote({ ...anexo, use: 'comercial' }, cfg);
  const expected = Math.ceil((0.002976 * 25000 - 2.939 * 2024 + 5946.94) * 1.12);
  assert.equal(q.result.insurance.seguroActivo, expected);
});

test('plazo que no toca el tramo variable', () => {
  const q = quote({ ...anexo, termMonths: 24 }, cfg);
  assert.equal(q.result.n2, 0);
  assert.equal(q.result.totalMensualVariable, null);
  assert.equal(q.result.cuotaVariable, 0);
});

test('CRC: tasas CRC, seguros convertidos con ceil a la centena, desempleo con cuota USD', () => {
  const fx = { rate: 510, date: '2026-12-04' };
  const q = quote({ ...anexo, currency: 'CRC', price: 25000 * 510 }, cfg, { exchangeRate: fx });
  assert.equal(q.ok, true);
  assert.equal(q.exchangePending, false);
  // seguro activo en USD identico al caso USD porque priceUSD = price / rate
  assert.equal(q.result.insurance.usd.seguroActivo, 71);
  assert.equal(q.result.insurance.seguroActivo, Math.ceil((71 * 510) / 100) * 100);
  assert.equal(q.result.insurance.gps, Math.ceil((32 * 510) / 100) * 100);
  assert.equal(q.result.insurance.usd.seguroDesempleo, 17);
  // cuota fija CRC con tasa CRC 13.95 (mayor que la USD)
  const rCRC = (13.95 / 1200) * cfg.rateAdjustmentFactor;
  const fin = 21000 * 510;
  near(q.result.cuotaFija, (fin * rCRC) / (1 - Math.pow(1 + rCRC, -96)), 1);
});

test('CRC sin tipo de cambio: cotiza la cuota y deja seguros pendientes', () => {
  const q = quote({ ...anexo, currency: 'CRC', price: 12000000 }, cfg, {});
  assert.equal(q.exchangePending, true);
  assert.equal(q.result.insurance, null);
  assert.ok(q.result.cuotaFija > 0);
});

test('modo inverso: precio maximo para una cuota objetivo', () => {
  const price = maxPriceForPayment(471.73, anexo, { ...cfg, rateAdjustmentFactor: 1 });
  assert.ok(price >= 24990 && price <= 25000, `precio ${price}`);
});

test('determinismo', () => {
  assert.deepEqual(quote(anexo, cfg).result, quote(anexo, cfg).result);
});

console.log(`\n${passed} pruebas en verde`);
