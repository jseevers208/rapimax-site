// Feature flags for RapiMax.
//
// Since v3 the flags live in D1 (table feature_flags) and are managed from /admin.
// They are loaded once before the app mounts (see main.js) so every component can keep
// reading `features.x` synchronously. Nothing is hidden with code anymore.
//
// DEMO_MODE (build-time, VITE_DEMO_MODE=true) now only controls the demo banner and the
// guided tour, and provides the fallback defaults when the API cannot be reached.

export const DEMO_MODE = import.meta.env.VITE_DEMO_MODE === 'true';

// Map from D1 flag keys to the names components use.
const FLAG_MAP = {
  'calc.page': ['calculatorPage', 'navProductLinks'],
  'solicitud.page': ['solicitudPage'],
  'site.partners': ['partners'],
  'site.partnerMap': ['partnerMap'],
  'site.contactFaq': ['contactFaq'],
  'site.footerQuickLinks': ['footerQuickLinks'],
  'site.authButtons': ['authButtons'],
  'calc.compare': ['calcCompare'],
  'calc.reverse': ['calcReverse'],
  'calc.share': ['calcShare'],
  'calc.motorcycles': ['calcMotorcycles'],
  'calc.lead.whatsapp': ['calcLeadWhatsapp'],
  'calc.lead.emailCopy': ['calcLeadEmailCopy'],
  'agent.quoteContext': ['agentQuoteContext']
};

// Mutable on purpose: filled by loadFeatures() before the app mounts.
export const features = {
  partners: DEMO_MODE,
  partnerMap: DEMO_MODE,
  contactFaq: DEMO_MODE,
  footerQuickLinks: DEMO_MODE,
  authButtons: DEMO_MODE,
  calculatorPage: DEMO_MODE,
  solicitudPage: DEMO_MODE,
  navProductLinks: DEMO_MODE,
  calcCompare: true,
  calcReverse: true,
  calcShare: true,
  calcMotorcycles: false,
  calcLeadWhatsapp: true,
  calcLeadEmailCopy: true,
  agentQuoteContext: true,
  demoBanner: DEMO_MODE,
  demoTour: DEMO_MODE,
  loaded: false,
  raw: {}
};

const CACHE_KEY = 'rmx_features_v1';
const CACHE_TTL_MS = 60 * 1000;

function applyFlags(raw) {
  features.raw = raw || {};
  for (const [key, names] of Object.entries(FLAG_MAP)) {
    if (typeof raw?.[key] === 'boolean') for (const n of names) features[n] = raw[key];
  }
  // In the demo every page is reachable regardless of the production defaults.
  if (DEMO_MODE) {
    for (const n of ['calculatorPage', 'navProductLinks', 'solicitudPage', 'partners', 'partnerMap', 'contactFaq', 'footerQuickLinks', 'authButtons']) {
      if (raw?.[demoKeyFor(n)] !== false) features[n] = true;
    }
  }
  features.loaded = true;
}

function demoKeyFor(name) {
  for (const [key, names] of Object.entries(FLAG_MAP)) if (names.includes(name)) return key;
  return null;
}

/** Resolve a ?preview=flag.key parameter into a cookie the API understands (private flags). */
function capturePreview() {
  if (typeof window === 'undefined') return false;
  const preview = new URLSearchParams(window.location.search).get('preview');
  if (!preview) return false;
  document.cookie = `rmx_preview=${encodeURIComponent(preview)}; path=/; max-age=86400; SameSite=Lax`;
  return true;
}

export async function loadFeatures({ timeoutMs = 1500 } = {}) {
  if (typeof window === 'undefined') return features;
  const hasPreview = capturePreview();
  if (!hasPreview) {
    try {
      const cached = JSON.parse(sessionStorage.getItem(CACHE_KEY) || 'null');
      if (cached && Date.now() - cached.t < CACHE_TTL_MS) { applyFlags(cached.flags); return features; }
    } catch { /* ignore */ }
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const res = await fetch('/api/features', { signal: controller.signal, credentials: 'same-origin' });
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      applyFlags(data.flags);
      try { sessionStorage.setItem(CACHE_KEY, JSON.stringify({ t: Date.now(), flags: data.flags })); } catch { /* ignore */ }
    }
  } catch {
    // Keep the build-time defaults.
  }
  return features;
}

export const DEMO_CREDENTIALS = Object.freeze({
  adminEmail: 'demo@rapimax-dev.com',
  adminPassword: 'RapiMaxDemo2026',
  borrowerEmail: 'maria.rojas@ejemplo.co.cr',
  borrowerCedula: '1-1910-0328'
});
