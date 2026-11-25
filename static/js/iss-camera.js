// SOLARIS Native ISS Orbital Camera Player Controller.

export function createIssCamera() {
  const select = document.getElementById('iss-camera-select');
  const iframe = document.getElementById('iss-camera-iframe');
  const fallback = document.getElementById('iss-camera-fallback');
  const fallbackTitle = document.getElementById('iss-camera-fallback-title');
  const fallbackMsg = document.getElementById('iss-camera-fallback-msg');
  const statusEl = document.getElementById('iss-cam-status');
  const providerEl = document.getElementById('iss-cam-provider');
  const noteEl = document.getElementById('iss-cam-note');
  const videoWrap = document.getElementById('iss-video-wrap');
  const shield = document.getElementById('iss-video-shield');
  const pausedMask = document.getElementById('iss-video-paused-mask');
  const hudLive = document.getElementById('iss-cam-hud-live');
  const hudTag = document.getElementById('iss-cam-hud-tag');
  const audioTag = document.getElementById('iss-cam-audio-tag');
  const muteBtn = document.getElementById('iss-cam-mute');

  let cameras = [];
  let muted = true;
  let paused = false;

  function sendPlayerCommand(func) {
    if (!iframe || !iframe.contentWindow) return;
    try {
      iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func, args: [] }), '*');
    } catch { /* ignore cross-origin command limitations */ }
  }

  function setStatus(status) {
    if (!statusEl) return;
    statusEl.textContent = status;
    statusEl.dataset.status = status;
  }

  function syncAudioUi() {
    if (muteBtn) {
      muteBtn.setAttribute('aria-pressed', String(muted));
      muteBtn.textContent = muted ? 'Unmute' : 'Mute';
    }
    if (audioTag) audioTag.textContent = muted ? 'AUDIO MUTED' : 'AUDIO LIVE';
  }

  function setPausedState(nextPaused) {
    paused = Boolean(nextPaused);
    if (pausedMask) pausedMask.hidden = !paused;
    if (hudLive) {
      hudLive.classList.toggle('is-paused', paused);
      hudLive.classList.toggle('is-live', !paused);
      hudLive.innerHTML = paused
        ? '<span class="iss-hud-dot" aria-hidden="true"></span>PAUSED'
        : '<span class="iss-hud-dot" aria-hidden="true"></span>LIVE';
    }
  }

  function playStream() {
    sendPlayerCommand('playVideo');
    setPausedState(false);
  }

  function pauseStream() {
    sendPlayerCommand('pauseVideo');
    setPausedState(true);
  }

  function selectCamera(camId) {
    const cam = cameras.find((c) => c.id === camId) || cameras[0];
    if (!cam) {
      if (iframe) iframe.hidden = true;
      if (shield) shield.hidden = true;
      if (pausedMask) pausedMask.hidden = true;
      if (fallback) fallback.hidden = false;
      if (fallbackTitle) fallbackTitle.textContent = 'Orbital downlink unavailable';
      if (fallbackMsg) fallbackMsg.textContent = 'No active ISS orbital camera feed was returned.';
      setStatus('UNAVAILABLE');
      return;
    }

    if (providerEl) providerEl.textContent = cam.provider || 'SOLARIS Live Orbital Downlink';
    if (noteEl && cam.note) noteEl.textContent = cam.note;
    if (hudTag) hudTag.textContent = cam.hud_tag || 'ISS LIVE';

    if (cam.embed_url && iframe) {
      const originParam = `&origin=${encodeURIComponent(window.location.origin)}`;
      iframe.src = cam.embed_url.includes('origin=') ? cam.embed_url : `${cam.embed_url}${originParam}`;
      iframe.hidden = false;
      if (shield) shield.hidden = false;
      if (fallback) fallback.hidden = true;
      setPausedState(false);
      muted = true;
      syncAudioUi();
      setStatus(cam.status || 'CONNECTED');
    } else {
      if (iframe) iframe.hidden = true;
      if (shield) shield.hidden = true;
      if (fallback) fallback.hidden = false;
      setStatus('UNAVAILABLE');
    }
  }

  async function load(force = false) {
    setStatus('CHECKING');
    try {
      const resp = await fetch(`/api/iss/cameras${force ? '?refresh=1' : ''}`, { cache: 'no-store' });
      if (!resp.ok) throw new Error(`Camera API failed (${resp.status})`);
      const data = await resp.json();
      cameras = data.cameras || [];
      if (select) {
        select.replaceChildren();
        if (!cameras.length) {
          const opt = document.createElement('option');
          opt.value = '';
          opt.textContent = 'No active downlink feeds available';
          select.append(opt);
        } else {
          for (const cam of cameras) {
            const opt = document.createElement('option');
            opt.value = cam.id;
            opt.textContent = cam.label || cam.title;
            select.append(opt);
          }
        }
      }
      if (!cameras.length) {
        if (fallbackTitle) fallbackTitle.textContent = 'Orbital downlink unavailable';
        if (fallbackMsg) fallbackMsg.textContent = data.error || 'Could not establish an active ISS live downlink.';
        setStatus(data.status || 'UNAVAILABLE');
        return;
      }
      selectCamera(cameras[0].id);
    } catch (err) {
      if (iframe) iframe.hidden = true;
      if (shield) shield.hidden = true;
      if (fallback) fallback.hidden = false;
      if (fallbackTitle) fallbackTitle.textContent = 'Orbital camera connection failed';
      if (fallbackMsg) fallbackMsg.textContent = String(err.message || err);
      setStatus('ERROR');
    }
  }

  iframe?.addEventListener('load', () => {
    try {
      iframe.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 1 }), '*');
      if (!muted) sendPlayerCommand('unMute');
      else sendPlayerCommand('mute');
    } catch { /* ignore */ }
  });

  select?.addEventListener('change', () => selectCamera(select.value));
  shield?.addEventListener('click', () => (paused ? playStream() : pauseStream()));
  pausedMask?.addEventListener('click', playStream);
  document.getElementById('iss-cam-play')?.addEventListener('click', playStream);
  document.getElementById('iss-cam-pause')?.addEventListener('click', pauseStream);
  muteBtn?.addEventListener('click', () => {
    muted = !muted;
    sendPlayerCommand(muted ? 'mute' : 'unMute');
    syncAudioUi();
  });
  document.getElementById('iss-cam-fullscreen')?.addEventListener('click', async () => {
    if (!videoWrap) return;
    try {
      if (document.fullscreenElement === videoWrap) await document.exitFullscreen();
      else await videoWrap.requestFullscreen();
    } catch { /* ignore fullscreen block */ }
  });

  syncAudioUi();
  return { load };
}
