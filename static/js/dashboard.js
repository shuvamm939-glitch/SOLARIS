(() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

  const clock = $('#utc-clock');
  let latestData = null;
  const charts = new Map();
  const chartZoomState = new Map();
  let eventFilter = 'all';
  let eventSearchQuery = '';
  let inFlight = false;
  let refreshTimer = null;

  // ---------- User Preferences (persisted in localStorage) ----------
  const DEFAULT_PREFS = {
    refreshInterval: 75000,
    timeFormat: 'full',
    crosshair: true,
    reduceMotion: false,
  };

  function loadPrefs() {
    try {
      const raw = window.localStorage.getItem('solaris.prefs');
      return raw ? { ...DEFAULT_PREFS, ...JSON.parse(raw) } : { ...DEFAULT_PREFS };
    } catch {
      return { ...DEFAULT_PREFS };
    }
  }

  let prefs = loadPrefs();

  function savePrefs(next) {
    prefs = { ...DEFAULT_PREFS, ...next };
    try { window.localStorage.setItem('solaris.prefs', JSON.stringify(prefs)); } catch { /* ignore */ }
  }

  // ---------- Sidebar & Mobile Drawer ----------
  const layout = $('#app-layout');
  const sidebarToggle = $('#sidebar-toggle');
  const mobileMenuBtn = $('#mobile-menu-btn');
  const sidebarBackdrop = $('#sidebar-backdrop');

  try {
    if (layout && window.localStorage.getItem('solaris.sidebarCollapsed') === '1') {
      layout.classList.add('sidebar-collapsed');
      sidebarToggle?.setAttribute('aria-expanded', 'false');
    }
  } catch { /* ignore storage errors */ }

  sidebarToggle?.addEventListener('click', () => {
    if (!layout) return;
    const collapsed = layout.classList.toggle('sidebar-collapsed');
    sidebarToggle.setAttribute('aria-expanded', String(!collapsed));
    sidebarToggle.title = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
    try { window.localStorage.setItem('solaris.sidebarCollapsed', collapsed ? '1' : '0'); } catch { /* ignore */ }
    window.setTimeout(() => {
      charts.forEach((c) => c.resize());
      window.dispatchEvent(new Event('resize'));
    }, 220);
  });

  function setMobileNav(open) {
    if (!layout) return;
    layout.classList.toggle('mobile-nav-open', open);
    if (sidebarBackdrop) sidebarBackdrop.hidden = !open;
    mobileMenuBtn?.setAttribute('aria-expanded', String(open));
  }

  mobileMenuBtn?.addEventListener('click', () => setMobileNav(!layout?.classList.contains('mobile-nav-open')));
  sidebarBackdrop?.addEventListener('click', () => setMobileNav(false));
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') setMobileNav(false); });

  // ---------- Subtle Cursor-Tracking Surface Sheen ----------
  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  if (!reducedMotionQuery.matches) {
    let sheenRaf = 0;
    let lastEvent = null;
    document.addEventListener('pointermove', (event) => {
      if (event.pointerType && event.pointerType !== 'mouse') return;
      lastEvent = event;
      if (sheenRaf) return;
      sheenRaf = window.requestAnimationFrame(() => {
        sheenRaf = 0;
        const target = lastEvent?.target?.closest?.('.kpi-card, .panel, .stage-panel');
        if (!target) return;
        const rect = target.getBoundingClientRect();
        target.style.setProperty('--mx', `${(lastEvent.clientX - rect.left).toFixed(1)}px`);
        target.style.setProperty('--my', `${(lastEvent.clientY - rect.top).toFixed(1)}px`);
      });
    }, { passive: true });
  }

  // ---------- Live UTC Clock ----------
  function updateClock() {
    if (!clock) return;
    const now = new Date();
    clock.dateTime = now.toISOString();
    clock.textContent = now.toISOString().slice(11, 19);
  }
  updateClock();
  window.setInterval(updateClock, 1000);

  // ---------- Formatting Helpers ----------
  function pathValue(object, path) {
    return path.split('.').reduce((value, key) => (value == null ? undefined : value[key]), object);
  }

  function formatValue(value) {
    if (value === null || value === undefined || value === '' || !Number.isFinite(Number(value))) return '—';
    const numeric = Number(value);
    if (numeric !== 0 && Math.abs(numeric) < 0.0001) return numeric.toExponential(2);
    if (Math.abs(numeric) >= 10000) return numeric.toLocaleString('en-US', { maximumFractionDigits: 0 });
    if (!Number.isInteger(numeric)) return numeric.toLocaleString('en-US', { maximumFractionDigits: 2 });
    return numeric.toLocaleString('en-US');
  }

  function formatTime(value, includeDate = false) {
    if (!value) return 'UNAVAILABLE';
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return String(value);
    const time = date.toISOString().slice(11, 19);
    const showDate = includeDate && prefs.timeFormat !== 'compact';
    return showDate ? `${date.toISOString().slice(0, 10)} ${time} UTC` : `${time} UTC`;
  }

  function updateStatus(node, status) {
    if (!node) return;
    const normalized = String(status || 'UNAVAILABLE').toUpperCase();
    node.textContent = normalized;
    node.classList.remove('state-connected', 'state-cached', 'state-delayed', 'state-error', 'state-unavailable');
    if (node.classList.contains('status-tag')) {
      node.dataset.status = normalized;
    } else {
      node.classList.add(`state-${normalized.toLowerCase()}`);
    }
  }

  function detectWebGLStatus() {
    if (window.solarisRendererStatus) return window.solarisRendererStatus;
    try {
      const testCanvas = document.createElement('canvas');
      const gl = testCanvas.getContext('webgl2') || testCanvas.getContext('webgl');
      return gl ? 'CONNECTED' : 'UNAVAILABLE';
    } catch {
      return 'UNAVAILABLE';
    }
  }

  function kpCategory(kp) {
    if (!Number.isFinite(kp)) return { scale: 'UNAVAILABLE', label: 'Kp data unavailable', status: 'UNAVAILABLE' };
    if (kp >= 9) return { scale: 'G5 Extreme', label: 'G5 Extreme Geomagnetic Storm', status: 'ERROR' };
    if (kp >= 8) return { scale: 'G4 Severe', label: 'G4 Severe Geomagnetic Storm', status: 'ERROR' };
    if (kp >= 7) return { scale: 'G3 Strong', label: 'G3 Strong Geomagnetic Storm', status: 'DELAYED' };
    if (kp >= 6) return { scale: 'G2 Moderate', label: 'G2 Moderate Geomagnetic Storm', status: 'DELAYED' };
    if (kp >= 5) return { scale: 'G1 Minor', label: 'G1 Minor Geomagnetic Storm', status: 'CACHED' };
    if (kp >= 4) return { scale: 'Active', label: 'Unsettled / Active (Kp 4)', status: 'CACHED' };
    return { scale: 'G0 Quiet', label: 'Quiet Geomagnetic Field', status: 'CONNECTED' };
  }

  function dstCategory(dst) {
    if (!Number.isFinite(dst)) return 'WDC Kyoto Dst';
    if (dst <= -200) return 'Severe ring current storm';
    if (dst <= -100) return 'Intense storm level';
    if (dst <= -50) return 'Moderate storm level';
    if (dst <= -30) return 'Minor disturbance';
    return 'Quiet ring current';
  }

  // ---------- Measurement & Connection Binding ----------
  function updateMeasurements(data) {
    $$('[data-value]').forEach((node) => {
      const value = pathValue(data, node.dataset.value);
      const target = $('.value-text', node) || node;
      const nextText = (typeof value === 'string' && value === 'UNAVAILABLE') ? 'UNAVAILABLE' : formatValue(value);
      if (target.textContent !== nextText && nextText !== '—') {
        target.textContent = nextText;
        target.classList.remove('is-updated');
        void target.offsetWidth;
        target.classList.add('is-updated');
      } else {
        target.textContent = nextText;
      }
    });
    $$('[data-unit]').forEach((node) => {
      const value = pathValue(data, node.dataset.unit);
      if (value) node.textContent = value;
    });
    $$('[data-source]').forEach((node) => {
      const value = pathValue(data, node.dataset.source);
      node.textContent = value || 'Source unavailable';
      node.title = value || '';
    });
    $$('[data-time]').forEach((node) => {
      const value = pathValue(data, node.dataset.time);
      node.textContent = formatTime(value, node.dataset.date === 'true');
    });
    $$('[data-status-for]').forEach((node) => {
      const key = node.dataset.statusFor;
      const item = key === 'regions' ? data.regions : key === 'aurora' ? data.aurora : data.measurements?.[key];
      updateStatus(node, item?.status || 'UNAVAILABLE');
      if (item?.error) node.title = item.error;
    });

    const xrayClass = $('[data-value="measurements.xray_class"]');
    if (xrayClass) xrayClass.textContent = data.measurements?.xray_class || 'UNAVAILABLE';

    const bzRaw = data.measurements?.imf_bz?.value;
    const bz = bzRaw === null || bzRaw === undefined ? NaN : Number(bzRaw);
    const direction = $('#bz-direction');
    if (direction) {
      direction.textContent = Number.isFinite(bz)
        ? `GSM · ${bz < 0 ? 'SOUTHWARD' : bz > 0 ? 'NORTHWARD' : 'NEUTRAL'}`
        : 'GSM · UNAVAILABLE';
    }
    const bzIndicator = $('#bz-indicator');
    if (bzIndicator && Number.isFinite(bz)) {
      const pct = Math.max(4, Math.min(96, 50 + (bz / 20) * 50));
      bzIndicator.style.left = `${pct}%`;
    }

    const kpRaw = data.measurements?.kp?.value;
    const kp = kpRaw === null || kpRaw === undefined ? NaN : Number(kpRaw);
    const kpInfo = kpCategory(kp);
    const kpScaleEl = $('#kp-scale-label');
    if (kpScaleEl) kpScaleEl.textContent = kpInfo.scale;
    const kpStormEl = $('#kp-storm-level');
    if (kpStormEl) kpStormEl.textContent = kpInfo.label;

    const kpGauge = $('#kp-gauge');
    if (kpGauge) {
      const deg = Number.isFinite(kp) ? Math.max(0, Math.min(270, (kp / 9) * 270)) : 0;
      const color = kp >= 6 ? '#ff453a' : kp >= 5 ? '#ff9f0a' : kp >= 4 ? '#ffd60a' : '#0a84ff';
      kpGauge.style.background = `conic-gradient(from 225deg, ${color} 0deg ${deg}deg, #242426 ${deg}deg 270deg, transparent 270deg)`;
    }

    const dstRaw = data.measurements?.dst?.value;
    const dst = dstRaw === null || dstRaw === undefined ? NaN : Number(dstRaw);
    const geomagCond = $('#geomag-condition');
    if (geomagCond) geomagCond.textContent = dstCategory(dst);

    const overallTag = $('#overall-status-tag');
    const overallCond = $('#overall-condition');
    const overallScale = $('#overall-scale');
    const overallSources = $('#overall-sources');
    if (overallTag && !overallCond) {
      updateStatus(overallTag, kpInfo.status);
      overallTag.textContent = kpInfo.scale.toUpperCase();
    } else if (overallTag && overallCond) {
      const noaaState = data.sources?.noaa?.status || 'UNAVAILABLE';
      const nasaState = data.sources?.nasa?.status || 'UNAVAILABLE';
      if (noaaState === 'ERROR' && !Number.isFinite(kp)) {
        updateStatus(overallTag, 'ERROR');
        overallCond.textContent = 'External Telemetry Unavailable';
      } else {
        const xrayStr = data.measurements?.xray_class || '';
        const flareActive = xrayStr.startsWith('X') || xrayStr.startsWith('M');
        if (kp >= 5 || flareActive) {
          updateStatus(overallTag, kp >= 7 || xrayStr.startsWith('X') ? 'ERROR' : 'DELAYED');
          overallCond.textContent = kp >= 5 ? kpInfo.label : `Elevated Solar X-Ray (${xrayStr})`;
        } else if (Number.isFinite(kp)) {
          updateStatus(overallTag, noaaState === 'CACHED' ? 'CACHED' : 'CONNECTED');
          overallCond.textContent = kp >= 4 ? 'Active Solar-Terrestrial Coupling' : 'Nominal / Quiet Conditions';
        } else {
          updateStatus(overallTag, 'UNAVAILABLE');
          overallCond.textContent = 'Awaiting Observations';
        }
      }
      if (overallScale) overallScale.textContent = `Kp: ${kpInfo.scale} · X-Ray: ${data.measurements?.xray_class || '—'}`;
      if (overallSources) overallSources.textContent = `NOAA ${noaaState} · NASA ${nasaState}`;
    }
  }

  function updateConnectionStatus(data) {
    const sources = data.sources || {};
    const noaaStatus = sources.noaa?.status || 'UNAVAILABLE';
    const nasaStatus = sources.nasa?.status || 'UNAVAILABLE';
    const backendOk = sources.backend?.status === 'CONNECTED';

    const appStatus = $('#app-status');
    if (appStatus) {
      appStatus.classList.remove('state-online', 'state-cached', 'state-degraded', 'is-loading');
      if (!backendOk) {
        appStatus.querySelector('span').textContent = 'BACKEND ERROR';
        appStatus.classList.add('state-degraded');
      } else if (noaaStatus === 'ERROR' && nasaStatus === 'ERROR') {
        appStatus.querySelector('span').textContent = 'APIs UNAVAILABLE';
        appStatus.classList.add('state-degraded');
      } else if (noaaStatus === 'ERROR' || nasaStatus === 'ERROR' || noaaStatus === 'DELAYED' || nasaStatus === 'DELAYED') {
        appStatus.querySelector('span').textContent = 'PARTIAL / DEGRADED';
        appStatus.classList.add('state-cached');
      } else if (noaaStatus === 'CACHED' && nasaStatus === 'CACHED') {
        appStatus.querySelector('span').textContent = 'ONLINE · CACHED';
        appStatus.classList.add('state-cached');
      } else {
        appStatus.querySelector('span').textContent = 'ONLINE · LIVE';
        appStatus.classList.add('state-online');
      }
    }

    const rendererState = detectWebGLStatus();
    $$('[data-source-status]').forEach((node) => {
      const key = node.dataset.sourceStatus;
      const status = key === 'renderer' ? rendererState : (sources[key]?.status || 'UNAVAILABLE');
      if (node.classList.contains('status-tag')) {
        updateStatus(node, status);
      } else {
        node.textContent = status;
        node.classList.remove('status-connected', 'status-cached', 'status-delayed', 'status-error', 'status-unavailable');
        node.classList.add(`status-${status.toLowerCase()}`);
      }
      const err = sources[key]?.error || (Array.isArray(sources[key]?.errors) ? sources[key].errors[0] : '');
      if (err) node.title = err;
    });

    const summary = $('#source-summary');
    if (summary) {
      const fresh = ['noaa', 'nasa'].some((key) => sources[key]?.status === 'CONNECTED');
      const cached = ['noaa', 'nasa'].some((key) => sources[key]?.status === 'CACHED');
      updateStatus(summary, fresh ? 'CONNECTED' : cached ? 'CACHED' : 'ERROR');
      if (!fresh && !cached) summary.textContent = 'DATA DEGRADED';
    }

    const lastRefresh = $('#last-refresh');
    if (lastRefresh) lastRefresh.textContent = formatTime(data.updated_at, true);
    const headerUpdate = $('#last-update-header');
    if (headerUpdate) headerUpdate.textContent = formatTime(data.updated_at);
    const headingState = $('#refresh-state');
    if (headingState) headingState.textContent = `Last retrieved ${formatTime(data.updated_at, true)}`;
  }

  // ---------- Active Regions ----------
  function renderRegions(regions) {
    const countNode = $('#active-region-count');
    const items = regions?.items || [];
    if (countNode) countNode.textContent = regions?.status === 'ERROR' ? '—' : String(items.length);

    const target = $('#regions-list');
    if (!target) return;
    target.replaceChildren();
    if (!items.length) {
      const p = document.createElement('p');
      p.className = 'empty-copy';
      p.textContent = regions?.error
        ? `NOAA region feed unavailable: ${regions.error}`
        : 'No active solar regions reported in the latest NOAA product.';
      target.append(p);
      return;
    }
    for (const item of items.slice(0, 6)) {
      const row = document.createElement('div');
      row.className = 'region-row';
      const id = document.createElement('strong');
      id.textContent = item.region ? `AR ${item.region}` : 'Region —';
      const location = document.createElement('span');
      location.textContent = item.location || 'Position unavailable';
      const classification = document.createElement('small');
      classification.textContent = item.mag_class ? `MAG ${item.mag_class}` : 'MAG —';
      row.append(id, location, classification);
      target.append(row);
    }
  }

  // ---------- Chart.js Crosshair Plugin & Zoom/Pan Engine ----------
  const crosshairPlugin = {
    id: 'solarisCrosshair',
    afterDatasetsDraw(chart) {
      if (!prefs.crosshair || chart.options?.scales?.x?.display === false) return;
      const active = chart.tooltip?.getActiveElements?.() || [];
      if (!active.length) return;
      const x = active[0].element?.x;
      if (!Number.isFinite(x)) return;
      const { top, bottom } = chart.chartArea;
      const ctx = chart.ctx;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x, bottom);
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(245, 245, 247, 0.35)';
      ctx.stroke();
      ctx.restore();
    },
  };

  function buildChartOptions(options = {}) {
    const chartFont = { family: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Inter', sans-serif", size: 12 };
    return {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: prefs.reduceMotion ? 0 : 200 },
      interaction: { intersect: false, mode: 'index' },
      plugins: {
        legend: {
          display: Boolean(options.showLegend),
          position: 'top',
          align: 'end',
          labels: {
            color: '#a1a1a6',
            boxWidth: 12,
            usePointStyle: true,
            font: { ...chartFont, size: 12 },
          },
        },
        tooltip: {
          backgroundColor: '#242426',
          borderColor: '#424248',
          borderWidth: 1,
          titleColor: '#f5f5f7',
          bodyColor: '#a1a1a6',
          padding: 12,
          cornerRadius: 12,
          titleFont: { ...chartFont, weight: '600', size: 12.5 },
          bodyFont: { ...chartFont, size: 12 },
        },
      },
      scales: {
        x: {
          display: !options.spark,
          grid: { color: 'rgba(255, 255, 255, 0.055)' },
          ticks: { color: '#77777d', maxTicksLimit: options.spark ? 4 : 8, font: chartFont },
          border: { color: '#303034' },
        },
        y: {
          display: !options.spark,
          title: {
            display: Boolean(options.yTitle && !options.spark),
            text: options.yTitle || '',
            color: '#a1a1a6',
            font: { ...chartFont, weight: '500', size: 12.5 },
          },
          grid: { color: 'rgba(255, 255, 255, 0.065)' },
          ticks: {
            color: '#77777d',
            maxTicksLimit: 6,
            font: chartFont,
            callback: (val) => {
              const n = Number(val);
              if (options.y?.type === 'logarithmic' && Number.isFinite(n) && n > 0 && n < 0.01) {
                return n.toExponential(1);
              }
              return val;
            },
          },
          border: { color: '#303034' },
          ...(options.y || {}),
        },
        ...(options.y1 ? { y1: options.y1 } : {}),
      },
    };
  }

  function destroyChart(canvasId) {
    if (charts.has(canvasId)) {
      charts.get(canvasId).destroy();
      charts.delete(canvasId);
    }
    chartZoomState.delete(canvasId);
  }

  function applyZoomWindow(canvasId) {
    const state = chartZoomState.get(canvasId);
    const chart = charts.get(canvasId);
    if (!state || !chart) return;
    const { fullLabels, fullDatasets, minIdx, maxIdx } = state;
    chart.data.labels = fullLabels.slice(minIdx, maxIdx + 1);
    chart.data.datasets.forEach((ds, idx) => {
      ds.data = fullDatasets[idx].slice(minIdx, maxIdx + 1);
    });
    chart.update('none');
  }

  function renderMultiChart(canvasId, messageId, labels, datasets, options = {}) {
    const canvas = $(`#${canvasId}`);
    if (!canvas || !window.Chart) return;
    const message = messageId ? $(`#${messageId}`) : null;
    if (!labels.length || labels.length < 2) {
      if (message) {
        message.hidden = false;
        message.textContent = options.emptyMessage || 'INSUFFICIENT OBSERVATIONS FOR TIME SERIES';
      }
      destroyChart(canvasId);
      return;
    }
    if (message) message.hidden = true;

    const prevZoom = chartZoomState.get(canvasId);
    const maxIndex = labels.length - 1;
    let minIdx = 0;
    let maxIdx = maxIndex;
    if (prevZoom && prevZoom.fullLabels.length === labels.length) {
      minIdx = Math.max(0, Math.min(prevZoom.minIdx, maxIndex - 2));
      maxIdx = Math.max(minIdx + 2, Math.min(prevZoom.maxIdx, maxIndex));
    }
    chartZoomState.set(canvasId, {
      fullLabels: labels,
      fullDatasets: datasets.map((d) => d.data),
      minIdx,
      maxIdx,
    });

    const slicedDatasets = datasets.map((d) => ({ ...d, data: d.data.slice(minIdx, maxIdx + 1) }));
    const chartOptions = buildChartOptions(options);

    if (charts.has(canvasId)) {
      const chart = charts.get(canvasId);
      chart.config.type = options.type || 'line';
      chart.data.labels = labels.slice(minIdx, maxIdx + 1);
      chart.data.datasets = slicedDatasets;
      chart.options = chartOptions;
      chart.update('none');
    } else {
      charts.set(canvasId, new window.Chart(canvas, {
        type: options.type || 'line',
        data: { labels: labels.slice(minIdx, maxIdx + 1), datasets: slicedDatasets },
        options: chartOptions,
        plugins: [crosshairPlugin],
      }));
    }
  }

  function renderChart(canvasId, messageId, measurement, options = {}) {
    const points = measurement?.series || [];
    const labels = points.map((p) => formatTime(p.time, options.includeDate));
    const values = points.map((p) => p.value);
    const emptyMessage = measurement?.status === 'ERROR'
      ? 'SOURCE ERROR · NO OBSERVATIONS AVAILABLE'
      : 'INSUFFICIENT OBSERVATIONS FOR TIME SERIES';

    renderMultiChart(
      canvasId,
      messageId,
      labels,
      [{
        label: options.label || measurement?.unit || '',
        data: values,
        borderColor: options.color || '#0a84ff',
        backgroundColor: options.fill || 'rgba(10, 132, 255, 0.12)',
        fill: options.type === 'bar' ? true : (options.fill !== false),
        borderWidth: options.type === 'bar' ? 0 : 1.85,
        borderRadius: options.type === 'bar' ? 3 : 0,
        pointRadius: options.pointRadius ?? 0,
        pointHoverRadius: 4,
        tension: 0.18,
        spanGaps: true,
      }],
      { ...options, emptyMessage },
    );
  }

  // Bind Zoom / Pan / Reset buttons
  $$('[data-zoom-controls]').forEach((group) => {
    const canvasId = group.dataset.zoomControls;
    group.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-zoom-action]');
      if (!btn) return;
      const state = chartZoomState.get(canvasId);
      if (!state) return;
      const total = state.fullLabels.length;
      const span = state.maxIdx - state.minIdx;
      const action = btn.dataset.zoomAction;
      if (action === 'reset') {
        state.minIdx = 0;
        state.maxIdx = total - 1;
      } else if (action === 'in') {
        if (span <= 6) return;
        const delta = Math.max(2, Math.floor(span * 0.2));
        state.minIdx = Math.min(state.maxIdx - 4, state.minIdx + delta);
        state.maxIdx = Math.max(state.minIdx + 4, state.maxIdx - delta);
      } else if (action === 'out') {
        const delta = Math.max(2, Math.floor(span * 0.25));
        state.minIdx = Math.max(0, state.minIdx - delta);
        state.maxIdx = Math.min(total - 1, state.maxIdx + delta);
      } else if (action === 'left') {
        const shift = Math.max(1, Math.floor(span * 0.25));
        const actualShift = Math.min(shift, state.minIdx);
        state.minIdx -= actualShift;
        state.maxIdx -= actualShift;
      } else if (action === 'right') {
        const shift = Math.max(1, Math.floor(span * 0.25));
        const actualShift = Math.min(shift, total - 1 - state.maxIdx);
        state.minIdx += actualShift;
        state.maxIdx += actualShift;
      }
      applyZoomWindow(canvasId);
    });
  });

  function renderXrayChart(m) {
    const longPts = m.xray?.series || [];
    const shortPts = m.xray_short?.series || [];
    const isLarge = Boolean($('#section-content'));
    if (!isLarge || shortPts.length < 2) {
      renderChart('xray-chart', 'xray-chart-message', m.xray, {
        label: 'GOES 0.1–0.8 nm (W/m²)',
        yTitle: 'Flux (W/m²)',
        color: '#ff9f0a',
        fill: 'rgba(255, 159, 10, 0.12)',
        showLegend: isLarge,
        y: { type: 'logarithmic', min: 1e-9 },
      });
      return;
    }

    const shortMap = new Map(shortPts.map((p) => [p.time, p.value]));
    const labels = longPts.map((p) => formatTime(p.time, true));
    const longVals = longPts.map((p) => p.value);
    const shortVals = longPts.map((p) => shortMap.get(p.time) ?? null);

    renderMultiChart(
      'xray-chart',
      'xray-chart-message',
      labels,
      [
        {
          label: '0.1–0.8 nm (Long)',
          data: longVals,
          borderColor: '#ff9f0a',
          backgroundColor: 'rgba(255, 159, 10, 0.12)',
          fill: true,
          borderWidth: 2,
          pointRadius: 0,
          pointHoverRadius: 4,
          tension: 0.15,
          spanGaps: true,
        },
        {
          label: '0.05–0.4 nm (Short)',
          data: shortVals,
          borderColor: '#0a84ff',
          backgroundColor: 'rgba(10, 132, 255, 0.08)',
          fill: false,
          borderWidth: 1.75,
          pointRadius: 0,
          pointHoverRadius: 4,
          tension: 0.15,
          spanGaps: true,
        },
      ],
      {
        showLegend: true,
        yTitle: 'Flux (W/m²)',
        y: { type: 'logarithmic', min: 1e-9 },
      },
    );
  }

  function renderCharts(data) {
    const m = data.measurements || {};
    const isLarge = Boolean($('#section-content'));

    renderXrayChart(m);
    renderChart('kp-chart', 'kp-chart-message', m.kp, {
      type: 'bar',
      label: 'Planetary Kp',
      yTitle: isLarge ? 'Kp Index (0–9)' : '',
      color: '#0a84ff',
      fill: m.kp?.series?.map((p) => (p.value >= 5 ? 'rgba(255, 159, 10, 0.88)' : p.value >= 4 ? 'rgba(255, 214, 10, 0.8)' : 'rgba(10, 132, 255, 0.78)')) || 'rgba(10, 132, 255, 0.78)',
      y: { min: 0, max: 9 },
      includeDate: isLarge,
    });
    renderChart('dst-chart', 'dst-chart-message', m.dst, {
      label: 'Kyoto Dst (nT)',
      yTitle: isLarge ? 'Dst (nT)' : '',
      color: '#5ac8fa',
      fill: 'rgba(90, 200, 250, 0.11)',
      includeDate: isLarge,
    });
    renderChart('wind-chart', 'wind-chart-message', m.solar_wind_speed, {
      label: 'Solar Wind Speed (km/s)',
      yTitle: isLarge ? 'Speed (km/s)' : '',
      color: '#ff9f0a',
      fill: 'rgba(255, 159, 10, 0.10)',
      includeDate: isLarge,
    });
    renderChart('wind-density-chart', 'wind-density-chart-message', m.solar_wind_density, {
      label: 'Proton Density (cm⁻³)',
      yTitle: 'Density (cm⁻³)',
      color: '#5ac8fa',
      fill: 'rgba(90, 200, 250, 0.10)',
      includeDate: isLarge,
    });
    renderChart('wind-temp-chart', 'wind-temp-chart-message', m.solar_wind_temperature, {
      label: 'Proton Temperature (K)',
      yTitle: 'Temperature (K)',
      color: '#ffb340',
      fill: 'rgba(255, 179, 64, 0.08)',
      includeDate: isLarge,
    });
    renderChart('bz-chart', 'bz-chart-message', m.imf_bz, {
      label: 'IMF Bz GSM (nT)',
      yTitle: 'Bz (nT)',
      color: '#bf5af2',
      fill: 'rgba(191, 90, 242, 0.12)',
      includeDate: isLarge,
    });

    // Overview KPI sparklines
    renderChart('kp-spark-chart', null, m.kp, { spark: true, color: '#0a84ff', fill: 'rgba(10, 132, 255, 0.16)', y: { min: 0, max: 9 } });
    renderChart('xray-spark-chart', null, m.xray, { spark: true, color: '#ff9f0a', fill: 'rgba(255, 159, 10, 0.16)', y: { type: 'logarithmic', min: 1e-9 } });
    renderChart('wind-spark-chart', null, m.solar_wind_speed, { spark: true, color: '#ff9f0a', fill: 'rgba(255, 159, 10, 0.16)' });
    renderChart('density-spark-chart', null, m.solar_wind_density, { spark: true, color: '#5ac8fa', fill: 'rgba(90, 200, 250, 0.16)' });
    renderChart('bz-spark-chart', null, m.imf_bz, { spark: true, color: '#bf5af2', fill: 'rgba(191, 90, 242, 0.16)' });
    renderChart('dst-spark-chart', null, m.dst, { spark: true, color: '#5ac8fa', fill: 'rgba(90, 200, 250, 0.16)' });
  }

  // ---------- Events, Alerts, CMEs, Flares, GST ----------
  function severityBadgeClass(item) {
    const s = String(item.severity || '').toLowerCase();
    if (s.startsWith('x') || s.includes('warning')) return 'severity-x';
    if (s.startsWith('m') || s.includes('watch')) return 'severity-m';
    if (item.type === 'NOAA alert') return 'severity-noaa';
    return 'severity-reported';
  }

  function renderEvents(items, targetId = 'event-rows', countId = 'event-count') {
    const target = $(`#${targetId}`);
    if (!target) return;
    target.replaceChildren();
    const byType = eventFilter === 'all' ? items : items.filter((item) => item.type === eventFilter);
    const q = eventSearchQuery.trim().toLowerCase();
    const filtered = q
      ? byType.filter((item) => [item.id, item.type, item.title, item.severity, item.description, item.source]
        .some((field) => String(field || '').toLowerCase().includes(q)))
      : byType;

    const count = $(`#${countId}`);
    if (count) count.textContent = `${filtered.length} EVENTS`;

    if (!filtered.length) {
      const row = document.createElement('tr');
      const cell = document.createElement('td');
      cell.colSpan = 4;
      const empty = document.createElement('div');
      empty.className = 'table-empty';
      const title = document.createElement('strong');
      title.textContent = items.length ? 'No events match your filter or search' : 'No recent event records returned';
      const desc = document.createElement('small');
      desc.textContent = items.length
        ? 'Adjust the category filter or clear the search query.'
        : 'NASA DONKI or NOAA SWPC may have no recent records, or an upstream source is unavailable.';
      empty.append(title, desc);
      cell.append(empty);
      row.append(cell);
      target.append(row);
      return;
    }

    const limit = $('#section-content') ? 100 : 12;
    for (const item of filtered.slice(0, limit)) {
      const row = document.createElement('tr');
      const time = document.createElement('td');
      time.className = 'event-time';
      time.textContent = formatTime(item.time, true);

      const titleCell = document.createElement('td');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'event-details-button';
      button.textContent = item.title || item.type || 'Event';
      button.addEventListener('click', () => showEventDetails(item));
      titleCell.append(button);

      const severityCell = document.createElement('td');
      const severity = document.createElement('span');
      severity.className = `event-severity ${severityBadgeClass(item)}`;
      severity.textContent = item.severity || 'Reported';
      severityCell.append(severity);

      const source = document.createElement('td');
      source.className = 'event-time';
      source.textContent = item.source || 'Unknown source';

      row.append(time, titleCell, severityCell, source);
      target.append(row);
    }
  }

  function renderLatestCmeSummary(data) {
    const container = $('#latest-cme-summary');
    if (!container) return;
    container.replaceChildren();
    const cmes = data.cmes || [];
    if (!cmes.length) {
      const p = document.createElement('p');
      p.className = 'empty-copy';
      p.style.padding = '8px 0';
      p.textContent = data.sources?.nasa?.status === 'ERROR'
        ? `NASA DONKI unavailable: ${data.sources.nasa.error || 'request failed'}`
        : 'No CME records reported in the last 7 days.';
      container.append(p);
      return;
    }
    const latest = cmes[0];
    const d = latest.cme_details || {};
    const card = document.createElement('div');
    card.className = 'list-item';
    const main = document.createElement('div');
    main.className = 'list-item-main';
    const title = document.createElement('div');
    title.className = 'list-item-title';
    title.textContent = d.speed ? `Latest CME · ${Math.round(d.speed)} km/s` : 'Latest CME Recorded';
    const sub = document.createElement('div');
    sub.className = 'list-item-sub';
    sub.textContent = `${formatTime(latest.time, true)}${d.source_location ? ` · ${d.source_location}` : ''}`;
    main.append(title, sub);
    const badge = document.createElement('span');
    badge.className = 'status-tag';
    badge.textContent = d.earth_impacts?.length ? 'ENLIL DATA' : (d.cme_type || 'CME');
    card.append(main, badge);
    card.style.cursor = 'pointer';
    card.addEventListener('click', () => showEventDetails(latest));
    container.append(card);
  }

  function renderActiveAlerts(data) {
    const list = $('#active-alerts-list');
    const countTag = $('#active-alerts-count');
    const alerts = data.alerts || [];
    if (countTag) {
      updateStatus(countTag, alerts.length ? 'DELAYED' : (data.sources?.noaa?.status === 'ERROR' ? 'ERROR' : 'CONNECTED'));
      countTag.textContent = data.sources?.noaa?.status === 'ERROR' ? 'UNAVAILABLE' : `${alerts.length} ACTIVE`;
    }
    if (!list) return;
    list.replaceChildren();
    if (!alerts.length) {
      const p = document.createElement('p');
      p.className = 'empty-copy';
      p.textContent = data.sources?.noaa?.status === 'ERROR'
        ? 'NOAA SWPC alert feed unavailable.'
        : 'No unexpired NOAA space weather warnings, watches, or advisories.';
      list.append(p);
      return;
    }
    for (const item of alerts.slice(0, 5)) {
      const row = document.createElement('div');
      row.className = 'list-item';
      const main = document.createElement('div');
      main.className = 'list-item-main';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'event-details-button list-item-title';
      btn.textContent = item.title;
      btn.addEventListener('click', () => showEventDetails(item));
      const sub = document.createElement('div');
      sub.className = 'list-item-sub';
      sub.textContent = formatTime(item.time, true);
      main.append(btn, sub);
      const sev = document.createElement('span');
      sev.className = `event-severity ${severityBadgeClass(item)}`;
      sev.textContent = item.severity || 'Issued';
      row.append(main, sev);
      list.append(row);
    }
  }

  function renderFlares(data) {
    const tbody = $('#flare-rows');
    const count = $('#flare-count');
    if (!tbody) return;
    const flares = (data.events || []).filter((e) => e.type === 'FLR');
    if (count) count.textContent = `${flares.length} FLARES`;
    tbody.replaceChildren();
    if (!flares.length) {
      const row = document.createElement('tr');
      const cell = document.createElement('td');
      cell.colSpan = 4;
      cell.innerHTML = `<div class="table-empty"><strong>${data.sources?.nasa?.status === 'ERROR' ? 'NASA DONKI unavailable' : 'No solar flares reported in the last 7 days'}</strong></div>`;
      row.append(cell);
      tbody.append(row);
      return;
    }
    for (const item of flares.slice(0, 20)) {
      const d = item.flare_details || {};
      const row = document.createElement('tr');
      const time = document.createElement('td');
      time.className = 'event-time';
      time.textContent = formatTime(item.time, true);
      const cls = document.createElement('td');
      const badge = document.createElement('span');
      badge.className = `event-severity ${severityBadgeClass(item)}`;
      badge.textContent = d.class_type || item.severity || 'Flare';
      cls.append(badge);
      const loc = document.createElement('td');
      loc.className = 'event-time';
      loc.textContent = [d.source_location, d.active_region ? `AR ${d.active_region}` : null].filter(Boolean).join(' · ') || '—';
      const detail = document.createElement('td');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'event-details-button';
      btn.textContent = item.description ? item.description.slice(0, 95) : 'Inspect DONKI record';
      btn.addEventListener('click', () => showEventDetails(item));
      detail.append(btn);
      row.append(time, cls, loc, detail);
      tbody.append(row);
    }
  }

  function renderGst(data) {
    const tbody = $('#gst-rows');
    const count = $('#gst-count');
    if (!tbody) return;
    const gsts = (data.events || []).filter((e) => e.type === 'GST');
    if (count) count.textContent = `${gsts.length} STORMS`;
    tbody.replaceChildren();
    if (!gsts.length) {
      const row = document.createElement('tr');
      const cell = document.createElement('td');
      cell.colSpan = 4;
      cell.innerHTML = '<div class="table-empty"><strong>No DONKI geomagnetic storm events in the past 7 days</strong></div>';
      row.append(cell);
      tbody.append(row);
      return;
    }
    for (const item of gsts) {
      const row = document.createElement('tr');
      const time = document.createElement('td');
      time.className = 'event-time';
      time.textContent = formatTime(item.time, true);
      const name = document.createElement('td');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'event-details-button';
      btn.textContent = item.id || item.title;
      btn.addEventListener('click', () => showEventDetails(item));
      name.append(btn);
      const detail = document.createElement('td');
      const kpList = item.raw?.allKpIndex || [];
      const maxKp = kpList.length ? Math.max(...kpList.map((k) => Number(k.kpIndex) || 0)) : null;
      detail.textContent = maxKp !== null ? `Max Kp ${maxKp.toFixed(1)}` : (item.description || 'Reported');
      const source = document.createElement('td');
      source.className = 'event-time';
      source.textContent = item.source;
      row.append(time, name, detail, source);
      tbody.append(row);
    }
  }

  function renderCmes(data) {
    const cmes = data.cmes || [];
    const totalEl = $('#cme-total-count');
    if (totalEl) totalEl.textContent = data.sources?.nasa?.status === 'ERROR' ? '—' : String(cmes.length);
    const latestEl = $('#cme-latest-time');
    if (latestEl) latestEl.textContent = cmes.length ? formatTime(cmes[0].time, true) : 'No records';
    const speeds = cmes.map((c) => Number(c.cme_details?.speed)).filter((s) => Number.isFinite(s));
    const maxSpeedEl = $('#cme-max-speed');
    if (maxSpeedEl) maxSpeedEl.textContent = speeds.length ? String(Math.round(Math.max(...speeds))) : '—';
    const earthImpactsCount = cmes.filter((c) => (c.cme_details?.earth_impacts || []).length > 0).length;
    const earthCountEl = $('#cme-earth-count');
    if (earthCountEl) earthCountEl.textContent = data.sources?.nasa?.status === 'ERROR' ? '—' : String(earthImpactsCount);

    const target = $('#cme-rows');
    if (!target) return;
    target.replaceChildren();
    if (!cmes.length) {
      const row = document.createElement('tr');
      const cell = document.createElement('td');
      cell.colSpan = 5;
      cell.innerHTML = `<div class="table-empty"><strong>${data.sources?.nasa?.status === 'ERROR'
        ? `NASA DONKI unavailable: ${data.sources.nasa.error || 'request failed'}`
        : 'No CME records returned for this 7-day range.'}</strong></div>`;
      row.append(cell);
      target.append(row);
      return;
    }

    for (const item of cmes) {
      const d = item.cme_details || {};
      const row = document.createElement('tr');

      const time = document.createElement('td');
      time.className = 'event-time';
      time.textContent = formatTime(item.time, true);

      const titleCell = document.createElement('td');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'event-details-button';
      button.textContent = item.id || item.title;
      button.addEventListener('click', () => showEventDetails(item));
      const locSub = document.createElement('div');
      locSub.className = 'list-item-sub';
      locSub.textContent = [
        d.source_location ? `Source ${d.source_location}` : null,
        d.active_region ? `AR ${d.active_region}` : null,
      ].filter(Boolean).join(' · ') || 'Source location not specified';
      titleCell.append(button, locSub);

      const kinCell = document.createElement('td');
      const kinParts = [];
      if (Number.isFinite(Number(d.speed))) kinParts.push(`${Math.round(Number(d.speed))} km/s`);
      if (d.cme_type) kinParts.push(`Type ${d.cme_type}`);
      if (Number.isFinite(Number(d.half_angle))) kinParts.push(`Half-angle ${d.half_angle}°`);
      if (d.latitude != null && d.longitude != null) kinParts.push(`Dir (${d.latitude}°, ${d.longitude}°)`);
      kinCell.textContent = kinParts.length ? kinParts.join(' · ') : 'Kinematics analysis not yet published';

      const impactCell = document.createElement('td');
      const impacts = d.earth_impacts || [];
      if (impacts.length) {
        const first = impacts[0];
        const targetInfo = first.earth_targets?.[0];
        const arrival = targetInfo?.arrival_time || first.estimated_shock_arrival;
        const label = targetInfo?.is_glancing_blow || first.is_earth_gb ? 'Glancing blow' : 'Earth impact';
        impactCell.innerHTML = `<span class="event-severity severity-m">${label}</span>`
          + (arrival ? `<div class="list-item-sub">Est. arrival ${formatTime(arrival, true)}</div>` : '');
      } else {
        impactCell.textContent = 'No Earth-impact analysis in record';
      }

      const catCell = document.createElement('td');
      catCell.className = 'event-time';
      catCell.textContent = d.catalog || item.source;

      row.append(time, titleCell, kinCell, impactCell, catCell);
      target.append(row);
    }
  }

  function showEventDetails(item) {
    let dialog = $('#event-dialog');
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.className = 'event-dialog';
      dialog.id = 'event-dialog';
      dialog.innerHTML = '<header><div><span class="panel-kicker" id="dialog-kicker"></span><h2 id="dialog-title"></h2></div><button type="button" aria-label="Close details">×</button></header><div class="event-dialog-body" id="dialog-description"></div><a id="dialog-source" target="_blank" rel="noopener">Open official source record ↗</a>';
      dialog.querySelector('button').addEventListener('click', () => dialog.close());
      dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
      document.body.append(dialog);
    }
    $('#dialog-kicker', dialog).textContent = `${item.source || 'Source unavailable'} · ${formatTime(item.time, true)}`;
    $('#dialog-title', dialog).textContent = item.title || item.type || 'Space weather event';
    const extra = item.cme_details?.analysis_note ? `\n\nAnalysis note:\n${item.cme_details.analysis_note}` : '';
    $('#dialog-description', dialog).textContent = (item.description || 'No narrative description was provided by the source.') + extra;
    const link = $('#dialog-source', dialog);
    if (item.url && /^https:\/\//i.test(item.url)) {
      link.href = item.url;
      link.hidden = false;
    } else {
      link.removeAttribute('href');
      link.hidden = true;
    }
    if (!dialog.open) dialog.showModal();
  }

  // ---------- Aurora Map ----------
  function drawAurora(data) {
    const canvas = $('#aurora-canvas');
    const message = $('#aurora-message');
    if (!canvas || !data) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(rect.width * dpr);
    canvas.height = Math.floor(rect.height * dpr);
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    const width = rect.width;
    const height = rect.height;
    ctx.clearRect(0, 0, width, height);

    const maps = [
      { cx: width * 0.27, cy: height * 0.48, radius: Math.min(width * 0.22, height * 0.38), hemisphere: 'NORTH POLE', sign: 1 },
      { cx: width * 0.73, cy: height * 0.48, radius: Math.min(width * 0.22, height * 0.38), hemisphere: 'SOUTH POLE', sign: -1 },
    ];

    for (const map of maps) {
      ctx.beginPath();
      ctx.arc(map.cx, map.cy, map.radius, 0, Math.PI * 2);
      ctx.fillStyle = '#111114';
      ctx.fill();
      ctx.strokeStyle = 'rgba(10, 132, 255, 0.35)';
      ctx.lineWidth = 1;
      ctx.stroke();

      [0.34, 0.67].forEach((scale) => {
        ctx.beginPath();
        ctx.arc(map.cx, map.cy, map.radius * scale, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(161, 161, 166, 0.20)';
        ctx.stroke();
      });

      for (let bearing = 0; bearing < 360; bearing += 45) {
        const angle = (bearing * Math.PI) / 180;
        ctx.beginPath();
        ctx.moveTo(map.cx, map.cy);
        ctx.lineTo(map.cx + Math.sin(angle) * map.radius, map.cy - Math.cos(angle) * map.radius);
        ctx.strokeStyle = 'rgba(161, 161, 166, 0.14)';
        ctx.stroke();
      }

      ctx.fillStyle = '#a1a1a6';
      ctx.font = '600 11px -apple-system, BlinkMacSystemFont, Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(map.hemisphere, map.cx, map.cy + map.radius + 14);
    }

    const points = data.coordinates || [];
    let maxProb = 0;
    for (const point of points) {
      const [longitude, latitude, probability] = point.map(Number);
      if (!Number.isFinite(longitude) || !Number.isFinite(latitude) || !Number.isFinite(probability)) continue;
      const map = maps.find((item) => latitude * item.sign >= 45);
      if (!map) continue;
      const normalized = Math.min(1, Math.max(0, (90 - Math.abs(latitude)) / 45));
      const bearing = (longitude * Math.PI) / 180;
      const radius = normalized * map.radius;
      const x = map.cx + Math.sin(bearing) * radius;
      const y = map.cy - Math.cos(bearing) * radius * map.sign;
      const p = Math.max(0, Math.min(100, probability));
      if (p > maxProb) maxProb = p;
      const color = p >= 55
        ? `rgba(255, 159, 10, ${0.35 + p / 150})`
        : p >= 25
          ? `rgba(48, 209, 88, ${0.28 + p / 145})`
          : `rgba(90, 200, 250, ${0.20 + p / 180})`;
      ctx.beginPath();
      ctx.arc(x, y, 1.2 + p / 34, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    }

    if (message) {
      const valid = data.forecast_time ? `Forecast ${formatTime(data.forecast_time, true)}` : 'NOAA OVATION Prime';
      message.textContent = data.status === 'ERROR'
        ? `FORECAST UNAVAILABLE · ${data.error || 'source error'}`
        : points.length
          ? `${valid} · ${points.length} active grid points (peak ${Math.round(maxProb)}%)`
          : 'No aurora points ≥8% probability in current product';
    }
  }

  // ---------- SDO Solar Observation ----------
  async function loadObservation(force = false) {
    const loading = $('#observation-loading');
    const image = $('#observation-image');
    const label = $('#observation-time');
    if (!image) return;
    if (loading) { loading.hidden = false; loading.textContent = 'Connecting to NASA SDO…'; }
    image.hidden = true;
    try {
      const response = await fetch(`/api/solar-observation${force ? `?refresh=${Date.now()}` : ''}`, { cache: 'no-store' });
      const data = await response.json();
      if (!data.image_url) throw new Error(data.error || 'NASA SDO image endpoint is unavailable');
      if (label) label.textContent = data.observation_time ? `Observed ${formatTime(data.observation_time, true)}` : 'Timestamp unavailable';
      image.onload = () => { image.hidden = false; if (loading) loading.hidden = true; };
      image.onerror = () => { if (loading) { loading.hidden = false; loading.textContent = 'NASA SDO image could not be loaded.'; } };
      image.src = `${data.image_url}${force ? `?refresh=${Date.now()}` : ''}`;
    } catch (error) {
      if (label) label.textContent = 'Source unavailable';
      if (loading) { loading.hidden = false; loading.textContent = String(error.message || error); }
    }
  }

  if ($('#sdo-auto-load')) {
    void loadObservation();
  }

  // ---------- Analytics Interactive Explorer & Comparison ----------
  const analyticsCatalog = {
    xray: { label: 'Solar X-Ray Flux (0.1–0.8 nm)', unit: 'W/m²', color: '#ff9f0a', fill: 'rgba(255, 159, 10, 0.12)', y: { type: 'logarithmic', min: 1e-9 } },
    xray_short: { label: 'Solar X-Ray Flux (0.05–0.4 nm)', unit: 'W/m²', color: '#0a84ff', fill: 'rgba(10, 132, 255, 0.12)', y: { type: 'logarithmic', min: 1e-10 } },
    solar_wind_speed: { label: 'Solar Wind Speed', unit: 'km/s', color: '#ff9f0a', fill: 'rgba(255, 159, 10, 0.12)' },
    solar_wind_density: { label: 'Proton Density', unit: 'cm⁻³', color: '#5ac8fa', fill: 'rgba(90, 200, 250, 0.12)' },
    solar_wind_temperature: { label: 'Proton Temperature', unit: 'K', color: '#ffb340', fill: 'rgba(255, 179, 64, 0.10)' },
    imf_bz: { label: 'IMF Bz (GSM)', unit: 'nT', color: '#bf5af2', fill: 'rgba(191, 90, 242, 0.12)' },
    kp: { label: 'Planetary K-Index', unit: 'Kp', color: '#0a84ff', fill: 'rgba(10, 132, 255, 0.14)', y: { min: 0, max: 9 } },
    dst: { label: 'WDC Kyoto Dst Index', unit: 'nT', color: '#5ac8fa', fill: 'rgba(90, 200, 250, 0.12)' },
    proton_10: { label: 'Proton Flux ≥10 MeV', unit: 'pfu', color: '#30d158', fill: 'rgba(48, 209, 88, 0.10)' },
  };

  async function fetchSeriesForRange(product, range) {
    if (range === 'live') {
      const m = latestData?.measurements?.[product];
      return { items: m?.series || [], status: m?.status || 'UNAVAILABLE', source: 'Live NOAA buffer' };
    }
    const response = await fetch(`/api/history/${encodeURIComponent(product)}?hours=${encodeURIComponent(range)}`, { cache: 'no-store' });
    if (!response.ok) throw new Error(`History query failed (${response.status})`);
    const payload = await response.json();
    return { items: payload.items || [], status: payload.status || 'UNAVAILABLE', source: `SQLite (${range}h)` };
  }

  function populateAnalyticsTable(primaryItems, compareItems, primaryMeta, compareMeta) {
    const tbody = $('#analytics-observation-rows');
    if (!tbody) return;
    tbody.replaceChildren();
    const compareMap = new Map((compareItems || []).map((p) => [p.time, p.value]));
    for (const item of [...primaryItems].reverse().slice(0, 80)) {
      const row = document.createElement('tr');
      const t = document.createElement('td');
      t.className = 'event-time';
      t.textContent = formatTime(item.time, true);
      const pVal = document.createElement('td');
      pVal.className = 'mono';
      pVal.textContent = `${formatValue(item.value)} ${primaryMeta.unit}`;
      const cVal = document.createElement('td');
      cVal.className = 'mono';
      const cv = compareMap.get(item.time);
      cVal.textContent = compareMeta && cv !== undefined ? `${formatValue(cv)} ${compareMeta.unit}` : '—';
      row.append(t, pVal, cVal);
      tbody.append(row);
    }
  }

  async function loadAnalyticsExplorer() {
    const productSelect = $('#analytics-product');
    const compareSelect = $('#analytics-compare');
    const rangeSelect = $('#analytics-range');
    const statusTag = $('#analytics-status');
    const msg = $('#analytics-main-message');
    if (!productSelect || !rangeSelect) return;

    const product = productSelect.value;
    const compare = compareSelect?.value && compareSelect.value !== product ? compareSelect.value : '';
    const range = rangeSelect.value;
    const meta = analyticsCatalog[product] || { label: product, unit: '', color: '#0a84ff' };
    const compareMeta = compare ? (analyticsCatalog[compare] || { label: compare, unit: '', color: '#bf5af2' }) : null;

    $('#analytics-chart-title').textContent = compareMeta ? `${meta.label} vs. ${compareMeta.label}` : meta.label;
    $('#analytics-chart-unit').textContent = compareMeta ? `Units: ${meta.unit} / ${compareMeta.unit}` : `Unit: ${meta.unit}`;

    updateStatus(statusTag, 'LOADING');
    if (msg) { msg.hidden = false; msg.textContent = 'Loading observations…'; }

    try {
      const primary = await fetchSeriesForRange(product, range);
      const secondary = compare ? await fetchSeriesForRange(compare, range) : null;
      const items = primary.items;
      updateStatus(statusTag, items.length ? primary.status : 'UNAVAILABLE');
      $('#analytics-point-count').textContent = `${items.length} observations`;
      $('#analytics-window-note').textContent = `Window: ${primary.source}`;

      if (items.length < 2) {
        destroyChart('analytics-main-chart');
        if (msg) {
          msg.hidden = false;
          msg.textContent = range === 'live'
            ? 'INSUFFICIENT LIVE OBSERVATIONS FOR THIS PARAMETER'
            : 'Insufficient SQLite points in this window. Switch to "Latest Live Buffer (NOAA)" or keep SOLARIS running to accumulate history.';
        }
        populateAnalyticsTable(items, secondary?.items, meta, compareMeta);
        return;
      }

      const labels = items.map((p) => formatTime(p.time, true));
      const datasets = [{
        label: `${meta.label} (${meta.unit})`,
        data: items.map((p) => p.value),
        borderColor: meta.color,
        backgroundColor: meta.fill,
        fill: !compareMeta,
        borderWidth: 2,
        pointRadius: 0,
        pointHoverRadius: 4,
        tension: 0.16,
        spanGaps: true,
        yAxisID: 'y',
      }];

      let y1 = null;
      if (compareMeta && secondary?.items?.length) {
        const secMap = new Map(secondary.items.map((p) => [p.time.slice(0, 16), p.value]));
        const alignedSec = items.map((p) => {
          const exact = secMap.get(p.time.slice(0, 16));
          return exact !== undefined ? exact : null;
        });
        datasets.push({
          label: `${compareMeta.label} (${compareMeta.unit})`,
          data: alignedSec,
          borderColor: '#30d158',
          backgroundColor: 'rgba(48, 209, 88, 0.08)',
          fill: false,
          borderWidth: 1.8,
          borderDash: [4, 3],
          pointRadius: 0,
          pointHoverRadius: 4,
          tension: 0.16,
          spanGaps: true,
          yAxisID: 'y1',
        });
        y1 = {
          position: 'right',
          title: { display: true, text: `${compareMeta.label} (${compareMeta.unit})`, color: '#30d158', font: { family: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Inter', sans-serif", size: 12 } },
          grid: { drawOnChartArea: false },
          ticks: { color: '#30d158', maxTicksLimit: 6, font: { family: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Inter', sans-serif", size: 12 } },
          border: { color: '#303034' },
          ...(compareMeta.y || {}),
        };
      }

      renderMultiChart('analytics-main-chart', 'analytics-main-message', labels, datasets, {
        showLegend: true,
        yTitle: `${meta.label} (${meta.unit})`,
        y: meta.y || {},
        y1,
      });
      populateAnalyticsTable(items, secondary?.items, meta, compareMeta);
    } catch (error) {
      updateStatus(statusTag, 'ERROR');
      destroyChart('analytics-main-chart');
      if (msg) { msg.hidden = false; msg.textContent = `Failed to load history: ${error.message}`; }
    }
  }

  $('#analytics-product')?.addEventListener('change', loadAnalyticsExplorer);
  $('#analytics-compare')?.addEventListener('change', loadAnalyticsExplorer);
  $('#analytics-range')?.addEventListener('change', loadAnalyticsExplorer);
  $('#toggle-analytics-table')?.addEventListener('click', (e) => {
    const wrap = $('#analytics-table-wrap');
    if (!wrap) return;
    wrap.hidden = !wrap.hidden;
    e.currentTarget.textContent = wrap.hidden ? 'Inspect observations' : 'Hide observations';
  });

  // ---------- Predictions & Actual vs Predicted Chart ----------
  function renderPredictionComparison(comparison) {
    const canvas = $('#prediction-comparison-chart');
    const msg = $('#prediction-comparison-message');
    const meta = $('#prediction-comparison-meta');
    if (!canvas || !window.Chart) return;

    const points = comparison || [];
    if (meta) meta.textContent = points.length ? `${points.length} evaluated 3-hour intervals` : 'No comparison series';
    if (points.length < 2) {
      if (msg) {
        msg.hidden = false;
        msg.textContent = 'Activate a trained model with at least 11 consecutive NOAA 3-hour Kp points to render Actual vs. Predicted comparison.';
      }
      destroyChart('prediction-comparison-chart');
      return;
    }

    const labels = points.map((p) => formatTime(p.time, true).replace(':00:00 UTC', ':00'));
    renderMultiChart(
      'prediction-comparison-chart',
      'prediction-comparison-message',
      labels,
      [
        {
          label: 'Actual NOAA Kp',
          data: points.map((p) => p.actual),
          borderColor: '#0a84ff',
          backgroundColor: 'rgba(10, 132, 255, 0.12)',
          borderWidth: 2,
          pointRadius: 2.5,
          tension: 0.15,
        },
        {
          label: 'Model Predicted Kp',
          data: points.map((p) => p.predicted),
          borderColor: '#ff9f0a',
          backgroundColor: 'rgba(255, 159, 10, 0.10)',
          borderDash: [5, 4],
          borderWidth: 2,
          pointRadius: 2.5,
          tension: 0.15,
        },
      ],
      {
        showLegend: true,
        yTitle: 'Kp Index (0–9)',
        y: { min: 0, max: 9 },
      },
    );
  }

  function renderPrediction(data) {
    const model = data.model || data.training?.result || null;
    const training = data.training || {};
    const running = training.status === 'RUNNING';
    const activated = data.model_status === 'ACTIVATED' && Boolean(model?.validated && model?.activated);
    const modelLabel = running ? 'TRAINING' : activated ? 'ACTIVATED' : training.status === 'NOT_ACTIVATED' ? 'NOT ACTIVATED' : 'NOT TRAINED';
    const forecast = data.prediction;
    const formatted = forecast && Number.isFinite(Number(forecast.value)) ? Number(forecast.value).toFixed(1) : null;

    const dashboardStatus = $('#dashboard-model-status');
    if (dashboardStatus) updateStatus(dashboardStatus, running ? 'TRAINING' : activated ? 'CONNECTED' : 'UNAVAILABLE');
    const dashboardValue = $('#dashboard-prediction-value');
    if (dashboardValue) {
      dashboardValue.textContent = formatted
        ? `Kp ${formatted} (${formatTime(forecast.valid_from)}–${formatTime(forecast.valid_to)})`
        : running ? 'Training Kp model…' : activated ? 'Forecast unavailable' : 'Model not trained';
    }
    const dashboardMessage = $('#dashboard-prediction-message');
    if (dashboardMessage) {
      dashboardMessage.textContent = running
        ? (training.message || 'Training is running in the background.')
        : activated
          ? 'Experimental 3-hour estimate from the validated Kp model.'
          : 'Open Predictions to train and validate the model.';
    }
    const dashboardModelState = $('#dashboard-model-state');
    if (dashboardModelState) dashboardModelState.textContent = modelLabel;
    const dashboardMae = $('#dashboard-model-mae');
    if (dashboardMae) dashboardMae.textContent = model?.validation_mae == null ? '—' : Number(model.validation_mae).toFixed(3);

    if (!$('#prediction-page')) return;

    $('#prediction-title').textContent = activated ? 'Kp Model Trained & Activated' : running ? 'Training Kp Model…' : 'Train Kp Forecast Model';
    $('#prediction-message').textContent = data.message || 'The model must beat a persistence baseline on later held-out dates before activation.';
    $('#prediction-model-state').textContent = modelLabel;
    $('#prediction-forecast-state').textContent = formatted ? 'AVAILABLE' : 'UNAVAILABLE';
    $('#prediction-result').hidden = !formatted;
    if (formatted) {
      $('#prediction-value').textContent = `Kp ${formatted}`;
      $('#prediction-valid-at').textContent = `Valid ${formatTime(forecast.valid_from)} – ${formatTime(forecast.valid_to)} · Based on Kp at ${formatTime(forecast.input_observed_at, true)}`;
    }

    if (model) {
      $('#prediction-model-name').textContent = model.model || 'SOLARIS Kp autoregression v1';
      $('#prediction-training-window').textContent = model.training_start && model.training_end
        ? `${model.training_start.slice(0, 10)} → ${model.training_end.slice(0, 10)}`
        : '—';
      $('#prediction-train-samples').textContent = model.training_examples != null ? Number(model.training_examples).toLocaleString() : '—';
      $('#prediction-samples').textContent = model.validation_examples != null ? Number(model.validation_examples).toLocaleString() : '—';
      $('#prediction-mae').textContent = model.validation_mae != null ? Number(model.validation_mae).toFixed(4) : '—';
      $('#prediction-rmse').textContent = model.validation_rmse != null ? Number(model.validation_rmse).toFixed(4) : '—';
      $('#prediction-baseline').textContent = model.persistence_baseline_mae != null ? Number(model.persistence_baseline_mae).toFixed(4) : '—';
      $('#prediction-improvement').textContent = model.improvement_over_baseline != null
        ? `+${(Number(model.improvement_over_baseline) * 100).toFixed(2)}%`
        : '—';
      $('#prediction-trained-at').textContent = formatTime(model.trained_at, true);
    }

    $('#training-progress').textContent = running
      ? (training.message || 'Training in progress…')
      : training.status === 'NOT_ACTIVATED'
        ? (training.message || 'Validation failed; model was not activated.')
        : '';

    const button = $('#train-model-button');
    if (button) {
      button.disabled = running;
      button.textContent = running ? 'Training…' : activated ? 'Retrain & activate Kp model' : 'Train & activate Kp model';
    }
    renderPredictionComparison(data.comparison || []);
  }

  async function fetchPrediction() {
    try {
      const response = await fetch('/api/predictions', { cache: 'no-store' });
      if (!response.ok) throw new Error(`Prediction request failed (${response.status})`);
      renderPrediction(await response.json());
    } catch (error) {
      renderPrediction({ status: 'ERROR', model_status: 'NOT TRAINED', prediction: null, message: error.message });
    }
  }

  let trainingTimer = null;
  async function pollTraining() {
    try {
      const response = await fetch('/api/predictions/training', { cache: 'no-store' });
      const state = await response.json();
      renderPrediction({ status: 'UNAVAILABLE', model_status: state.status === 'COMPLETE' ? 'ACTIVATED' : 'NOT TRAINED', prediction: null, training: state, message: state.message });
      if (state.status === 'RUNNING') {
        trainingTimer = window.setTimeout(pollTraining, 2500);
      } else {
        trainingTimer = null;
        await fetchPrediction();
      }
    } catch (error) {
      const prog = $('#training-progress');
      if (prog) prog.textContent = `Training status could not be read: ${error.message}`;
    }
  }

  // ---------- Settings Page Wiring ----------
  function syncSettingsUI() {
    const refreshSel = $('#pref-refresh-interval');
    const timeSel = $('#pref-time-format');
    const crossChk = $('#pref-crosshair');
    const motionChk = $('#pref-reduce-motion');
    if (refreshSel) refreshSel.value = String(prefs.refreshInterval);
    if (timeSel) timeSel.value = prefs.timeFormat;
    if (crossChk) crossChk.checked = Boolean(prefs.crosshair);
    if (motionChk) motionChk.checked = Boolean(prefs.reduceMotion);
  }

  function applyAutoRefresh() {
    if (refreshTimer) {
      window.clearInterval(refreshTimer);
      refreshTimer = null;
    }
    if (prefs.refreshInterval > 0) {
      refreshTimer = window.setInterval(() => fetchDashboard(false), prefs.refreshInterval);
    }
  }

  function handleSavePrefs() {
    savePrefs({
      refreshInterval: Number($('#pref-refresh-interval')?.value ?? DEFAULT_PREFS.refreshInterval),
      timeFormat: $('#pref-time-format')?.value || DEFAULT_PREFS.timeFormat,
      crosshair: Boolean($('#pref-crosshair')?.checked),
      reduceMotion: Boolean($('#pref-reduce-motion')?.checked),
    });
    applyAutoRefresh();
    if (latestData) updatePage(latestData);
    const savedTag = $('#settings-saved-tag');
    if (savedTag) {
      updateStatus(savedTag, 'CONNECTED');
      savedTag.textContent = 'APPLIED';
    }
  }

  syncSettingsUI();
  $('#settings-save-prefs')?.addEventListener('click', handleSavePrefs);
  $('#pref-refresh-interval')?.addEventListener('change', handleSavePrefs);
  $('#pref-time-format')?.addEventListener('change', handleSavePrefs);
  $('#pref-crosshair')?.addEventListener('change', handleSavePrefs);
  $('#pref-reduce-motion')?.addEventListener('change', handleSavePrefs);
  $('#settings-refresh-now')?.addEventListener('click', () => fetchDashboard(true));
  $('#settings-reset-prefs')?.addEventListener('click', () => {
    savePrefs(DEFAULT_PREFS);
    syncSettingsUI();
    applyAutoRefresh();
    if (latestData) updatePage(latestData);
    const savedTag = $('#settings-saved-tag');
    if (savedTag) {
      updateStatus(savedTag, 'CACHED');
      savedTag.textContent = 'RESET TO DEFAULT';
    }
  });

  // ---------- Main Page Update & Polling ----------
  function updatePage(data) {
    latestData = data;
    updateMeasurements(data);
    updateConnectionStatus(data);
    renderRegions(data.regions);
    renderCharts(data);
    renderEvents(data.events || []);
    renderLatestCmeSummary(data);
    renderActiveAlerts(data);
    renderFlares(data);
    renderGst(data);
    renderCmes(data);
    drawAurora(data.aurora);

    const eventsUpdated = $('#events-updated');
    if (eventsUpdated) eventsUpdated.textContent = `Updated ${formatTime(data.updated_at)}`;

    if ($('#analytics-product')) {
      void loadAnalyticsExplorer();
    }
  }

  async function fetchDashboard(force = false) {
    if (inFlight) return;
    inFlight = true;
    const button = $('#refresh-data');
    if (button) { button.disabled = true; button.classList.add('is-loading'); }
    try {
      const response = await fetch(`/api/dashboard${force ? '?refresh=1' : ''}`, { cache: 'no-store' });
      if (!response.ok) throw new Error(`Dashboard data request failed (${response.status})`);
      updatePage(await response.json());
      void fetchPrediction();
    } catch (error) {
      const appStatus = $('#app-status');
      if (appStatus) {
        appStatus.querySelector('span').textContent = 'BACKEND ERROR';
        appStatus.classList.remove('state-online', 'state-cached', 'is-loading');
        appStatus.classList.add('state-degraded');
      }
      const state = $('#refresh-state');
      if (state) state.textContent = `Backend request failed: ${error.message}`;
      $$('[data-status-for]').forEach((node) => updateStatus(node, 'ERROR'));
      console.error('SOLARIS dashboard update failed', error);
    } finally {
      inFlight = false;
      if (button) { button.disabled = false; button.classList.remove('is-loading'); }
    }
  }

  $('#refresh-data')?.addEventListener('click', () => fetchDashboard(true));

  $('#train-model-button')?.addEventListener('click', async () => {
    const button = $('#train-model-button');
    button.disabled = true;
    $('#training-progress').textContent = 'Starting Kp model training…';
    try {
      const headers = {};
      const savedToken = sessionStorage.getItem('solaris_admin_token');
      if (savedToken) {
        headers['X-Admin-Token'] = savedToken;
      }
      let response = await fetch('/api/predictions/train', { method: 'POST', headers, cache: 'no-store' });
      if (response.status === 403) {
        const token = window.prompt("Admin authorization required to retrain the Kp model.\nEnter X-Admin-Token (or leave blank to cancel):");
        if (token && token.trim()) {
          sessionStorage.setItem('solaris_admin_token', token.trim());
          headers['X-Admin-Token'] = token.trim();
          response = await fetch('/api/predictions/train', { method: 'POST', headers, cache: 'no-store' });
        } else {
          button.disabled = false;
          $('#training-progress').textContent = 'Training cancelled (admin token required).';
          return;
        }
      }
      const state = await response.json();
      if (!response.ok && response.status !== 409) throw new Error(state.message || `Training request failed (${response.status})`);
      renderPrediction({ status: 'UNAVAILABLE', model_status: 'NOT TRAINED', prediction: null, training: state, message: state.message });
      if (trainingTimer) window.clearTimeout(trainingTimer);
      void pollTraining();
    } catch (error) {
      button.disabled = false;
      $('#training-progress').textContent = error.message;
    }
  });

  $$('.filter-chip').forEach((chip) => chip.addEventListener('click', () => {
    eventFilter = chip.dataset.filter;
    $$('.filter-chip').forEach((item) => {
      const active = item === chip;
      item.classList.toggle('is-active', active);
      item.setAttribute('aria-pressed', String(active));
    });
    if (latestData) renderEvents(latestData.events || []);
  }));

  $('#event-search')?.addEventListener('input', (e) => {
    eventSearchQuery = e.target.value || '';
    if (latestData) renderEvents(latestData.events || []);
  });

  $$('.view-tab').forEach((tab) => tab.addEventListener('click', () => {
    const showSpace = tab.dataset.view === 'space';
    $$('.view-tab').forEach((item) => {
      const active = item === tab;
      item.classList.toggle('is-selected', active);
      item.setAttribute('aria-pressed', String(active));
    });
    const space = $('#space-view');
    const observation = $('#observation-view');
    if (space) space.hidden = !showSpace;
    if (observation) observation.hidden = showSpace;
    document.dispatchEvent(new CustomEvent('solaris:view-mode', { detail: { mode: showSpace ? 'space' : 'observation' } }));
    if (!showSpace) void loadObservation();
    else window.dispatchEvent(new Event('resize'));
  }));

  $('#refresh-observation')?.addEventListener('click', () => loadObservation(true));
  $('#observation-fullscreen')?.addEventListener('click', async () => {
    const frame = $('.observation-frame');
    if (!frame) return;
    try {
      if (document.fullscreenElement === frame) await document.exitFullscreen();
      else await frame.requestFullscreen();
    } catch {
      const label = $('#observation-time');
      if (label) label.textContent = 'Fullscreen unavailable in this browser';
    }
  });

  const fullscreenButton = $('#fullscreen-button');
  fullscreenButton?.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      fullscreenButton.title = 'Fullscreen unavailable in this browser';
    }
  });
  document.addEventListener('fullscreenchange', () => {
    if (!fullscreenButton) return;
    const active = Boolean(document.fullscreenElement);
    fullscreenButton.setAttribute('aria-label', active ? 'Exit fullscreen' : 'Enter fullscreen');
    fullscreenButton.title = active ? 'Exit fullscreen' : 'Fullscreen';
    charts.forEach((chart) => chart.resize());
  });

  const auroraCanvas = $('#aurora-canvas');
  if (auroraCanvas) {
    new ResizeObserver(() => latestData && drawAurora(latestData.aurora)).observe(auroraCanvas.parentElement);
  }

  void fetchDashboard();
  applyAutoRefresh();
})();
