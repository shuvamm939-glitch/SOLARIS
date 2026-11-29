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
    Sun: {
      type: 'G2V MAIN-SEQUENCE STAR',
      radius: '696,340 km',
      distance: '0 AU (Barycenter)',
      orbit: '225–250 Myr (Galactic)',
      rotation: '25.05 d (equator)',
      description: 'Central star driving heliospheric solar wind, flares, and coronal mass ejections. Surface motion here is illustrative.',
    },
    Mercury: {
      type: 'TERRESTRIAL PLANET',
      radius: '2,439.7 km',
      distance: '57.9 million km (0.39 AU)',
      orbit: '88.0 Earth days',
      rotation: '58.6 Earth days',
      description: 'Innermost rocky planet with an exosphere shaped directly by solar wind sputtering.',
    },
    Venus: {
      type: 'TERRESTRIAL PLANET',
      radius: '6,051.8 km',
      distance: '108.2 million km (0.72 AU)',
      orbit: '224.7 Earth days',
      rotation: '−243.0 Earth days',
      description: 'Dense CO₂ atmosphere with an induced magnetosphere interacting directly with the solar wind.',
    },
    Earth: {
      type: 'TERRESTRIAL PLANET',
      radius: '6,371.0 km',
      distance: '149.6 million km (1.00 AU)',
      orbit: '365.25 days',
      rotation: '23 h 56 min',
      description: 'Shielded by a dipolar magnetosphere; solar wind coupling drives aurorae and geomagnetic storms.',
    },
    Moon: {
      type: 'NATURAL SATELLITE',
      radius: '1,737.4 km',
      distance: '384,400 km from Earth',
      orbit: '27.3 Earth days',
      rotation: '27.3 Earth days',
      description: 'Earth’s natural satellite; unshielded regolith exposed directly to solar energetic particles.',
    },
    Mars: {
      type: 'TERRESTRIAL PLANET',
      radius: '3,389.5 km',
      distance: '227.9 million km (1.52 AU)',
      orbit: '687.0 Earth days',
      rotation: '24 h 37 min',
      description: 'Cold terrestrial world with crustal magnetic anomalies and solar-wind-driven atmospheric escape.',
    },
    Jupiter: {
      type: 'GAS GIANT',
      radius: '69,911 km',
      distance: '778.6 million km (5.20 AU)',
      orbit: '11.86 Earth years',
      rotation: '9 h 56 min',
      description: 'Possesses the largest planetary magnetosphere in the Solar System and intense polar aurorae.',
    },
    Saturn: {
      type: 'GAS GIANT',
      radius: '58,232 km',
      distance: '1.43 billion km (9.58 AU)',
      orbit: '29.45 Earth years',
      rotation: '10 h 42 min',
      description: 'Ringed gas giant whose magnetosphere is modulated by both solar wind pressure and Enceladus plasma.',
    },
    Uranus: {
      type: 'ICE GIANT',
      radius: '25,362 km',
      distance: '2.87 billion km (19.2 AU)',
      orbit: '84.0 Earth years',
      rotation: '17 h 14 min (retrograde)',
      description: 'Extreme 98° axial tilt creates a highly asymmetric, seasonally shifting magnetosphere.',
    },
    Neptune: {
      type: 'ICE GIANT',
      radius: '24,622 km',
      distance: '4.50 billion km (30.1 AU)',
      orbit: '164.8 Earth years',
      rotation: '16 h 6 min',
      description: 'Outermost major planet, experiencing weak solar wind dynamic pressure at 30 AU.',
    },
  };

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#000000');
  scene.fog = new THREE.FogExp2('#000000', 0.0022);

  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 220);
  const initialCamera = new THREE.Vector3(0, 21, 36);
  camera.position.copy(initialCamera);

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  } catch (error) {
    console.error('SOLARIS could not create a WebGL renderer', error);
    if (fallback) fallback.hidden = false;
    if (engineBadge) {
      engineBadge.classList.add('is-error');
      engineBadge.querySelector('span').textContent = 'WEBGL UNAVAILABLE';
    }
    window.solarisRendererStatus = 'ERROR';
    document.querySelectorAll('[data-source-status="renderer"]').forEach((node) => {
      node.textContent = 'ERROR';
      node.classList.add('status-error');
    });
    return;
  }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.85));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.setClearColor('#000000', 1);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.enablePan = false;
  controls.minDistance = 4.5;
  controls.maxDistance = 64;
  controls.rotateSpeed = 0.52;
  controls.zoomSpeed = 0.78;
  controls.target.set(0, 0, 0);

  scene.add(new THREE.AmbientLight(0x7d93a8, 0.62));
  const solarLight = new THREE.PointLight(0xffdcb0, 2500, 115, 1.65);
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

  const sunUniforms = {
    uTime: { value: 0 },
    uMap: { value: texture('2k_sun.jpg') },
  };
  sunUniforms.uMap.value.wrapS = THREE.RepeatWrapping;
  sunUniforms.uMap.value.wrapT = THREE.ClampToEdgeWrapping;

  const sunMaterial = new THREE.ShaderMaterial({
    uniforms: sunUniforms,
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform sampler2D uMap;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        vec2 driftA = vec2(uTime * 0.0045, sin(uTime * 0.08 + vUv.y * 6.0) * 0.002);
        vec2 driftB = vec2(-uTime * 0.003, cos(uTime * 0.06 + vUv.x * 8.0) * 0.0025);
        vec3 texA = texture2D(uMap, vUv + driftA).rgb;
        vec3 texB = texture2D(uMap, vUv * 1.015 + driftB).rgb;
        float granulation = noise(vUv * 42.0 + vec2(uTime * 0.14, -uTime * 0.09));
        vec3 surface = mix(texA, texB, 0.35) * (0.92 + granulation * 0.22);

        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewPos);
        float ndotv = clamp(dot(n, v), 0.0, 1.0);
        float limb = pow(ndotv, 0.52);
        vec3 hotCore = surface * vec3(1.18, 1.05, 0.92);
        vec3 coolLimb = surface * vec3(1.05, 0.52, 0.18);
        vec3 color = mix(coolLimb, hotCore, limb);
        float rim = pow(1.0 - ndotv, 3.2);
        color += vec3(1.0, 0.55, 0.16) * rim * 0.42;
        gl_FragColor = vec4(color, 1.0);
      }
    `,
    toneMapped: false,
  });

  const sun = new THREE.Mesh(new THREE.SphereGeometry(2.2, 80, 64), sunMaterial);
  sun.userData = { name: 'Sun', info: planetaryData.Sun, radius: 2.2 };
  scene.add(sun);

  const coronaShell = new THREE.Mesh(
    new THREE.SphereGeometry(2.58, 64, 48),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      vertexShader: `
        varying vec3 vNormalView;
        varying vec3 vViewPos;
        void main() {
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vViewPos = -mvPos.xyz;
          vNormalView = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        varying vec3 vNormalView;
        varying vec3 vViewPos;
        void main() {
          float rim = pow(clamp(0.68 - dot(normalize(vNormalView), normalize(vViewPos)), 0.0, 1.0), 2.4);
          gl_FragColor = vec4(1.0, 0.58, 0.2, rim * 0.48);
        }
      `,
    }),
  );
  scene.add(coronaShell);

  function makeGlowTexture() {
    const glowCanvas = document.createElement('canvas');
    glowCanvas.width = glowCanvas.height = 128;
    const context = glowCanvas.getContext('2d');
    const gradient = context.createRadialGradient(64, 64, 10, 64, 64, 64);
    gradient.addColorStop(0, 'rgba(255,240,200,0.52)');
    gradient.addColorStop(0.28, 'rgba(255,165,70,0.22)');
    gradient.addColorStop(0.62, 'rgba(245,110,35,0.06)');
    gradient.addColorStop(1, 'rgba(245,90,25,0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 128, 128);
    const glow = new THREE.CanvasTexture(glowCanvas);
    glow.colorSpace = THREE.SRGBColorSpace;
    return glow;
  }

  const sunGlow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: makeGlowTexture(),
    color: 0xffb35c,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    opacity: 0.65,
  }));
  sunGlow.scale.set(10.5, 10.5, 1);
  scene.add(sunGlow);

  const coronaMaterial = new THREE.LineBasicMaterial({ color: 0xf59e42, transparent: true, opacity: 0.18, blending: THREE.AdditiveBlending });
  const coronaGroup = new THREE.Group();
  for (let arc = 0; arc < 5; arc += 1) {
    const radius = 2.42 + arc * 0.14;
    const start = -0.5 + arc * 0.62;
    const end = start + 1.2 + (arc % 2) * 0.35;
    const points = [];
    for (let i = 0; i <= 60; i += 1) {
      const angle = start + (end - start) * (i / 60);
      points.push(new THREE.Vector3(Math.cos(angle) * radius, Math.sin(angle) * radius * 0.72, Math.sin(angle * 2) * 0.18));
    }
    coronaGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), coronaMaterial));
  }
  scene.add(coronaGroup);

  const starCount = 1500;
  let seed = 82951;
  const random = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const starPositions = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i += 1) {
    const radius = 32 + random() * 82;
    const theta = random() * Math.PI * 2;
    const y = (random() * 2 - 1) * 52;
    starPositions[i * 3] = Math.cos(theta) * radius;
    starPositions[i * 3 + 1] = y;
    starPositions[i * 3 + 2] = Math.sin(theta) * radius;
  }
  const starGeometry = new THREE.BufferGeometry();
  starGeometry.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
  const stars = new THREE.Points(starGeometry, new THREE.PointsMaterial({ color: 0xc5daeb, size: 0.065, transparent: true, opacity: 0.74, sizeAttenuation: true }));
  scene.add(stars);

  const bodies = [
    { name: 'Mercury', texture: '2k_mercury.jpg', radius: 0.21, distance: 4.3, speed: 0.22, rotation: 0.19, color: 0xb2a79d },
    { name: 'Venus', texture: '2k_venus_surface.jpg', radius: 0.33, distance: 5.8, speed: 0.16, rotation: -0.045, color: 0xd6b282, atmosphere: '2k_venus_atmosphere.jpg' },
    { name: 'Earth', texture: '2k_earth_daymap.jpg', radius: 0.40, distance: 7.5, speed: 0.125, rotation: 0.34, color: 0x62c2ec, clouds: '2k_earth_clouds.jpg', atmosphere: true, moon: true },
    { name: 'Mars', texture: '2k_mars.jpg', radius: 0.30, distance: 9.2, speed: 0.095, rotation: 0.31, color: 0xd97452 },
    { name: 'Jupiter', texture: '2k_jupiter.jpg', radius: 0.80, distance: 12.4, speed: 0.064, rotation: 0.78, color: 0xd9b695 },
    { name: 'Saturn', texture: '2k_saturn.jpg', radius: 0.69, distance: 15.5, speed: 0.049, rotation: 0.72, color: 0xd3bd91, rings: true },
    { name: 'Uranus', texture: '2k_uranus.jpg', radius: 0.49, distance: 18.4, speed: 0.037, rotation: -0.48, color: 0x8bd1d3 },
    { name: 'Neptune', texture: '2k_neptune.jpg', radius: 0.48, distance: 21.4, speed: 0.031, rotation: 0.5, color: 0x628ee0 },
  ];

  const planetObjects = [];
  const selectableMeshes = [sun];
  const meshByName = new Map([['Sun', sun]]);
  const orbitMaterial = new THREE.LineBasicMaterial({ color: 0x475e75, transparent: true, opacity: 0.26 });

  function addOrbit(distance, color = 0x475e75, opacity = 0.24) {
    const points = [];
    for (let i = 0; i <= 240; i += 1) {
      const angle = (i / 240) * Math.PI * 2;
      points.push(new THREE.Vector3(Math.cos(angle) * distance, 0, Math.sin(angle) * distance));
    }
    const material = color === 0x475e75 ? orbitMaterial : new THREE.LineBasicMaterial({ color, transparent: true, opacity });
    const line = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(points), material);
    scene.add(line);
    return line;
  }

  const moonTexture = texture('2k_moon.jpg');
  for (const body of bodies) {
    addOrbit(body.distance, body.name === 'Earth' ? 0x4c9aff : 0x475e75, body.name === 'Earth' ? 0.42 : 0.24);
    const orbitRoot = new THREE.Group();
    scene.add(orbitRoot);

    const axialTilt = new THREE.Group();
    axialTilt.rotation.z = body.name === 'Uranus' ? 1.55 : body.name === 'Venus' ? Math.PI : 0.04;
    orbitRoot.add(axialTilt);

    const geometry = new THREE.SphereGeometry(body.radius, 48, 40);
    const material = new THREE.MeshStandardMaterial({
      map: texture(body.texture),
      color: body.color,
      roughness: body.name === 'Earth' ? 0.86 : 0.96,
      metalness: 0.02,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.userData = { ...body, info: planetaryData[body.name] };
    axialTilt.add(mesh);
    selectableMeshes.push(mesh);
    meshByName.set(body.name, mesh);

    if (body.atmosphere) {
      const atmosphere = new THREE.Mesh(
        new THREE.SphereGeometry(body.radius * 1.08, 48, 40),
        new THREE.MeshBasicMaterial({ color: 0x67bfff, transparent: true, opacity: 0.14, side: THREE.BackSide, blending: THREE.AdditiveBlending, depthWrite: false }),
      );
      axialTilt.add(atmosphere);
    }
    if (body.atmosphere && typeof body.atmosphere === 'string') {
      const clouds = new THREE.Mesh(
        new THREE.SphereGeometry(body.radius * 1.018, 48, 40),
        new THREE.MeshStandardMaterial({ map: texture(body.atmosphere), color: 0xd8b991, transparent: true, opacity: 0.16, depthWrite: false }),
      );
      axialTilt.add(clouds);
      mesh.userData.clouds = clouds;
    }
    if (body.clouds) {
      const clouds = new THREE.Mesh(
        new THREE.SphereGeometry(body.radius * 1.012, 48, 40),
        new THREE.MeshStandardMaterial({ map: texture(body.clouds), transparent: true, opacity: 0.44, depthWrite: false, roughness: 1 }),
      );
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
        const angle = (i / 96) * Math.PI * 2;
        moonOrbitPoints.push(new THREE.Vector3(Math.cos(angle) * moonOrbitDistance, 0, Math.sin(angle) * moonOrbitDistance));
      }
      const moonOrbit = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(moonOrbitPoints), new THREE.LineBasicMaterial({ color: 0x6592a7, transparent: true, opacity: 0.36 }));
      axialTilt.add(moonOrbit);
      const moon = new THREE.Mesh(new THREE.SphereGeometry(0.13, 32, 24), new THREE.MeshStandardMaterial({ map: moonTexture, roughness: 1, color: 0xc6c8c9 }));
      moon.userData = { name: 'Moon', info: planetaryData.Moon, radius: 0.13 };
      axialTilt.add(moon);
      selectableMeshes.push(moon);
      meshByName.set('Moon', moon);
      mesh.userData.moon = moon;
      mesh.userData.moonDistance = moonOrbitDistance;
    }
    planetObjects.push({ body, root: orbitRoot, axis: axialTilt, mesh, phase: (planetObjects.length * 2.399963229728653) % (Math.PI * 2) });
  }

  // Initialize starting orbital positions before first render.
  for (const item of planetObjects) {
    item.root.position.set(Math.cos(item.phase) * item.body.distance, 0, Math.sin(item.phase) * item.body.distance);
    if (item.mesh.userData.moon) {
      item.mesh.userData.moon.position.set(item.mesh.userData.moonDistance, 0, 0);
    }
  }

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2(10, 10);
  let hoveredPlanet = null;
  let selectedPlanet = null;
  let previousTrackedWorld = new THREE.Vector3();
  let paused = prefersReducedMotion;
  let viewEnabled = true;
  let animationFrame = 0;
  let focusAnimation = null;
  const clock = new THREE.Clock();

  function setSourceStatus(node, value) {
    if (!node) return;
    node.textContent = value;
    node.classList.remove('status-connected', 'status-cached', 'status-delayed', 'status-error', 'status-unavailable');
    node.classList.add(`status-${String(value).toLowerCase()}`);
  }

  function showRendererStatus(text, state) {
    window.solarisRendererStatus = state;
    if (engineBadge) {
      engineBadge.classList.toggle('is-connected', state === 'CONNECTED');
      engineBadge.classList.toggle('is-error', state === 'ERROR');
      const span = engineBadge.querySelector('span');
      if (span) span.textContent = text;
    }
    document.querySelectorAll('[data-source-status="renderer"]').forEach((node) => setSourceStatus(node, state));
  }

  function showTextureStatus() {
    if (!textureFailures.size) return;
    const badge = engineBadge?.querySelector('span');
    if (badge) badge.textContent = `TEXTURE ERROR · ${textureFailures.size}`;
    if (engineBadge) engineBadge.classList.add('is-error');
  }

  function resize() {
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    renderer.setSize(rect.width, rect.height, false);
    camera.aspect = rect.width / rect.height;
    camera.updateProjectionMatrix();
  }
  const resizeObserver = new ResizeObserver(resize);
  if (stage) resizeObserver.observe(stage);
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
    if (hoveredPlanet && hoveredPlanet.material?.emissive) {
      hoveredPlanet.material.emissive.setHex(0x000000);
      hoveredPlanet.material.emissiveIntensity = 0;
    }
    hoveredPlanet = planet;
    if (hoveredPlanet) {
      if (hoveredPlanet.material?.emissive) {
        hoveredPlanet.material.emissive.setHex(0x29475a);
        hoveredPlanet.material.emissiveIntensity = 0.28;
      }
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
    if (!stage || !tooltip) return;
    const rect = stage.getBoundingClientRect();
    const x = Math.min(event.clientX - rect.left + 15, rect.width - 250);
    const y = Math.min(event.clientY - rect.top + 13, rect.height - 64);
    tooltip.style.left = `${Math.max(8, x)}px`;
    tooltip.style.top = `${Math.max(52, y)}px`;
    showTooltip(planet);
  }

  function syncPlanetPanels(name, info) {
    document.querySelectorAll('[data-select-planet]').forEach((btn) => {
      btn.classList.toggle('is-selected', btn.dataset.selectPlanet === name);
    });
    if (focusCard) {
      document.querySelector('#planet-type').textContent = info.type;
      document.querySelector('#planet-name').textContent = name;
      document.querySelector('#planet-radius').textContent = info.radius;
      document.querySelector('#planet-distance').textContent = info.distance;
      document.querySelector('#planet-orbit').textContent = info.orbit;
      document.querySelector('#planet-rotation').textContent = info.rotation;
      document.querySelector('#planet-description').textContent = info.description;
      focusCard.hidden = false;
    }
    const explorerPanel = document.querySelector('#explorer-planet-panel');
    if (explorerPanel) {
      document.querySelector('#explorer-planet-type').textContent = info.type;
      document.querySelector('#explorer-planet-name').textContent = name;
      document.querySelector('#explorer-planet-radius').textContent = info.radius;
      document.querySelector('#explorer-planet-distance').textContent = info.distance;
      document.querySelector('#explorer-planet-orbit').textContent = info.orbit;
      document.querySelector('#explorer-planet-rotation').textContent = info.rotation;
      document.querySelector('#explorer-planet-description').textContent = info.description;
    }
  }

  function focusPlanet(planet) {
    selectedPlanet = planet;
    const { name, info } = planet.userData;
    const world = planet.getWorldPosition(new THREE.Vector3());
    previousTrackedWorld.copy(world);
    const direction = camera.position.clone().sub(controls.target).normalize();
    if (direction.lengthSq() < 0.001) direction.set(0, 0.5, 0.85).normalize();
    const bodyRadius = typeof planet.userData.radius === 'number' ? planet.userData.radius : 0.4;
    const distance = name === 'Sun' ? 9.5 : name === 'Moon' ? 2.5 : Math.max(4.6, bodyRadius * 6.2);
    focusAnimation = {
      fromCamera: camera.position.clone(),
      fromTarget: controls.target.clone(),
      toTarget: world.clone(),
      toCamera: world.clone().add(direction.multiplyScalar(distance)),
      progress: 0,
    };
    syncPlanetPanels(name, info);
    if (tooltip) tooltip.hidden = true;
  }

  function resetView() {
    selectedPlanet = null;
    focusAnimation = {
      fromCamera: camera.position.clone(),
      fromTarget: controls.target.clone(),
      toTarget: new THREE.Vector3(0, 0, 0),
      toCamera: initialCamera.clone(),
      progress: 0,
    };
    document.querySelectorAll('[data-select-planet]').forEach((btn) => {
      btn.classList.toggle('is-selected', btn.dataset.selectPlanet === 'System');
    });
    if (focusCard) focusCard.hidden = true;
    if (tooltip) tooltip.hidden = true;
    const explorerPanel = document.querySelector('#explorer-planet-panel');
    if (explorerPanel) syncPlanetPanels('Sun', planetaryData.Sun);
  }

  function zoomBy(factor) {
    const offset = camera.position.clone().sub(controls.target);
    const currentDist = offset.length();
    const nextDist = Math.max(controls.minDistance, Math.min(controls.maxDistance, currentDist * factor));
    offset.setLength(nextDist);
    camera.position.copy(controls.target).add(offset);
    controls.update();
  }

  document.querySelectorAll('[data-select-planet]').forEach((button) => {
    button.addEventListener('click', () => {
      const targetName = button.dataset.selectPlanet;
      if (targetName === 'System') {
        resetView();
        return;
      }
      const mesh = meshByName.get(targetName);
      if (mesh) focusPlanet(mesh);
    });
  });

  document.querySelector('#reset-camera')?.addEventListener('click', resetView);
  document.querySelector('#return-system')?.addEventListener('click', resetView);
  document.querySelector('#zoom-in')?.addEventListener('click', () => zoomBy(0.76));
  document.querySelector('#zoom-out')?.addEventListener('click', () => zoomBy(1.3));
  document.querySelector('#toggle-animation')?.addEventListener('click', (event) => {
    paused = !paused;
    event.currentTarget.setAttribute('aria-pressed', String(paused));
    event.currentTarget.textContent = paused ? 'Resume' : 'Pause';
  });
  document.querySelector('#stage-fullscreen')?.addEventListener('click', async () => {
    if (!stage) return;
    try {
      if (document.fullscreenElement === stage) await document.exitFullscreen();
      else await stage.requestFullscreen();
      window.setTimeout(resize, 80);
    } catch {
      showRendererStatus('FULLSCREEN UNAVAILABLE', 'DELAYED');
    }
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
      sunUniforms.uTime.value = elapsed;
      sun.rotation.y += delta * 0.032;
      coronaGroup.rotation.y += delta * 0.012;
      stars.material.opacity = 0.66 + Math.sin(elapsed * 0.35) * 0.08;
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

    if (selectedPlanet && selectedPlanet !== sun) {
      const currentWorld = selectedPlanet.getWorldPosition(new THREE.Vector3());
      const shift = currentWorld.clone().sub(previousTrackedWorld);
      previousTrackedWorld.copy(currentWorld);
      if (focusAnimation) {
        focusAnimation.toTarget.copy(currentWorld);
        focusAnimation.toCamera.add(shift);
      } else {
        controls.target.add(shift);
        camera.position.add(shift);
      }
    }

    if (focusAnimation) {
      focusAnimation.progress = Math.min(1, focusAnimation.progress + delta * 2.0);
      const eased = 1 - Math.pow(1 - focusAnimation.progress, 3);
      camera.position.lerpVectors(focusAnimation.fromCamera, focusAnimation.toCamera, eased);
      controls.target.lerpVectors(focusAnimation.fromTarget, focusAnimation.toTarget, eased);
      if (focusAnimation.progress >= 1) focusAnimation = null;
    }

    controls.update();
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObjects(selectableMeshes, false)[0]?.object || null;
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
