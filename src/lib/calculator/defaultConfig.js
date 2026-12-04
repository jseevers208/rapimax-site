// Default calculator configuration, transcribed from the
// "Politica de Calculo, Calculadora Publica de Cuotas RapiMax" (Victoria, 26 oct 2026).
//
// This object is the seed for the first calc_configs row in D1. After that, the
// active configuration lives in the database and is edited from /admin; this file
// is only a fallback when the database has nothing yet.
//
// Every number here is a business parameter. Nothing in the engine is hard coded.

export const CONFIG_SCHEMA_VERSION = 1;

const row = (year, primaMin, tasaFijaCRC, tasaFijaUSD, tasaVarCRC, tasaVarUSD, plazoFijo, plazoVar, plazoMax) => ({
  year,
  CRC: { primaMinPct: primaMin, tasaFija: tasaFijaCRC, tasaVariable: tasaVarCRC, plazoFijoMeses: plazoFijo, plazoVariableMeses: plazoVar, plazoMaxMeses: plazoMax, comisionPct: 5 },
  USD: { primaMinPct: primaMin, tasaFija: tasaFijaUSD, tasaVariable: tasaVarUSD, plazoFijoMeses: plazoFijo, plazoVariableMeses: plazoVar, plazoMaxMeses: plazoMax, comisionPct: 5 }
});

export const DEFAULT_CALC_CONFIG = Object.freeze({
  schemaVersion: CONFIG_SCHEMA_VERSION,
  label: 'Política de Cálculo 26 oct 2026 (estrategia normal)',
  // Monthly rate = annual / 1200 * rateAdjustmentFactor. The policy declares the factor
  // mandatory; set it to 1 from the admin if the internal quoter turns out not to use it.
  rateAdjustmentFactor: 1.014826326696,
  minTermMonths: 12,
  termStepMonths: 1,
  maxDownPaymentPct: 90,
  // Fixed charges and insurance coefficients (all in USD, per policy).
  charges: {
    gpsUSD: 32,
    legalFees: { USD: 0, CRC: 0 },
    insuranceAsset: {
      personal: { pricePerUSD: 0.002537, perYear: -2.871, intercept: 5810.86, factor: 1.12 },
      comercial: { pricePerUSD: 0.002976, perYear: -2.939, intercept: 5946.94, factor: 1.12 }
    },
    insuranceBalancePerMil: 0.5044,
    insuranceUnemploymentPerMil: 37.83,
    crcRoundTo: 100
  },
  // Product lines. Cars come from the policy. Motorcycles reuse the car table until
  // RapiMax supplies their own conditions (feature flag calc.motorcycles stays off).
  productLines: {
    carro: {
      label: 'Carro',
      rows: [
        row(2027, 20, 13.95, 11.95, 15.95, 13.95, 24, 72, 96),
        row(2026, 20, 13.95, 11.95, 15.95, 13.95, 24, 72, 96),
        row(2025, 20, 13.95, 11.95, 15.95, 13.95, 24, 72, 96),
        row(2024, 20, 13.95, 11.95, 15.95, 13.95, 24, 72, 96),
        row(2023, 20, 13.95, 11.95, 15.95, 13.95, 24, 72, 96),
        row(2022, 25, 13.95, 11.95, 15.95, 13.95, 24, 60, 84),
        row(2021, 25, 13.95, 11.95, 15.95, 13.95, 24, 60, 84),
        row(2020, 25, 13.95, 11.95, 15.95, 13.95, 24, 60, 84),
        row(2019, 25, 14.95, 12.95, 16.95, 14.95, 24, 36, 60),
        row(2018, 25, 14.95, 12.95, 16.95, 14.95, 24, 36, 60),
        row(2017, 25, 14.95, 12.95, 16.95, 14.95, 24, 36, 60),
        row(2016, 25, 14.95, 12.95, 16.95, 14.95, 24, 36, 60)
      ]
    },
    motocicleta: {
      label: 'Motocicleta',
      note: 'Copia de la tabla de carros. Pendiente de condiciones propias de RapiMax.',
      rows: [
        row(2027, 20, 13.95, 11.95, 15.95, 13.95, 24, 72, 96),
        row(2026, 20, 13.95, 11.95, 15.95, 13.95, 24, 72, 96),
        row(2025, 20, 13.95, 11.95, 15.95, 13.95, 24, 72, 96),
        row(2024, 20, 13.95, 11.95, 15.95, 13.95, 24, 72, 96),
        row(2023, 20, 13.95, 11.95, 15.95, 13.95, 24, 72, 96),
        row(2022, 25, 13.95, 11.95, 15.95, 13.95, 24, 60, 84),
        row(2021, 25, 13.95, 11.95, 15.95, 13.95, 24, 60, 84),
        row(2020, 25, 13.95, 11.95, 15.95, 13.95, 24, 60, 84),
        row(2019, 25, 14.95, 12.95, 16.95, 14.95, 24, 36, 60),
        row(2018, 25, 14.95, 12.95, 16.95, 14.95, 24, 36, 60),
        row(2017, 25, 14.95, 12.95, 16.95, 14.95, 24, 36, 60),
        row(2016, 25, 14.95, 12.95, 16.95, 14.95, 24, 36, 60)
      ]
    }
  },
  // Brand classes. "adjust" is added to the table minimum; "override" replaces it with max(override, table).
  brandClasses: {
    preferente: { label: 'Enfoque Preferente', adjustPct: 0, brands: [
      'Toyota', 'Nissan', 'Honda', 'Suzuki', 'Mitsubishi', 'Hyundai', 'Isuzu', 'Kia', 'Mazda', 'Lexus', 'Subaru',
      'Daihatsu', 'Volvo', 'BMW', 'Mercedes-Benz', 'Hino', 'Mitsubishi Fuso'
    ] },
    adicional: { label: 'Marcas Adicionales', adjustPct: 5, brands: [
      'Chevrolet', 'Volkswagen', 'Jeep', 'MINI', 'Fiat', 'Ford', 'Dodge', 'RAM', 'Cadillac', 'Chrysler', 'Lincoln', 'Buick', 'Scion'
    ] },
    evitar: { label: 'Marcas a Evitar', adjustPct: 15, brands: [
      'Renault', 'Land Rover', 'Audi', 'Jaguar', 'Citroen', 'GMC', 'Tesla', 'Porsche', 'Infiniti', 'Acura', 'Genesis',
      'SsangYong / KGM', 'Peugeot', 'Alfa Romeo', 'Skoda', 'SEAT', 'Cupra', 'Opel', 'DS Automobiles', 'Smart', 'Lancia',
      'Mahindra', 'Tata'
    ] },
    china: { label: 'Marcas Chinas', overridePct: 50, brands: [
      'BYD', 'Geely', 'Chery', 'JAC', 'GAC', 'Changan', 'GWM / Great Wall', 'Haval', 'Jetour', 'Dongfeng', 'Foton', 'BAIC',
      'JMC', 'MG', 'Maxus', 'DFSK', 'Omoda', 'Jaecoo', 'Exeed', 'Deepal', 'Aion', 'Bestune', 'Hongqi', 'SWM', 'Soueast',
      'Kaiyi', 'iCar', 'Lynk & Co', 'NIO', 'XPeng', 'Leapmotor', 'Wuling', 'Baojun', 'Seres', 'Skywell'
    ] },
    ultralujo: { label: 'Ultralujo y exóticos', blocked: true, brands: [
      'Ferrari', 'Lamborghini', 'Maserati', 'Bentley', 'Aston Martin', 'McLaren', 'Lotus', 'Rolls-Royce', 'Bugatti'
    ] }
  },
  fuelTypes: [
    { value: 'combustion', label: 'Gasolina o diésel', allowed: true },
    { value: 'hibrido', label: 'Híbrido', allowed: true },
    { value: 'electrico', label: '100% eléctrico', allowed: false }
  ],
  texts: {
    disclaimer: 'Cotización referencial, no constituye una aprobación de crédito. Sujeta a estudio y aprobación final por RapiMax.',
    disclaimerPublic: 'El resultado es únicamente informativo. Para una cotización formal contactá a RapiMax o a una agencia autorizada.',
    electricBlocked: 'RapiMax no financia vehículos 100% eléctricos por el momento. Si tenés dudas, escribinos por WhatsApp.',
    brandBlocked: 'Esta marca se cotiza de forma personalizada. Contactanos y un asesor te atiende directamente.',
    yearBlocked: 'Para vehículos de ese año cotizamos de forma personalizada. Contactanos y un asesor te atiende.',
    exchangePending: 'Pendiente',
    consent: 'Autorizo a RapiMax (Rapi Moto Credit S.A., cédula jurídica 3-101-748267) a utilizar mis datos para contactarme y gestionar esta solicitud de preaprobación, y a consultar mi información en las bases de datos crediticias correspondientes.',
    leadReceived: 'Recibimos tu solicitud. Un asesor de RapiMax te va a contactar pronto. El envío de este formulario no significa que el crédito haya sido aprobado.',
    variableNote: 'La cuota posterior al periodo fijo está sujeta a la tasa variable aplicable.'
  }
});

export const DEFAULT_FEATURE_FLAGS = Object.freeze([
  // key, enabled in production by default, visibility, description
  { key: 'calc.page', enabled: false, visibility: 'public', description: 'Página /calculadora y sus enlaces en el menú' },
  { key: 'calc.compare', enabled: true, visibility: 'public', description: 'Comparar hasta tres plazos lado a lado' },
  { key: 'calc.reverse', enabled: true, visibility: 'public', description: 'Modo inverso: de cuota objetivo a precio máximo' },
  { key: 'calc.share', enabled: true, visibility: 'public', description: 'Enlace para compartir la simulación' },
  { key: 'calc.motorcycles', enabled: false, visibility: 'public', description: 'Linea de motocicletas en la calculadora' },
  { key: 'calc.lead.whatsapp', enabled: true, visibility: 'public', description: 'Botón de WhatsApp con el resumen de la simulación' },
  { key: 'calc.lead.emailCopy', enabled: true, visibility: 'public', description: 'Copia de la simulación por correo al cliente' },
  { key: 'solicitud.page', enabled: false, visibility: 'public', description: 'Página /solicitud (formulario largo y Rapi-ID)' },
  { key: 'site.partners', enabled: false, visibility: 'public', description: 'Sección de aliados en el home' },
  { key: 'site.partnerMap', enabled: false, visibility: 'public', description: 'Mapa de aliados en el home' },
  { key: 'site.contactFaq', enabled: false, visibility: 'public', description: 'Preguntas frecuentes en Contactanos' },
  { key: 'site.footerQuickLinks', enabled: false, visibility: 'public', description: 'Enlaces rápidos en el pie de página' },
  { key: 'site.authButtons', enabled: false, visibility: 'public', description: 'Botones Ingresar y Lista de espera en el menú' },
  { key: 'agent.quoteContext', enabled: true, visibility: 'public', description: 'Max conoce la simulación en curso' }
]);
