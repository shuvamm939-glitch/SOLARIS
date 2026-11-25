import { createIssEarth } from './iss-earth.js?v=iss-v1';
import { createIssMap } from './iss-map.js?v=iss-v2';
import { createIssCamera } from './iss-camera.js?v=iss-v4';
import { createIssCharts } from './iss-charts.js?v=iss-v1';

const root = document.getElementById('iss-tracker-root');
if (root) {
  initializeIssTracker();
}

function initializeIssTracker() {
  const earth = createIssEarth(
    document.getElementById('iss-earth-canvas'),
    document.getElementById('iss-earth-stage'),
    document.getElementById('iss-3d-status'),
    document.getElementById('iss-webgl-fallback'),
  );
  const mapCtrl = createIssMap('iss-leaflet-map', {
    errorEl: document.getElementById('iss-map-error'),
    statusEl: document.getElementById('iss-map-status'),
  });
  const cameraCtrl = createIssCamera();
  const chartsCtrl = createIssCharts();

  let satrec = null;
  let gpBundle = null;
  let prevPosition = null;
  let latestPasses = [];
  let propTimer = null;
  let elementsTimer = null;

  const utcClock = document.getElementById('iss-utc-clock');
  const statusPill = document.getElementById('iss-status-pill');

  function setStatusPill(status) {
    if (!statusPill) return;
    const norm = String(status || 'UNAVAILABLE').toUpperCase();
    statusPill.textContent = norm;
    statusPill.dataset.status = norm;
  }

  function formatUtc(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    return Number.isFinite(d.getTime()) ? `${d.toISOString().slice(0, 19).replace('T', ' ')} UTC` : String(iso);
  }

  function bearingDegrees(lat1, lon1, lat2, lon2) {
    const toRad = (deg) => (deg * Math.PI) / 180;
    const phi1 = toRad(lat1);
    const phi2 = toRad(lat2);
    const dLon = toRad(lon2 - lon1);
    const y = Math.sin(dLon) * Math.cos(phi2);
    const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLon);
    return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  }

  function compassLabel(deg) {
    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    return dirs[Math.round(deg / 45) % 8];
  }

  function sunDirectionEci(date) {
    const jd = date.getTime() / 86400000 + 2440587.5;
    const n = jd - 2451545.0;
    const meanLon = ((280.460 + 0.9856474 * n) * Math.PI) / 180;
    const meanAnom = ((357.528 + 0.9856003 * n) * Math.PI) / 180;
    const ecl = meanLon + (1.915 * Math.PI / 180) * Math.sin(meanAnom) + (0.020 * Math.PI / 180) * Math.sin(2 * meanAnom);
    const obliq = ((23.439 - 0.0000004 * n) * Math.PI) / 180;
    return [Math.cos(ecl), Math.cos(obliq) * Math.sin(ecl), Math.sin(obliq) * Math.sin(ecl)];
  }

  function isSunlitEci(posEci, date) {
    const s = sunDirectionEci(date);
    const dot = posEci.x * s[0] + posEci.y * s[1] + posEci.z * s[2];
    if (dot > 0) return true;
    const perpSq = posEci.x ** 2 + posEci.y ** 2 + posEci.z ** 2 - dot ** 2;
    return perpSq > 6378.137 ** 2;
  }

  function propagateLocal(now = new Date()) {
    if (utcClock) utcClock.textContent = `${now.toISOString().slice(11, 19)} UTC`;
    const satLib = window.satellite;
    if (!satrec || !satLib) return null;

    const pv = satLib.propagate(satrec, now);
    if (!pv.position || !pv.velocity) return null;

    const gmst = satLib.gstime(now);
    const gd = satLib.eciToGeodetic(pv.position, gmst);
    const lat = satLib.degreesLat(gd.latitude);
    const lon = satLib.degreesLong(gd.longitude);
    const altKm = gd.height;
    const velKms = Math.hypot(pv.velocity.x, pv.velocity.y, pv.velocity.z);
    const sunlit = isSunlitEci(pv.position, now);

    return {
      timestamp: now.toISOString(),
      latitude: lat,
      longitude: lon,
      altitude_km: altKm,
      velocity_kms: velKms,
      sunlit,
    };
  }

  function applyPosition(pos) {
    if (!pos) return;
    document.getElementById('iss-val-lat').textContent = pos.latitude.toFixed(3);
    document.getElementById('iss-lat-hemi').textContent = pos.latitude >= 0 ? 'North' : 'South';
    document.getElementById('iss-val-lon').textContent = pos.longitude.toFixed(3);
    document.getElementById('iss-lon-hemi').textContent = pos.longitude >= 0 ? 'East' : 'West';
    document.getElementById('iss-val-alt').textContent = pos.altitude_km.toFixed(2);
    document.getElementById('iss-val-vel').textContent = pos.velocity_kms.toFixed(3);
    document.getElementById('iss-vel-kmh').textContent = `${Math.round(pos.velocity_kms * 3600).toLocaleString()} km/h`;

    document.getElementById('iss-hud-coords').textContent = `${pos.latitude.toFixed(2)}°, ${pos.longitude.toFixed(2)}°`;
    document.getElementById('iss-hud-alt').textContent = `${pos.altitude_km.toFixed(1)} km`;
    document.getElementById('iss-hud-vel').textContent = `${pos.velocity_kms.toFixed(2)} km/s`;
    document.getElementById('iss-hud-sunlit').textContent = pos.sunlit ? 'Sunlit' : 'In Earth Shadow';
    document.getElementById('iss-calc-timestamp').textContent = `SGP4 propagated at ${pos.timestamp.slice(11, 19)} UTC`;

    if (prevPosition) {
      const brg = bearingDegrees(prevPosition.latitude, prevPosition.longitude, pos.latitude, pos.longitude);
      document.getElementById('iss-map-coords').textContent = `Heading: ${Math.round(brg)}° (${compassLabel(brg)}) · ${pos.latitude.toFixed(2)}°, ${pos.longitude.toFixed(2)}°`;
    }
    prevPosition = pos;

    earth?.updatePosition(pos);
    mapCtrl?.updatePosition(pos);
  }

  function applyElementsBundle(bundle) {
    gpBundle = bundle;
    setStatusPill(bundle.status || 'UNAVAILABLE');
    document.getElementById('iss-last-updated').textContent = formatUtc(bundle.retrieved_at);

    const freshnessTag = document.getElementById('iss-epoch-freshness');
    if (freshnessTag) {
      freshnessTag.textContent = bundle.stale ? 'DELAYED' : (bundle.status || 'CONNECTED');
      freshnessTag.dataset.status = bundle.stale ? 'DELAYED' : (bundle.status || 'CONNECTED');
    }
    const staleWarn = document.getElementById('iss-stale-warning');
    if (staleWarn) staleWarn.hidden = !bundle.stale;

    const p = bundle.parameters;
    if (p) {
      document.getElementById('iss-val-period').textContent = Number(p.orbital_period_min).toFixed(2);
      document.getElementById('iss-val-inc').textContent = Number(p.inclination_deg).toFixed(2);
      document.getElementById('iss-val-rev').textContent = p.rev_number ? `Rev ${p.rev_number}` : 'Rev —';
      document.getElementById('iss-val-epoch').textContent = formatUtc(p.epoch);
      document.getElementById('iss-apogee-perigee').textContent = `${p.perigee_km}–${p.apogee_km} km`;
    }
    if (bundle.epoch_age_hours != null) {
      document.getElementById('iss-epoch-age').textContent = `Epoch age ${bundle.epoch_age_hours} h`;
    }

    if (bundle.tle?.line1 && bundle.tle?.line2 && window.satellite) {
      satrec = window.satellite.twoline2satrec(bundle.tle.line1, bundle.tle.line2);
      const localPos = propagateLocal(new Date());
      if (localPos) applyPosition(localPos);
    }
  }

  async function refreshOrbitAndTelemetry(force = false) {
    const refreshBtn = document.getElementById('iss-refresh-btn');
    if (refreshBtn) refreshBtn.disabled = true;
    try {
      const [elemResp, trajResp] = await Promise.all([
        fetch(`/api/iss/elements${force ? '?refresh=1' : ''}`, { cache: 'no-store' }),
        fetch('/api/iss/trajectory?past=45&future=55&step=60', { cache: 'no-store' }),
      ]);
      const elemData = await elemResp.json();
      applyElementsBundle(elemData);

      const trajData = await trajResp.json();
      const points = trajData.points || [];
      if (points.length) {
        earth?.updateTrajectory(points);
        mapCtrl?.updateTracks(points);
        chartsCtrl.updateTrajectoryCharts(points);
      } else {
        chartsCtrl.updateTrajectoryCharts([]);
      }
    } catch (err) {
      console.error('ISS orbital refresh failed', err);
      setStatusPill('ERROR');
    } finally {
      if (refreshBtn) refreshBtn.disabled = false;
    }
  }

  async function loadPasses() {
    const latInput = document.getElementById('iss-obs-lat');
    const lonInput = document.getElementById('iss-obs-lon');
    const tbody = document.getElementById('iss-passes-rows');
    const statusTag = document.getElementById('iss-passes-status');
    const countEl = document.getElementById('iss-passes-count');
    const lat = Number(latInput?.value);
    const lon = Number(lonInput?.value);

    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      if (statusTag) { statusTag.textContent = 'ERROR'; statusTag.dataset.status = 'ERROR'; }
      return;
    }

    mapCtrl?.setObserver(lat, lon);
    if (statusTag) { statusTag.textContent = 'CALCULATING'; statusTag.dataset.status = 'CACHED'; }

    try {
      const resp = await fetch(`/api/iss/passes?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}&hours=48&min_el=10`, { cache: 'no-store' });
      const data = await resp.json();
      latestPasses = data.passes || [];
      if (statusTag) { statusTag.textContent = data.status || 'CONNECTED'; statusTag.dataset.status = data.status || 'CONNECTED'; }
      if (countEl) countEl.textContent = `${latestPasses.length} passes in 48h`;

      tbody?.replaceChildren();
      if (!latestPasses.length) {
        const tr = document.createElement('tr');
        tr.innerHTML = `<td colspan="6"><div class="table-empty"><strong>${data.error || 'No passes ≥10° elevation in the next 48 hours'}</strong></div></td>`;
        tbody?.append(tr);
        chartsCtrl.updatePassChart(null);
        return;
      }

      latestPasses.forEach((p, idx) => {
        const tr = document.createElement('tr');
        tr.className = `iss-pass-row${idx === 0 ? ' is-selected' : ''}`;
        const riseD = new Date(p.rise_time);
        const setD = new Date(p.set_time);
        const mins = Math.floor(p.duration_sec / 60);
        const secs = p.duration_sec % 60;
        const visBadge = p.naked_eye_visible
          ? '<span class="event-severity severity-noaa" style="color:#6ee790;border-color:rgba(48,209,88,.4);background:rgba(48,209,88,.12);">Visible (Naked-Eye)</span>'
          : `<span class="event-severity">${p.visibility}</span>`;

        tr.innerHTML = `
          <td class="event-time">${riseD.toISOString().slice(5, 19).replace('T', ' ')} UTC<br><small style="color:var(--text-muted)">Local ${riseD.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</small></td>
          <td class="mono"><strong>${p.max_elevation_deg}°</strong></td>
          <td class="event-time">${setD.toISOString().slice(11, 19)} UTC<br><small style="color:var(--text-muted)">Local ${setD.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</small></td>
          <td class="mono">${mins}m ${String(secs).padStart(2, '0')}s</td>
          <td class="mono">${p.rise_direction} → ${p.set_direction}</td>
          <td title="${p.visibility_detail}">${visBadge}</td>
        `;
        tr.addEventListener('click', () => {
          tbody.querySelectorAll('.iss-pass-row').forEach((r) => r.classList.remove('is-selected'));
          tr.classList.add('is-selected');
          chartsCtrl.updatePassChart(p);
        });
        tbody?.append(tr);
      });

      chartsCtrl.updatePassChart(latestPasses[0]);
    } catch (err) {
      if (statusTag) { statusTag.textContent = 'ERROR'; statusTag.dataset.status = 'ERROR'; }
      console.error('ISS pass prediction failed', err);
    }
  }

  // Bind UI interactions
  document.getElementById('iss-refresh-btn')?.addEventListener('click', () => {
    void refreshOrbitAndTelemetry(true);
    void cameraCtrl.load(true);
  });
  document.getElementById('iss-page-fullscreen')?.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch { /* ignore */ }
  });

  const follow3dBtn = document.getElementById('iss-follow-3d');
  follow3dBtn?.addEventListener('click', () => {
    const next = follow3dBtn.getAttribute('aria-pressed') !== 'true';
    follow3dBtn.setAttribute('aria-pressed', String(next));
    follow3dBtn.textContent = `Follow ISS: ${next ? 'On' : 'Off'}`;
    earth?.setFollow(next);
  });
  document.getElementById('iss-reset-3d')?.addEventListener('click', () => {
    if (follow3dBtn) { follow3dBtn.setAttribute('aria-pressed', 'false'); follow3dBtn.textContent = 'Follow ISS: Off'; }
    earth?.resetCamera();
  });
  document.getElementById('iss-fullscreen-3d')?.addEventListener('click', async () => {
    const stage = document.getElementById('iss-earth-stage');
    if (!stage) return;
    try {
      if (document.fullscreenElement === stage) await document.exitFullscreen();
      else await stage.requestFullscreen();
      window.setTimeout(() => earth?.resize(), 80);
    } catch { /* ignore */ }
  });

  const followMapBtn = document.getElementById('iss-map-follow');
  followMapBtn?.addEventListener('click', () => {
    const next = followMapBtn.getAttribute('aria-pressed') !== 'true';
    followMapBtn.setAttribute('aria-pressed', String(next));
    followMapBtn.classList.toggle('btn-primary', next);
    mapCtrl?.setFollow(next);
  });
  document.getElementById('iss-map-reset')?.addEventListener('click', () => {
    if (followMapBtn) { followMapBtn.setAttribute('aria-pressed', 'false'); followMapBtn.classList.remove('btn-primary'); }
    mapCtrl?.resetView();
  });
  document.getElementById('iss-map-zoom-in')?.addEventListener('click', () => mapCtrl?.zoomIn());
  document.getElementById('iss-map-zoom-out')?.addEventListener('click', () => mapCtrl?.zoomOut());

  document.getElementById('iss-city-preset')?.addEventListener('change', (e) => {
    const val = e.target.value;
    if (!val) return;
    const [lat, lon] = val.split(',');
    document.getElementById('iss-obs-lat').value = lat;
    document.getElementById('iss-obs-lon').value = lon;
    void loadPasses();
  });
  document.getElementById('iss-compute-passes')?.addEventListener('click', () => void loadPasses());
  document.getElementById('iss-geolocate-btn')?.addEventListener('click', () => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition((pos) => {
      document.getElementById('iss-obs-lat').value = pos.coords.latitude.toFixed(4);
      document.getElementById('iss-obs-lon').value = pos.coords.longitude.toFixed(4);
      void loadPasses();
    });
  });

  // Initial load + local 1-second SGP4 propagation loop + 30-min element refresh
  void refreshOrbitAndTelemetry(false).then(() => loadPasses());
  void cameraCtrl.load(false);
  propTimer = window.setInterval(() => {
    const pos = propagateLocal(new Date());
    if (pos) applyPosition(pos);
  }, 1000);
  elementsTimer = window.setInterval(() => void refreshOrbitAndTelemetry(false), 1800000);

  window.addEventListener('pagehide', () => {
    window.clearInterval(propTimer);
    window.clearInterval(elementsTimer);
    earth?.destroy();
    mapCtrl?.destroy();
    chartsCtrl.destroy();
  });
}
