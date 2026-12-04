import 'lenis/dist/lenis.css';
import './app.css';
import { features, loadFeatures } from './lib/utils/features.js';

// Runtime feature flags come from D1 (/api/features, managed in /admin).
// They are resolved before routing so a hidden page redirects and a visible one renders, with no flicker.
await loadFeatures();

// Hidden pages redirect to /contactanos (the historical production behavior).
const redirectTo = (path) => () => { window.location.replace(path); return import('./ContactApp.svelte'); };
const redirectToContact = redirectTo('/contactanos');
// With the long form hidden, "Solicitar financiamiento" lands on the calculator (it has the preapproval step).
const redirectSolicitud = features.calculatorPage ? redirectTo('/calculadora/') : redirectToContact;

const routes = {
  '/': () => import('./App.svelte'),
  '/calculadora': features.calculatorPage ? () => import('./CalculatorApp.svelte') : redirectToContact,
  '/solicitud': features.solicitudPage ? () => import('./FinancingApp.svelte') : redirectSolicitud,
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
