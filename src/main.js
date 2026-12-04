import 'lenis/dist/lenis.css';
import './app.css';
import { features, loadFeatures, pageHidden } from './lib/utils/features.js';

// Runtime feature flags come from D1 (/api/features, managed in /admin).
// They are resolved before routing so a hidden page redirects and a visible one renders, with no flicker.
// If the API does not answer, routing fails open: nothing is hidden on a guess.
await loadFeatures();

// Hidden pages redirect to /contactanos (the historical production behavior).
const redirectTo = (path) => () => { window.location.replace(path); return import('./ContactApp.svelte'); };
const redirectToContact = redirectTo('/contactanos');
// With the long form hidden, "Solicitar financiamiento" lands on the calculator (it has the preapproval step).
const redirectSolicitud = pageHidden('calculatorPage') ? redirectToContact : redirectTo('/calculadora/');

// The calculator (main funnel) fails open; the long form stays hidden unless the API says it is on.
const solicitudHidden = !features.loaded || !features.solicitudPage;

const routes = {
  '/': () => import('./App.svelte'),
  '/calculadora': pageHidden('calculatorPage') ? redirectToContact : () => import('./CalculatorApp.svelte'),
  '/solicitud': solicitudHidden ? redirectSolicitud : () => import('./FinancingApp.svelte'),
  '/contactanos': () => import('./ContactApp.svelte'),
  '/requisitos': () => import('./RequirementsApp.svelte'),
  '/servicios': () => import('./ServicesApp.svelte'),
  '/mi-solicitud': () => import('./PortalApp.svelte'),
  '/ingresar': () => import('./IngresarApp.svelte'),
  '/terminos-y-condiciones': () => import('./TermsApp.svelte'),
  '/politica-de-privacidad': () => import('./PrivacyApp.svelte'),
  '/mi-credito': () => import('./LoanPortalApp.svelte')
};

if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
if (!window.location.hash) window.scrollTo(0, 0);

const normalizedPath = window.location.pathname.replace(/\/+$/, '') || '/';
const loadRootComponent = routes[normalizedPath] ?? routes['/'];
const { default: RootComponent } = await loadRootComponent();

const app = new RootComponent({
  target: document.getElementById('app')
});

export default app;
