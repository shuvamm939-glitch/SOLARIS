// Chart.js analytical charts for ISS altitude, velocity, ground track, and pass elevation.

export function createIssCharts() {
  const Chart = window.Chart;
  const instances = new Map();
  const font = { family: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Inter', sans-serif", size: 12 };

  function baseOptions(xTitle, yTitle, extra = {}) {
    return {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 180 },
      interaction: { intersect: false, mode: 'index' },
      plugins: {
        legend: {
          display: Boolean(extra.showLegend),
          labels: { color: '#a1a1a6', font },
        },
        tooltip: {
          backgroundColor: '#242426',
          borderColor: '#424248',
          borderWidth: 1,
          titleColor: '#f5f5f7',
          bodyColor: '#a1a1a6',
          padding: 10,
          cornerRadius: 10,
        },
      },
      scales: {
        x: {
          ...(extra.x || {}),
          title: { display: Boolean(xTitle), text: xTitle, color: '#a1a1a6', font },
          grid: { color: 'rgba(255, 255, 255, 0.055)' },
          ticks: { color: '#77777d', maxTicksLimit: 9, font },
          border: { color: '#303034' },
        },
        y: {
          ...(extra.y || {}),
          title: { display: Boolean(yTitle), text: yTitle, color: '#a1a1a6', font },
          grid: { color: 'rgba(255, 255, 255, 0.065)' },
          ticks: { color: '#77777d', maxTicksLimit: 6, font },
          border: { color: '#303034' },
        },
      },
    };
  }

  function upsert(id, msgId, config, hasData, emptyText) {
    const canvas = document.getElementById(id);
    const msg = document.getElementById(msgId);
    if (!canvas || !Chart) return;
    if (!hasData) {
      if (msg) { msg.hidden = false; msg.textContent = emptyText || 'Data unavailable'; }
      if (instances.has(id)) { instances.get(id).destroy(); instances.delete(id); }
      return;
    }
    if (msg) msg.hidden = true;
    if (instances.has(id)) {
      const ch = instances.get(id);
      ch.data = config.data;
      ch.options = config.options;
      ch.update('none');
    } else {
      instances.set(id, new Chart(canvas, config));
    }
  }

  function updateTrajectoryCharts(points) {
    const valid = Array.isArray(points) && points.length >= 2;
    const labels = valid ? points.map((p) => p.timestamp.slice(11, 16) + ' UTC') : [];

    upsert('iss-altitude-chart', 'iss-altitude-chart-msg', {
      type: 'line',
      data: {
        labels,
        datasets: [{
          label: 'Altitude (km)',
          data: valid ? points.map((p) => p.altitude_km) : [],
          borderColor: '#5ac8fa',
          backgroundColor: 'rgba(90, 200, 250, 0.12)',
          fill: true,
          borderWidth: 2,
          pointRadius: 0,
          tension: 0.2,
        }],
      },
      options: baseOptions('UTC Time', 'Altitude (km)'),
    }, valid, 'SGP4 orbital elements required for altitude profile.');

    upsert('iss-velocity-chart', 'iss-velocity-chart-msg', {
      type: 'line',
      data: {
        labels,
        datasets: [{
          label: 'Orbital Velocity (km/s)',
          data: valid ? points.map((p) => p.velocity_kms) : [],
          borderColor: '#ff9f0a',
          backgroundColor: 'rgba(255, 159, 10, 0.12)',
          fill: true,
          borderWidth: 2,
          pointRadius: 0,
          tension: 0.2,
        }],
      },
      options: baseOptions('UTC Time', 'Velocity (km/s)'),
    }, valid, 'SGP4 orbital elements required for velocity profile.');

    const pastPts = valid ? points.filter((p) => p.segment === 'past').map((p) => ({ x: p.longitude, y: p.latitude })) : [];
    const predPts = valid ? points.filter((p) => p.segment !== 'past').map((p) => ({ x: p.longitude, y: p.latitude })) : [];
    upsert('iss-groundtrack-chart', 'iss-groundtrack-chart-msg', {
      type: 'scatter',
      data: {
        datasets: [
          { label: 'Past Ground Track', data: pastPts, borderColor: '#ff9f0a', backgroundColor: '#ff9f0a', pointRadius: 3 },
          { label: 'Predicted Ground Track', data: predPts, borderColor: '#0a84ff', backgroundColor: '#0a84ff', pointRadius: 3 },
        ],
      },
      options: baseOptions('Longitude (°)', 'Latitude (°)', {
        showLegend: true,
        x: { min: -180, max: 180 },
        y: { min: -65, max: 65 },
      }),
    }, valid, 'SGP4 orbital elements required for ground-track coordinates.');
  }

  function updatePassChart(passObj) {
    const profile = passObj?.elevation_profile || [];
    const valid = profile.length >= 2;
    const titleEl = document.getElementById('iss-pass-chart-title');
    if (titleEl && passObj) {
      titleEl.textContent = `Elevation Angle · Pass Max ${passObj.max_elevation_deg}° (${passObj.rise_time.slice(0, 16).replace('T', ' ')} UTC)`;
    }
    upsert('iss-pass-elevation-chart', 'iss-pass-elevation-chart-msg', {
      type: 'line',
      data: {
        labels: profile.map((p) => p.time.slice(11, 19) + ' UTC'),
        datasets: [{
          label: 'Elevation (°)',
          data: profile.map((p) => p.elevation_deg),
          borderColor: passObj?.naked_eye_visible ? '#30d158' : '#0a84ff',
          backgroundColor: passObj?.naked_eye_visible ? 'rgba(48, 209, 88, 0.14)' : 'rgba(10, 132, 255, 0.14)',
          fill: true,
          borderWidth: 2.2,
          pointRadius: 2,
          tension: 0.2,
        }],
      },
      options: baseOptions('UTC Time', 'Elevation (°)', { y: { min: 0, max: 90 } }),
    }, valid, 'Compute upcoming passes or select a pass row to plot its elevation profile.');
  }

  return {
    updateTrajectoryCharts,
    updatePassChart,
    destroy() {
      instances.forEach((ch) => ch.destroy());
      instances.clear();
    },
  };
}
