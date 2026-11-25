import * as THREE from 'three';
import { OrbitControls } from 'three/addons/OrbitControls.js';

const EARTH_RADIUS_KM = 6371.0;
const SCALE = 1 / 1000; // 1 scene unit = 1,000 km -> Earth radius = 6.371 units

function geodeticToVector3(latDeg, lonDeg, altKm = 0) {
  const lat = THREE.MathUtils.degToRad(latDeg);
  const lon = THREE.MathUtils.degToRad(lonDeg);
  const r = (EARTH_RADIUS_KM + altKm) * SCALE;
  return new THREE.Vector3(
    r * Math.cos(lat) * Math.cos(lon),
    r * Math.sin(lat),
    -r * Math.cos(lat) * Math.sin(lon),
  );
}

function sunEcefDirection(date = new Date()) {
  // Low-precision solar direction in ECEF for realistic day/night terminator.
  const jd = date.getTime() / 86400000 + 2440587.5;
  const n = jd - 2451545.0;
  const meanLon = THREE.MathUtils.degToRad((280.460 + 0.9856474 * n) % 360);
  const meanAnom = THREE.MathUtils.degToRad((357.528 + 0.9856003 * n) % 360);
  const eclLon = meanLon + THREE.MathUtils.degToRad(1.915) * Math.sin(meanAnom) + THREE.MathUtils.degToRad(0.020) * Math.sin(2 * meanAnom);
  const obliq = THREE.MathUtils.degToRad(23.439 - 0.0000004 * n);
  const sxEci = Math.cos(eclLon);
  const syEci = Math.cos(obliq) * Math.sin(eclLon);
  const szEci = Math.sin(obliq) * Math.sin(eclLon);

  const t = n / 36525.0;
  const gmstDeg = (280.46061837 + 360.98564736629 * n + 0.000387933 * t * t) % 360;
  const gmst = THREE.MathUtils.degToRad(gmstDeg);
  const cg = Math.cos(gmst);
  const sg = Math.sin(gmst);
  const ex = cg * sxEci + sg * syEci;
  const ey = -sg * sxEci + cg * syEci;
  const ez = szEci;
  // Convert ECEF (x=0E, y=90E, z=North) to Three.js (x=0E, y=North, z=-90E)
  return new THREE.Vector3(ex, ez, -ey).normalize();
}

function buildIssSpacecraftModel() {
  const group = new THREE.Group();
  const metal = new THREE.MeshStandardMaterial({ color: 0xd0d7df, metalness: 0.65, roughness: 0.35 });
  const moduleMat = new THREE.MeshStandardMaterial({ color: 0xedf2f7, metalness: 0.35, roughness: 0.45 });
  const solarMat = new THREE.MeshStandardMaterial({
    color: 0xb97b2b,
    emissive: 0x261504,
    metalness: 0.45,
    roughness: 0.3,
    side: THREE.DoubleSide,
  });

  // Main truss
  const truss = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.025, 0.025), metal);
  group.add(truss);

  // Pressurized core modules perpendicular to truss
  const core = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.24, 16), moduleMat);
  core.rotation.x = Math.PI / 2;
  group.add(core);

  // 4 pairs of solar array wings
  const wingGeo = new THREE.BoxGeometry(0.075, 0.004, 0.26);
  for (const xOffset of [-0.21, -0.13, 0.13, 0.21]) {
    const wingPos = new THREE.Mesh(wingGeo, solarMat);
    wingPos.position.set(xOffset, 0, 0.145);
    const wingNeg = new THREE.Mesh(wingGeo, solarMat);
    wingNeg.position.set(xOffset, 0, -0.145);
    group.add(wingPos, wingNeg);
  }

  // Subtle beacon ring so the station stays crisp against Earth or deep space
  const beacon = new THREE.Mesh(
    new THREE.RingGeometry(0.28, 0.31, 32),
    new THREE.MeshBasicMaterial({ color: 0x5ac8fa, side: THREE.DoubleSide, transparent: true, opacity: 0.6 }),
  );
  beacon.rotation.x = Math.PI / 2;
  group.add(beacon);

  group.scale.setScalar(1.35);
  return group;
}

export function createIssEarth(canvas, stageEl, statusEl, fallbackEl) {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  } catch (err) {
    console.error('SOLARIS ISS 3D WebGL error', err);
    if (fallbackEl) fallbackEl.hidden = false;
    if (statusEl) {
      statusEl.textContent = 'UNAVAILABLE';
      statusEl.dataset.status = 'UNAVAILABLE';
    }
    return null;
  }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.85));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor('#000000', 1);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#000000');

  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 160);
  const defaultCameraPos = new THREE.Vector3(12, 7.5, 13.5);
  camera.position.copy(defaultCameraPos);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.enablePan = false;
  controls.minDistance = 7.8;
  controls.maxDistance = 32;
  controls.target.set(0, 0, 0);

  // Subtle starfield
  const starCount = 900;
  let seed = 41329;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const starPos = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i += 1) {
    const r = 42 + rnd() * 55;
    const th = rnd() * Math.PI * 2;
    const ph = Math.acos(2 * rnd() - 1);
    starPos[i * 3] = r * Math.sin(ph) * Math.cos(th);
    starPos[i * 3 + 1] = r * Math.cos(ph);
    starPos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  scene.add(new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xc5d9eb, size: 0.09, transparent: true, opacity: 0.72 })));

  // Lighting
  scene.add(new THREE.AmbientLight(0x8da4ba, 0.55));
  const sunLight = new THREE.DirectionalLight(0xfff4e0, 2.2);
  scene.add(sunLight);

  const loader = new THREE.TextureLoader();
  const dayTex = loader.load('/static/assets/textures/2k_earth_daymap.jpg');
  dayTex.colorSpace = THREE.SRGBColorSpace;
  const cloudTex = loader.load('/static/assets/textures/2k_earth_clouds.jpg');
  cloudTex.colorSpace = THREE.SRGBColorSpace;

  const sunDirUniform = { value: sunEcefDirection() };

  // Day/Night Earth Shader reusing existing 2k_earth_daymap.jpg
  const earthMat = new THREE.ShaderMaterial({
    uniforms: {
      uDayMap: { value: dayTex },
      uSunDir: sunDirUniform,
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      void main() {
        vUv = uv;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D uDayMap;
      uniform vec3 uSunDir;
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      void main() {
        vec3 tex = texture2D(uDayMap, vUv).rgb;
        float ndotl = dot(normalize(vWorldNormal), normalize(uSunDir));
        float dayFactor = smoothstep(-0.16, 0.22, ndotl);
        float twilight = exp(-pow(ndotl * 6.5, 2.0)) * 0.16;
        vec3 nightColor = tex * vec3(0.08, 0.11, 0.18);
        vec3 dayColor = tex * (0.28 + 0.85 * max(ndotl, 0.0));
        vec3 color = mix(nightColor, dayColor, dayFactor);
        color += vec3(1.0, 0.45, 0.16) * twilight;
        gl_FragColor = vec4(color, 1.0);
      }
    `,
  });

  const earthMesh = new THREE.Mesh(new THREE.SphereGeometry(EARTH_RADIUS_KM * SCALE, 64, 48), earthMat);
  scene.add(earthMesh);

  // Cloud layer
  const cloudMat = new THREE.MeshStandardMaterial({
    map: cloudTex,
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
    roughness: 1,
    blending: THREE.AdditiveBlending,
  });
  const cloudMesh = new THREE.Mesh(new THREE.SphereGeometry(EARTH_RADIUS_KM * SCALE * 1.01, 64, 48), cloudMat);
  scene.add(cloudMesh);

  // Atmospheric rim glow
  const atmosphereMesh = new THREE.Mesh(
    new THREE.SphereGeometry(EARTH_RADIUS_KM * SCALE * 1.045, 64, 48),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      vertexShader: `
        varying vec3 vNormalView;
        varying vec3 vViewPos;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vViewPos = -mv.xyz;
          vNormalView = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        varying vec3 vNormalView;
        varying vec3 vViewPos;
        void main() {
          float rim = pow(clamp(0.66 - dot(normalize(vNormalView), normalize(vViewPos)), 0.0, 1.0), 2.5);
          gl_FragColor = vec4(0.22, 0.62, 1.0, rim * 0.55);
        }
      `,
    }),
  );
  scene.add(atmosphereMesh);

  // ISS spacecraft and orbital trajectory lines
  const issGroup = buildIssSpacecraftModel();
  scene.add(issGroup);

  let pastLine = null;
  let futureLine = null;
  let followIss = true;
  let hasInitialFocus = false;
  let lastIssPos = new THREE.Vector3();
  let animId = 0;
  let destroyed = false;

  function resize() {
    if (!stageEl || destroyed) return;
    const rect = stageEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    renderer.setSize(rect.width, rect.height, false);
    camera.aspect = rect.width / rect.height;
    camera.updateProjectionMatrix();
  }
  const resizeObs = new ResizeObserver(resize);
  if (stageEl) resizeObs.observe(stageEl);
  resize();

  function updatePosition(pos) {
    if (!pos || destroyed) return;
    const nextVec = geodeticToVector3(pos.latitude, pos.longitude, pos.altitude_km);
    const delta = nextVec.clone().sub(lastIssPos);
    if (lastIssPos.lengthSq() > 0 && delta.lengthSq() > 1e-8) {
      const lookTarget = nextVec.clone().add(delta.normalize());
      issGroup.lookAt(lookTarget);
    }
    issGroup.position.copy(nextVec);

    if (!hasInitialFocus) {
      hasInitialFocus = true;
      if (followIss) {
        const dir = nextVec.clone().normalize();
        camera.position.copy(dir.multiplyScalar(14.8).add(new THREE.Vector3(0, 3.2, 0)));
        controls.target.copy(nextVec);
      }
    } else if (followIss && lastIssPos.lengthSq() > 0) {
      controls.target.add(delta);
      camera.position.add(delta);
    }
    lastIssPos.copy(nextVec);
  }

  function updateTrajectory(points) {
    if (!Array.isArray(points) || points.length < 2 || destroyed) return;
    if (pastLine) { scene.remove(pastLine); pastLine.geometry.dispose(); pastLine.material.dispose(); pastLine = null; }
    if (futureLine) { scene.remove(futureLine); futureLine.geometry.dispose(); futureLine.material.dispose(); futureLine = null; }

    const pastPts = [];
    const futurePts = [];
    for (const pt of points) {
      const vec = geodeticToVector3(pt.latitude, pt.longitude, pt.altitude_km);
      if (pt.segment === 'past') pastPts.push(vec);
      else futurePts.push(vec);
    }
    if (pastPts.length && futurePts.length) {
      futurePts.unshift(pastPts[pastPts.length - 1].clone());
    }
    if (pastPts.length >= 2) {
      pastLine = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(pastPts),
        new THREE.LineBasicMaterial({ color: 0x5ac8fa, transparent: true, opacity: 0.72 }),
      );
      scene.add(pastLine);
    }
    if (futurePts.length >= 2) {
      futureLine = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(futurePts),
        new THREE.LineBasicMaterial({ color: 0x0a84ff, transparent: true, opacity: 0.92 }),
      );
      scene.add(futureLine);
    }
  }

  function setFollow(enabled) {
    followIss = Boolean(enabled);
    if (followIss && lastIssPos.lengthSq() > 0) {
      const offset = camera.position.clone().sub(controls.target);
      if (offset.length() < 2) offset.set(0, 4, 9);
      controls.target.copy(lastIssPos);
      camera.position.copy(lastIssPos).add(offset);
    }
  }

  function resetCamera() {
    followIss = false;
    controls.target.set(0, 0, 0);
    if (lastIssPos.lengthSq() > 0) {
      const dir = lastIssPos.clone().normalize();
      camera.position.copy(dir.multiplyScalar(17.5).add(new THREE.Vector3(0, 4, 0)));
    } else {
      camera.position.copy(defaultCameraPos);
    }
    controls.update();
  }

  let lastSunUpdate = 0;
  function animate(ts) {
    if (destroyed) return;
    animId = window.requestAnimationFrame(animate);
    if (document.hidden) return;
    cloudMesh.rotation.y += 0.00018;
    if (ts - lastSunUpdate > 5000) {
      lastSunUpdate = ts;
      const dir = sunEcefDirection(new Date());
      sunDirUniform.value.copy(dir);
      sunLight.position.copy(dir).multiplyScalar(40);
    }
    controls.update();
    renderer.render(scene, camera);
  }

  if (statusEl) {
    statusEl.textContent = 'CONNECTED';
    statusEl.dataset.status = 'CONNECTED';
  }
  animId = window.requestAnimationFrame(animate);

  return {
    updatePosition,
    updateTrajectory,
    setFollow,
    resetCamera,
    resize,
    destroy() {
      destroyed = true;
      window.cancelAnimationFrame(animId);
      resizeObs.disconnect();
      controls.dispose();
      renderer.dispose();
      dayTex.dispose();
      cloudTex.dispose();
    },
  };
}
