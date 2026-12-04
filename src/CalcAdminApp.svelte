<script>
  // RapiMax Admin · Calculadora. Control plane for the public quote calculator:
  // feature flags, versioned parameters, brand matrix, exchange rate, texts, leads and funnel.
  // Shares the session with /admin (sessionStorage.rapimax_admin_token).
  import { onMount } from 'svelte';
  import { quote as runQuote, validateConfig, formatMoney, listBrands } from './lib/calculator/engine.js';

  let token = (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('rapimax_admin_token')) || '';
  let currentUser = null;
  try { currentUser = JSON.parse(sessionStorage.getItem('rapimax_admin_user') || 'null'); } catch { currentUser = null; }
  let loginEmail = ''; let loginPassword = ''; let loginError = '';
  $: canEdit = !currentUser || ['super_admin', 'admin'].includes(currentUser.role);

  let section = 'features';
  const sections = [
    ['features', 'Features'], ['params', 'Parámetros'], ['brands', 'Marcas'], ['fx', 'Tipo de cambio'],
    ['texts', 'Textos'], ['leads', 'Leads y embudo'], ['versions', 'Versiones']
  ];

  let loading = true;
  let error = '';
  let toast = '';
  let overview = null;     // from calc_overview
  let draft = null;        // editable copy of the active config
  let dirty = false;
  let saving = false;
  let publishLabel = '';
  let publishNote = '';
  let configErrors = [];
  let leads = [];
  let leadDetail = null;
  let line = 'carro';

  // Preview
  let pv = { brand: 'Toyota', year: 2024, use: 'personal', clientType: 'fisica', currency: 'USD', price: 25000, downPaymentPct: null, termMonths: null };
  $: pvQuote = draft ? runQuote({ ...pv, fuelType: 'combustion' }, draft, { exchangeRate: overview?.exchangeRate }) : null;
  $: pvMoney = (v) => formatMoney(v, pv.currency);

  // Exchange rate
  let fxRate = ''; let fxDate = new Date().toISOString().slice(0, 10); let fxNote = ''; let fxBusy = false;

  // Brands editor: one textarea per class
  let brandText = {};
  const classMeta = { preferente: 'Sin recargo', adicional: 'Recargo +5% de prima', evitar: 'Recargo +15% de prima', china: 'Prima mínima 50%', ultralujo: 'No se cotiza en línea' };

  function showToast(msg) { toast = msg; setTimeout(() => (toast = ''), 2600); }

  async function api(method, body = null, query = '') {
    const res = await fetch(`/api/admin/calc${query}`, {
      method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
    if (res.status === 401) { token = ''; sessionStorage.removeItem('rapimax_admin_token'); return null; }
    return res.json();
  }

  async function login() {
    loginError = '';
    const res = await fetch('/api/admin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(loginEmail ? { action: 'login', email: loginEmail, password: loginPassword } : { password: loginPassword }) });
    const r = await res.json();
    if (!r.success) { loginError = r.error || 'Credenciales incorrectas.'; return; }
    token = r.token; currentUser = r.user || null;
    sessionStorage.setItem('rapimax_admin_token', token);
    if (currentUser) sessionStorage.setItem('rapimax_admin_user', JSON.stringify(currentUser));
    load();
  }
  function logout() { token = ''; sessionStorage.removeItem('rapimax_admin_token'); sessionStorage.removeItem('rapimax_admin_user'); }

  async function load() {
    loading = true; error = '';
    const r = await api('GET', null, '?action=calc_overview');
    if (!r) { loading = false; return; }
    if (r.error) { error = r.error; loading = false; return; }
    overview = r;
    resetDraft();
    loading = false;
  }
  function resetDraft() {
    draft = JSON.parse(JSON.stringify(overview.active.config));
    brandText = Object.fromEntries(Object.entries(draft.brandClasses).map(([k, c]) => [k, c.brands.join('\n')]));
    dirty = false; configErrors = [];
    publishLabel = `${draft.label || 'Parámetros'} · editado ${new Date().toLocaleDateString('es-CR')}`;
  }
  function touch() { dirty = true; draft = draft; }

  // ---------- Flags ----------
  async function toggleFlag(f, enabled) {
    const r = await api('POST', { action: 'calc_flag', key: f.key, enabled });
    if (r?.success) { overview.flags = r.flags; overview = overview; showToast(`${f.key} ${enabled ? 'activado' : 'desactivado'}`); }
    else showToast(r?.error || 'No se pudo cambiar el flag');
  }
  async function setVisibility(f, visibility) {
    const r = await api('POST', { action: 'calc_flag', key: f.key, visibility });
    if (r?.success) { overview.flags = r.flags; overview = overview; }
  }
  const flagGroup = (k) => k.startsWith('calc.') ? 'Calculadora' : k.startsWith('site.') ? 'Sitio' : k.startsWith('solicitud.') ? 'Solicitud' : 'Max';

  // ---------- Params ----------
  function setCell(row, cur, field, value) { row[cur][field] = Number(value); touch(); }
  function addYear() {
    const rows = draft.productLines[line].rows;
    const maxYear = Math.max(...rows.map((r) => r.year));
    const tpl = JSON.parse(JSON.stringify(rows.find((r) => r.year === maxYear)));
    tpl.year = maxYear + 1; rows.unshift(tpl); touch();
  }
  function removeYear(y) { draft.productLines[line].rows = draft.productLines[line].rows.filter((r) => r.year !== y); touch(); }

  function syncBrands() {
    for (const [k, text] of Object.entries(brandText)) {
      draft.brandClasses[k].brands = text.split('\n').map((s) => s.trim()).filter(Boolean);
    }
    touch();
  }

  async function save(publish) {
    syncBrands();
    configErrors = validateConfig(draft);
    if (configErrors.length) return;
    saving = true;
    const r = await api('POST', { action: 'calc_save', config: draft, label: publishLabel, note: publishNote, publish });
    saving = false;
    if (r?.success) { showToast(publish ? `Versión ${r.version} publicada` : `Borrador v${r.version} guardado`); await load(); }
    else configErrors = r?.errors || [r?.error || 'Error al guardar'];
  }
  async function activate(id) {
    if (!confirm('¿Activar esta versión? La calculadora pública la usará de inmediato.')) return;
    const r = await api('POST', { action: 'calc_activate', id });
    if (r?.success) { showToast('Versión activada'); await load(); }
  }
  async function loadVersionIntoDraft(id) {
    const r = await api('GET', null, `?action=calc_version&id=${id}`);
    if (r?.version) { draft = r.version.config; brandText = Object.fromEntries(Object.entries(draft.brandClasses).map(([k, c]) => [k, c.brands.join('\n')])); dirty = true; section = 'params'; showToast(`Versión ${r.version.version} cargada como borrador`); }
  }

  // ---------- FX ----------
  async function saveRate() {
    fxBusy = true;
    const r = await api('POST', { action: 'calc_rate', rate: Number(fxRate), date: fxDate, note: fxNote });
    fxBusy = false;
    if (r?.success) { showToast('Tipo de cambio guardado'); fxRate = ''; fxNote = ''; await load(); } else showToast(r?.error || 'Error');
  }
  async function fetchBccr() {
    fxBusy = true;
    const r = await api('POST', { action: 'calc_rate_fetch' });
    fxBusy = false;
    const src = r?.result?.provider === 'hacienda' ? 'Hacienda (referencia BCCR)' : 'BCCR';
    showToast(r?.success ? (r.result.unchanged ? `${src}: sin cambios (₡${r.result.rate} del ${r.result.date})` : `${src}: ₡${r.result.rate} del ${r.result.date}`) : `No se pudo consultar: ${r?.result?.reason || 'error'}`);
    await load();
  }

  // ---------- Leads ----------
  async function loadLeads() {
    const res = await fetch('/api/admin?action=list&type=leads&limit=50', { headers: { Authorization: `Bearer ${token}` } });
    const r = await res.json();
    leads = r.data || [];
  }
  $: if (section === 'leads' && token && !leads.length) loadLeads();
  const fmt = (v, cur) => (v == null ? '—' : formatMoney(Number(v), cur || 'USD'));
  const when = (s) => (s ? new Date(s.replace(' ', 'T') + 'Z').toLocaleString('es-CR', { dateStyle: 'short', timeStyle: 'short' }) : '');
  const fxAge = (r) => { if (!r?.fetchedAt) return null; return Math.floor((Date.now() - new Date(r.fetchedAt.replace(' ', 'T') + 'Z')) / 86400000); };
  const whenShort = (s) => (s ? new Date(s.replace(' ', 'T') + 'Z').toLocaleString('es-CR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).replace('.,', '') : '');
  const fxSourceLabel = (s) => ({ bccr: 'BCCR', hacienda: 'Hacienda', manual: 'Manual' }[s] || s || '');

  onMount(() => { if (token) load(); else loading = false; });
</script>

<svelte:head><title>RapiMax | Admin · Calculadora</title></svelte:head>

{#if !token}
  <div class="login">
    <form class="login__card" on:submit|preventDefault={login}>
      <h1>Admin · Calculadora</h1>
      <input class="login__input" type="email" placeholder="Email" bind:value={loginEmail} autocomplete="username" />
      <input class="login__input" type="password" placeholder="Contraseña" bind:value={loginPassword} autocomplete="current-password" />
      {#if loginError}<p class="login__error">{loginError}</p>{/if}
      <button class="login__btn" type="submit">Ingresar</button>
      <a class="login__link" href="/admin/">Volver al panel principal</a>
    </form>
  </div>
{:else}
  <div class="admin">
    <header class="header">
      <div class="header__left">
        <a class="header__back" href="/admin/">← Panel</a>
        <span class="header__brand">RapiMax</span>
        <span class="header__badge">Calculadora</span>
        {#if overview}<span class="header__meta">Parámetros v{overview.active.version} · {overview.active.label}</span>{/if}
      </div>
      <div class="header__right">
        {#if currentUser}<span class="header__user">{currentUser.name} · {currentUser.role}</span>{/if}
        <a class="header__link" href="/calculadora/?preview=calc.page" target="_blank" rel="noreferrer">Ver calculadora</a>
        <button class="header__logout" on:click={logout}>Salir</button>
      </div>
    </header>

    <nav class="nav">
      {#each sections as [id, label]}
        <button class="nav__tab" class:active={section === id} on:click={() => (section = id)}>{label}{#if id === 'params' && dirty} •{/if}</button>
      {/each}
    </nav>

    <main class="main">
      {#if toast}<div class="toast">{toast}</div>{/if}
      {#if loading}
        <p class="muted">Cargando…</p>
      {:else if error}
        <p class="err">{error}</p>
      {:else if overview && draft}

        <!-- ================= FEATURES ================= -->
        {#if section === 'features'}
          <div class="intro">
            <h2>Qué se ve en el sitio</h2>
            <p>Cada interruptor aplica al instante en rapimaxcr.com, sin tocar código. <strong>Público</strong> lo ve todo el mundo; <strong>privado</strong> solo quien abre la página con <code>?preview=clave</code> (sirve para revisar antes de lanzar); <strong>oculto</strong> lo apaga aunque esté activado.</p>
          </div>
          {#each ['Calculadora', 'Solicitud', 'Sitio', 'Max'] as group}
            <section class="card">
              <h3>{group}</h3>
              {#each overview.flags.filter((f) => flagGroup(f.key) === group) as f}
                <div class="flag">
                  <label class="switch">
                    <input type="checkbox" checked={f.enabled} disabled={!canEdit} on:change={(e) => toggleFlag(f, e.target.checked)} />
                    <span class="switch__track"><span class="switch__thumb"></span></span>
                  </label>
                  <div class="flag__body">
                    <strong>{f.description || f.key}</strong>
                    <span class="flag__meta"><code>{f.key}</code>{#if f.updatedBy} · {f.updatedBy} · {when(f.updatedAt)}{/if}</span>
                  </div>
                  <select class="sel" value={f.visibility} disabled={!canEdit} on:change={(e) => setVisibility(f, e.target.value)}>
                    <option value="public">Público</option><option value="private">Privado</option><option value="hidden">Oculto</option>
                  </select>
                </div>
              {/each}
            </section>
          {/each}

        <!-- ================= PARAMS ================= -->
        {:else if section === 'params'}
          <div class="two">
            <div>
              <div class="intro">
                <h2>Tabla de parámetros</h2>
                <p>Los cambios no afectan la calculadora hasta que publiqués una versión nueva. Cada publicación queda en el historial y se puede revertir.</p>
              </div>
              <section class="card">
                <div class="row-between">
                  <div class="seg">
                    {#each Object.entries(draft.productLines) as [k, l]}
                      <button class:active={line === k} on:click={() => (line = k)}>{l.label}</button>
                    {/each}
                  </div>
                  <button class="btn-ghost" on:click={addYear} disabled={!canEdit}>+ Año</button>
                </div>
                {#if draft.productLines[line].note}<p class="muted small">{draft.productLines[line].note}</p>{/if}
                <div class="tablewrap">
                  <table class="grid">
                    <thead><tr><th>Año</th><th>Prima mín.<br>CRC %</th><th>Prima mín.<br>USD %</th><th>Tasa fija<br>CRC %</th><th>Tasa fija<br>USD %</th><th>Tasa var.<br>CRC %</th><th>Tasa var.<br>USD %</th><th>Plazo fijo<br>meses</th><th>Plazo máx.<br>CRC</th><th>Plazo máx.<br>USD</th><th>Comisión<br>%</th><th></th></tr></thead>
                    <tbody>
                      {#each draft.productLines[line].rows as r (r.year)}
                        <tr>
                          <td><strong>{r.year}</strong></td>
                          <td><input type="number" step="1" value={r.CRC.primaMinPct} on:change={(e) => setCell(r, 'CRC', 'primaMinPct', e.target.value)} /></td>
                          <td><input type="number" step="1" value={r.USD.primaMinPct} on:change={(e) => setCell(r, 'USD', 'primaMinPct', e.target.value)} /></td>
                          <td><input type="number" step="0.01" value={r.CRC.tasaFija} on:change={(e) => setCell(r, 'CRC', 'tasaFija', e.target.value)} /></td>
                          <td><input type="number" step="0.01" value={r.USD.tasaFija} on:change={(e) => setCell(r, 'USD', 'tasaFija', e.target.value)} /></td>
                          <td><input type="number" step="0.01" value={r.CRC.tasaVariable} on:change={(e) => setCell(r, 'CRC', 'tasaVariable', e.target.value)} /></td>
                          <td><input type="number" step="0.01" value={r.USD.tasaVariable} on:change={(e) => setCell(r, 'USD', 'tasaVariable', e.target.value)} /></td>
                          <td><input type="number" step="1" value={r.USD.plazoFijoMeses} on:change={(e) => { setCell(r, 'USD', 'plazoFijoMeses', e.target.value); setCell(r, 'CRC', 'plazoFijoMeses', e.target.value); }} /></td>
                          <td><input type="number" step="1" value={r.CRC.plazoMaxMeses} on:change={(e) => setCell(r, 'CRC', 'plazoMaxMeses', e.target.value)} /></td>
                          <td><input type="number" step="1" value={r.USD.plazoMaxMeses} on:change={(e) => setCell(r, 'USD', 'plazoMaxMeses', e.target.value)} /></td>
                          <td><input type="number" step="0.5" value={r.USD.comisionPct} on:change={(e) => { setCell(r, 'USD', 'comisionPct', e.target.value); setCell(r, 'CRC', 'comisionPct', e.target.value); }} /></td>
                          <td><button class="x" title="Quitar año" on:click={() => removeYear(r.year)} disabled={!canEdit}>×</button></td>
                        </tr>
                      {/each}
                    </tbody>
                  </table>
                </div>
              </section>

              <section class="card">
                <h3>Cargos y seguros (en USD)</h3>
                <div class="fields">
                  <label><span>Factor de ajuste de tasa</span><input type="number" step="0.000000000001" bind:value={draft.rateAdjustmentFactor} on:change={touch} /><em>1 = sin factor. La política usa 1.014826326696.</em></label>
                  <label><span>GPS mensual (USD)</span><input type="number" step="0.01" bind:value={draft.charges.gpsUSD} on:change={touch} /></label>
                  <label><span>Seguro saldo deudor (por mil)</span><input type="number" step="0.0001" bind:value={draft.charges.insuranceBalancePerMil} on:change={touch} /></label>
                  <label><span>Seguro desempleo (por mil)</span><input type="number" step="0.01" bind:value={draft.charges.insuranceUnemploymentPerMil} on:change={touch} /></label>
                  <label><span>Gastos legales USD</span><input type="number" step="1" bind:value={draft.charges.legalFees.USD} on:change={touch} /></label>
                  <label><span>Gastos legales CRC</span><input type="number" step="100" bind:value={draft.charges.legalFees.CRC} on:change={touch} /></label>
                  <label><span>Plazo mínimo (meses)</span><input type="number" step="1" bind:value={draft.minTermMonths} on:change={touch} /></label>
                  <label><span>Prima máxima %</span><input type="number" step="1" bind:value={draft.maxDownPaymentPct} on:change={touch} /></label>
                  <label><span>Redondeo CRC (centena)</span><input type="number" step="1" bind:value={draft.charges.crcRoundTo} on:change={touch} /></label>
                </div>
                <h4>Seguro de activo: ceil((a × precioUSD + b × año + c) × factor)</h4>
                <div class="fields">
                  {#each ['personal', 'comercial'] as u}
                    <label><span>{u} · a (por USD)</span><input type="number" step="0.000001" bind:value={draft.charges.insuranceAsset[u].pricePerUSD} on:change={touch} /></label>
                    <label><span>{u} · b (por año)</span><input type="number" step="0.001" bind:value={draft.charges.insuranceAsset[u].perYear} on:change={touch} /></label>
                    <label><span>{u} · c</span><input type="number" step="0.01" bind:value={draft.charges.insuranceAsset[u].intercept} on:change={touch} /></label>
                    <label><span>{u} · factor</span><input type="number" step="0.01" bind:value={draft.charges.insuranceAsset[u].factor} on:change={touch} /></label>
                  {/each}
                </div>
              </section>
            </div>

            <aside class="side">
              <section class="card card--sticky">
                <h3>Vista previa con estos parámetros</h3>
                <div class="fields fields--tight">
                  <label><span>Marca</span><select bind:value={pv.brand}>{#each listBrands(draft).filter((b) => !b.blocked) as b}<option value={b.name}>{b.name}</option>{/each}</select></label>
                  <label><span>Año</span><select bind:value={pv.year}>{#each draft.productLines[line].rows as r}<option value={r.year}>{r.year}</option>{/each}</select></label>
                  <label><span>Uso</span><select bind:value={pv.use}><option value="personal">Personal</option><option value="comercial">Comercial</option></select></label>
                  <label><span>Cliente</span><select bind:value={pv.clientType}><option value="fisica">Física</option><option value="juridica">Jurídica</option></select></label>
                  <label><span>Moneda</span><select bind:value={pv.currency}><option>USD</option><option>CRC</option></select></label>
                  <label><span>Precio</span><input type="number" bind:value={pv.price} /></label>
                  <label><span>Prima %</span><input type="number" placeholder="mín." bind:value={pv.downPaymentPct} /></label>
                  <label><span>Plazo</span><input type="number" placeholder="máx." bind:value={pv.termMonths} /></label>
                </div>
                {#if pvQuote?.blocked}
                  <p class="err">{pvQuote.message}</p>
                {:else if pvQuote}
                  <div class="pv">
                    <div class="pv__big"><span>Cuota meses 1 a {pvQuote.result.n1}</span><strong>{pvMoney(pvQuote.result.totalMensualFijo)}</strong></div>
                    {#if pvQuote.result.totalMensualVariable != null}<div class="pv__row"><span>Desde el mes {pvQuote.result.variableFromMonth}</span><strong>{pvMoney(pvQuote.result.totalMensualVariable)}</strong></div>{/if}
                    {#each pvQuote.steps as s}<div class="pv__row pv__row--small"><span>{s.label}</span><span>{typeof s.value === 'number' ? s.value.toFixed(2) : s.value}</span></div>{/each}
                    {#if pvQuote.validations.length}{#each pvQuote.validations as v}<p class="err small">{v.message}</p>{/each}{/if}
                    {#if pvQuote.exchangePending}<p class="warn small">Sin tipo de cambio: seguros pendientes.</p>{/if}
                  </div>
                {/if}
              </section>

              <section class="card">
                <h3>Publicar</h3>
                <label class="lbl"><span>Nombre de la versión</span><input type="text" bind:value={publishLabel} /></label>
                <label class="lbl"><span>Nota (opcional)</span><input type="text" bind:value={publishNote} placeholder="Qué cambió y por qué" /></label>
                {#if configErrors.length}<ul class="errlist">{#each configErrors as e}<li>{e}</li>{/each}</ul>{/if}
                <div class="actions">
                  <button class="btn" on:click={() => save(true)} disabled={!canEdit || saving || !dirty}>{saving ? 'Guardando…' : 'Publicar ahora'}</button>
                  <button class="btn-ghost" on:click={() => save(false)} disabled={!canEdit || saving || !dirty}>Guardar borrador</button>
                  <button class="btn-ghost" on:click={resetDraft} disabled={!dirty}>Descartar</button>
                </div>
              </section>
            </aside>
          </div>

        <!-- ================= BRANDS ================= -->
        {:else if section === 'brands'}
          <div class="intro"><h2>Matriz de marcas</h2><p>Una marca por línea. Para alias usá "Nombre / Alias" (ej. GWM / Great Wall). Una marca que no esté en ninguna lista muestra el mensaje de contacto. Publicá desde Parámetros.</p></div>
          <div class="brands">
            {#each Object.entries(draft.brandClasses) as [k, c]}
              <section class="card">
                <h3>{c.label} <small>{classMeta[k] || ''}</small></h3>
                <textarea rows="12" bind:value={brandText[k]} on:input={() => (dirty = true)} on:change={syncBrands} disabled={!canEdit}></textarea>
                <p class="muted small">{(brandText[k] || '').split('\n').filter((s) => s.trim()).length} marcas</p>
              </section>
            {/each}
          </div>
          <div class="actions"><button class="btn" on:click={() => save(true)} disabled={!canEdit || !dirty || saving}>Publicar marcas</button></div>

        <!-- ================= FX ================= -->
        {:else if section === 'fx'}
          <div class="intro"><h2>Tipo de cambio (USD → CRC, venta)</h2><p>Se usa en las cotizaciones en colones. Todos los días a las 6:00 a.m. se consulta el tipo de cambio de referencia de venta del BCCR (directo al BCCR si hay credenciales; si no, por el API público del Ministerio de Hacienda, que publica el mismo dato). Si ninguna fuente responde, se mantiene el último valor. También podés fijarlo a mano.</p></div>
          <div class="two two--even">
            <div class="stack">
              <section class="card">
                <h3>Vigente</h3>
                {#if overview.exchangeRate}
                  <div class="fx-now">
                    <strong>₡{overview.exchangeRate.rate}</strong>
                    <div class="fx-now__meta">
                      <span>del {overview.exchangeRate.date}</span>
                      <span class="pill pill--src pill--{overview.exchangeRate.source}">{fxSourceLabel(overview.exchangeRate.source)}</span>
                    </div>
                  </div>
                  {#if fxAge(overview.exchangeRate) >= 2}<p class="warn">Lleva {fxAge(overview.exchangeRate)} días sin actualizarse.</p>{/if}
                {:else}
                  <p class="warn">Sin tipo de cambio. Las cotizaciones en colones muestran los seguros como "Pendiente".</p>
                {/if}
                <p class="muted small">
                  {#if overview.fxProviders?.active === 'bccr'}
                    Fuente automática: BCCR directo (credenciales presentes). Respaldo: Hacienda.
                  {:else if overview.bccrConfigured === false && overview.fxProviders?.haciendaEnabled}
                    Fuente automática: API público del Ministerio de Hacienda, que publica la referencia de venta del BCCR. Cuando RapiMax tenga su token del BCCR, se agregan BCCR_EMAIL y BCCR_TOKEN al Worker y pasa a consultarse directo al BCCR.
                  {:else}
                    Fuente automática: {overview.fxProviders?.active || 'sin definir'}.
                  {/if}
                </p>
                <div class="actions"><button class="btn-ghost" on:click={fetchBccr} disabled={fxBusy || !canEdit}>{fxBusy ? 'Consultando…' : 'Consultar tipo de cambio ahora'}</button></div>
              </section>
              <section class="card">
                <h3>Fijar manualmente</h3>
                <p class="muted small">Queda en el histórico con tu usuario. El automático de las 6:00 a.m. lo reemplaza cuando haya un valor nuevo.</p>
                <div class="fields">
                  <label><span>Tipo de cambio</span><input type="number" step="0.01" bind:value={fxRate} placeholder="444.44" /></label>
                  <label><span>Fecha</span><input type="date" bind:value={fxDate} /></label>
                  <label><span>Nota</span><input type="text" bind:value={fxNote} placeholder="Ej. BCCR venta del día" /></label>
                </div>
                <div class="actions"><button class="btn" on:click={saveRate} disabled={fxBusy || !canEdit || !(Number(fxRate) > 0)}>Guardar</button></div>
              </section>
            </div>
            <section class="card">
              <h3>Histórico <small>últimos {overview.rates.length}</small></h3>
              <div class="tablewrap">
                <table class="list fx-hist">
                  <thead><tr><th>Fecha</th><th>Valor</th><th>Fuente</th><th>Guardado</th></tr></thead>
                  <tbody>
                    {#each overview.rates as r}
                      <tr>
                        <td class="nowrap">{r.rate_date}</td>
                        <td class="nowrap"><strong>₡{r.rate}</strong></td>
                        <td>
                          <span class="pill pill--src pill--{r.source}">{fxSourceLabel(r.source)}</span>
                          {#if r.note}<div class="fx-note">{r.note}</div>{/if}
                        </td>
                        <td class="nowrap muted">{whenShort(r.fetched_at)}</td>
                      </tr>
                    {/each}
                    {#if !overview.rates.length}<tr><td colspan="4" class="muted">Nada todavía.</td></tr>{/if}
                  </tbody>
                </table>
              </div>
            </section>
          </div>

        <!-- ================= TEXTS ================= -->
        {:else if section === 'texts'}
          <div class="intro"><h2>Textos de la calculadora</h2><p>Se publican junto con los parámetros.</p></div>
          <section class="card">
            {#each Object.entries(draft.texts) as [k, v]}
              <label class="lbl"><span>{k}</span><textarea rows="2" bind:value={draft.texts[k]} on:input={touch} disabled={!canEdit}></textarea></label>
            {/each}
            <div class="actions"><button class="btn" on:click={() => save(true)} disabled={!canEdit || !dirty || saving}>Publicar textos</button></div>
          </section>

        <!-- ================= LEADS ================= -->
        {:else if section === 'leads'}
          <div class="kpis">
            <div class="kpi"><span>Simulaciones (30 d)</span><strong>{overview.stats.quotes?.total || 0}</strong><em>{overview.stats.quotes?.week || 0} esta semana · {overview.stats.quotes?.blocked || 0} bloqueadas</em></div>
            <div class="kpi"><span>Preaprobaciones</span><strong>{overview.stats.leads?.total || 0}</strong><em>{overview.stats.leads?.week || 0} esta semana</em></div>
            <div class="kpi"><span>Conversión</span><strong>{overview.stats.quotes?.total ? Math.round(100 * (overview.stats.leads?.total || 0) / overview.stats.quotes.total) : 0}%</strong><em>preaprobaciones / simulaciones</em></div>
            <div class="kpi"><span>Moneda (30 d)</span><strong>{overview.stats.byCurrency.map((c) => `${c.currency} ${c.c}`).join(' · ') || '—'}</strong><em>{overview.stats.byBrand.slice(0, 3).map((b) => `${b.brand} ${b.c}`).join(' · ')}</em></div>
          </div>
          <section class="card">
            <h3>Últimas preaprobaciones</h3>
            <div class="tablewrap">
              <table class="list">
                <thead><tr><th>Fecha</th><th>Nombre</th><th>Cédula</th><th>Celular</th><th>Vehículo</th><th>Precio</th><th>Prima</th><th>Plazo</th><th>Cuota</th><th>Estado</th></tr></thead>
                <tbody>
                  {#each leads as l}
                    <tr class="clickable" on:click={() => (leadDetail = leadDetail?.id === l.id ? null : l)}>
                      <td>{when(l.createdAt)}</td><td>{l.fullName || '—'}</td><td>{l.idNumber || '—'}</td><td>{l.phone || '—'}</td>
                      <td>{l.vehicleBrand || l.vehicleType || '—'} {l.vehicleYear || ''}{l.vehicleModel ? ` · ${l.vehicleModel}` : ''}</td>
                      <td>{fmt(l.vehicleValue, l.currency)}</td><td>{l.downPaymentPct != null ? `${Math.round(l.downPaymentPct)}%` : '—'}</td><td>{l.termMonths || '—'}</td>
                      <td><strong>{fmt(l.monthlyFixed ?? l.monthlyPayment, l.currency)}</strong></td><td>{l.status || 'nueva'}</td>
                    </tr>
                    {#if leadDetail?.id === l.id}
                      <tr class="detail"><td colspan="10">
                        <div class="detailgrid">
                          <div><span>Correo</span><strong>{l.email}</strong></div>
                          <div><span>Uso / cliente / combustible</span><strong>{l.vehicleUse} · {l.clientType} · {l.fuelType}</strong></div>
                          <div><span>Financiado (comisión {fmt(l.commissionAmount, l.currency)})</span><strong>{fmt(l.financedAmount, l.currency)}</strong></div>
                          <div><span>Seguros: vehículo / saldo / desempleo / GPS</span><strong>{fmt(l.insuranceAsset, l.currency)} / {fmt(l.insuranceBalance, l.currency)} / {fmt(l.insuranceUnemployment, l.currency)} / {fmt(l.gpsFee, l.currency)}</strong></div>
                          <div><span>Cuota variable desde el mes {l.variableFromMonth || '—'}</span><strong>{fmt(l.monthlyVariable, l.currency)}</strong></div>
                          <div><span>Tipo de cambio / versión / referencia</span><strong>{l.exchangeRate || '—'} ({l.exchangeRateDate || '—'}) · v{l.configVersion || '—'} · {l.refCode || '—'}</strong></div>
                          <div><span>Consentimiento</span><strong>{l.consentAt ? when(l.consentAt) : '—'}</strong></div>
                          <div><span>Origen</span><strong>{l.source || 'calculadora v2'}</strong></div>
                        </div>
                      </td></tr>
                    {/if}
                  {/each}
                  {#if !leads.length}<tr><td colspan="10" class="muted">Todavía no hay preaprobaciones.</td></tr>{/if}
                </tbody>
              </table>
            </div>
            <p class="muted small">Los leads también aparecen en el panel principal (pestaña Leads) y como Casos en el CRM.</p>
          </section>

        <!-- ================= VERSIONS ================= -->
        {:else if section === 'versions'}
          <div class="intro"><h2>Historial de versiones</h2><p>Activar una versión anterior es el "rollback". Cargar una versión la abre como borrador para editarla.</p></div>
          <section class="card">
            <table class="list"><thead><tr><th>v</th><th>Estado</th><th>Nombre</th><th>Nota</th><th>Autor</th><th>Creada</th><th>Publicada</th><th></th></tr></thead><tbody>
              {#each overview.versions as v}
                <tr class:current={v.status === 'active'}>
                  <td>{v.version}</td><td><span class="pill pill--{v.status}">{v.status}</span></td><td>{v.label}</td><td class="muted">{v.note || ''}</td><td>{v.created_by || ''}</td><td>{when(v.created_at)}</td><td>{when(v.published_at)}</td>
                  <td class="nowrap">
                    {#if v.status !== 'active'}<button class="btn-ghost small" on:click={() => activate(v.id)} disabled={!canEdit}>Activar</button>{/if}
                    <button class="btn-ghost small" on:click={() => loadVersionIntoDraft(v.id)} disabled={!canEdit}>Cargar</button>
                  </td>
                </tr>
              {/each}
            </tbody></table>
          </section>
        {/if}
      {/if}
    </main>
  </div>
{/if}

<style>
  :global(*) { box-sizing: border-box; }
  :global(body) { margin: 0; font-family: 'Montserrat', -apple-system, system-ui, sans-serif; background: #0a1929; color: #e8e4dc; -webkit-font-smoothing: antialiased; }
  .login { display: flex; align-items: center; justify-content: center; min-height: 100vh; padding: 20px; background: radial-gradient(ellipse at 50% 30%, #122941 0%, #0a1929 70%); }
  .login__card { background: rgba(255,255,255,.03); border: 1px solid rgba(255,255,255,.08); border-radius: 24px; padding: 48px 40px; width: 100%; max-width: 400px; display: grid; gap: 12px; text-align: center; }
  .login__card h1 { color: #d5b584; font-size: 1.1rem; margin: 0 0 12px; }
  .login__input { width: 100%; padding: 14px 18px; border: 1px solid rgba(255,255,255,.12); border-radius: 12px; background: rgba(255,255,255,.05); color: #fff; font-size: 1rem; }
  .login__btn { padding: 14px; border: 0; border-radius: 12px; background: linear-gradient(135deg, #d5b584, #c9a36e); color: #0a1929; font-weight: 700; font-size: 1rem; cursor: pointer; }
  .login__error { color: #ef4444; font-size: .85rem; margin: 0; }
  .login__link { color: rgba(255,246,226,.5); font-size: .82rem; }

  .header { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 24px; background: rgba(0,0,0,.25); border-bottom: 1px solid rgba(255,255,255,.06); position: sticky; top: 0; z-index: 10; backdrop-filter: blur(12px); flex-wrap: wrap; }
  .header__left, .header__right { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
  .header__back, .header__link { color: rgba(255,246,226,.6); font-size: .82rem; text-decoration: none; }
  .header__back:hover, .header__link:hover { color: #d5b584; }
  .header__brand { color: #d5b584; font-weight: 800; letter-spacing: .02em; }
  .header__badge { font-size: .65rem; font-weight: 700; text-transform: uppercase; letter-spacing: .12em; padding: 4px 10px; background: rgba(213,181,132,.12); border: 1px solid rgba(213,181,132,.2); border-radius: 6px; color: #d5b584; }
  .header__meta, .header__user { font-size: .78rem; color: rgba(255,246,226,.45); }
  .header__logout { background: none; border: 1px solid rgba(255,255,255,.12); border-radius: 8px; color: rgba(255,246,226,.5); padding: 6px 14px; cursor: pointer; font-size: .8rem; }

  .nav { display: flex; gap: 6px; padding: 16px 24px 0; flex-wrap: wrap; }
  .nav__tab { padding: 10px 18px; border: 1px solid rgba(255,255,255,.06); border-radius: 12px 12px 0 0; background: rgba(255,255,255,.02); color: rgba(255,246,226,.5); cursor: pointer; font: inherit; font-size: .85rem; font-weight: 500; border-bottom: 2px solid transparent; }
  .nav__tab.active { background: rgba(213,181,132,.08); border-color: rgba(213,181,132,.2); border-bottom-color: #d5b584; color: #d5b584; }
  .main { padding: 20px 24px 60px; max-width: 1400px; margin: 0 auto; display: grid; gap: 16px; }
  .toast { position: fixed; top: 70px; right: 24px; background: #d5b584; color: #0a1929; font-weight: 700; padding: 10px 16px; border-radius: 10px; z-index: 20; box-shadow: 0 10px 30px rgba(0,0,0,.4); }
  .intro h2 { margin: 0 0 4px; font-size: 1.15rem; color: #fff; }
  .intro p { margin: 0; color: rgba(255,246,226,.55); font-size: .88rem; max-width: 80ch; line-height: 1.5; }
  .intro code, .flag__meta code { background: rgba(255,255,255,.08); padding: 1px 6px; border-radius: 4px; font-size: .78rem; }
  .card { background: rgba(255,255,255,.03); border: 1px solid rgba(255,255,255,.08); border-radius: 16px; padding: 18px; display: grid; gap: 10px; align-content: start; }
  .card--sticky { position: sticky; top: 76px; }
  .card h3 { margin: 0; font-size: .95rem; color: #d5b584; }
  .card h3 small { color: rgba(255,246,226,.45); font-weight: 500; margin-left: 8px; font-size: .78rem; }
  .card h4 { margin: 8px 0 0; font-size: .8rem; color: rgba(255,246,226,.6); font-weight: 600; }
  .two { display: grid; grid-template-columns: minmax(0, 1fr) 360px; gap: 16px; align-items: start; }
  .two--even { grid-template-columns: minmax(0, 5fr) minmax(0, 6fr); }
  .two > div { display: grid; gap: 16px; }
  .stack { display: grid; gap: 16px; align-content: start; }
  .card { min-width: 0; }
  .fx-now { display: flex; align-items: baseline; gap: 14px; flex-wrap: wrap; }
  .fx-now strong { font-size: 2rem; color: #fff; line-height: 1; }
  .fx-now__meta { display: flex; align-items: center; gap: 8px; font-size: .8rem; color: rgba(255,246,226,.55); }
  .pill--src { font-weight: 600; letter-spacing: .02em; }
  .pill--hacienda, .pill--bccr { background: rgba(34,197,94,.16); color: #4ade80; }
  .pill--manual { background: rgba(213,181,132,.18); color: #d5b584; }
  table.fx-hist { table-layout: auto; }
  table.fx-hist th:nth-child(1), table.fx-hist td:nth-child(1) { width: 96px; }
  table.fx-hist th:nth-child(2), table.fx-hist td:nth-child(2) { width: 84px; }
  table.fx-hist th:nth-child(4), table.fx-hist td:nth-child(4) { width: 110px; text-align: right; }
  table.fx-hist td { overflow-wrap: anywhere; }
  .fx-note { margin-top: 5px; font-size: .72rem; line-height: 1.45; color: rgba(255,246,226,.5); overflow-wrap: anywhere; }
  .side { display: grid; gap: 16px; }
  .row-between { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
  .seg { display: inline-flex; background: rgba(255,255,255,.05); border-radius: 10px; padding: 3px; gap: 3px; }
  .seg button { border: 0; background: transparent; color: rgba(255,246,226,.55); padding: 7px 14px; border-radius: 8px; cursor: pointer; font: inherit; font-size: .82rem; font-weight: 600; }
  .seg button.active { background: rgba(213,181,132,.18); color: #d5b584; }

  .flag { display: grid; grid-template-columns: auto 1fr auto; gap: 14px; align-items: center; padding: 10px 0; border-top: 1px solid rgba(255,255,255,.06); }
  .flag:first-of-type { border-top: 0; }
  .flag__body { display: grid; gap: 2px; }
  .flag__body strong { font-size: .9rem; color: #fff; font-weight: 600; }
  .flag__meta { font-size: .74rem; color: rgba(255,246,226,.4); }
  .switch { position: relative; display: inline-block; width: 44px; height: 24px; cursor: pointer; }
  .switch input { opacity: 0; width: 0; height: 0; position: absolute; }
  .switch__track { position: absolute; inset: 0; background: rgba(255,255,255,.14); border-radius: 24px; transition: background .2s; }
  .switch__thumb { position: absolute; top: 3px; left: 3px; width: 18px; height: 18px; background: #fff; border-radius: 50%; transition: transform .2s; }
  .switch input:checked + .switch__track { background: #22c55e; }
  .switch input:checked + .switch__track .switch__thumb { transform: translateX(20px); }
  .switch input:disabled + .switch__track { opacity: .5; }
  .switch input:focus-visible + .switch__track { outline: 2px solid #d5b584; }
  .sel, .fields select, .fields input, .lbl input, .lbl textarea, textarea { background: rgba(255,255,255,.05); color: #e8e4dc; border: 1px solid rgba(255,255,255,.12); border-radius: 8px; padding: 8px 10px; font: inherit; font-size: .85rem; width: 100%; }
  .sel { width: auto; }
  .fields { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 10px; }
  .fields--tight { grid-template-columns: 1fr 1fr; }
  .fields label, .lbl { display: grid; gap: 4px; font-size: .72rem; color: rgba(255,246,226,.55); }
  .fields label em { font-style: normal; font-size: .7rem; color: rgba(255,246,226,.4); }
  .tablewrap { overflow-x: auto; }
  table.grid { border-collapse: collapse; width: 100%; font-size: .8rem; }
  table.grid th { font-weight: 600; color: rgba(255,246,226,.5); font-size: .68rem; text-align: center; padding: 6px 4px; line-height: 1.2; }
  table.grid td { padding: 3px; text-align: center; }
  table.grid input { width: 72px; background: rgba(255,255,255,.05); color: #fff; border: 1px solid rgba(255,255,255,.1); border-radius: 6px; padding: 6px; font: inherit; font-size: .8rem; text-align: center; }
  table.grid input:focus { border-color: #d5b584; outline: none; }
  .x { background: none; border: 0; color: rgba(255,246,226,.35); font-size: 1.1rem; cursor: pointer; }
  .x:hover { color: #ef4444; }
  table.list { width: 100%; border-collapse: collapse; font-size: .8rem; }
  table.list th { text-align: left; color: rgba(255,246,226,.5); font-weight: 600; font-size: .7rem; padding: 6px 8px; border-bottom: 1px solid rgba(255,255,255,.08); }
  table.list td { padding: 8px; border-bottom: 1px solid rgba(255,255,255,.05); vertical-align: top; }
  table.list tr.current td { background: rgba(213,181,132,.06); }
  table.list tr.clickable { cursor: pointer; } table.list tr.clickable:hover td { background: rgba(255,255,255,.03); }
  tr.detail td { background: rgba(255,255,255,.02); }
  .detailgrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 10px; padding: 6px 0; }
  .detailgrid div { display: grid; gap: 2px; } .detailgrid span { font-size: .68rem; color: rgba(255,246,226,.45); } .detailgrid strong { font-weight: 600; color: #fff; font-size: .82rem; }
  .pill { font-size: .68rem; padding: 2px 8px; border-radius: 999px; background: rgba(255,255,255,.08); }
  .pill--active { background: rgba(34,197,94,.2); color: #22c55e; } .pill--draft { background: rgba(213,181,132,.2); color: #d5b584; } .pill--archived { color: rgba(255,246,226,.4); }
  .nowrap { white-space: nowrap; }
  .btn { background: linear-gradient(135deg, #d5b584, #c9a36e); color: #0a1929; border: 0; border-radius: 10px; padding: 11px 18px; font: inherit; font-weight: 700; cursor: pointer; }
  .btn:disabled, .btn-ghost:disabled { opacity: .45; cursor: not-allowed; }
  .btn-ghost { background: none; border: 1px solid rgba(255,255,255,.15); color: rgba(255,246,226,.75); border-radius: 10px; padding: 10px 16px; font: inherit; font-weight: 600; cursor: pointer; }
  .btn-ghost.small { padding: 5px 10px; font-size: .75rem; }
  .actions { display: flex; gap: 8px; flex-wrap: wrap; }
  .pv { display: grid; gap: 4px; }
  .pv__big { display: grid; text-align: center; background: #122941; border-radius: 12px; padding: 14px; margin-bottom: 6px; }
  .pv__big span { font-size: .72rem; color: rgba(255,246,226,.6); } .pv__big strong { font-size: 1.8rem; color: #fff; }
  .pv__row { display: flex; justify-content: space-between; gap: 10px; font-size: .82rem; }
  .pv__row--small { font-size: .72rem; color: rgba(255,246,226,.5); }
  .big { font-size: 1.6rem; color: #fff; margin: 0; } .big small { font-size: .78rem; color: rgba(255,246,226,.5); margin-left: 8px; }
  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; }
  .kpi { background: rgba(255,255,255,.03); border: 1px solid rgba(255,255,255,.08); border-radius: 14px; padding: 14px; display: grid; gap: 2px; }
  .kpi span { font-size: .7rem; color: rgba(255,246,226,.5); } .kpi strong { font-size: 1.5rem; color: #fff; } .kpi em { font-style: normal; font-size: .72rem; color: rgba(255,246,226,.45); }
  .brands { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 12px; }
  textarea { resize: vertical; font-size: .82rem; line-height: 1.5; }
  .muted { color: rgba(255,246,226,.45); } .small { font-size: .76rem; margin: 0; }
  .err { color: #ef4444; margin: 0; } .warn { color: #f59e0b; margin: 0; }
  .errlist { margin: 0; padding-left: 18px; color: #ef4444; font-size: .8rem; }
  @media (max-width: 980px) { .two { grid-template-columns: 1fr; } .card--sticky { position: static; } }
</style>
