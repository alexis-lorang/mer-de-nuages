// Vue 3D d'une vallée : relief LiDAR IGN + orthophoto (préparés par tools/build-terrain.mjs),
// et mer de nuages placée à la hauteur prévue au-dessus de plusieurs villages, interpolée entre eux.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { toL93 } from './l93.js?v=64';
import { layerAt, LAYER_MIN_CC } from './forecast.js?v=64';

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const smooth = (x, a, b) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const fmtHour = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });

// Relief déjà téléchargé (gardé entre deux ouvertures de la vue).
const terrainCache = new Map();
async function loadTerrain(dir) {
  if (terrainCache.has(dir)) return terrainCache.get(dir);
  const p = (async () => {
    const meta = await (await fetch(`${dir}/meta.json`)).json();
    const [bin, img] = await Promise.all([
      fetch(`${dir}/terrain.bin?b=${meta.built}`).then((r) => { if (!r.ok) throw new Error(`relief : HTTP ${r.status}`); return r.arrayBuffer(); }),
      new Promise((ok, ko) => { const im = new Image(); im.onload = () => ok(im); im.onerror = () => ko(new Error('orthophoto indisponible')); im.src = `${dir}/ortho.jpg?b=${meta.built}`; }),
    ]);
    const dm = new Uint16Array(bin);
    const elev = new Float32Array(dm.length);
    for (let k = 0; k < dm.length; k++) elev[k] = dm[k] / 10;
    return { meta, elev, img };
  })();
  terrainCache.set(dir, p);
  p.catch(() => terrainCache.delete(dir));
  return p;
}

// Position du soleil (azimut depuis le nord, sens horaire ; hauteur), formules approchées de l'almanach.
function sunPosition(date, lat, lon) {
  const rad = Math.PI / 180;
  const d = date.getTime() / 86400000 - 10957.5;
  const g = (357.529 + 0.98560028 * d) * rad;
  const q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * rad;
  const e = (23.439 - 0.00000036 * d) * rad;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L));
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const gmst = ((18.697374558 + 24.06570982441908 * d) % 24 + 24) % 24;
  const ha = (gmst * 15 + lon) * rad - ra;
  const la = lat * rad;
  const alt = Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(ha));
  const az = Math.atan2(-Math.sin(ha), Math.tan(dec) * Math.cos(la) - Math.sin(la) * Math.cos(ha));
  return { alt, az };
}

// Couleurs de la lumière, du ciel et de la brume selon la hauteur du soleil (degrés).
function lighting(elev) {
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const day = smooth(elev, 2, 18), dusk = smooth(elev, -7, 1);
  const sun = mix(mix([0, 0, 0], [1.0, 0.55, 0.32], dusk), [1.0, 0.95, 0.86], day);
  const amb = mix(mix([0.10, 0.12, 0.22], [0.42, 0.38, 0.50], dusk), [0.55, 0.62, 0.75], day);
  const skyTop = mix(mix([0.04, 0.05, 0.13], [0.20, 0.24, 0.45], dusk), [0.30, 0.52, 0.85], day);
  const skyLow = mix(mix([0.10, 0.10, 0.22], [0.98, 0.62, 0.45], dusk), [0.75, 0.84, 0.95], day);
  return { sun, amb, skyTop, skyLow, dusk, day };
}

const CLOUD_VERT = /* glsl */`
  attribute float aTop;
  attribute float aDens;
  attribute float aGround;
  uniform float uTime;
  varying float vDepth;
  varying float vDens;
  varying vec3 vWorld;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p), u = f * f * (3. - 2. * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
  }
  void main() {
    vec3 pos = position;
    vec2 p = pos.xz / 700. + vec2(uTime * .006, uTime * .003);
    float b = noise(p) * .65 + noise(p * 2.1 + 7.) * .35;
    pos.y = aTop + (b - .5) * 40. * aDens;
    vDepth = pos.y - aGround;
    vDens = aDens;
    vec4 wp = modelMatrix * vec4(pos, 1.);
    vWorld = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;

const CLOUD_FRAG = /* glsl */`
  precision highp float;
  uniform float uTime;
  uniform vec3 uSun;
  uniform vec3 uSunColor;
  uniform vec3 uAmbient;
  uniform vec3 uFogColor;
  uniform float uFogFar;
  uniform float uRadius;
  varying float vDepth;
  varying float vDens;
  varying vec3 vWorld;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p), u = f * f * (3. - 2. * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float v = 0., a = .5;
    for (int k = 0; k < 4; k++) { v += a * noise(p); p = p * 2.03 + vec2(17.1, 9.2); a *= .5; }
    return v;
  }
  void main() {
    if (length(vWorld.xz) > uRadius) discard;
    float dist = length(vWorld - cameraPosition);
    vec2 drift = vec2(uTime * .012, uTime * .005);
    vec2 p = vWorld.xz / 520. + drift;
    float f0 = fbm(p);
    // Relief des moutons : fort de près, atténué au loin (sinon scintillement).
    float detail = 1. - smoothstep(5000., 30000., dist);
    float e = .15;
    float fx = fbm(p + vec2(e, 0.)), fz = fbm(p + vec2(0., e));
    float big = noise(vWorld.xz / 2600. + drift * .3);
    // Bord de la couche (là où elle touche les versants) : effiloché par le bruit.
    float edge = smoothstep(0., 1., vDepth / 45. + (f0 - .5) * 1.6);
    float a = vDens * edge;
    if (a < .01) discard;
    vec3 n = normalize(vec3(-(fx - f0) / e * .6 * detail, 1., -(fz - f0) / e * .6 * detail));
    float diff = clamp(dot(n, uSun) * .6 + .4, 0., 1.);
    float rim = pow(1. - clamp(dot(n, normalize(cameraPosition - vWorld)), 0., 1.), 3.);
    float shade = .9 + .14 * smoothstep(.3, .7, f0) + .06 * (big - .5);
    vec3 col = uAmbient * shade * 1.05 + uSunColor * diff * .75 + uSunColor * rim * .2;
    col = mix(col, uFogColor, smoothstep(uFogFar * .35, uFogFar, dist) * .8);
    gl_FragColor = vec4(col, clamp(a * (.85 + .15 * f0), 0., .97));
  }`;

// Ne dessine du relief que le disque de rayon R centré sur l'origine de la scène.
function clipToDisc(mat, R) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uDiscR = { value: R };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vDiscXZ;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDiscXZ = (modelMatrix * vec4(position, 1.)).xz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vDiscXZ;\nuniform float uDiscR;')
      .replace('void main() {', 'void main() {\n  if (length(vDiscXZ) > uDiscR) discard;');
  };
}

export class Valley3D {
  /**
   * @param {HTMLElement} host élément plein écran qui reçoit la vue
   * @param {object} opts { view, points, times, sunrise, sunset, days, day, hourIdx, icons, onClose }
   *   Aperçu (carte de la page d'un lieu) : { preview: true, pivot: { lat, lon, alt } } ; pas de panneau ni
   *   d'étiquettes, la caméra tourne autour du sommet (glisser horizontalement ; à la souris, aussi verticalement).
   */
  constructor(host, opts) {
    this.host = host;
    this.opts = opts;
    this.preview = !!opts.preview;
    this.day = opts.day;
    this.hourIdx = opts.hourIdx;
    this.manual = false;
    this.manualTop = 600;
    if (this.preview) this.buildPreviewDom(); else this.buildDom();
    this.start().catch((e) => {
      console.error(e);
      this.$('.v3d-loading').innerHTML = `<p>Vue 3D indisponible : ${e.message}</p>`;
    });
  }

  $(sel) { return this.host.querySelector(sel); }

  buildDom() {
    const { view, icons } = this.opts;
    this.host.innerHTML = `
      <div class="v3d-sky"></div>
      <canvas class="v3d-canvas"></canvas>
      <div class="v3d-labels" aria-hidden="true"></div>
      <div class="v3d-head"><h2>${view.name}</h2><p class="v3d-status"></p></div>
      <div class="v3d-loading"><p>Chargement du relief…</p></div>
      <div class="v3d-panel glass">
        <div class="v3d-row">
          <button class="v3d-back" data-v3d="close" aria-label="Retour">${icons.back}</button>
          <div class="v3d-days" role="tablist" aria-label="Jour"></div>
        </div>
        <div class="v3d-row v3d-time">
          <button class="v3d-jump" data-v3d="rise" aria-label="Lever du soleil">${icons.rise}</button>
          <div class="v3d-slider"><input type="range" min="0" max="23" step="1" aria-label="Heure"><div class="v3d-ticks"></div></div>
          <button class="v3d-jump" data-v3d="set" aria-label="Coucher du soleil">${icons.set}</button>
        </div>
        <div class="v3d-row v3d-mode">
          <div class="v3d-switch" role="tablist" aria-label="Hauteur de la couche">
            <button role="tab" data-v3d="forecast" aria-selected="true">Prévision</button>
            <button role="tab" data-v3d="manual" aria-selected="false">Manuel</button>
          </div>
          <input class="v3d-alt" type="range" min="200" max="1100" step="10" value="${this.manualTop}" aria-label="Altitude de la couche" disabled>
          <output class="v3d-alt-out"></output>
        </div>
      </div>
`;

    this.host.addEventListener('click', (e) => {
      const b = e.target.closest('[data-v3d], [data-v3dday]');
      if (!b) return;
      if (b.dataset.v3dday) return this.setDay(Number(b.dataset.v3dday));
      switch (b.dataset.v3d) {
        case 'close': return this.opts.onClose?.();
        case 'rise': case 'set': return this.jumpTo(b.dataset.v3d);
        case 'forecast': return this.setManual(false);
        case 'manual': return this.setManual(true);
        default:
      }
    });
    this.$('.v3d-slider input').addEventListener('input', (e) => {
      this.hourIdx = this.dayHours()[Number(e.target.value)] ?? this.hourIdx;
      this.refresh();
    });
    this.$('.v3d-alt').addEventListener('input', (e) => {
      this.manualTop = Number(e.target.value);
      this.refresh();
    });
    this.renderDays();
  }

  buildPreviewDom() {
    this.host.innerHTML = `
      <div class="v3d-sky"></div>
      <canvas class="v3d-canvas"></canvas>
      <div class="v3d-labels" aria-hidden="true"></div>
      <div class="v3d-loading"><span class="v3d-spin" aria-hidden="true"></span></div>`;
  }

  /** Aperçu : nouveau jour / heure (lever ou coucher), sans recharger le relief. */
  setMoment(day, hourIdx) {
    this.day = day;
    this.hourIdx = hourIdx;
    this.refresh();
  }

  /** Aperçu : arrête le rendu (vue plein écran ouverte, page quittée). */
  setPaused(on) { this.paused = on; }

  // Indices horaires du jour choisi.
  dayHours() {
    const date = this.opts.sunrise[this.day].slice(0, 10);
    const out = [];
    this.opts.times.forEach((t, i) => { if (t.startsWith(date)) out.push(i); });
    return out;
  }

  renderDays() {
    if (this.preview) return;
    this.$('.v3d-days').innerHTML = this.opts.days.map(({ d, label }) =>
      `<button role="tab" data-v3dday="${d}" aria-selected="${d === this.day}">${label}</button>`).join('');
    const hours = this.dayHours();
    const input = this.$('.v3d-slider input');
    input.max = String(Math.max(0, hours.length - 1));
    if (!hours.includes(this.hourIdx)) this.hourIdx = hours[Math.min(hours.length - 1, 8)] ?? 0;
    input.value = String(hours.indexOf(this.hourIdx));
    const pct = (iso) => {
      const t = new Date(iso);
      return clamp((t.getHours() + t.getMinutes() / 60) / Math.max(1, hours.length - 1), 0, 1) * 100;
    };
    const { sunrise, sunset } = this.opts;
    this.$('.v3d-ticks').innerHTML = `<i class="rise" style="left:${pct(sunrise[this.day])}%"></i><i class="set" style="left:${pct(sunset[this.day])}%"></i>`;
  }

  setDay(d) {
    if (d === this.day) return;
    const prevHour = new Date(this.opts.times[this.hourIdx]).getHours();
    this.day = d;
    const hours = this.dayHours();
    this.hourIdx = hours.find((i) => new Date(this.opts.times[i]).getHours() === prevHour) ?? hours[0];
    this.renderDays();
    this.refresh();
  }

  jumpTo(kind) {
    const t = new Date((kind === 'rise' ? this.opts.sunrise : this.opts.sunset)[this.day]);
    const want = t.getHours() + (t.getMinutes() >= 30 ? 1 : 0);
    const hours = this.dayHours();
    this.hourIdx = hours.find((i) => new Date(this.opts.times[i]).getHours() === want) ?? this.hourIdx;
    this.$('.v3d-slider input').value = String(hours.indexOf(this.hourIdx));
    this.refresh();
  }

  setManual(on) {
    this.manual = on;
    for (const b of this.host.querySelectorAll('.v3d-switch button')) b.setAttribute('aria-selected', String((b.dataset.v3d === 'manual') === on));
    this.$('.v3d-alt').disabled = !on;
    if (on) {
      // Le curseur part de la hauteur prévue, s'il y en a une.
      const f = this.forecastLayer();
      if (f.at != null) { this.manualTop = f.at; this.$('.v3d-alt').value = String(this.manualTop); }
    }
    this.refresh();
  }

  /** Mise à jour des prévisions (actualisation) sans recharger le relief. */
  update(opts) {
    Object.assign(this.opts, opts);
    // Les étiquettes gardent leur position mais prennent les nouvelles prévisions.
    for (const l of this.labels ?? []) l.pt = opts.points.find((p) => p.key === l.pt.key) ?? l.pt;
    this.renderDays();
    this.refresh();
  }

  // ---------- Scène ----------

  async start() {
    const { meta, elev, img } = await loadTerrain(this.opts.data ?? this.opts.view.data);
    if (this.disposed) return;
    this.meta = meta;
    this.elev = elev;
    const b = meta.bbox;
    this.cx = (b.minX + b.maxX) / 2;
    this.cy = (b.minY + b.maxY) / 2;
    this.w = b.maxX - b.minX;
    this.h = b.maxY - b.minY;
    // Aperçu : relief découpé en disque autour du sommet (centre du carré préparé pour lui).
    this.radius = this.preview && meta.radius ? Math.min(meta.radius, this.w / 2 - meta.res, this.h / 2 - meta.res) : null;

    const canvas = this.$('.v3d-canvas');
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setClearColor(0x000000, 0);
    this.renderer = renderer;

    const scene = new THREE.Scene();
    this.scene = scene;
    const camera = new THREE.PerspectiveCamera(45, 1, 20, 150000);
    this.camera = camera;

    // Relief
    const { nx, ny } = meta;
    const pos = new Float32Array(nx * ny * 3);
    const uv = new Float32Array(nx * ny * 2);
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        pos[k * 3] = -this.w / 2 + (i / (nx - 1)) * this.w;
        pos[k * 3 + 1] = elev[k];
        pos[k * 3 + 2] = -this.h / 2 + (j / (ny - 1)) * this.h;
        uv[k * 2] = i / (nx - 1);
        uv[k * 2 + 1] = 1 - j / (ny - 1);
      }
    }
    const idx = new Uint32Array((nx - 1) * (ny - 1) * 6);
    let o = 0;
    for (let j = 0; j < ny - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        const a = j * nx + i, b2 = a + 1, c = a + nx, d = c + 1;
        idx[o++] = a; idx[o++] = c; idx[o++] = b2;
        idx[o++] = b2; idx[o++] = c; idx[o++] = d;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeVertexNormals();
    const tex = new THREE.Texture(img);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    tex.needsUpdate = true;
    const terrainMat = new THREE.MeshLambertMaterial({ map: tex });
    if (this.radius) clipToDisc(terrainMat, this.radius);
    this.terrain = new THREE.Mesh(geo, terrainMat);
    scene.add(this.terrain);
    scene.add(this.radius ? this.buildDiscSkirt() : this.buildSkirt());

    this.sunLight = new THREE.DirectionalLight(0xffffff, 1);
    this.hemi = new THREE.HemisphereLight(0xbfd4ff, 0x4a4030, 1);
    scene.add(this.sunLight, this.sunLight.target, this.hemi);
    scene.fog = new THREE.Fog(0xffffff, 30000, 90000);

    this.buildClouds();
    this.buildLabels();

    if (this.preview) this.setupOrbit(); else this.setupControls();

    this.resize = this.resize.bind(this);
    if (this.preview) {
      this.ro = new ResizeObserver(this.resize);
      this.ro.observe(this.host);
      // Pas de rendu quand la carte est hors de l'écran.
      this.io = new IntersectionObserver(([e]) => { this.visible = e.isIntersecting; });
      this.io.observe(this.host);
    } else addEventListener('resize', this.resize);
    this.resize();
    this.refresh();
    this.clock = new THREE.Clock();
    renderer.setAnimationLoop(() => this.frame());
    this.$('.v3d-loading').remove();
  }

  // Caméra : depuis l'aval (nord-est), regard vers le Donon en remontant la vallée.
  setupControls() {
    const { camera, meta } = this;
    const canvas = this.renderer.domElement;
    const controls = new OrbitControls(camera, canvas);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = THREE.MathUtils.degToRad(86);
    controls.minDistance = 600;
    controls.maxDistance = 45000;
    controls.zoomToCursor = true;
    controls.target.set(0, (meta.min + meta.max) / 2, 0);
    const far = innerWidth < innerHeight ? 1.6 : 1;
    const [px, py, pz] = this.opts.view.camera ?? [9000, 6500, -7500];
    camera.position.set(px * far, py * far, pz * far);
    controls.addEventListener('change', () => this.keepAboveGround());
    this.controls = controls;
  }

  // Aperçu : orbite autour du sommet. Le glisser horizontal tourne la caméra et laisse le défilement vertical
  // de la page au navigateur (touch-action: pan-y) ; à la souris, le glisser vertical incline aussi la vue.
  setupOrbit() {
    const { lat, lon, alt } = this.opts.pivot;
    const { x, z } = this.toScene(lon, lat);
    this.pivot = new THREE.Vector3(x, Math.max(alt ?? 0, this.heightAt(x, z)), z);
    const [cx, , cz] = this.opts.view.camera ?? [9000, 6500, -7500];
    // Même direction que la vue plein écran (depuis la vallée vers le sommet).
    this.orbit = { yaw: Math.atan2(cx, cz), pitch: THREE.MathUtils.degToRad(26), dist: 3600, vel: 0, auto: !matchMedia('(prefers-reduced-motion: reduce)').matches };
    const canvas = this.renderer.domElement;
    canvas.style.touchAction = 'pan-y';
    let drag = null;
    const down = (e) => {
      if (e.button > 0) return;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), mouse: e.pointerType === 'mouse' };
      this.orbit.auto = false;
      this.orbit.vel = 0;
      if (drag.mouse) canvas.setPointerCapture(e.pointerId);
    };
    const move = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const w = Math.max(200, this.host.clientWidth);
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      const now = performance.now(), dt = Math.max(1, now - drag.t);
      const dyaw = (-dx / w) * Math.PI;
      this.orbit.yaw += dyaw;
      this.orbit.vel = (dyaw / dt) * 16;
      if (drag.mouse) this.orbit.pitch = clamp(this.orbit.pitch + (dy / w) * 1.5, THREE.MathUtils.degToRad(6), THREE.MathUtils.degToRad(70));
      Object.assign(drag, { x: e.clientX, y: e.clientY, t: now });
    };
    const up = (e) => { if (drag && e.pointerId === drag.id) drag = null; };
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', () => { drag = null; this.orbit.vel = 0; });
    this.placeOrbitCamera();
  }

  placeOrbitCamera() {
    const { yaw, pitch, dist } = this.orbit;
    const c = this.camera.position;
    c.set(
      this.pivot.x + Math.sin(yaw) * Math.cos(pitch) * dist,
      this.pivot.y + Math.sin(pitch) * dist,
      this.pivot.z + Math.cos(yaw) * Math.cos(pitch) * dist,
    );
    this.keepAboveGround();
    this.camera.lookAt(this.pivot);
  }

  // Socle sous le relief (effet maquette).
  buildSkirt() {
    const { nx, ny } = this.meta;
    const base = this.meta.min - 250;
    const edges = [];
    for (let i = 0; i < nx; i++) edges.push([i, 0]);
    for (let j = 1; j < ny; j++) edges.push([nx - 1, j]);
    for (let i = nx - 2; i >= 0; i--) edges.push([i, ny - 1]);
    for (let j = ny - 2; j >= 0; j--) edges.push([0, j]);
    const pos = [];
    const col = [];
    for (let k = 0; k < edges.length; k++) {
      const [i, j] = edges[k];
      const x = -this.w / 2 + (i / (nx - 1)) * this.w;
      const z = -this.h / 2 + (j / (ny - 1)) * this.h;
      pos.push(x, this.elev[j * nx + i], z, x, base, z);
      col.push(0.42, 0.35, 0.28, 0.25, 0.2, 0.17);
    }
    const idx = [];
    for (let k = 0; k < edges.length - 1; k++) {
      const a = k * 2;
      idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx);
    return new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: false }));
  }

  // Socle de l'aperçu : paroi le long du cercle, du relief jusqu'à la base.
  buildDiscSkirt() {
    const R = this.radius, N = 512;
    const base = this.meta.min - 250;
    const pos = [], col = [], idx = [];
    for (let k = 0; k <= N; k++) {
      const a = (k / N) * Math.PI * 2;
      const x = Math.sin(a) * R, z = Math.cos(a) * R;
      pos.push(x, this.heightAt(x, z), z, x, base, z);
      col.push(0.42, 0.35, 0.28, 0.25, 0.2, 0.17);
      if (k < N) { const i = k * 2; idx.push(i, i + 1, i + 2, i + 2, i + 1, i + 3); }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx);
    return new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: false }));
  }

  /** Altitude du relief (interpolation bilinéaire) en coordonnées de scène. */
  heightAt(x, z) {
    const { nx, ny } = this.meta;
    const fi = clamp(((x + this.w / 2) / this.w) * (nx - 1), 0, nx - 1.001);
    const fj = clamp(((z + this.h / 2) / this.h) * (ny - 1), 0, ny - 1.001);
    const i = Math.floor(fi), j = Math.floor(fj), u = fi - i, v = fj - j;
    const e = this.elev, k = j * nx + i;
    return (e[k] * (1 - u) + e[k + 1] * u) * (1 - v) + (e[k + nx] * (1 - u) + e[k + nx + 1] * u) * v;
  }

  toScene(lon, lat) {
    const [X, Y] = toL93(lon, lat);
    return { x: X - this.cx, z: -(Y - this.cy) };
  }

  buildClouds() {
    const step = 3;
    const { nx, ny } = this.meta;
    const cnx = Math.floor((nx - 1) / step) + 1, cny = Math.floor((ny - 1) / step) + 1;
    const geo = new THREE.PlaneGeometry(((cnx - 1) * step * this.w) / (nx - 1), ((cny - 1) * step * this.h) / (ny - 1), cnx - 1, cny - 1);
    geo.rotateX(-Math.PI / 2);
    geo.translate(-this.w / 2 + ((cnx - 1) * step * this.w) / (nx - 1) / 2, 0, -this.h / 2 + ((cny - 1) * step * this.h) / (ny - 1) / 2);
    const n = cnx * cny;
    const p = geo.attributes.position;
    const ground = new Float32Array(n);
    for (let k = 0; k < n; k++) ground[k] = this.heightAt(p.getX(k), p.getZ(k));
    geo.setAttribute('aGround', new THREE.BufferAttribute(ground, 1));
    geo.setAttribute('aTop', new THREE.BufferAttribute(new Float32Array(n), 1));
    geo.setAttribute('aDens', new THREE.BufferAttribute(new Float32Array(n), 1));
    this.cloudUniforms = {
      uTime: { value: 0 },
      uSun: { value: new THREE.Vector3(0, 1, 0) },
      uSunColor: { value: new THREE.Color(1, 1, 1) },
      uAmbient: { value: new THREE.Color(0.6, 0.6, 0.7) },
      uFogColor: { value: new THREE.Color(1, 1, 1) },
      uFogFar: { value: 90000 },
      uRadius: { value: this.radius ?? 1e9 },
    };
    const mat = new THREE.ShaderMaterial({
      vertexShader: CLOUD_VERT, fragmentShader: CLOUD_FRAG, uniforms: this.cloudUniforms,
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
    });
    this.clouds = new THREE.Mesh(geo, mat);
    this.clouds.renderOrder = 2;
    this.clouds.frustumCulled = false;
    this.scene.add(this.clouds);
  }

  buildLabels() {
    // Aperçu : pas d'étiquettes affichées, mais les villages servent au calcul de la couche.
    const box = this.$('.v3d-labels');
    this.labels = this.opts.points.map((pt) => {
      const { x, z } = this.toScene(pt.lon, pt.lat);
      const el = document.createElement('div');
      el.className = `v3d-label ${pt.kind}`;
      // Aperçu : seulement les sommets du disque (les villages servent au calcul de la couche).
      const shown = !this.preview || (pt.kind === 'site' && (!this.radius || Math.hypot(x, z) < this.radius - 200));
      if (shown) box?.append(el);
      return { pt, x, z, ground: this.heightAt(x, z), el, y: 0, shown };
    });
  }

  // ---------- Couche nuageuse ----------

  /** Hauteur prévue au-dessus de chaque village à l'heure choisie. */
  forecastLayer() {
    const vals = [];
    for (const l of this.labels ?? []) {
      if (l.pt.kind !== 'village') continue;
      const s = l.pt.series?.[this.hourIdx];
      if (!s || s.seaCC == null) continue;
      const has = s.top != null && s.top > (s.ground ?? l.ground) + 15; // même règle que layerOfView (forecast.js)
      vals.push({ l, top: has ? s.top : null, cc: s.seaCC });
    }
    // Chiffre affiché : la couche au droit du sommet du lieu, comme le schéma et le tableau (layerAt, forecast.js).
    const site = this.opts.site ?? this.opts.pivot;
    const villages = (this.labels ?? []).filter((l) => l.pt.kind === 'village').map((l) => l.pt);
    const at = site ? layerAt(villages, site, this.hourIdx) : null;
    return { vals, at: at && at.seaCC >= LAYER_MIN_CC ? at.top : null };
  }

  refresh() {
    const t = new Date(this.opts.times[this.hourIdx]);
    const f = this.forecastLayer();
    // Statut (en-tête) et curseur manuel.
    const dayLabel = this.opts.days.find((x) => x.d === this.day)?.long ?? '';
    let status;
    if (this.manual) status = `couche simulée à ${this.manualTop} m`;
    else if (f.at != null) {
      const name = this.opts.site?.name;
      status = `couche jusqu’à ≈ ${f.at} m${name ? ` sous le ${name}` : ''}`;
    } else if (f.vals.some((v) => v.top != null)) status = 'couche basse dans une partie de la vallée seulement';
    else status = f.vals.length ? 'pas de couche basse prévue' : 'prévisions des villages indisponibles';
    if (!this.preview) this.$('.v3d-status').textContent = `${dayLabel} ${fmtHour.format(t)} · ${status}`;
    if (!this.preview) this.$('.v3d-alt-out').textContent = this.manual ? `${this.manualTop} m` : f.at != null ? `${f.at} m` : '–';
    if (!this.scene) return;

    // Soleil et ambiance.
    const { lat, lon } = this.opts.pivot ?? this.opts.points[0];
    const sp = sunPosition(t, lat, lon);
    const elevDeg = THREE.MathUtils.radToDeg(sp.alt);
    const L = lighting(elevDeg);
    const dir = new THREE.Vector3(Math.sin(sp.az) * Math.cos(sp.alt), Math.max(0.03, Math.sin(sp.alt)), -Math.cos(sp.az) * Math.cos(sp.alt)).normalize();
    this.sunLight.position.copy(dir).multiplyScalar(30000);
    this.sunLight.color.setRGB(...L.sun);
    this.sunLight.intensity = 2.2 * Math.max(L.dusk, 0.0);
    this.hemi.color.setRGB(...L.amb);
    this.hemi.groundColor.setRGB(L.amb[0] * 0.5, L.amb[1] * 0.45, L.amb[2] * 0.4);
    this.hemi.intensity = 2.0;
    this.scene.fog.color.setRGB(...L.skyLow);
    const u = this.cloudUniforms;
    u.uSun.value.copy(dir);
    u.uSunColor.value.setRGB(...L.sun);
    u.uAmbient.value.setRGB(...L.amb.map((c) => c * 0.95));
    u.uFogColor.value.setRGB(...L.skyLow);
    const css = (c) => `rgb(${c.map((v) => Math.round(clamp(v, 0, 1) * 255)).join(',')})`;
    this.$('.v3d-sky').style.background = `linear-gradient(180deg, ${css(L.skyTop)} 0%, ${css(L.skyLow)} 100%)`;
    this.host.classList.toggle('night', elevDeg < -4);

    // Hauteur de la couche en chaque point : interpolation entre les villages (inverse du carré de la distance).
    const geo = this.clouds.geometry;
    const P = geo.attributes.position, T = geo.attributes.aTop, D = geo.attributes.aDens;
    const pts = this.manual
      ? null
      : f.vals.map((v) => ({
        x: v.l.x, z: v.l.z,
        top: v.top ?? v.l.ground - 60,
        dens: v.top != null ? clamp(0.35 + ((v.cc - 25) / 50) * 0.65, 0.35, 1) : 0,
      }));
    const L2 = 1800 ** 2;
    for (let k = 0; k < P.count; k++) {
      if (!pts) { T.array[k] = this.manualTop; D.array[k] = 1; continue; }
      if (!pts.length) { T.array[k] = -1000; D.array[k] = 0; continue; }
      const x = P.getX(k), z = P.getZ(k);
      let sw = 0, st = 0, sd = 0;
      for (const q of pts) {
        const w = 1 / ((x - q.x) ** 2 + (z - q.z) ** 2 + L2);
        sw += w; st += w * q.top; sd += w * q.dens;
      }
      T.array[k] = st / sw;
      D.array[k] = sd / sw;
    }
    T.needsUpdate = true;
    D.needsUpdate = true;

    // Étiquettes.
    for (const l of this.labels) {
      const { pt } = l;
      if (pt.kind === 'site') {
        l.el.innerHTML = `<b>${pt.name}</b><span>${pt.alt ?? Math.round(l.ground)} m</span>`;
        l.y = l.ground + 40;
        continue;
      }
      const v = f.vals.find((x) => x.l === l);
      const top = this.manual ? this.manualTop : v?.top;
      l.el.innerHTML = `<b>${pt.name}</b><span>${this.manual ? `${Math.round(l.ground)} m` : v == null ? '–' : top != null ? `couche ${Math.round(top / 10) * 10} m` : 'dégagé'}</span>`;
      l.el.classList.toggle('under', top != null && top > l.ground);
      l.y = Math.max(l.ground, top ?? 0) + 30;
    }
  }

  keepAboveGround() {
    const c = this.camera.position;
    const g = this.heightAt(c.x, c.z) + 80;
    if (c.y < g) c.y = g;
  }

  resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // Écran en portrait : on recule pour voir toute la vallée.
    this.camera.fov = this.preview ? 42 : w < h ? 55 : 42;
    this.camera.updateProjectionMatrix();
  }

  frame() {
    const dt = Math.min(0.1, this.clock.getDelta());
    this.elapsed = (this.elapsed ?? 0) + dt;
    if (this.preview) {
      if (this.paused || this.visible === false) return;
      const o = this.orbit;
      if (o.auto) o.yaw += dt * THREE.MathUtils.degToRad(4);
      else if (Math.abs(o.vel) > 1e-5) { o.yaw += o.vel; o.vel *= 0.92; }
      this.placeOrbitCamera();
      this.cloudUniforms.uTime.value = this.elapsed;
      this.renderer.render(this.scene, this.camera);
      this.placeLabels();
      return;
    }
    this.controls.update();
    this.cloudUniforms.uTime.value = this.elapsed;
    this.renderer.render(this.scene, this.camera);
    this.placeLabels();
  }

  placeLabels() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    const v = new THREE.Vector3();
    for (const l of this.labels) {
      if (!l.shown) continue;
      v.set(l.x, l.y, l.z).project(this.camera);
      const vis = v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1;
      l.el.style.visibility = vis ? 'visible' : 'hidden';
      if (vis) l.el.style.transform = `translate(${((v.x + 1) / 2) * w}px, ${((1 - v.y) / 2) * h}px)`;
    }
  }

  dispose() {
    this.disposed = true;
    removeEventListener('resize', this.resize);
    this.ro?.disconnect();
    this.io?.disconnect();
    if (!this.renderer) return;
    this.renderer.setAnimationLoop(null);
    this.controls?.dispose();
    this.scene.traverse((o) => {
      o.geometry?.dispose();
      if (o.material) { o.material.map?.dispose(); o.material.dispose(); }
    });
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
