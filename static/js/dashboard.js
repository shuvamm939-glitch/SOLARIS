(() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const clock = $('#utc-clock');
  let latestData = null;
  let charts = new Map();
  let eventFilter = 'all';
  let inFlight = false;

  function updateClock() {
    if (!clock) return;
    const now = new Date();
    clock.dateTime = now.toISOString();
    clock.innerHTML = `${now.toISOString().slice(11, 19)} <small>UTC</small>`;
  }
  updateClock();
  window.setInterval(updateClock, 1000);

  function pathValue(object, path) {
    return path.split('.').reduce((value, key) => value == null ? undefined : value[key], object);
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
    if (!value) return 'DATA UNAVAILABLE';
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return String(value);
    const time = date.toISOString().slice(11, 19);
    return includeDate ? `${date.toISOString().slice(0, 10)} ${time} UTC` : `${time} UTC`;
  }

  function updateStatus(node, status) {
    if (!node) return;
    const normalized = String(status || 'UNAVAILABLE').toUpperCase();
    node.textContent = normalized;
    node.classList.remove('state-connected', 'state-cached', 'state-delayed', 'state-error', 'state-unavailable');
    if (node.classList.contains('status-tag')) node.dataset.status = normalized;
    else node.classList.add(`state-${normalized.toLowerCase()}`);
  }

  function updateMeasurements(data) {
    $$('[data-value]').forEach((node) => {
      const value = pathValue(data, node.dataset.value);
      const target = $('.value-text', node) || node;
      target.textContent = typeof value === 'string' && value === 'UNAVAILABLE' ? 'DATA UNAVAILABLE' : formatValue(value);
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
    if (xrayClass) xrayClass.textContent = data.measurements?.xray_class || 'DATA UNAVAILABLE';
    const bz = Number(data.measurements?.imf_bz?.value);
    const direction = $('#bz-direction');
    if (direction) direction.textContent = Number.isFinite(bz) ? `GSM · ${bz < 0 ? 'SOUTHWARD' : 'NORTHWARD'}` : 'GSM · DATA UNAVAILABLE';
    const bzIndicator = $('#bz-indicator');
    if (bzIndicator && Number.isFinite(bz)) bzIndicator.style.transform = `translateX(${Math.max(-50, Math.min(50, bz * 4))}px)`;
  }

  function updateConnectionStatus(data) {
    const sources = data.sources || {};
    const appStatus = $('#app-status');
    if (appStatus) {
      appStatus.querySelector('span').textContent = sources.backend?.status === 'CONNECTED' ? 'APP ONLINE' : 'BACKEND ERROR';
      appStatus.classList.remove('state-online', 'state-degraded', 'state-loading');
      appStatus.classList.add(sources.backend?.status === 'CONNECTED' ? 'state-online' : 'state-degraded');
    }
    $$('[data-source-status]').forEach((node) => {
      const status = node.dataset.sourceStatus === 'renderer' ? (window.solarisRendererStatus || 'CHECKING') : sources[node.dataset.sourceStatus]?.status || 'UNAVAILABLE';
      node.textContent = status;
      node.classList.remove('status-connected', 'status-cached', 'status-delayed', 'status-error', 'status-unavailable');
      node.classList.add(`status-${status.toLowerCase()}`);
      node.title = sources[node.dataset.sourceStatus]?.error || '';
    });
    const summary = $('#source-summary');
    if (summary) {
      const fresh = ['noaa', 'nasa'].some((key) => sources[key]?.status === 'CONNECTED');
      const cached = ['noaa', 'nasa'].some((key) => sources[key]?.status === 'CACHED');
      updateStatus(summary, fresh ? 'CONNECTED' : cached ? 'CACHED' : 'DELAYED');
      if (!fresh && !cached) summary.textContent = 'DATA DEGRADED';
    }
    const lastRefresh = $('#last-refresh');
    if (lastRefresh) lastRefresh.textContent = formatTime(data.updated_at, true);
    const headingState = $('#refresh-state');
    if (headingState) headingState.textContent = `Last fetched ${formatTime(data.updated_at)}`;
  }

  function renderRegions(regions) {
    const target = $('#regions-list');
    if (!target) return;
    target.replaceChildren();
    const items = regions?.items || [];
    if (!items.length) {
      const p = document.createElement('p');
      p.className = 'empty-copy';
      p.textContent = regions?.error ? `NOAA region feed unavailable: ${regions.error}` : 'No active-region records in the latest product.';
      target.append(p);
      return;
    }
    for (const item of items.slice(0, 5)) {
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

  const chartDefaults = {
    responsive: true,
    maintainAspectRatio: false,
    animation: { duration: 350 },
    interaction: { intersect: false, mode: 'index' },
    plugins: {
      legend: { display: false },
      tooltip: { backgroundColor: '#0b1218', borderColor: '#344a57', borderWidth: 1, titleColor: '#e4edf0', bodyColor: '#b7c4ca', padding: 10 },
    },
    scales: {
      x: { grid: { color: 'rgba(116,145,160,.10)' }, ticks: { color: '#8999a2', maxTicksLimit: 6, font: { family: 'DM Mono, Consolas, monospace', size: 10 } }, border: { color: '#273640' } },
      y: { grid: { color: 'rgba(116,145,160,.12)' }, ticks: { color: '#8999a2', maxTicksLimit: 5, font: { family: 'DM Mono, Consolas, monospace', size: 10 } }, border: { color: '#273640' } },
    },
  };

  function renderChart(canvasId, messageId, measurement, options = {}) {
    const canvas = $(`#${canvasId}`);
    if (!canvas || !window.Chart) return;
    const points = measurement?.series || [];
    const message = messageId ? $(`#${messageId}`) : null;
    if (points.length < 2) {
      if (message) message.textContent = measurement?.status === 'ERROR' ? 'SOURCE ERROR · NO OBSERVATION' : 'INSUFFICIENT OBSERVATIONS FOR A CHART';
      if (charts.has(canvasId)) { charts.get(canvasId).destroy(); charts.delete(canvasId); }
      return;
    }
    if (message) message.hidden = true;
    const labels = points.map((point) => formatTime(point.time));
    const config = {
      type: 'line',
      data: { labels, datasets: [{ data: points.map((point) => point.value), borderColor: options.color || '#47c4df', backgroundColor: options.fill || 'rgba(71,196,223,.08)', fill: true, borderWidth: 1.8, pointRadius: 0, pointHoverRadius: 3, tension: 0.18, spanGaps: true }] },
      options: { ...chartDefaults, scales: { ...chartDefaults.scales, y: { ...chartDefaults.scales.y, ...(options.y || {}) } } },
    };
    if (charts.has(canvasId)) {
      const chart = charts.get(canvasId);
      chart.data = config.data;
      chart.options = config.options;
      chart.update('none');
    } else {
      charts.set(canvasId, new window.Chart(canvas, config));
    }
  }

  function renderCharts(data) {
    const m = data.measurements || {};
    renderChart('xray-chart', 'xray-chart-message', m.xray, { color: '#f0a45a', fill: 'rgba(240,164,90,.1)', y: { type: 'logarithmic', min: 1e-9 } });
    renderChart('kp-chart', 'kp-chart-message', m.kp, { color: '#58c6e3', fill: 'rgba(88,198,227,.08)', y: { min: 0, max: 9 } });
    renderChart('dst-chart', null, m.dst, { color: '#78a8e3', fill: 'rgba(120,168,227,.07)' });
    renderChart('wind-chart', null, m.solar_wind_speed, { color: '#55c990', fill: 'rgba(85,201,144,.08)' });
  }

  function renderEvents(items, targetId = 'event-rows', countId = 'event-count') {
    const target = $(`#${targetId}`);
    if (!target) return;
    target.replaceChildren();
    const filtered = eventFilter === 'all' ? items : items.filter((item) => item.type === eventFilter);
    const count = $(`#${countId}`);
    if (count) count.textContent = `${filtered.length} EVENTS`;
    if (!filtered.length) {
      const row = document.createElement('tr');
      const cell = document.createElement('td');
      cell.colSpan = 4;
      const empty = document.createElement('div');
      empty.className = 'table-empty';
      const title = document.createElement('strong');
      title.textContent = items.length ? 'No events match this filter' : 'No recent event records returned';
      const desc = document.createElement('small');
      desc.textContent = items.length ? 'Choose another event category.' : 'NASA DONKI or NOAA SWPC may have no recent records, or a source may be unavailable.';
      empty.append(title, desc);
      cell.append(empty); row.append(cell); target.append(row);
      return;
    }
    for (const item of filtered.slice(0, 16)) {
      const row = document.createElement('tr');
      row.className = 'event-row';
      const time = document.createElement('td');
      time.className = 'event-time';
      time.textContent = formatTime(item.time, true);
      const titleCell = document.createElement('td');
      titleCell.className = 'event-name';
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'event-details-button';
      button.textContent = item.title || item.type || 'Event';
      button.addEventListener('click', () => showEventDetails(item));
      titleCell.append(button);
      const severityCell = document.createElement('td');
      const severity = document.createElement('span');
      severity.className = `event-severity severity-${String(item.severity || '').toLowerCase().startsWith('x') ? 'x' : String(item.severity || '').toLowerCase().startsWith('m') ? 'm' : String(item.severity || '').toLowerCase().includes('warning') ? 'warning' : String(item.severity || '').toLowerCase().includes('watch') ? 'watch' : item.type === 'NOAA alert' ? 'noaa' : 'reported'}`;
      severity.textContent = item.severity || 'Reported';
      severityCell.append(severity);
      const source = document.createElement('td');
      source.className = 'event-source';
      source.textContent = item.source || 'Unknown source';
      row.append(time, titleCell, severityCell, source);
      target.append(row);
    }
  }

  function showEventDetails(item) {
    let dialog = $('#event-dialog');
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.className = 'event-dialog';
      dialog.id = 'event-dialog';
      dialog.innerHTML = '<header><div><span class="panel-kicker" id="dialog-kicker"></span><h2 id="dialog-title"></h2></div><button type="button" aria-label="Close details">×</button></header><div class="event-dialog-body" id="dialog-description"></div><a id="dialog-source" target="_blank" rel="noopener">Open source record ↗</a>';
      dialog.querySelector('button').addEventListener('click', () => dialog.close());
      dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
      document.body.append(dialog);
    }
    $('#dialog-kicker', dialog).textContent = `${item.source || 'Source unavailable'} · ${formatTime(item.time, true)}`;
    $('#dialog-title', dialog).textContent = item.title || item.type || 'Space weather event';
    $('#dialog-description', dialog).textContent = item.description || 'The source did not provide a description.';
    const link = $('#dialog-source', dialog);
    if (item.url && /^https:\/\//i.test(item.url)) { link.href = item.url; link.hidden = false; }
    else { link.removeAttribute('href'); link.hidden = true; }
    if (!dialog.open) dialog.showModal();
  }

  function renderCmes(data) {
    const target = $('#cme-rows');
    if (!target) return;
    target.replaceChildren();
    const cmes = data.cmes || [];
    if (!cmes.length) {
      const row = document.createElement('tr'); const cell = document.createElement('td'); cell.colSpan = 4;
      cell.textContent = data.sources?.nasa?.status === 'ERROR' ? 'DONKI unavailable: ' + (data.sources.nasa.error || 'request failed') : 'No CME records returned for this date range.';
      row.append(cell); target.append(row); return;
    }
    cmes.forEach((item) => {
      const row = document.createElement('tr'); row.className = 'event-row';
      const time = document.createElement('td'); time.className = 'event-time'; time.textContent = formatTime(item.time, true);
      const title = document.createElement('td'); title.className = 'event-name';
      const button = document.createElement('button'); button.type = 'button'; button.className = 'event-details-button'; button.textContent = item.title;
      button.addEventListener('click', () => showEventDetails(item)); title.append(button);
      const detail = document.createElement('td'); detail.textContent = item.description || item.severity || 'Analysis not provided';
      const source = document.createElement('td'); source.className = 'event-source'; source.textContent = item.source;
      row.append(time, title, detail, source); target.append(row);
    });
  }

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
    const width = rect.width; const height = rect.height;
    ctx.clearRect(0, 0, width, height);
    const maps = [
      { cx: width * 0.28, cy: height * 0.53, radius: Math.min(width * 0.25, height * 0.45), hemisphere: 'NORTH', sign: 1 },
      { cx: width * 0.72, cy: height * 0.53, radius: Math.min(width * 0.25, height * 0.45), hemisphere: 'SOUTH', sign: -1 },
    ];
    for (const map of maps) {
      ctx.beginPath(); ctx.arc(map.cx, map.cy, map.radius, 0, Math.PI * 2); ctx.fillStyle = '#09141a'; ctx.fill(); ctx.strokeStyle = 'rgba(112,157,175,.46)'; ctx.lineWidth = 1; ctx.stroke();
      [0.34, 0.67].forEach((scale) => { ctx.beginPath(); ctx.arc(map.cx, map.cy, map.radius * scale, 0, Math.PI * 2); ctx.strokeStyle = 'rgba(101,140,157,.22)'; ctx.stroke(); });
      for (let bearing = 0; bearing < 360; bearing += 45) {
        const angle = bearing * Math.PI / 180;
        ctx.beginPath(); ctx.moveTo(map.cx, map.cy); ctx.lineTo(map.cx + Math.sin(angle) * map.radius, map.cy - Math.cos(angle) * map.radius); ctx.strokeStyle = 'rgba(101,140,157,.18)'; ctx.stroke();
      }
      ctx.fillStyle = '#a9bdc5'; ctx.font = '9px DM Mono, Consolas, monospace'; ctx.textAlign = 'center'; ctx.fillText(map.hemisphere, map.cx, map.cy + map.radius + 13);
    }
    const points = data.coordinates || [];
    for (const point of points) {
      const [longitude, latitude, probability] = point.map(Number);
      if (!Number.isFinite(longitude) || !Number.isFinite(latitude) || !Number.isFinite(probability)) continue;
      const map = maps.find((item) => latitude * item.sign >= 45);
      if (!map) continue;
      const normalized = Math.min(1, Math.max(0, (90 - Math.abs(latitude)) / 45));
      const bearing = longitude * Math.PI / 180;
      const radius = normalized * map.radius;
      const x = map.cx + Math.sin(bearing) * radius;
      const y = map.cy - Math.cos(bearing) * radius * map.sign;
      const p = Math.max(0, Math.min(100, probability));
      const color = p >= 55 ? `rgba(255,194,91,${0.3 + p / 150})` : p >= 25 ? `rgba(66,218,153,${0.25 + p / 145})` : `rgba(67,166,220,${0.18 + p / 180})`;
      ctx.beginPath(); ctx.arc(x, y, 1.1 + p / 35, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill();
    }
    if (message) {
      const valid = data.forecast_time ? `NOAA OVATION · FORECAST ${formatTime(data.forecast_time, true)}` : 'NOAA OVATION FORECAST';
      message.textContent = data.status === 'ERROR' ? `FORECAST UNAVAILABLE · ${data.error || 'source error'}` : points.length ? `${valid} · ACTUAL MODEL POINTS` : 'NO AURORA PROBABILITY POINTS IN THIS PRODUCT';
    }
  }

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
      if (label) label.textContent = data.observation_time ? `Observed ${formatTime(data.observation_time, true)}` : 'Observation timestamp unavailable';
      image.onload = () => { image.hidden = false; if (loading) loading.hidden = true; };
      image.onerror = () => { if (loading) { loading.hidden = false; loading.textContent = 'NASA SDO image could not be loaded.'; } };
      image.src = `${data.image_url}${force ? `?refresh=${Date.now()}` : ''}`;
    } catch (error) {
      if (label) label.textContent = 'Source unavailable';
      if (loading) { loading.hidden = false; loading.textContent = String(error.message || error); }
    }
  }

  function updatePage(data) {
    latestData = data;
    updateMeasurements(data);
    updateConnectionStatus(data);
    renderRegions(data.regions);
    renderCharts(data);
    renderEvents(data.events || []);
    renderCmes(data);
    drawAurora(data.aurora);
    $('#events-updated') && ($('#events-updated').textContent = formatTime(data.updated_at));
    const page = $('#section-content')?.dataset.page;
    if (page === 'events') renderEvents(data.events || []);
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
    if (dashboardValue) dashboardValue.textContent = formatted ? `Kp ${formatted} · ${formatTime(forecast.valid_from)}–${formatTime(forecast.valid_to)}` : running ? 'Training Kp model…' : activated ? 'Forecast unavailable' : 'Model not trained';
    const dashboardMessage = $('#dashboard-prediction-message');
    if (dashboardMessage) dashboardMessage.textContent = running ? (training.message || 'Training is running in the background.') : activated ? 'Experimental 3-hour estimate from the validated Kp model.' : 'Open Predictions to train and validate the model.';
    const dashboardModelState = $('#dashboard-model-state');
    if (dashboardModelState) dashboardModelState.textContent = modelLabel;
    const dashboardMae = $('#dashboard-model-mae');
    if (dashboardMae) dashboardMae.textContent = model?.validation_mae == null ? '—' : Number(model.validation_mae).toFixed(3);

    if (!$('#prediction-page')) return;
    $('#prediction-title').textContent = activated ? 'Kp model trained and activated' : running ? 'Training the Kp model' : 'Train the Kp forecast model';
    $('#prediction-message').textContent = data.message || 'The model must beat a persistence baseline on later, held-out dates before it is activated.';
    $('#prediction-model-state').textContent = modelLabel;
    $('#prediction-forecast-state').textContent = formatted ? 'AVAILABLE' : 'UNAVAILABLE';
    $('#prediction-result').hidden = !formatted;
    if (formatted) {
      $('#prediction-value').textContent = formatted;
      $('#prediction-valid-at').textContent = `Interval ${formatTime(forecast.valid_from)}–${formatTime(forecast.valid_to)} · latest Kp index ${formatTime(forecast.input_observed_at, true)}`;
    }
    const metrics = $('#prediction-metrics');
    metrics.hidden = !model?.validation_mae;
    if (!metrics.hidden) {
      $('#prediction-mae').textContent = Number(model.validation_mae).toFixed(3);
      $('#prediction-baseline').textContent = Number(model.persistence_baseline_mae).toFixed(3);
      $('#prediction-samples').textContent = Number(model.validation_examples || 0).toLocaleString();
    }
    $('#training-progress').textContent = running ? (training.message || 'Training in the background…') : training.status === 'NOT_ACTIVATED' ? (training.message || 'Validation failed; model was not activated.') : '';
    const button = $('#train-model-button');
    if (button) {
      button.disabled = running;
      button.textContent = running ? 'Training…' : activated ? 'Retrain and activate Kp model' : 'Train & activate Kp model';
    }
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
      $('#training-progress') && ($('#training-progress').textContent = `Training status could not be read: ${error.message}`);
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
      if (appStatus) { appStatus.querySelector('span').textContent = 'BACKEND ERROR'; appStatus.classList.add('state-degraded'); }
      const state = $('#refresh-state');
      if (state) state.textContent = `Backend data request failed: ${error.message}`;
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
      const response = await fetch('/api/predictions/train', { method: 'POST', cache: 'no-store' });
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
    $$('.filter-chip').forEach((item) => { const active = item === chip; item.classList.toggle('is-active', active); item.setAttribute('aria-pressed', String(active)); });
    if (latestData) renderEvents(latestData.events || []);
  }));

  $$('.view-tab').forEach((tab) => tab.addEventListener('click', () => {
    const showSpace = tab.dataset.view === 'space';
    $$('.view-tab').forEach((item) => { const active = item === tab; item.classList.toggle('is-selected', active); item.setAttribute('aria-pressed', String(active)); });
    const space = $('#space-view'); const observation = $('#observation-view');
    if (space) space.hidden = !showSpace;
    if (observation) observation.hidden = showSpace;
    document.dispatchEvent(new CustomEvent('solaris:view-mode', { detail: { mode: showSpace ? 'space' : 'observation' } }));
    if (!showSpace) loadObservation();
    else window.dispatchEvent(new Event('resize'));
  }));
  $('#refresh-observation')?.addEventListener('click', () => loadObservation(true));
  $('#observation-fullscreen')?.addEventListener('click', async () => {
    const frame = $('.observation-frame');
    try { if (document.fullscreenElement === frame) await document.exitFullscreen(); else await frame.requestFullscreen(); }
    catch { $('#observation-time').textContent = 'Fullscreen unavailable in this browser'; }
  });

  const fullscreenButton = $('#fullscreen-button');
  fullscreenButton?.addEventListener('click', async () => {
    try { if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); }
    catch { fullscreenButton.title = 'Fullscreen is unavailable in this browser'; }
  });
  document.addEventListener('fullscreenchange', () => {
    if (!fullscreenButton) return;
    const active = Boolean(document.fullscreenElement);
    fullscreenButton.setAttribute('aria-label', active ? 'Exit fullscreen' : 'Enter fullscreen');
    fullscreenButton.title = active ? 'Exit fullscreen' : 'Fullscreen';
    charts.forEach((chart) => chart.resize());
  });

  const auroraCanvas = $('#aurora-canvas');
  if (auroraCanvas) new ResizeObserver(() => latestData && drawAurora(latestData.aurora)).observe(auroraCanvas.parentElement);
  fetchDashboard();
  window.setInterval(() => fetchDashboard(false), 75000);
})();
