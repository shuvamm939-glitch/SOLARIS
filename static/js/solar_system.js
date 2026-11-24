import * as THREE from 'three';
import { OrbitControls } from 'three/addons/OrbitControls.js';

const canvas = document.querySelector('#solar-system-canvas');
if (canvas) initializeSolarSystem(canvas);

function initializeSolarSystem(canvas) {
  const stage = document.querySelector('#solar-stage');
  const engineBadge = document.querySelector('#engine-status');
  const fallback = document.querySelector('#webgl-fallback');
  const tooltip = document.querySelector('#planet-tooltip');
  const focusCard = document.querySelector('#planet-card');
  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const textureRoot = '/static/assets/textures/';
  const planetaryData = {
    Mercury: { radius: '2,439.7 km', distance: '57.9 million km', orbit: '88 Earth days', rotation: '58.6 Earth days', description: 'The smallest planet, with a heavily cratered rocky surface.' },
    Venus: { radius: '6,051.8 km', distance: '108.2 million km', orbit: '224.7 Earth days', rotation: '−243 Earth days', description: 'A rocky world beneath a dense carbon-dioxide atmosphere.' },
    Earth: { radius: '6,371 km', distance: '149.6 million km', orbit: '365.25 days', rotation: '23 h 56 min', description: 'Our ocean-covered home world, shown with surface and cloud maps.' },
    Moon: { radius: '1,737.4 km', distance: '384,400 km from Earth', orbit: '27.3 Earth days', rotation: '27.3 Earth days', description: 'Earth’s natural satellite; its orbital distance is displayed here.' },
    Mars: { radius: '3,389.5 km', distance: '227.9 million km', orbit: '687 Earth days', rotation: '24 h 37 min', description: 'A cold rocky planet with a thin atmosphere and iron-rich surface.' },
    Jupiter: { radius: '69,911 km', distance: '778.6 million km', orbit: '11.86 Earth years', rotation: '9 h 56 min', description: 'The largest planet, with broad atmospheric cloud bands.' },
    Saturn: { radius: '58,232 km', distance: '1.43 billion km', orbit: '29.45 Earth years', rotation: '10 h 42 min', description: 'A gas giant surrounded by a broad, icy ring system.' },
    Uranus: { radius: '25,362 km', distance: '2.87 billion km', orbit: '84 Earth years', rotation: '17 h 14 min retrograde', description: 'An ice giant rotating with an extreme axial tilt.' },
    Neptune: { radius: '24,622 km', distance: '4.50 billion km', orbit: '164.8 Earth years', rotation: '16 h 6 min', description: 'A distant ice giant with a dynamic blue atmosphere.' },
  };

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#05090e');
  scene.fog = new THREE.FogExp2('#05090e', 0.0025);
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 180);
  const initialCamera = new THREE.Vector3(0, 22, 37);
  camera.position.copy(initialCamera);
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  } catch (error) {
    console.error('SOLARIS could not create a WebGL renderer', error);
    if (fallback) fallback.hidden = false;
    if (engineBadge) { engineBadge.classList.add('is-error'); engineBadge.querySelector('span').textContent = 'WEBGL UNAVAILABLE'; }
    window.solarisRendererStatus = 'ERROR';
    document.querySelectorAll('[data-source-status="renderer"]').forEach((node) => { node.textContent = 'ERROR'; node.classList.add('status-error'); });
    return;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.8));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.setClearColor('#05090e', 1);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.055;
  controls.enablePan = false;
  controls.minDistance = 9;
  controls.maxDistance = 58;
  controls.rotateSpeed = 0.48;
  controls.zoomSpeed = 0.72;
  controls.target.set(0, 0, 0);

  scene.add(new THREE.AmbientLight(0x71879a, 0.7));
  const solarLight = new THREE.PointLight(0xffd5a1, 2600, 100, 1.7);
  solarLight.position.set(0, 0, 0);
  scene.add(solarLight);

  const textureLoader = new THREE.TextureLoader();
  textureLoader.setCrossOrigin('anonymous');
  const textures = new Map();
  const textureFailures = new Set();
  function texture(name) {
    if (!textures.has(name)) {
      const item = textureLoader.load(`${textureRoot}${name}`, undefined, undefined, () => {
        textureFailures.add(name);
        showTextureStatus();
      });
      if (name.endsWith('.jpg')) item.colorSpace = THREE.SRGBColorSpace;
      textures.set(name, item);
    }
    return textures.get(name);
  }

  const sun = new THREE.Mesh(
    new THREE.SphereGeometry(2.15, 80, 64),
    new THREE.MeshBasicMaterial({ map: texture('2k_sun.jpg'), color: 0xffd6a2, toneMapped: false }),
  );
  scene.add(sun);

  function makeGlowTexture() {
    const glowCanvas = document.createElement('canvas');
    glowCanvas.width = glowCanvas.height = 128;
    const context = glowCanvas.getContext('2d');
    const gradient = context.createRadialGradient(64, 64, 8, 64, 64, 64);
    gradient.addColorStop(0, 'rgba(255,244,206,0.72)');
    gradient.addColorStop(0.2, 'rgba(255,179,83,0.34)');
    gradient.addColorStop(0.52, 'rgba(255,112,41,0.12)');
    gradient.addColorStop(1, 'rgba(255,95,30,0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 128, 128);
    const glow = new THREE.CanvasTexture(glowCanvas);
    glow.colorSpace = THREE.SRGBColorSpace;
    return glow;
  }
  const sunGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: makeGlowTexture(), color: 0xffba67, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.72 }));
  sunGlow.scale.set(11.5, 11.5, 1);
  scene.add(sunGlow);

  const coronaMaterial = new THREE.LineBasicMaterial({ color: 0xff9e56, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending });
  const coronaGroup = new THREE.Group();
  for (let arc = 0; arc < 5; arc += 1) {
    const radius = 2.38 + arc * 0.16;
    const start = -0.55 + arc * 0.58;
    const end = start + 1.35 + (arc % 2) * 0.38;
    const points = [];
    for (let i = 0; i <= 60; i += 1) {
      const angle = start + (end - start) * i / 60;
      points.push(new THREE.Vector3(Math.cos(angle) * radius, Math.sin(angle) * radius * 0.72, Math.sin(angle * 2) * 0.18));
    }
    coronaGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), coronaMaterial));
  }
  scene.add(coronaGroup);

  const starCount = 1450;
  let seed = 82951;
  const random = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const starPositions = new Float32Array(starCount * 3);
  const starSizes = new Float32Array(starCount);
  for (let i = 0; i < starCount; i += 1) {
    const radius = 28 + random() * 74;
    const theta = random() * Math.PI * 2;
    const y = (random() * 2 - 1) * 47;
    starPositions[i * 3] = Math.cos(theta) * radius;
    starPositions[i * 3 + 1] = y;
    starPositions[i * 3 + 2] = Math.sin(theta) * radius;
    starSizes[i] = 0.35 + random() * 1.35;
  }
  const starGeometry = new THREE.BufferGeometry();
  starGeometry.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
  const stars = new THREE.Points(starGeometry, new THREE.PointsMaterial({ color: 0xb8d6e7, size: 0.065, transparent: true, opacity: 0.78, sizeAttenuation: true }));
  scene.add(stars);

  const bodies = [
    { name: 'Mercury', texture: '2k_mercury.jpg', radius: 0.20, distance: 4.2, speed: 0.22, rotation: 0.19, color: 0xb2a79d },
    { name: 'Venus', texture: '2k_venus_surface.jpg', radius: 0.32, distance: 5.7, speed: 0.16, rotation: -0.045, color: 0xd6b282, atmosphere: '2k_venus_atmosphere.jpg' },
    { name: 'Earth', texture: '2k_earth_daymap.jpg', radius: 0.39, distance: 7.3, speed: 0.125, rotation: 0.34, color: 0x5cbce8, clouds: '2k_earth_clouds.jpg', atmosphere: true, moon: true },
    { name: 'Mars', texture: '2k_mars.jpg', radius: 0.29, distance: 9.0, speed: 0.095, rotation: 0.31, color: 0xd97452 },
    { name: 'Jupiter', texture: '2k_jupiter.jpg', radius: 0.79, distance: 12.1, speed: 0.064, rotation: 0.78, color: 0xd9b695 },
    { name: 'Saturn', texture: '2k_saturn.jpg', radius: 0.68, distance: 15.1, speed: 0.049, rotation: 0.72, color: 0xd3bd91, rings: true },
    { name: 'Uranus', texture: '2k_uranus.jpg', radius: 0.48, distance: 18.0, speed: 0.037, rotation: -0.48, color: 0x8bd1d3 },
    { name: 'Neptune', texture: '2k_neptune.jpg', radius: 0.47, distance: 21.0, speed: 0.031, rotation: 0.5, color: 0x628ee0 },
  ];
  const planetObjects = [];
  const planetMeshes = [];
  const orbitMaterial = new THREE.LineBasicMaterial({ color: 0x58717f, transparent: true, opacity: 0.25 });

  function addOrbit(distance, color = 0x58717f, opacity = 0.23) {
    const points = [];
    for (let i = 0; i <= 240; i += 1) {
      const angle = i / 240 * Math.PI * 2;
      points.push(new THREE.Vector3(Math.cos(angle) * distance, 0, Math.sin(angle) * distance));
    }
    const material = color === 0x58717f ? orbitMaterial : new THREE.LineBasicMaterial({ color, transparent: true, opacity });
    const line = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(points), material);
    scene.add(line);
    return line;
  }

  const moonTexture = texture('2k_moon.jpg');
  for (const body of bodies) {
    addOrbit(body.distance, body.name === 'Earth' ? 0x5ba7c0 : 0x58717f, body.name === 'Earth' ? 0.38 : 0.23);
    const orbitRoot = new THREE.Group();
    scene.add(orbitRoot);
    const axialTilt = new THREE.Group();
    axialTilt.rotation.z = body.name === 'Uranus' ? 1.55 : body.name === 'Venus' ? Math.PI : 0.04;
    orbitRoot.add(axialTilt);
    const geometry = new THREE.SphereGeometry(body.radius, 48, 40);
    const material = new THREE.MeshStandardMaterial({ map: texture(body.texture), color: body.color, roughness: body.name === 'Earth' ? 0.88 : 0.97, metalness: 0.015 });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.userData = { ...body, info: planetaryData[body.name] };
    axialTilt.add(mesh);
    planetMeshes.push(mesh);

    if (body.atmosphere) {
      const atmosphere = new THREE.Mesh(new THREE.SphereGeometry(body.radius * 1.085, 48, 40), new THREE.MeshBasicMaterial({ color: 0x67bfff, transparent: true, opacity: 0.14, side: THREE.BackSide, blending: THREE.AdditiveBlending, depthWrite: false }));
      axialTilt.add(atmosphere);
    }
    if (body.atmosphere && typeof body.atmosphere === 'string') {
      const clouds = new THREE.Mesh(new THREE.SphereGeometry(body.radius * 1.018, 48, 40), new THREE.MeshStandardMaterial({ map: texture(body.atmosphere), color: 0xd8b991, transparent: true, opacity: 0.15, depthWrite: false }));
      axialTilt.add(clouds);
      mesh.userData.clouds = clouds;
    }
    if (body.clouds) {
      const clouds = new THREE.Mesh(new THREE.SphereGeometry(body.radius * 1.012, 48, 40), new THREE.MeshStandardMaterial({ map: texture(body.clouds), transparent: true, opacity: 0.42, depthWrite: false, roughness: 1 }));
      axialTilt.add(clouds);
      mesh.userData.clouds = clouds;
    }
    if (body.rings) {
      const ringMaterial = new THREE.MeshBasicMaterial({ map: texture('2k_saturn_ring_alpha.png'), color: 0xe2cfaa, side: THREE.DoubleSide, transparent: true, opacity: 0.88, depthWrite: false });
      const ring = new THREE.Mesh(new THREE.RingGeometry(body.radius * 1.28, body.radius * 2.15, 112), ringMaterial);
      ring.rotation.x = -Math.PI / 2.28;
      ring.rotation.y = 0.16;
      axialTilt.add(ring);
    }
    if (body.moon) {
      const moonOrbitDistance = body.radius + 0.78;
      const moonOrbitPoints = [];
      for (let i = 0; i < 96; i += 1) {
        const angle = i / 96 * Math.PI * 2;
        moonOrbitPoints.push(new THREE.Vector3(Math.cos(angle) * moonOrbitDistance, 0, Math.sin(angle) * moonOrbitDistance));
      }
      const moonOrbit = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(moonOrbitPoints), new THREE.LineBasicMaterial({ color: 0x6592a7, transparent: true, opacity: 0.38 }));
      axialTilt.add(moonOrbit);
      const moon = new THREE.Mesh(new THREE.SphereGeometry(0.13, 32, 24), new THREE.MeshStandardMaterial({ map: moonTexture, roughness: 1, color: 0xc6c8c9 }));
      moon.userData = { name: 'Moon', info: planetaryData.Moon, radius: '0.13 visual units' };
      axialTilt.add(moon);
      planetMeshes.push(moon);
      mesh.userData.moon = moon;
      mesh.userData.moonDistance = moonOrbitDistance;
    }
    planetObjects.push({ body, root: orbitRoot, axis: axialTilt, mesh, phase: 0 });
  }

  // Keep the initial orbital arrangement stable across reloads.
  planetObjects.forEach((planet, index) => { planet.phase = (index * 2.399963229728653) % (Math.PI * 2); });

  const raycaster = new THREE.Raycaster();
  raycaster.params.Points.threshold = 0.45;
  const pointer = new THREE.Vector2(10, 10);
  let hoveredPlanet = null;
  let selectedPlanet = null;
  let paused = prefersReducedMotion;
  let viewEnabled = true;
  let animationFrame = 0;
  let resizeObserver;
  let focusAnimation = null;
  const clock = new THREE.Clock();

  function showRendererStatus(text, state) {
    if (!engineBadge) return;
    window.solarisRendererStatus = state;
    engineBadge.classList.toggle('is-connected', state === 'CONNECTED');
    engineBadge.classList.toggle('is-error', state === 'ERROR');
    engineBadge.querySelector('span').textContent = text;
    document.querySelectorAll('[data-source-status="renderer"]').forEach((node) => setSourceStatus(node, state));
  }

  function showTextureStatus() {
    if (!textureFailures.size) return;
    const badge = engineBadge?.querySelector('span');
    if (badge) badge.textContent = `TEXTURE ERROR · ${textureFailures.size}`;
    if (engineBadge) engineBadge.classList.add('is-error');
  }

  function setSourceStatus(node, value) {
    if (!node) return;
    node.textContent = value;
    node.classList.remove('status-connected', 'status-cached', 'status-delayed', 'status-error', 'status-unavailable');
    node.classList.add(`status-${String(value).toLowerCase()}`);
  }

  function resize() {
    const rect = stage.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    renderer.setSize(rect.width, rect.height, false);
    camera.aspect = rect.width / rect.height;
    camera.updateProjectionMatrix();
  }
  resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(stage);
  resize();

  canvas.addEventListener('pointermove', (event) => {
    const rect = canvas.getBoundingClientRect();
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    if (tooltip && hoveredPlanet) positionTooltip(event, hoveredPlanet);
  });
  canvas.addEventListener('pointerleave', () => {
    pointer.set(10, 10);
    setHovered(null);
  });
  canvas.addEventListener('click', () => {
    if (hoveredPlanet) focusPlanet(hoveredPlanet);
  });
  canvas.addEventListener('dblclick', () => resetView());

  function setHovered(planet) {
    if (hoveredPlanet === planet) return;
    if (hoveredPlanet) {
      hoveredPlanet.material.emissive?.setHex(0x000000);
      hoveredPlanet.material.emissiveIntensity = 0;
    }
    hoveredPlanet = planet;
    if (hoveredPlanet) {
      if (hoveredPlanet.material.emissive) hoveredPlanet.material.emissive.setHex(0x29475a);
      hoveredPlanet.material.emissiveIntensity = 0.28;
      canvas.style.cursor = 'pointer';
      showTooltip(hoveredPlanet);
    } else {
      canvas.style.cursor = 'grab';
      if (tooltip) tooltip.hidden = true;
    }
  }

  function showTooltip(planet) {
    if (!tooltip) return;
    const { name, info } = planet.userData;
    tooltip.innerHTML = `<strong>${name}</strong><span>Radius ${info.radius} · Orbit ${info.orbit}</span>`;
    tooltip.hidden = false;
  }
  function positionTooltip(event, planet) {
    const rect = stage.getBoundingClientRect();
    const x = Math.min(event.clientX - rect.left + 15, rect.width - 235);
    const y = Math.min(event.clientY - rect.top + 13, rect.height - 60);
    tooltip.style.left = `${Math.max(8, x)}px`;
    tooltip.style.top = `${Math.max(45, y)}px`;
    showTooltip(planet);
  }

  function focusPlanet(planet) {
    selectedPlanet = planet;
    const info = planet.userData.info;
    const world = planet.getWorldPosition(new THREE.Vector3());
    const direction = camera.position.clone().sub(controls.target).normalize();
    const distance = planet.userData.name === 'Moon' ? 2.7 : Math.max(5.5, planet.userData.radius === '0.13 visual units' ? 3.4 : planet.geometry.parameters.radius * 5.2);
    focusAnimation = { fromCamera: camera.position.clone(), fromTarget: controls.target.clone(), toTarget: world, toCamera: world.clone().add(direction.multiplyScalar(distance)), progress: 0 };
    if (focusCard) {
      document.querySelector('#planet-type').textContent = planet.userData.name === 'Moon' ? 'NATURAL SATELLITE' : 'PLANET';
      document.querySelector('#planet-name').textContent = planet.userData.name;
      document.querySelector('#planet-radius').textContent = info.radius;
      document.querySelector('#planet-distance').textContent = info.distance;
      document.querySelector('#planet-orbit').textContent = info.orbit;
      document.querySelector('#planet-rotation').textContent = info.rotation;
      document.querySelector('#planet-description').textContent = info.description;
      focusCard.hidden = false;
    }
    if (tooltip) tooltip.hidden = true;
  }

  function resetView() {
    selectedPlanet = null;
    focusAnimation = { fromCamera: camera.position.clone(), fromTarget: controls.target.clone(), toTarget: new THREE.Vector3(0, 0, 0), toCamera: initialCamera.clone(), progress: 0 };
    if (focusCard) focusCard.hidden = true;
    if (tooltip) tooltip.hidden = true;
  }

  document.querySelector('#reset-camera')?.addEventListener('click', resetView);
  document.querySelector('#return-system')?.addEventListener('click', resetView);
  document.querySelector('#toggle-animation')?.addEventListener('click', (event) => {
    paused = !paused;
    event.currentTarget.setAttribute('aria-pressed', String(paused));
    event.currentTarget.textContent = paused ? 'Resume' : 'Pause';
  });
  document.querySelector('#stage-fullscreen')?.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement === stage) await document.exitFullscreen();
      else await stage.requestFullscreen();
      window.setTimeout(resize, 80);
    } catch { showRendererStatus('FULLSCREEN UNAVAILABLE', 'DELAYED'); }
  });
  document.addEventListener('fullscreenchange', resize);
  document.addEventListener('solaris:view-mode', (event) => { viewEnabled = event.detail?.mode === 'space'; });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !animationFrame) animationFrame = requestAnimationFrame(renderFrame);
  });

  function renderFrame() {
    animationFrame = 0;
    if (document.hidden || !viewEnabled) {
      window.setTimeout(() => { if (!animationFrame) animationFrame = requestAnimationFrame(renderFrame); }, 250);
      return;
    }
    const delta = Math.min(clock.getDelta(), 0.05);
    const elapsed = clock.elapsedTime;
    if (!paused) {
      sun.rotation.y += delta * 0.035;
      coronaGroup.rotation.y += delta * 0.012;
      stars.material.opacity = 0.64 + Math.sin(elapsed * 0.38) * 0.1;
      for (const item of planetObjects) {
        item.phase += delta * item.body.speed;
        item.root.position.set(Math.cos(item.phase) * item.body.distance, 0, Math.sin(item.phase) * item.body.distance);
        item.mesh.rotation.y += delta * item.body.rotation;
        if (item.mesh.userData.clouds) item.mesh.userData.clouds.rotation.y += delta * (item.body.rotation * 1.13);
        if (item.mesh.userData.moon) {
          const moonAngle = elapsed * 0.95;
          item.mesh.userData.moon.position.set(Math.cos(moonAngle) * item.mesh.userData.moonDistance, 0, Math.sin(moonAngle) * item.mesh.userData.moonDistance);
          item.mesh.userData.moon.rotation.y += delta * 0.16;
        }
      }
    }
    if (focusAnimation) {
      focusAnimation.progress = Math.min(1, focusAnimation.progress + delta * 1.8);
      const eased = 1 - Math.pow(1 - focusAnimation.progress, 3);
      camera.position.lerpVectors(focusAnimation.fromCamera, focusAnimation.toCamera, eased);
      controls.target.lerpVectors(focusAnimation.fromTarget, focusAnimation.toTarget, eased);
      if (focusAnimation.progress >= 1) focusAnimation = null;
    }
    controls.update();
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObjects(planetMeshes, false)[0]?.object || null;
    setHovered(hit);
    renderer.render(scene, camera);
    animationFrame = requestAnimationFrame(renderFrame);
  }

  try {
    showRendererStatus('3D ENGINE CONNECTED', 'CONNECTED');
    canvas.setAttribute('tabindex', '0');
    canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      if (fallback) fallback.hidden = false;
      showRendererStatus('WEBGL CONTEXT LOST', 'ERROR');
    });
    animationFrame = requestAnimationFrame(renderFrame);
  } catch (error) {
    console.error('SOLARIS Three.js setup failed', error);
    if (fallback) fallback.hidden = false;
    showRendererStatus('3D ENGINE ERROR', 'ERROR');
  }
}
