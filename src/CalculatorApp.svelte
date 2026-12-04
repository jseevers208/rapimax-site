<script>
  // RapiMax public quote calculator v3. Follows the Politica de Calculo (26 oct 2026) and the
  // approved screens (Anexos A, B, C). Every parameter comes from /api/calc/config.
  import { onMount } from 'svelte';
  import SiteLayout from './lib/components/SiteLayout.svelte';
  import { features } from './lib/utils/features.js';
  import { quote as runQuote, minDownPaymentPct, maxPriceForPayment, formatMoney, getRow, toNumber } from './lib/calculator/engine.js';

  // ---------- Remote configuration ----------
  let cfg = null;          // active config
  let brands = [];
  let years = {};
  let exchangeRate = null;
  let whatsapp = '50671996622';
  let configError = '';
  let configVersion = 0;

  // ---------- Inputs (step 1) ----------
  let productLine = 'carro';
  let brand = '';
  let year = '';
  let use = 'personal';
  let clientType = 'fisica';
  let fuelType = 'combustion';
  let currency = 'USD';
  let priceText = '';
  let downPct = null;      // null until the user touches it, so it follows the minimum
  let termMonths = null;   // null until the user touches it, so it follows the maximum
  let model = '';

  // ---------- UI state ----------
  let step = 1;
  let showBreakdown = false;
  let showCompare = false;
  let reverseMode = false;
  let targetText = '';
  let refCode = '';
  let quoteId = null;
  let sessionId = '';
  let shared = false;
  let copied = false;

  // ---------- Step 2 ----------
  let fullName = '';
  let idNumber = '';
  let phone = '';
  let email = '';
  let consent = false;
  let website = ''; // honeypot
  let sending = false;
  let sent = null;   // server message
  let leadErrors = {};

  const sid = () => {
    try {
      let s = sessionStorage.getItem('rmx_sid');
      if (!s) { s = Math.random().toString(36).slice(2) + Date.now().toString(36); sessionStorage.setItem('rmx_sid', s); }
      return s;
    } catch { return ''; }
  };

  const num = (t) => toNumber(String(t));
  $: price = num(priceText);

  $: yearList = cfg ? (years[productLine] || []) : [];
  $: row = cfg && year ? getRow(cfg, productLine, year) : null;
  $: params = row ? row[currency] : null;
  $: primaMin = cfg && year && brand ? minDownPaymentPct(cfg, { productLine, year, brand, currency }) : null;
  $: effectivePct = primaMin == null ? null : (downPct == null ? primaMin : Math.max(downPct, primaMin));
  $: termMax = params ? Number(params.plazoMaxMeses) : 96;
  $: termMin = cfg ? Number(cfg.minTermMonths || 12) : 12;
  $: effectiveTerm = termMonths == null ? termMax : Math.min(Math.max(termMonths, termMin), termMax);
  $: input = { productLine, brand, year, use, clientType, fuelType, currency, price, downPaymentPct: effectivePct, termMonths: effectiveTerm };
  $: ready = Boolean(cfg && brand && year && price > 0);
  $: q = ready ? runQuote(input, cfg, { exchangeRate }) : null;
  $: blocked = q && q.blocked ? q : (cfg && brand && fuelType && !ready ? preBlock() : null);
  $: money = (v) => formatMoney(v, currency);
  $: isCRC = currency === 'CRC';
  $: symbol = isCRC ? '₡' : '$';
  $: brandInfo = brands.find((b) => b.name === brand);
  $: compareTerms = q && !q.blocked ? [...new Set([24, 36, 48, 60, 72, 84, 96].filter((t) => t >= termMin && t <= termMax && t !== effectiveTerm))].slice(-2).concat([effectiveTerm]).sort((a, b) => a - b) : [];
  $: compareRows = compareTerms.map((t) => ({ t, r: runQuote({ ...input, termMonths: t }, cfg, { exchangeRate }).result }));
  $: reversePrice = reverseMode && cfg && brand && year && num(targetText) > 0 ? maxPriceForPayment(num(targetText), { ...input, price: 1 }, cfg, { exchangeRate }) : null;
  $: whatsappText = encodeURIComponent(q && !q.blocked
    ? `Hola RapiMax, simulé en la web: ${brand} ${year}, precio ${money(price)}, prima ${effectivePct}%, plazo ${effectiveTerm} meses, cuota estimada ${money(q.result.totalMensualFijo)}. Referencia ${refCode || ''}. Quiero continuar.`
    : `Hola RapiMax, quiero cotizar un ${brand || 'vehículo'} ${year || ''}.`);

  // Blocks that apply before the price is typed (electric, ultra luxury, unknown brand).
  function preBlock() {
    const fuel = (cfg.fuelTypes || []).find((f) => f.value === fuelType);
    if (fuel && fuel.allowed === false) return { blocked: true, reason: 'electric', message: cfg.texts.electricBlocked };
    if (brand && brandInfo?.blocked) return { blocked: true, reason: 'ultraluxury', message: cfg.texts.brandBlocked };
    if (brand === '__otra__') return { blocked: true, reason: 'brand', message: cfg.texts.brandBlocked };
    return null;
  }

  // ---------- Formatting helpers ----------
  const pct = (v) => `${Math.round(v)}%`;
  const fmtDate = (iso) => { if (!iso) return ''; const [y, m, d] = String(iso).slice(0, 10).split('-'); return `${d}/${m}/${y}`; };
  const onPriceInput = (e) => { priceText = e.target.value.replace(/[^\d.]/g, ''); };
  const onPriceBlur = () => { if (price > 0) priceText = String(Math.round(price)); };

  // ---------- Share link ----------
  function readShareParams() {
    const p = new URLSearchParams(window.location.search);
    if (!p.has('m')) return;
    brand = p.get('m') || ''; year = p.get('a') || ''; currency = p.get('c') === 'CRC' ? 'CRC' : 'USD';
    priceText = p.get('p') || ''; use = p.get('u') === 'comercial' ? 'comercial' : 'personal';
    clientType = p.get('t') === 'juridica' ? 'juridica' : 'fisica'; fuelType = p.get('f') || 'combustion';
    if (p.get('d')) downPct = Number(p.get('d')); if (p.get('n')) termMonths = Number(p.get('n'));
    if (p.get('l') === 'motocicleta' && features.calcMotorcycles) productLine = 'motocicleta';
    shared = true;
  }
  function shareUrl() {
    const p = new URLSearchParams({ m: brand, a: year, c: currency, p: String(Math.round(price)), u: use, t: clientType, f: fuelType, d: String(effectivePct), n: String(effectiveTerm), l: productLine });
    return `${window.location.origin}/calculadora/?${p}`;
  }
  async function copyShare() {
    try { await navigator.clipboard.writeText(shareUrl()); copied = true; setTimeout(() => (copied = false), 2000); } catch { window.prompt('Copiá este enlace', shareUrl()); }
  }

  // ---------- Server quote (for the funnel and the lead) ----------
  let logTimer;
  function scheduleLog() {
    clearTimeout(logTimer);
    if (!q || q.blocked) return;
    logTimer = setTimeout(async () => {
      try {
        const res = await fetch('/api/calc/quote', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ input, sessionId, refCode: refCode || undefined }) });
        const data = await res.json();
        if (data.refCode) refCode = data.refCode;
        if (data.quoteId) quoteId = data.quoteId;
      } catch { /* offline: local result still shows */ }
    }, 1200);
  }
  $: if (q && !q.blocked && q.ok) scheduleLog();

  function goStep2() {
    if (!q || !q.ok) return;
    step = 2; leadErrors = {}; sent = null;
    setTimeout(() => document.querySelector('.calc-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30);
  }
  function goStep1() { step = 1; }

  async function submitLead() {
    if (sending) return;
    sending = true; leadErrors = {};
    try {
      const res = await fetch('/api/calc/lead', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fullName, idNumber, phone, email, consent, website, model, input, refCode, quoteId })
      });
      const data = await res.json();
      if (data.success) { sent = data.message; step = 3; }
      else if (data.errors) leadErrors = data.errors;
      else leadErrors = { quote: data.error || 'No pudimos enviar tu solicitud. Intentá de nuevo.' };
    } catch {
      leadErrors = { quote: 'Sin conexión. Revisá tu internet e intentá de nuevo.' };
    } finally { sending = false; }
  }

  onMount(async () => {
    sessionId = sid();
    try {
      const res = await fetch('/api/calc/config');
      const data = await res.json();
      cfg = data.config; brands = data.brands; years = data.years; exchangeRate = data.exchangeRate; whatsapp = data.whatsapp || whatsapp; configVersion = data.version;
      readShareParams();
      if (!year && yearList.length) year = String(yearList[1] || yearList[0]);
    } catch {
      configError = 'No pudimos cargar la calculadora. Recargá la página o escribinos por WhatsApp.';
    }
  });
</script>

<svelte:head>
  <title>RapiMax | Calculadora de cuotas</title>
</svelte:head>

<SiteLayout page="calculator" footerSpacing="compact">
  <section class="calc-page">
    <div class="calc-shell">

      <div class="calc-progress" aria-hidden="true">
        <span class="calc-progress__label">{step === 1 ? '01 · Simulá tu cuota' : step === 2 ? '02 · Solicitá tu preaprobación' : 'Solicitud enviada'}</span>
        <span class="calc-progress__step">{step < 3 ? `Paso ${step} de 2` : ''}</span>
        <div class="calc-progress__bar"><i style={`width:${step === 1 ? 50 : 100}%`}></i></div>
      </div>

      <div class="calc-card">
        {#if configError}
          <div class="calc-empty"><p>{configError}</p><a class="btn primary" href={`https://wa.me/${whatsapp}`} target="_blank" rel="noreferrer">Escribir por WhatsApp</a></div>
        {:else if !cfg}
          <div class="calc-empty"><p>Cargando la calculadora…</p></div>

        <!-- ================= STEP 1 ================= -->
        {:else if step === 1}
          <header class="calc-hero">
            <span class="calc-hero__brand">RapiMax</span>
            <h1>Tu próximo carro empieza aquí.</h1>
            <p>Descubrí cuánto podrías pagar al mes.</p>
          </header>

          {#if features.calcReverse}
            <div class="calc-mode" role="tablist" aria-label="Modo de simulación">
              <button type="button" role="tab" aria-selected={!reverseMode} class:active={!reverseMode} on:click={() => (reverseMode = false)}>Conozco el precio</button>
              <button type="button" role="tab" aria-selected={reverseMode} class:active={reverseMode} on:click={() => (reverseMode = true)}>Conozco mi cuota</button>
            </div>
          {/if}

          <div class="calc-grid">
            {#if features.calcMotorcycles && cfg.productLines.motocicleta}
              <label class="field">
                <span>Tipo de vehículo</span>
                <select bind:value={productLine}>
                  {#each Object.entries(cfg.productLines) as [key, line]}<option value={key}>{line.label}</option>{/each}
                </select>
              </label>
            {/if}
            <label class="field">
              <span>Marca del vehículo</span>
              <select bind:value={brand}>
                <option value="" disabled>Elegí la marca</option>
                {#each brands.filter((b) => !b.blocked) as b}<option value={b.name}>{b.name}</option>{/each}
                <optgroup label="Cotización personalizada">
                  {#each brands.filter((b) => b.blocked) as b}<option value={b.name}>{b.name}</option>{/each}
                  <option value="__otra__">Otra marca</option>
                </optgroup>
              </select>
            </label>
            <label class="field">
              <span>Año</span>
              <select bind:value={year}>
                {#each yearList as y}<option value={String(y)}>{y}</option>{/each}
                <option value="__otro__">Otro año</option>
              </select>
            </label>
            <label class="field">
              <span>Uso del vehículo</span>
              <select bind:value={use}><option value="personal">Personal</option><option value="comercial">Comercial</option></select>
            </label>
            <label class="field">
              <span>Tipo de cliente</span>
              <select bind:value={clientType}><option value="fisica">Persona física</option><option value="juridica">Persona jurídica</option></select>
            </label>
            <label class="field">
              <span>Combustible</span>
              <select bind:value={fuelType}>{#each cfg.fuelTypes as f}<option value={f.value}>{f.label}</option>{/each}</select>
            </label>
            <label class="field">
              <span>Moneda</span>
              <select bind:value={currency}><option value="USD">Dólares (USD)</option><option value="CRC">Colones (CRC)</option></select>
            </label>
            <label class="field field--wide">
              <span>Modelo <em>(opcional)</em></span>
              <input type="text" maxlength="60" placeholder="Ej. Corolla, Tucson, Hilux" bind:value={model} />
            </label>
          </div>

          {#if blocked}
            <div class="calc-block" role="status">
              <p>{blocked.message}</p>
              <a class="btn primary" href={`https://wa.me/${whatsapp}?text=${whatsappText}`} target="_blank" rel="noreferrer">Hablar con un asesor</a>
            </div>
          {:else if year === '__otro__'}
            <div class="calc-block" role="status">
              <p>{cfg.texts.yearBlocked}</p>
              <a class="btn primary" href={`https://wa.me/${whatsapp}?text=${whatsappText}`} target="_blank" rel="noreferrer">Hablar con un asesor</a>
            </div>
          {:else}
            {#if reverseMode && features.calcReverse}
              <div class="field field--amount">
                <div class="field__row"><span>Cuota mensual que querés pagar</span><strong>{targetText ? money(num(targetText)) : ''}</strong></div>
                <div class="amount"><i>{symbol}</i><input type="text" inputmode="decimal" placeholder={isCRC ? '250000' : '450'} bind:value={targetText} /></div>
                {#if reversePrice}
                  <p class="hint hint--result">Con prima del {pct(effectivePct ?? primaMin ?? 0)} y {effectiveTerm} meses, podés buscar un vehículo de hasta <strong>{money(reversePrice)}</strong>.
                    <button type="button" class="link" on:click={() => { priceText = String(reversePrice); reverseMode = false; }}>Usar este precio</button></p>
                {:else if num(targetText) > 0 && isCRC && !exchangeRate}
                  <p class="hint">Necesitamos el tipo de cambio para este cálculo en colones. Probá en dólares.</p>
                {/if}
              </div>
            {:else}
              <div class="field field--amount">
                <div class="field__row"><span>Precio del vehículo</span><strong>{price > 0 ? money(price) : ''}</strong></div>
                <div class="amount"><i>{symbol}</i><input type="text" inputmode="decimal" placeholder={isCRC ? '12000000' : '25000'} value={priceText} on:input={onPriceInput} on:blur={onPriceBlur} /></div>
              </div>
            {/if}

            <div class="field field--slider" class:disabled={!ready}>
              <div class="field__row"><span>Prima inicial</span><strong>{effectivePct != null ? pct(effectivePct) : '–'}</strong></div>
              <input type="range" min={primaMin ?? 0} max={cfg.maxDownPaymentPct || 90} step="1" value={effectivePct ?? 0} disabled={!ready} on:input={(e) => (downPct = Number(e.target.value))} aria-label="Prima inicial en porcentaje" />
              <div class="field__scale"><span>Mínimo {primaMin != null ? pct(primaMin) : ''}{brandInfo && cfg.brandClasses[brandInfo.classKey]?.adjustPct ? ' para esta marca' : brandInfo?.classKey === 'china' ? ' para esta marca' : ''}</span><span>{ready ? money(price * effectivePct / 100) : ''}</span></div>
            </div>

            <div class="field field--slider" class:disabled={!ready}>
              <div class="field__row"><span>Plazo del financiamiento</span><strong>{effectiveTerm} meses</strong></div>
              <input type="range" min={termMin} max={termMax} step={cfg.termStepMonths || 1} value={effectiveTerm} disabled={!ready} on:input={(e) => (termMonths = Number(e.target.value))} aria-label="Plazo en meses" />
              <div class="field__scale"><span>Desde {termMin} meses</span><span>Máximo {termMax} meses</span></div>
            </div>

            <!-- Result -->
            <div class="calc-result" class:calc-result--empty={!q} aria-live="polite">
              {#if q && q.ok}
                <p class="calc-result__label">Tu cuota mensual estimada · meses 1 a {q.result.n1}</p>
                <strong class="calc-result__amount">{money(q.result.totalMensualFijo)}</strong>
                <p class="calc-result__sub">{q.exchangePending ? 'Seguros y GPS pendientes del tipo de cambio' : '✓ Incluye seguros y GPS'}</p>
                {#if q.result.totalMensualVariable != null}
                  <div class="calc-result__var">
                    <span>Cuota estimada desde el mes {q.result.variableFromMonth}*</span>
                    <strong>{money(q.result.totalMensualVariable)}</strong>
                  </div>
                {/if}
                {#if isCRC && q.exchangeRate}
                  <p class="calc-result__fx">Tipo de cambio BCCR: ₡{q.exchangeRate.rate} (actualizado el {fmtDate(q.exchangeRate.date)})</p>
                {/if}
              {:else if q && !q.ok}
                <p class="calc-result__label">Revisá estos datos</p>
                {#each q.validations as v}<p class="calc-result__sub">{v.message}</p>{/each}
              {:else}
                <p class="calc-result__label">Elegí marca, año y precio</p>
                <strong class="calc-result__amount calc-result__amount--ghost">{symbol} —</strong>
                <p class="calc-result__sub">La cuota aparece al instante, sin registrarte.</p>
              {/if}
            </div>

            {#if q && q.ok}
              <div class="calc-tools">
                <button type="button" class="calc-toggle" aria-expanded={showBreakdown} on:click={() => (showBreakdown = !showBreakdown)}>
                  {showBreakdown ? 'Ocultar desglose' : 'Ver desglose de mi cuota'} <span class="chev" class:open={showBreakdown}>⌄</span>
                </button>
                {#if features.calcCompare}
                  <button type="button" class="calc-toggle" aria-expanded={showCompare} on:click={() => (showCompare = !showCompare)}>Comparar plazos <span class="chev" class:open={showCompare}>⌄</span></button>
                {/if}
                {#if features.calcShare}
                  <button type="button" class="calc-toggle" on:click={copyShare}>{copied ? 'Enlace copiado' : 'Compartir simulación'}</button>
                {/if}
              </div>

              {#if showBreakdown}
                <div class="breakdown">
                  <h3>Detalle del financiamiento</h3>
                  <dl>
                    <div><dt>Precio del vehículo</dt><dd>{money(price)}</dd></div>
                    <div><dt>Prima inicial</dt><dd>-{money(q.inputs.downPayment)}</dd></div>
                    <div><dt>Monto solicitado</dt><dd>{money(q.result.baseAFinanciar)}</dd></div>
                    <div><dt>Comisión financiada ({q.result.comisionPct}%)</dt><dd>{money(q.result.montoComision)}</dd></div>
                    {#if q.result.legalFees}<div><dt>Gastos legales</dt><dd>{money(q.result.legalFees)}</dd></div>{/if}
                    <div class="total"><dt>Total financiado</dt><dd>{money(q.result.financiado)}</dd></div>
                  </dl>
                  <h3>Composición de la cuota inicial</h3>
                  <dl>
                    <div><dt>Financiamiento</dt><dd>{money(q.result.cuotaFija)}</dd></div>
                    <div><dt>Seguro del vehículo</dt><dd>{q.result.insurance ? money(q.result.insurance.seguroActivo) : cfg.texts.exchangePending}</dd></div>
                    {#if clientType === 'fisica'}
                      <div><dt>Seguro saldo deudor</dt><dd>{q.result.insurance ? money(q.result.insurance.seguroSaldo) : cfg.texts.exchangePending}</dd></div>
                      <div><dt>Seguro desempleo</dt><dd>{q.result.insurance ? money(q.result.insurance.seguroDesempleo) : cfg.texts.exchangePending}</dd></div>
                    {/if}
                    <div><dt>GPS</dt><dd>{q.result.insurance ? money(q.result.insurance.gps) : cfg.texts.exchangePending}</dd></div>
                    <div class="total"><dt>Total mensual estimado</dt><dd>{money(q.result.totalMensualFijo)}</dd></div>
                  </dl>
                  {#if q.result.totalMensualVariable != null}
                    <p class="breakdown__note">Los primeros {q.result.n1} meses tienen tasa fija. Desde el mes {q.result.variableFromMonth} aplica la tasa variable y la cuota estimada pasa a {money(q.result.totalMensualVariable)}.</p>
                  {/if}
                </div>
              {/if}

              {#if showCompare && features.calcCompare}
                <div class="compare">
                  <table>
                    <thead><tr><th>Plazo</th><th>Cuota inicial</th><th>Desde el mes 25</th><th></th></tr></thead>
                    <tbody>
                      {#each compareRows as c}
                        <tr class:current={c.t === effectiveTerm}>
                          <td>{c.t} meses</td>
                          <td>{money(c.r.totalMensualFijo)}</td>
                          <td>{c.r.totalMensualVariable != null ? money(c.r.totalMensualVariable) : '—'}</td>
                          <td>{#if c.t !== effectiveTerm}<button type="button" class="link" on:click={() => (termMonths = c.t)}>Elegir</button>{:else}Actual{/if}</td>
                        </tr>
                      {/each}
                    </tbody>
                  </table>
                </div>
              {/if}

              <button type="button" class="calc-cta" on:click={goStep2}>Solicitar mi preaprobación →</button>
              {#if features.calcLeadWhatsapp}
                <a class="calc-alt" href={`https://wa.me/${whatsapp}?text=${whatsappText}`} target="_blank" rel="noreferrer">Prefiero seguir por WhatsApp</a>
              {/if}
            {/if}
          {/if}

          <footer class="calc-legal">
            <p>{cfg.texts.disclaimer}</p>
            <p>{cfg.texts.disclaimerPublic}{#if q && q.result?.totalMensualVariable != null} *{cfg.texts.variableNote}{/if}</p>
          </footer>

        <!-- ================= STEP 2 ================= -->
        {:else if step === 2}
          <button type="button" class="calc-back" on:click={goStep1}>← Volver a mi simulación</button>
          <header class="calc-hero">
            <span class="calc-hero__brand">RapiMax</span>
            <h1>¡Estás a un paso de tu próximo carro!</h1>
            <p>Completá tus datos para continuar con tu solicitud de preaprobación.</p>
          </header>

          <div class="summary">
            <h3>Tu simulación</h3>
            <dl>
              <div><dt>Vehículo</dt><dd>{brand} {year}{model ? ` · ${model}` : ''}</dd></div>
              <div><dt>Precio</dt><dd>{money(price)}</dd></div>
              <div><dt>Prima</dt><dd>{money(q.inputs.downPayment)} ({pct(effectivePct)})</dd></div>
              <div><dt>Plazo</dt><dd>{effectiveTerm} meses</dd></div>
              <div><dt>Cuota mensual estimada</dt><dd>{money(q.result.totalMensualFijo)}</dd></div>
            </dl>
          </div>

          <form class="lead" on:submit|preventDefault={submitLead} novalidate>
            <label class="field" class:invalid={leadErrors.fullName}>
              <span>Nombre completo *</span>
              <input type="text" autocomplete="name" placeholder="Nombre y apellidos" bind:value={fullName} required />
              {#if leadErrors.fullName}<em>{leadErrors.fullName}</em>{/if}
            </label>
            <label class="field" class:invalid={leadErrors.idNumber}>
              <span>{clientType === 'juridica' ? 'Cédula jurídica *' : 'Número de cédula *'}</span>
              <input type="text" inputmode="numeric" placeholder={clientType === 'juridica' ? '3-101-123456' : '1-2345-6789'} bind:value={idNumber} required />
              {#if leadErrors.idNumber}<em>{leadErrors.idNumber}</em>{/if}
            </label>
            <label class="field" class:invalid={leadErrors.phone}>
              <span>Celular *</span>
              <input type="tel" inputmode="tel" autocomplete="tel" placeholder="Ej. 8888-8888" bind:value={phone} required />
              {#if leadErrors.phone}<em>{leadErrors.phone}</em>{/if}
            </label>
            <label class="field" class:invalid={leadErrors.email}>
              <span>Correo electrónico *</span>
              <input type="email" autocomplete="email" placeholder="nombre@correo.com" bind:value={email} required />
              {#if leadErrors.email}<em>{leadErrors.email}</em>{/if}
            </label>
            <input class="hp" type="text" name="website" tabindex="-1" autocomplete="off" bind:value={website} aria-hidden="true" />
            <label class="consent" class:invalid={leadErrors.consent}>
              <input type="checkbox" bind:checked={consent} />
              <span>{cfg.texts.consent} *</span>
            </label>
            {#if leadErrors.consent}<em class="err">{leadErrors.consent}</em>{/if}
            {#if leadErrors.quote}<em class="err">{leadErrors.quote}</em>{/if}
            <button type="submit" class="calc-cta" disabled={sending}>{sending ? 'Enviando…' : 'Enviar solicitud →'}</button>
            <p class="lead__note">El envío de este formulario no significa que el crédito haya sido aprobado.</p>
          </form>

        <!-- ================= STEP 3 ================= -->
        {:else}
          <header class="calc-hero calc-hero--done">
            <span class="calc-hero__brand">RapiMax</span>
            <h1>Recibimos tu solicitud.</h1>
            <p>{sent}</p>
          </header>
          <div class="summary">
            <h3>Resumen</h3>
            <dl>
              <div><dt>Vehículo</dt><dd>{brand} {year}</dd></div>
              <div><dt>Cuota mensual estimada</dt><dd>{money(q.result.totalMensualFijo)}</dd></div>
              {#if refCode}<div><dt>Referencia</dt><dd>{refCode}</dd></div>{/if}
            </dl>
          </div>
          <a class="calc-cta" href={`https://wa.me/${whatsapp}?text=${whatsappText}`} target="_blank" rel="noreferrer">Adelantar por WhatsApp →</a>
          <a class="calc-alt" href="/">Volver al inicio</a>
        {/if}
      </div>
    </div>
  </section>
</SiteLayout>

<style>
  .calc-page { padding: calc(var(--hero-safe-top, 88px) + clamp(28px, 5vw, 56px)) 16px clamp(56px, 8vw, 88px); background: var(--c-warm-gray); min-height: 70vh; }
  .calc-shell { width: min(560px, 100%); margin: 0 auto; }
  .calc-progress { display: grid; grid-template-columns: 1fr auto; gap: 6px 12px; font-size: 12px; color: var(--c-ink-muted); margin-bottom: 14px; }
  .calc-progress__bar { grid-column: 1 / -1; height: 3px; background: rgba(18, 41, 65, .12); border-radius: 3px; overflow: hidden; }
  .calc-progress__bar i { display: block; height: 100%; background: var(--c-sand); transition: width .4s ease; }

  .calc-card { background: #fff; border-radius: 18px; padding: clamp(16px, 3vw, 24px); box-shadow: 0 18px 50px rgba(1, 13, 40, .10); display: grid; gap: 18px; }
  .calc-empty { text-align: center; padding: 48px 12px; display: grid; gap: 16px; justify-items: center; color: var(--c-ink-soft); }

  .calc-hero { background: var(--c-navy); color: #fff; border-radius: 14px; padding: 22px 22px 20px; }
  .calc-hero__brand { display: block; color: var(--c-sand); font-weight: 700; font-size: 15px; margin-bottom: 10px; }
  .calc-hero h1 { margin: 0 0 6px; font-family: 'Nordique Pro', 'Montserrat', sans-serif; font-size: clamp(1.55rem, 4vw, 1.9rem); line-height: 1.1; letter-spacing: -0.01em; color: #fff; }
  .calc-hero p { margin: 0; color: rgba(255, 255, 255, .78); font-size: 14px; }
  .calc-hero--done { background: var(--c-navy-deep); }

  .calc-mode { display: grid; grid-template-columns: 1fr 1fr; background: var(--c-warm-gray); border-radius: 10px; padding: 4px; gap: 4px; }
  .calc-mode button { border: 0; background: transparent; padding: 9px; border-radius: 8px; font: inherit; font-size: 13px; font-weight: 600; color: var(--c-ink-muted); cursor: pointer; }
  .calc-mode button.active { background: #fff; color: var(--c-navy); box-shadow: 0 1px 3px rgba(1, 13, 40, .12); }

  .calc-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
  .field { display: grid; gap: 6px; font-size: 12.5px; font-weight: 700; color: var(--c-navy); }
  .field em { font-weight: 500; color: var(--c-ink-muted); font-style: normal; }
  .field--wide { grid-column: 1 / -1; }
  .field select, .field input[type="text"], .field input[type="tel"], .field input[type="email"] { width: 100%; font: inherit; font-size: 15px; font-weight: 500; color: var(--c-ink); border: 1px solid rgba(18, 41, 65, .22); border-radius: 9px; padding: 11px 12px; background: #fff; }
  .field select { appearance: none; background-image: linear-gradient(45deg, transparent 50%, var(--c-navy) 50%), linear-gradient(135deg, var(--c-navy) 50%, transparent 50%); background-position: calc(100% - 18px) 55%, calc(100% - 13px) 55%; background-size: 5px 5px; background-repeat: no-repeat; padding-right: 32px; }
  .field select:focus, .field input:focus { outline: 2px solid var(--c-sand); outline-offset: 1px; border-color: var(--c-sand); }
  .field.invalid input { border-color: #c0392b; }
  .field.invalid em, .err { color: #c0392b; font-weight: 600; font-size: 12px; font-style: normal; }
  .field__row { display: flex; justify-content: space-between; align-items: baseline; }
  .field__row strong { font-size: 17px; color: var(--c-navy); }
  .field--amount .amount { position: relative; }
  .field--amount .amount i { position: absolute; left: 12px; top: 50%; transform: translateY(-50%); font-style: normal; color: var(--c-ink-muted); font-weight: 600; }
  .field--amount .amount input { padding-left: 28px; font-size: 17px; }
  .field--slider.disabled { opacity: .45; }
  .field--slider input[type="range"] { width: 100%; accent-color: var(--c-navy); margin: 4px 0; }
  .field__scale { display: flex; justify-content: space-between; font-size: 11px; color: var(--c-ink-muted); font-weight: 500; }
  .hint { font-weight: 500; color: var(--c-ink-soft); font-size: 13px; margin: 2px 0 0; line-height: 1.5; }
  .hint--result strong { color: var(--c-navy); }
  .link { background: none; border: 0; padding: 0; font: inherit; font-size: 13px; font-weight: 700; color: var(--c-navy); text-decoration: underline; cursor: pointer; }

  .calc-block { background: #fff6e2; border: 1px solid rgba(213, 181, 132, .6); border-radius: 12px; padding: 16px; display: grid; gap: 12px; justify-items: start; }
  .calc-block p { margin: 0; color: var(--c-ink); font-size: 14px; line-height: 1.5; }

  .calc-result { background: var(--c-navy); color: #fff; border-radius: 14px; padding: 22px 20px; text-align: center; display: grid; gap: 4px; }
  .calc-result--empty { background: var(--c-navy-deep); }
  .calc-result__label { margin: 0; font-size: 12.5px; color: rgba(255, 255, 255, .72); }
  .calc-result__amount { font-family: 'Nordique Pro', 'Montserrat', sans-serif; font-size: clamp(2.2rem, 7vw, 2.8rem); line-height: 1.05; letter-spacing: -0.02em; color: #fff; }
  .calc-result__amount--ghost { color: rgba(255, 255, 255, .35); }
  .calc-result__sub { margin: 0; font-size: 12.5px; color: var(--c-sand); font-weight: 600; }
  .calc-result__var { margin-top: 12px; padding-top: 12px; border-top: 1px solid rgba(255, 255, 255, .14); display: grid; gap: 2px; }
  .calc-result__var span { font-size: 12.5px; color: rgba(255, 255, 255, .72); }
  .calc-result__var strong { font-size: 1.35rem; }
  .calc-result__fx { margin: 8px 0 0; font-size: 11.5px; color: rgba(255, 255, 255, .6); }

  .calc-tools { display: flex; flex-wrap: wrap; gap: 8px 16px; justify-content: center; }
  .calc-toggle { background: none; border: 0; font: inherit; font-size: 13px; font-weight: 700; color: var(--c-navy); cursor: pointer; padding: 4px 2px; }
  .chev { display: inline-block; transition: transform .2s; } .chev.open { transform: rotate(180deg); }

  .breakdown, .summary { background: var(--c-warm-gray); border-radius: 12px; padding: 16px; }
  .breakdown h3, .summary h3 { margin: 0 0 8px; font-size: 13px; color: var(--c-navy); }
  .breakdown h3 + dl + h3 { margin-top: 14px; }
  .breakdown dl, .summary dl { margin: 0; display: grid; gap: 6px; }
  .breakdown dl div, .summary dl div { display: flex; justify-content: space-between; gap: 12px; font-size: 13px; }
  .breakdown dt, .summary dt { color: var(--c-ink-soft); }
  .breakdown dd, .summary dd { margin: 0; font-weight: 700; color: var(--c-navy); text-align: right; }
  .breakdown dl .total { border-top: 1px solid rgba(18, 41, 65, .15); padding-top: 6px; margin-top: 2px; }
  .breakdown__note { margin: 12px 0 0; font-size: 12.5px; color: var(--c-ink-soft); line-height: 1.5; }

  .compare table { width: 100%; border-collapse: collapse; font-size: 13px; }
  .compare th { text-align: left; font-size: 11.5px; color: var(--c-ink-muted); font-weight: 600; padding: 4px 6px; }
  .compare td { padding: 8px 6px; border-top: 1px solid rgba(18, 41, 65, .1); color: var(--c-ink); }
  .compare tr.current td { font-weight: 700; color: var(--c-navy); }

  .calc-cta { display: block; width: 100%; text-align: center; border: 0; border-radius: 10px; padding: 15px 18px; background: var(--c-sand); color: var(--c-navy-deep); font: inherit; font-size: 15px; font-weight: 800; cursor: pointer; text-decoration: none; transition: filter .15s; }
  .calc-cta:hover { filter: brightness(1.05); } .calc-cta:disabled { opacity: .6; cursor: wait; }
  .calc-cta:focus-visible { outline: 3px solid var(--c-navy); outline-offset: 2px; }
  .calc-alt { display: block; text-align: center; font-size: 13px; font-weight: 600; color: var(--c-navy); margin-top: -8px; }
  .calc-back { justify-self: start; background: none; border: 0; padding: 0; font: inherit; font-size: 13px; font-weight: 700; color: var(--c-navy); cursor: pointer; }

  .calc-legal { font-size: 11.5px; color: var(--c-ink-muted); line-height: 1.5; }
  .calc-legal p { margin: 0 0 6px; }

  .lead { display: grid; gap: 14px; }
  .lead .hp { position: absolute; left: -9999px; }
  .consent { display: flex; gap: 10px; align-items: flex-start; font-size: 12.5px; color: var(--c-ink-soft); line-height: 1.5; cursor: pointer; }
  .consent input { margin-top: 3px; accent-color: var(--c-navy); width: 16px; height: 16px; flex: none; }
  .consent.invalid span { color: #c0392b; }
  .lead__note { margin: 0; text-align: center; font-size: 11.5px; color: var(--c-ink-muted); }

  @media (max-width: 520px) { .calc-grid { grid-template-columns: 1fr; } .field--wide { grid-column: auto; } }
  @media (prefers-reduced-motion: reduce) { .calc-progress__bar i, .chev, .calc-cta { transition: none; } }
</style>
