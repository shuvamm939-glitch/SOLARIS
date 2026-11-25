// 2D Leaflet Ground Track Map synchronized with ISS SGP4 position.

function splitAntimeridianSegments(points) {
  const segments = [];
  let current = [];
  for (const pt of points) {
    if (current.length) {
      const prevLon = current[current.length - 1][1];
      if (Math.abs(pt.longitude - prevLon) > 180) {
        if (current.length >= 2) segments.push(current);
        current = [];
      }
    }
    current.push([pt.latitude, pt.longitude]);
  }
  if (current.length >= 2) segments.push(current);
  return segments;
}

export function createIssMap(containerId, { errorEl, statusEl } = {}) {
  const L = window.L;
  const container = document.getElementById(containerId);
  if (!L || !container) {
    if (errorEl) errorEl.hidden = false;
    if (statusEl) { statusEl.textContent = 'UNAVAILABLE'; statusEl.dataset.status = 'UNAVAILABLE'; }
    return null;
  }

  const map = L.map(container, {
    center: [15, 10],
    zoom: 2,
    minZoom: 1,
    maxZoom: 10,
    worldCopyJump: true,
    zoomControl: false,
  });

  // Tile attribution: © OpenStreetMap contributors (https://operations.osmfoundation.org/policies/tiles/)
  const tileLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; OpenStreetMap contributors',
    maxZoom: 19,
  });

  let tileErrors = 0;
  tileLayer.on('tileerror', () => {
    tileErrors += 1;
    if (tileErrors >= 4 && errorEl) {
      errorEl.hidden = false;
      if (statusEl) { statusEl.textContent = 'DELAYED'; statusEl.dataset.status = 'DELAYED'; }
    }
  });
  tileLayer.on('load', () => {
    tileErrors = 0;
    if (errorEl) errorEl.hidden = true;
    if (statusEl) { statusEl.textContent = 'CONNECTED'; statusEl.dataset.status = 'CONNECTED'; }
  });
  tileLayer.addTo(map);

  const pastGroup = L.layerGroup().addTo(map);
  const futureGroup = L.layerGroup().addTo(map);

  const issIcon = L.divIcon({
    className: 'iss-map-marker-wrap',
    html: '<div class="iss-marker-icon" title="International Space Station"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M13 7 9 3 5 7l4 4"/><path d="m17 11 4 4-4 4-4-4"/><path d="m8 12 4 4 6-6-4-4Z"/></svg></div>',
    iconSize: [28, 28],
    iconAnchor: [14, 14],
  });

  const issMarker = L.marker([0, 0], { icon: issIcon }).addTo(map);
  let observerMarker = null;
  let followIss = true;

  function updatePosition(pos) {
    if (!pos) return;
    issMarker.setLatLng([pos.latitude, pos.longitude]);
    issMarker.bindTooltip(
      `ISS · ${pos.latitude.toFixed(2)}°, ${pos.longitude.toFixed(2)}° · ${pos.altitude_km.toFixed(1)} km`,
      { direction: 'top', offset: [0, -14] },
    );
    if (followIss) {
      map.panTo([pos.latitude, pos.longitude], { animate: false });
    }
  }

  function updateTracks(points) {
    pastGroup.clearLayers();
    futureGroup.clearLayers();
    if (!Array.isArray(points) || points.length < 2) return;

    const pastPts = points.filter((p) => p.segment === 'past');
    const futurePts = points.filter((p) => p.segment !== 'past');
    if (pastPts.length && futurePts.length) futurePts.unshift(pastPts[pastPts.length - 1]);

    for (const seg of splitAntimeridianSegments(pastPts)) {
      L.polyline(seg, { color: '#ff9f0a', weight: 2.5, opacity: 0.85 }).addTo(pastGroup);
    }
    for (const seg of splitAntimeridianSegments(futurePts)) {
      L.polyline(seg, { color: '#0a84ff', weight: 2.5, dashArray: '6 6', opacity: 0.9 }).addTo(futureGroup);
    }
  }

  function setObserver(lat, lon) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    if (observerMarker) {
      observerMarker.setLatLng([lat, lon]);
    } else {
      observerMarker = L.circleMarker([lat, lon], {
        radius: 6,
        color: '#30d158',
        fillColor: '#30d158',
        fillOpacity: 0.85,
        weight: 2,
      }).addTo(map);
    }
    observerMarker.bindTooltip(`Observer: ${lat.toFixed(2)}°, ${lon.toFixed(2)}°`);
  }

  function setFollow(enabled) {
    followIss = Boolean(enabled);
    if (followIss) {
      const ll = issMarker.getLatLng();
      map.setView(ll, Math.max(map.getZoom(), 3));
    }
  }

  function resetView() {
    followIss = false;
    map.setView([15, 10], 2);
  }

  const resizeObs = new ResizeObserver(() => map.invalidateSize());
  resizeObs.observe(container);

  return {
    updatePosition,
    updateTracks,
    setObserver,
    setFollow,
    resetView,
    zoomIn: () => map.zoomIn(),
    zoomOut: () => map.zoomOut(),
    destroy() {
      resizeObs.disconnect();
      map.remove();
    },
  };
}
