import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';

// ---------------------------------------------------------------- reglas de la serie
const LAP = 40000;                 // km por vuelta
const START_LON = -99.1, LAT = 20; // CDMX, la ruta va al este por ~20°N
const MUNDO3D = /mundo3d/.test(location.search + location.hash);   // 🏔️ PRUEBA: mundo 3D con detalle al acercarte (solo con ?mundo3d)
const KM_PER_DEG = 104.6;          // igual que en los videos (ep04/shots/race.mjs)
// km -> longitude. Up to Laos (21035 km) it is the same scale as the videos (104.6 km/°); the stretch
// nobody has run yet (Laos -> Pacific -> CDMX) is a bit longer so that one lap is exactly 40,000 km.
const BREAK_KM = 21035, BREAK_LON = 102.0, KM_PER_DEG2 = (LAP - BREAK_KM) / (START_LON + 360 - BREAK_LON);
const lonOf = (km) => { const k = km % LAP; const l = k <= BREAK_KM ? START_LON + k / KM_PER_DEG : BREAK_LON + (k - BREAK_KM) / KM_PER_DEG2;
  return ((l + 180) % 360 + 360) % 360 - 180; };
const PLACES = [[0,'CDMX'],[314,'VERACRUZ'],[994,'MÉRIDA'],[1750,'LA HABANA'],[2300,'OCÉANO ATLÁNTICO'],[2803,'HAITÍ'],[3452,'PUERTO RICO'],[7908,'CABO VERDE'],[8700,'MAURITANIA'],[10050,'TOMBUCTÚ'],[13770,'JARTUM'],[14260,'MAR ROJO'],[14530,'ARABIA'],[16412,'OMÁN'],[16851,'MAR ARÁBIGO'],[17991,'MUMBAI'],[19466,'BAHÍA DE BENGALA'],[20146,'MYANMAR'],[21035,'LAOS'],[21751,'MAR DE CHINA'],[23303,'FILIPINAS'],[23899,'OCÉANO PACÍFICO'],[26251,'ISLAS MARIANAS'],[28745,'ISLA WAKE'],[31598,'ATOLÓN JOHNSTON'],[33269,'HAWÁI'],[38586,'REVILLAGIGEDO'],[39260,'PUERTO VALLARTA']];
const placeAt = (km) => { let p = PLACES[0]; for (const q of PLACES) if ((km % LAP) >= q[0]) p = q; return p[1]; };
const fmt = (n) => Math.floor(n).toLocaleString('es-MX');
// odometer: km with meters, so you can watch it go up (≈3 m/s running, ≈0.3 m/s walking)
const fmtKm = (n) => n.toLocaleString('es-MX', { minimumFractionDigits: 3, maximumFractionDigits: 3 }) + ' km';

// if the data file didn't arrive (bad connection), fetch it again before starting
if (!window.LGV) { for (let i = 0; i < 4 && !window.LGV; i++) { try {
  const t = await (await fetch('data.js?v=' + Date.now(), { cache: 'no-store' })).text(); (0, eval)(t); } catch (e) { await new Promise((r) => setTimeout(r, 1500)); } } }
if (!window.LGV) { const L = document.getElementById('loading'); L.classList.add('err'); L.querySelector('.ltip').textContent = 'Sin conexión · recarga la página'; throw new Error('sin datos'); }
const RUN = window.LGV.runners;
// Real time: every comment puts 1 hour in the runner's tank. While there are hours left they RUN at
// 40 km/h; when the tank is empty they WALK at 10 km/h, and never stop. segs = running stretches, in
// epoch minutes [[start, end], ...] (from ig_sync.py). Everything is computed live, so they keep moving.
const RUN_KM = 40, WALK_KMH = 10;  // series rule (2026-12-01): running = 40 km/h, walking = 10 km/h
const nowMin = () => Date.now() / 60000;
function kmNow(r) { return kmAt(r, nowMin()); }
// ❤️ community TURBO windows [start, end] in minutes: whoever is running goes at double speed inside them
const BOOSTS = window.LGV.boosts || {}, TURBOS = BOOSTS.turbos || [];
if (location.hash === '#turbodemo') TURBOS.push([Date.now() / 60000 - 10, Date.now() / 60000 + 50]);   // (test: a turbo on right now)
TURBOS.sort((p, q) => p[0] - q[0]);
const turboMin = (a, b) => { let m = 0, end = -Infinity;          // windows sorted by start; overlaps count once (like the bot)
  for (const [s, e] of TURBOS) { const x = Math.max(a, s, end), y = Math.min(b, e); if (y > x) m += y - x; if (e > end) end = e; } return m; };
const turboNow = () => { const t = nowMin(); return TURBOS.find(([s, e]) => t >= s && t < e) || null; };
var SEASON = window.LGV.season || { n: 1, t0: null }, HALL = window.LGV.hall || [];
function kmAt(r, t) {                                        // km of THIS season (the whole race if there is no season start yet)
  if (r.fant) return fantKm(t);
  if (r.noche) return nocheKm(t, r.gi != null ? r.gi : NS.focus) || 0;
  if (!r.segs && !r.since) return r.km;
  const k = kmAbs(r, t); if (!SEASON.t0) return k;
  if (r.k0s !== r.segs || r.k0 == null) { r.k0 = kmAbs(r, SEASON.t0); r.k0s = r.segs; }
  return Math.max(0, k - r.k0);
}
function kmAbs(r, t) {
  if (!r.segs) return r.since ? Math.max(0, (t - Date.parse(r.since) / 60000) / 60 * WALK_KMH) : r.km;
  let km = 0, at = r.segs[0][0];
  for (const [s, e, x] of r.segs) {
    if (t <= at) break;
    if (s > at) { km += (Math.min(t, s) - at) / 60 * WALK_KMH; at = s; }
    if (x === 0) { at = Math.max(at, e); continue; }                                                   // 👻 frozen by the Fantasma
    if (t > at) { const X = x || 1, dt = Math.min(t, e) - at, tm = turboMin(at, Math.min(t, e));   // x: 🚀 sprint 3, ⚡ energized 1.5
      km += ((dt - tm) * X + tm * Math.max(2, X)) / 60 * RUN_KM; }                                     // ❤️ turbo x2: the higher speed wins
    at = Math.max(at, e);
  }
  if (t > at) km += (t - at) / 60 * WALK_KMH;
  return km;
}
// 👻 LA NOCHE DEL FANTASMA (creator, 2026-12-03; same rules as NOCHE in ig_sync.py): Saturday 5 Dec: 8 pm a 30-min countdown, the Fantasma runs 8:30 to 10:30 pm Mexico City.
// The Fantasma appears 2 km behind the last runner (whoever joined in the 24 h before is immune) and runs at 50 km/h, +3 km/h
// for every runner it catches (up to 110, so a runner on a boost streak can still escape). Whoever it reaches (walking OR running) is frozen 24 h ([t, t+1440, 0] in segs) and then
// carries on. The bot makes it official every 10 min (LGV.noche + the frozen stretch); in between the page catches live.
var NOCHE = Object.assign({ s: 29942070, e: 29942190, kmh: 50, plus: 3, max: 110, back: 2, freeze: 1440, immune: 1440, g0: null, caught: [] }, window.LGV.noche || {});
if (location.hash === '#cuentademo') { const n = Math.floor(Date.now() / 60000); Object.assign(NOCHE, { s: n + 2, e: n + 122, g0: null, caught: [] }); }
if (location.hash === '#nochedemo') { const n = Math.floor(Date.now() / 60000); Object.assign(NOCHE, { s: n - 60, e: n + 60, g0: null, caught: [] }); }
function nocheOn(t = nowMin()) { return t >= NOCHE.s && t < NOCHE.e; }
const NOCHE_PRE = 50;   // ⏳ 7:40 pm CDMX: countdown, night, storm and the escape powers; 8:30 pm the Fantasma comes out
function allNight(t = nowMin()) { return t >= NOCHE.s - NOCHE_PRE && t < NOCHE.e; }   // 🌑 from the countdown to the end the whole planet is night
function frozenAt(r, t = nowMin()) { return r && r.segs ? r.segs.find((g) => g[2] === 0 && t >= g[0] && t < g[1]) || null : null; }
function runningAt(r, t) { return !!(r.segs && r.segs.some((g) => g[2] !== 0 && t >= g[0] && t < g[1])); }
function freezeSegs(segs, f0, f1) {                          // same as freeze() in ig_sync.py: running stretches inside move after f1
  const out = []; let cur = f1, put = false;
  for (const g of segs) { let [s, e, ...rest] = g;
    if (e <= f0) { out.push(g); continue; }
    if (s < f0) { out.push([s, f0, ...rest]); s = f0; }
    if (!put) { out.push([f0, f1, 0]); put = true; }
    const st = Math.max(s, cur); out.push([st, st + (e - s), ...rest]); cur = st + (e - s); }
  if (!put) out.push([f0, f1, 0]);
  return out;
}
const tankLeft = (r) => (r.segs ? r.segs.reduce((m, g) => m + (g[2] === 0 ? 0 : Math.max(0, g[1] - Math.max(g[0], nowMin()))), 0) : 0); // minutes
const isRunning = (r) => (r.noche ? nocheOn() : tankLeft(r) > 0 && !frozenAt(r));
// 🚀 SPRINT: burn 50 hours of the tank to run 1 hour at 120 km/h (once a day, Mexico City time)
const SPRINT_H = 50, SPRINT_KMH = 120;
// a boost can come in pieces (the bot splits it where other bonuses start): join the touching pieces of the same kind
const joinAt = (r, i, ok) => { const S = r.segs; let a = S[i][0], e = S[i][1];
  for (let k = i - 1; k >= 0 && ok(S[k]) && S[k][1] >= a - 0.01; k--) a = S[k][0];
  for (let k = i + 1; k < S.length && ok(S[k]) && S[k][0] <= e + 0.01; k++) e = S[k][1];
  return [a, e, S[i][2]]; };
const isSprintSeg = (g) => g[2] >= 3;
const sprintNow = (r, t = nowMin()) => { if (!r.segs) return null; const i = r.segs.findIndex((g) => isSprintSeg(g) && t >= g[0] && t < g[1]); return i < 0 ? null : joinAt(r, i, isSprintSeg); };
const cdmxDay = (min) => new Date(min * 60000 - 6 * 3600000).toISOString().slice(0, 10);
const sprintToday = (r) => !!(r.segs && r.segs.some((g) => g[2] >= 3 && cdmxDay(g[0]) === cdmxDay(nowMin())));
// 👻 escape powers that night (same as ig_sync.py / noche_fantasma.sql): tramo turbo ≈120 km/h, cans 100 km/h, sprint 25 h (2 that night)
const NOCHE_X = { tramo: 2.99, lata: 2.5 };
const sprintCost = () => (nocheOn() ? SPRINT_H / 2 : SPRINT_H);
const nightSprints = (r) => (r.segs ? r.segs.filter((g) => g[2] >= 3 && g[0] >= NOCHE.s && g[0] < NOCHE.e).length : 0);
const sprintUsed = (r) => (nocheOn() ? nightSprints(r) >= 2 : sprintToday(r));
const enKmh = (seg) => Math.round(RUN_KM * (seg && seg[2] ? seg[2] : 1.5));
const canKmh = () => (allNight() ? Math.round(RUN_KM * NOCHE_X.lata) : 60), tramoKmh = () => (allNight() ? 120 : 60);
// 🚌 a convoy stretch carries a +0.0001 tag on its speed (ig_sync.py convoy_x), so it isn't mistaken for a can or a pass bonus
const isConvoy = (x) => x > 1 && x < 2.4 && Math.round(x * 1e4) % 10 === 1;
const speedTxt = (r) => (frozenAt(r) ? ' · 👻 ATRAPADO' : sprintNow(r) ? ' · 🚀 120 km/h' : isRunning(r) ? (turboNow() ? ' · 🔥 80 km/h' : energyNow(r) ? ` · ${isConvoy(energyNow(r)[2]) ? '🚌' : '⚡'} ${enKmh(energyNow(r))} km/h` : ' · 40 km/h') : ' · 10 km/h');
const fmtLeft = (m) => { const h = Math.floor(m / 60), d = Math.floor(h / 24);
  return d >= 1 ? `${d} d ${h % 24} h` : h >= 1 ? `${h} h ${Math.round(m % 60)} min` : `${Math.round(m)} min`; };
// live ranking: by km right now (ties: who entered first)
function rerank() { RUN.forEach((r) => (r.km = kmNow(r)));
  RUN.sort((a, b) => b.km - a.km || (a.segs ? a.segs[0][0] : 9e15) - (b.segs ? b.segs[0][0] : 9e15));
  RUN.forEach((r, i) => (r.pos = i + 1)); }
rerank();
// "updated N min ago" (when the data comes from Instagram it updates on its own)
const ago = (iso) => { const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  return m < 1 ? 'ahora mismo' : m < 60 ? `hace ${m} min` : m < 1440 ? `hace ${Math.round(m / 60)} h` : `hace ${Math.round(m / 1440)} días`; };
var ONLINE_N = 0, DAY_N = 0;                                 // 🟢 people with the game open right now · 👥 different players in the last 24 h (lgv_presence)
// 📊 the line under the title, as little pills (creator, 2026-12-04: «mejora la barra»): live · played today · runners · last update
const subTxt = () => (ONLINE_N > 0 ? `<span class="spill live" title="Viendo la carrera ahora mismo"><i></i>${fmt(ONLINE_N)} EN VIVO</span>` : '')
  + (DAY_N > 0 ? `<span class="spill" title="Jugaron en las últimas 24 horas">👥 ${fmt(DAY_N)} hoy</span>` : '')
  + `<span class="spill" title="Corredores en la carrera">🏃 ${fmt(RUN.length)} corredores</span>`
  + (window.LGV.updated ? `<span class="spill dim" title="Última vez que se contaron los comentarios">🔄 ${ago(window.LGV.updated).replace('hace ', '')}</span>` : '');
document.getElementById('sub').innerHTML = subTxt(); setInterval(() => (document.getElementById('sub').innerHTML = subTxt()), 60000);
const hash = (s, k = 0) => { let h = 2166136261 ^ k; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return ((h >>> 0) % 10000) / 10000; };

// ---------------------------------------------------------------- escena
const R = 10;
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, logarithmicDepthBuffer: true });
const PHONE = matchMedia('(max-width: 760px), (pointer: coarse)').matches;
// 📱 on a phone the buttons stay hidden while it loads and during the opening, and fade in a second after it
document.body.classList.add('intro'); setTimeout(() => document.body.classList.remove('intro'), 25000);   // (safety net)
renderer.setPixelRatio(Math.min(devicePixelRatio, PHONE ? 1.25 : 2));   // a 3x phone screen would draw 4x more pixels than needed
renderer.setSize(innerWidth, innerHeight);
document.body.appendChild(renderer.domElement);
const labels = new CSS2DRenderer();
labels.setSize(innerWidth, innerHeight);
Object.assign(labels.domElement.style, { position: 'fixed', top: 0, left: 0, pointerEvents: 'none' });
document.body.appendChild(labels.domElement);

const scene = new THREE.Scene();
let STARS = null;
scene.fog = new THREE.Fog(0xD6EEFF, 1e4, 2e4); // only switched on when you are close to the ground
const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.0005, 500);
const controls = new OrbitControls(camera, renderer.domElement);
// freer movement: drag to orbit, right-drag / two fingers to move the map, zoom goes where you point
controls.enableDamping = true; controls.dampingFactor = 0.14;
controls.enablePan = false; controls.screenSpacePanning = true; // panning is switched on once you are down near the map controls.zoomToCursor = true; controls.zoomSpeed = 1.3;
controls.minDistance = 11.2; controls.maxDistance = 60;
controls.autoRotate = true; controls.autoRotateSpeed = 0.35;
// 🌍 world view: spin the globe freely in any direction, over the poles too (OrbitControls stops at them).
// One finger / left button spins it, with a bit of inertia; two fingers still zoom. Down on the road OrbitControls takes over.
const spin = { id: null, x: 0, y: 0, vx: 0, vy: 0, n: 0 };
function spinBy(dx, dy) {
  const alt = camera.position.length() - R, k = Math.PI / innerHeight * THREE.MathUtils.clamp(alt / (R * 2.2), 0.08, 1.2);
  const fwd = camera.position.clone().negate().normalize(), right = fwd.clone().cross(camera.up).normalize();
  const q = new THREE.Quaternion().setFromAxisAngle(camera.up, -dx * k).multiply(new THREE.Quaternion().setFromAxisAngle(right, -dy * k));   // like grabbing the globe: drag down = north comes into view
  camera.position.applyQuaternion(q); setCamUp(camera.up.clone().applyQuaternion(q).normalize());
}
renderer.domElement.addEventListener('pointerdown', (e) => {
  spin.n++;
  // far from the ground (over ~750 km up) a drag always spins the planet freely, even from a close-up view: the camera
  // lets go of the spot it was looking at and becomes the world view (runs first, before OrbitControls sees the press)
  if (focused && spin.n === 1 && !flight && !(e.pointerType === 'mouse' && e.button !== 0) && camera.position.length() - R > 1.2 &&
      !(typeof street !== 'undefined' && street.grp.visible)) {
    focused = false; controls.enableRotate = false; controls.enablePan = false; controls.minDistance = 11.2; controls.maxPolarAngle = Math.PI;
    if (live) { live.free = true; live.glide = null; } if (typeof markMode === 'function') markMode('space'); followBtn(); }
  if (focused || spin.n > 1 || (e.pointerType === 'mouse' && e.button !== 0)) { spin.id = null; return; }
  spin.id = e.pointerId; spin.x = e.clientX; spin.y = e.clientY; spin.vx = spin.vy = 0; spin.t = performance.now(); controls.autoRotate = false; flight = null;
}, { capture: true });
renderer.domElement.addEventListener('pointermove', (e) => {
  if (e.pointerId !== spin.id || focused) return;
  const now = performance.now(), ms = Math.max(8, now - spin.t), dx = e.clientX - spin.x, dy = e.clientY - spin.y;
  spin.x = e.clientX; spin.y = e.clientY; spin.t = now;
  spinBy(dx, dy);
  // the release speed in pixels per millisecond, smoothed and capped, so a quick flick never sends the world flying
  const cap = (v) => THREE.MathUtils.clamp(v, -1.5, 1.5);
  spin.vx = cap(spin.vx * 0.5 + (dx / ms) * 0.5); spin.vy = cap(spin.vy * 0.5 + (dy / ms) * 0.5);
});
const spinEnd = (e) => { spin.n = Math.max(0, spin.n - 1);
  if (e.pointerId === spin.id) { spin.id = null; if (performance.now() - spin.t > 90) spin.vx = spin.vy = 0; } };   // stopped before letting go: no glide
addEventListener('pointerup', spinEnd); addEventListener('pointercancel', spinEnd);
controls.addEventListener('start', () => { controls.autoRotate = false; if (flight && flight.upTo) setCamUp(flight.upTo); flight = null; });

const ambient = new THREE.AmbientLight(0xD9CCFF, 2.0); scene.add(ambient); const AMB_DAY = new THREE.Color(0xD9CCFF), AMB_NIGHT = new THREE.Color(0x8F82E6);    // night side: just a soft purple tint, still colourful
const sun = new THREE.DirectionalLight(0xFFF6E8, 1.1); scene.add(sun);
// where the sun is right now (real UTC time and date): the lit half of the planet is the real daytime half
function sunDirNow() {
  const d = new Date(), doy = (Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(d.getUTCFullYear(), 0, 0)) / 864e5;
  const decl = -23.44 * Math.cos(2 * Math.PI / 365 * (doy + 10)), h = d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600;
  const lon = ((12 - h) * 15 + 540) % 360 - 180, phi = (90 - decl) * Math.PI / 180, th = (lon + 180) * Math.PI / 180;
  return new THREE.Vector3(-Math.sin(phi) * Math.cos(th), Math.cos(phi), Math.sin(phi) * Math.sin(th));
}
const SUN = sunDirNow(); sun.position.copy(SUN).multiplyScalar(60);
setInterval(() => { SUN.copy(sunDirNow()); sun.position.copy(SUN).multiplyScalar(60); updateCityLights(); }, 60000);

// estrellas
{ const g = new THREE.BufferGeometry(), p = [];
  for (let i = 0; i < 700; i++) { const v = new THREE.Vector3().randomDirection().multiplyScalar(150 + Math.random() * 80); p.push(v.x, v.y, v.z); }
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  STARS = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 0.7, transparent: true, opacity: 0.8 })); scene.add(STARS); }

// rampa de toon (3 tonos, como el sombreado plano de la serie)
const ramp = (() => { const d = new Uint8Array([90, 175, 255]); const t = new THREE.DataTexture(d, 3, 1, THREE.RedFormat); t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true; return t; })();
const toon = (color, extra = {}) => new THREE.MeshToonMaterial({ color, gradientMap: ramp, ...extra });
const outline = (mesh, w = 1.08) => { const o = new THREE.Mesh(mesh.geometry, new THREE.MeshBasicMaterial({ color: 0x1A0A10, side: THREE.BackSide })); o.scale.setScalar(w); mesh.add(o); return mesh; };

// latitud/longitud -> punto en la esfera
const toVec = (lat, lon, r = R) => { const phi = (90 - lat) * Math.PI / 180, th = (lon + 180) * Math.PI / 180;
  return new THREE.Vector3(-r * Math.sin(phi) * Math.cos(th), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(th)); };

// ---------------------------------------------------------------- textura del mundo (tinta gruesa)
// ---------------------------------------------------------------- land colours: climates, deserts, mountains, texture
// Drawn in lon/lat so the same painting works for the whole world image and for the detailed close-up patch.
// P(lon, lat) -> canvas pixel, ppd = pixels per degree, box = [lonMin, lonMax, latMin, latMax] being drawn.
const CLIMATE = [[90, '#EEF6FB'], [70, '#EEF6FB'], [64, '#BFD3B0'], [57, '#5C9B5E'], [47, '#6DB35F'], [36, '#84C565'],
  [26, '#A7C46B'], [16, '#86BC5C'], [8, '#3F9D4F'], [0, '#37944A'], [-8, '#3F9D4F'], [-16, '#86BC5C'], [-26, '#A7C46B'],
  [-38, '#84C565'], [-52, '#6DB35F'], [-60, '#EEF6FB'], [-90, '#EEF6FB']];
const DESERTS = [ // [lon, lat, radius lon, radius lat] soft sand blobs
  [8, 23, 20, 7], [-6, 25, 9, 5], [24, 25, 10, 6], [30, 20, 6, 5], [47, 23, 9, 6], [56, 22, 5, 4], [62, 30, 6, 3], [71, 27, 4, 3],
  [104, 43, 13, 4], [82, 39, 7, 3], [132, -25, 14, 7], [121, -23, 5, 5], [20, -23, 6, 5], [15, -20, 3, 6],
  [-110, 31, 6, 4], [-103, 28, 4, 4], [-70, -23, 2, 7], [-68, -42, 3, 5], [44, 9, 4, 3]];
const ICE = [[-41, 73, 13, 9], [-58, 80, 20, 4], [80, 78, 40, 3]];     // Greenland, Ellesmere, Arctic islands
const RANGES = [ // mountain chains drawn as little ink peaks with snow
  [[-123, 55], [-116, 47], [-110, 41], [-106, 35]], [[-106, 28], [-102, 23], [-99, 19.3], [-97, 17]], [[-90, 15], [-85, 13]],
  [[-77, 8], [-78, -3], [-75, -12], [-69, -18], [-70, -30], [-71, -40], [-73, -48]], [[6, 45], [10, 46.5], [14, 47]],
  [[-8, 31], [-2, 33], [6, 35.5]], [[42, 43], [47, 42]], [[60, 50], [59, 58], [63, 66]], [[45, 35], [51, 31], [57, 27]],
  [[70, 36], [76, 34], [81, 30], [87, 28], [93, 28]], [[95, 33], [100, 31], [103, 27]], [[146, -37], [150, -31], [148, -22]],
  [[36, -3], [37, 4], [39, 9]], [[-75, 44], [-80, 38], [-83, 35]], [[23, 46], [26, 45.5]], [[140, 36], [137, 36]]];
function paintLand(x, P, ppd, box, path) {
  x.save(); x.clip(path);
  const [lo0, lo1, la0, la1] = box, y0 = P(0, 90)[1], y1 = P(0, -90)[1], [ax] = P(lo0, 0), [bx] = P(lo1, 0);
  // cartoon style: one bright flat green, plus flat sand and snow patches with an ink edge (no gradients, no specks)
  x.fillStyle = '#7CC86A'; x.fillRect(ax, P(0, la1)[1], bx - ax, P(0, la0)[1] - P(0, la1)[1]);
  const patchy = (lon, lat, rl, rb, color) => { if (lon + rl < lo0 - 2 || lon - rl > lo1 + 2 || lat + rb < la0 - 2 || lat - rb > la1 + 2) return;
    const [cx, cy] = P(lon, lat); x.beginPath();
    for (let i = 0; i <= 24; i++) { const a = i / 24 * Math.PI * 2, w = 0.82 + 0.18 * Math.sin(a * 3 + lon) * Math.cos(a * 2 + lat);
      const px = cx + Math.cos(a) * rl * ppd * w, py = cy + Math.sin(a) * rb * ppd * w; i ? x.lineTo(px, py) : x.moveTo(px, py); }
    x.closePath(); x.fillStyle = color; x.fill(); x.lineWidth = Math.max(2, ppd * 0.18); x.strokeStyle = 'rgba(26,10,16,.55)'; x.stroke(); };
  for (const [lon, lat, rl, rb] of DESERTS) patchy(lon, lat, rl * 0.85, rb * 0.85, '#F2CF7A');
  for (const [lon, lat, rl, rb] of ICE) patchy(lon, lat, rl, rb, '#FFFFFF');
  for (const lat of [-90, 90]) { const [, py] = P(0, lat * 0.78); x.fillStyle = '#FFFFFF'; // polar caps
    if (lat > 0) x.fillRect(ax, P(0, 90)[1], bx - ax, py - P(0, 90)[1]); else x.fillRect(ax, py, bx - ax, P(0, -90)[1] - py); }
  // mountains: little ink peaks with snow along each chain (only on the world view; up close there are 3D mountains)
  if (ppd > 40) { x.restore(); return; }                             // (the close-up map pieces skip them: a flat drawing that big looks like a sticker)
  const pk = Math.max(5, ppd * 0.55), step = 1.4;
  x.lineJoin = 'round'; x.lineWidth = Math.max(1.5, pk * 0.16);
  for (const chain of RANGES) for (let i = 0; i < chain.length - 1; i++) {
    const [a, b] = [chain[i], chain[i + 1]], len = Math.hypot(b[0] - a[0], b[1] - a[1]), k = Math.max(1, Math.round(len / step));
    for (let j = 0; j < k; j++) { const t = (j + 0.5) / k, lon = a[0] + (b[0] - a[0]) * t + (hash('mx' + i + j + a[0]) - .5) * 0.6, lat = a[1] + (b[1] - a[1]) * t + (hash('my' + i + j + a[1]) - .5) * 0.6;
      if (lon < lo0 - 1 || lon > lo1 + 1 || lat < la0 - 1 || lat > la1 + 1) continue;
      const [px, py] = P(lon, lat), h = pk * (0.8 + hash('mh' + i + j) * 0.5);
      // ⛰️ a little cartoon range: two smaller peaks behind, a big one in front; each with a sunny and a shady side
      // and a zigzag snow cap, all with an ink edge (reads as a mountain even when the globe is seen at an angle)
      const peak = (cx, cy, s, sun, shade) => {
        const L = [cx - s * 0.62, cy + s * 0.36], T = [cx, cy - s * 0.66], Rt = [cx + s * 0.62, cy + s * 0.36];
        x.beginPath(); x.moveTo(...L); x.lineTo(...T); x.lineTo(cx + s * 0.05, cy + s * 0.36); x.closePath(); x.fillStyle = sun; x.fill();
        x.beginPath(); x.moveTo(...T); x.lineTo(...Rt); x.lineTo(cx + s * 0.05, cy + s * 0.36); x.closePath(); x.fillStyle = shade; x.fill();
        x.beginPath(); x.moveTo(cx - s * 0.25, cy - s * 0.24); x.lineTo(...T); x.lineTo(cx + s * 0.25, cy - s * 0.24);   // snow, zigzag edge
        x.lineTo(cx + s * 0.12, cy - s * 0.16); x.lineTo(cx + s * 0.02, cy - s * 0.27); x.lineTo(cx - s * 0.1, cy - s * 0.15); x.closePath();
        x.fillStyle = '#FFFFFF'; x.fill();
        x.beginPath(); x.moveTo(...L); x.lineTo(...T); x.lineTo(...Rt); x.closePath(); x.strokeStyle = '#1A0A10'; x.stroke(); };
      x.fillStyle = 'rgba(90,140,70,.55)'; x.beginPath(); x.ellipse(px, py + h * 0.34, h * 0.95, h * 0.2, 0, 0, Math.PI * 2); x.fill();   // foothills
      peak(px - h * 0.45, py + h * 0.08, h * 0.62, '#A88E70', '#7E654F');
      peak(px + h * 0.42, py + h * 0.1, h * 0.55, '#A88E70', '#7E654F');
      peak(px, py, h, '#C2A27E', '#8E7058'); } }
  x.restore();
}

async function worldTexture() {
  const W = PHONE ? 2048 : 4096, H = W / 2, c = document.createElement('canvas'); c.width = W; c.height = H;   // phones: half size, loads ~4x faster
  const x = c.getContext('2d');
  const sea = x.createLinearGradient(0, 0, 0, H); sea.addColorStop(0, '#2F78D0'); sea.addColorStop(.5, '#4FA8E8'); sea.addColorStop(1, '#2F78D0');
  x.fillStyle = sea; x.fillRect(0, 0, W, H);
  // olitas
  x.strokeStyle = 'rgba(255,255,255,.18)'; x.lineWidth = 4;
  for (let i = 0; i < 420; i++) { const px = hash('w' + i) * W, py = hash('h' + i) * H; x.beginPath(); x.arc(px, py, 14, Math.PI * 1.1, Math.PI * 1.9); x.stroke(); }
  const P = (lon, lat) => [(lon + 180) / 360 * W, (90 - lat) / 180 * H];
  try {
    const topo = await (await fetch('https://cdn.jsdelivr.net/npm/world-atlas@2/land-110m.json')).json();
    const land = topojson.feature(topo, topo.objects.land);
    const rings = [];
    for (const f of (land.features || [land])) { const g = f.geometry || f; const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates; for (const poly of polys) rings.push(...poly); }
    const path = new Path2D();
    for (const ring of rings) { // desenvuelve el antimeridiano y dibuja en 3 copias
      let prev = null, off = 0; const pts = ring.map(([lo, la]) => { if (prev !== null) { const d = lo - prev; if (d > 180) off -= 360; else if (d < -180) off += 360; } prev = lo; return [lo + off, la]; });
      for (const s of [-360, 0, 360]) { pts.forEach(([lo, la], i) => { const [px, py] = P(lo + s, la); i ? path.lineTo(px, py) : path.moveTo(px, py); }); path.closePath(); }
    }
    WORLD_PATH = path; x.fillStyle = '#7CC86A'; x.fill(path); paintLand(x, P, W / 360, [-180, 180, -90, 90], path);
    x.lineJoin = 'round'; x.strokeStyle = '#1D3B6E'; x.lineWidth = 3; x.stroke(path);  // thin navy ink coast
    const MW = W / 2, MH = H / 2, k = MW / W;
    const mc = document.createElement('canvas'); mc.width = MW; mc.height = MH; const mx = mc.getContext('2d');
    mx.scale(k, k); mx.fillStyle = '#fff'; mx.fillRect(0, 0, W, H); mx.fillStyle = '#000'; mx.fill(path); mx.lineWidth = 14; mx.strokeStyle = '#000'; mx.stroke(path); // land a bit bigger in the mask so small islands stay visible
    const fc = document.createElement('canvas'); fc.width = MW; fc.height = MH; const fx = fc.getContext('2d');
    fx.fillStyle = '#000'; fx.fillRect(0, 0, MW, MH); fx.filter = 'blur(5px)'; fx.scale(k, k);
    fx.strokeStyle = '#fff'; fx.lineWidth = 18; fx.stroke(path); fx.filter = 'none'; fx.fillStyle = '#000'; fx.fill(path); fx.lineWidth = 14; fx.strokeStyle = '#000'; fx.stroke(path);
    const md = mx.getImageData(0, 0, MW, MH), fd = fx.getImageData(0, 0, MW, MH).data;
    for (let i = 0; i < md.data.length; i += 4) { md.data[i + 1] = fd[i]; md.data[i + 2] = 0; md.data[i + 3] = 255; }
    mx.setTransform(1, 0, 0, 1, 0, 0); mx.putImageData(md, 0, 0); WORLD_MASK = mc;
  } catch (e) { console.warn('sin mapa', e); }
  // ruta: línea punteada naranja por 20°N
  x.setLineDash([36, 26]); x.lineWidth = 12; x.strokeStyle = '#1A0A10'; x.beginPath(); x.moveTo(0, P(0, LAT)[1]); x.lineTo(W, P(0, LAT)[1]); x.stroke();
  x.lineWidth = 7; x.strokeStyle = '#F2741E'; x.stroke();
  WORLD_CANVAS = c;
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return t;
}

const globe = outline(new THREE.Mesh(new THREE.SphereGeometry(R, 96, 64), toon(0xffffff)), 1.012);
scene.add(globe);
// halo
scene.add(new THREE.Mesh(new THREE.SphereGeometry(R * 1.06, 64, 32), new THREE.MeshBasicMaterial({ color: 0x9FD8FF, transparent: true, opacity: .12, side: THREE.BackSide })));

// ---------------------------------------------------------------- 3D road all around the world (the route, ~20°N)
const ROAD_W = 0.32, ROAD_H = 1.0003;           // half width in degrees, top of the asphalt (x radius)
let WORLD_CANVAS = null, WORLD_MASK = null, LIFT = null, WORLD_PATH = null, FLAT_ART = null;           // LIFT: how much the road is a bridge, every 0.05° of longitude
const BRIDGE = 0.0008, LSTEP = 0.05, LN = 7200;
const liftAt = (lon) => (LIFT ? LIFT[Math.floor((((lon + 180) % 360 + 360) % 360) / LSTEP) % LN] : 0);
const roadTop = (lon) => R * (ROAD_H + BRIDGE * liftAt(lon));
// land or sea, read from the world map image (green = land, blue = sea)
let landBand = null, bandY0 = 0;
function isLand(lat, lon) {
  if (!landBand) return true;
  const W = WORLD_CANVAS.width, H = WORLD_CANVAS.height;
  const px = Math.floor(((lon + 180) % 360 + 360) % 360 / 360 * W), py = Math.floor((90 - lat) / 180 * H) - bandY0;
  if (py < 0 || py >= landBand.height) return true;
  const k = (py * W + px) * 4, d = landBand.data, r = d[k], g = d[k + 1], b = d[k + 2];
  return !(b > 150 && b > g && b > r + 40);
}
const kmOfLon = (lon) => { const d = ((lon - START_LON) % 360 + 360) % 360, b = BREAK_LON - START_LON;
  return d <= b ? d * KM_PER_DEG : BREAK_KM + (d - b) * KM_PER_DEG2; };
const road = (() => {
  const c = document.createElement('canvas'); c.width = 512; c.height = 128; const x = c.getContext('2d');
  // cartoon athletics track: flat bright tartan, thick ink outline, chunky white kerb, bold lane lines
  x.fillStyle = '#1A0A10'; x.fillRect(0, 0, 512, 128);                                // ink (also colours the sides of the track)
  x.fillStyle = '#F2654A'; x.fillRect(0, 16, 512, 96);                               // bright tartan
  x.fillStyle = '#FF8A6B'; x.fillRect(0, 16, 512, 5); x.fillRect(0, 107, 512, 5);      // cartoon light edge
  for (let i = 0; i < 8; i++) { x.fillStyle = i % 2 ? '#FFFFFF' : '#FFD23F'; x.fillRect(i * 64, 6, 64, 9); x.fillRect(i * 64, 113, 64, 9); } // kerb blocks (show the movement)
  for (let l = 1; l < 6; l++) { const y = 16 + l * 16;                                // 6 lanes: thick dashed white lines with an ink edge
    for (let i = 0; i < 4; i++) { x.fillStyle = '#1A0A10'; x.fillRect(i * 128 + 8, y - 3, 84, 6); x.fillStyle = '#FFFFFF'; x.fillRect(i * 128 + 10, y - 2, 80, 4); } }
  const tex = new THREE.CanvasTexture(c); tex.wrapS = THREE.RepeatWrapping; tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  // flat, unlit colours: the track always looks like a bright cartoon, day or night
  const m = new THREE.Mesh(roadGeometry(), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide })); globe.add(m); return m;
})();
// over the sea the road rises into a bridge: LIFT[i] goes 0 (land) .. 1 (sea), smoothed so the ramps are gentle
function roadGeometry() {
  const N = 7200, pos = [], uv = [], idx = [];
  for (let i = 0; i <= N; i++) { const lon = -180 + 360 * i / N, top = roadTop(lon), lift = liftAt(lon);
    const bottom = THREE.MathUtils.lerp(R, top - R * 0.00022, lift);
    [[LAT + ROAD_W, bottom], [LAT + ROAD_W, top], [LAT - ROAD_W, top], [LAT - ROAD_W, bottom]].forEach(([la, rr], j) => {
      const v = toVec(la, lon, rr); pos.push(v.x, v.y, v.z); uv.push(i / N * 2600, [0, 0.03, 0.97, 1][j]); }); }
  for (let i = 0; i < N; i++) for (let j = 0; j < 3; j++) { const a = i * 4 + j, b = a + 4; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); return g;
}

// ---------------------------------------------------------------- roadside: bridges, scenery, km posts, lamps, painted logo, start line
const ROADSIDE = new THREE.Group(); globe.add(ROADSIDE);
const pose = (lat, lon, rr) => { const pos = toVec(lat, lon, rr), up = pos.clone().normalize(), east = new THREE.Vector3(0, 1, 0).cross(up).normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), up);
  q.premultiply(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1).applyQuaternion(q), east)); return { pos, up, q }; };
function instanced(geo, color, list, scaleFn, liftFn) {
  const m = new THREE.InstancedMesh(geo, toon(color), Math.max(1, list.length)); const M = new THREE.Matrix4(), S = new THREE.Vector3();
  list.forEach((it, i) => { const sc = scaleFn(it); S.set(sc[0], sc[1], sc[2]); const p = it.pos.clone().addScaledVector(it.up, liftFn ? liftFn(it, sc) : 0);
    M.compose(p, it.q, S); m.setMatrixAt(i, M); });
  m.count = list.length; ROADSIDE.add(m); return m;
}
const U = ROAD_W * Math.PI / 180 * R * 0.35;      // size unit for the scenery (a fraction of the road width)
const biome = (km) => (km < 950 ? 'mexico' : km < 2300 ? 'caribe' : km < 8000 ? 'mar' : km < 17500 ? 'desierto'
  : km < 24000 ? 'asia' : km < 39000 ? 'pacifico' : 'mexico');
function buildRoadside() {
  // 1) land/sea along the route
  const H = WORLD_CANVAS.height, y0 = Math.floor((90 - (LAT + 1.2)) / 180 * H), y1 = Math.ceil((90 - (LAT - 1.2)) / 180 * H);
  landBand = WORLD_CANVAS.getContext('2d').getImageData(0, y0, WORLD_CANVAS.width, y1 - y0); bandY0 = y0;
  const raw = new Float32Array(LN); for (let i = 0; i < LN; i++) raw[i] = isLand(LAT, -180 + i * LSTEP) ? 0 : 1;
  LIFT = new Float32Array(LN); const Wn = 8;           // smooth ramps (±0.4°)
  for (let i = 0; i < LN; i++) { let a = 0; for (let j = -Wn; j <= Wn; j++) a += raw[(i + j + LN) % LN]; LIFT[i] = a / (2 * Wn + 1); }
  road.geometry.dispose(); road.geometry = roadGeometry();
  for (const g of runners) placeRunner(g);
  // 2) bridges: pillars + white railings over the sea
  const pillars = [];
  for (let lon = -180; lon < 180; lon += 0.32) { if (liftAt(lon) < 0.95) continue;
    for (const s of [-1, 1]) { const o = pose(LAT + s * ROAD_W * 0.8, lon, R); o.h = roadTop(lon) - R * 0.00022 - R; pillars.push(o); } }
  const pg = new THREE.CylinderGeometry(1, 1.2, 1, 10); pg.translate(0, 0.5, 0);
  instanced(pg, 0xE9E4D6, pillars, (it) => [U * 0.35, it.h, U * 0.35]);
  const rp = [], ri = []; let n = 0;
  for (let i = 0; i <= LN; i++) { const lon = -180 + i * LSTEP, l = liftAt(lon);
    for (const s of [-1, 1]) { const top = roadTop(lon), h = R * 0.00035 * Math.min(1, l * 1.5);
      const a = toVec(LAT + s * ROAD_W, lon, top), b = toVec(LAT + s * ROAD_W, lon, top + h); rp.push(a.x, a.y, a.z, b.x, b.y, b.z); }
    if (i > 0) for (const s of [0, 1]) { const c = (i - 1) * 4 + s * 2, d = i * 4 + s * 2; ri.push(c, d, c + 1, d, d + 1, c + 1); } }
  const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.Float32BufferAttribute(rp, 3)); rg.setIndex(ri); rg.computeVertexNormals();
  ROADSIDE.add(new THREE.Mesh(rg, toon(0xF4F1E8, { side: THREE.DoubleSide })));
  // 3) scenery by region, both sides of the road, only on land
  const kinds = { cactus: [], palmT: [], palmC: [], dune: [], mount: [], snow: [], temple: [], rock: [], side: [], sideSnow: [], hill: [] };
  for (let lon = -180; lon < 180; lon += 0.11) { const km = kmOfLon(lon), b = biome(km);
    for (const s of [-1, 1]) { const off = ROAD_W + 0.07 + hash('o' + lon.toFixed(2) + s) * 0.55, lat = LAT + s * off, jl = lon + (hash('j' + lon.toFixed(2) + s) - .5) * 0.08;
      if (!isLand(lat, jl) || liftAt(jl) > 0.05) continue;
      const o = pose(lat, jl, R), rnd = hash('k' + lon.toFixed(2) + s);
      if (b === 'mexico') { if (rnd < 0.55) kinds.cactus.push(o); else if (rnd < 0.75 && off > ROAD_W + 0.35) { kinds.mount.push(o); kinds.snow.push(o); kinds.hill.push(o);
        for (const d of [-1, 1]) { const so = pose(lat + d * 0.035 + s * 0.02, jl + d * 0.05, R); kinds.side.push(so); kinds.sideSnow.push(so); } } else kinds.rock.push(o); }
      else if (b === 'caribe' || b === 'pacifico') { if (rnd < 0.75) { kinds.palmT.push(o); kinds.palmC.push(o); } else kinds.rock.push(o); }
      else if (b === 'desierto') { if (rnd < 0.7) kinds.dune.push(o); else if (rnd < 0.85) kinds.cactus.push(o); else kinds.rock.push(o); }
      else if (b === 'asia') { if (rnd < 0.45) { kinds.palmT.push(o); kinds.palmC.push(o); } else if (rnd < 0.65) kinds.temple.push(o); else kinds.rock.push(o); } } }
  const sz = (o, k) => 0.7 + hash(o.pos.x.toFixed(4) + k) * 0.7;
  instanced(new THREE.CapsuleGeometry(0.22, 0.9, 4, 8), 0x3FA34D, kinds.cactus, (o) => { const k = sz(o, 'c') * U; return [k, k, k]; }, (o, s) => 0.6 * s[1]);
  instanced(new THREE.CylinderGeometry(0.07, 0.11, 1.5, 6), 0x8B5A2B, kinds.palmT, (o) => { const k = sz(o, 'p') * U; return [k, k, k]; }, (o, s) => 0.75 * s[1]);
  instanced(new THREE.SphereGeometry(0.6, 8, 6), 0x2FB35A, kinds.palmC, (o) => { const k = sz(o, 'p') * U; return [k, k * 0.45, k]; }, (o, s) => 1.5 * s[0]);
  instanced(new THREE.SphereGeometry(1, 12, 8), 0xE9C27A, kinds.dune, (o) => { const k = sz(o, 'd') * U * 1.6; return [k * 1.3, k * 0.35, k]; }, () => 0);
  // ⛰️ cartoon mountain ranges: a big peak with two smaller ones beside it, warm rocky slopes, a snow cap that follows the
  // slope, and a green hill at the foot (rounder and more faceted so the toon light shows their shape)
  const mk = (o) => { const k = sz(o, 'm') * U * 1.9; return [k, k, k]; }, sk = (o) => { const k = sz(o, 'n') * U * 1.25; return [k, k, k]; };
  instanced(new THREE.SphereGeometry(1, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), 0x7CB85A, kinds.hill, (o) => { const k = sz(o, 'm') * U * 1.9; return [k * 1.5, k * 0.28, k * 1.5]; }, () => 0);
  instanced(new THREE.ConeGeometry(1, 1.6, 9), 0xB08E6A, kinds.mount, mk, (o, s) => 0.8 * s[1]);
  instanced(new THREE.ConeGeometry(0.42, 0.62, 9), 0xFFFFFF, kinds.snow, mk, (o, s) => 1.29 * s[1]);
  instanced(new THREE.ConeGeometry(1, 1.4, 9), 0x9C7C5E, kinds.side, sk, (o, s) => 0.7 * s[1]);
  instanced(new THREE.ConeGeometry(0.33, 0.44, 9), 0xF4F7FF, kinds.sideSnow, sk, (o, s) => 1.18 * s[1]);
  instanced(new THREE.ConeGeometry(0.55, 1.0, 4), 0xD9483B, kinds.temple, (o) => { const k = sz(o, 't') * U * 1.2; return [k, k, k]; }, (o, s) => 0.5 * s[1]);
  // (what used to be grey rocks — they read as odd grey triangles from above — are now round green hills with a bush on top)
  instanced(new THREE.SphereGeometry(0.5, 14, 7, 0, Math.PI * 2, 0, Math.PI / 2), 0x6DBE55, kinds.rock, (o) => { const k = sz(o, 'r') * U * 0.9; return [k * 1.3, k * 0.55, k]; }, () => 0);
  instanced(new THREE.SphereGeometry(0.22, 10, 8), 0x3E9E4A, kinds.rock, (o) => { const k = sz(o, 'r') * U * 0.9; return [k, k, k]; }, (o, s) => 0.3 * s[1]);
  // 4) start / finish line: checkered strip across the road in CDMX (km 0 = km 40,000)
  const cc = document.createElement('canvas'); cc.width = 64; cc.height = 512; const cx = cc.getContext('2d');
  for (let y = 0; y < 16; y++) for (let xx = 0; xx < 2; xx++) { cx.fillStyle = (x0 => (y + xx) % 2 ? '#111' : '#fff')(); cx.fillRect(xx * 32, y * 32, 32, 32); }
  const ct = new THREE.CanvasTexture(cc); ct.colorSpace = THREE.SRGBColorSpace; ct.magFilter = THREE.NearestFilter;
  const sp = [], su = [], si = [];
  [[START_LON - 0.012, 0], [START_LON + 0.012, 1]].forEach(([lon, u]) => [[LAT + ROAD_W * 0.97, 1], [LAT - ROAD_W * 0.97, 0]].forEach(([la, v]) => {
    const p = toVec(la, lon, roadTop(lon) + R * 0.00001); sp.push(p.x, p.y, p.z); su.push(u, v); }));
  si.push(0, 2, 1, 2, 3, 1);
  const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3)); sg.setAttribute('uv', new THREE.Float32BufferAttribute(su, 2)); sg.setIndex(si);
  ROADSIDE.add(new THREE.Mesh(sg, new THREE.MeshBasicMaterial({ map: ct, side: THREE.DoubleSide })));
}

// km posts, street lamps and the painted logo live near the camera only (a small pool that moves along)
const POSTS = 25, LAMPS = 40, LOGOS = 6;
const postMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), toon(0xF4F1E8), POSTS); ROADSIDE.add(postMesh);
const postTop = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), toon(0xE8402E), POSTS); ROADSIDE.add(postTop);
const kmTags = Array.from({ length: POSTS }, () => { const d = document.createElement('div'); d.className = 'lbl kmtag';
  const o = new CSS2DObject(d); o.userData.kmTag = true; o.userData.on = false; globe.add(o); return o; });
const lampPole = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.06, 0.08, 1, 6), toon(0x3A3F4E), LAMPS); ROADSIDE.add(lampPole);
const bulbMat = new THREE.MeshBasicMaterial({ color: 0x9AA0AA });
const lampBulb = new THREE.InstancedMesh(new THREE.SphereGeometry(0.22, 8, 6), bulbMat, LAMPS); ROADSIDE.add(lampBulb);
const logoTex = (() => { const c = document.createElement('canvas'); c.width = 1024; c.height = 256; const x = c.getContext('2d');
  x.font = '900 112px "Arial Black", sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.lineJoin = 'round';
  x.lineWidth = 18; x.strokeStyle = '#1A0A10'; x.strokeText('LA GRAN VUELTA', 512, 132, 980); x.fillStyle = '#FFFFFF'; x.fillText('LA GRAN VUELTA', 512, 132, 980);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
const logoMat = new THREE.MeshBasicMaterial({ map: logoTex, transparent: true, depthWrite: false });
const lanesTex = (() => { const c = document.createElement('canvas'); c.width = 1024; c.height = 160; const x = c.getContext('2d');
  x.font = '900 100px "Arial Black", sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = '#FFFFFF';
  x.lineJoin = 'round'; x.lineWidth = 14; x.strokeStyle = '#1A0A10';
  for (let l = 0; l < 6; l++) { const cx = 512 / 6 * (l + 0.5) * 2 - 0; x.strokeText(String(l + 1), 85 + l * 171, 84); x.fillText(String(l + 1), 85 + l * 171, 84); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
const lanesMat = new THREE.MeshBasicMaterial({ map: lanesTex, transparent: true, depthWrite: false });
const logos = Array.from({ length: LOGOS }, (_, j) => { if (j % 2) { // lane numbers across the track
    const m = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_W * Math.PI / 180 * R * 1.62, ROAD_W * Math.PI / 180 * R * 0.25), lanesMat);
    m.rotation.set(-Math.PI / 2, 0, Math.PI); const g = new THREE.Group(); g.add(m); ROADSIDE.add(g); return g; } const m = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_W * Math.PI / 180 * R * 1.6, ROAD_W * Math.PI / 180 * R * 0.4), logoMat);
  m.rotation.set(-Math.PI / 2, 0, Math.PI); m.scale.setScalar(0.85); const g = new THREE.Group(); g.add(m); ROADSIDE.add(g); return g; });
let nightNow = false;
function updateRoadsidePool() {
  if (allNight()) nightNow = true;                                     // 🌑 the Fantasma's night: night everywhere, also down on the road
  const alt = camera.position.length() - R, near = alt < 1.6;
  postMesh.visible = postTop.visible = lampPole.visible = lampBulb.visible = near && alt < 1.6; logos.forEach((l) => (l.visible = near));
  kmTags.forEach((o) => (o.userData.on = near));
  ROADSIDE.children.forEach((c) => { if (c.isInstancedMesh && ![postMesh, postTop, lampPole, lampBulb].includes(c)) c.visible = alt < 2.5 && !(typeof street !== 'undefined' && street.grp.visible); });   // (also EN VIVO, which is always on now; not at human scale)
  if (!near) return;
  const d = (focused ? controls.target : camera.position).clone().normalize();
  const lon = ((Math.atan2(d.z, -d.x) * 180 / Math.PI) + 360) % 360 - 180, ckm = kmOfLon(lon);
  const step = alt < 0.35 ? 10 : alt < 0.8 ? 50 : 100, M = new THREE.Matrix4(), S = new THREE.Vector3(), P = new THREE.Vector3();
  const h = U * 2.2;
  for (let j = 0; j < POSTS; j++) { let km = Math.round(ckm / step) * step + (j - (POSTS >> 1)) * step; km = ((km % LAP) + LAP) % LAP;
    const ln = lonOf(km), o = pose(LAT - ROAD_W - 0.02, ln, roadTop(ln));
    S.set(U * 0.28, h, U * 0.12); P.copy(o.pos).addScaledVector(o.up, h / 2); M.compose(P, o.q, S); postMesh.setMatrixAt(j, M);
    S.set(U * 0.3, h * 0.22, U * 0.14); P.copy(o.pos).addScaledVector(o.up, h * 0.95); M.compose(P, o.q, S); postTop.setMatrixAt(j, M);
    kmTags[j].position.copy(o.pos).addScaledVector(o.up, h * 1.25);
    kmTags[j].element.textContent = km === 0 ? '🏁 SALIDA · META' : 'KM ' + km.toLocaleString('es-MX'); }
  postMesh.instanceMatrix.needsUpdate = postTop.instanceMatrix.needsUpdate = true;
  kmTags.map((o) => [o, o.position.distanceTo(camera.position)]).sort((a, b) => a[1] - b[1]).forEach(([o], i) => (o.userData.on = i < 5));
  // lamps every 4 km on the north side; on at night (real local time where you are looking)
  const lh = U * 3.2;
  for (let j = 0; j < LAMPS; j++) { const km = Math.round(ckm / 4) * 4 + (j - (LAMPS >> 1)) * 4, ln = lonOf(((km % LAP) + LAP) % LAP);
    const o = pose(LAT + ROAD_W + 0.02, ln, roadTop(ln));
    S.set(U, lh, U); P.copy(o.pos).addScaledVector(o.up, lh / 2); M.compose(P, o.q, S); lampPole.setMatrixAt(j, M);
    S.setScalar(U); P.copy(o.pos).addScaledVector(o.up, lh); M.compose(P, o.q, S); lampBulb.setMatrixAt(j, M); }
  lampPole.instanceMatrix.needsUpdate = lampBulb.instanceMatrix.needsUpdate = true;
  const hour = ((new Date().getUTCHours() + new Date().getUTCMinutes() / 60 + lon / 15) % 24 + 24) % 24;
  nightNow = allNight() || hour < 6.5 || hour >= 19;
  bulbMat.color.set(nightNow ? 0xFFE27A : 0x9AA0AA);
  // painted logo every 100 km
  logos.forEach((g, j) => { const km = Math.round(ckm / 100) * 100 + (j - (LOGOS >> 1)) * 50, ln = lonOf(((km % LAP) + LAP) % LAP);
    const o = pose(LAT, ln, roadTop(ln) + R * 0.00001); g.position.copy(o.pos); g.quaternion.copy(o.q); });
}

// ---------------------------------------------------------------- sharp map of the area you are looking at
// (the whole-world image gets blurry up close: when you zoom in, a detailed patch is drawn for that spot)
let land50 = null, patch = null, patchBusy = false;
// Animated cartoon sea. Idea from GDQuest's "water_3d" shader (godot-shaders, MIT, (c) GDQuest),
// rewritten for three.js: banded waves in the series' flat colours, moving white crests, foam that pulses on the coast.
const WATER_VS = `#include <common>
#include <logdepthbuf_pars_vertex>
varying vec2 vUv; varying float vDist; varying vec3 vN;
void main() { vUv = uv; vN = normalize((modelMatrix * vec4(position, 1.0)).xyz); vec4 mv = modelViewMatrix * vec4(position, 1.0); vDist = -mv.z; gl_Position = projectionMatrix * mv;
#include <logdepthbuf_vertex>
}`;
const WATER_FS = `#include <logdepthbuf_pars_fragment>
uniform sampler2D uMask; uniform float uTime; uniform vec2 uK; uniform float uNoise; uniform float uVig; uniform float uNight;
uniform vec3 fogColor; uniform float fogNear; uniform float fogFar; uniform vec3 uSun; varying vec2 vUv; varying float vDist; varying vec3 vN;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
void main() {
#include <logdepthbuf_fragment>
  vec4 m = texture2D(uMask, vUv);                  // r = sea, g = coast band (for the foam)
  float edge = mix(1.0, 1.0 - smoothstep(0.36, 0.5, distance(vUv, vec2(0.5))), uVig);
  float a = m.r * edge; if (a < 0.01) discard;
  vec2 p = vUv * uK;                                   // uK = how many waves across (whole numbers on the globe)
  float n = noise(p * 1.4 + uTime * 0.05) * 3.0 * uNoise;
  float w1 = sin(6.2831 * (p.x + 0.4 * p.y) + uTime * 1.2 + n) * 0.5 + 0.5;
  float w2 = sin(6.2831 * (0.9 * p.y - 0.3 * p.x) - uTime * 0.9 + n * 1.3) * 0.5 + 0.5;
  float far = smoothstep(1.2, 5.0, vDist);              // from far away the sea calms down (no busy pattern from space)
  float h = mix(w1 * 0.55 + w2 * 0.45, 0.6, far * 0.9);
  vec3 deep = vec3(0.17, 0.45, 0.80), mid = vec3(0.30, 0.63, 0.91), lite = vec3(0.55, 0.82, 0.98);
  vec3 col = h < 0.42 ? deep : (h < 0.78 ? mid : lite);                       // toon bands
  col = mix(col, vec3(1.0), smoothstep(0.93, 0.975, h) * 0.85 * (1.0 - far));  // wave crests
  float fb = m.g;                                                              // foam on the coast, pulsing outwards
  float ring = step(0.55, fract(fb * 3.0 - uTime * 0.35)) * smoothstep(0.05, 0.4, fb) * (1.0 - far * 0.75);
  col = mix(col, vec3(1.0), clamp(ring * 0.75 + smoothstep(0.82, 0.97, fb), 0.0, 1.0));
  col = mix(col * vec3(0.78, 0.74, 0.95), col, smoothstep(-0.12, 0.25, dot(normalize(vN), uSun)));   // night side: soft purple tint
  col = mix(col, fogColor, smoothstep(fogNear, fogFar, vDist));
  gl_FragColor = vec4(col, a);
}`;
const waterMat = new THREE.ShaderMaterial({ vertexShader: WATER_VS, fragmentShader: WATER_FS, transparent: true, depthWrite: false,
  uniforms: { uMask: { value: null }, uSun: { value: new THREE.Vector3(1, 0, 0) }, uTime: { value: 0 }, uK: { value: new THREE.Vector2(14, 14) }, uNoise: { value: 1 }, uVig: { value: 1 }, uNight: { value: 0 },
    fogColor: { value: new THREE.Color(0xD6EEFF) }, fogNear: { value: 1e4 }, fogFar: { value: 2e4 } } });
async function loadLand50() {
  if (land50) return land50;
  const topo = await (await fetch('https://cdn.jsdelivr.net/npm/world-atlas@2/land-50m.json')).json();
  const f = topojson.feature(topo, topo.objects.land), rings = [];
  for (const ft of (f.features || [f])) { const geo = ft.geometry || ft; for (const poly of (geo.type === 'Polygon' ? [geo.coordinates] : geo.coordinates)) rings.push(...poly); }
  land50 = rings.map((ring) => { let prev = null, off = 0; const pts = ring.map(([lo, la]) => { if (prev !== null) { const d = lo - prev; if (d > 180) off -= 360; else if (d < -180) off += 360; } prev = lo; return [lo + off, la]; });
    let a = 1e9, b = -1e9, c = 1e9, d = -1e9; for (const [lo, la] of pts) { a = Math.min(a, lo); b = Math.max(b, lo); c = Math.min(c, la); d = Math.max(d, la); }
    return { pts, box: [a, b, c, d] }; });
  return land50;
}
const seaAt = (lat) => { const k = Math.abs(lat) / 90; const c1 = [0x4F, 0xA8, 0xE8], c2 = [0x2F, 0x78, 0xD0];
  return `rgb(${c1.map((v, i) => Math.round(v + (c2[i] - v) * k)).join(',')})`; };
async function buildPatch(lat0, lon0, HL = 4) {
  patchBusy = true;
  lat0 = Math.max(-89 + HL, Math.min(89 - HL, lat0));   // big patches must not run past the poles
  try {
    const rings = await loadLand50();
    // half size in degrees: it grows with the altitude, so the land is always sharp (the world image alone is blurry up close)
    const WL = Math.min(80, HL / Math.max(0.3, Math.cos(lat0 * Math.PI / 180)));
    const S = PHONE ? (HL > 4 ? 1536 : 1024) : 2048, c = document.createElement('canvas'); c.width = c.height = S; const x = c.getContext('2d');   // (smaller = no hitch while zooming)
    const P = (lo, la) => [(lo - (lon0 - WL)) / (2 * WL) * S, ((lat0 + HL) - la) / (2 * HL) * S];
    const g = x.createLinearGradient(0, 0, 0, S); g.addColorStop(0, seaAt(lat0 + HL)); g.addColorStop(1, seaAt(lat0 - HL));
    x.fillStyle = g; x.fillRect(0, 0, S, S);
    x.strokeStyle = 'rgba(255,255,255,.16)'; x.lineWidth = 3;
    for (let i = 0; i < 160; i++) { x.beginPath(); x.arc(hash('pw' + i + lat0.toFixed(0)) * S, hash('ph' + i + lon0.toFixed(0)) * S, 10, Math.PI * 1.1, Math.PI * 1.9); x.stroke(); }
    const path = new Path2D();
    for (const { pts, box } of rings) for (const sh of [-360, 0, 360]) {
      if (box[1] + sh < lon0 - WL - 1 || box[0] + sh > lon0 + WL + 1 || box[3] < lat0 - HL - 1 || box[2] > lat0 + HL + 1) continue;
      pts.forEach(([lo, la], i) => { const [px, py] = P(lo + sh, la); i ? path.lineTo(px, py) : path.moveTo(px, py); }); path.closePath(); }
    x.fillStyle = '#7CC86A'; x.fill(path); paintLand(x, P, S / (2 * HL), [lon0 - WL, lon0 + WL, lat0 - HL, lat0 + HL], path);
    x.lineJoin = 'round'; x.strokeStyle = '#1D3B6E'; x.lineWidth = 7; x.stroke(path);  // thin navy ink coast (close-up)
    // soft edges so it blends into the world map
    x.globalCompositeOperation = 'destination-in';
    const r = x.createRadialGradient(S / 2, S / 2, S * 0.36, S / 2, S / 2, S * 0.5); r.addColorStop(0, '#000'); r.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = r; x.fillRect(0, 0, S, S);
    const MS = PHONE ? 512 : 1024, mc = document.createElement('canvas'); mc.width = mc.height = MS; const mx = mc.getContext('2d');
    mx.scale(MS / S, MS / S);
    const fc = document.createElement('canvas'); fc.width = fc.height = MS; const fx = fc.getContext('2d');
    fx.fillStyle = '#000'; fx.fillRect(0, 0, MS, MS); fx.filter = 'blur(14px)'; fx.scale(MS / S, MS / S);
    fx.strokeStyle = '#fff'; fx.lineWidth = 70 * Math.sqrt(4 / HL) * S / 2048; fx.stroke(path); fx.fillStyle = '#000'; fx.filter = 'none'; fx.fill(path);
    mx.fillStyle = '#fff'; mx.fillRect(0, 0, S, S); mx.fillStyle = '#000'; mx.fill(path); mx.lineWidth = 8; mx.strokeStyle = '#000'; mx.stroke(path);
    const md = mx.getImageData(0, 0, MS, MS), fd = fx.getImageData(0, 0, MS, MS).data;
    for (let i = 0; i < md.data.length; i += 4) { md.data[i + 1] = fd[i]; md.data[i + 2] = 0; md.data[i + 3] = 255; }
    mx.setTransform(1, 0, 0, 1, 0, 0); mx.putImageData(md, 0, 0);
    const maskTex = new THREE.CanvasTexture(mc);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    const geo = new THREE.SphereGeometry(R * 1.00008, 96, 96, (lon0 - WL + 180) * Math.PI / 180, 2 * WL * Math.PI / 180, (90 - lat0 - HL) * Math.PI / 180, 2 * HL * Math.PI / 180);
    const mesh = new THREE.Mesh(geo, toon(0xffffff, { map: tex, transparent: true, depthWrite: false }));
    const wmat = waterMat.clone(); wmat.uniforms.uMask.value = maskTex; wmat.uniforms.uK.value = new THREE.Vector2(Math.round(14 * WL / 4), Math.round(14 * HL / 4));
    const water = new THREE.Mesh(new THREE.SphereGeometry(R * 1.00014, 96, 96, (lon0 - WL + 180) * Math.PI / 180, 2 * WL * Math.PI / 180, (90 - lat0 - HL) * Math.PI / 180, 2 * HL * Math.PI / 180), wmat);
    if (patch) { globe.remove(patch.mesh, patch.water); patch.mesh.geometry.dispose(); patch.mesh.material.map.dispose(); patch.mesh.material.dispose();
      patch.water.geometry.dispose(); patch.water.material.uniforms.uMask.value.dispose(); patch.water.material.dispose(); }
    mesh.renderOrder = 1; water.renderOrder = 2;   // detailed map first, the sea on top of it
    patch = { mesh, water, lat0, lon0, WL, HL, md: MUNDO3D ? md : null, MS }; globe.add(mesh, water);
  } catch (e) { console.warn('mapa detallado', e); }
  patchBusy = false;
}
const PW = { alt: 0, t: 0 };
function updatePatch(alt) {
  if (patch) patch.mesh.visible = patch.water.visible = alt < 5;
  if (alt >= 5 || patchBusy) return;
  // 🧈 only redraw the detailed map once the zoom has settled: drawing it mid-zoom is what made the camera stutter
  const now = performance.now();
  if (Math.abs(alt - PW.alt) > PW.alt * 0.03 || flight) { PW.alt = alt; PW.t = now; return; }
  if (now - PW.t < 350) return;
  const d = controls.target.lengthSq() > 1 ? controls.target.clone().normalize() : camera.position.clone().normalize();
  const lat = 90 - Math.acos(d.y) * 180 / Math.PI, lon = ((Math.atan2(d.z, -d.x) * 180 / Math.PI) + 360) % 360 - 180;
  const HL = MUNDO3D && alt < 0.035 ? 0.35 : MUNDO3D && alt < 0.13 ? 1.1 : alt < 0.5 ? 4 : alt < 1.4 ? 9 : alt < 2.6 ? 16 : 26;
  if (!patch || patch.HL !== HL || Math.abs(lat - patch.lat0) > patch.HL * 0.45 || Math.abs(((lon - patch.lon0 + 540) % 360) - 180) > patch.WL * 0.45) buildPatch(lat, lon, HL);
}

// nombres de lugares
const PLACE_DOTS = [];
for (const [km, n] of PLACES) {
  const d = document.createElement('div'); d.className = 'place'; d.textContent = n;
  const o = new CSS2DObject(d); o.position.copy(toVec(LAT - 2.6, lonOf(km), R * 1.002)); globe.add(o);
  const dot = outline(new THREE.Mesh(new THREE.SphereGeometry(.035, 12, 8), toon(0xffffff)), 1.4); dot.position.copy(toVec(LAT, lonOf(km), R)); globe.add(dot); PLACE_DOTS.push(dot);
}

// ---------------------------------------------------------------- corredores chibi
const SKIN = [0xF5C9A0, 0xE0A47A, 0xC0845A, 0x8E5B3C];
const Y_AXIS = new THREE.Vector3(0, 1, 0), CITY_ARCHES = [];
// the pack at the start: give each one a slot in rows so they are not all on top of each other
const ROWS = 27; // the pack spreads north-south in lanes so runners at the same km don't pile up
const FIRE_MAT = new THREE.MeshBasicMaterial({ color: 0xFF3D1F, transparent: true, opacity: 0.95 });   // 🚀 sprint flames
const ENERGY_MAT = new THREE.MeshBasicMaterial({ color: 0xFFE81F, transparent: true, opacity: 0.95 }); // ⚡ energized sparks
const PUFF_GEO = new THREE.SphereGeometry(0.28, 8, 6), PUFF_MAT = new THREE.MeshBasicMaterial({ color: 0xF6EAD0, transparent: true, opacity: 0.8 });
// a soft round shadow under each runner, so they stand on the track instead of floating
const FEET = 0.37;                                         // lowest point of a shoe below the runner's origin
const SHADOW_GEO = new THREE.CircleGeometry(0.75, 20), SHADOW_MAT = new THREE.MeshBasicMaterial({ color: 0x1A0A10, transparent: true, opacity: 0.28, depthWrite: false });
const laneOf = (r) => LAT + ((Math.floor(hash(r.user) * ROWS)) - (ROWS - 1) / 2) * (ROAD_W * 1.7 / ROWS) + (hash(r.user, 2) - .5) * 0.01;
let LANE_SCALE = 1;
// 👟 at human scale the runners near the camera are spread over the 5 real lanes (about ±10 m around the track's
// centre line streetBase) instead of over the 71 km wide track, so those who run together are seen together
let streetBase = null;
const LANE_SPAN = (ROWS - 1) / 2 * (ROAD_W * 1.7 / ROWS) + 0.006, STREET_HALF = 10 / 111195;   // degrees: lane spread, 10 m
const streetLat = (r) => streetBase + (laneOf(r) - LAT) / LANE_SPAN * STREET_HALF;
// the track's centre line for whoever you follow: they keep their own spot, the others fit in the 5 lanes around them
const baseFor = (r) => LAT + (laneOf(r) - LAT) * LANE_SCALE - (laneOf(r) - LAT) / LANE_SPAN * STREET_HALF;
function placeRunner(g, km = g.userData.r.km, tMin = nowMin()) {
  const r = g.userData.r, ghost = g.userData.ghost;
  let lat = ghost ? LAT + 7.6 : streetBase !== null ? streetLat(r) : LAT + (laneOf(r) - LAT) * LANE_SCALE;
  if (streetBase !== null && g.userData.laneM != null) lat = streetBase + g.userData.laneM / 111195;   // 🛣️ steered into a lane (Noche del Fantasma)
  const lon = ghost ? START_LON - 1 : lonOf(km);
  const pos = toVec(lat, lon, ghost ? R : roadTop(lon));
  if (g.userData.jumpH) pos.multiplyScalar(1 + g.userData.jumpH / pos.length());   // ⤴️ jumping (Noche del Fantasma)
  g.position.copy(pos); (g.userData.p0 || (g.userData.p0 = new THREE.Vector3())).copy(pos);   // (p0: the spot on the track; a rider is lifted onto the seat from here)
  const up = pos.clone().normalize();
  const east = new THREE.Vector3(0, 1, 0).cross(up).normalize();
  g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), up);
  const face = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1).applyQuaternion(g.quaternion), east);
  g.quaternion.premultiply(face);
}
// one shared set of shapes for every runner (before: ~980 copies of each one in the graphics memory)
const RG = { body: new THREE.CapsuleGeometry(.5, .5, 4, 12), head: new THREE.SphereGeometry(.62, 20, 14), hair: new THREE.SphereGeometry(.7, 20, 10, 0, Math.PI * 2, 0, Math.PI * .42),
  leg: new THREE.CapsuleGeometry(.16, .3, 3, 8), eye: new THREE.SphereGeometry(.13, 12, 10), shine: new THREE.SphereGeometry(.04, 8, 6) };
function makeRunner(r, ghost = false) {
  const lead = r.pos === 1, top = r.pos <= 3;
  const s = ghost ? 0.15 : lead ? 0.2 : top ? 0.15 : 0.1;
  const g = new THREE.Group();
  const shirt = ghost ? 0xBFC4D6 : lead ? 0xFFD23F : top ? 0xffffff : [0x7CFF6A, 0x3EC4B4, 0xF27A9A, 0xB48CE8, 0xF29A4A][Math.floor(hash(r.user, 3) * 5)];
  const skin = ghost ? 0xD8DBE6 : SKIN[Math.floor(hash(r.user, 5) * 4)];
  const body = outline(new THREE.Mesh(RG.body, toon(shirt)));
  body.position.y = .75; g.add(body);
  const head = outline(new THREE.Mesh(RG.head, toon(skin)));
  head.position.y = 1.95; g.add(head);
  const detail = [], eyes = [];
  for (const dx of [-.22, .22]) { // big chibi eyes with a shine
    const e = new THREE.Mesh(RG.eye, new THREE.MeshBasicMaterial({ color: 0x1A0A10 })); e.scale.set(.8, 1.15, .5); e.position.set(dx, 1.98, .56); g.add(e);
    const sh = new THREE.Mesh(RG.shine, new THREE.MeshBasicMaterial({ color: 0xffffff })); sh.position.set(dx + .04, 2.05, .62); g.add(sh); detail.push(e, sh); eyes.push(e, sh); }
  // hair a bit bigger than the head's ink outline (0.67), so the outline never shows through it as specks
  const hair = new THREE.Mesh(RG.hair, toon(0x2A1A14)); hair.position.y = 1.97; g.add(hair);
  const legs = [-.22, .22].map((dx) => { const l = outline(new THREE.Mesh(RG.leg, toon(0x2A2F6A)), 1.15); l.position.set(dx, .05, 0); g.add(l); return l; });
  // the whole body sits FEET higher, so the soles of the shoes touch the track instead of sinking into it
  for (const c of g.children) c.position.y += FEET;
  g.scale.setScalar(s);
  // position on the route: longitude comes from the km; latitude is spread so they don't overlap
  legs.forEach((l) => detail.push(...l.children));                   // the legs' ink outlines
  detail.push(...body.children, ...head.children);                   // body and head outlines (at 9 px they don't show)
  g.userData = { r, legs, body, head, hair, eyes, shirt, skin, detail, base: s, cap: top ? 4 : 1.7, phase: hash(r.user, 11) * 6.28, running: !ghost && isRunning(r), ghost };
  if (!ghost) { // dust kicked up behind the feet, only while running
    const puffs = [0, 1, 2].map(() => { const m = new THREE.Mesh(PUFF_GEO, PUFF_MAT); g.add(m); return m; }); g.userData.puffs = puffs;
    const sh = new THREE.Mesh(SHADOW_GEO, SHADOW_MAT); sh.rotation.x = -Math.PI / 2; sh.position.y = 0.02; sh.scale.set(1, 0.8, 1); g.add(sh); g.userData.detail.push(sh); }
  placeRunner(g);
  g.traverse((m) => (m.userData.runner = g));
  globe.add(g);
  if (ghost) return g;
  applyLook(g);
  if (top) addLabel(g, lead ? 'lead' : '');
  // small name over the head, shown only when you zoom in close
  const d = document.createElement('div'); d.className = 'lbl mini'; d.textContent = (isRunning(r) ? '🏃 @' : '🚶 @') + r.user;
  const mini = new CSS2DObject(d); mini.position.set(0, 3.0, 0); mini.userData.mini = true; g.add(mini); g.userData.mini = mini;
  return g;
}
const runners = RUN.map((r) => makeRunner(r));
// 🚀 far away (under ~18 px tall) every runner is drawn in 4 shared batches (bodies, heads, hair, legs) instead of ~5 pieces each:
// ~5,000 separate drawings per frame became a handful, which is what made phones slow and hot. Up close they are the normal runners.
const IMP = { M: new THREE.Matrix4(), cap: 0 };
function impRoom(n) {                                   // new runners join while the page is open: make the batches bigger when needed
  if (n <= IMP.cap) return; IMP.cap = n + 200;
  const mk = (k, geo, c) => { if (IMP[k]) { globe.remove(IMP[k]); IMP[k].dispose(); } const m = new THREE.InstancedMesh(geo, IMP.mat || (IMP.mat = toon(0xffffff)), c);
    m.count = 0; m.frustumCulled = false; m.raycast = () => {}; globe.add(m); IMP[k] = m; };
  mk('body', RG.body, IMP.cap); mk('head', RG.head, IMP.cap); mk('hair', RG.hair, IMP.cap); mk('leg', RG.leg, IMP.cap * 2); }
impRoom(runners.length);
// 👻 EL FANTASMA: the house runner, always at 15 km/h since the race (or the season) began, never stops
var FANT_KMH = 15, FANT_T0 = Math.min(...RUN.filter((r) => r.segs).map((r) => r.segs[0][0]));
function fantKm(t = nowMin()) { return Math.max(0, (t - Math.max(FANT_T0, SEASON.t0 || 0)) / 60 * FANT_KMH); }
var FANT = { user: 'EL FANTASMA', pos: 0, comments: 0, km: 0, segs: null, fant: true }, fantG = null;
try { FANT.km = fantKm(); fantG = makeRunner(FANT, true);
  const d = document.createElement('div'); d.className = 'lbl fant'; const o = new CSS2DObject(d); o.position.set(0, 3.2, 0); fantG.add(o); fantG.userData.label = o;
  const upd = () => { FANT.km = fantKm(); if (!live && !replay) placeRunner(fantG); d.textContent = '👻 EL FANTASMA · ' + fmt(FANT.km) + ' km'; };
  setTimeout(upd, 0); setInterval(upd, 2000); } catch (e) { console.error('fantasma', e); }
// ---------------------------------------------------------------- 👻 LA NOCHE DEL FANTASMA: the ghost on the globe, live catches, chip and card
var CAUGHT = new Map(NOCHE.caught.map(([u, t]) => [u, t]));
// 👻👻 LA NOCHE DE LOS FANTASMAS (creator, 2026-12-05): one every NOCHE.spread km along the race; each goes faster with every
// runner IT catches; with nobody within NOCHE.jump km ahead it teleports 2 km behind the next free runner nobody is chasing.
// The very same minute-by-minute simulation as noche_fantasma() in ig_sync.py. NTRACK[i] = every ghost's km at minute s+i.
const NTRACK = [], NOCHE_LOAD = nowMin(), NOCHE_R = { user: 'EL FANTASMA', pos: 999, comments: 0, km: 0, last: 0, segs: null, noche: true };
const NS = { n: [], sp: [], free: null, kp: null, focus: 0, extra: [] };
const N_SPREAD = NOCHE.spread || 500, N_JUMP = NOCHE.jump || 5, N_MAX_G = 14;
let nocheLeft = null, nocheGr = null;
const nocheV = (n) => Math.min(NOCHE.max, NOCHE.kmh + NOCHE.plus * n);
const nocheBefore = (t) => { let n = 0; for (const x of CAUGHT.values()) if (x < t) n++; return n; };
const nocheSpeed = (t = nowMin(), j = NS.focus) => nocheV(NS.n[j] || 0);
function nocheKm(t = nowMin(), j = NS.focus) {
  if (!NTRACK.length) return null; const x = Math.min(t, NOCHE.e) - NOCHE.s, i = Math.max(0, Math.min(NTRACK.length - 1, Math.floor(x)));
  const v = NS.sp[i] ? NS.sp[i][j] : nocheV(NS.n[j] || 0);
  return NTRACK[i][j] + v * Math.max(0, Math.min(1, x - i)) / 60;
}
function nocheInit() {
  const S = NOCHE.s, el = RUN.filter((r) => r.segs && r.segs[0][0] <= S - NOCHE.immune); if (!el.length) return false;
  const at = new Map(el.map((r) => [r, kmAt(r, S)])); let G = [];
  if (NOCHE.g0s && NOCHE.g0s.length) G = NOCHE.g0s.slice();
  else { const ord = el.slice().sort((a, b) => at.get(a) - at.get(b) || (a.user < b.user ? -1 : 1)); let mark = null;
    for (const r of ord) { if (mark == null || at.get(r) >= mark) { G.push(Math.max(0, at.get(r) - NOCHE.back)); mark = at.get(r) + N_SPREAD; if (G.length >= N_MAX_G) break; } } }
  NS.n = G.map(() => 0); NS.free = new Set(el); NS.kp = at; NTRACK.push(G); nocheLeft = el; return true;
}
function nocheTick() { try {
  const now = Math.min(nowMin(), NOCHE.e); if (now < NOCHE.s) return;
  if (!NTRACK.length && !nocheInit()) return;
  const bot = window.LGV.noche && nowMin() > NOCHE.e + 15;    // well after the end, only the bot's list counts
  while (NOCHE.s + NTRACK.length <= now) {                   // minute by minute, exactly like the bot
    const t = NOCHE.s + NTRACK.length, G = NTRACK[NTRACK.length - 1].slice(), kn = new Map(), sp = [], got = new Set();
    for (const r of NS.free) kn.set(r, kmAt(r, t));
    for (let j = 0; j < G.length; j++) {
      const gp = G[j], v = nocheV(NS.n[j]); sp.push(v); G[j] = gp + v / 60;
      for (const r of NS.free) { if (got.has(r)) continue; const kp = NS.kp.get(r), k = kn.get(r); if (kp <= gp || G[j] < k) continue;
        got.add(r); NS.n[j]++;
        // 🧊 the exact moment inside that minute when it reached them (like the bot): the ice stays right under the Fantasma
        const d = (G[j] - gp) - (k - kp), tc = d > 0 ? t - 1 + Math.min(1, Math.max(0, (kp - gp) / d)) : t;
        if (!bot && !CAUGHT.has(r.user)) nocheCatch(r, t, tc, j); }
      for (const r of got) NS.free.delete(r);
      let mn = Infinity; const ahead = []; for (const r of NS.free) { const k = kn.get(r); if (k > G[j]) { ahead.push(k); if (k < mn) mn = k; } }
      if (ahead.length && mn - G[j] > N_JUMP) { ahead.sort((a, b) => a - b);      // 🌀 nobody near: it teleports behind the next free runner
        for (const kk of ahead) if (!G.some((o, x) => x !== j && o >= kk - N_JUMP && o < kk)) { G[j] = kk - NOCHE.back; if (t >= NOCHE_LOAD - 2) ghJumpFx(j); break; } }
    }
    for (const [r, k] of kn) NS.kp.set(r, k);
    NS.sp.push(sp); NTRACK.push(G); nocheLeft = [...NS.free];
  }
  nocheFocus();
} catch (e) { console.error('noche', e); } }
// which Fantasma the page talks about: the nearest one behind the runner you watch (or yours)
function nocheFocus() { if (!NTRACK.length) return; if (nocheGr && live && live.g === nocheGr) return;
  const w = (live && live.g && !live.g.userData.r.noche && live.g.userData.r) || (selected && !selected.userData.r.noche && selected.userData.r) || RUN.find((x) => x.user === me);
  const G = NTRACK[NTRACK.length - 1]; let j = 0;
  if (w) { const k = kmAt(w, nowMin()); let best = -Infinity, lo = Infinity, jl = 0; j = -1;
    G.forEach((g, x) => { const gk = nocheKm(nowMin(), x); if (gk <= k + 0.05 && gk > best) { best = gk; j = x; } if (gk < lo) { lo = gk; jl = x; } }); if (j < 0) j = jl; }
  NS.focus = j; }
function ghJumpFx(j) { try { if (j === NS.focus && nocheGr) { ghBurst(nocheGr); } } catch (e) {} }
function nocheCatch(r, t, tc = t, j = NS.focus) {
  CAUGHT.set(r.user, t); r.segs = freezeSegs(r.segs, tc, tc + NOCHE.freeze); r.km = kmNow(r);
  const g = runners.find((x) => x.userData.r === r); if (g) g.userData.running = false;
  if (t < NOCHE_LOAD - 2) return; ghCatchFx(r, t); pipShow(r, nocheV(NS.n[j] || 0), j);                             // catches found while loading the page: no noise
  if (r.user === me) aviso(1, 'card', () => openNoche(), { ttl: 600000 });
  else if (PIP.off || PIP.removed) ghFeed(`👻 atrapó a <b>@${String(r.user).replace(/[&<>"']/g, '')}</b> · ${nocheV(NS.n[j] || 0)} km/h`);
}
// 📺 DIRECTO: a small live window in the corner that follows the Fantasmas while they run, one after another (🔁 auto,
// ◀ ▶ pick which one, ⤢ big, ✕ hide → 📺 brings it back). When a Fantasma catches someone it jumps to that one for a moment.
const PIP = { removed: true, tu: { d: 1.45, h: 2.1, l: 1.0, f: 1, s: 1, st: 1 }, j: 0, auto: true, off: false, big: false, t0: 0, msg: '', msgT: 0, dir: null, prev: null, cam: new THREE.PerspectiveCamera(42, 1.4, 0.0005, 500) };
function pipUI() { let d = document.getElementById('pip'); if (d) return d;
  d = document.createElement('div'); d.id = 'pip';
  d.innerHTML = '<div class="piph"><span class="pipdot">●</span> DIRECTO <span id="pipWho"></span></div><div id="pipView"></div>'
    + '<div class="pipb"><button id="pipPrev" type="button" title="Fantasma anterior">◀</button><button id="pipAuto" type="button" title="Cambiar solo">🔁</button><button id="pipNext" type="button" title="Siguiente Fantasma">▶</button><button id="pipFull" type="button" title="Verlo corriendo en pantalla completa">👁</button><button id="pipBig" type="button" title="Hacer grande">⤢</button><button id="pipX" type="button" title="Cerrar">✕</button></div>';
  document.body.appendChild(d);
  const o = document.createElement('button'); o.id = 'pipOpen'; o.type = 'button'; o.textContent = '📺 DIRECTO'; document.body.appendChild(o);
  o.onclick = () => { if (document.body.classList.contains('pista')) { ghFollow(); return; } PIP.off = false; };
  d.querySelector('#pipFull').onclick = () => { if (!(live && live.g === nocheGr)) ghFollow(); };
  const pick = (k) => { const n = NS.extra.length || 1; PIP.auto = false; pipGo((PIP.j + k + n) % n); };
  d.querySelector('#pipPrev').onclick = () => pick(-1); d.querySelector('#pipNext').onclick = () => pick(1);
  d.querySelector('#pipAuto').onclick = () => { PIP.auto = !PIP.auto; PIP.t0 = Date.now(); };
  d.querySelector('#pipBig').onclick = () => { PIP.big = !PIP.big; d.classList.toggle('big', PIP.big); };
  d.querySelector('#pipX').onclick = () => { PIP.off = true; PIP.big = false; d.classList.remove('big'); };
  return d; }
function pipGo(j) { PIP.j = j; PIP.t0 = Date.now(); PIP.dir = null; PIP.prev = null; }
function pipMesh(j) { return j === NS.focus && nocheGr ? nocheGr : NS.extra[j]; }
function pipShow(r, v, j) { try { if (PIP.removed) return; if (j == null || !NS.extra[j]) return; pipGo(j);
  PIP.msg = `🧊 atrapó a <b>@${String(r.user).replace(/[&<>"']/g, '')}</b> · ${v} km/h`; PIP.msgT = Date.now();
  const d = pipUI(); d.classList.remove('flash'); void d.offsetWidth; d.classList.add('flash'); } catch (e) { console.error('pipShow', e); } }
function pipRender() { if (PIP.removed) { for (const id of ['pip', 'pipOpen']) { const e = document.getElementById(id); if (e && e.style.display !== 'none') e.style.display = 'none'; } return; }
  const on = nocheOn() && NS.extra.length > 0, d = on || document.getElementById('pip') ? pipUI() : null; if (!d) return;
  d.style.display = on && !PIP.off ? 'block' : 'none'; const po = document.getElementById('pipOpen'); po.style.display = on && PIP.off ? 'block' : 'none';
  if (po.textContent !== '📺 DIRECTO') po.textContent = '📺 DIRECTO'; po.classList.remove('big');
  if (!on || PIP.off) return;
  const n = NS.extra.length; if (PIP.j >= n) pipGo(0);
  if (PIP.auto && Date.now() - PIP.t0 > 12000) pipGo((PIP.j + 1) % n);                               // 🔁 the next Fantasma every 12 s
  const g = pipMesh(PIP.j); if (!g) return;
  const who = d.querySelector('#pipWho'), txt = Date.now() - PIP.msgT < 6000 ? `· 👻 ${PIP.j + 1} ${PIP.msg}`
    : `· 👻 FANTASMA ${PIP.j + 1}/${n} · ${nocheV(NS.n[PIP.j] || 0)} km/h · ${NS.n[PIP.j] || 0} 🧊`;
  if (who.innerHTML !== txt) who.innerHTML = txt; d.querySelector('#pipAuto').classList.toggle('on', PIP.auto);
  const rc = document.getElementById('pipView').getBoundingClientRect(); if (rc.width < 10) return;
  const p = g.getWorldPosition(new THREE.Vector3()), up = p.clone().normalize(), S = HUMAN_S * 1.8;   // at real size, on the road (not the far-away giant)
  if (PIP.prev) { const dv = p.clone().sub(PIP.prev); dv.addScaledVector(up, -dv.dot(up));                   // its way forward, from how it moves
    if (dv.lengthSq() > 1e-20) { dv.normalize(); PIP.dir = PIP.dir ? PIP.dir.lerp(dv, 0.04).normalize() : dv; } }
  PIP.prev = p.clone();
  let fw = PIP.dir ? PIP.dir.clone() : new THREE.Vector3(0, 1, 0).cross(up); fw.addScaledVector(up, -fw.dot(up)); if (fw.lengthSq() < 1e-9) fw.set(1, 0, 0); fw.normalize();
  // 🎥 the same shot as «👁 SEGUIR AL FANTASMA» in the big view (DIR_ANG.ghost, creator 2026-12-05: «así se tiene que ver»): close,
  // from the side and a little ahead, low, so you see its face, its glowing eyes and the fog trail behind it
  const A = DIR_ANG.ghost, sd = up.clone().cross(fw).normalize(), nn = A.n * 0.35;
  const off = up.clone().multiplyScalar(A.u).addScaledVector(sd, nn * PIP.tu.s).addScaledVector(fw, A.e * PIP.tu.f).normalize();
  const lk = p.clone().addScaledVector(fw, A.ahead).addScaledVector(up, PIP.tu.h * S);
  const c = PIP.cam; c.position.copy(lk).addScaledVector(off, A.d * PIP.tu.d * (rc.width / rc.height < 1.3 ? 1.7 : 1));
  c.up.copy(up); c.lookAt(lk); c.near = S * 0.3; c.far = 0.03; c.aspect = rc.width / rc.height; c.updateProjectionMatrix();   // (⤢ big on a phone is tall: step back)
  // the main view may be far away (giant runners, or dots): for this shot the ghost and everyone within 3 km are life-size and whole
  const saved = [], lim = 3000 * M_U;
  for (const q of runners) { if (q !== g && q.position.distanceTo(p) > lim) continue; const u = q.userData;
    saved.push([q, q.scale.x, q.visible, u.imp]); q.scale.setScalar(q === g ? S : HUMAN_S); q.visible = true;
    if (u.imp && u.body) { u.body.visible = u.legs[0].visible = u.legs[1].visible = true; u.head.visible = u.headOn !== false; u.hair.visible = u.hairOn !== false; } }
  const H = renderer.domElement.clientHeight, y = H - rc.bottom;
  renderer.setScissorTest(true); renderer.setScissor(rc.left, y, rc.width, rc.height); renderer.setViewport(rc.left, y, rc.width, rc.height);
  // 🛣️ like «correr a pie» (creator 2026-12-05: «el fantasma está en correr a pie modo»): for this shot the street (track, lanes,
  // crowd) is moved under the ghost, then put back where the big view has it
  let stS = null; try { if (PIP.tu.st && street.km != null && !(live && live.g === g && street.grp.visible)) {
    stS = [street.grp.position.clone(), street.grp.quaternion.clone(), street.grp.visible, road.visible];
    const L = p.length(), lat = 90 - Math.acos(p.y / L) * 180 / Math.PI, lon = ((Math.atan2(p.z, -p.x) * 180 / Math.PI) + 360) % 360 - 180, A2 = pose(lat, lon, roadTop(lon));
    street.grp.position.copy(A2.pos); street.grp.quaternion.copy(A2.q); street.grp.visible = true; road.visible = false; } } catch (e) { stS = null; }
  const amb = ambient.intensity; ambient.intensity = amb * PIP.tu.l;
  renderer.render(scene, c); ambient.intensity = amb;
  if (stS) { street.grp.position.copy(stS[0]); street.grp.quaternion.copy(stS[1]); street.grp.visible = stS[2]; road.visible = stS[3]; }
  // 🖼 copied into its own little canvas, ABOVE the storm's dark fog and rain (drawn under them it looked dark and smeared; creator 2026-12-05)
  try { const pv = document.getElementById('pipView'); let cv = pv.querySelector('canvas'); if (!cv) { cv = document.createElement('canvas'); pv.appendChild(cv); }
    const dpr = renderer.getPixelRatio(), cr = renderer.domElement.getBoundingClientRect(), w = Math.round(rc.width * dpr), h = Math.round(rc.height * dpr);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    cv.getContext('2d').drawImage(renderer.domElement, Math.round((rc.left - cr.left) * dpr), Math.round((rc.top - cr.top) * dpr), w, h, 0, 0, w, h); } catch (e) {}
  renderer.setScissorTest(false); renderer.setViewport(0, 0, renderer.domElement.clientWidth, H);
  for (const [q, sc, v, imp] of saved) { const u = q.userData; q.scale.setScalar(sc); q.visible = v;
    if (imp && u.body) { u.body.visible = u.legs[0].visible = u.legs[1].visible = false; u.head.visible = u.hair.visible = false; } } }
// 👻 small catch feed in the corner for everybody: max 3 lines, gone after 4.5 s, never blocks the view or the taps
function ghFeed(html) { let f = document.getElementById('ghFeed'); if (!f) { f = document.createElement('div'); f.id = 'ghFeed'; document.body.appendChild(f); }
  const d = document.createElement('div'); d.className = 'ghf'; d.innerHTML = html; f.prepend(d);
  while (f.children.length > 3) f.lastChild.remove();
  setTimeout(() => d.classList.add('out'), 4000); setTimeout(() => d.remove(), 4600); }
function ghostMat(g) { g.traverse((m) => { if (m.isMesh && m.material && m.material.color && m.material.side !== THREE.BackSide && !g.userData.eyes.includes(m)) {
  m.material = m.material.clone(); m.material.color.lerp(new THREE.Color(0xCFEFFF), 0.8); m.material.transparent = true; m.material.opacity = 0.82; } });
  g.userData.base *= 1.8; g.scale.setScalar(g.userData.base);
  const d = document.createElement('div'); d.className = 'lbl noche'; const o = new CSS2DObject(d); o.position.set(0, 3.2, 0); g.add(o); g.userData.nlabel = o; }
function nocheGlobe() { try {
  const on = nocheOn() && NTRACK.length > 0;
  if (on && !nocheGr) { nocheGr = makeRunner(NOCHE_R); nocheGr.userData.running = true; ghostMat(nocheGr); runners.push(nocheGr); ghostStyle(nocheGr); }
  if (on && !NS.extra.length) NTRACK[0].forEach((_, j) => { const r = { user: 'FANTASMA ' + (j + 1), pos: 999, comments: 0, km: 0, last: 0, segs: null, noche: true, gi: j };
    const g = makeRunner(r); g.userData.running = true; ghostMat(g); runners.push(g); NS.extra.push(g); ghostStyle(g); });
  if (!on && nocheGr) { ghCleanup(); globe.remove(nocheGr); runners.splice(runners.indexOf(nocheGr), 1); nocheGr = null;
    for (const g of NS.extra) { globe.remove(g); runners.splice(runners.indexOf(g), 1); } NS.extra = []; }
  if (fantG) fantG.visible = !on;
  if (nocheGr) { NOCHE_R.km = nocheKm(); nocheGr.userData.nlabel.element.textContent = `👻 EL FANTASMA · ${nocheSpeed()} km/h`;
    NS.extra.forEach((g, j) => { g.visible = j !== NS.focus; g.userData.r.km = nocheKm(nowMin(), j); g.userData.nlabel.element.textContent = `👻 ${nocheV(NS.n[j] || 0)} km/h · ${NS.n[j] || 0} 🧊`; }); }
} catch (e) { console.error('noche globe', e); } }
// ---------------------------------------------------------------- 👻 EL FANTASMA EN MODO FANTASMA (niebla, hielo, contador, seguir, repetición x60)
// Same character as the runners (makeRunner) but ghost: icy, translucent, floating, wispy tail, glowing eyes, a fog trail that grows with its speed.
// Everything is built from small shared pieces and only exists while the event is on.
const GHV = new THREE.Vector3(), GHC = new THREE.Color(), GHRED = new THREE.Color(0xFF3B3B);
const GHFX = { tex: null, t0: performance.now(), raf: 0, ice: new Map(), frost: [], bursts: [], mist: [], shown: 0, seenLast: 0 };
function ghTex() { if (GHFX.tex) return GHFX.tex; const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'), g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.35, 'rgba(200,238,255,.55)'); g.addColorStop(1, 'rgba(160,220,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  return (GHFX.tex = new THREE.CanvasTexture(c)); }
const ghSprite = (col, op) => new THREE.Sprite(new THREE.SpriteMaterial({ map: ghTex(), color: col, transparent: true, opacity: op, depthWrite: false }));
const GH_RING = new THREE.RingGeometry(1.1, 1.9, 24), GH_OCT = new THREE.OctahedronGeometry(0.22), GH_ICE = new THREE.IcosahedronGeometry(1.45, 0);
const GH_ICE_MAT = new THREE.MeshBasicMaterial({ color: 0xA8E6FF, transparent: true, opacity: 0.42, depthWrite: false });
const GH_BALL = new THREE.SphereGeometry(1, 12, 10);
const GH_WISP = new THREE.CylinderGeometry(0.47, 0.06, 1.15, 18, 1, true);
let GH_WISP_MAT = null; function ghWispMat() { if (!GH_WISP_MAT) { const c = document.createElement('canvas'); c.width = 4; c.height = 64; const x = c.getContext('2d'), gr = x.createLinearGradient(0, 0, 0, 64);
  gr.addColorStop(0, '#fff'); gr.addColorStop(0.35, '#a0a0a0'); gr.addColorStop(1, '#000'); x.fillStyle = gr; x.fillRect(0, 0, 4, 64);
  GH_WISP_MAT = new THREE.MeshBasicMaterial({ color: 0xCFE9FF, alphaMap: new THREE.CanvasTexture(c), transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide }); } return GH_WISP_MAT; }
const GH_DISC = new THREE.CircleGeometry(1.4, 9), GH_CRY = new THREE.ConeGeometry(0.2, 1, 5);
function ghTint(root, U) { root.traverse((m) => { if (m.isMesh && m.material && m.material.color && m.material.side !== THREE.BackSide && !U.eyes.includes(m) && !m.userData.gt && m.geometry !== SHADOW_GEO && !(U.puffs && U.puffs.includes(m))) {
  m.material = m.material.clone(); m.material.color.lerp(new THREE.Color(0xCFEFFF), 0.92); m.material.transparent = false; m.material.opacity = 1; m.material.depthWrite = true; if (m.material.emissive) m.material.emissive.setHex(0x4F8FBF); m.userData.gt = 1; } }); }
function ghPose(u, t) { const sp = nocheSpeed(), f = Math.max(0, Math.min(1, (sp - 50) / 650));       // 👻 no walk cycle: it glides, moderate lean, arms relaxed back and a little out
  u.body.rotation.x = 0.28 + 0.14 * f; u.body.position.y = 0.75 + FEET + Math.sin(t * 2.2) * 0.05;
  const fl = Math.sin(t * 5) * 0.08 * (0.4 + f);
  u.arms[0].rotation.x = u.arms[1].rotation.x = 0.85 + 0.25 * f + fl; u.arms[0].rotation.z = -0.32; u.arms[1].rotation.z = 0.32;
  u.arms[0].children[0].rotation.x = u.arms[1].children[0].rotation.x = 0; u.legs[0].rotation.x = u.legs[1].rotation.x = 0;
  if (u.tail) { u.tail.rotation.x = 0.9 + 0.3 * f; u.tail.rotation.z = Math.sin(t * 6) * 0.15; } }
function ghostStyle(g) { try {
  const U = g.userData; try { dressUp(g); } catch (e) {}                                                 // the same full body as the runners: head, torso, arms, hair
  U.body.traverse((m) => { if (m.geometry === SHORTS_GEO || m.geometry === BIB_GEO) m.visible = false; });   // no shorts, no race bib
  (U.shoes || []).forEach((s) => (s.visible = false)); U.legs.forEach((l) => (l.visible = false));        // from the hips down: smoke instead of legs
  ghTint(g, U);
  U.eyes.forEach((m, i) => { if (m.material && i % 2 === 0) m.material.color.setHex(0x7FFBFF); });     // glowing eyes
  try { U.hair.material.color.setHex(0xEAF8FF); } catch (e) {}
  if (U.mini) U.mini.element.classList.add('gh-nomini');
  g.traverse((m) => { if (m.isMesh && m.material && m.material.side === THREE.BackSide) { m.material = m.material.clone(); m.material.color.setHex(0x8FDCFF); } });   // icy outline instead of black ink
  const fg = new THREE.Group(); g.add(fg); U.fg = fg;                                                  // everything that floats up and down
  for (const c of [...g.children]) { if (c === fg || c.isCSS2DObject || c.geometry === SHADOW_GEO || (U.puffs && U.puffs.includes(c))) continue; fg.add(c); }
  const cola = new THREE.Group(); cola.position.set(0, -0.7, 0); U.body.add(cola); U.cola = cola;   // 👻 one tail, born at the hips, stays on the body
  const wisp = new THREE.Mesh(GH_WISP, ghWispMat()); wisp.rotation.x = Math.PI / 2; wisp.position.set(0, 0, -0.575); wisp.renderOrder = 2; cola.add(wisp); U.wisp = wisp;
  const halo = ghSprite(0x8FE0FF, 0.5); halo.scale.set(2.1, 2.1, 1); halo.position.set(0, 1.6 + FEET, -0.4); fg.add(halo); U.halo = halo;
  const tailMat = toon(0xC8F0FF); tailMat.transparent = true; tailMat.opacity = 0.84; tailMat.depthWrite = true; if (tailMat.emissive) tailMat.emissive.setHex(0x3A7A9A);
  U.smoke = []; for (let i = 0; i < 7; i++) { const m = new THREE.Mesh(GH_BALL, tailMat); cola.add(m); U.smoke.push(m); }   // 👻 a soft round tail near the hips…
  U.wisps = []; for (let i = 0; i < 16; i++) { const s = ghSprite(i % 3 ? 0xD8F2FF : 0xFFFFFF, 0.7); s.renderOrder = 3; cola.add(s); U.wisps.push(s); }   // …that turns into smoke and fades
  U.mist = []; for (let i = 0; i < 4; i++) { const s = ghSprite(0xBFE8FF, 0.4); s.renderOrder = 4; cola.add(s); U.mist.push(s); }
  // 😮 ghost face: big glowing eyes and an "O" mouth
  U.eyes.forEach((m, i) => { if (i % 2 === 0) { m.scale.set(1.25, 1.7, 0.6); m.material = m.material.clone(); } else m.visible = false; });
  U.eyeGlow = U.eyes.filter((m, i) => i % 2 === 0).map((e) => { const s = ghSprite(0x7FFBFF, 0.85); s.scale.set(0.55, 0.65, 1); s.position.copy(e.position); s.position.z += 0.08; s.renderOrder = 5; fg.add(s); return s; });
  const mouth = new THREE.Mesh(GH_BALL, new THREE.MeshBasicMaterial({ color: 0x0A1A3A })); mouth.scale.set(0.12, 0.16, 0.05); mouth.position.set(0, 1.66 + FEET, 0.55); fg.add(mouth); U.mouth = mouth;
  // 🌙 a glow on the road under it (strong at night) and a beacon you can see from space
  const pool = new THREE.Mesh(GH_DISC, new THREE.MeshBasicMaterial({ map: ghTex(), color: 0x6FD6FF, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
  pool.rotation.x = -Math.PI / 2; pool.position.y = 0.08; pool.scale.setScalar(2.4); g.add(pool); U.pool = pool;
  const beacon = new THREE.Sprite(new THREE.SpriteMaterial({ map: ghTex(), color: 0x8FE8FF, transparent: true, opacity: 0, depthWrite: false, depthTest: false, sizeAttenuation: false, blending: THREE.AdditiveBlending }));
  beacon.position.y = 1.4 + FEET; beacon.renderOrder = 9; g.add(beacon); U.beacon = beacon;
  U.gfly = true; U.streaks = [];
  if (!GHFX.raf) ghLoop();
} catch (e) { console.error('ghostStyle', e); } }
function ghCleanup() { try { GHFX.bursts.forEach((b) => b.g.parent && b.g.parent.remove(b.g)); GHFX.bursts.length = 0; for (const f of GHFX.frost) f.m.parent && f.m.parent.remove(f.m); GHFX.frost.length = 0;
  for (const p of GHFX.trail || []) { p.g.parent && p.g.parent.remove(p.g); p.mat.dispose(); } GHFX.trail = [];
  if (typeof live !== 'undefined' && live && live.director) live.director.next = 0; if (live && live.g === nocheGr) live.free = true; } catch (e) {} }
// ❄️ the route freezes where the ghost passes: icy patches with crystals that stay and fade slowly
function ghTrail() { const U = nocheGr.userData, p = nocheGr.position, now = performance.now(); GHFX.trail = GHFX.trail || [];
  if (!U.lp) U.lp = p.clone();
  else if (p.distanceTo(U.lp) > 5 * nocheGr.scale.x) { U.lp.copy(p);
    const grp = new THREE.Group(); grp.position.copy(p); grp.quaternion.copy(nocheGr.quaternion); grp.scale.copy(nocheGr.scale);
    const mat = new THREE.MeshBasicMaterial({ color: 0xBFEBFF, transparent: true, opacity: 0.7, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    const disc = new THREE.Mesh(GH_DISC, mat); disc.rotation.x = -Math.PI / 2; disc.position.y = 0.07; disc.scale.set(1.8 + Math.random() * 1.2, 1.1 + Math.random() * 0.8, 1); grp.add(disc);
    for (let i = 0; i < 3; i++) { const c = new THREE.Mesh(GH_CRY, mat); const h = 0.5 + Math.random() * 0.9; c.scale.set(1, h, 1); c.position.set((Math.random() - 0.5) * 3.4, h * 0.5, (Math.random() - 0.5) * 2.2); c.rotation.set((Math.random() - 0.5) * 0.5, 0, (Math.random() - 0.5) * 0.5); grp.add(c); }
    globe.add(grp); GHFX.trail.push({ g: grp, mat, t0: now });
    if (GHFX.trail.length > 70) { const o = GHFX.trail.shift(); o.g.parent && o.g.parent.remove(o.g); o.mat.dispose(); } }
  for (let i = GHFX.trail.length - 1; i >= 0; i--) { const q = GHFX.trail[i], k = (now - q.t0) / 80000;
    if (k >= 1) { q.g.parent && q.g.parent.remove(q.g); q.mat.dispose(); GHFX.trail.splice(i, 1); continue; }
    q.mat.opacity = 0.7 * Math.pow(1 - k, 1.2); } }
function ghLoop() { GHFX.raf = 0; if (!nocheGr) return; GHFX.raf = requestAnimationFrame(ghLoop); if (document.hidden) return;
  const t = (performance.now() - GHFX.t0) / 1000;
  for (const G of [nocheGr, ...NS.extra]) { if (!G || !G.visible || !G.userData.fg) continue; const j = G === nocheGr ? NS.focus : NS.extra.indexOf(G);
    try { ghAnim(G, (G === nocheGr && window.__lgvGhostSp) || nocheV(NS.n[j] || 0), t); } catch (e) {} }
  ghTrail();
  ghBurstTick();
}
const GHW = new THREE.Vector3();
function ghAnim(G, sp, t) { const f = Math.max(0, Math.min(1, (sp - 50) / 650)), U = G.userData;
  const near = camera.position.distanceTo(G.getWorldPosition(GHW)) < 0.004; if (U.cola && U.cola.visible !== near) U.cola.visible = near;   // (the tail only up close: light on phones)
  const lift = 0.55 + Math.sin(t * 2.2) * 0.22; U.fg.position.y = lift;
  const len = 2.4 + f * 3.2, freq = 2.2 + f * 3.5, amp = 0.32 + 0.3 * f, nS = U.smoke.length, stretch = 1;
  // 👻 one S-shaped tail: wide at the hips, waving side to side more and more toward the tip, which curls up and fades into mist
  const tailAt = (u) => [Math.sin(t * freq - u * 4.2) * amp * (0.15 + u), -0.55 * u + 0.25 * u * u * u + Math.sin(t * freq * 0.7 - u * 3) * 0.06 * u, 0.15 - u * len];   // -z = behind (toward the ice it leaves on the road)
  if (U.cola) { U.cola.rotation.x = 0; U.cola.rotation.z = Math.sin(t * (1.6 + f * 3.2)) * (0.03 + 0.08 * f); }
  if (U.wisp) U.wisp.visible = false;                                                                   // (the old cone made it look like a drill)
  if (near) {
  for (let i = 0; i < nS; i++) { const u = (i / (nS - 1)) * 0.32, s = U.smoke[i], rad = 0.52 * (1 - u * 1.6) + 0.06, [x, y, z] = tailAt(u);
    s.position.set(x, y, z); s.scale.set(rad * 1.05, rad, rad); s.visible = true; }
  for (let i = 0; i < U.wisps.length; i++) { const u = 0.26 + (i / (U.wisps.length - 1)) * 0.74, s = U.wisps[i], [x, y, z] = tailAt(u), sc = 1.15 * (1 - u) + 0.28 + 0.06 * Math.sin(t * 5 + i);
    s.position.set(x, y, z); s.scale.set(sc, sc, 1); s.material.opacity = 0.85 * Math.pow(1 - u, 0.8) + 0.05; }
  for (let i = 0; i < U.mist.length; i++) { const s = U.mist[i], late = (i + 1) / (U.mist.length + 1);
    { const [x, y, z] = tailAt(1 + late * 0.25); s.position.set(x, y + late * 0.3, z); }
    const sc = (0.35 - late * 0.15) * (1 + f * 0.2); s.scale.set(sc, sc, 1); s.material.opacity = (0.38 - late * 0.22) * (0.5 + 0.45 * f); }
  }
  // 🌙 night: is the sun behind the planet here?
  const wp = G.getWorldPosition(GHV), night = allNight() ? 1 : Math.max(0, Math.min(1, 0.5 - wp.normalize().dot(SUN) * 3));
  // 😡 the faster it goes the angrier: cyan eyes turn red from 75 km/h (red at 110)
  const rage = Math.max(0, Math.min(1, (sp - 75) / 35)); GHC.setHex(0x7FFBFF).lerp(GHRED, rage);
  if (U.eyeGlow) { U.eyes.forEach((m, i) => { if (i % 2 === 0) m.material.color.copy(GHC); }); U.eyeGlow.forEach((s) => { s.material.color.copy(GHC); s.material.opacity = 0.6 + 0.35 * night + Math.sin(t * 7) * 0.1; }); }
  U.halo.material.color.setHex(0x8FE0FF).lerp(GHRED, rage * 0.5);
  U.halo.material.opacity = 0.22 + 0.28 * f + 0.35 * night + Math.sin(t * 4) * 0.06; U.halo.scale.setScalar(2.1 + 1.2 * night + 0.8 * f);
  if (U.pool) { U.pool.material.opacity = (0.15 + 0.6 * night) * (0.85 + 0.15 * Math.sin(t * 3)); U.pool.scale.setScalar(2.4 + 1.4 * night + Math.sin(t * 2.2) * 0.2); }
  if (U.beacon) { const far = camera.position.distanceTo(GHV.copy(G.position).applyMatrix4(globe.matrixWorld)) > 0.5 ? 1 : 0;
    U.beacon.material.opacity = far * (0.55 + 0.35 * night) * (0.75 + 0.25 * Math.sin(t * 5)); U.beacon.scale.setScalar(0.07 + 0.02 * Math.sin(t * 5)); U.beacon.material.color.copy(GHC); }
  // 🌀 after a catch: a full spin and a wide-open mouth
  const sk = U.spinAt ? (performance.now() - U.spinAt) / 900 : 1;
  if (sk < 1) { U.fg.rotation.y = easeIO(sk) * Math.PI * 2; } else U.fg.rotation.y = 0;
  if (U.mouth) { const o = sk < 1 ? 1.8 : 1 + 0.15 * Math.sin(t * 3) + 0.25 * rage; U.mouth.scale.set(0.12 * (sk < 1 ? 1.4 : 1), 0.16 * o, 0.05); }
}
function ghBurst(g) { const grp = new THREE.Group(), mat = new THREE.MeshBasicMaterial({ color: 0xDFF6FF, transparent: true, opacity: 1 }), sh = [];
  for (let i = 0; i < 14; i++) { const m = new THREE.Mesh(GH_OCT, mat); m.scale.setScalar(1 + Math.random() * 1.4); const a = Math.random() * 6.28, r = 2 + Math.random() * 3.5;
    m.userData = { vx: Math.cos(a) * r, vz: Math.sin(a) * r, vy: 1.5 + Math.random() * 3 }; grp.add(m); sh.push(m); }
  const flash = ghSprite(0xDFF6FF, 0.9); flash.position.y = 1.4 + FEET; grp.add(flash); g.add(grp); GHFX.bursts.push({ g: grp, mat, sh, flash, t0: performance.now() }); if (GHFX.bursts.length > 6) { const o = GHFX.bursts.shift(); o.g.parent && o.g.parent.remove(o.g); } }
function ghBurstTick() {
  for (let i = GHFX.bursts.length - 1; i >= 0; i--) { const b = GHFX.bursts[i], k = (performance.now() - b.t0) / 1300;
    if (k >= 1) { b.g.parent && b.g.parent.remove(b.g); b.mat.dispose(); GHFX.bursts.splice(i, 1); continue; }
    b.mat.opacity = 1 - k; b.flash.material.opacity = Math.max(0, 0.9 - k * 2.2); b.flash.scale.setScalar(2 + k * 7);
    b.sh.forEach((m) => { m.position.x = m.userData.vx * k; m.position.z = m.userData.vz * k; m.position.y = 1.4 + FEET + m.userData.vy * k - 3.5 * k * k; m.rotation.x += 0.2; m.rotation.y += 0.17; }); }
}
function frzText(r) { const f = frozenAt(r), m = Math.max(0, Math.ceil(f ? f[1] - nowMin() : 0)); return `🧊 @${r.user} · Congelado · quedan ${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; }
function frzPose(u) { u.legs[0].rotation.x = 0.55; u.legs[1].rotation.x = -0.55;                        // 🧊 frozen: a fixed pose, nothing moves for 24 h
  if (u.arms) { u.arms[0].rotation.x = -0.5; u.arms[1].rotation.x = 0.5; u.arms[0].rotation.z = u.arms[1].rotation.z = 0; u.arms[0].children[0].rotation.x = u.arms[1].children[0].rotation.x = -0.4; }
  u.body.position.y = 0.75 + FEET; u.body.rotation.x = 0.28; if (u.tail) { u.tail.rotation.z = 0; u.tail.rotation.x = 0.75; }
  if (u.pet) u.pet.position.y = FEET; }
function iceSync() { try {
  const now = nowMin(), want = new Set(); for (const r of RUN) if (r.segs && frozenAt(r, now)) want.add(r);
  for (const [r, en] of GHFX.ice) if (!want.has(r)) { const g = en.g; g.userData.frz = false;                   // the 24 h are over: the ice cracks and shatters
    if (en.m.parent) { ghBurst(g); en.m.parent.remove(en.m); } if (en.lbl) { g.remove(en.lbl); en.lbl.element.remove(); } en.sp.forEach((q) => { q.parent && q.parent.remove(q); q.material.dispose(); }); GHFX.ice.delete(r); }
  for (const r of want) { let en = GHFX.ice.get(r);
    if (!en) { const g = runners.find((x) => x.userData.r === r); if (!g) continue;
      const m = new THREE.Mesh(GH_ICE, GH_ICE_MAT); m.scale.set(1, 1.55, 1); m.position.y = 1.3 + FEET; g.add(m);
      const d = document.createElement('div'); d.className = 'lbl frz'; const lbl = new CSS2DObject(d); lbl.position.set(0, 3.5, 0); lbl.userData.frz = true; g.add(lbl);
      const sp = []; for (let i = 0; i < 4; i++) { const q = ghSprite(0xDFF6FF, 0.8); g.add(q); sp.push(q); }
      en = { g, m, lbl, sp, left: 1e9 }; GHFX.ice.set(r, en); g.userData.frz = true; }
    en.left = frozenAt(r, now)[1] - now; en.lbl.element.textContent = frzText(r); }
  if (GHFX.ice.size && !GHFX.frz) frzLoop();
} catch (e) { console.error('iceSync', e); } }
function frzLoop() { GHFX.frz = 0; if (!GHFX.ice.size) return; GHFX.frz = requestAnimationFrame(frzLoop); if (document.hidden) return;
  const t = performance.now() / 1000; if (!GHFX.raf) ghBurstTick();
  for (const en of GHFX.ice.values()) { const u = en.g.userData, on = !u.far && en.g.visible; en.sp.forEach((q) => (q.visible = on)); if (!on) continue;
    en.sp.forEach((q, i) => { const a = t * 0.8 + i * 1.57, ph = (t * 0.45 + i / 4) % 1; q.position.set(Math.cos(a) * 1.25, 0.4 + FEET + ph * 2.6, Math.sin(a) * 1.25); q.scale.setScalar(0.4 + 0.25 * Math.sin(t * 6 + i * 2)); q.material.opacity = (1 - ph) * 0.9; });
    en.m.scale.set(1 + (en.left < 1 ? Math.sin(t * 45) * 0.04 : 0), 1.55, 1 + (en.left < 1 ? Math.cos(t * 41) * 0.04 : 0)); } }
function frostMesh() { const grp = new THREE.Group(), ring = new THREE.Mesh(GH_RING, new THREE.MeshBasicMaterial({ color: 0x9FE3FF, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.06; grp.add(ring); const glow = ghSprite(0x7FD6FF, 0.4); glow.scale.set(5, 5, 1); glow.position.y = 1.4 + FEET; grp.add(glow);
  const sh = []; for (let i = 0; i < 4; i++) { const m = new THREE.Mesh(GH_OCT, new THREE.MeshBasicMaterial({ color: 0xDFF6FF, transparent: true, opacity: 0.8 })); sh.push(m); grp.add(m); }
  grp.userData.set = (k) => { ring.material.opacity = 0.15 + 0.6 * k; ring.scale.setScalar(0.6 + 0.6 * k); glow.material.opacity = 0.1 + 0.55 * k;
    sh.forEach((m, i) => { const a = i * 1.57 + k * 3; m.position.set(Math.cos(a) * (1.3 - 0.4 * k), 0.5 + i * 0.35 + FEET, Math.sin(a) * (1.3 - 0.4 * k)); m.material.opacity = 0.3 + 0.6 * k; }); };
  grp.userData.dispose = () => { ring.material.dispose(); glow.material.dispose(); sh.forEach((m) => m.material.dispose()); };
  return grp; }
function frostSync() { try {
  const rm = (f) => { f.m.parent && f.m.parent.remove(f.m); f.m.userData.dispose(); };
  if (!nocheOn() || !NTRACK.length || !nocheLeft) { GHFX.frost.forEach(rm); GHFX.frost.length = 0; return; }
  const n = nowMin(), gk = nocheKm(n), C = [];
  for (const r of nocheLeft) { if (CAUGHT.has(r.user) || frozenAt(r, n)) continue; const d = kmAt(r, n) - gk; if (d > -0.3 && d < 14) C.push([d, r]); }
  C.sort((a, b) => a[0] - b[0]); C.length = Math.min(C.length, 8);
  const want = new Map(C.map(([d, r]) => [r, d]));
  GHFX.frost = GHFX.frost.filter((f) => { if (want.has(f.r)) return true; rm(f); return false; });
  for (const [r, d] of want) { let f = GHFX.frost.find((x) => x.r === r);
    if (!f) { const g = runners.find((x) => x.userData.r === r); if (!g) continue; f = { r, m: frostMesh() }; g.add(f.m); GHFX.frost.push(f); }
    f.m.userData.set(Math.max(0, Math.min(1, 1 - d / 14))); }
} catch (e) { console.error('frost', e); } }
function frostEdge() { try { let el = document.getElementById('frostEdge'); if (!el) { el = document.createElement('div'); el.id = 'frostEdge'; document.body.appendChild(el); }
  const n = nowMin(), mr = me && RUN.find((x) => x.user === me); let a = 0, fz = false;
  if (mr) { if (frozenAt(mr, n)) { a = 0.6; fz = true; } else if (nocheOn(n) && NTRACK.length && !CAUGHT.has(me)) { const d = kmAt(mr, n) - nocheKm(n); if (d > 0 && d < 30) a = (1 - d / 30) * 0.85; } }
  if (GHFX.edgePulse && Date.now() < GHFX.edgePulse) { a = 1; fz = true; }
  ghWarn(mr, n);
  el.classList.toggle('frozen', fz); el.style.opacity = a; } catch (e) {} }
// ⛈️ THE FANTASMA'S STORM (from the countdown to the end): rain drawn in 2D over the planet (light on phones), lightning that
// lights up the whole world, thunder a moment later, gusts of wind, and a drifting fog with a dark vignette
const STORM = { cv: null, x: null, drops: [], next: 0, gustAt: 0, k: 0, last: 0 };
function stormEls() { if (STORM.cv) return;
  const fog = document.createElement('div'); fog.id = 'stormFog'; fog.innerHTML = '<i></i><i></i>'; document.body.appendChild(fog);
  const cv = document.createElement('canvas'); cv.id = 'stormRain'; document.body.appendChild(cv); STORM.cv = cv; STORM.x = cv.getContext('2d');
  const fl = document.createElement('div'); fl.id = 'stormFlash'; document.body.appendChild(fl);
  for (let i = 0; i < 220; i++) STORM.drops.push({ x: Math.random(), y: Math.random(), v: 0.7 + Math.random() * 0.6, l: 0.6 + Math.random() * 0.8 }); }
function boltPath(W, H) { const pts = [[W * (0.15 + Math.random() * 0.7), -10]], end = H * (0.45 + Math.random() * 0.35);
  while (pts[pts.length - 1][1] < end) { const [px, py] = pts[pts.length - 1]; pts.push([px + (Math.random() - 0.5) * W * 0.09, py + 18 + Math.random() * 34]); }
  const br = []; for (let i = 3; i < pts.length - 2; i += 3 + Math.floor(Math.random() * 3)) { const b = [pts[i]]; for (let j = 0; j < 5; j++) { const [px, py] = b[b.length - 1]; b.push([px + (Math.random() - 0.3) * 40, py + 14 + Math.random() * 22]); } br.push(b); }
  return [pts, ...br]; }
function stormBolt() { const fl = document.getElementById('stormFlash'); if (!fl) return;
  STORM.bolt = { at: performance.now(), paths: boltPath(innerWidth, innerHeight) };
  setTimeout(() => { const c = renderer.domElement; c.classList.remove('thshake'); void c.offsetWidth; c.classList.add('thshake'); }, 160);
  const seq = [[0, 0.85], [70, 0.1], [140, 1], [260, 0.35], [420, 0]]; seq.forEach(([d, o]) => setTimeout(() => { fl.style.opacity = o; }, d));
  setTimeout(() => { ambient.intensity = 3.4; }, 140);                                                        // the whole planet lights up for a moment
  const far = 300 + Math.random() * 1400; setTimeout(() => { try { SND.ui.thunder(far); } catch (e) {} }, far); }
function stormTick(ts) { requestAnimationFrame(stormTick); if (document.hidden) return; if (ts - STORM.last < 33) return; const dt = Math.min(0.1, (ts - (STORM.last || ts)) / 1000); STORM.last = ts;
  const on = allNight(); STORM.k += ((on ? 1 : 0) - STORM.k) * 0.02; if (STORM.k < 0.01 && !on) { if (STORM.cv) { STORM.cv.style.display = 'none'; document.getElementById('stormFog').classList.remove('in'); } return; }
  stormEls(); const cv = STORM.cv, x = STORM.x, W = innerWidth, H = innerHeight; cv.style.display = 'block';
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  document.getElementById('stormFog').classList.toggle('in', on);
  const alt = camera.position.length() - R, near = alt < 1.6, dens = STORM.k * (near ? 1 : 0.45), wind = 0.18 + 0.1 * Math.sin(ts / 3000);
  x.clearRect(0, 0, W, H); x.strokeStyle = `rgba(205,225,255,${0.8 * dens})`; x.lineWidth = near ? 2.2 : 1.4; x.beginPath();
  const n = Math.round(STORM.drops.length * (W < 760 ? 0.6 : 1));
  for (let i = 0; i < n; i++) { const d = STORM.drops[i]; d.y += d.v * dt * 1.6; d.x += wind * d.v * dt * 1.6; if (d.y > 1.05) { d.y = -0.05; d.x = Math.random() * 1.2 - 0.1; } if (d.x > 1.05) d.x -= 1.1;
    const L = (near ? 26 : 14) * d.l, px = d.x * W, py = d.y * H; x.moveTo(px, py); x.lineTo(px - wind * L, py - L); }
  x.stroke();
  if (STORM.bolt) { const age = performance.now() - STORM.bolt.at; if (age > 420) STORM.bolt = null;   // ⚡ the bolt itself, flickering
    else if (age < 90 || (age > 140 && age < 330)) { x.save(); x.shadowColor = '#BFD4FF'; x.shadowBlur = 22; x.lineCap = 'round'; x.lineJoin = 'round';
      STORM.bolt.paths.forEach((pts, i) => { x.lineWidth = i ? 2 : 5; x.strokeStyle = i ? 'rgba(220,230,255,.75)' : '#FFFFFF'; x.beginPath(); pts.forEach(([a, b], j) => (j ? x.lineTo(a, b) : x.moveTo(a, b))); x.stroke(); });
      x.restore(); } }
  if (!on) return; const now = performance.now();
  // 👻 ghosts drifting through the fog and 🦇 bats, now and then
  if (!STORM.spook) STORM.spook = now + 6000; if (now > STORM.spook) { STORM.spook = now + 11000 + Math.random() * 14000; spook(); }
  if (!STORM.bats) STORM.bats = now + 15000; if (now > STORM.bats) { STORM.bats = now + 24000 + Math.random() * 20000; bats(); }
  if (!STORM.next) STORM.next = now + 4000 + Math.random() * 5000;
  if (now > STORM.next) { STORM.next = now + 9000 + Math.random() * 14000; stormBolt(); }
  if (now - STORM.gustAt > 28000 + Math.random() * 20000) { STORM.gustAt = now; try { SND.ui.gust(); } catch (e) {} } }
requestAnimationFrame(stormTick);
// 👻 a little cartoon ghost drawn in SVG: wavy tail, blinking eyes, "oooh" mouth and waving arms (SMIL, works on phones too)
const SPOOK_SVG = `<svg viewBox="0 0 120 150" xmlns="http://www.w3.org/2000/svg">
 <g><animateTransform attributeName="transform" type="rotate" values="-14 60 60;6 60 60;-14 60 60" dur="1.1s" repeatCount="indefinite"/>
  <ellipse cx="16" cy="78" rx="11" ry="17" fill="#EAF8FF" stroke="#8FDCFF" stroke-width="4"/></g>
 <g><animateTransform attributeName="transform" type="rotate" values="14 60 60;-6 60 60;14 60 60" dur="1.1s" begin="0.3s" repeatCount="indefinite"/>
  <ellipse cx="104" cy="78" rx="11" ry="17" fill="#EAF8FF" stroke="#8FDCFF" stroke-width="4"/></g>
 <path fill="#EAF8FF" stroke="#8FDCFF" stroke-width="4" stroke-linejoin="round">
  <animate attributeName="d" dur="0.9s" repeatCount="indefinite" values="M22 70 Q22 12 60 12 Q98 12 98 70 L98 128 Q88 142 78 128 Q69 114 60 128 Q51 142 42 128 Q32 114 22 128 Z;M22 70 Q22 12 60 12 Q98 12 98 70 L100 124 Q90 112 80 126 Q70 142 60 128 Q50 112 40 126 Q30 142 20 126 Z;M22 70 Q22 12 60 12 Q98 12 98 70 L98 128 Q88 142 78 128 Q69 114 60 128 Q51 142 42 128 Q32 114 22 128 Z"/></path>
 <ellipse cx="45" cy="56" rx="8" ry="11" fill="#0A1A3A"><animate attributeName="ry" values="11;11;1;11;11" keyTimes="0;0.85;0.9;0.95;1" dur="3s" repeatCount="indefinite"/></ellipse>
 <ellipse cx="75" cy="56" rx="8" ry="11" fill="#0A1A3A"><animate attributeName="ry" values="11;11;1;11;11" keyTimes="0;0.85;0.9;0.95;1" dur="3s" repeatCount="indefinite"/></ellipse>
 <circle cx="48" cy="52" r="2.6" fill="#7FFBFF"/><circle cx="78" cy="52" r="2.6" fill="#7FFBFF"/>
 <ellipse cx="60" cy="84" rx="7" ry="9" fill="#0A1A3A"><animate attributeName="ry" values="6;12;6" dur="1.4s" repeatCount="indefinite"/></ellipse>
</svg>`;
const BAT_SVG = `<svg viewBox="0 0 64 36" xmlns="http://www.w3.org/2000/svg">
 <g><animateTransform attributeName="transform" type="rotate" values="-38 32 18;28 32 18;-38 32 18" dur="0.26s" repeatCount="indefinite"/>
  <path d="M30 18 Q22 4 4 6 Q9 11 6 17 Q12 14 15 20 Q19 15 23 21 Q26 17 30 20 Z" fill="#1A1028" stroke="#000" stroke-width="1.5"/></g>
 <g><animateTransform attributeName="transform" type="rotate" values="38 32 18;-28 32 18;38 32 18" dur="0.26s" repeatCount="indefinite"/>
  <path d="M34 18 Q42 4 60 6 Q55 11 58 17 Q52 14 49 20 Q45 15 41 21 Q38 17 34 20 Z" fill="#1A1028" stroke="#000" stroke-width="1.5"/></g>
 <ellipse cx="32" cy="19" rx="5.5" ry="7" fill="#24163A" stroke="#000" stroke-width="1.5"/>
 <path d="M28 14 L27 8 L30.5 12 Z M36 14 L37 8 L33.5 12 Z" fill="#24163A" stroke="#000" stroke-width="1"/>
 <circle cx="30" cy="17" r="1.3" fill="#FF3B3B"/><circle cx="34" cy="17" r="1.3" fill="#FF3B3B"/>
</svg>`;
function spook() { try { const el = document.createElement('div'); el.innerHTML = SPOOK_SVG; el.className = 'spook'; const ltr = Math.random() < 0.5, near = Math.random() < 0.3;
  el.style.top = (18 + Math.random() * 50) + '%'; el.style.setProperty('--s', near ? 1.6 : 0.6 + Math.random() * 0.5); el.style.setProperty('--o', near ? 0.5 : 0.22 + Math.random() * 0.18);
  el.style.animationName = ltr ? 'spookL' : 'spookR'; el.style.animationDuration = (near ? 5 : 9 + Math.random() * 6) + 's';
  document.body.appendChild(el); el.addEventListener('animationend', () => el.remove()); if (near) try { SND.ui.wind(); } catch (e) {} } catch (e) {} }
function bats() { try { const n = 3 + Math.floor(Math.random() * 4), y = 10 + Math.random() * 40, ltr = Math.random() < 0.5;
  for (let i = 0; i < n; i++) { const b = document.createElement('div'); b.className = 'bat'; b.innerHTML = BAT_SVG;
    b.style.top = (y + (Math.random() - 0.5) * 12) + '%'; b.style.width = (34 + Math.random() * 30) + 'px'; b.style.animationName = ltr ? 'batL' : 'batR';
    b.style.animationDuration = (4 + Math.random() * 2.5) + 's'; b.style.animationDelay = (i * 0.18) + 's'; document.body.appendChild(b); b.addEventListener('animationend', () => b.remove()); } } catch (e) {} }
// ⏳ the 50 minutes before it comes out: a big countdown for everyone
function ghCount() { try { let el = document.getElementById('ghCount'); const n = nowMin(), left = NOCHE.s - n;
  ghCaughtTick();
  if (!(left > 0 && left <= NOCHE_PRE)) { if (el) el.classList.remove('in'); return; }
  if (!el) { el = document.createElement('div'); el.id = 'ghCount'; document.body.appendChild(el); el.onclick = () => { try { openNoche(); } catch (e) {} }; }
  const sec = Math.ceil(left * 60), mm = Math.floor(sec / 60), ss = sec % 60;
  el.innerHTML = `<img src="fantasma.png" alt=""><div><small>EL FANTASMA SALE EN</small><b>${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}</b><span>comenta ESCAPO antes y toca para ver cómo escapar</span></div>`;
  el.classList.add('in'); el.classList.toggle('hot', sec <= 60); } catch (e) {} }
setInterval(ghCount, 1000);
// 🧊 where the countdown was: who got caught, one by one (newest first); a tap opens the whole list
function ghCaughtTick() { try { let el = document.getElementById('ghCaught'); const on = nocheOn();
  if (!on || !CAUGHT.size) { if (el) el.classList.remove('in'); return; }
  if (!el) { el = document.createElement('div'); el.id = 'ghCaught'; document.body.appendChild(el); el.onclick = () => ghListOpen(); }
  const list = [...CAUGHT].sort((a, b) => b[1] - a[1]), k = Math.floor(Date.now() / 3000) % Math.min(list.length, 30), [u, t] = list[k];
  const html = `<i>🧊</i><div><small>ATRAPADOS · ${list.length} · toca para ver</small><b>@${escH(u)}</b><span>${nocheClock(t)}</span></div>`;
  if (el.dataset.k !== u + list.length) { el.dataset.k = u + list.length; el.innerHTML = html; el.classList.remove('tick'); void el.offsetWidth; el.classList.add('tick'); }
  el.classList.add('in'); } catch (e) {} }
function ghListOpen() { let p = document.getElementById('ghList');
  if (!p) { p = document.createElement('div'); p.id = 'ghList'; document.body.appendChild(p); }
  const list = [...CAUGHT].sort((a, b) => b[1] - a[1]);
  p.innerHTML = `<div class="glh">🧊 ATRAPADOS (${list.length})<button type="button" id="ghListX">✕</button></div><ol>${list.map(([u, t]) => `<li data-go="${escH(u)}" class="${u === me ? 'me' : ''}"><span>@${escH(u)}</span><b>${nocheClock(t)}</b></li>`).join('')}</ol>`;
  p.style.display = 'block'; document.getElementById('ghListX').onclick = () => (p.style.display = 'none');
  p.querySelectorAll('[data-go]').forEach((li) => (li.onclick = () => { p.style.display = 'none'; select(li.dataset.go); setMode('run'); })); }
// 👻 "¡TE ALCANZA EN X MIN!": when the ghost is under 30 km behind you, with a cold wind sound (once a minute at most)
function ghWarn(mr, n) { try { let el = document.getElementById('ghWarn');
  if (!el) { el = document.createElement('div'); el.id = 'ghWarn'; document.body.appendChild(el); el.onclick = () => { try { openNoche(); } catch (e) {} }; }
  let msg = '';
  if (mr && nocheOn(n) && NTRACK.length && !CAUGHT.has(mr.user) && !frozenAt(mr, n)) { const d = kmAt(mr, n) - nocheKm(n);
    if (d > 0 && d < 30) { const gv = nocheKm(n + 1) - nocheKm(n), mv = kmAt(mr, n + 1) - kmAt(mr, n), eta = gv > mv ? d / (gv - mv) : 0;
      msg = eta > 0 ? `👻 ¡TE ALCANZA EN ${eta < 1 ? 'MENOS DE 1' : Math.ceil(eta)} MIN!` : '👻 ¡El Fantasma está a ' + d.toFixed(1) + ' km!'; } }
  document.body.classList.toggle('ghnear', !!msg);
  if (msg && Date.now() - (GHFX.beatAt || 0) > 20000) { GHFX.beatAt = Date.now(); try { for (let i = 0; i < 4; i++) setTimeout(() => SND.ui.beat(), i * 900); } catch (e) {} }
  el.classList.toggle('in', !!msg); if (msg) { el.innerHTML = `<b>${msg}</b><span>toca para ver tus poderes de escape</span>`;
    if (Date.now() - (GHFX.windAt || 0) > 60000) { GHFX.windAt = Date.now(); try { SND.ui.wind(); } catch (e) {} } } } catch (e) {} }
// 🧊 HUD: the speed counter that ticks up (+8 with a pop and a shake on every catch) and the "ATRAPÓ a @…" banner
function ghHud() { let el = document.getElementById('ghHud'); if (el) return el;
  el = document.createElement('div'); el.id = 'ghHud';
  el.innerHTML = '<div class="gh1">👻 EL FANTASMA</div><div class="gh2"><b id="ghSp">0</b><small>km/h</small><i id="ghPlus"></i></div><div class="gh3">🧊 <b id="ghN">0</b> atrapados</div><div class="ghb"><button id="ghAllBtn">👻 VER CADA FANTASMA</button><button id="ghFollow">👁 SEGUIR AL FANTASMA</button><button id="ghRep">⏩ Ver persecución x60</button></div>';
  document.body.appendChild(el); const cb = document.createElement('div'); cb.id = 'ghCatch'; document.body.appendChild(cb);
  el.querySelector('#ghFollow').onclick = () => ghFollow(); el.querySelector('#ghAllBtn').onclick = () => ghAllOpen(); el.querySelector('#ghRep').onclick = () => ghReplayStart(false); return el; }
function ghHudTick() { try { document.body.classList.toggle('ghfollow', !!(live && live.g && live.g.userData.r && live.g.userData.r.noche)); const el = ghHud(), show = nocheOn() && NTRACK.length > 0 && !!nocheGr && !GHR.on;
  el.style.display = show ? 'block' : 'none'; if (!show) return;
  const nG = Math.max(1, NS.extra.length), sp = nG > 1 ? Math.max(...NS.extra.map((_, j) => nocheV(NS.n[j] || 0))) : nocheSpeed(); if (!GHFX.shown) GHFX.shown = sp;
  const h1 = el.querySelector('.gh1'), t1 = nG > 1 ? '👻 EL MÁS RÁPIDO' : '👻 EL FANTASMA'; if (h1 && h1.textContent !== t1) h1.textContent = t1;
  const h3 = el.querySelector('.gh3'), t3 = nG > 1 ? `🧊 <b id="ghN">${CAUGHT.size}</b> atrapados<small style="display:block;opacity:.8">entre los ${nG} Fantasmas</small>` : `🧊 <b id="ghN">${CAUGHT.size}</b> atrapados`; if (h3 && h3.innerHTML !== t3) h3.innerHTML = t3; GHFX.shown += (sp - GHFX.shown) * 0.35; if (Math.abs(sp - GHFX.shown) < 1) GHFX.shown = sp;
  document.getElementById('ghSp').textContent = Math.round(GHFX.shown); document.getElementById('ghN').textContent = CAUGHT.size;
  const fb = document.getElementById('ghFollow'); fb.textContent = live && live.g && live.g.userData.r && live.g.userData.r.noche ? '⏹ DEJAR DE SEGUIR' : '👁 SEGUIR AL FANTASMA';
  frostEdge(); } catch (e) {} }
setInterval(ghHudTick, 300); setInterval(() => { iceSync(); }, 2500); setInterval(frostSync, 1500);
function ghHudPop(user, sp) { try { const el = ghHud(), pl = document.getElementById('ghPlus'); pl.textContent = '+' + NOCHE.plus;
  el.classList.remove('pop', 'shake'); void el.offsetWidth; el.classList.add('pop', 'shake');
  const cb = document.getElementById('ghCatch'); cb.textContent = `🧊 ¡ATRAPÓ a @${user}!`; cb.classList.add('in'); clearTimeout(ghHudPop.h); ghHudPop.h = setTimeout(() => cb.classList.remove('in'), 3600);
  try { SND.ui.sting(); } catch (e) {} } catch (e) {} }
function ghCatchFx(r, t) { try {
  const g = runners.find((x) => x.userData.r === r); if (g) { ghBurst(g); ghBurst(g); } iceSync(); ghHudPop(r.user, nocheSpeed()); if (nocheGr) nocheGr.userData.spinAt = performance.now();
  if (r.user === me) GHFX.edgePulse = Date.now() + 2500;
  if (typeof DIR !== 'undefined' && DIR.on) { DIR.q.unshift(`🧊 ¡ATRAPÓ a @${r.user}! El Fantasma ahora va a ${nocheSpeed()} km/h`); DIR.t = 0; DIR.gcatch = { user: r.user, at: Date.now() }; }
} catch (e) { console.error('ghCatchFx', e); } }
// 👁 follow camera: "SEGUIR AL FANTASMA" (the same live camera the game already has, locked on the ghost)
function ghFollow() { try { if (!nocheGr) return; if (live && live.g && live.g.userData.r && live.g.userData.r.noche) { stopLive(); return; }
  try { stopTour(); if (!mode || mode === 'space' || document.body.classList.contains('pista')) markMode('run'); } catch (e) {} if (!live) startLive(false, true); if (!live) return;   // (from space: down to the street, at real size)
  live.g = nocheGr; live.cut = true; live.angle = ghAng(); live.smooth = true; live.tSim = nowMin() - 20; live.nearAt = 0;
  document.getElementById('noche').style.display = 'none'; } catch (e) { console.error('ghFollow', e); } }
// ⏩ replay of the chase so far (only the real catches from the list), drawn in 2D so it is light on phones
const GHR = { on: false };
function ghReplayStart(auto, secs) { try {
  const end = Math.min(nowMin(), NOCHE.e), span = end - NOCHE.s;
  if (!NTRACK.length || span < 2) { try { toast('👻 Todavía no hay persecución para repetir'); } catch (e) {} return; }
  const rate = auto ? Math.max(60, Math.round(span * 60 / (secs || 22))) : 60;
  let box = document.getElementById('ghRepBox');
  if (!box) { box = document.createElement('div'); box.id = 'ghRepBox'; box.innerHTML = '<canvas></canvas><button class="ghx">✕</button>'; document.body.appendChild(box);
    box.querySelector('.ghx').onclick = () => ghReplayStop(); box.onclick = (e) => { if (e.target.tagName === 'CANVAS') GHR.pause = !GHR.pause; }; }
  box.style.display = 'block'; document.getElementById('noche').style.display = 'none';
  Object.assign(GHR, { on: true, auto: !!auto, rate, t: NOCHE.s, end, cv: box.querySelector('canvas'), last: 0, seen: new Set(), shards: [], mist: [], banner: null, cand: [], candAt: -1e9, pause: false, hold: 0, spShow: NOCHE.kmh, popAt: -1e9, plusAt: -1e9 });
  box.querySelector('.ghx').style.display = auto ? 'none' : ''; requestAnimationFrame(ghRepLoop);
} catch (e) { console.error('replay', e); } }
function ghReplayStop() { GHR.on = false; const b = document.getElementById('ghRepBox'); if (b) b.style.display = 'none'; }
function ghRepLoop(ts) {
  if (!GHR.on) return; requestAnimationFrame(ghRepLoop);
  const cv = GHR.cv, dpr = Math.min(2, devicePixelRatio || 1), W = Math.round(innerWidth * dpr), H = Math.round(innerHeight * dpr);
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  const x = cv.getContext('2d'), dt = GHR.last ? Math.min(0.1, (ts - GHR.last) / 1000) : 0; GHR.last = ts;
  if (!GHR.pause) { if (GHR.t < GHR.end) GHR.t = Math.min(GHR.end, GHR.t + dt * GHR.rate / 60);
    else { GHR.hold += dt; if (GHR.hold > 2.5) { if (GHR.auto) return ghReplayStop(); Object.assign(GHR, { t: NOCHE.s, hold: 0, spShow: NOCHE.kmh }); GHR.seen.clear(); GHR.shards.length = 0; } } }
  const t = GHR.t, gk = nocheKm(t) || 0, sp = nocheV(nocheBefore(Math.floor(t) + 1)), f = Math.max(0, Math.min(1, (sp - 50) / 650)), ppk = W / 70, gx = W * 0.27, gy = H * 0.5 + Math.sin(ts / 420) * 6 * dpr, ground = H * 0.66, sc = Math.max(12 * dpr, W / 38);
  GHR.spShow += (sp - GHR.spShow) * 0.2;
  if (ts - GHR.candAt > 500) { GHR.candAt = ts; GHR.cand = []; for (const r of RUN) { if (!r.segs) continue; const k = kmAt(r, t); if (k > gk - 25 && k < gk + 60) GHR.cand.push(r); } GHR.cand.length = Math.min(GHR.cand.length, 160); }
  // sky, stars, far ice hills, road
  const bg = x.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#0A1030'); bg.addColorStop(0.6, '#1B3A6E'); bg.addColorStop(1, '#2A5C94'); x.fillStyle = bg; x.fillRect(0, 0, W, H);
  x.fillStyle = 'rgba(255,255,255,.7)'; for (let i = 0; i < 40; i++) { const sx = ((i * 97.3 - gk * ppk * 0.05) % W + W) % W, sy = (i * 53.7) % (H * 0.5); x.fillRect(sx, sy, 2 * dpr, 2 * dpr); }
  x.fillStyle = 'rgba(160,210,255,.16)'; x.beginPath(); x.moveTo(0, ground); for (let i = 0; i <= 12; i++) { const hx = i * W / 12, hy = ground - (30 + ((i * 37) % 5) * 22) * dpr; x.lineTo(hx - ((gk * ppk * 0.3) % (W / 6)), hy); } x.lineTo(W, ground); x.fill();
  x.fillStyle = '#16305A'; x.fillRect(0, ground, W, H - ground); x.fillStyle = 'rgba(255,255,255,.35)'; const off = ((-gk * ppk) % (60 * dpr) + 60 * dpr) % (60 * dpr); for (let px = off - 60 * dpr; px < W; px += 60 * dpr) x.fillRect(px, ground + 28 * dpr, 30 * dpr, 4 * dpr);
  // runners
  x.textAlign = 'center'; x.lineJoin = 'round'; const names = [];
  for (const r of GHR.cand) { const k = kmAt(r, t), px = gx + (k - gk) * ppk; if (px < -sc || px > W + sc) continue;
    const fz = frozenAt(r, t), run = !fz && r.segs.some((q) => q[2] !== 0 && t >= q[0] && t < q[1]), y = ground + ((r.user.length * 7) % 5) * 5 * dpr;
    x.strokeStyle = '#1A0A10'; x.lineWidth = 2 * dpr; x.fillStyle = fz ? '#CFEFFF' : run ? '#7CFF6A' : '#D8DBE6';
    x.beginPath(); x.arc(px, y - sc * 1.55, sc * 0.3, 0, 7); x.fill(); x.stroke(); x.fillRect(px - sc * 0.22, y - sc * 1.25, sc * 0.44, sc * 0.75); x.strokeRect(px - sc * 0.22, y - sc * 1.25, sc * 0.44, sc * 0.75);
    x.fillRect(px - sc * 0.22, y - sc * 0.5, sc * 0.16, sc * 0.5); x.fillRect(px + sc * 0.06, y - sc * 0.5, sc * 0.16, sc * 0.5);
    if (fz) { x.fillStyle = 'rgba(150,225,255,.55)'; x.strokeStyle = '#fff'; x.lineWidth = 2.5 * dpr; x.beginPath(); x.roundRect(px - sc * 0.6, y - sc * 2.05, sc * 1.2, sc * 2.15, sc * 0.2); x.fill(); x.stroke(); x.font = `${sc * 0.6}px sans-serif`; x.fillStyle = '#fff'; x.fillText('❄', px, y - sc * 1.0); }
    else if (px > gx && names.length < 3 && !CAUGHT.has(r.user)) names.push([px, y, r.user]); }
  x.font = `900 ${11 * dpr}px Verdana, sans-serif`; x.lineWidth = 4 * dpr; for (const [px, y, u] of names) { x.strokeStyle = '#0A1030'; x.fillStyle = '#fff'; x.strokeText('@' + u, px, y - sc * 2.3); x.fillText('@' + u, px, y - sc * 2.3); }
  // catches from the real list
  for (const [u, tc] of [...CAUGHT].sort((a, b) => a[1] - b[1])) { if (tc > t || GHR.seen.has(u)) continue; GHR.seen.add(u);
    const r = RUN.find((q) => q.user === u), px = r ? gx + (kmAt(r, t) - gk) * ppk : gx + 40 * ppk;
    for (let i = 0; i < 16; i++) { const a = Math.random() * 6.28, v = (60 + Math.random() * 200) * dpr; GHR.shards.push({ x: px, y: ground - sc, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 90 * dpr, life: 1, s: (3 + Math.random() * 4) * dpr }); }
    GHR.banner = { text: `🧊 ¡ATRAPÓ a @${u}!`, at: ts }; GHR.popAt = ts; try { SND.ui.sting(); } catch (e) {} }
  for (let i = GHR.shards.length - 1; i >= 0; i--) { const s = GHR.shards[i]; s.x += s.vx * dt; s.y += s.vy * dt; s.vy += 400 * dpr * dt; s.life -= dt * 1.1; if (s.life <= 0) { GHR.shards.splice(i, 1); continue; }
    x.globalAlpha = s.life; x.fillStyle = '#DFF6FF'; x.beginPath(); x.moveTo(s.x, s.y - s.s); x.lineTo(s.x + s.s * 0.6, s.y); x.lineTo(s.x, s.y + s.s); x.lineTo(s.x - s.s * 0.6, s.y); x.fill(); } x.globalAlpha = 1;
  // fog trail behind the ghost (more and longer the faster it goes)
  for (let i = 0, n = 1 + Math.floor(f * 4); i < n; i++) GHR.mist.push({ x: gx - 8 * dpr, y: gy + (Math.random() - 0.3) * 40 * dpr, vx: -(80 + sp * 1.1) * dpr, life: 1, r: (14 + Math.random() * 16) * dpr * (1 + f) });
  if (GHR.mist.length > 90) GHR.mist.splice(0, GHR.mist.length - 90);
  for (let i = GHR.mist.length - 1; i >= 0; i--) { const m = GHR.mist[i]; m.x += m.vx * dt; m.r += 18 * dpr * dt; m.life -= dt * (1.5 - f * 0.6); if (m.life <= 0) { GHR.mist.splice(i, 1); continue; } x.globalAlpha = m.life * (0.12 + 0.2 * f); x.fillStyle = '#CFF0FF'; x.beginPath(); x.arc(m.x, m.y, m.r, 0, 7); x.fill(); } x.globalAlpha = 1;
  // the ghost (same chibi proportions as the runners: big round head, glowing eyes, wispy tail)
  const gs = sc * 1.8; x.save(); x.translate(gx, gy); x.shadowColor = 'rgba(140,225,255,.9)'; x.shadowBlur = 24 * dpr;
  x.fillStyle = 'rgba(215,240,255,.88)'; x.beginPath(); x.arc(0, -gs * 0.55, gs * 0.62, Math.PI, 0); x.lineTo(gs * 0.62, gs * 0.45);
  for (let i = 3; i >= 0; i--) { const wx = -gs * 0.62 + i * gs * 0.31, w = Math.sin(ts / 160 + i) * gs * 0.08; x.quadraticCurveTo(wx + gs * 0.15, gs * 0.7 + w, wx, gs * 0.45); }
  x.closePath(); x.fill(); x.shadowBlur = 0; x.fillStyle = '#7FFBFF'; x.shadowColor = '#7FFBFF'; x.shadowBlur = 14 * dpr;
  for (const ex of [-0.24, 0.24]) { x.beginPath(); x.ellipse(gs * ex + gs * 0.08, -gs * 0.58, gs * 0.1, gs * 0.15, 0, 0, 7); x.fill(); } x.restore();
  // numbers
  const since = (ts - GHR.popAt) / 1000, pop = since < 0.55 ? 1 + 0.55 * (1 - since / 0.55) : 1, shake = since < 0.45 ? (Math.random() - 0.5) * 12 * dpr * (1 - since / 0.45) : 0;
  x.textAlign = 'center'; x.fillStyle = '#8EE0FF'; x.font = `900 ${14 * dpr}px "Arial Black", sans-serif`; x.fillText('👻 EL FANTASMA · EN LA PERSECUCIÓN', W / 2, 40 * dpr);
  x.save(); x.translate(W / 2 + shake, 108 * dpr + shake); x.scale(pop, pop); x.font = `900 ${Math.min(96 * dpr, W / 6)}px "Arial Black", sans-serif`; x.lineWidth = 8 * dpr; x.strokeStyle = '#0A1030';
  x.fillStyle = since < 0.4 ? '#FF6A7A' : '#fff'; const txt = Math.round(GHR.spShow) + ' km/h'; x.strokeText(txt, 0, 0); x.fillText(txt, 0, 0);
  if (since < 1.1) { x.font = `900 ${28 * dpr}px "Arial Black", sans-serif`; x.fillStyle = `rgba(255,210,63,${1 - since / 1.1})`; x.fillText('+' + NOCHE.plus, W * 0.2, -since * 30 * dpr); } x.restore();
  const nC = [...CAUGHT.values()].filter((q) => q <= t).length; x.font = `900 ${16 * dpr}px "Arial Black", sans-serif`; x.fillStyle = '#fff';
  x.fillText(`🧊 ${nC} atrapados · ${hmIn(t)} (tu hora) · ⏩ x${GHR.rate}`, W / 2, 140 * dpr + Math.min(96 * dpr, W / 6) * 0.2);
  if (GHR.banner && ts - GHR.banner.at < 2600) { const a = Math.min(1, (2600 - (ts - GHR.banner.at)) / 500); x.globalAlpha = a; x.font = `900 ${22 * dpr}px "Arial Black", sans-serif`; const bw = x.measureText(GHR.banner.text).width + 40 * dpr, by = H * 0.82;
    x.fillStyle = '#165088'; x.strokeStyle = '#fff'; x.lineWidth = 3 * dpr; x.beginPath(); x.roundRect(W / 2 - bw / 2, by - 26 * dpr, bw, 44 * dpr, 22 * dpr); x.fill(); x.stroke(); x.fillStyle = '#fff'; x.fillText(GHR.banner.text, W / 2, by + 6 * dpr); x.globalAlpha = 1; }
  const pr = (t - NOCHE.s) / Math.max(1, GHR.end - NOCHE.s); x.fillStyle = 'rgba(255,255,255,.2)'; x.fillRect(W * 0.08, H - 26 * dpr, W * 0.84, 8 * dpr); x.fillStyle = '#8EE0FF'; x.fillRect(W * 0.08, H - 26 * dpr, W * 0.84 * pr, 8 * dpr);
  x.fillStyle = '#fff'; for (const tc of CAUGHT.values()) if (tc <= GHR.end) x.fillRect(W * 0.08 + W * 0.84 * (tc - NOCHE.s) / Math.max(1, GHR.end - NOCHE.s) - dpr, H - 30 * dpr, 2 * dpr, 16 * dpr);
}
// 📺 modo directo: the director's ghost shots and the replay segment
function ghDirBeat() {
  if (!nocheOn() || !nocheGr || !NTRACK.length) return null;
  const fresh = DIR.gcatch && Date.now() - DIR.gcatch.at < 30000; DIR.gk = (DIR.gk || 0) + 1;
  if (!fresh && DIR.beat % 2) return null;
  const B = [];
  if (!fresh && CAUGHT.size > 1 && DIR.gk % 5 === 0) { B.push({ sting: '⏩ LA PERSECUCIÓN' }); B.push({ kind: 'replay', user: 'EL FANTASMA', dur: 25000, mood: 'tension' }); return B; }
  if (!DIR.gseen) { DIR.gseen = 1; B.push({ sting: '👻 ¡EL FANTASMA SUELTO!' }); }
  B.push({ kind: 'ghost', user: 'EL FANTASMA', a: 'ghost', dur: 7000, tag: fresh ? `🧊 ¡ATRAPÓ A @${DIR.gcatch.user.toUpperCase()}!` : '👻 EL FANTASMA VA POR TODOS', mood: 'tension' });
  return B; }
function ghLowerHtml(s) { const n = nowMin(), sp = nocheSpeed(); let nx = null, nd = 1e9;
  for (const r of nocheLeft || []) { if (CAUGHT.has(r.user) || frozenAt(r, n)) continue; const d = kmAt(r, n) - nocheKm(n); if (d > 0 && d < nd) { nd = d; nx = r; } }
  return `<span class="tag">${s.tag}</span><div class="main"><div class="nm"><span class="ps">👻</span><span class="u">EL FANTASMA</span></div>
    <div class="chips"><span class="fire">⚡ ${sp} km/h</span><span>🧊 ${CAUGHT.size} atrapados</span><span>⏱ quedan ${fmtLeft(Math.max(0, NOCHE.e - n))}</span></div>
    <div class="say">Cada atrapado lo acelera +${NOCHE.plus} km/h</div><div class="gaps">${nx ? `🎯 Siguiente: @${escH(nx.user)} · a ${kmTxt(nd)}` : ''}</div></div>`; }

function nocheLine(r) {
  const n = nowMin(), f = frozenAt(r, n), near = n >= NOCHE.s - 3 * 1440 && n < NOCHE.e + 2 * 1440;
  if (f) return `👻 <b>ATRAPADO</b> por el Fantasma · se suelta en ${fmtLeft(f[1] - n)}`;
  if (!near) return '';
  if (CAUGHT.has(r.user)) return '👻 Lo atrapó el Fantasma; ya sigue su camino';
  if (!r.segs || r.segs[0][0] > NOCHE.s - NOCHE.immune) return n < NOCHE.e ? '👻 Es nuevo: el Fantasma no lo puede atrapar esta vez' : '';
  if (nocheOn(n) && NTRACK.length) { const d = kmAt(r, n) - nocheKm(n);
    return d > 0 ? `👻 El Fantasma viene <b>${kmTxt(d)}</b> atrás a ${nocheSpeed()} km/h · <b>¡escapa: sprint, latas, tramo turbo!</b>` : '👻 El Fantasma ya lo pasó'; }
  if (n < NOCHE.s) return `👻 ${capF(whenIn(NOCHE.s))} ${hmIn(NOCHE.s)} (tu hora) sale el Fantasma: junta latas y horas para escapar`;
  return n < NOCHE.e + 1440 ? '👻 Se salvó del Fantasma' : '';
}
// 🕘 HORA DE CADA PAÍS: the event's fixed start/end (NOCHE.s / NOCHE.e) shown in the viewer's own time zone (Intl, DST-safe), plus a list of countries
const TZ = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined; } catch (e) { return undefined; } })();
const hmIn = (min, tz = TZ) => { try { const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(min * 60000));
  const h = +p.find((q) => q.type === 'hour').value % 24, m = p.find((q) => q.type === 'minute').value; return `${h % 12 || 12}:${m} ${h < 12 ? 'am' : 'pm'}`; } catch (e) { return ''; } };
const ymdIn = (min, tz = TZ) => { try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(min * 60000)); } catch (e) { return ''; } };
const dayIn = (min, tz = TZ) => { try { return new Intl.DateTimeFormat('es', { timeZone: tz, weekday: 'long', day: 'numeric' }).format(new Date(min * 60000)); } catch (e) { return ''; } };
const whenIn = (min, tz = TZ) => { const d = ymdIn(min, tz), n = nowMin(); return d === ymdIn(n, tz) ? 'hoy' : d === ymdIn(n + 1440, tz) ? 'mañana' : d === ymdIn(n - 1440, tz) ? 'ayer' : dayIn(min, tz); };
const capF = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const tzLong = (min, tz = TZ) => { try { const p = new Intl.DateTimeFormat('es', { timeZone: tz, timeZoneName: 'long' }).formatToParts(new Date(min * 60000)).find((q) => q.type === 'timeZoneName'); return (p ? p.value : '') + (tz ? ' · ' + tz.split('/').pop().replace(/_/g, ' ') : ''); } catch (e) { return ''; } };
const nocheRange = (tz = TZ) => `${hmIn(NOCHE.s, tz)} a ${hmIn(NOCHE.e, tz)}`;
const nocheLocal = () => `${whenIn(NOCHE.s)} ${nocheRange()}${ymdIn(NOCHE.e) !== ymdIn(NOCHE.s) ? ' (' + dayIn(NOCHE.e) + ')' : ''}`;
const NOCHE_PAISES = [['🇲🇽 México (CDMX)', 'America/Mexico_City'], ['🇺🇸 EE.UU. · Este (ET)', 'America/New_York'], ['🇺🇸 EE.UU. · Centro (CT)', 'America/Chicago'], ['🇺🇸 EE.UU. · Pacífico (PT)', 'America/Los_Angeles'],
  ['🇨🇴 Colombia', 'America/Bogota'], ['🇵🇪 Perú', 'America/Lima'], ['🇪🇨 Ecuador', 'America/Guayaquil'], ['🇻🇪 Venezuela', 'America/Caracas'], ['🇨🇱 Chile', 'America/Santiago'], ['🇦🇷 Argentina', 'America/Argentina/Buenos_Aires'],
  ['🇬🇹 Guatemala / C. América', 'America/Guatemala'], ['🇩🇴 Rep. Dominicana · 🇵🇷 P. Rico', 'America/Santo_Domingo'], ['🇪🇸 España', 'Europe/Madrid']];
const nochePaises = () => NOCHE_PAISES.map(([name, tz]) => { const ds = ymdIn(NOCHE.s, tz) !== ymdIn(NOCHE.s), de = ymdIn(NOCHE.e, tz) !== ymdIn(NOCHE.s, tz);
  return `<li><span>${name}</span><b>${ds ? '<em>' + capF(dayIn(NOCHE.s, tz)) + ' · </em>' : ''}${hmIn(NOCHE.s, tz)} a ${hmIn(NOCHE.e, tz)}${de ? ' <em>(' + dayIn(NOCHE.e, tz) + ')</em>' : ''}</b></li>`; }).join('');
const nocheClock = (t) => hmIn(t);
function openNoche() {
  const n = nowMin(), on = nocheOn(n), mr = me && RUN.find((x) => x.user === me), list = [...CAUGHT].sort((a, b) => a[1] - b[1]);
  const st = on ? `🔴 SUELTO · km ${fmt(nocheKm() || 0)} · ${nocheSpeed()} km/h · quedan ${fmtLeft(NOCHE.e - n)}`
    : n < NOCHE.s ? `⏳ ${capF(whenIn(NOCHE.s))} a las ${hmIn(NOCHE.s)} (tu hora) · faltan ${fmtLeft(NOCHE.s - n)}` : `✅ Terminó · atrapó a ${list.length}`;
  const mine = mr ? nocheLine(mr) : '';
  document.getElementById('noBody').innerHTML = `<div class="fhero"><i class="st s1">✦</i><i class="st s2">✦</i><i class="st s3">✦</i><img src="fantasma.png" alt="El Fantasma">
      <div class="ft"><small>${nocheLocal().toUpperCase()} · TU HORA</small><h2>LA NOCHE DEL FANTASMA</h2></div></div>
    <div class="fst">${st}<br><span>🕘 Tu hora: ${nocheLocal()} · ${tzLong(NOCHE.s)}</span>${mine ? `<br><span>Tú: ${mine}</span>` : ''}</div>
    <div class="fsec"><b>👻 ¿QUÉ PASA?</b>
      <p>Salen <b>varios Fantasmas, uno cada 500 km</b> de la carrera, y corren <b>2 horas</b>. Cada uno empieza a <b>50 km/h</b> y <b>cada corredor que atrapa lo acelera 3 km/h</b> (hasta 110). Si no tiene a nadie cerca, <b>se teletransporta detrás del siguiente</b>. Nadie está a salvo… pero con tus boosts puedes ir más rápido que ellos.</p></div>
    <div class="fsec"><b>🧊 SI TE ALCANZA</b>
      <p>Corriendo o caminando, te <b>congela 24 horas</b>. Luego sigues tu camino y <b>no pierdes tus horas</b>.<br>🏃 Para salvarte, <b>ve más rápido que él</b>.<br>🆕 Si entraste en las últimas 24 h, estás a salvo.</p></div>
    <div class="fsec pw"><b>⚡ PODERES DE ESCAPE · SOLO DE ${nocheRange().toUpperCase()}</b>
      <p>🛣️ <b>Corre a pie con tu corredor</b>: como en el tramo turbo: desliza para cambiar de carril, toca para saltar, y agarra los ⚡ de la pista. Cada uno dura 20 s; si agarras varios seguidos vas más rápido: 70 → 80 → 90 → 100 → 120 km/h. ⭐ = 120 directo. Salta o esquiva el 🧊 hielo. El Fantasma se mete a tu carril.<br>🎮 <b>Tramo turbo a 120 km/h</b> y <b>6 partidas</b> en vez de 3<br>🥫 <b>Latas sin límite</b> a 100 km/h<br>🚀 <b>2 sprints que cuestan la mitad de horas</b> (25 h en vez de 50)<br>🔥 De ${hmIn(NOCHE.s)} a ${hmIn(NOCHE.s + 60)}, comentarios y tramos valen <b>doble</b></p></div>
    ${n < NOCHE.s ? `<div class="fsec gift"><b>🎁 COMENTA «ESCAPO»</b><p>En el video del Fantasma, antes de las ${hmIn(NOCHE.s)} (${whenIn(NOCHE.s)}, tu hora), y recibes <b>+3 horas</b> en tu tanque para escapar.</p></div>` : ''}
    <details class="fsec fhp"><summary>🌎 HORA EN OTROS PAÍSES</summary><ul>${nochePaises()}</ul><p class="small">Se calcula con la hora fija del evento; tu hora sale de tu dispositivo (${TZ || 'zona desconocida'}).</p></details>
    ${on && me ? '<button class="ebtn" id="noPlay">🎮 ¡ESCAPA! JUGAR TRAMO TURBO</button>' : ''}
    ${on && nocheGr ? '<button class="ebtn" id="noGo">👻 VER AL FANTASMA</button><button class="ebtn" id="noFollow">👁 SEGUIR AL FANTASMA</button>' : ''}
    ${NTRACK.length > 1 && n >= NOCHE.s ? '<button class="ebtn" id="noRep">⏩ Ver persecución x60</button>' : ''}
    ${list.length ? `<div class="esec"><b>👻 Atrapados (${list.length})</b><ol class="lst">${list.map(([u, t]) => `<li data-go="${escH(u)}" class="${u === me ? 'me' : ''}"><span>@${escH(u)}</span><b>${nocheClock(t)}</b></li>`).join('')}</ol></div>` : ''}`;
  const close = () => (document.getElementById('noche').style.display = 'none');
  const pl = document.getElementById('noPlay'); if (pl) pl.onclick = () => { close(); $('playBtn').click(); };
  const go = document.getElementById('noGo'); if (go) go.onclick = () => { close(); try { stopTour(); stopLive(); } catch (e) {} if (nocheGr) flyTo(nocheGr.position); };
  const nf = document.getElementById('noFollow'); if (nf) nf.onclick = () => { close(); ghFollow(); };
  const nr = document.getElementById('noRep'); if (nr) nr.onclick = () => { close(); ghReplayStart(false); };
  document.querySelectorAll('#noBody [data-go]').forEach((li) => (li.onclick = () => { close(); select(li.dataset.go); setMode('run'); }));
  document.getElementById('noche').style.display = 'grid';
}
function updNocheChip() { try {
  const el = document.getElementById('vNoche'), n = nowMin(), show = n >= NOCHE.s - 3 * 1440 && n < NOCHE.e + 2 * 1440;
  el.style.display = show ? '' : 'none'; if (!show) return; const on = nocheOn(n); el.classList.toggle('live', on);
  el.innerHTML = '<img src="fantasma.png" alt="">' + (on ? `<span>🔴 ¡FANTASMA SUELTO!<small>atrapados: ${CAUGHT.size} · toca para escapar</small></span>` : n < NOCHE.s ? `<span>LA NOCHE DEL FANTASMA<small>${whenIn(NOCHE.s)} ${hmIn(NOCHE.s)} (tu hora) · sale en ${fmtLeft(NOCHE.s - n)}</small></span>` : `<span>👻 ATRAPADOS · ${CAUGHT.size}<small>toca para ver la lista</small></span>`);
} catch (e) {} }
document.getElementById('vNoche').onclick = () => { window.__nocheAuto = 0; openNoche(); };
document.getElementById('noX').onclick = () => (document.getElementById('noche').style.display = 'none');
// 📣 the announcement: the Fantasma card opens by itself (from 3 days before until it ends; once every 8 h, every 30 min while it runs)
const inSpace = () => !focused && !selected && (!mode || mode === 'space') && !/[?&]u=/.test(location.search) && !window.__dirOn && !window.LGV_GO && !document.body.classList.contains('m-run') && !document.body.classList.contains('m-route');   // 🌍 still looking at the world from space
setTimeout(() => { try {
  const n = nowMin(); if (n < NOCHE.s - 3 * 1440 || n >= NOCHE.e || !inSpace()) return;      // the Fantasma card only opens by itself in space, as they come in
  const gap = nocheOn(n) ? 1800000 : 8 * 3600000, last = +(localStorage.getItem('lgv_noche_ad') || 0);
  if (Date.now() - last < gap) return;
  aviso(2, 'card', () => { if (!inSpace()) return; localStorage.setItem('lgv_noche_ad', String(Date.now())); openNoche(); window.__nocheAuto = 1; }, { ttl: 600000 });
} catch (e) {} }, 6000);
// 🚨 ¡TE ALCANZA!: when the Fantasma gets within 30 km (and again within 10) of YOUR runner, a big alert with the escape buttons
const NAL = { lvl: 0 };
function nocheAlert() { try {
  const el = document.getElementById('nAlert'), r = me && RUN.find((x) => x.user === me), n = nowMin();
  if (!r || !nocheOn(n) || !NTRACK.length || CAUGHT.has(r.user) || frozenAt(r) || !r.segs || r.segs[0][0] > NOCHE.s - NOCHE.immune) { el.style.display = 'none'; return; }
  const d = kmAt(r, n) - nocheKm(n); if (d <= 0) { el.style.display = 'none'; return; }
  const lvl = d < 10 ? 2 : d < 30 ? 1 : 0;
  if (!lvl) { el.style.display = 'none'; NAL.lvl = 0; return; }
  const mins = Math.max(1, Math.round(d / Math.max(1, nocheSpeed() - (isRunning(r) ? RUN_KM : WALK_KMH)) * 60));
  const can = EN && EN.cans > 0 && !energyNow(r) && isRunning(r), sp = !sprintUsed(r) && tankLeft(r) / 60 >= sprintCost() && !sprintNow(r);
  el.className = 'chip lvl' + lvl;
  el.innerHTML = `<b>🚨 ¡EL FANTASMA TE ALCANZA!</b><br>Está a <b>${kmTxt(d)}</b> · va a ${nocheSpeed()} km/h · te alcanza en ~${mins} min
    <div class="nb"><button data-na="play">🎮 ¡ESCAPA! JUGAR</button>${can ? '<button data-na="can">🥫 LATA</button>' : ''}${sp ? '<button data-na="sprint">🚀 SPRINT</button>' : ''}<button data-na="x">✕</button></div>`;
  el.querySelectorAll('[data-na]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); const k = b.dataset.na; el.style.display = 'none'; NAL.hide = lvl;
    if (k === 'play') $('playBtn').click(); else if (k === 'can') useCan(); else if (k === 'sprint') doSprint(); }));
  if (NAL.hide === lvl) { el.style.display = 'none'; return; }   // closed: comes back only when it gets closer
  if (lvl > NAL.lvl) { try { navigator.vibrate && navigator.vibrate([200, 100, 200]); } catch (e) {} }
  NAL.lvl = lvl; el.style.display = 'block';
} catch (e) { console.error('noche alert', e); } }
setInterval(nocheAlert, 3000);
setTimeout(() => { nocheTick(); nocheGlobe(); updNocheChip(); }, 800);
setInterval(() => { nocheTick(); nocheGlobe(); updNocheChip(); }, 5000);
setTimeout(() => { try { const n = nowMin(), k = 'lgv_noche_' + cdmxDay(n);
  if (!inSpace()) return;
  if (nocheOn(n)) aviso(2, 'card', () => { if (inSpace()) { openNoche(); window.__nocheAuto = 1; } }, { ttl: 600000 });
  else if (n >= NOCHE.s - 3 * 1440 && n < NOCHE.s && !localStorage.getItem(k)) { localStorage.setItem(k, 1);
    avisoToast(3, `👻 ${capF(whenIn(NOCHE.s))} ${hmIn(NOCHE.s)} (tu hora): LA NOCHE DEL FANTASMA. Si te alcanza, te congela 24 h. Toca 👻 arriba`, 6500); } } catch (e) {} }, 4000);
function fantLine(r) { const nl = nocheLine(r); if (nl) return nl; const d = kmNow(r) - fantKm(); return d >= 0 ? `👻 Le gana al Fantasma por ${kmTxt(d)}` : `👻 <b>ATRAPADO</b>: el Fantasma le lleva ${kmTxt(-d)}`; }
function beatFant(r) {                                       // was ahead of the fantasma at some moment (checked at every change of pace)
  if (!r.segs) return false; const now = nowMin();
  for (const g of r.segs) for (const t of [g[0], g[1]]) if (t <= now && t > FANT_T0 && kmAt(r, t) > fantKm(t) + 0.01) return true;
  return kmAt(r, now) > fantKm(now);
}
// 👕 the full outfit (arms that swing, shorts, white shoes, a race bib with their number, a hairstyle) only for the runners
// people look at up close: the top 10, you, and whoever you choose. The other 700 stay simple so the page stays fast.
const ARM_GEO = new THREE.CapsuleGeometry(.13, .42, 3, 8), SLEEVE_GEO = new THREE.SphereGeometry(.2, 10, 8), SHOE_GEO = new THREE.SphereGeometry(.2, 10, 8);
const SHORTS_GEO = new THREE.CylinderGeometry(.53, .51, .34, 18), BIB_GEO = new THREE.PlaneGeometry(.56, .4);
const bibTex = new Map();
function bibFor(pos) {
  if (!bibTex.has(pos)) { const c = document.createElement('canvas'); c.width = 128; c.height = 92; const x = c.getContext('2d');
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, 128, 92); x.fillStyle = '#F2741E'; x.fillRect(0, 0, 128, 16);
    x.fillStyle = '#1A0A10'; x.font = `900 ${pos > 99 ? 46 : 58}px "Arial Black", sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(String(pos), 64, 56);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    bibTex.set(pos, new THREE.MeshBasicMaterial({ map: t, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 })); }   // always in front of the shirt
  return bibTex.get(pos);
}
function dressUp(g) {
  const u = g.userData; if (!g || u.dressed || u.ghost) return; u.dressed = true;
  const h = (k) => hash(u.r.user, k);
  // arms, shorts and bib hang from the torso (u.body, centre at y .75), so they lean and bounce with it when running
  const B = u.body;
  u.arms = [-1, 1].map((sd) => { const p = new THREE.Group(); p.position.set(sd * .5, .37, 0);
    const arm = outline(new THREE.Mesh(ARM_GEO, toon(u.skin)), 1.15); arm.position.set(sd * .06, -.32, 0); p.add(arm);
    const sl = new THREE.Mesh(SLEEVE_GEO, toon(u.shirt)); sl.position.y = -.04; p.add(sl); B.add(p); (u.sleeves || (u.sleeves = [])).push(sl); return p; });
  u.shoes = u.legs.map((l) => { const sh = outline(new THREE.Mesh(SHOE_GEO, toon(0xffffff)), 1.12); sh.position.set(0, -.3, .1); sh.scale.set(1, .6, 1.45); l.add(sh); return sh; });
  const shorts = new THREE.Mesh(SHORTS_GEO, toon(h(31) < .5 ? 0x2A2F6A : 0x1A1A22, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  shorts.position.y = -.4; B.add(shorts);
  for (const [z, ry] of [[.53, 0], [-.53, Math.PI]]) { const b = new THREE.Mesh(BIB_GEO, bibFor(u.r.pos)); b.position.set(0, .1, z); b.rotation.y = ry; B.add(b); }
  const style = h(33);
  if (style < .34) {                                                   // ponytail: a coloured hair tie and the tail hanging down, swinging as they run
    const tie = new THREE.Mesh(new THREE.TorusGeometry(.11, .05, 8, 16), toon(SHIRTS_CAP[Math.floor(h(35) * 3)])); tie.position.set(0, 2.08 + FEET, -.66); tie.rotation.x = 0.5; g.add(tie); u.tie = tie;
    const tail = new THREE.Group(); tail.position.set(0, 2.06 + FEET, -.7); g.add(tail);
    const lock = outline(new THREE.Mesh(new THREE.CapsuleGeometry(.12, .42, 4, 10), toon(0x2A1A14)), 1.12); lock.position.y = -.3; lock.rotation.x = 0.35; tail.add(lock);
    u.tail = tail; }
  else if (style < .67) { const cap = SHIRTS_CAP[Math.floor(h(34) * SHIRTS_CAP.length)]; u.hair.material = toon(cap); u.capHair = cap;                         // a cap with a visor
    const v = new THREE.Mesh(new THREE.CylinderGeometry(.42, .42, .05, 16, 1, false, -Math.PI / 2, Math.PI), toon(cap)); v.position.set(0, 2.2 + FEET, .45); v.scale.set(1, 1, .9); g.add(v); u.visor = v; }
  g.traverse((m) => (m.userData.runner = g));
  applyLook(g);
}
const SHIRTS_CAP = [0xE8407A, 0xF2741E, 0x4FA3EC, 0xffffff, 0x1A1A22];
{ let mine = null; try { mine = localStorage.getItem('lgv_me'); } catch (e) {}       // (`me` is declared further down)
  runners.forEach((g) => { if (g.userData.r.pos <= 10 || g.userData.r.user === mine) dressUp(g); }); }
// 💨 speed lines: thin streaks flying back from whoever is running near the camera. At 40 km/h on a 40,000 km
// world nobody seems to move, so this shows who runs (and who walks) while everyone stays where they really are.
const STREAK_GEO = new THREE.BoxGeometry(0.09, 0.09, 1), WP2 = new THREE.Vector3();
const streaks = Array.from({ length: 24 }, () => { const grp = new THREE.Group();
  grp.userData.lines = Array.from({ length: 8 }, (_, i) => { const m = new THREE.Mesh(STREAK_GEO, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false }));
    m.raycast = () => {};                                              // clicks go through to the runner
    m.userData.ph = i / 8 + Math.random() * 0.1; m.userData.x = (Math.random() - .5) * 1.8; m.userData.y = 0.25 + Math.random() * 2.2; grp.add(m); return m; });
  grp.visible = false; return grp; });
let streakPick = 0;
// 👟 A PIE DE PISTA: a human-scale camera (~25 m away). This close, 40 km/h is plainly visible: the runner really
// passes painted marks that are fixed on the track (lane dashes every 4 m, kerb blocks every 2 m), at their real
// position and real speed. The marks sit in a group anchored next to the runner, so they stay precise on a 12,700 km world.
const M_U = R / 6371000;                                   // one metre in world units
const STREET_D = 0.0005;                                   // camera closer than this (~320 m): street details on
const HUMAN_S = 2.24e-6;                                   // a runner's scale at human size
const street = (() => {
  const grp = new THREE.Group(); grp.visible = false; globe.add(grp);
  const box = new THREE.BoxGeometry(1, 1, 1), ball = new THREE.SphereGeometry(1, 14, 10), flat = new THREE.PlaneGeometry(1, 1);
  const inst = (geo, mat, n) => { const m = new THREE.InstancedMesh(geo, mat, n); m.frustumCulled = false; m.count = 0; grp.add(m); return m; };
  const big = (geo, mat) => { const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; grp.add(m); return m; };
  const lay = (m, x, y, w, len) => { m.rotation.x = -Math.PI / 2; m.position.set(x * M_U, y * M_U, 0); m.scale.set(w * M_U, len * M_U, 1); return m; };
  // sky: a dome with a soft gradient (day or night); its horizon colour is also the haze (fog) colour, so they blend
  const skyMat = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: new THREE.Color(0x3E8FE0) }, hor: { value: new THREE.Color(0xD6EEFF) } },
    vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: 'uniform vec3 top; uniform vec3 hor; varying vec3 vP; void main(){ float h = clamp(normalize(vP).y, 0., 1.); gl_FragColor = vec4(mix(hor, top, pow(h, .5)), 1.); }' });
  const sky = big(new THREE.SphereGeometry(1, 32, 16), skyMat); sky.scale.setScalar(25000 * M_U); sky.renderOrder = -2;
  // the track: a local piece (precise to the centimetre on a 12,700 km world), 5 lanes of 5 m in two tones
  // (the darker lanes are pulled slightly towards the camera, so the two tones never flicker against each other far away)
  const floor = lay(big(flat, new THREE.MeshBasicMaterial({ color: 0xF2654A })), 0, 0, 27, 60000);
  const lanes = [-10, 0, 10].map((x) => lay(big(flat, new THREE.MeshBasicMaterial({ color: 0xE95A40, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 })), x, 0.01, 5, 60000));
  // 🏙️ buildings by the track in cities, 🌵 cacti in the desert
  const blocks = inst(box, toon(0xffffff), 160), cacti = inst(new THREE.CylinderGeometry(0.45, 0.5, 1, 8), toon(0x3E9E4A), 240);
  const dash = inst(box, new THREE.MeshBasicMaterial({ color: 0xffffff }), 560);
  const kerb = inst(box, new THREE.MeshBasicMaterial({ color: 0xffffff }), 560);
  // beside it: grass / sand / sea (by where they are), far hills, a fence with banners, the crowd, trees, lamps, km boards
  const sides = [-1, 1].map((sx) => lay(big(flat, new THREE.MeshBasicMaterial({ color: 0x7CC85A })), sx * (13.5 + 15000), -0.05, 30000, 60000));
  const hills = inst(ball, toon(0xffffff), 80);
  // over the sea: a concrete deck under the track and pillars down into the water, so it reads as a bridge
  const deck = big(box, toon(0xC4C8D2)); deck.position.set(0, -1.15 * M_U, 0); deck.scale.set(32 * M_U, 1.7 * M_U, 60000 * M_U); deck.renderOrder = -1.6;
  const pillars = inst(box, toon(0xA9AEBB), 40);
  // 🌊 on the sea: sailing boats and ships, little islands with palms far away, and gulls circling over the runner
  const hulls = inst(box, toon(0xffffff), 60), sails = inst(new THREE.ConeGeometry(1, 1, 3), toon(0xffffff), 60);
  const isles = inst(ball, toon(0xF2D59A), 12), isleTops = inst(ball, toon(0x4FB55A), 24);
  const gulls = inst(new THREE.BoxGeometry(1, 0.12, 0.35), new THREE.MeshBasicMaterial({ color: 0xffffff }), 32);
  [1.0, 0.5].forEach((y) => [-1, 1].forEach((sx) => { const m = big(box, toon(0xffffff)); m.position.set(sx * 15 * M_U, y * M_U, 0); m.scale.set(0.1 * M_U, 0.1 * M_U, 60000 * M_U); }));
  const posts = inst(box, toon(0xffffff), 400);
  const banTex = (() => { const c = document.createElement('canvas'); c.width = 512; c.height = 96; const x = c.getContext('2d');
    x.fillStyle = '#F2741E'; x.fillRect(0, 0, 512, 96); x.fillStyle = '#1A0A10'; x.fillRect(0, 0, 512, 7); x.fillRect(0, 89, 512, 7);
    x.font = '900 54px "Arial Black", sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.lineJoin = 'round';
    x.lineWidth = 10; x.strokeStyle = '#1A0A10'; x.strokeText('LA GRAN VUELTA', 256, 50, 480); x.fillStyle = '#fff'; x.fillText('LA GRAN VUELTA', 256, 50, 480);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; })();
  const banners = inst(flat, new THREE.MeshBasicMaterial({ map: banTex }), 160);
  const people = inst(new THREE.CapsuleGeometry(0.28, 0.9, 3, 8), toon(0xffffff), 700);
  const heads = inst(new THREE.SphereGeometry(0.2, 10, 8), toon(0xffffff), 700);
  const hands = inst(new THREE.SphereGeometry(0.09, 8, 6), toon(0xffffff), 1400);
  const trunks = inst(new THREE.CylinderGeometry(0.2, 0.32, 1, 7), toon(0x8A5A34), 120);
  const leaves = inst(ball, toon(0x3E9E4A), 900);
  const poles = inst(box, toon(0x5A5F7A), 80), bulbs = inst(new THREE.SphereGeometry(0.35, 10, 8), new THREE.MeshBasicMaterial({ color: 0xFFE27A }), 40);
  const far = Array.from({ length: 10 }, () => { const d = document.createElement('div'); d.className = 'lbl fartag'; const o = new CSS2DObject(d); o.userData.kmTag = true; grp.add(o); return o; });
  const boards = Array.from({ length: 6 }, () => { const d = document.createElement('div'); d.className = 'lbl kmtag'; const o = new CSS2DObject(d); o.userData.kmTag = true; grp.add(o); return o; });
  return { grp, skyMat, floor, lanes, blocks, cacti, look: '', dash, kerb, sides, hills, deck, pillars, hulls, sails, isles, isleTops, gulls, far, sea: false, posts, banners, people, heads, hands, trunks, leaves, poles, bulbs, boards, crowd: [], g: null, km: -1e9 };
})();
// 🏎️ the things beside the track (crowd, fence, dashes, trees, lamps, buildings) ride in their own group: on fast vehicles they pass
// faster than real metres, to match the vehicles, which are drawn much bigger than life (a 120 km/h car is ~3 lanes wide)
street.deco = new THREE.Group(); street.grp.add(street.deco); street.V = 0; street.Vlay = 0; street.kv = 1; street.sPrev = null;
for (const m of ['blocks', 'cacti', 'dash', 'kerb', 'posts', 'banners', 'people', 'heads', 'hands', 'trunks', 'leaves', 'poles', 'bulbs']) street.deco.add(street[m]);
const SHIRTS = [0xFF5A5A, 0x3EC4B4, 0xFFD23F, 0x7CFF6A, 0xB48CE8, 0xF29A4A, 0x4FA3EC, 0xffffff, 0xE8407A];
const SKINS = [0xF2C9A0, 0xE2A878, 0xC68A5A, 0x8D5A3B];
const sMx = new THREE.Matrix4(), sQ = new THREE.Quaternion(), sP = new THREE.Vector3(), sS = new THREE.Vector3(), sC = new THREE.Color();
const sPut = (im, n, x, y, z, sx, sy, sz, col) => { sP.set(x * M_U, y * M_U, z * M_U); sS.set(sx * M_U, sy * M_U, sz * M_U);
  im.setMatrixAt(n, sMx.compose(sP, sQ, sS)); if (col !== undefined) im.setColorAt(n, sC.set(col)); };
// 🚀 trip from space to the ground: the camera rises to orbit (stars, the whole globe), turns towards the runner, and dives
// straight down — the sky turns blue, it crosses a layer of clouds with a white flash — and lands on the track behind them.
// Heights are blended on a log scale, so 3,000 km and 20 m both get their share of the trip.
const CLOUD_TEX = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d');
  for (const [cx, cy, r] of [[64, 70, 44], [40, 76, 30], [88, 74, 32], [60, 50, 30], [82, 56, 24]]) {
    const g = x.createRadialGradient(cx, cy, 0, cx, cy, r); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(.6, 'rgba(255,255,255,.9)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); x.fill(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
const clouds = Array.from({ length: 46 }, () => { const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: CLOUD_TEX, transparent: true, depthWrite: false, fog: false }));
  m.visible = false; m.raycast = () => {}; globe.add(m); return m; });
const KM_U = R / 6371;                                              // one kilometre in world units
function startDive(to, look, up) {
  const east = Y.clone().cross(up).normalize(), north = up.clone().cross(east).normalize(), base = look.clone().normalize().multiplyScalar(R * ROAD_H);
  clouds.forEach((c, i) => {                                         // a cloud layer 3–7 km above the track, around the runner
    const a = hash('c' + i) * Math.PI * 2, d = Math.sqrt(hash('d' + i)) * 30 * KM_U, h = (3 + hash('h' + i) * 4) * KM_U, sz = (4 + hash('s' + i) * 7) * KM_U;
    c.position.copy(base).addScaledVector(east, Math.cos(a) * d).addScaledVector(north, Math.sin(a) * d).addScaledVector(up, h);
    c.scale.set(sz, sz * 0.6, 1); c.material.opacity = 0.95; c.visible = true; });
  // the landing approach: the final shot's direction, split into "up" and "along the ground"
  const off = to.clone().sub(look), Dend = off.length(); off.normalize();
  const fu = off.dot(up), hz = off.clone().addScaledVector(up, -fu).normalize();
  flight = { dive: true, from: camera.position.clone(), to, look, tFrom: controls.target.clone(), upFrom: camera.up.clone(), up, hz, fu, Dend,
    D0: 4.5, t: 0, dur: 5.6 };
  flight.B0 = diveB(flight, 0);
  controls.maxPolarAngle = Math.PI;
}
const easeO = (k) => 1 - (1 - k) ** 3;
const lgI = (a, b, s) => Math.exp(THREE.MathUtils.lerp(Math.log(a), Math.log(b), s));
// on the way down: distance to the runner shrinks on a log scale (3,000 km → 25 m), and the view flattens from steep
// (almost straight down, from behind) to the final low shot only in the second half — like a plane coming in to land
function diveB(f, s) {
  const D = lgI(f.D0, f.Dend, s), U = THREE.MathUtils.lerp(0.93, f.fu, THREE.MathUtils.smoothstep(s, 0.45, 1));
  return f.look.clone().addScaledVector(f.up, U * D).addScaledVector(f.hz, Math.sqrt(Math.max(0, 1 - U * U)) * D);
}
function stepDive(dt) {
  const f = flight, k = (f.t = Math.min(1, f.t + dt / f.dur)), A = 0.28;
  if (k < A) {                                                       // 1) up to orbit, swinging round to behind the runner
    const s = easeIO(k / A), a0 = Math.max(f.from.length() - R, 1e-6), a1 = Math.max(f.B0.length() - R, 1e-6);
    const dir = f.from.clone().normalize().lerp(f.B0.clone().normalize(), s).normalize();
    camera.position.copy(dir.multiplyScalar(R + lgI(a0, a1, s)));
    controls.target.lerpVectors(f.tFrom, f.look, s);
    setCamUp(f.upFrom.clone().lerp(f.up, s).normalize());
  } else {                                                           // 2) the long smooth descent and landing
    const s = easeO((k - A) / (1 - A));
    camera.position.copy(k >= 1 ? f.to : diveB(f, s)); controls.target.copy(f.look); setCamUp(f.up);
  }
  // crossing the clouds (3–7 km up): a soft white veil
  const altKm = (camera.position.length() - R * ROAD_H) / KM_U, fx = document.getElementById('cloudFx');
  fx.style.opacity = (k > A ? Math.max(0, 1 - Math.abs(altKm - 5) / 3.5) * 0.7 : 0).toFixed(3);
  if (k >= 1) { flight = null; clouds.forEach((c) => (c.visible = false)); fx.style.opacity = 0; }
}
// 👑 king of the day card: gold, crown, the date, the @ big, the km of that day, and a button to watch them run
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
function showKing([day, user, km]) {
  const el = document.getElementById('king'), d = new Date(day + 'T12:00:00'), times = (window.LGV.kings || []).filter((q) => q[1] === user).length;
  el.innerHTML = `<button id="kx">✕</button><div class="kc">👑</div><div class="kt">REY DEL DÍA</div><div class="kd">${d.getDate()} de ${MESES[d.getMonth()]}</div>
    <div class="ku">@${String(user).replace(/[&<>"]/g, '')}</div><div class="kk">🏃 ${fmt(km)} km en un solo día${times > 1 ? ` · 👑 ×${times}` : ''}</div>
    <button id="kgo" class="ebtn">🏃 VERLO CORRER</button>`;
  el.classList.remove('out'); el.style.display = 'block';
  const close = () => { el.classList.add('out'); setTimeout(() => (el.style.display = 'none'), 400); };
  document.getElementById('kx').onclick = close;
  document.getElementById('kgo').onclick = () => { close(); if (RUN.some((r) => r.user === user)) { select(user); setMode('run'); updateWatch(); } };
  clearTimeout(showKing.t); showKing.t = setTimeout(close, 8000);
}
// 👋 "mientras no estabas…": for a verified player coming back, what happened since their last visit (kept in this browser)
function awayReport(show = true) {
  if (!me || awayReport.done) return; awayReport.done = true;
  const r = RUN.find((x) => x.user === me); if (!r) return;
  let prev = null; try { prev = JSON.parse(localStorage.getItem('lgv_last') || 'null'); } catch (e) {}
  const save = () => { const i = RUN.indexOf(r); try { localStorage.setItem('lgv_last', JSON.stringify({ t: Date.now(), km: kmNow(r), pos: r.pos,
    behind: RUN.slice(i + 1, i + 40).map((x) => x.user) })); } catch (e) {} };
  if (show && prev && Date.now() - prev.t > 30 * 60e3) {
    const i = RUN.indexOf(r), passed = (prev.behind || []).filter((u) => { const j = RUN.findIndex((x) => x.user === u); return j >= 0 && j < i; });
    const mins = Math.round((Date.now() - prev.t) / 60e3), ago = mins >= 1440 ? `${Math.round(mins / 1440)} días` : mins >= 60 ? `${Math.round(mins / 60)} h` : `${mins} min`;
    const k = r.km % LAP, nx = PLACES.find((q) => q[0] > k) || [LAP, 'CDMX'], dPos = prev.pos - r.pos;
    const esc = (x) => String(x).replace(/[&<>"]/g, '');
    $('away').innerHTML = `<button id="ax">✕</button><div class="ah">👋 Mientras no estabas <small>(hace ${ago})</small></div>
      <p>🏃 Avanzaste <b>${fmt(Math.max(0, kmNow(r) - (prev.km || 0)))} km</b> · ahora vas <b>#${r.pos}</b>${dPos > 0 ? ` <span class="up">▲${dPos}</span>` : dPos < 0 ? ` <span class="dn">▼${-dPos}</span>` : ''}</p>
      ${passed.length ? `<p>😤 Te rebasaron <b>${passed.slice(0, 3).map((u) => '@' + esc(u)).join(', ')}</b>${passed.length > 3 ? ` y ${passed.length - 3} más` : ''}</p>` : '<p>💪 Nadie te rebasó</p>'}
      <p>📍 Te faltan <b>${fmt(nx[0] - k)} km</b> para <b>${nx[1]}</b></p>
      <a class="ebtn big" href="${window.LGV.latest || 'https://www.instagram.com/lagranvuelta_/'}" target="_blank" rel="noopener">💬 COMENTA PARA RECUPERAR TU LUGAR</a>
      <button id="awatch" class="ebtn">🏃 VER MI CORREDOR</button>`;
    $('away').style.display = 'block';
    $('ax').onclick = () => ($('away').style.display = 'none');
    $('awatch').onclick = () => { $('away').style.display = 'none'; select(me); setMode('run'); if (live) live.smooth = false; updateWatch(); };   // (straight to your runner, no trip through space)
  }
  save(); setInterval(save, 60e3); addEventListener('visibilitychange', save);
}
// 🔥 TURBO effect: fire streaks and sparks on the runners, speed lines and a warm glow on the screen, and a big banner when it starts
let TURBO_ON = false;
function turboAnnounce() {
  if (document.body.classList.contains('intro') || intro) { clearTimeout(turboAnnounce.w); turboAnnounce.w = setTimeout(turboAnnounce, 1500); return; }   // after the opening, never over it
  if (!TURBO_ON) return;
  document.body.classList.add('tshake'); setTimeout(() => document.body.classList.remove('tshake'), 700);
  try { if (SND.ready()) { SND.drone.started = true; SND.turbo(); SND.drone(true, window.__dirOn ? undefined : 'epic'); } } catch (e) {}   // (before the first touch the browser keeps it silent: it plays on that touch)
  const box = document.getElementById('intro'), tw = turboNow(), m = tw ? Math.max(1, Math.round(tw[1] - nowMin())) : 60;
  box.innerHTML = `<span class="turboBig">🔥 ¡TURBO x2! 🔥<small>todos los que corren van a 80 km/h · ${m} min</small><button class="tx" aria-label="Cerrar">✕</button></span>`; box.style.display = 'grid';
  box.querySelector('.tx').onclick = () => { clearTimeout(turboAnnounce.t); box.style.display = 'none'; };
  clearTimeout(turboAnnounce.t); turboAnnounce.t = setTimeout(() => { if (!intro) box.style.display = 'none'; }, 3800);
}
// 🔥 HORA TURBO: every day from 8 to 9 pm (Mexico City) each comment is worth 2 hours, and the tramo turbo pays double
const cdmxHM = () => { const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Mexico_City', hour: 'numeric', minute: 'numeric', hour12: false }).formatToParts(new Date());
  const g = (k) => +p.find((q) => q.type === k).value; return [g('hour') % 24, g('minute')]; };
const HT_H = 20;
function horaTurbo() { const [h, m] = cdmxHM(), mins = h * 60 + m, a = HT_H * 60;
  return { on: h === HT_H, left: a + 60 - mins, until: mins < a ? a - mins : a + 24 * 60 - mins }; }
setTimeout(() => { const ht = horaTurbo(); if (!ht.on && ht.until <= 180) avisoToast(5, `🔥 A las ${hmIn(nowMin() + ht.until)} (tu hora): HORA TURBO. Cada comentario vale 2 horas (faltan ${Math.floor(ht.until / 60) ? Math.floor(ht.until / 60) + ' h ' : ''}${ht.until % 60} min)`, 6500); }, 12000);
// 🔥 community boosts chip: the TURBO while it lasts, otherwise how many likes (and shares) are missing for the next one
function updateBoost() {
  const el = document.getElementById('boost'); if (BOOSTS.likes == null) return; el.classList.remove('fire');
  const tw = turboNow(), n = (x) => Number(x).toLocaleString('es-MX'), ht = horaTurbo(), fl = flashNext(), fnow = nowMin();
  if (!tw && fnow >= fl[0] && fnow < fl[1]) { const top = flashRank(fl[0], fl[1])[0];
    el.innerHTML = `<span>⚡ CARRERA RELÁMPAGO EN VIVO · quedan ${Math.ceil(fl[1] - fnow)} min${top ? ` · 🥇 @${top[0]} ${kmTxt(top[1])}` : ''}</span><a class="golike" href="#" data-flash="1">⚡ VER ▶</a>`;
    el.dataset.short = `⚡ RELÁMPAGO EN VIVO · ${Math.ceil(fl[1] - fnow)} min`; el.classList.add('on'); el.style.display = 'block'; return; }
  if (ht.on && !tw) { el.dataset.short = `🔥 HORA TURBO · ${ht.left} min`; el.innerHTML = `<span>🔥 HORA TURBO · cada comentario = 2 h · quedan ${ht.left} min</span><a class="golike" href="${window.LGV.latest || 'https://www.instagram.com/lagranvuelta_/'}" target="_blank" rel="noopener">💬 COMENTAR ▶</a>`;
    el.classList.add('on'); el.style.display = 'block'; return; }
  if (tw) { const m = Math.max(1, Math.round(tw[1] - nowMin())), ev = (BOOSTS.events || []).find((e) => Math.abs(e[0] - tw[0]) < 2);
    const pc = Math.max(0, Math.min(100, (tw[1] - nowMin()) / Math.max(1, tw[1] - tw[0]) * 100));
    el.innerHTML = `<span>${ev ? `🏙️ ATAJO POR ${ev[2]}` : '🔥 TURBO x2'} · todos a 80 km/h · quedan ${m} min</span><a href="#" class="snd" data-snd="1" title="Sonido">${(() => { try { return SND.on; } catch (e) { return true; } })() ? '🔊' : '🔇'}</a><i class="tleft" style="width:${pc.toFixed(1)}%"></i>`;
    el.dataset.short = `${ev ? '🏙️ ATAJO' : '🔥 TURBO x2'} · quedan ${m} min`; el.classList.add('on', 'fire'); el.style.display = 'block'; return; }
  else if (fl[0] > fnow && fl[0] - fnow < 360 && !updateBoost.k) { updateBoost.k = true; el.classList.remove('on'); el.dataset.short = `⚡ RELÁMPAGO 9 PM · faltan ${fmtLeft(fl[0] - fnow)}`;
    el.innerHTML = `<span>⚡ HOY A LAS 9 PM: CARRERA RELÁMPAGO · 1 hora, gana quien haga más km · faltan ${fmtLeft(fl[0] - fnow)}</span><a class="golike" href="#" data-flash="1">⚡ ¿CÓMO? ▶</a>`; }
  else if (GOAL && GOAL.goal && (updateBoost.k = !updateBoost.k)) { el.classList.remove('on');
    const done = GOAL.count >= GOAL.goal, pc = Math.min(100, GOAL.count / GOAL.goal * 100); el.dataset.short = done ? '🥫 ¡META CUMPLIDA!' : `🥫 ${n(GOAL.count)}/${n(GOAL.goal)} latas → 🔥`;
    el.innerHTML = done ? `<span>🥫 ¡META CUMPLIDA! ${n(GOAL.count)} latas esta semana · 🔥 TURBO para todos el domingo de 6 a 8 pm</span>`
      : `<span>🥫 META DE LA SEMANA <i class="gbar"><i style="width:${pc.toFixed(1)}%"></i></i> ${n(GOAL.count)}/${n(GOAL.goal)} latas → 🔥 TURBO el domingo</span><a class="golike" href="#" data-goal="1">🥫 ¿CÓMO? ▶</a>`; }
  else { el.classList.remove('on'); const step = BOOSTS.likes_step || 500, left = step - ((BOOSTS.likes_new || 0) % step); el.dataset.short = `❤️ ${n(left)} likes → 🔥 TURBO`;
    // the link to the latest video, so people go and like it (that is what brings the turbo)
    el.innerHTML = `<span>❤️ ${innerWidth < 760 ? `${n(left)} likes para 🔥 TURBO` : `faltan ${n(left)} likes para 🔥 TURBO x2`}` + (BOOSTS.shares != null ? ` · 📤 faltan ${n((BOOSTS.shares_step || 100) - ((BOOSTS.shares_new || 0) % (BOOSTS.shares_step || 100)))} compartidos para +1 h a todos` : '') +
      `</span><a class="golike" href="${window.LGV.latest || 'https://www.instagram.com/lagranvuelta_/'}" target="_blank" rel="noopener">${innerWidth < 760 ? '❤️ LIKE ▶' : '❤️ DAR LIKE AL VIDEO ▶'}</a>`; }
  el.style.display = 'block';
}
var GOAL = null;
async function loadGoal() { if (!ONLINE) return; try { const g = await rpc('lgv_goal', {}); GOAL = g && g.goal ? g : null; } catch (e) { GOAL = null; } }
setTimeout(loadGoal, 4000); setInterval(loadGoal, 300000);
document.getElementById('boost').addEventListener('click', (e) => { if (e.target.closest('[data-flash]')) { e.preventDefault(); openFlash(); } });
document.getElementById('boost').addEventListener('click', (e) => { const b = e.target.closest('[data-snd]'); if (!b) return; e.preventDefault(); e.stopPropagation();
  window.openSnd && window.openSnd(e); });
// 🔊 browsers only allow sound after the first touch: if the TURBO is on, it starts right then
addEventListener('pointerdown', () => { if (window.__dirOn && SND.on) { SND.wake(); SND.drone(true); return; }
  if (TURBO_ON && SND.on) { const first = !SND.drone.started; SND.drone.started = true; SND.wake(); if (first) SND.turbo(); SND.drone(true, 'epic'); } }, { passive: true });
document.addEventListener('visibilitychange', () => { try { SND.drone((TURBO_ON || !!window.__dirOn) && !document.hidden); } catch (e) {} });
document.getElementById('boost').addEventListener('click', (e) => { if (!e.target.closest('[data-goal]')) return; e.preventDefault();
  toast('🥫 Entre todos juntamos latas: en el ⚡ TRAMO TURBO (hasta 5 al día) y agarrando las 🥫 que caen en la pista mientras ves correr a tu corredor. Si llegamos a la meta, el domingo de 6 a 8 pm TODOS corren con 🔥 TURBO.', 9000); });
updateBoost(); setInterval(updateBoost, 15000);
// 📡 race radar: the runner you watch in the middle, the closest 6 behind (left) and 6 ahead (right), on a distance scale
// that squeezes far ones in (so someone 300 km away still shows up), each with their @ and how far; tap one to watch them
const kmTxt = (x) => (x < 1 ? `${Math.round(x * 1000)} m` : x < 100 ? `${x.toFixed(1).replace('.', ',')} km` : `${fmt(x)} km`);
let radarT = 0, radarShown = null;
// the top stacks like the bottom: buttons, then the radar (when it shows), then the card and the board, never on top of each other
function layoutTop() {
  if (innerWidth > 760) {                                            // 💻 corners: title left, search + buttons right, radar top middle
    const T = document.getElementById('top').getBoundingClientRect(), sb = document.getElementById('search').getBoundingClientRect();
    const vw = document.getElementById('views'), rd = document.getElementById('radar'), card = document.getElementById('card'), board = document.getElementById('board');
    vw.style.top = (sb.bottom + 8) + 'px';
    const vr = vw.getBoundingClientRect(), room = Math.min(sb.left, vr.left) - T.right - 40;   // free space between the two corners
    if (room >= 320) { rd.style.width = Math.min(560, room) + 'px'; rd.style.top = '10px'; }
    else { rd.style.width = ''; rd.style.top = (Math.max(T.bottom, vr.bottom) + 10) + 'px'; }
    const rb = rd.style.display === 'block' ? rd.getBoundingClientRect().bottom : 0;
    card.style.top = (Math.max(T.bottom, room >= 320 ? 0 : rb) + 14) + 'px'; card.style.maxHeight = '';
    const bt = Math.max(vr.bottom, room >= 320 ? 0 : rb) + 14;
    board.style.top = bt + 'px'; board.style.maxHeight = Math.max(200, innerHeight - bt - 230) + 'px';
    return;
  }
  const GAP = 14, vw = document.getElementById('views'), sb = document.getElementById('search').getBoundingClientRect().bottom;
  let anchorB = sb;
  if (getComputedStyle(vw).display !== 'none') { vw.style.top = (sb + GAP) + 'px'; anchorB = sb + GAP + vw.offsetHeight; }   // (phones hide the button row)
  const vb = anchorB + GAP, rd = document.getElementById('radar');
  rd.style.top = vb + 'px';
  const below = (rd.style.display === 'block' ? vb + rd.offsetHeight : vb) + GAP;
  for (const id of ['card', 'board']) document.getElementById(id).style.top = below + 'px';
  if (innerWidth >= 760) document.getElementById('card').style.maxHeight = '';   // bigger screen: no phone height limit
  if (innerWidth < 760) {                                            // phone: the card tab sits right under the board, the card under the tab
    const tab = document.getElementById('cardTab'), card = document.getElementById('card');
    if (card.style.display !== 'block' && document.body.classList.contains('cardOpen')) { document.body.classList.remove('cardOpen'); }   // no card: the board comes back
    const who = card.style.display === 'block' ? document.getElementById('cwho').textContent : '';
    if (who !== layoutTop.who) {                                      // a new runner card: wait for the camera to arrive, then show it whole and hide the board
      if (!layoutTop.pend || layoutTop.pend.who !== who) { layoutTop.pend = { who, t: performance.now() }; document.body.classList.remove('cardOpen'); }   // while it flies: the board
      const cam = camera.position, still = layoutTop.cam && cam.distanceTo(layoutTop.cam) < 0.0015; layoutTop.cam = cam.clone();   // the camera has stopped moving
      const moving = flight || (live && live.smooth) || !still || performance.now() - layoutTop.pend.t < 500;
      if (!who) layoutTop.who = who; else if (!moving) { if (mode !== 'run') document.body.classList.add('cardOpen'); layoutTop.who = who; } }   // watching them run: the runner stays in view, 👤 FICHA opens it tab.textContent = document.body.classList.contains('cardOpen') ? '🏆 VAN PRIMERO' : '👤 FICHA';
    const bb = document.body.classList.contains('cardOpen') || getComputedStyle(document.getElementById('board')).display === 'none' ? below - 6 : document.getElementById('board').getBoundingClientRect().bottom;   // card open: the tab takes the board's place
    tab.classList.toggle('has', card.style.display === 'block'); tab.style.top = (bb + 6) + 'px'; card.style.top = (bb + 12 + tab.offsetHeight) + 'px'; card.style.maxHeight = Math.max(160, innerHeight - (bb + 12 + tab.offsetHeight) - (document.getElementById('bottom')?.offsetHeight || 150) - 14) + 'px';
    if (card.style.display === 'block') { const ct = card.getBoundingClientRect().top, bo = document.getElementById('bottom'), btm = bo && bo.offsetHeight ? bo.getBoundingClientRect().top : innerHeight - 150;   // (creator, 2026-12-07: «no se ve todo en la ficha»): the card ends above the bottom bar and scrolls
      card.style.maxHeight = Math.max(160, btm - ct - 10) + 'px'; }
    const cl = document.getElementById('clean'), under = tab.classList.contains('has') ? bb + 12 + tab.offsetHeight : bb + 6;
    cl.style.top = (document.body.classList.contains('cardOpen') && card.style.display === 'block' ? card.getBoundingClientRect().bottom + 6 : under) + 'px';
    if (document.body.classList.contains('clean')) cl.style.top = '48px'; }   // (all hidden: right under the ☰)
}
addEventListener('resize', layoutTop); setTimeout(layoutTop, 300); setTimeout(layoutTop, 2500);   // (also once fonts are in)
// 💻 computer only: while a runner card is open, the view buttons (space / route / run) move right under it
function placeDock() {
  const dock = document.getElementById('dock'), card = document.getElementById('card'), bottom = document.getElementById('bottom');
  const under = innerWidth > 760 && card.style.display === 'block' && !document.body.classList.contains('intro');
  if (under) {
    if (dock.parentNode !== document.body) { placeDock.next = dock.nextSibling; document.body.appendChild(dock); dock.classList.add('uc'); }
    const r = card.getBoundingClientRect();
    dock.style.left = r.left + 'px'; dock.style.width = r.width + 'px';
    dock.style.top = Math.max(r.top, Math.min(r.bottom + 8, innerHeight - dock.offsetHeight - 8)) + 'px';
  } else if (dock.parentNode !== bottom) {
    bottom.insertBefore(dock, placeDock.next && placeDock.next.parentNode === bottom ? placeDock.next : null);
    dock.classList.remove('uc'); dock.style.left = dock.style.width = dock.style.top = '';
  }
}
setInterval(() => { placeDock(); try { placeWatch(); } catch (e) {} }, 200);
// 💻 computer: the 🔄 look-back button joins the main row, next to who you watch (phone: it stays on its own row)
setInterval(() => { const lb = document.getElementById('lookBtn'), hud = document.getElementById('hud'), ctx = document.getElementById('ctx'); if (!hud || !ctx) return;
  if (innerWidth > 760) { if (lb.parentNode !== hud) hud.prepend(lb); }
  const at = (id) => { const e = document.getElementById(id); return e && e.parentNode === ctx ? e : null; };   // (only a node that is really in ctx)
  if (innerWidth <= 760 && lb.parentNode !== ctx) ctx.insertBefore(lb, at('near') || at('angles'));
  const nr = document.getElementById('near'), rd = document.getElementById('radar');      // 💻 who is near: under the radar
  if (innerWidth > 760) {
    if (nr.parentNode !== document.body) { document.body.appendChild(nr); nr.classList.add('nr'); }
    const r = rd.getBoundingClientRect(), on = rd.style.display === 'block';
    nr.style.top = (on ? r.bottom + 6 : parseFloat(rd.style.top) || 140) + 'px'; nr.style.left = (on ? r.left + r.width / 2 : innerWidth / 2) + 'px';
  } else if (nr.parentNode !== ctx) { ctx.insertBefore(nr, at('angles')); nr.classList.remove('nr'); nr.style.top = nr.style.left = ''; } }, 300);
function updateRadar(t) {
  const el = document.getElementById('radar'), show = !!(live && focused && mode !== 'space');
  el.style.display = show ? 'block' : 'none';
  if (show !== radarShown) { radarShown = show; layoutTop(); }
  if (!show || t - radarT < 0.5) return; radarT = t; layoutTop();
  const me0 = live.g.userData.r, k0 = kmNow(me0), i0 = RUN.indexOf(me0);
  const ahead = RUN.slice(Math.max(0, i0 - 6), i0).reverse(), behind = RUN.slice(i0 + 1, i0 + 7);
  const all = [...ahead.map((r) => [r, kmNow(r) - k0]), ...behind.map((r) => [r, kmNow(r) - k0])];
  const maxD = Math.max(1, ...all.map(([, d]) => Math.abs(d))), W = el.clientWidth / 2 - 22;
  const X = (d) => el.clientWidth / 2 + Math.sign(d) * W * Math.log10(1 + Math.abs(d) * 9 / maxD);
  let h = `<span class="d me" style="left:${el.clientWidth / 2}px" title="@${me0.user}"></span><span class="t up" style="left:${el.clientWidth / 2}px"><b>@${me0.user}</b></span>`;
  all.forEach(([r, d], j) => { const x = X(d), near = j === 0 || j === ahead.length;           // names for the closest one on each side
    h += `<span class="d ${isRunning(r) ? 'run' : ''}" style="left:${x}px" data-u="${r.user}" title="@${r.user} · ${kmTxt(Math.abs(d))}"></span>`;
    if (near) h += `<span class="t ${d > 0 ? '' : ''}" style="left:${THREE.MathUtils.clamp(x, 60, el.clientWidth - 60)}px">${d > 0 ? '⬆️' : '⬇️'} @${r.user} · ${kmTxt(Math.abs(d))}</span>`; });
  if (!ahead.length) h += `<span class="t" style="left:${el.clientWidth - 70}px">🏆 va primero</span>`;
  try { if (nocheOn() && NTRACK.length) for (let j = 0; j < (NS.extra.length || 1); j++) { const gk = nocheKm(nowMin(), j); if (gk == null) continue; const d = gk - k0;   // 👻 the Fantasmas on the radar
    if (Math.abs(d) > maxD * 1.05 || (CAUGHT.has(me0.user) && false)) continue; h += `<span class="d gh" style="left:${X(d)}px" data-gj="${j}" title="👻 Fantasma ${j + 1} · ${nocheV(NS.n[j] || 0)} km/h · ${kmTxt(Math.abs(d))} ${d > 0 ? 'adelante' : 'atrás'}">👻</span>`; } } catch (e) {}
  document.getElementById('rdots').innerHTML = h;
}
document.getElementById('rdots').addEventListener('click', (e) => { const gj = e.target.dataset && e.target.dataset.gj; if (gj != null) { ghGo(+gj); return; }
  const u = e.target.dataset && e.target.dataset.u; if (u) { select(u); setMode('run'); updateWatch(); } });
// 👟 who is around: the runner just ahead and just behind (and how far), and how many are within 300 m
let nearT = 0;
function updateNear(t, on) {
  const el = document.getElementById('near'); el.style.display = on ? 'block' : 'none'; if (!on || t - nearT < 0.5) return; nearT = t;
  const r = live.g.userData.r, k = kmNow(r), i = RUN.indexOf(r), d = (x) => (x < 1 ? `${Math.round(x * 1000)} m` : `${fmt(x)} km`);
  const a = RUN[i - 1], b = RUN[i + 1], n = RUN.filter((x) => x !== r && Math.abs(kmNow(x) - k) < 0.3).length;
  el.textContent = (a ? `⬆️ @${a.user} a ${d(kmNow(a) - k)}` : '🏆 Va primero') + (b ? `  ·  ⬇️ @${b.user} a ${d(k - kmNow(b))}` : '') +
    (n ? `  ·  👥 ${n} cerca` : '  ·  va solo aquí');
}
function updateStreet(t) {
  const on = !!(live && focused && camera.position.distanceTo(controls.target) < STREET_D);
  street.grp.visible = on; road.visible = !on; street.boards.forEach((o) => (o.userData.on = on)); if (!on) street.far.forEach((o) => (o.userData.on = false)); updateNear(t, on);
  // lanes at human scale: the followed runner keeps their spot, everyone else moves into the 5 real lanes around them
  const base = on ? baseFor(live.g.userData.r) : null;
  if (base !== streetBase) { streetBase = base; if (live) live.nearAt = 0; street.g = null; }
  if (!on) return;
  const g = live.g, r = g.userData.r, km = kmAt(r, live.tSim);
  const sN = km * 1000; if (street.sPrev == null || street.g !== g || Math.abs(sN - street.sPrev) > 300) street.sPrev = sN;
  street.kv += (1 + 1.8 * THREE.MathUtils.clamp((SPF.kmh - 30) / 90, 0, 1) - street.kv) * 0.05;   // 1 on foot … 2.8 at 120 km/h
  street.V += (sN - street.sPrev) * street.kv; street.sPrev = sN;
  if (street.g !== g || Math.abs(km - street.km) >= 0.05 || street.V - street.Vlay > 160) layStreet(g, r, km);   // re-lay everything every 50 m
  street.deco.position.set(0, 0, -((street.V - street.Vlay) - (km - street.km) * 1000) * M_U);
  // the crowd: some jump and wave both hands, the rest bounce a little and clap
  const cr = street.crowd;
  for (let i = 0; i < cr.length; i++) { const c = cr[i], h = c.h;
    const j = c.cheer ? Math.max(0, Math.sin(t * 7 + c.ph)) * 0.32 * h : Math.abs(Math.sin(t * 2.2 + c.ph)) * 0.05 * h;
    sPut(street.people, i, c.x, 0.75 * h + j, c.z, h, h, h); sPut(street.heads, i, c.x, 1.62 * h + j, c.z, h, h, h);
    const up = c.cheer, wav = Math.sin(t * 9 + c.ph) * 0.1 * h, clap = up ? 0 : Math.abs(Math.sin(t * 6 + c.ph)) * 0.12 * h;
    for (const s of [-1, 1]) sPut(street.hands, i * 2 + (s > 0), c.x - c.sx * 0.12 * h, (up ? 2.02 * h + wav * s : 1.05 * h) + j, c.z + s * (up ? 0.36 * h : 0.2 * h - clap), h, h, h); }
  street.people.instanceMatrix.needsUpdate = street.heads.instanceMatrix.needsUpdate = street.hands.instanceMatrix.needsUpdate = true;
  // gulls over the sea: they circle above and around the runner, flapping (two wings each)
  let ng = 0;
  if (street.sea) { const rz = (kmAt(r, live.tSim) - street.km) * 1000, rx = (streetLat(r) - streetBase) * 111195;
    for (let i = 0; i < 16; i++) { const a = t * (0.25 + (i % 4) * 0.06) + i * 1.7, rad = 10 + (i % 5) * 6, y = 6 + (i % 3) * 3 + Math.sin(t + i) * 1.2;
      const cx = rx + Math.cos(a) * rad, cz = rz + 30 + Math.sin(a) * rad, flap = Math.sin(t * 9 + i) * 0.5, heading = -a;
      for (const s of [-1, 1]) { const m = new THREE.Matrix4().makeScale(M_U, M_U, M_U).multiply(new THREE.Matrix4().makeTranslation(cx, y, cz))
          .multiply(new THREE.Matrix4().makeRotationY(heading)).multiply(new THREE.Matrix4().makeRotationZ(s * flap))
          .multiply(new THREE.Matrix4().makeTranslation(s * 0.55, 0, 0)).multiply(new THREE.Matrix4().makeScale(1.1, 1, 1));
        street.gulls.setMatrixAt(ng++, m); } } }
  street.gulls.count = ng; street.gulls.instanceMatrix.needsUpdate = true;
  // 🏳️ the runners ahead who are too far to see float as signs further up the road, with their @ and how far
  const rz0 = (kmAt(r, live.tSim) - street.km) * 1000, i0 = RUN.indexOf(r), k0 = kmNow(r);
  const ahead = RUN.slice(Math.max(0, i0 - 5), i0).reverse().filter((x) => kmNow(x) - k0 > 0.3);
  const behind = RUN.slice(i0 + 1, i0 + 6).filter((x) => k0 - kmNow(x) > 0.3);       // and those coming from behind (seen when you look back)
  street.far.forEach((o, j) => { const back = j >= 5, x = back ? behind[j - 5] : ahead[j], q = back ? j - 5 : j; o.userData.on = !!x; if (!x) return;
    o.position.set(((streetLat(x) - streetBase) * 111195) * M_U, (4 + q * 1.6) * M_U, (rz0 + (back ? -1 : 1) * (140 + q * 55)) * M_U);
    o.element.innerHTML = back ? `⬇️ @${x.user}<br><small>viene a ${kmTxt(k0 - kmNow(x))}</small>` : `⬆️ @${x.user}<br><small>${kmTxt(kmNow(x) - k0)} adelante</small>`; });
}
function layStreet(g, r, km) {
  street.g = g; street.km = km; street.Vlay = street.V; const sv = street.V;
  const lon = lonOf(km), A = pose(streetBase, lon, roadTop(lon));    // the track's centre line (the runner is in one of its lanes)
  street.grp.position.copy(A.pos); street.grp.quaternion.copy(A.q);   // local: z = along the route, y = up, x = across
  const s0 = km * 1000, from = (step) => Math.floor((sv - 150) / step) * step, end = sv + 400;   // metres along the route, on a fixed grid
  const rnd = (w, k) => hash(String(Math.round(w * 10)), k);          // fixed per spot, so nothing reshuffles
  let n = 0;
  for (const x of [-7.5, -2.5, 2.5, 7.5]) for (let w = from(4); w < end; w += 4) sPut(street.dash, n++, x, 0.03, w - sv + 1, 0.22, 0.04, 2);
  street.dash.count = n; n = 0;
  for (const x of [-12.9, 12.9]) for (let w = from(2); w < end; w += 2) sPut(street.kerb, n++, x, 0.08, w - sv + 1, 1.2, 0.16, 2, Math.round(w / 2) % 2 ? 0xFFD23F : 0xffffff);
  street.kerb.count = n;
  // where are we: a bridge over the sea, or land (the zone decides sand, grass or desert, palms or round trees)
  const sea = liftAt(lon) > 0.5, zone = biome(km % LAP), palms = zone === 'caribe' || zone === 'pacifico';
  const ground = sea ? 0x3F9BE0 : { mexico: 0x86C95A, caribe: 0xF2D59A, desierto: 0xE8C27A, asia: 0x6FBF5A, pacifico: 0xF2D59A }[zone] || 0x86C95A;
  street.sides.forEach((m) => { m.material.color.set(ground); m.position.y = (sea ? -7 : -0.05) * M_U; });   // on a bridge the sea is below
  // 🛣️ the track itself changes with the place: asphalt in cities, dirt in the desert, wood by the beach, concrete on the bridge
  const kk = km % LAP, city = !sea && PLACES.some(([k, n]) => !/OCÉANO|MAR |BAHÍA|ISLA|ATOLÓN/.test(n) && Math.min(Math.abs(kk - k), LAP - Math.abs(kk - k)) < 20);
  const look = sea ? 'puente' : city ? 'ciudad' : zone;
  const TRACK = { ciudad: [0x5B5F69, 0x50545E], desierto: [0xD98A4E, 0xC97C44], puente: [0x9AA3B0, 0x8D96A3], caribe: [0xC98F5A, 0xB98250], pacifico: [0xC98F5A, 0xB98250] }[look] || [0xF2654A, 0xE95A40];
  street.floor.material.color.set(TRACK[0]); street.lanes.forEach((m) => m.material.color.set(TRACK[1]));
  if (street.look !== look) { if (street.look && live && mode === 'run') toast({ ciudad: '🏙️ ¡Entrando a la ciudad! La pista ahora es de asfalto', desierto: '🏜️ ¡Al desierto! Pista de tierra',
      puente: '🌉 ¡Al mar! Ahora corre sobre el puente', caribe: '🏖️ ¡Playa! Pista de madera junto a la arena', pacifico: '🏖️ ¡Playa! Pista de madera junto a la arena' }[look] || '🌳 De vuelta al campo: pista de tartán', 4500);
    street.look = look; }
  { let nk = 0, nc = 0;
    const BLD = [0xF2B66B, 0x8FB8E8, 0xE8E2D6, 0xF28A8A, 0xB9E0A5, 0xC9B6E8, 0xFFE08A];
    for (const sx of [-1, 1]) {
      if (city) for (let w = Math.floor((sv - 300) / 24) * 24, lim = sx < 0 ? 80 : 160; w < sv + 1600 && nk < lim; w += 24) {     // a row of buildings each side (80 each)
        const W = 10 + rnd(w, sx + 60) * 10, H = 8 + rnd(w, sx + 61) * 34, x = sx * (34 + W / 2 + rnd(w, sx + 62) * 14);
        sPut(street.blocks, nk++, x, H / 2, w - sv, W, H, 14 + rnd(w, 63) * 6, BLD[Math.floor(rnd(w, sx + 64) * BLD.length)]); }
      if (look === 'desierto') for (let w = Math.floor((sv - 400) / 26) * 26; w < sv + 2000 && nc < 237; w += 26) {   // cacti
        if (rnd(w, sx + 70) < 0.35) continue;
        const x = sx * (20 + rnd(w, sx + 71) * 40), z = w - sv + rnd(w, 72) * 10, H = 2.6 + rnd(w, 73) * 2.6;
        sPut(street.cacti, nc++, x, H / 2, z, 1, H, 1); sPut(street.cacti, nc++, x - 0.9, H * 0.62, z, 0.55, H * 0.4, 0.55); sPut(street.cacti, nc++, x + 0.9, H * 0.5, z, 0.55, H * 0.35, 0.55); } }
    street.blocks.count = nk; street.cacti.count = nc; street.blocks.instanceMatrix.needsUpdate = street.cacti.instanceMatrix.needsUpdate = true;
    if (street.blocks.instanceColor) street.blocks.instanceColor.needsUpdate = true; }
  street.skyMat.uniforms.top.value.set(nightNow ? 0x0B1233 : 0x3E8FE0); street.skyMat.uniforms.hor.value.set(nightNow ? 0x5A5F9A : 0xD6EEFF);
  let nh = 0, np = 0, nb = 0, nt = 0, nf = 0, nl = 0, nq = 0; street.crowd = [];
  const hillCol = new THREE.Color(ground).multiplyScalar(sea ? 0.8 : 0.82).getHex();
  street.deck.visible = sea; let nP = 0;
  if (sea) for (let w = Math.floor((s0 - 200) / 40) * 40; w < s0 + 600 && nP < 40; w += 40)
    for (const x of [-9, 9]) sPut(street.pillars, nP++, x, -4.5, w - s0, 2.4, 6, 2.4);
  street.pillars.count = nP; street.pillars.instanceMatrix.needsUpdate = true;
  street.sea = sea; let nb2 = 0, ni = 0, nit = 0;
  if (sea) {
    for (const sx of [-1, 1]) for (let w = Math.floor((s0 - 1200) / 140) * 140; w < s0 + 3500 && nb2 < 60; w += 140) {   // boats on a fixed grid
      if (rnd(w, sx + 40) < 0.55) continue;
      const x = sx * (70 + rnd(w, sx + 41) * 900), z = w - s0 + rnd(w, 42) * 100, big = rnd(w, 43) < 0.25, k = big ? 3 : 1 + rnd(w, 44);
      const col = [0xffffff, 0xFF5A5A, 0x4FA3EC, 0xFFD23F][Math.floor(rnd(w, 45) * 4)];
      sPut(street.hulls, nb2, x, -7 + 0.5 * k, z, 2.2 * k, 1 * k, (big ? 9 : 5) * k, big ? 0xffffff : col);
      if (big) sPut(street.sails, nb2, x, -7 + 2 * k, z, 0.001, 0.001, 0.001, 0xffffff);                         // ships: no sail
      else sPut(street.sails, nb2, x, -7 + 4.2 * k, z, 1.6 * k, 6 * k, 1.6 * k, rnd(w, 46) < 0.5 ? 0xffffff : 0xFFF4C8);
      nb2++; }
    for (let w = Math.floor((s0 - 2000) / 1200) * 1200; w < s0 + 9000 && ni < 12; w += 1200) {                // little islands far away
      if (rnd(w, 50) < 0.45) continue;
      const sx = rnd(w, 51) < 0.5 ? -1 : 1, x = sx * (1400 + rnd(w, 52) * 3500), z = w - s0 + rnd(w, 53) * 600, W = 120 + rnd(w, 54) * 260;
      sPut(street.isles, ni++, x, -7 - W * 0.06, z, W, W * 0.18, W * 0.8);
      sPut(street.isleTops, nit++, x - W * 0.15, -7 + W * 0.12, z, W * 0.35, W * 0.22, W * 0.3, 0x3E9E4A);
      sPut(street.isleTops, nit++, x + W * 0.2, -7 + W * 0.1, z + W * 0.1, W * 0.28, W * 0.18, W * 0.25, 0x4FB55A); }
  }
  for (const [im, c] of [[street.hulls, nb2], [street.sails, nb2], [street.isles, ni], [street.isleTops, nit]]) {
    im.count = c; im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true; }
  for (const sx of [-1, 1]) {
    if (!sea) for (let w = Math.floor((s0 - 800) / 400) * 400; w < s0 + 6000; w += 400) {             // low hills far away
      const W = 160 + rnd(w, sx + 30) * 420, x = sx * (450 + rnd(w, sx + 31) * 2600);
      sPut(street.hills, nq++, x, -W * 0.05, w - s0 + rnd(w, 32) * 200, W, W * (0.12 + rnd(w, 33) * 0.18), W * 0.8, hillCol); }
    for (let w = from(3); w < end; w += 3) sPut(street.posts, np++, sx * 15, 0.55, w - sv, 0.1, 1.1, 0.1);
    for (let w = from(14); w < end; w += 14) {                                                         // banners on the fence, facing the track
      sP.set(sx * 14.93 * M_U, 0.75 * M_U, (w - sv + 7) * M_U); sS.set(6 * M_U, 0.9 * M_U, 1);
      street.banners.setMatrixAt(nb++, sMx.compose(sP, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -sx * Math.PI / 2), sS)); }
    if (!sea) for (let w = from(1.5); w < end && nh < 700; w += 1.5) {                                // the crowd, two rows deep
      if (rnd(w, sx + 11) < 0.15) continue;                                                            // a few gaps
      const row = rnd(w, sx + 3) > 0.5 ? 1 : 0, c = { sx, x: sx * (16 + row * 1.2 + rnd(w, 7) * 0.4), z: w - sv + rnd(w, 8) * 0.7,
        h: 0.88 + rnd(w, 9) * 0.28, ph: rnd(w, 13) * 6.28, cheer: rnd(w, 14) < 0.45 };
      const skin = SKINS[Math.floor(rnd(w, 15) * SKINS.length)];
      street.people.setColorAt(nh, sC.set(SHIRTS[Math.floor(rnd(w, 12) * SHIRTS.length)])); street.heads.setColorAt(nh, sC.set(skin));
      street.hands.setColorAt(nh * 2, sC.set(skin)); street.hands.setColorAt(nh * 2 + 1, sC.set(skin)); street.crowd.push(c); nh++; }
    if (!sea && zone !== 'desierto') for (let w = from(22); w < end; w += 22) {                       // trees: palms on the coast, round ones inland
      const x = sx * (22 + rnd(w, sx + 20) * 12), z = w - sv + rnd(w, 21) * 8, k = 0.85 + rnd(w, 22) * 0.5, H = (palms ? 7.5 : 5) * k;
      sPut(street.trunks, nt++, x + (palms ? sx * 0.3 : 0), H / 2, z, k, H, k);
      if (palms) for (let f = 0; f < 7; f++) {                                                         // 7 drooping fronds
        const m = new THREE.Matrix4().makeScale(M_U, M_U, M_U).multiply(new THREE.Matrix4().makeTranslation(x + sx * 0.6, H, z))
          .multiply(new THREE.Matrix4().makeRotationY(f / 7 * Math.PI * 2 + rnd(w, 23))).multiply(new THREE.Matrix4().makeRotationZ(-0.45))
          .multiply(new THREE.Matrix4().makeTranslation(1.5 * k, 0, 0)).multiply(new THREE.Matrix4().makeScale(1.7 * k, 0.13 * k, 0.5 * k));
        street.leaves.setMatrixAt(nf, m); street.leaves.setColorAt(nf++, sC.set(f % 2 ? 0x3E9E4A : 0x4FB55A)); }
      else { sPut(street.leaves, nf, x, H + 1.2 * k, z, 2.6 * k, 2.2 * k, 2.6 * k, 0x3E9E4A); nf++;
        sPut(street.leaves, nf, x + 1.2 * k, H + 0.4 * k, z + 0.8 * k, 1.8 * k, 1.6 * k, 1.8 * k, 0x4FB55A); nf++; } }
    for (let w = from(50); w < end; w += 50) {                                                         // lamps every 50 m, the arm over the kerb
      sPut(street.poles, nl * 2, sx * 14.2, 4, w - sv, 0.16, 8, 0.16); sPut(street.poles, nl * 2 + 1, sx * 13.6, 8, w - sv, 1.2, 0.12, 0.12);
      sPut(street.bulbs, nl++, sx * 13.1, 7.8, w - sv, 1, 0.7, 1); }
  }
  street.bulbs.material.color.set(nightNow ? 0xFFE27A : 0xC9CDD6);
  for (const [im, c] of [[street.hills, nq], [street.posts, np], [street.banners, nb], [street.people, nh], [street.heads, nh], [street.hands, nh * 2],
    [street.trunks, nt], [street.leaves, nf], [street.poles, nl * 2], [street.bulbs, nl], [street.dash, street.dash.count], [street.kerb, street.kerb.count]]) {
    im.count = c; im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true; }
  // km boards every 100 m with the real km
  const b0 = Math.ceil((s0 - 100) / 100) * 100;
  street.boards.forEach((o, j) => { const w = b0 + j * 100; o.position.set(13.2 * M_U, 2.6 * M_U, (w - s0) * M_U); o.userData.on = true;
    o.element.textContent = 'KM ' + (w / 1000).toLocaleString('es-MX', { minimumFractionDigits: 1, maximumFractionDigits: 1 }); });
}
function updateStreaks(t) {
  if (t - streakPick > 0.25) { streakPick = t;                       // who gets them: the runners nearest the camera that are running
    const list = camera.position.length() - R > 3 || replay ? [] : runners.filter((g) => g.visible && g.userData.running)
      .map((g) => [g, g.getWorldPosition(WP2).distanceToSquared(camera.position)]).sort((a, b) => a[1] - b[1]).slice(0, streaks.length);
    streaks.forEach((s, i) => { const it = list[i]; if (!it) { s.visible = false; return; } if (s.parent !== it[0]) it[0].add(s); s.visible = true; }); }
  const tb = TURBO_ON, sp = tb ? 4.2 : 2.4, len = tb ? 6.5 : 3.6;    // 🔥 turbo: fire-coloured, longer and faster
  for (const s of streaks) if (s.visible) for (const m of s.userData.lines) { const f = (t * sp + m.userData.ph) % 1;
    m.material.color.setHex(tb ? (m.userData.ph % 0.25 < 0.125 ? 0xFF6A1A : 0xFFD23F) : 0xffffff);
    m.position.set(m.userData.x, m.userData.y, -0.8 - f * len); m.scale.z = (0.8 + f * 2.2) * (tb ? 1.8 : 1); m.material.opacity = 0.95 * (1 - f) * Math.min(1, f * 6); }
}

// orientation helper: stand on the ground at lat/lon, looking along +east (like the runners)
function groundPose(lat, lon, rr) {
  const pos = toVec(lat, lon, rr), up = pos.clone().normalize(), east = Y_AXIS.clone().cross(up).normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(Y_AXIS, up);
  q.premultiply(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1).applyQuaternion(q), east));
  return { pos, up, east, q };
}
const CITY_SKIP = /OCÉANO|MAR |BAHÍA/;
const CITIES = PLACES.filter(([, n]) => !CITY_SKIP.test(n));

// giant screen texture (same for every city): live top 3, redrawn every 30 s
const screenCanvas = document.createElement('canvas'); screenCanvas.width = 640; screenCanvas.height = 360;
const screenTex = new THREE.CanvasTexture(screenCanvas); screenTex.colorSpace = THREE.SRGBColorSpace;
function drawScreen() {
  const x = screenCanvas.getContext('2d'), W = 640, H = 360;
  x.fillStyle = '#10142E'; x.fillRect(0, 0, W, H); x.strokeStyle = '#1A0A10'; x.lineWidth = 16; x.strokeRect(0, 0, W, H);
  x.fillStyle = '#E8402E'; x.beginPath(); x.arc(40, 42, 11, 0, 7); x.fill();
  x.font = '900 30px "Arial Black", sans-serif'; x.fillStyle = '#fff'; x.textBaseline = 'middle'; x.fillText('EN VIVO · LA GRAN VUELTA', 62, 44);
  RUN.slice(0, 3).forEach((r, i) => { const y = 112 + i * 70;
    x.fillStyle = ['#FFD23F', '#E8ECF5', '#F29A4A'][i]; x.font = '900 38px "Arial Black", sans-serif'; x.fillText('#' + (i + 1), 26, y);
    x.font = 'bold 30px Verdana, sans-serif'; x.fillStyle = '#fff'; const u = '@' + r.user; x.fillText(u.length > 17 ? u.slice(0, 16) + '…' : u, 104, y);
    x.textAlign = 'right'; x.fillStyle = '#7CFF6A'; x.font = '900 30px "Arial Black", sans-serif'; x.fillText(fmt(kmNow(r)) + ' km', W - 24, y); x.textAlign = 'left'; });
  x.fillStyle = '#F2741E'; x.fillRect(0, H - 62, W, 62); x.fillStyle = '#fff'; x.font = '900 30px "Arial Black", sans-serif'; x.textAlign = 'center';
  x.fillText('COMENTA CORRO = 1 HORA CORRIENDO', W / 2, H - 31); x.textAlign = 'left';
  screenTex.needsUpdate = true;
}
const FAN_COLORS = [0xFFD23F, 0xF27A9A, 0x3EC4B4, 0x7CFF6A, 0xB48CE8, 0xF29A4A, 0xffffff, 0x5AB4F0];
const FANS = [];                      // { pos, up, q, phase }
const ROAD_HALF = ROAD_W * Math.PI / 180 * R;   // half road width in world units
for (const [km, name] of CITIES) {
  const lon = lonOf(km);
  for (let i = 0; i < 40; i++) {      // fans on both sides of the road, around the city
    const side = i % 2 ? 1 : -1, dl = (hash(name + i) - .5) * 1.4, dlat = side * (ROAD_W + 0.05 + hash(name + i, 3) * 0.12);
    const gp = groundPose(LAT + dlat, lon + dl, R);
    const face = new THREE.Quaternion().setFromAxisAngle(gp.up, side > 0 ? Math.PI / 2 : -Math.PI / 2); // turn to face the road
    FANS.push({ pos: gp.pos, up: gp.up, q: face.multiply(gp.q), phase: hash(name + i, 7) * 6.28, color: FAN_COLORS[Math.floor(hash(name + i, 5) * FAN_COLORS.length)] });
  }
  // finish arch over the road + giant screen beside it
  const gp = groundPose(LAT, lon, R * ROAD_H), arch = new THREE.Group(); arch.position.copy(gp.pos); arch.quaternion.copy(gp.q);
  const H = ROAD_HALF * 0.9, postGeo = new THREE.CylinderGeometry(ROAD_HALF * 0.04, ROAD_HALF * 0.04, H, 8);
  for (const sx of [-1, 1]) { const post = outline(new THREE.Mesh(postGeo, toon(0xF4F1E8)), 1.25); post.position.set(sx * ROAD_HALF * 1.05, H / 2, 0); arch.add(post); }
  const bc = document.createElement('canvas'); bc.width = 1024; bc.height = 150; const bx = bc.getContext('2d');
  bx.fillStyle = '#F2741E'; bx.fillRect(0, 0, 1024, 150); bx.lineWidth = 14; bx.strokeStyle = '#1A0A10'; bx.strokeRect(0, 0, 1024, 150);
  bx.textAlign = 'center'; bx.textBaseline = 'middle'; bx.lineJoin = 'round'; bx.font = '900 62px "Arial Black", sans-serif';
  const label = km === 0 ? 'SALIDA · META · CDMX' : `${name} · KM ${km.toLocaleString('es-MX')}`; bx.lineWidth = 12; bx.strokeText(label, 512, 78); bx.fillStyle = '#fff'; bx.fillText(label, 512, 78);
  const btex = new THREE.CanvasTexture(bc); btex.colorSpace = THREE.SRGBColorSpace;
  const banner = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_HALF * 2.3, ROAD_HALF * 0.34), new THREE.MeshBasicMaterial({ map: btex, side: THREE.DoubleSide }));
  banner.position.set(0, H, 0); banner.rotation.y = Math.PI; arch.add(banner); // faces the runners coming from the west
  const scr = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_HALF * 1.6, ROAD_HALF * 0.9), new THREE.MeshBasicMaterial({ map: screenTex, side: THREE.DoubleSide }));
  scr.position.set(ROAD_HALF * 2.6, ROAD_HALF * 0.75, ROAD_HALF * 0.6); scr.rotation.y = Math.PI; arch.add(scr);
  const leg = outline(new THREE.Mesh(new THREE.CylinderGeometry(ROAD_HALF * 0.05, ROAD_HALF * 0.05, ROAD_HALF * 0.35, 8), toon(0x2A2F6A)), 1.2);
  leg.position.set(ROAD_HALF * 2.6, ROAD_HALF * 0.15, ROAD_HALF * 0.6); arch.add(leg);
  arch.userData.city = true; globe.add(arch); CITY_ARCHES.push(arch);
}
const fanBody = new THREE.InstancedMesh(new THREE.CapsuleGeometry(.45, .5, 4, 8), toon(0xffffff), FANS.length);
const fanHead = new THREE.InstancedMesh(new THREE.SphereGeometry(.55, 10, 8), toon(0xF0C8A0), FANS.length);
FANS.forEach((f, i) => { fanBody.setColorAt(i, new THREE.Color(f.color)); fanHead.setColorAt(i, new THREE.Color(SKIN[i % SKIN.length])); });
globe.add(fanBody, fanHead);
drawScreen(); setInterval(drawScreen, 30000);

// city lights: they switch on where it is night right now
const LIGHT_CITIES = [[19.4, -99.1], [19.2, -96.1], [21.0, -89.6], [23.1, -82.4], [20.6, -105.2], [40.7, -74], [34, -118.2], [41.9, -87.6], [29.8, -95.4],
  [25.8, -80.2], [43.7, -79.4], [45.5, -73.6], [49.3, -123.1], [37.8, -122.4], [-23.5, -46.6], [-22.9, -43.2], [-34.6, -58.4], [-33.4, -70.6], [-12, -77],
  [4.7, -74.1], [10.5, -66.9], [51.5, -0.1], [48.9, 2.3], [40.4, -3.7], [41.9, 12.5], [52.5, 13.4], [55.8, 37.6], [59.3, 18.1], [38.7, -9.1], [41, 29],
  [30, 31.2], [6.5, 3.4], [-1.3, 36.8], [-26.2, 28], [-33.9, 18.4], [33.6, -7.6], [15.6, 32.5], [16.8, -3], [18.1, -15.9], [24.7, 46.7], [25.2, 55.3],
  [23.6, 58.4], [35.7, 51.4], [33.3, 44.4], [19.1, 72.9], [28.6, 77.2], [13, 77.6], [22.6, 88.4], [16.9, 96.2], [17.9, 102.6], [13.8, 100.5], [21, 105.8],
  [10.8, 106.7], [1.3, 103.8], [-6.2, 106.8], [14.6, 121], [22.3, 114.2], [31.2, 121.5], [39.9, 116.4], [37.6, 127], [35.7, 139.7], [34.7, 135.5],
  [-33.9, 151.2], [-37.8, 145], [-27.5, 153], [-36.8, 174.8], [21.3, -157.9], [61.2, -149.9], [64.1, -21.9], [60.2, 24.9]];
const glowTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d');
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.3, 'rgba(255,220,140,.8)'); g.addColorStop(1, 'rgba(255,200,100,0)');
  x.fillStyle = g; x.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); })();
const cityPts = (() => { const pos = [], col = []; for (const [la, lo] of LIGHT_CITIES) { const v = toVec(la, lo, R * 1.002); pos.push(v.x, v.y, v.z); col.push(0, 0, 0); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const m = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.55, map: glowTex, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  globe.add(m); return m; })();
function updateCityLights() {
  const c = cityPts.geometry.attributes.color, p = cityPts.geometry.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < c.count; i++) { v.fromBufferAttribute(p, i).normalize(); const night = allNight() ? 1 : THREE.MathUtils.smoothstep(-v.dot(SUN), 0.02, 0.18);
    c.setXYZ(i, 1.0 * night, 0.82 * night, 0.45 * night); }
  c.needsUpdate = true;
}
updateCityLights();

// ---------------------------------------------------------------- monuments: a cartoon landmark in every city of the route
const MONUMENTS = [];
function makeMonument(name) {
  const g = new THREE.Group();
  const part = (geo, color, x, y, z, ry = 0, ink = true) => { const m = new THREE.Mesh(geo, toon(color)); if (ink) outline(m, 1.06); m.position.set(x, y, z); m.rotation.y = ry; g.add(m); return m; };
  const box = (w, h, d) => new THREE.BoxGeometry(w, h, d), cyl = (a, b, h, n = 16) => new THREE.CylinderGeometry(a, b, h, n), cone = (r, h, n = 16) => new THREE.ConeGeometry(r, h, n);
  const GOLD = 0xFFD23F;
  switch (name) {
    case 'CDMX': // Ángel de la Independencia
      part(box(1.3, 0.3, 1.3), 0xE8E0CC, 0, 0.15, 0); part(box(0.8, 0.35, 0.8), 0xDCD2BA, 0, 0.47, 0);
      part(cyl(0.13, 0.17, 2.4), 0xF2EAD6, 0, 1.85, 0); part(box(0.42, 0.14, 0.42), 0xE8E0CC, 0, 3.1, 0);
      part(cone(0.22, 0.5), GOLD, 0, 3.45, 0); part(new THREE.SphereGeometry(0.11, 12, 10), GOLD, 0, 3.78, 0);
      part(box(0.7, 0.18, 0.04), GOLD, 0, 3.55, -0.08, 0); break;
    case 'VERACRUZ': // lighthouse
      for (let i = 0; i < 5; i++) part(cyl(0.34 - i * 0.03, 0.37 - i * 0.03, 0.5), i % 2 ? 0xFFFFFF : 0xE8402E, 0, 0.25 + i * 0.5, 0);
      part(cyl(0.24, 0.24, 0.32), 0xFFF2A0, 0, 2.66, 0); part(cone(0.32, 0.4), 0xE8402E, 0, 3.02, 0); break;
    case 'MÉRIDA': // Mayan pyramid
      for (let i = 0; i < 5; i++) part(box(2.2 - i * 0.36, 0.34, 2.2 - i * 0.36), i % 2 ? 0xC9B28A : 0xBFA67C, 0, 0.17 + i * 0.34, 0);
      part(box(0.5, 1.7, 0.55), 0xA8916A, 0, 0.85, 1.0, 0, false); part(box(0.62, 0.5, 0.62), 0xB89E74, 0, 1.95, 0); break;
    case 'LA HABANA': // El Morro
      part(box(2.2, 0.55, 1.3), 0xD8C49A, 0, 0.28, 0); for (const x of [-0.95, 0.95]) part(box(0.35, 0.75, 0.35), 0xCDB78A, x, 0.38, 0.55);
      part(cyl(0.22, 0.28, 1.8), 0xF1E6CC, 0.55, 1.45, -0.2); part(cyl(0.2, 0.2, 0.28), 0xFFF2A0, 0.55, 2.49, -0.2); part(cone(0.26, 0.3), 0x6E5A44, 0.55, 2.78, -0.2); break;
    case 'MAURITANIA': // Chinguetti minaret
      part(box(1.8, 0.4, 1.2), 0xC9A06A, 0, 0.2, 0); part(box(0.55, 2.2, 0.55), 0xC79A62, 0.4, 1.3, 0);
      for (const [x, z] of [[-.2, -.2], [.2, -.2], [-.2, .2], [.2, .2]]) part(cone(0.07, 0.3, 6), 0xE9C98A, 0.4 + x, 2.55, z); break;
    case 'TOMBUCTÚ': // mud mosque tower
      part(box(2.0, 0.5, 1.4), 0xB98A55, 0, 0.25, 0); part(cyl(0.3, 0.62, 2.0, 4), 0xB0804C, 0.3, 1.5, 0, Math.PI / 4);
      for (let i = 0; i < 4; i++) part(box(0.9, 0.05, 0.05), 0x6E4A2A, 0.3, 0.9 + i * 0.4, 0, 0, false); break;
    case 'JARTUM': // Nubian pyramids
      [[-0.7, 0.45, 1.7], [0.1, 0.38, 1.35], [0.8, 0.3, 1.05]].forEach(([x, r, h]) => part(cone(r, h, 4), 0xA9714A, x, h / 2, 0, Math.PI / 4)); break;
    case 'ARABIA': // desert fort
      part(box(1.8, 0.7, 1.8), 0xC9A06A, 0, 0.35, 0);
      for (const [x, z] of [[-.9, -.9], [.9, -.9], [-.9, .9], [.9, .9]]) { part(cyl(0.26, 0.3, 1.1), 0xBE945E, x, 0.55, z); part(cone(0.3, 0.3), 0xBE945E, x, 1.25, z); } break;
    case 'OMÁN': // tall glass tower (like Dubai's)
      [[0.42, 1.0], [0.32, 1.0], [0.24, 1.0], [0.16, 0.8], [0.09, 0.8]].reduce((y, [r, h]) => { part(cyl(r * 0.85, r, h, 6), 0xBFD7EA, 0, y + h / 2, 0); return y + h; }, 0);
      part(cone(0.06, 0.9, 6), 0xDDE9F2, 0, 5.05, 0); break;
    case 'MUMBAI': // Gateway of India
      for (const x of [-0.75, 0.75]) part(box(0.55, 1.6, 0.7), 0xD9B36A, x, 0.8, 0);
      part(box(2.1, 0.55, 0.75), 0xD9B36A, 0, 1.85, 0); for (const x of [-0.8, 0, 0.8]) part(new THREE.SphereGeometry(0.2, 12, 8, 0, 6.3, 0, 1.6), 0xE6C485, x, 2.12, 0); break;
    case 'MYANMAR': // golden stupa
      part(cyl(1.0, 1.15, 0.35), GOLD, 0, 0.18, 0); part(cyl(0.7, 0.85, 0.3), GOLD, 0, 0.5, 0);
      const bell = part(new THREE.SphereGeometry(0.62, 20, 14), GOLD, 0, 1.0, 0); bell.scale.y = 0.9; part(cone(0.32, 1.6), GOLD, 0, 2.2, 0); break;
    case 'LAOS': // temple with layered red roofs
      part(box(1.6, 0.6, 1.0), 0xF2E6CC, 0, 0.3, 0); [[1.0, 0.5], [0.75, 0.45], [0.5, 0.4]].reduce((y, [r, h]) => { part(cone(r * 1.2, h, 4), 0xC2392F, 0, y + h / 2, 0, Math.PI / 4); return y + h * 0.7; }, 0.6);
      part(cone(0.06, 0.4, 6), GOLD, 0, 1.75, 0); break;
    case 'FILIPINAS': // Chocolate Hills
      [[-0.8, 0.5], [0, 0.65], [0.8, 0.45], [-0.3, 0.4], [0.45, 0.5]].forEach(([x, r], i) => { const m = part(new THREE.SphereGeometry(r, 14, 10), i % 2 ? 0x8C5A33 : 0x9C6A3C, x, r * 0.3, (i % 3 - 1) * 0.5); m.scale.y = 0.75; }); break;
    case 'HAWÁI': // volcano with lava
      part(cone(1.3, 1.6), 0x5A4636, 0, 0.8, 0); part(cyl(0.3, 0.3, 0.12), 0xFF6A1E, 0, 1.55, 0, 0, false);
      for (let i = 0; i < 3; i++) part(new THREE.SphereGeometry(0.22 + i * 0.07, 10, 8), 0xC9CCD6, 0.1 * i, 1.85 + i * 0.32, 0, 0, false); break;
    case 'PUERTO VALLARTA': // Los Arcos rocks
      part(new THREE.DodecahedronGeometry(0.55), 0x8A7D6E, -0.65, 0.55, 0); part(new THREE.DodecahedronGeometry(0.5), 0x8A7D6E, 0.65, 0.5, 0);
      part(box(1.7, 0.4, 0.6), 0x8A7D6E, 0, 1.2, 0); part(cone(0.35, 0.6), 0x2FB35A, 0.6, 1.6, 0); break;
    default: return null;
  }
  return g;
}
for (const [km, name] of CITIES) {
  const g = makeMonument(name); if (!g) continue;
  const lon = lonOf(km) + 0.12, gp = groundPose(LAT + ROAD_W + 0.24, lon, R);
  g.position.copy(gp.pos); g.quaternion.copy(gp.q); g.rotateY(-0.6); globe.add(g); MONUMENTS.push({ g, pos: gp.pos });
}
const MON_UNIT = ROAD_W * Math.PI / 180 * R * 0.16;

// 👻 "where would I be if all my comments counted": ONE ghost, for the runner you are looking at
let dream = null;
const dreamMat = new THREE.MeshBasicMaterial({ color: 0xA8ECFF, transparent: true, opacity: 0.55, depthWrite: false });
const ringMat = new THREE.MeshBasicMaterial({ color: 0x6FE3FF, transparent: true, opacity: 0.7, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
const dreamKm = (r) => kmNow(r) + tankLeft(r) / 60 * RUN_KM;
function clearDream() {
  if (!dream) return;
  if (dream.userData.label) dream.userData.label.element.remove();   // the label is HTML: take it off the page too
  globe.remove(dream); dream = null;
  document.getElementById('vDream').textContent = '👻 ¿DÓNDE IRÍA YO?';
}
function showDream(r) {
  clearDream();
  if (tankLeft(r) <= 0) { toast('🚶 Ya corriste todas tus horas: ¡comenta para cargar el tanque!', 4000); return; }
  const g = makeRunner({ ...r, pos: 999 });               // same chibi, then turned into a ghost
  g.traverse((m) => { if (!m.isMesh) return; if (m.material && m.material.side === THREE.BackSide) m.visible = false; else m.material = dreamMat; });
  if (g.userData.mini) { g.remove(g.userData.mini); g.userData.mini = null; }
  if (g.userData.puffs) { g.userData.puffs.forEach((m) => g.remove(m)); g.userData.puffs = null; }
  const ring = new THREE.Mesh(new THREE.RingGeometry(1.0, 1.5, 32), ringMat); ring.rotation.x = -Math.PI / 2; ring.position.y = 0.05; g.add(ring);
  g.userData.ring = ring; g.userData.dream = true; g.userData.running = true; g.userData.cap = 4;
  const km = dreamKm(r);
  const d = document.createElement('div'); d.className = 'lbl dreamtag';
  d.innerHTML = `👻 Aquí irías, @${r.user}<br><b>${fmt(km)} km · ${placeAt(km)}</b><br><small>en ${fmtLeft(tankLeft(r))} corriendo, si nadie te para</small>`;
  const o = new CSS2DObject(d); o.position.set(0, 3.6, 0); g.add(o); g.userData.label = o;
  g.userData.r = r; placeRunner(g, km); dream = g;
  document.getElementById('vDream').textContent = '◀ VOLVER A MI CORREDOR';
  flyTo(g.position, 0.35);
}
document.getElementById('vDream').onclick = () => {
  if (dream) { clearDream(); if (selected) flyTo(selected.position); return; }
  if (!me) { toast('🔒 Primero verifícate: busca tu @ y toca «SOY YO»', 4500); document.getElementById('q').focus(); return; }
  if (!RUN.some((r) => r.user === me)) { toast('⏳ Tu corredor aparece en unos minutos: vuelve a intentarlo', 4000); return; }
  select(me); showDream(RUN.find((r) => r.user === me));
};

// fans + ghosts follow the camera size like the runners do (small up close, visible dots from far away)
const M4 = new THREE.Matrix4(), S3 = new THREE.Vector3(), P3 = new THREE.Vector3();
function updateCrowds(t) {
  const close = camera.position.length() - R < 2.5 && !live; fanBody.visible = fanHead.visible = close; // from far away they were just blurry dots
  if (!close) return;
  const set = (mesh, i, base, q, up, k, lift) => { P3.copy(base).addScaledVector(up, lift); S3.setScalar(k); M4.compose(P3, q, S3); mesh.setMatrixAt(i, M4); };
  FANS.forEach((f, i) => { const k = THREE.MathUtils.clamp(camera.position.distanceTo(f.pos) * 0.2, 0.004, 1.3) * 0.085;
    const hop = Math.max(0, Math.sin(t * 5 + f.phase)) * 0.5 * k;   // jumping and cheering
    set(fanBody, i, f.pos, f.q, f.up, k, 0.75 * k + hop); set(fanHead, i, f.pos, f.q, f.up, k, 1.85 * k + hop); });
  fanBody.instanceMatrix.needsUpdate = fanHead.instanceMatrix.needsUpdate = true;
}
const packSign = (() => { const d = document.createElement('div'); d.className = 'lbl packsign';
  const o = new CSS2DObject(d); o.position.copy(toVec(LAT + 2.6, START_LON + 0.9, R * 1.01)); globe.add(o); return o; })();
function updatePackSign() { const n = RUN.filter((r) => r.km < 400).length;
  packSign.element.innerHTML = `👥 ${n} corredores aquí<br><small>acércate para verlos</small>`; }
updatePackSign();
// someone verified who is not in the count yet: put them on the globe right away, at km 0 in CDMX
function addNewRunner(user, since) {
  if (RUN.some((r) => r.user === user)) return;
  const r = { pos: RUN.length + 1, user, comments: 0, km: 0, last: 0, prev: null, fresh: true, since: since || new Date().toISOString() };
  r.km = kmNow(r);
  RUN.push(r); rerank(); runners.push(makeRunner(r)); renderBoard();
  document.getElementById('sub').innerHTML = subTxt();
}
// gray runner for someone who is not in the race yet
const ghost = makeRunner({ user: '?', km: 0, pos: 0, last: 0 }, true); ghost.visible = false;
{ const d = document.createElement('div'); d.className = 'lbl ghost'; d.textContent = 'ESTE PODRÍAS SER TÚ';
  const o = new CSS2DObject(d); o.position.set(0, 3.2, 0); ghost.add(o); ghost.userData.label = o; }
function addLabel(g, cls) {
  if (g.userData.label) { g.userData.label.element.className = 'lbl ' + cls; return; }
  const d = document.createElement('div'); d.className = 'lbl ' + cls; d.textContent = '@' + g.userData.r.user + ' · ' + fmtKm(kmNow(g.userData.r));
  const o = new CSS2DObject(d); o.position.set(0, 3.2, 0); g.add(o); g.userData.label = o;
}

// ---------------------------------------------------------------- cámara: volar hacia un punto
let flight = null;
let focused = false;
// camera "up" follows the ground under it, so the horizon stays level and you can never go below the ground
const Y = new THREE.Vector3(0, 1, 0);
function setCamUp(v) {
  camera.up.copy(v);
  if (controls._quat) { controls._quat.setFromUnitVectors(camera.up, Y); controls._quatInverse.copy(controls._quat).invert(); }
}
function flyTo(target, near = 0.35, side = 0.25) {
  if (typeof FIN !== 'undefined' && FIN.on) faroInOff();
  // TV shot: behind the runner (west, where they come from), a bit above and to the side, looking down the road
  const up = target.clone().normalize(), north = Y.clone().addScaledVector(up, -up.y).normalize();
  const east = Y.clone().cross(up).normalize();
  const off = up.clone().multiplyScalar(0.42).addScaledVector(east, -0.85).addScaledVector(north, -side).normalize();
  const look = target.clone().addScaledVector(east, near * 0.35);
  flight = { from: camera.position.clone(), to: look.clone().addScaledVector(off, near), tFrom: controls.target.clone(), tTo: look, t: 0, upFrom: camera.up.clone(), upTo: up };
  controls.autoRotate = false; focused = true; controls.enablePan = true; controls.minDistance = 0.02; controls.maxPolarAngle = Math.PI * 0.47;
}
function flyHome() {
  flight = { from: camera.position.clone(), to: camera.position.clone().normalize().multiplyScalar(homeDist()), tFrom: controls.target.clone(), tTo: new THREE.Vector3(), t: 0 };
  focused = false; controls.enablePan = false; controls.minDistance = 11.2; controls.maxPolarAngle = Math.PI; flight.upFrom = camera.up.clone(); flight.upTo = Y.clone();
}
const startDir = toVec(LAT + 8, lonOf(RUN[0].km) - 25, 1).normalize();
// distance at which the whole globe fits the screen (on a vertical phone the width is what limits it)
const homeDist = () => { const hf = Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * Math.min(1, camera.aspect)); return Math.max(26, R * 1.25 / Math.sin(hf)); };
controls.maxDistance = 120;
camera.position.copy(startDir.multiplyScalar(homeDist()));

// ---------------------------------------------------------------- UI
// movement vs. before the latest video
const move = (r) => r.prev == null ? { cls: 'nwc', txt: 'NUEVO', long: '¡Nuevo en la clasificación!' }
  : r.prev > r.pos ? { cls: 'upc', txt: '▲' + (r.prev - r.pos), long: `▲ Subió ${r.prev - r.pos} (#${r.prev} → #${r.pos})` }
  : r.prev < r.pos ? { cls: 'dnc', txt: '▼' + (r.pos - r.prev), long: `▼ Bajó ${r.pos - r.prev} (#${r.prev} → #${r.pos})` }
  : { cls: 'eqc', txt: '=', long: `Se mantiene en #${r.pos}` };
// medals: the first 3 to reach each place (computed and kept by make_data.py)
const MEDAL = ['🥇', '🥈', '🥉'], MEDAL_TXT = ['Primer lugar', 'Segundo lugar', 'Tercer lugar'];
const MEDALS = window.LGV.medals || {};
const medalsOf = (user) => Object.entries(MEDALS).flatMap(([p, us]) => (us.indexOf(user) >= 0 ? [[us.indexOf(user), p]] : [])).sort((a, b) => a[0] - b[0]);
// who to catch next: the runner just above; on equal comments, one more passes them
const rivalOf = (r) => (r.pos === 1 ? null : { a: RUN[r.pos - 2], gap: RUN[r.pos - 2].km - r.km });
const rivalText = (r) => { const v = rivalOf(r); if (!v) return 'Vas en primer lugar. ¡Que no se te vacíe el tanque!';
  return `<b>@${v.a.user}</b> (#${v.a.pos}) va <b>${fmt(Math.max(1, Math.round(v.gap)))} km</b> adelante` +
    (isRunning(v.a) ? ' y va corriendo.' : ' y va caminando: ¡alcánzalo!') + ' Cada comentario = 1 hora más corriendo.'; };

const list = document.getElementById('list');
let boardMode = 'top';
function renderBoard() {
  list.innerHTML = '';
  if (boardMode === 'pais') { renderCountries(); return; }
  const rows = boardMode === 'top' ? RUN.slice(0, 10)
    : [...RUN].sort((a, b) => b.last - a.last || a.pos - b.pos).slice(0, 10); // who ran the most with the latest video
  rows.forEach((r) => {
    const m = move(r), li = document.createElement('li'); li.dataset.user = r.user;
    li.dataset.live = boardMode === 'top' ? '1' : '';
    li.innerHTML = `<span class="p">#${r.pos}</span><span class="u">${flagOf(ccOf(r.user)) ? flagOf(ccOf(r.user)) + ' ' : ''}@${r.user}</span>` +
      (boardMode === 'top' ? `<span class="k">${fmt(r.km)} km</span>` : `<span class="k">+${fmt(r.last)} h</span>`) +
      `<span class="m ${m.cls}">${m.txt}</span>`;
    li.classList.toggle('sel', selected && selected.userData.r.user === r.user);
    li.onclick = () => { stopTour(); select(r.user); setMode('run'); updateWatch(); }; list.appendChild(li);   // straight down to watch them run
  });
}
{ const bm = document.getElementById('bMore'), bd = document.getElementById('board');   // 📱 top 3 ⇄ the whole list
  bm.onclick = (e) => { e.stopPropagation(); const o = bd.classList.toggle('open'); bm.textContent = o ? '▴ VER MENOS' : '▾ VER MÁS'; if (!o) bd.scrollTop = 0; }; }
document.querySelectorAll('#tabs button').forEach((b) => (b.onclick = () => {
  boardMode = b.dataset.m; document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('on', x === b)); renderBoard(); }));
let selected = null;
renderBoard();
function select(user) {
  if (window.__nocheAuto) { window.__nocheAuto = 0; document.getElementById('noche').style.display = 'none'; }   // 👻 watching a runner: the space announcement goes away
  if (live) { const gg = runners.find((x) => x.userData.r.user.toLowerCase() === user.toLowerCase().replace(/^@/, '')); if (gg) { live.g = gg; live.cut = true; } }
  const g = runners.find((g) => g.userData.r.user.toLowerCase() === user.toLowerCase().replace(/^@/, ''));
  if (!g) return false;
  dressUp(g);                                                          // the full outfit for whoever you look at
  if (selected && selected !== g) { const r0 = selected.userData.r; if (r0.pos > 3) { selected.remove(selected.userData.label); selected.userData.label = null; } else addLabel(selected, r0.pos === 1 ? 'lead' : ''); }
  selected = g; addLabel(g, 'me');
  const r = g.userData.r, lap = Math.floor(r.km / LAP) + 1, pct = (r.km % LAP) / LAP * 100;
  document.getElementById('cpos').textContent = '#' + r.pos + (r.pos === 1 ? ' · primer lugar' : '');
  document.getElementById('cwho').textContent = (flagOf(ccOf(r.user)) ? flagOf(ccOf(r.user)) + ' ' : '') + '@' + r.user;
  document.getElementById('ckm').textContent = fmt(r.km) + ' km';
  document.getElementById('ccom').textContent = fmt(r.comments);
  document.getElementById('cplace').textContent = placeAt(r.km);
  { const k = r.km % LAP, p = PLACES.find((q) => q[0] > k) || [LAP, 'CDMX']; document.getElementById('cnext').textContent = `${p[1]} · ${fmt(p[0] - k)} km`; }
  document.getElementById('cbar').style.width = Math.max(1, pct) + '%';
  document.getElementById('clap').textContent = 'Vuelta ' + lap;
  document.getElementById('cpct').textContent = pct.toFixed(1) + '% de 40.000 km';
  const st = document.getElementById('cstate');
  st.textContent = stateTxt(r);
  st.style.background = sprintNow(r) ? '#FFB36B' : isRunning(r) && energyNow(r) ? '#FFE36B' : isRunning(r) ? '#7CFF6A' : '#C9D3E6';
  sprintBtn(r); renderCans(r); renderCheer(r); renderReact(r);
  document.getElementById('careerBtn').textContent = me === r.user ? '📈 MI CARRERA' : '📈 SU CARRERA';
  const m = move(r), mv = document.getElementById('cmove');
  mv.textContent = m.txt === '=' ? '= IGUAL' : m.txt; mv.style.background = { upc: '#7CFF6A', dnc: '#FF8A8A', nwc: '#FFD23F', eqc: '#C9D3E6' }[m.cls];
  document.getElementById('crival').innerHTML = rivalText(r) + `<br><small>${fantLine(r)}</small>` + commLine(r) + (typeof giftLine === 'function' ? giftLine(r) + heroLine(r) : '');
  const md = medalsOf(r.user);
  const kd = (window.LGV.kings || []).filter((q) => q[1] === r.user).length;
  document.getElementById('cmedals').innerHTML = (kd ? `<span title="Días que corrió más km que nadie">👑 Rey del día ×${kd}</span>` : '') + extraMedals(r) + (RM[r.user.toLowerCase()] ? `<span title="Rachas de 7 días seguidos recargando">🔥 Racha ×${RM[r.user.toLowerCase()]}</span>` : '') + (md.length ? md.map(([i, p]) => `<span class="podb" data-pod="${escH(p)}" title="${MEDAL_TXT[i]} en llegar a ${p} · toca para ver el podio">${MEDAL[i]} ${p}</span>`).join('') : '<em>Llega primero a un lugar y gana tu medalla</em>');
  document.querySelectorAll('#cmedals [data-pod]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); podiumPhoto(b.dataset.pod); }));
  hideGhost(); clearDream();
  document.getElementById("cmine").style.display = me === r.user ? "block" : "none";
  document.getElementById("iam").style.display = ONLINE && !(me && localStorage.getItem("lgv_token")) && me !== r.user ? "block" : "none";   // already verified: no "SOY YO" on other runners
  document.getElementById('card').style.display = 'block';
  document.querySelectorAll('#board li').forEach((li) => li.classList.toggle('sel', li.dataset.user === r.user));
  flyTo(g.position);
  return true;
}
setInterval(() => {
  rerank();
  for (const g of runners) if (g.userData.mini) { const id = g.userData.rideId, v = id && GP_VEH.find((q) => q.id === id);   // 🚲 the vehicle they ride now
    g.userData.mini.element.textContent = (v ? v.e + ' @' : isRunning(g.userData.r) ? '🏃 @' : '🚶 @') + g.userData.r.user; }
  for (const g of runners) { const r = g.userData.r; if (!live && !replay) { placeRunner(g); g.userData.running = isRunning(r); }
    const lbl = g.userData.label;
    if (lbl) lbl.element.textContent = '@' + r.user + ' · ' + fmt(r.km) + ' km';
    if (r.pos <= 3 && !lbl) addLabel(g, r.pos === 1 ? 'lead' : '');
    else if (lbl && r.pos > 3 && g !== selected) { g.remove(lbl); g.userData.label = null; }
    else if (lbl && g !== selected) lbl.element.className = 'lbl ' + (r.pos === 1 ? 'lead' : ''); }
  renderBoard(); updatePackSign();
  if (selected) { const r = selected.userData.r, st = document.getElementById('cstate');
    document.getElementById('ckm').textContent = fmt(r.km) + ' km';
    document.getElementById('cpos').textContent = '#' + r.pos + (r.pos === 1 ? ' · primer lugar' : '');
    st.textContent = stateTxt(r); st.style.background = sprintNow(r) ? '#FFB36B' : isRunning(r) && energyNow(r) ? '#FFE36B' : isRunning(r) ? '#7CFF6A' : '#C9D3E6'; sprintBtn(r); renderCans(r);
    document.getElementById('crival').innerHTML = rivalText(r) + `<br><small>${fantLine(r)}</small>` + commLine(r) + (typeof giftLine === 'function' ? giftLine(r) + heroLine(r) : ''); }
  sprintNews();
}, 60000);
function stateTxt(r) {
  const sp = sprintNow(r);
  if (sp) return `🚀 SPRINT · 120 km/h · ${Math.max(1, Math.round(sp[1] - nowMin()))} min`;
  const en = isRunning(r) && energyNow(r);
  if (en && isConvoy(en[2])) return `🚌 PELOTÓN · ${enKmh(en)} km/h`;
  if (en) return `⚡ ENERGIZADO · ${enKmh(en)} km/h · ${Math.max(1, Math.round(en[1] - nowMin()))} min`;
  const fz = frozenAt(r); if (fz) return `👻 ATRAPADO · 0 km/h · ${fmtLeft(fz[1] - nowMin())}`;
  return isRunning(r) ? `CORRIENDO · le quedan ${fmtLeft(tankLeft(r))}` : 'CAMINANDO · 10 km/h';
}
// 🚀 the sprint button, on your own runner's card
function sprintBtn(r) {
  const b = document.getElementById('sprintBtn'); if (!b) return;
  const mine = me && RUN.find((x) => x.user === me);                  // verified: the sprint is always YOUR runner's, on every card
  b.style.display = 'block';
  if (!mine) { b.disabled = false; b.textContent = `🚀 SPRINT · quema ${sprintCost()} h → 1 h a 120 km/h`; return; }
  const tag = mine === r ? '🚀 SPRINT' : `🚀 MI SPRINT (@${me})`;
  const sp = sprintNow(mine), left = tankLeft(mine) / 60;
  const cost = sprintCost();
  b.disabled = !!sp || sprintUsed(mine) || left < cost || !!frozenAt(mine);
  b.textContent = sp ? `🚀 EN SPRINT · quedan ${Math.max(1, Math.round(sp[1] - nowMin()))} min`
    : frozenAt(mine) ? '👻 Congelado por el Fantasma'
    : sprintUsed(mine) ? (nocheOn() ? '🚀 Ya usaste tus 2 sprints de la noche' : '🚀 Sprint de hoy ya usado · mañana otro')
    : left < cost ? `${tag} · te faltan ${Math.ceil(cost - left)} h de tanque`
    : `${tag}${nocheOn() ? ' 👻 MITAD' : ''} · quema ${cost} h → 1 h a 120 km/h`;
}
async function doSprint() {
  if (!me || !token) { toast('🔒 Para usar el 🚀 SPRINT primero verifica que este corredor eres tú', 4500); document.getElementById('iam').click(); return; }
  const r = RUN.find((x) => x.user === me); if (!r) return toast('🔒 Primero verifica tu @', 3000);
  if (frozenAt(r)) return toast('👻 El Fantasma te tiene congelado: el sprint vuelve cuando te suelte', 4000);
  const left = tankLeft(r) / 60;
  const cost = sprintCost();
  if (left < cost) return toast(`🚀 Necesitas ${cost} h en el tanque (tienes ${Math.floor(left)} h)`, 4000);
  if (!confirm(`🚀 ¿Quemar ${cost} horas de tu tanque para correr 1 hora a ${SPRINT_KMH} km/h?\n\nTe quedarán ${fmtLeft((left - cost) * 60)} en el tanque. ${nocheOn() ? '👻 Esta noche: 2 sprints a mitad de precio.' : 'Solo puedes usar 1 sprint al día.'}`)) return;
  const b = document.getElementById('sprintBtn'); b.disabled = true; b.textContent = '🚀 Encendiendo…';
  try { await rpc('lgv_sprint', { p_token: token }); }
  catch (e) { toast('🚀 ' + (/schema cache/.test(e.message) ? 'El sprint se activa muy pronto' : e.message), 4500); sprintBtn(r); return; }
  const t = nowMin(); sprintLocal(r, t, cost); pendAdd({ k: 's', u: r.user, t, cost });   // on the globe right away (the bot makes it official within 10 min)
  sprintNews.seen.add(r.user + '|' + Math.round(t));
  toast(`🚀 ¡SPRINT! Quemaste ${cost} horas: 1 hora a ${SPRINT_KMH} km/h`, 5000);
  select(r.user);
}
function sprintLocal(r, t, cost) {
  const segs = r.segs; if (!segs || !segs.length) return; const last = segs[segs.length - 1];
  last[1] -= (cost - 1) * 60; const a = last[0], e = last[1]; segs.pop();
  if (t > a) segs.push([a, t]); segs.push([t, t + 60, 3]); if (e > t + 60) segs.push([t + 60, e]);
}
// ⏳ what you just used (sprint, can, bonus) lives only on this page until the bot makes it official (every ~10 min).
// It's kept in the browser so a data refresh, closing the app or a reload doesn't wipe it off your runner meanwhile.
const PEND_KEY = 'lgv_pend';
const pendList = () => { try { return JSON.parse(localStorage.getItem(PEND_KEY) || '[]'); } catch (e) { return []; } };
const botAt = () => { const t = Date.parse(window.LGV.updated || ''); return isNaN(t) ? 0 : t / 60000; };
function pendAdd(p) { const L = pendList(); L.push({ ...p, at: nowMin() }); try { localStorage.setItem(PEND_KEY, JSON.stringify(L.slice(-30))); } catch (e) {} }
function pendApply() {   // after new data: put back what the bot hasn't counted yet; forget what it already has (or anything over 40 min old)
  const keep = pendList().filter((p) => nowMin() - p.at < 40 && botAt() < p.at + 2);
  try { localStorage.setItem(PEND_KEY, JSON.stringify(keep)); } catch (e) {}
  for (const p of keep) { const r = RUN.find((x) => x.user === p.u); if (!r || !r.segs) continue;
    if (p.k === 's' && !sprintNow(r, p.t + 0.5)) sprintLocal(r, p.t, p.cost);
    if (p.k === 'b' && !(r.segs.some((g) => g[2] >= p.x && g[0] <= p.a + 0.5 && g[1] >= p.b - 0.5))) applyBoostLocal(r, p.a, p.b, p.x); }
}
// 🚀 news: who is sprinting right now (once per sprint)
function sprintNews(show) {
  if (!show) { const now = RUN.map((r) => [r, sprintNow(r)]).filter(([r, g]) => g && !sprintNews.seen.has(r.user + '|' + Math.round(g[0])));
    now.forEach(([r, g]) => sprintNews.seen.add(r.user + '|' + Math.round(g[0])));
    if (!now.length || Date.now() - (sprintNews.last || 0) < 15 * 60000) return;
    sprintNews.last = Date.now(); aviso(6, 'card', () => sprintNews(true), { ttl: 90000 }); return; }
  if (!RUN.some((r) => sprintNow(r))) return;
  // a card you can tap: each sprinter with their place and the minutes left, and a button to go watch them run
  const all = RUN.map((r) => [r, sprintNow(r)]).filter(([, g]) => g).sort((a, b) => a[0].pos - b[0].pos);
  let box = G('sprintNews'); if (!box) { box = document.createElement('div'); box.id = 'sprintNews'; box.className = 'chip'; document.body.appendChild(box); }
  const left = (g) => Math.max(1, Math.round(g[1] - nowMin()));
  box.innerHTML = `<span class="sx">✕</span><div class="sh">🚀 SPRINT EN VIVO · ${all.length === 1 ? '1 corredor' : all.length + ' corredores'} a ${SPRINT_KMH} km/h</div>
    <p>${all.length === 1 ? `Quemó ${SPRINT_H} horas de su tanque para ir 3 veces más rápido.` : `Quemaron ${SPRINT_H} horas de su tanque para ir 3 veces más rápido.`} ¡Míralos pasar a todos!</p>
    <div class="sl">${all.slice(0, 5).map(([r, g]) => `<button data-sp="${r.user}"><b>#${r.pos}</b> @${r.user}<small>quedan ${left(g)} min</small><i>👀 VER</i></button>`).join('')}</div>
    ${all.length > 5 ? `<p class="small">y ${all.length - 5} más…</p>` : ''}`;
  box.style.display = 'block';
  box.querySelector('.sx').onclick = () => (box.style.display = 'none');
  box.querySelectorAll('[data-sp]').forEach((b) => (b.onclick = () => { box.style.display = 'none'; select(b.dataset.sp); setMode('run'); }));
  clearTimeout(sprintNews.t); sprintNews.t = setTimeout(() => (box.style.display = 'none'), 15000);
}
sprintNews.seen = new Set();
if (location.hash === '#sprintdemo') window.__sprint = () => { RUN.slice(0, 7).forEach((r) => { const t = nowMin(); r.segs = (r.segs || []).concat([[t - 5, t + 40 + r.pos, 3]]); }); sprintNews(); };   // (to try the card)
setTimeout(sprintNews, 9000);
// ⚡ ENERGIZADO (latas y tramo turbo): 60 km/h instead of 40 while running, without using hours. Stretches [s, e, 1.5].
const ENERGY_X = 1.5;
const energyNow = (r, t = nowMin()) => { if (!r.segs) return null; const i = r.segs.findIndex((g) => g[2] && g[2] < 3 && t >= g[0] && t < g[1]);
  if (i < 0) return null; const x = r.segs[i][2]; return joinAt(r, i, (g) => g[2] === x); };
function applyBoostLocal(r, a, b, x = ENERGY_X) {          // the same as energize() in ig_sync.py, in minutes
  if (!r.segs) return; const out = [];
  for (const g of r.segs) { if (g[2] === 0) { out.push(g); continue; } const [s0, e0] = g, gx = g[2] || 1, lo = Math.max(s0, a), hi = Math.min(e0, b);
    if (lo >= hi) { out.push(g); continue; }
    const keep = (p, q) => (gx === 1 ? [p, q] : [p, q, gx]);
    if (lo > s0) out.push(keep(s0, lo)); out.push([lo, hi, Math.max(gx, x)]); if (e0 > hi) out.push(keep(hi, e0)); }
  r.segs = out;
}
var EN = null;                                             // my energy: cans saved, cans and stretches today, energized until…
async function loadEN() {
  if (!ONLINE || !token) { EN = null; return; }
  try { EN = await rpc('lgv_energy', { p_token: token }); if (!EN || !EN.ok) EN = null; } catch (e) { EN = null; }
  if (selected) renderCans(selected.userData.r);
}
setTimeout(loadEN, 2500); setInterval(loadEN, 90e3);
// the cans row on your own card
function renderCans(r) {
  const el = document.getElementById('cansRow'); if (!el) return;
  if (!me || me !== r.user) { el.style.display = 'none'; return; }
  el.style.display = 'block';
  if (!EN) { el.innerHTML = '<div class="cr">⚡ Latas y tramo turbo <small>se activan muy pronto</small></div>'; return; }
  const n = Math.max(0, EN.cans), on = energyNow(r);
  el.innerHTML = `<div class="cr"><span>⚡ LATAS</span><span class="cans">${'<i class="on">⚡</i>'.repeat(Math.min(3, n))}${'<i>⚡</i>'.repeat(Math.max(0, 3 - n))}</span></div>
    <button id="canUse" class="ebtn" ${n && !on ? '' : 'disabled'}>${on ? `⚡ ENERGIZADO · ${Math.max(1, Math.round(on[1] - nowMin()))} min` : n ? `⚡ TOMAR LATA · 30 min a ${canKmh()} km/h` : '⚡ Junta latas viendo correr a tu corredor'}</button>
    <div class="cs">🏃 Tramos turbo hoy: ${Math.min(EN.tramos_max || 3, EN.tramos_today)}/${EN.tramos_max || 3} · ${EN.noche ? '👻 latas SIN LÍMITE esta noche' : `latas hoy: ${Math.min(3, EN.cans_today)}/3`}</div>`;
  document.getElementById('canUse').onclick = (e) => { e.stopPropagation(); useCan(); };
}
async function useCan() {
  const r = RUN.find((x) => x.user === me); if (!r || !token) return;
  if (!isRunning(r)) return toast('🚶 Vas caminando: la lata solo sirve con horas en el tanque. ¡Comenta para llenarlo!', 5000);
  try { const j = await rpc('lgv_can_use', { p_token: token }), x = allNight(j.start / 60) ? NOCHE_X.lata : ENERGY_X;
    applyBoostLocal(r, j.start / 60, j.end / 60, x); pendAdd({ k: 'b', u: r.user, a: j.start / 60, b: j.end / 60, x, what: 'lata' }); }
  catch (e) { return toast('⚡ ' + (/schema cache/.test(e.message) ? 'Las latas se activan muy pronto' : e.message), 4500); }
  toast(`⚡ ¡Glup! 30 minutos a ${canKmh()} km/h`, 4500); await loadEN(); select(r.user);
}
// 🥫 while you watch YOUR runner on foot, a can shows up on the track every few minutes: tap it to keep it
const canDrop = { next: 0, until: 0 };
setInterval(() => {
  const el = document.getElementById('canDrop'), mine = selected && me && token && selected.userData.r.user === me && mode === 'run' && !TR.on;
  const now = Date.now();
  if (!mine || !EN || (!EN.noche && (EN.cans_today >= 3 || EN.cans >= 3))) { el.style.display = 'none'; canDrop.next = 0; return; }
  if (!canDrop.next) canDrop.next = now + 45e3;              // the first one after ~45 s of watching
  if (el.style.display === 'block' && now > canDrop.until) { el.style.display = 'none'; canDrop.next = now + (120 + Math.random() * 120) * 1e3; }
  if (el.style.display !== 'block' && now > canDrop.next) {
    el.style.left = (18 + Math.random() * 54) + 'vw'; el.style.top = (34 + Math.random() * 22) + 'vh';
    el.style.display = 'block'; canDrop.until = now + 12e3; }
}, 1000);
document.getElementById('canDrop').onclick = async () => {
  const el = document.getElementById('canDrop'); el.style.display = 'none'; canDrop.next = Date.now() + (150 + Math.random() * 120) * 1e3;
  try { const j = await rpc('lgv_can_grab', { p_token: token }); toast(`⚡ ¡Lata guardada! Tienes ${j.cans}/3 · tómatela desde tu ficha`, 4500); }
  catch (e) { toast('⚡ ' + (/schema cache/.test(e.message) ? 'Las latas se activan muy pronto' : e.message), 4000); }
  loadEN();
};
// 🛣️ CARRILES Y BOOSTS · LA NOCHE DEL FANTASMA: while you watch YOUR runner on foot during the night you steer them across
// the 5 lanes like in the tramo turbo (swipe ↔ or the arrows / A D; tap or space = jump over the 🧊 ice) and grab the ⚡ boosts on the track. Each one lasts only 20 s,
// and grabbing them one after another climbs the streak: 70 → 80 → 90 → 100 → 120 km/h. Miss one (wrong lane) or step on
// 🧊 ice and the streak starts again. A ⭐ star jumps straight to 120. The Fantasma moves into your lane when it gets close.
// Official: each grab asks lgv_noche_boost (the server sets the level and a 20 s window; the bot counts it like a can).
const LB_X = [0, 1.75, 2, 2.25, 2.5, 2.99], LB_S = 20, LB_LANES = [-10, -5, 0, 5, 10];
const LB = { on: false, lane: 2, m: 0, items: [], lvl: 0, until: 0, miss: false, walkTold: 0, demo: location.hash === '#nochedemo', ui: null, g: null, p0: null, ghM: null, jy: 0, vy: 0, rot: null };
const LB_GEO = { b: new THREE.OctahedronGeometry(1), g: new THREE.IcosahedronGeometry(1, 0), ice: new THREE.CylinderGeometry(1, 1, 0.08, 18) };
const LB_MAT = { b: new THREE.MeshBasicMaterial({ color: 0xFFE81F }), g: new THREE.MeshBasicMaterial({ color: 0xFFB300 }), ice: new THREE.MeshBasicMaterial({ color: 0xA8E6FF, transparent: true, opacity: 0.85 }) };
function lbUI() {
  if (LB.ui) return LB.ui; const u = document.createElement('div'); u.id = 'lbUI';
  u.innerHTML = '<div id="lbBar"><div class="lbt">⚡ RACHA <b id="lbLvl">0</b> <span id="lbKmh"></span></div><div class="lbm"><i id="lbFill"></i></div><div class="lbl2" id="lbLanes"></div><div class="lbgh" id="lbGh"></div>'
    + `<div class="lbhint">${matchMedia('(pointer: coarse)').matches ? '👆 desliza ↔ carril · toca = saltar 🧊' : '⌨️ ← → carril · espacio = saltar 🧊'}</div></div>`
;
  document.body.appendChild(u);
  const z = document.createElement('div'); z.id = 'lbZoom'; z.innerHTML = '<button id="lbZo" type="button" title="Alejar">🔍➖</button><button id="lbZi" type="button" title="Acercar">🔍➕</button>'; document.body.appendChild(z);
  z.querySelector('#lbZo').onclick = () => lbZoom(1.35); z.querySelector('#lbZi').onclick = () => lbZoom(1 / 1.35);
  return (LB.ui = u);
}
// 🔍 zoom of the chase camera: buttons, mouse wheel, two-finger pinch (1 = close, 4 = far)
function lbZoom(f) { LB.zoom = Math.max(0.7, Math.min(4, (LB.zoom || 1.6) * f)); }
function lbJump() { if (!LB.on || LB.jy > 0.01) return; LB.vy = 9.2; try { SND.hop ? SND.hop() : SND.ui.pop(); } catch (e) {} }
function lbMove(d) { if (!LB.on) return; if (document.body.classList.contains('lookback')) d = -d;   // (looking back the screen is mirrored)
  const n = Math.max(0, Math.min(4, LB.lane - d)); if (n === LB.lane) { try { SND.ui.react(); } catch (e) {} return; }
  LB.lane = n; try { SND.ui.tick ? SND.ui.tick() : SND.ui.react(); } catch (e) {} }
function lbActive() {
  if (!live || mode !== 'run' || !live.g || !live.g.userData.r || live.g === nocheGr || !street.grp.visible || streetBase === null || TR.on) return false;
  if (!allNight() || live.tSim < nowMin() - 0.05 || flight) return false;   // (not while the shot catches up from 20 min ago)
  return LB.demo || (!!token && live.g.userData.r.user === me);
}
function lbOff() { LB.camK = 0; if (LB.on && LB.rot != null) controls.enableRotate = LB.rot; LB.rot = null; LB.jy = LB.vy = 0; if (LB.g) LB.g.userData.jumpH = 0; LB.on = false; if (LB.ui) LB.ui.style.display = 'none'; document.body.classList.remove('lbon');
  for (const it of LB.items) street.grp.remove(it.o); LB.items = [];
  if (LB.g) delete LB.g.userData.laneM; LB.g = null; if (nocheGr) delete nocheGr.userData.laneM; LB.ghM = null; }
function lbItem(km, lane, kind) {
  const o = new THREE.Group(), m = new THREE.Mesh(LB_GEO[kind], LB_MAT[kind]); o.add(m);
  if (kind !== 'ice') { const s = ghSprite(kind === 'g' ? 0xFFC83D : 0xFFF07A, 0.9); s.scale.setScalar(3.2); o.add(s); o.userData.glow = s; }
  else for (let i = 0; i < 4; i++) { const sp = new THREE.Mesh(GH_OCT, LB_MAT.ice); sp.position.set(Math.cos(i * 1.7) * 0.55, 0.15, Math.sin(i * 1.7) * 0.55); sp.scale.set(1.4, 2.4, 1.4); o.add(sp); }
  street.grp.add(o); LB.items.push({ km, lane, kind, o, m });
}
async function lbGrab(it, r) {
  const now = nowMin(), gold = it.kind === 'g';
  if (!LB.demo && !isRunning(r)) { if (Date.now() - LB.walkTold > 20000) { LB.walkTold = Date.now(); toast('🚶 Vas caminando: los boosts solo cuentan con horas en el tanque. ¡Comenta para llenarlo!', 5000); } return; }
  let lvl = gold ? 5 : Math.min(5, (!LB.miss && Date.now() < LB.until + 6000) ? LB.lvl + 1 : 1), a = now, b = now + LB_S / 60;
  if (!LB.demo) {
    try { const j = await rpc('lgv_noche_boost', { p_token: token, p_reset: LB.miss, p_gold: gold }); lvl = j.lvl; a = j.start / 60; b = j.end / 60; }
    catch (e) { if (!/pronto|rápido/.test(e.message)) toast('⚡ ' + (/schema cache|does not exist/.test(e.message) ? 'Los boosts se activan muy pronto' : e.message), 3000); return; }
  }
  LB.miss = false; LB.lvl = lvl; LB.until = Date.now() + LB_S * 1000;
  applyBoostLocal(r, a, b, LB_X[lvl]); if (!LB.demo) pendAdd({ k: 'b', u: r.user, a, b, x: LB_X[lvl], what: 'boost' });
  try { gold ? SND.ui.gold() : SND.ui.pop(); } catch (e) {}
  const el = LB.ui; el.classList.remove('hit'); void el.offsetWidth; el.classList.add('hit');
  lbFloat(gold ? `⭐ ¡ESTRELLA! ${Math.round(40 * LB_X[lvl])} km/h` : `⚡ x${lvl} · ${Math.round(40 * LB_X[lvl])} km/h`, gold ? '#FFC83D' : '#FFE81F');
}
function lbLose(txt) { if (!LB.miss && (LB.lvl > 1 || Date.now() < LB.until)) lbFloat(txt, '#8EE0FF'); LB.miss = true; try { SND.ui.react(); } catch (e) {} }
function lbFloat(t, c) { const d = document.createElement('div'); d.className = 'lbfloat'; d.textContent = t; d.style.color = c; document.body.appendChild(d); setTimeout(() => d.remove(), 1300); }
// 👻 on the track the Fantasma goes after the runner just ahead of it: it slides into their lane (anyone's, not only yours)
function ghChaseLane() {
  if (!nocheGr || streetBase === null || !street.grp.visible || !live) { if (nocheGr) delete nocheGr.userData.laneM; LB.ghM = null; return; }
  const t = live.tSim, gk = nocheKm(t); if (gk == null) return; let best = null, bd = 0.25;
  for (const r of nocheLeft || []) { if (CAUGHT.has(r.user)) continue; const d = kmAt(r, t) - gk; if (d > -0.01 && d < bd) { bd = d; best = r; } }
  if (LB.ghM == null) LB.ghM = (streetLat(NOCHE_R) - streetBase) * 111195;
  if (best) { const g = runners.find((x) => x.userData.r === best), want = g && g.userData.laneM != null ? g.userData.laneM : (streetLat(best) - streetBase) * 111195;
    LB.ghM += Math.max(-0.09, Math.min(0.09, (want - LB.ghM) * 0.035)); }
  nocheGr.userData.laneM = LB.ghM;
}
function lbTick() { requestAnimationFrame(lbTick); try {
  if (!lbActive()) { if (LB.on) lbOff(); ghChaseLane(); return; }
  const g = live.g, r = g.userData.r, t = live.tSim, km = kmAt(r, t);
  if (LB.km != null && Math.abs(km - LB.km) > 0.3) { for (const it of LB.items) street.grp.remove(it.o); LB.items = []; }   // a jump: start the track again
  LB.km = km;
  if (!LB.on || LB.g !== g) { lbOff(); LB.on = true; LB.g = g; lbUI().style.display = 'block'; LB.rot = controls.enableRotate; controls.enableRotate = false;   // (a drag steers instead of turning the camera)
    document.body.classList.add('lbon');
    const x = (streetLat(r) - streetBase) * 111195; LB.lane = LB_LANES.reduce((bi, v, i) => (Math.abs(v - x) < Math.abs(LB_LANES[bi] - x) ? i : bi), 2); LB.m = x; }
  controls.enableRotate = false;                                     // (something else may turn it back on: a drag steers here)
  // steer: glide sideways to the lane (about 0.25 s)
  const want = LB_LANES[LB.lane]; LB.m += (want - LB.m) * 0.2; if (Math.abs(want - LB.m) < 0.05) LB.m = want; g.userData.laneM = LB.m;
  { const dt = Math.min(0.05, (performance.now() - (LB.tf || performance.now())) / 1000); LB.tf = performance.now();   // ⤴️ the jump (like the tramo turbo)
    if (LB.jy > 0 || LB.vy > 0) { LB.vy -= 26 * dt; LB.jy = Math.max(0, LB.jy + LB.vy * dt); if (!LB.jy) LB.vy = 0; } g.userData.jumpH = LB.jy * 0.55 * g.scale.x; }
  // 🎥 camera like the tramo turbo: behind and a bit above, looking down the track (it follows the lane change only a little)
  { const Q = street.grp.getWorldQuaternion(new THREE.Quaternion()), fw = new THREE.Vector3(0, 0, 1).applyQuaternion(Q), upv = new THREE.Vector3(0, 1, 0).applyQuaternion(Q),
      side = new THREE.Vector3(1, 0, 0).applyQuaternion(Q), S0 = g.scale.x, tall = innerHeight > innerWidth, C = g.position.clone();
    const bk = document.body.classList.contains('lookback') ? -1 : 1;   // 🔄 «ver atrás» (creator, 2026-12-05): in front of you, looking back at who comes
    const camTo = C.clone().addScaledVector(fw, -bk * (tall ? 11 : 9) * S0 * (LB.zoom || 1.6)).addScaledVector(upv, (tall ? 5.2 : 4.2) * S0 * (LB.zoom || 1.6)), look = C.clone().addScaledVector(fw, bk * 7 * S0).addScaledVector(upv, 1.2 * S0);
    const k = LB.camK = Math.min(1, (LB.camK || 0) + 0.04);
    camera.position.lerp(camTo, k < 1 ? 0.12 : 0.5); controls.target.lerp(look, k < 1 ? 0.12 : 0.5); setCamUp(upv); }
  // the items: 70-200 m apart (further when you go faster, so a boost comes every few seconds)
  const kmh = 40 * ((r.segs || []).find((s) => s[2] && s[2] !== 0 && t >= s[0] && t < s[1]) || [0, 0, 1])[2], v = kmh / 3.6;
  let last = LB.items.length ? LB.items[LB.items.length - 1].km : km + 0.05;
  while (last < km + 0.32) { last += (Math.max(70, v * 4.2) + Math.random() * Math.max(50, v * 2.5)) / 1000;
    const p = Math.random(), lane = Math.floor(Math.random() * 5);
    lbItem(last, lane, p < 0.07 ? 'g' : p < 0.3 ? 'ice' : 'b');
    if (p >= 0.3 && Math.random() < 0.35) lbItem(last + 0.004, (lane + 2 + Math.floor(Math.random() * 2)) % 5, 'ice'); }
  const S = g.scale.x, T = performance.now() / 1000;
  LB.items = LB.items.filter((it) => {
    if (!it.done && km >= it.km) { it.done = true; const hit = Math.abs(LB_LANES[it.lane] - LB.m) < 2.6;
      if (it.kind === 'ice') { if (hit && LB.jy > 0.35) lbFloat('🦘 ¡Saltaste el hielo!', '#CFEFFF'); else if (hit) { lbLose('🧊 ¡RESBALASTE! Racha perdida'); renderer.domElement.classList.remove('thshake'); void renderer.domElement.offsetWidth; renderer.domElement.classList.add('thshake'); } }
      else if (hit) { lbGrab(it, r); street.grp.remove(it.o); return false; }
      else if (it.kind === 'b') lbLose('💨 ¡Se te fue! Racha perdida'); }
    if (km - it.km > 0.04 || it.km - km > 0.5) { street.grp.remove(it.o); return false; }
    const z = (it.km - street.km) * 1000 * M_U, ice = it.kind === 'ice';
    it.o.position.set(LB_LANES[it.lane] * M_U, ice ? 0.06 * M_U : S * (2.2 + 0.3 * Math.sin(T * 3 + it.km * 99)), z);
    if (ice) it.o.scale.set(S * 2.6, S * 1.6, S * 2.6); else { it.o.scale.setScalar(S * (it.kind === 'g' ? 1.3 : 1.0)); it.m.rotation.y = T * 3; }
    return true; });
  // the ghost: once it's near, it slides into your lane (a little late, so you can dodge it)
  const gk = nocheGr ? nocheKm() : null;
  if (nocheGr && gk != null) { const near = km - gk < 0.4; if (LB.ghM == null) LB.ghM = (streetLat(NOCHE_R) - streetBase) * 111195;
    if (near) LB.ghM += Math.max(-0.09, Math.min(0.09, (LB.m - LB.ghM) * 0.035)); nocheGr.userData.laneM = LB.ghM; }
  // the bar
  const left = Math.max(0, LB.until - Date.now()); if (!left && LB.lvl) LB.lvl = 0;
  $('lbLvl').textContent = LB.lvl ? 'x' + LB.lvl + (LB.miss ? ' 💔' : '') : '0'; $('lbKmh').textContent = left ? `${Math.round(40 * LB_X[LB.lvl])} km/h · ${Math.ceil(left / 1000)} s` : 'agarra ⚡';
  $('lbFill').style.width = (left / (LB_S * 10)) + '%'; $('lbFill').style.background = ['#8EE0FF', '#FFF07A', '#FFE81F', '#FFC83D', '#FF9A3D', '#FF4D3D'][LB.lvl];
  $('lbLanes').innerHTML = LB_LANES.map((_, i) => `<i class="${4 - i === LB.lane ? 'on' : ''}"></i>`).join('');
  $('lbGh').textContent = gk != null ? (km - gk > 0 ? `👻 a ${km - gk < 1 ? Math.round((km - gk) * 1000) + ' m' : (km - gk).toFixed(1) + ' km'} detrás` : '👻 ¡TE ALCANZÓ!') : '';
} catch (e) { console.error('carriles', e); } }
requestAnimationFrame(lbTick);
if (LB.demo) window.__lb = () => ({ tSim: live && live.tSim, now: nowMin(), flight: !!flight, on: LB.on, street: street.grp.visible, mode, items: LB.items.length, lane: LB.lane, m: LB.m, lvl: LB.lvl, jy: LB.jy, rot: controls.enableRotate, view: LB.g ? LB.g.position.clone().applyMatrix4(camera.matrixWorldInverse).toArray().map((v) => +(v / LB.g.scale.x).toFixed(2)) : null, vis: LB.g && LB.g.visible, S: LB.g && LB.g.scale.x });
addEventListener('keydown', (e) => { if (!LB.on || e.target.tagName === 'INPUT') return; const k = e.key.toLowerCase();
  if (k === 'arrowleft' || k === 'a') { e.stopImmediatePropagation(); lbMove(-1); } if (k === 'arrowright' || k === 'd') { e.stopImmediatePropagation(); lbMove(1); }
  if (k === ' ' || k === 'arrowup' || k === 'w') { e.preventDefault(); e.stopImmediatePropagation(); lbJump(); } }, true);
renderer.domElement.addEventListener('wheel', (e) => { if (!LB.on) return; e.preventDefault(); e.stopImmediatePropagation(); lbZoom(e.deltaY > 0 ? 1.12 : 1 / 1.12); }, { capture: true, passive: false });
renderer.domElement.addEventListener('touchstart', (e) => { if (LB.on && e.touches.length === 2) { LB.p0 = null; LB.pd = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY); } }, { capture: true, passive: true });
renderer.domElement.addEventListener('touchmove', (e) => { if (!LB.on || e.touches.length !== 2 || !LB.pd) return; LB.p0 = null; e.stopImmediatePropagation();
  const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY); if (d > 0) { lbZoom(LB.pd / d); LB.pd = d; } }, { capture: true, passive: true });
renderer.domElement.addEventListener('touchend', (e) => { if (e.touches.length < 2) { if (LB.pd) LB.pinchEnd = Date.now(); LB.pd = 0; } }, { capture: true, passive: true });
renderer.domElement.addEventListener('pointerdown', (e) => { if (LB.on && Date.now() - (LB.pinchEnd || 0) > 300 && !LB.pd) LB.p0 = { x: e.clientX, y: e.clientY, t: Date.now() }; });
renderer.domElement.addEventListener('pointerup', (e) => { const p = LB.p0; LB.p0 = null; if (!p || !LB.on) return; e.stopImmediatePropagation();
  const dx = e.clientX - p.x, dy = e.clientY - p.y;
  if (Math.abs(dx) > 28 && Math.abs(dx) > Math.abs(dy)) lbMove(dx > 0 ? 1 : -1); else if (Math.hypot(dx, dy) < 12) lbJump(); });
renderer.domElement.addEventListener('dblclick', (e) => { if (LB.on) e.stopImmediatePropagation(); }, true);
// the "¡CORRE CON ÉL!" button: on foot, on your own runner (or anyone's while not verified: it asks to verify)
setInterval(() => document.body.classList.toggle('play-ok', !!selected && !TR.on && (!me || selected.userData.r.user === me)), 700);
document.getElementById('playBtn').onclick = () => {
  if (!me || !token) { toast('🔒 Para jugar el ⚡ TRAMO TURBO primero verifica que este corredor eres tú', 4500); document.getElementById('iam').click(); return; }
  openTramo();
};
const G = (i) => document.getElementById(i);
const soon = (e, what) => (/schema cache|Could not find/.test(e.message) ? `${what} se activa muy pronto` : e.message);
const energyEnd = (r) => Math.max(nowMin(), ...(r.segs || []).filter((g) => g[2] && g[2] < 3).map((g) => g[1]));
function giveLocal(user, mins) { const r = RUN.find((x) => x.user.toLowerCase() === user.toLowerCase()); if (!r || !mins) return; const a = energyEnd(r); applyBoostLocal(r, a, a + mins);
  pendAdd({ k: 'b', u: r.user, a, b: a + mins, x: ENERGY_X }); }
// 📋 MI REGISTRO: everything your runner used in the last 2 days (from the official data + what's still on its way) and whether it was fulfilled
const KINDS = [[3, '🚀 Sprint', 120], [2.9, '👻 Tramo turbo de la noche', 120], [2.4, '👻 Lata de la noche', 100], [1.4, '⚡ Energía (lata, tramo turbo o ánimos)', 60], [1.1, '🏁 Bonus por rebasar', 45], [0, '👻 Congelado por el Fantasma', 0]];
const kindOf = (x) => (isConvoy(x) ? [x, '🚌 Pelotón', Math.round(40 * x)] : KINDS.find((k) => (x === 0 ? k[0] === 0 : x >= k[0] && k[0] > 0)));
function openLog() {
  const r = me && RUN.find((x) => x.user === me); if (!r) return;
  const now = nowMin(), from = now - 48 * 60, rows = [], S = r.segs || [], P = pendList().filter((p) => p.u === r.user);
  for (let i = 0; i < S.length; i++) { const g = S[i]; if (g.length < 3 || g[1] < from) continue; const k = kindOf(g[2]); if (!k) continue;
    const prev = rows[rows.length - 1]; if (prev && prev.k === k && g[0] <= prev.b + 0.01) { prev.b = g[1]; continue; }
    rows.push({ k, a: g[0], b: g[1] }); }
  const hm = (m) => new Date(m * 60000).toLocaleTimeString('es-MX', { timeZone: 'America/Mexico_City', hour: 'numeric', minute: '2-digit' });
  const day = (m) => (cdmxDay(m) === cdmxDay(now) ? 'hoy' : cdmxDay(m) === cdmxDay(now - 1440) ? 'ayer' : 'antier');
  const dur = (m) => (m >= 90 ? fmtLeft(m) : Math.round(m) + ' min');
  const html = rows.reverse().map((w) => { const pend = P.some((p) => (p.k === 's' ? Math.abs(p.t - w.a) < 2 : Math.abs(p.a - w.a) < 2));
    const st = w.b <= now ? `✅ Cumplido · ${dur(w.b - w.a)} completos` : w.a <= now ? `▶️ En curso · quedan ${dur(w.b - now)}` : `🕒 Empieza ${day(w.a)} ${hm(w.a)}`;
    return `<div class="lr"><b>${w.k[1]}${w.k[2] ? ` · ${w.k[2]} km/h` : ''}</b><small>${day(w.a)} ${hm(w.a)} → ${hm(w.b)}</small><i>${st}${pend ? '<br>⏳ el bot lo confirma en unos minutos (ya cuenta)' : ''}</i></div>`; }).join('');
  let box = G('logCard'); if (!box) { box = document.createElement('div'); box.id = 'logCard'; box.className = 'chip'; document.body.appendChild(box); }
  box.innerHTML = `<span class="sx">✕</span><div class="sh">📋 MI REGISTRO · @${escH(r.user)}</div>
    <p>Lo que usaste en los últimos 2 días y si se cumplió. Aunque cierres la app o comentes, lo que activaste sigue corriendo.</p>
    <div class="ll">${html || '<p><b>Todavía no has usado nada</b> en los últimos 2 días: sprint, latas, tramo turbo…</p>'}</div>
    <p class="small">⛽ En el tanque: ${fmtLeft(tankLeft(r))}</p>`;
  box.style.display = 'block'; box.querySelector('.sx').onclick = () => (box.style.display = 'none');
}

// 👏 ANIMAR: on someone else's card. They get 5 min at 60 km/h, you get 1 min. 10 a day.
var DAY = null, TOP = null, WEEK = null, MIS = null, RACHA = null, RM = {};
function rachaWon(list) {
  for (const m of list) {
    if (m === 3) { toast('🔥 ¡3 días seguidos! Ganaste una 🥫 lata: tómatela desde tu ficha', 7000); loadEN(); }
    if (m === 7) { RM[me.toLowerCase()] = (RM[me.toLowerCase()] || 0) + 1; toast('🏅 ¡7 días seguidos! Ya tienes tu medalla de racha en tu ficha', 7000); }
    if (m === 30) { giveLocal(me, 180); toast('🔥 ¡30 DÍAS SEGUIDOS! Turbo de 3 horas a 60 km/h para tu corredor', 8000); }
  }
}
setTimeout(() => { if (ONLINE) rpc('lgv_racha_medals', {}).then((j) => { if (j && typeof j === 'object') Object.assign(RM, j); }).catch(() => {}); }, 2500);
async function loadDaily() {
  if (!ONLINE || !token) { DAY = null; return; }
  try { DAY = await rpc('lgv_daily', { p_token: token }); if (!DAY || !DAY.ok) DAY = null; } catch (e) { DAY = null; }
  try { MIS = await rpc('lgv_missions', { p_token: token }); } catch (e) { MIS = null; }
  try { RACHA = await rpc('lgv_racha', { p_token: token }); if (RACHA && Array.isArray(RACHA.new) && RACHA.new.length) rachaWon(RACHA.new); } catch (e) { RACHA = null; }
  if (DAY && DAY.gold_now && me) { giveLocal(me, 60); toast(`🥇 ¡${DAY.streak} días seguidos! Ganaste la LATA DORADA: 1 hora a 60 km/h`, 7000); }
}
setTimeout(loadDaily, 3000);
function renderCheer(r) {
  const el = G('cheerRow'); if (!el) return;
  if (!ONLINE || me === r.user) { el.style.display = 'none'; return; }
  const done = !!(DAY && DAY.cheered && DAY.cheered.includes(r.user.toLowerCase())), full = !!(DAY && DAY.cheers_given >= 10);
  el.style.display = 'block';
  el.innerHTML = `<button id="cheerBtn" class="ebtn" ${done || full ? 'disabled' : ''}>${done ? '👏 Ya lo animaste hoy' : full ? '👏 Ya diste tus 10 ánimos de hoy'
    : `👏 ANIMAR A @${r.user} · +5 min para los dos`}</button><div class="cs" id="cheerCount">&nbsp;</div>`;
  G('cheerBtn').onclick = (e) => { e.stopPropagation(); doCheer(r); };
  rpc('lgv_cheers', { p_user: r.user }).then((c) => { if (c && selected && selected.userData.r === r && G('cheerCount'))
    G('cheerCount').innerHTML = (c.total ? `@${r.user} recibió ${c.today} hoy · ${c.total} en total` : `Nadie ha animado a @${r.user} todavía`)
      + (me && token ? `<br><b>Tú diste ${DAY ? DAY.cheers_given : 0}/10 ánimos hoy</b> · al llegar a 10 ganas +30 min` : ''); }).catch(() => {});
}
async function doCheer(r) {
  if (!me || !token) { toast('🔒 Para animar a otros primero verifica tu @', 4000); return; }
  const b = G('cheerBtn'); b.disabled = true; b.textContent = '👏 …';
  try { const j = await rpc('lgv_cheer', { p_token: token, p_to: r.user });
    giveLocal(r.user, 5); giveLocal(me, j.bonus ? 35 : 5);
    toast(j.bonus ? `🏆 ¡10 ánimos dados! @${r.user} ganó 5 min y tú ganaste 5 + 30 min extra a 60 km/h`
      : `👏 ¡Animaste a @${r.user}! Los dos ganan 5 min a 60 km/h · llevas ${j.given ?? 10 - j.left}/10 hoy (a los 10: +30 min)`, 5500); }
  catch (e) { toast('👏 ' + soon(e, 'Animar')); }
  await loadDaily(); if (selected) renderCheer(selected.userData.r);
}

// 🎯 retos del día · 🎡 ruleta · 🥇 lata dorada · 🏆 top del día (inside ⚡ ENERGÍA)
const VER_S = 180, verKey = () => 'lgv_ver_' + cdmxDay(nowMin());
setInterval(() => {                                          // seconds watching your own runner on foot today
  if (!(selected && me && selected.userData.r.user === me && mode === 'run' && !document.hidden && !TR.on)) return;
  try { localStorage.setItem(verKey(), String(Math.min(VER_S, (+localStorage.getItem(verKey()) || 0) + 1))); } catch (e) {}
}, 1000);
const verSec = () => { try { return +localStorage.getItem(verKey()) || 0; } catch (e) { return 0; } };
const PRIZE_TXT = { 'nada': '😅 Sin premio esta vez', '15 min': '⚡ 15 min a 60 km/h', '1 hora': '🎉 ¡1 HORA a 60 km/h!', 'lata': '🥫 ¡Una lata!', '30 min': '⚡ 30 min a 60 km/h' };
const WHEEL = [['nada', '😅 NADA'], ['15 min', '⚡ 15 MIN'], ['1 hora', '🎉 1 HORA'], ['lata', '🥫 LATA']];
function goalSec() {
  if (!GOAL) return '';
  const done = GOAL.count >= GOAL.goal, pc = Math.min(100, GOAL.count / GOAL.goal * 100), n = (x) => Number(x).toLocaleString('es-MX');
  const end = Date.parse(GOAL.week + 'T00:00:00-06:00') + 7 * 864e5, d = Math.max(0, Math.ceil((end - Date.now()) / 864e5));
  return `<div class="esec"><b>🥫 Meta de toda la comunidad</b><p class="small">Cada lata que gana cualquier corredor esta semana cuenta. Si llegamos a <b>${n(GOAL.goal)}</b>, el <b>domingo de 6 a 8 pm</b> todos corren con 🔥 TURBO.</p>
    <div class="ebar"><i style="width:${pc.toFixed(1)}%"></i></div><p class="small"><b>${n(GOAL.count)}/${n(GOAL.goal)} latas</b> · ${done ? '✅ ¡META CUMPLIDA!' : d <= 1 ? 'último día' : `quedan ${d} días`}</p></div>`;
}
function rachaSec(st) {
  const ic = { 3: '🥫', 7: '🏅', 30: '🔥' };
  return `<div class="esec"><b>🔥 Rachas</b><p class="small">Recarga días seguidos: <b>3 días</b> = 🥫 una lata · <b>7 días</b> = 🏅 medalla de racha en tu ficha · <b>30 días</b> = 🔥 turbo de 3 horas a 60 km/h. Si fallas un día, vuelve a empezar.</p>
    ${meState ? `<div class="racha">${[3, 7, 30].map((m) => { const ok = RACHA && Array.isArray(RACHA.have) ? RACHA.have.includes(m) : st >= m;
      return `<span class="${ok ? 'ok' : ''}"><b>${m}</b> días<br>${ok ? '✅' : ic[m]}</span>`; }).join('')}</div><p class="small">Llevas <b>${st || 0} ${st === 1 ? 'día' : 'días'}</b> seguidos.</p>` : ''}</div>`;
}
function dailyHtml(st, today) {
  let h = goalSec() + rachaSec(st);
  const left7 = 7 - (st % 7);
  h += `<div class="esec"><b>🥇 Lata dorada</b><p>Recarga <b>7 días seguidos</b> y gana la lata dorada: <b>1 hora a 60 km/h</b> (y otra a los 14, 21…).</p>
    ${meState ? `<p class="small">${st && st % 7 === 0 && today ? '✅ ¡La ganaste hoy!' : `Te ${left7 === 1 ? 'falta <b>1 día</b>' : `faltan <b>${left7} días</b>`} para la próxima.`}</p>` : ''}</div>`;
  if (!meState) return h + `<div class="esec"><b>🎯 Retos · 🎡 Ruleta · 👏 Animar</b><p class="small">🔒 Verifícate para jugar los retos del día, girar la ruleta y animar a otros corredores.</p></div>` + topHtml();
  const R = (DAY && DAY.retos) || [], tr = DAY ? DAY.tramos_done : 0, ch = DAY ? DAY.cheers_given : 0, vs = verSec();
  const row = (id, txt, have, need, unit) => { const done = R.includes(id), ok = have >= need;
    return `<div class="reto"><span>${txt}<br><small>${done ? '✅ cobrado' : `${Math.min(have, need)}/${need} ${unit}`}</small></span>
      <button class="ebtn" data-reto="${id}" ${done || !ok || !DAY ? 'disabled' : ''}>${done ? '✅' : ok ? '🎁 COBRAR 30 MIN' : '30 min'}</button></div>`; };
  if (MIS) { const m = (ok, txt, have, need) => `<div class="reto"><span>${ok ? '✅' : '⬜'} ${txt}<br><small>${Math.min(have, need)}/${need}</small></span></div>`;
    const all = MIS.cheers >= 2 && MIS.tramos >= 1 && MIS.shared;
    h += `<div class="esec"><b>🎯 Misiones del día</b><p class="small">Cumple las 3 y gana un <b>🔥 TURBO de 1 hora</b> a 60 km/h.</p>
      ${m(MIS.cheers >= 2, '👏 Anima a 2 corredores', MIS.cheers, 2)}${m(MIS.tramos >= 1, '🏃 Juega 1 tramo turbo', MIS.tramos, 1)}${m(MIS.shared, '📤 Comparte tu tarjeta, foto o reto', MIS.shared ? 1 : 0, 1)}
      <button id="misBtn" class="ebtn big" ${MIS.claimed || !all ? 'disabled' : ''}>${MIS.claimed ? '✅ Turbo cobrado · mañana hay más' : all ? '🔥 ¡COBRAR MI TURBO DE 1 HORA!' : 'Te faltan misiones'}</button></div>`; }
  h += `<div class="esec"><b>🎯 Retos del día</b><p class="small">Cada reto da <b>30 min a 60 km/h</b>. Se renuevan cada día.</p>
    ${row('ver', '👀 Ve correr a tu corredor 3 minutos', Math.floor(vs / 60), 3, 'min')}
    ${row('animar', '👏 Anima a 2 corredores (en su ficha)', ch, 2, 'ánimos')}
    ${row('tramo', '🏃 Juega 1 tramo turbo', tr, 1, 'tramo')}
    ${!DAY ? '<p class="small">Los retos se activan muy pronto.</p>' : ''}</div>`;
  const spun = DAY && DAY.spin;
  h += `<div class="esec"><b>🎡 Ruleta del día</b><p class="small">1 giro al día: 15 min, 1 hora, una lata… o nada.</p>
    <div id="wheelPin">▼</div><div id="wheel">${WHEEL.map(([, t], i) => `<b style="transform:rotate(${i * 90 + 45 - 90}deg) translate(14px,-6px)">${t}</b>`).join('')}</div>
    <button id="spinBtn" class="ebtn big" ${spun || !DAY ? 'disabled' : ''}>${spun ? `Hoy salió: ${PRIZE_TXT[spun] || spun} · mañana otra vez` : !DAY ? 'La ruleta se activa muy pronto' : '🎡 ¡GIRAR!'}</button></div>`;
  return h + pushHtml() + topHtml();
}
function topHtml() {
  if (!TOP) return '';
  const rows = (TOP.top || []).map(([u, m], i) => `<li class="${u === me ? 'me' : ''}"><span>#${i + 1} @${u}</span><b>${m} min</b></li>`).join('');
  return `<div class="esec"><b>🏆 Top del día · tramo turbo</b>${rows ? `<ol class="top10">${rows}</ol>` : '<p class="small">Nadie ha jugado hoy. ¡Sé el primero!</p>'}
    ${me && token ? `<p class="small">Tu mejor de hoy: <b>${TOP.mine_today || 0} min</b> · tu récord: <b>${TOP.mine_best || 0} min</b></p>` : ''}</div>`
    + (WEEK && WEEK.length ? `<div class="esec"><b>📅 Récord de la semana</b><p class="small">🎬 El #1 del domingo sale en el próximo reel de @lagranvuelta_</p>
      <ol class="top10">${WEEK.map(([u, m], i) => `<li class="${u === me ? 'me' : ''}"><span>${i ? '#' + (i + 1) : '👑'} @${u}</span><b>${m} min</b></li>`).join('')}</ol></div>` : '');
}
function dailyWire() {
  document.querySelectorAll('[data-reto]').forEach((b) => (b.onclick = async () => { b.disabled = true;
    try { const j = await rpc('lgv_reto', { p_token: token, p_reto: b.dataset.reto }); giveLocal(me, j.minutes);
      toast(`🎯 ¡Reto cumplido! ${j.minutes} min a 60 km/h para tu corredor`, 5000); }
    catch (e) { toast('🎯 ' + soon(e, 'Los retos')); }
    loadEnergy(); }));
  if (G('spinBtn')) G('spinBtn').onclick = async () => {
    const b = G('spinBtn'); b.disabled = true; b.textContent = '🎡 Girando…';
    let j; try { j = await rpc('lgv_spin', { p_token: token }); } catch (e) { toast('🎡 ' + soon(e, 'La ruleta')); loadEnergy(); return; }
    const i = Math.max(0, WHEEL.findIndex(([k]) => k === (j.prize === '30 min' ? 'lata' : j.prize)));
    G('wheel').style.transform = `rotate(${5 * 360 - (i * 90 + 45)}deg)`;       // the segment ends under the ▼
    setTimeout(() => { if (j.minutes) giveLocal(me, j.minutes);
      toast(`🎡 ${PRIZE_TXT[j.prize] || j.prize}${j.prize === 'lata' ? ' · tómatela desde tu ficha' : j.prize === '30 min' ? ' (ya tenías 3 latas)' : ''}`, 6000);
      loadEN(); loadEnergy(); }, 3400);
  };
  if (G('pushBtn')) G('pushBtn').onclick = enablePush;
  if (G('misBtn')) G('misBtn').onclick = async () => { const b = G('misBtn'); b.disabled = true;
    try { const j = await rpc('lgv_mission_claim', { p_token: token }); giveLocal(me, 60); toast('🔥 ¡Misiones cumplidas! 1 hora a 60 km/h para tu corredor', 6000); }
    catch (e) { toast('🎯 ' + soon(e, 'Las misiones')); }
    await loadDaily(); loadEnergy(); };
}

// 🔔 avisos aunque la página esté cerrada (los manda el bot cada 10 min: te rebasaron, se acaba tu tanque)
const VAPID_PUB = 'BB4Je_KFYFdIwKJn80_6bwLHmo-1gbzlIZ0WQNbNTHjm01PvgHc-WsuJwZtlFgb_hgfBPjQDEF_2pMEyZ3gJsEk';
const pushOn = () => { try { return localStorage.getItem('lgv_push') === '1' && Notification.permission === 'granted'; } catch (e) { return false; } };
function pushHtml() {
  return `<div class="esec"><b>🔔 Avísame</b><p class="small">Te avisamos aunque tengas la página cerrada: cuando alguien te rebase o se te esté acabando el tanque.</p>
    <button id="pushBtn" class="ebtn big" ${pushOn() ? 'disabled' : ''}>${pushOn() ? '✅ Avisos activados en este teléfono' : '🔔 ACTIVAR AVISOS'}</button></div>`;
}
async function enablePush() {
  if (!me || !token) return toast('🔒 Primero verifica tu @', 3000);
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window))
    return toast(/iPhone|iPad/.test(navigator.userAgent) ? '📱 En iPhone: toca Compartir → "Agregar a inicio", abre La Gran Vuelta desde ahí y activa los avisos' : '🔔 Este navegador no deja mandar avisos', 7000);
  try {
    const reg = await navigator.serviceWorker.register('/sw.js');
    if (await Notification.requestPermission() !== 'granted') return toast('🔔 Sin permiso no podemos avisarte. Puedes activarlo en los ajustes del navegador', 5000);
    const key = Uint8Array.from(atob(VAPID_PUB.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    await rpc('lgv_push_sub', { p_token: token, p_sub: sub.toJSON() });
    localStorage.setItem('lgv_push', '1'); toast('🔔 ¡Listo! Te avisamos si alguien te rebasa', 4500);
  } catch (e) { toast('🔔 ' + soon(e, 'Los avisos'), 5000); }
  if (G('energy').style.display === 'grid') renderEnergy();
}
// 🔔 the question comes when it matters (after a tramo, when someone is about to pass you), at most every 3 days
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent), standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
function askPush(why) {
  if (!me || !token || pushOn() || G('pushAsk')) return;
  try { if ('Notification' in window && Notification.permission === 'denied') return;
    if (Date.now() - (+localStorage.getItem('lgv_push_ask') || 0) < 3 * 864e5) return; localStorage.setItem('lgv_push_ask', String(Date.now())); } catch (e) { return; }
  const box = document.createElement('div'); box.id = 'pushAsk'; box.className = 'chip';
  const ios = isIOS && !standalone;
  box.innerHTML = `<div class="ph">🔔 ¿Te avisamos cuando alguien te rebase?</div>
    <p>${why === 'rebase' ? 'Alguien viene a punto de pasarte. ' : ''}Te avisamos aunque tengas la página cerrada, y también cuando se te esté acabando el tanque.</p>
    ${ios ? `<p class="ios">📱 En iPhone los avisos solo llegan si agregas la página a tu inicio:<br>1. Toca <b>Compartir</b> ⬆️ abajo<br>2. Elige <b>"Agregar a inicio"</b><br>3. Abre La Gran Vuelta desde el ícono y toca 🔔 aquí</p>` : ''}
    <div class="wb"><button id="paYes" class="ebtn">${ios ? '👍 ENTENDIDO' : '🔔 SÍ, AVÍSAME'}</button><button id="paNo" class="ebtn">AHORA NO</button></div>`;
  document.body.appendChild(box);
  G('paNo').onclick = () => box.remove();
  G('paYes').onclick = () => { box.remove(); if (!ios) enablePush(); };
}
setTimeout(() => aviso(7, 'ask', () => askPush('inicio')), 90000);
// 🏁 your overtaking prizes (the bot gives them every 10 min): told once
async function checkRebases() {
  if (!ONLINE || !token) return;
  let list; try { list = await rpc('lgv_my_rebases', { p_token: token }, true); } catch (e) { return; }
  let seen; try { seen = JSON.parse(localStorage.getItem('lgv_rb_seen') || '[]'); } catch (e) { seen = []; }
  const fresh = (list || []).filter(([i]) => !seen.includes(i));
  if (fresh.length) { avisoToast(3, fresh.length === 1 ? `🏁 ¡Rebasaste a @${fresh[0][1]}! Premio: 10 min a +5 km/h` : `🏁 ¡Rebasaste a ${fresh.length} corredores! Premio: ${fresh.length * 10} min a +5 km/h`, 6500);
    try { localStorage.setItem('lgv_rb_seen', JSON.stringify(seen.concat(fresh.map((f) => f[0])).slice(-60))); } catch (e) {} }
}
setTimeout(checkRebases, 15000); setInterval(checkRebases, 5 * 60000);
// 🔔 AVISOS: one at a time, the most important first, and few of them.
// pri 1 = first visit (welcome / tour) · 2 = your big moments (podium, lap, flash podium, new season) · 3 = while you were away, your prizes
// 4 = which country · 5 = king of the day, hora turbo, flash race today · 6 = sprints · 7 = notifications.
// On entering: at most 2 cards (and only 1 question). After that: 1 card every 5 minutes at most, except your big moments.
const AV = { q: [], cards: 0, asks: 0, t0: Date.now(), lastCard: 0, lastBusy: 0, welcomed: false };
const AV_CARDS = ['welcome', 'away', 'king', 'sprintNews', 'photo', 'flash', 'hall', 'resumen', 'career', 'hub', 'country', 'look', 'energy', 'how', 'ideas', 'modal', 'verify', 'noche'];
function avisoBusy(forToast) {
  if (document.hidden || document.body.classList.contains('intro') || (typeof TR !== 'undefined' && TR.on) || document.body.classList.contains('directo')) return true;
  if (G('tour') || G('ccAsk') || G('pushAsk')) return true;
  for (const id of AV_CARDS) { const e = G(id); if (e && e.style.display && e.style.display !== 'none') return true; }
  if (forToast) { const t = G('toast'); if (t && t.style.display === 'block') return true; }
  return false;
}
function aviso(pri, kind, fn, o = {}) {                     // kind: 'card' | 'ask' | 'toast' · o.drop: what to do if it is not shown · o.ttl: ms it stays valid
  AV.q.push({ pri, kind, fn, drop: o.drop, until: Date.now() + (o.ttl || 120000), at: AV.q.length });
  AV.q.sort((a, b) => a.pri - b.pri || a.at - b.at);
  clearTimeout(avisoNext.t); avisoNext.t = setTimeout(avisoNext, 300);
}
function avisoToast(pri, text, ms) { aviso(pri, 'toast', () => toast(text, ms), { ttl: pri <= 3 ? 600000 : 60000 }); }
function avisoOk(it) {
  if (it.kind === 'toast') return true;
  if (it.pri <= 2) return true;
  if (it.kind === 'ask' && AV.asks >= 1) return false;
  if (Date.now() - AV.t0 < 120000) return AV.cards < 2;
  return Date.now() - AV.lastCard > 300000;
}
function avisoNext() {
  clearTimeout(avisoNext.t);
  const now = Date.now();
  AV.q = AV.q.filter((it) => { if (it.until > now) return true; if (it.drop) it.drop(); return false; });
  if (!AV.q.length) return;
  const later = () => { avisoNext.t = setTimeout(avisoNext, 1500); };
  if (avisoBusy(true)) { AV.lastBusy = now; return later(); }
  if (now - AV.lastBusy < 2500) return later();                 // a little breath between one notice and the next
  const it = AV.q.shift();
  if (!avisoOk(it)) { if (it.drop) it.drop(); return avisoNext(); }
  try { it.fn(); } catch (e) { console.error('aviso', e); }
  if (it.kind !== 'toast' && avisoBusy()) try { SND.ui.pop(); } catch (e) {}
  if (it.kind !== 'toast' && avisoBusy()) { AV.cards++; AV.lastCard = now; if (it.kind === 'ask') AV.asks++; }
  AV.lastBusy = Date.now();
  if (AV.q.length) later();
}
// 👋 first visit: a 20-second tour of what you can do
function tour() {
  if (AV.welcomed) return;                                       // a brand new visitor gets the welcome card: the tour waits for the next visit
  try { if (!me && !localStorage.getItem('lgv_seen')) return; } catch (e) { return; }
  try { if (localStorage.getItem('lgv_tour') || new URLSearchParams(location.search).get('reto')) return; } catch (e) { return; }
  const S = [['🌍', 'Esta es la carrera', 'Cada monito es una persona real que comentó en <b>@lagranvuelta_</b>. Van dando la vuelta al mundo, en vivo.'],
    ['💬', 'Así ganas energía', 'Cada comentario = <b>1 hora corriendo</b>. Con latas, el ⚡ tramo turbo, los retos y la 🔥 hora turbo (cada día a las ' + hmIn(nowMin() + horaTurbo().until) + ', tu hora) vas más rápido.'],
    ['⚔️', 'Así retas a alguien', 'Juega el <b>⚡ TRAMO TURBO</b>, saca tu mejor marca y reta al que va delante de ti o a un amigo: si te gana, se lleva +10 min.'],
    ['🏁', 'Rebasar tiene premio', 'Cada vez que pasas a alguien en la tabla ganas <b>10 min a +5 km/h</b>. Y te avisamos 🔔 cuando alguien te pase a ti.']];
  let i = 0; const box = document.createElement('div'); box.id = 'tour'; box.className = 'chip'; document.body.appendChild(box);
  const end = () => { box.remove(); try { localStorage.setItem('lgv_tour', '1'); } catch (e) {} aviso(4, 'ask', () => askCountry()); };
  const draw = () => { const [e, t, d] = S[i];
    box.innerHTML = `<div class="te">${e}</div><div class="tt">${t}</div><p>${d}</p><div class="dots">${S.map((_, k) => `<i class="${k === i ? 'on' : ''}"></i>`).join('')}</div>
      <div class="wb"><button id="tSkip" class="ebtn">SALTAR</button><button id="tNext" class="ebtn">${i < S.length - 1 ? 'SIGUIENTE ▶' : '¡A CORRER! 🏃'}</button></div>`;
    G('tSkip').onclick = end; G('tNext').onclick = () => { if (++i >= S.length) end(); else draw(); }; clearTimeout(tour.t); tour.t = setTimeout(() => { if (box.isConnected && ++i < S.length) draw(); else if (box.isConnected) end(); }, 5000); };
  draw();
}
setTimeout(() => aviso(1, 'card', tour), 4000);
// 🌎 which country you run for (asked once, kept with your @ in the database)
const COUNTRIES = [['MX', '🇲🇽', 'México'], ['CO', '🇨🇴', 'Colombia'], ['AR', '🇦🇷', 'Argentina'], ['US', '🇺🇸', 'EE. UU.'], ['ES', '🇪🇸', 'España'], ['PE', '🇵🇪', 'Perú'],
  ['CL', '🇨🇱', 'Chile'], ['VE', '🇻🇪', 'Venezuela'], ['EC', '🇪🇨', 'Ecuador'], ['GT', '🇬🇹', 'Guatemala'], ['HN', '🇭🇳', 'Honduras'], ['SV', '🇸🇻', 'El Salvador'],
  ['NI', '🇳🇮', 'Nicaragua'], ['CR', '🇨🇷', 'Costa Rica'], ['PA', '🇵🇦', 'Panamá'], ['DO', '🇩🇴', 'Rep. Dom.'], ['CU', '🇨🇺', 'Cuba'], ['PR', '🇵🇷', 'Puerto Rico'],
  ['BO', '🇧🇴', 'Bolivia'], ['PY', '🇵🇾', 'Paraguay'], ['UY', '🇺🇾', 'Uruguay'], ['BR', '🇧🇷', 'Brasil'], ['XX', '🌐', 'Otro']];
function askCountry(force) {
  if (!me || !token || G('ccAsk') || G('tour')) return;
  try { if (!force && (localStorage.getItem('lgv_cc_' + me) || Date.now() - (+localStorage.getItem('lgv_cc_ask') || 0) < 864e5)) return; localStorage.setItem('lgv_cc_ask', String(Date.now())); } catch (e) { return; }
  const box = document.createElement('div'); box.id = 'ccAsk'; box.className = 'chip'; const cur = ccOf(me);
  box.innerHTML = `<div class="ph">🌎 ${cur ? 'Cambia tu país' : '¿De qué país corres?'}</div><p>Tus km suman para tu país en la tabla de países.</p>
    <div class="cc">${COUNTRIES.map(([c, f, n]) => `<button data-cc="${c}"${c === cur ? ' class="on"' : ''}><span>${f}</span>${n}</button>`).join('')}</div><button id="ccNo" class="ebtn">${cur ? 'CERRAR' : 'LUEGO'}</button>`;
  document.body.appendChild(box);
  G('ccNo').onclick = () => box.remove();
  box.querySelectorAll('[data-cc]').forEach((b) => (b.onclick = async () => {
    try { await rpc('lgv_set_country', { p_token: token, p_cc: b.dataset.cc }); localStorage.setItem('lgv_cc_' + me, b.dataset.cc);
      try { CCMAP[me.toLowerCase()] = b.dataset.cc; CCW.key = ''; renderBoard(); ccWorld(); } catch (e) {}           // the table and the map change right away
      box.remove(); toast(`${b.querySelector('span').textContent} ¡Listo! Corres por ${b.textContent.slice(b.querySelector('span').textContent.length)}`, 4000); }
    catch (e) { box.remove(); toast('🌎 ' + soon(e, 'Elegir país'), 4000); } }));
}
setTimeout(() => aviso(4, 'ask', () => askCountry()), 9000);
function notify(msg) {                                     // in the page, and as a system notice if the tab is in the background
  toast(msg, 6500);
  try { if (document.hidden && Notification.permission === 'granted')
    navigator.serviceWorker.getRegistration().then((reg) => reg ? reg.showNotification('La Gran Vuelta', { body: msg, tag: 'lgv-live' }) : new Notification('La Gran Vuelta', { body: msg })); } catch (e) {}
}

// 🔥 REBASE EN VIVO: who is right in front of / behind your runner, and the moment you pass or get passed
const speedOf = (r) => { const en = energyNow(r); return sprintNow(r) ? 120 : !isRunning(r) ? 10 : Math.max(en ? Math.round(40 * en[2]) : 40, turboNow() ? 80 : 40); };
var RB = { ahead: '', behind: '', key: '' };
setInterval(() => {
  const el = G('rebase'), r = me && RUN.find((x) => x.user === me);
  if (!r || TR.on) { el.style.display = 'none'; RB.key = ''; return; }
  const k = kmNow(r); let ah = null, bh = null, da = 1e9, db = 1e9;
  for (const o of RUN) { if (o === r) continue; const d = kmNow(o) - k; if (d > 0 && d < da) { da = d; ah = o; } else if (d <= 0 && -d < db) { db = -d; bh = o; } }
  const was = (u) => u && RUN.find((x) => x.user === u);
  const pa = was(RB.ahead), pb = was(RB.behind);
  if (pa && ah !== pa && kmNow(pa) < k) notify(`🎉 ¡Rebasaste a @${pa.user}!`);
  if (pb && bh !== pb && kmNow(pb) > k) notify(`😱 ¡@${pb.user} te acaba de rebasar!`);
  RB.ahead = ah ? ah.user : ''; RB.behind = bh ? bh.user : '';
  let txt = '', cls = '';
  if (ah && da < 5 && speedOf(r) > speedOf(ah)) { txt = `🔥 ¡Estás por rebasar a <b>@${ah.user}</b>! · a ${kmTxt(da)}`; cls = 'hot'; }
  else if (bh && db < 5 && speedOf(bh) > speedOf(r)) { txt = `⚠️ ¡<b>@${bh.user}</b> te va a rebasar! · a ${kmTxt(db)}`; cls = 'warn'; askPush('rebase'); }
  if (!txt) { el.style.display = 'none'; RB.key = ''; return; }
  const can = EN && EN.cans > 0 && !energyNow(r) && isRunning(r), tramo = EN && EN.tramos_today < (EN.tramos_max || 3) && isRunning(r);
  const html = txt + (can || tramo ? '<br>' : '') + (can ? '<button data-rb="can">⚡ TOMAR LATA</button>' : '') + (tramo ? '<button data-rb="tramo">🏃 JUGAR TRAMO</button>' : '');
  el.className = 'chip ' + cls; el.style.display = 'block';
  if (html !== RB.key) { RB.key = html; el.innerHTML = html;
    el.querySelectorAll('[data-rb]').forEach((b) => (b.onclick = () => { if (b.dataset.rb === 'can') useCan();
      else { select(me); setMode('run'); setTimeout(openTramo, 1200); } })); }
}, 3000);

// ⚡ TRAMO TURBO: 45 seconds controlling your runner. Tap = jump, swipe = change lane (keyboard: ← → and space).
// What you collect fills the IMPULSO bar; the bar becomes real energized time in the race (up to 30 min at 60 km/h).
// The server sets every limit (3 a day, 30 min, cans), so playing with the page can't win more.
var TR = { on: false };
const TEST = location.hash === '#tramotest', TLEN = TEST ? 4 : 45;
if (TEST || location.hash === '#tramodemo') { window.__tramo = (u) => runTramo(RUN.find((x) => x.user === u) || RUN[0], 'demo', 0); window.__race = (u) => runTramo(RUN.find((x) => x.user === u) || RUN[0], 'race', 0); window.__setT = (x) => { TORNEO = x; if (x) TORNEO._t = Date.now() / 1000; }; window.__raceShare = (...a) => raceShare(...a); }   // (to try the look; the server never pays a demo)   // (#tramotest: a 4 s stretch to check the end screen; the server still wants 40 s)
async function openTramo() {
  const r = RUN.find((x) => x.user === me); if (!r) return;
  if (!isRunning(r)) return toast('🚶 Tu corredor va caminando: el premio solo cuenta con horas en el tanque. ¡Comenta para llenarlo!', 5500);
  let st;
  try { st = await rpc('lgv_tramo_start', { p_token: token }); }
  catch (e) { return toast('⚡ ' + (/schema cache/.test(e.message) ? 'El tramo turbo se activa muy pronto' : e.message), 4500); }
  runTramo(r, st.id, st.left);
}
// ⚡ TRAMO TURBO in 3D: the same track as VERLO CORRER — its look follows where your runner is (tartan, asphalt and
// buildings in a city, dirt and cacti in the desert, wood by the beach, a bridge over the sea) — your real runner seen
// from behind, and cones, puddles, hurdles, cans and water bottles as 3D objects. One WebGL canvas, built once and reused.
var T3 = null;
// 🏁 CIRCUITO (creator, 2026-12-07: «haz la carrera como las carreras reales: curvas, rectas»): the track bends in the shader
// (curves left/right and hills ahead of you), the same circuit for everyone each day. Only the look changes: lanes,
// obstacles and the server's checks stay exactly the same, so the race is still fair.
const T3BEND = { value: new THREE.Vector3(0, 0, 10) };
function t3BendMat(m) { if (!m || !m.isMaterial || m.isShaderMaterial || m.userData.bend) return; m.userData.bend = true; const prev = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => { if (prev) prev(sh, r); sh.uniforms.uBend = T3BEND;
    sh.vertexShader = 'uniform vec3 uBend;\n' + sh.vertexShader.replace('#include <project_vertex>', THREE.ShaderChunk.project_vertex)
      .replace('gl_Position = projectionMatrix * mvPosition;', '{ float bz = max(0.0, -mvPosition.z - uBend.z); mvPosition.x += uBend.x * bz * bz; mvPosition.y += uBend.y * bz * bz; }\n\tgl_Position = projectionMatrix * mvPosition;'); };
  const key = 'lgvbend' + (prev ? String(prev).length : 0); m.customProgramCacheKey = () => key; m.needsUpdate = true; }
const t3BendAll = (o) => o.traverse((q) => (Array.isArray(q.material) ? q.material : [q.material]).forEach(t3BendMat));
const t3Proj = (v, cam) => { v.applyMatrix4(cam.matrixWorldInverse); const B = T3BEND.value, bz = Math.max(0, -v.z - B.z); v.x += B.x * bz * bz; v.y += B.y * bz * bz; return v.applyMatrix4(cam.projectionMatrix); };
// the day's circuit: a closed loop (like a real race track) of 1 km; k = how much it turns at each point (+ = left)
function lgvCircuit(seed, o = {}) {
  const R = seeded('lgv-circuito-' + seed), n = o.nPts || 7 + Math.floor(R() * 3), cp = [];
  const SH = { ovalo: [[-1, -0.42], [0, -0.42], [1, -0.42], [1.28, 0], [1, 0.42], [0, 0.42], [-1, 0.42], [-1.28, 0]],
    cuadro: [[-1, -0.8], [0, -0.85], [1, -0.8], [1.05, 0], [1, 0.8], [0.2, 0.75], [0, 0.2], [-0.2, 0.75], [-1, 0.8], [-1.05, 0]] }[o.shape];
  if (SH) SH.forEach(([x, z]) => cp.push(new THREE.Vector3(x, 0, z)));
  else for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2 + (R() - 0.5) * 0.45, rr = (o.wild ? 0.35 : 0.5) + R() * (o.wild ? 0.65 : 0.5); cp.push(new THREE.Vector3(Math.cos(a) * rr * 1.45, 0, Math.sin(a) * rr)); }
  const N = 400, L = 600, P = new THREE.CatmullRomCurve3(cp, true, 'centripetal').getSpacedPoints(N), hd = [], k = new Float32Array(N);
  for (let i = 0; i < N; i++) hd.push(Math.atan2(P[i + 1].z - P[i].z, P[i + 1].x - P[i].x));
  const raw = hd.map((h, i) => { let a = hd[(i + 1) % N] - h; while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a / (L / N); });
  for (let i = 0; i < N; i++) { let t = 0; for (let j = -4; j <= 4; j++) t += raw[(i + j + N) % N]; k[i] = t / 9; }
  const turn = raw.reduce((a, b) => a + b, 0) < 0 ? -1 : 1;                       // (drawn so it always goes round the same way)
  for (let i = 0; i < N; i++) k[i] *= turn;
  const xs = P.map((q) => q.x), zs = P.map((q) => q.z * turn), x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs), sc = 1 / Math.max(x1 - x0, z1 - z0);
  return { N, L, k, pts: P.slice(0, N).map((q) => [(q.x - (x0 + x1) / 2) * sc, (q.z * turn - (z0 + z1) / 2) * sc]), p1: R() * 6.28, p2: R() * 6.28, hills: o.hills || 1 };
}
const circK = (C, m) => C.k[Math.floor((((m % C.L) + C.L) % C.L) / C.L * C.N) % C.N];
function tramoBuild(boxEl) {
  const box = boxEl || document.getElementById('tramo');
  const ren = new THREE.WebGLRenderer({ antialias: true });
  ren.setPixelRatio(Math.min(devicePixelRatio, PHONE ? 1.5 : 2));
  Object.assign(ren.domElement.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none' });
  box.insertBefore(ren.domElement, box.firstChild);
  const sc = new THREE.Scene(), cam = new THREE.PerspectiveCamera(56, 1, 0.1, 500);
  sc.fog = new THREE.Fog(0xD6EEFF, 70, 190);
  const skyMat = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: new THREE.Color(0x3E8FE0) }, hor: { value: new THREE.Color(0xD6EEFF) } },
    vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: 'uniform vec3 top; uniform vec3 hor; varying vec3 vP; void main(){ float h = clamp(normalize(vP).y, 0., 1.); gl_FragColor = vec4(mix(hor, top, pow(h, .5)), 1.); }' });
  sc.add(new THREE.Mesh(new THREE.SphereGeometry(320, 24, 12), skyMat));
  sc.add(new THREE.AmbientLight(0xFFFFFF, 2.0)); const sun = new THREE.DirectionalLight(0xFFF6E8, 1.2); sun.position.set(-6, 14, 9); sc.add(sun);
  const cube = new THREE.BoxGeometry(1, 1, 1), ball = new THREE.SphereGeometry(1, 14, 10), flat = new THREE.PlaneGeometry(1, 1);
  const flatL = new THREE.PlaneGeometry(1, 1, 1, 240), cubeL = new THREE.BoxGeometry(1, 1, 1, 1, 1, 240);   // (long pieces need many steps to bend in the curves)
  const LEN = 700, Z0 = 30;                                          // everything spans z = +30 (behind the camera) to -670
  const ground = (col, w, x, y) => { const m = new THREE.Mesh(flatL, new THREE.MeshBasicMaterial({ color: col })); m.rotation.x = -Math.PI / 2; m.scale.set(w, LEN, 1); m.position.set(x, y, Z0 - LEN / 2); sc.add(m); return m; };
  const land = ground(0x86C95A, 1400, 0, -0.03);   // 🟩 the grass needs steps across too, or in curves and hills it bends differently from the track and pokes through it as green stripes
  land.geometry = new THREE.PlaneGeometry(1, 1, 64, 240); land.material.polygonOffset = true; land.material.polygonOffsetFactor = 2; land.material.polygonOffsetUnits = 2;
  const track = ground(0xF2654A, 12, 0, 0);                         // 🛣️ 5 lanes of 2.2 m (lanes 2 and 4 a darker tone)
  const lane = ground(0xE95A40, 2.2, -2.2, 0.004); lane.material.polygonOffset = true; lane.material.polygonOffsetFactor = -1;
  const lane2 = new THREE.Mesh(flatL, lane.material); lane2.rotation.x = -Math.PI / 2; lane2.scale.set(2.2, LEN, 1); lane2.position.set(2.2, 0.004, Z0 - LEN / 2); sc.add(lane2); const rails = [];
  const deck = new THREE.Mesh(cubeL, toon(0xC4C8D2)); deck.scale.set(15.4, 1.2, LEN); deck.position.set(0, -0.62, Z0 - LEN / 2); sc.add(deck);
  for (const y of [0.55, 1.0]) for (const sx of [-1, 1]) { const m = new THREE.Mesh(cubeL, toon(0xffffff)); m.scale.set(0.08, 0.08, LEN); m.position.set(sx * 7.4, y, Z0 - LEN / 2); sc.add(m); rails.push(m); }   // fence rails
  const inst = (geo, mat, n) => { const m = new THREE.InstancedMesh(geo, mat, n); m.frustumCulled = false; m.count = 0; sc.add(m); return m; };
  const banTex = (() => { const c = document.createElement('canvas'); c.width = 512; c.height = 96; const x = c.getContext('2d');
    x.fillStyle = '#F2741E'; x.fillRect(0, 0, 512, 96); x.fillStyle = '#1A0A10'; x.fillRect(0, 0, 512, 7); x.fillRect(0, 89, 512, 7);
    x.font = '900 54px "Arial Black", sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.lineJoin = 'round';
    x.lineWidth = 10; x.strokeStyle = '#1A0A10'; x.strokeText('LA GRAN VUELTA', 256, 50, 480); x.fillStyle = '#fff'; x.fillText('LA GRAN VUELTA', 256, 50, 480);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; })();
  const P = {
    dash: inst(cube, new THREE.MeshBasicMaterial({ color: 0xffffff }), 400),
    kerb: inst(cube, new THREE.MeshBasicMaterial({ color: 0xffffff }), 800),
    posts: inst(cube, toon(0xffffff), 500),
    banners: inst(flat, new THREE.MeshBasicMaterial({ map: banTex, side: THREE.DoubleSide }), 120),
    people: inst(new THREE.CapsuleGeometry(0.28, 0.9, 3, 8), toon(0xffffff), 700),
    heads: inst(new THREE.SphereGeometry(0.2, 10, 8), toon(0xffffff), 700),
    trunks: inst(new THREE.CylinderGeometry(0.2, 0.32, 1, 7), toon(0x8A5A34), 160),
    leaves: inst(ball, toon(0x3E9E4A), 320),
    cacti: inst(new THREE.CylinderGeometry(0.45, 0.5, 1, 8), toon(0x3E9E4A), 300),
    blocks: inst(cube, toon(0xffffff), 160),
    pillars: inst(cube, toon(0xA9AEBB), 60),
    hills: inst(ball, toon(0xffffff), 30),
    wind: inst(cube, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, depthWrite: false }), 60),
    rain: inst(cube, new THREE.MeshBasicMaterial({ color: 0xCFE6FF, transparent: true, opacity: 0.55, depthWrite: false }), 260),
    poles: inst(cube, toon(0x4A4F5C), 120),
    lamps: inst(ball, new THREE.MeshBasicMaterial({ color: 0xFFE9A0 }), 120),
    // 🌊 on the sea: boats with people waving, sails, buoys, dolphins jumping, gulls and foam
    hulls: inst((() => { const s = new THREE.Shape(); s.moveTo(-0.5, -0.5); s.lineTo(0.5, -0.5); s.lineTo(0.5, 0.1);   // ⛵ a boat hull: pointed bow, narrower at the bottom
        s.quadraticCurveTo(0.46, 0.38, 0, 0.5); s.quadraticCurveTo(-0.46, 0.38, -0.5, 0.1); s.closePath();
        const g = new THREE.ExtrudeGeometry(s, { depth: 1, bevelEnabled: false, curveSegments: 8 }); g.rotateX(-Math.PI / 2); g.translate(0, -0.5, 0);
        const p = g.attributes.position; for (let i = 0; i < p.count; i++) if (p.getY(i) < 0) { p.setX(i, p.getX(i) * 0.55); p.setZ(i, p.getZ(i) * 0.88); }
        g.computeVertexNormals(); return g; })(), toon(0xffffff), 40),
    rims: inst(cube, toon(0xffffff), 40), decks: inst(cube, toon(0xC98F5A), 40), roofs: inst(cube, toon(0x2F7BE0), 40), wins: inst(cube, new THREE.MeshBasicMaterial({ color: 0x9FD8FF }), 40),
    cabins: inst(cube, toon(0xffffff), 40), masts: inst(cube, toon(0x6B4A2E), 40),
    sails: inst((() => { const s = new THREE.Shape(); s.moveTo(0, 0); s.lineTo(0, 1); s.quadraticCurveTo(0.5, 0.45, 0.8, 0); s.closePath();
        const g = new THREE.ShapeGeometry(s, 6); g.rotateY(Math.PI / 2); return g; })(), toon(0xffffff, { side: THREE.DoubleSide }), 40), buoys: inst(ball, toon(0xffffff), 60),
    dolphins: inst(ball, toon(0x7F9BB5), 20), fins: inst(new THREE.ConeGeometry(1, 1, 4), toon(0x6F8AA3), 20),
    gulls: inst(cube, new THREE.MeshBasicMaterial({ color: 0xffffff }), 80),
    foam: inst(cube, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7, depthWrite: false }), 260),
  };
  // obstacles and items: shared shapes, a small group per item
  const stripe = (() => { const c = document.createElement('canvas'); c.width = 128; c.height = 16; const x = c.getContext('2d');
    for (let i = 0; i < 8; i++) { x.fillStyle = i % 2 ? '#ffffff' : '#E53935'; x.fillRect(i * 16, 0, 16, 16); } const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
  const bolt = (() => { const c = document.createElement('canvas'); c.width = 128; c.height = 128; const x = c.getContext('2d');
    x.fillStyle = '#FFD23F'; x.fillRect(0, 0, 128, 128); x.fillStyle = '#1A0A10'; x.fillRect(0, 0, 128, 10); x.fillRect(0, 118, 128, 10);
    x.font = '80px system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('⚡', 64, 68); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
  const M = { orange: toon(0xFF7A1A), white: toon(0xffffff), ink: new THREE.MeshBasicMaterial({ color: 0x1A0A10 }), bar: new THREE.MeshBasicMaterial({ map: stripe }),
    can: toon(0xffffff, { map: bolt }), lid: toon(0xC9CDD6), water: new THREE.MeshToonMaterial({ color: 0x7FD3FF, gradientMap: ramp, transparent: true, opacity: 0.75 }), cap: toon(0x2F7BE0),
    puddle: new THREE.MeshBasicMaterial({ color: 0x3C8CE6, transparent: true, opacity: 0.8, depthWrite: false }), shine: new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, depthWrite: false }),
    dog: toon(0xC98A4E), furs: [toon(0xC98A4E), toon(0xF2F2EC), toon(0x3A2E2A), toon(0xE8B65A)], furDk: [toon(0x8A5A30), toon(0x3A2E2A), toon(0x1E1715), toon(0xB57F2E)], tongue: toon(0xFF6F8E), gold: toon(0xFFC21F), mag: toon(0xE53935), steel: toon(0xD9DDE4), rocket: toon(0xF2F2F2), flame: new THREE.MeshBasicMaterial({ color: 0xFF9A1F }),
    shield: new THREE.MeshBasicMaterial({ color: 0x6FD0FF, transparent: true, opacity: 0.35, depthWrite: false }), rib1: toon(0xE53935), rib2: toon(0x2F7BE0), red: new THREE.MeshBasicMaterial({ color: 0xE53935, side: THREE.DoubleSide }),
    rock: toon(0x8A8A96), wood: toon(0x8A5A34), ring: toon(0xE8C08A), tyre: toon(0x26262E), lava: new THREE.MeshBasicMaterial({ color: 0xFF5A1F, transparent: true, opacity: 0.92, depthWrite: false }),
    ice: new THREE.MeshBasicMaterial({ color: 0xCFF1FF, transparent: true, opacity: 0.9, depthWrite: false }), oil: new THREE.MeshBasicMaterial({ color: 0x14121A, transparent: true, opacity: 0.85, depthWrite: false }) };
  const G3 = { cone: new THREE.ConeGeometry(0.34, 0.85, 18), band: new THREE.CylinderGeometry(0.2, 0.24, 0.14, 18), canB: new THREE.CylinderGeometry(0.24, 0.24, 0.55, 20),
    canT: new THREE.CylinderGeometry(0.2, 0.24, 0.05, 20), bottle: new THREE.CylinderGeometry(0.16, 0.18, 0.62, 16), neck: new THREE.CylinderGeometry(0.08, 0.15, 0.16, 12),
    capG: new THREE.CylinderGeometry(0.085, 0.085, 0.09, 12), circle: new THREE.CircleGeometry(1, 28), medal: new THREE.CylinderGeometry(0.36, 0.36, 0.08, 26), arc: new THREE.TorusGeometry(0.3, 0.1, 10, 24, Math.PI),
    nose: new THREE.ConeGeometry(0.17, 0.32, 16), body: new THREE.CylinderGeometry(0.17, 0.17, 0.6, 16),
    collar: new THREE.TorusGeometry(0.2, 0.04, 8, 20), leg: new THREE.CapsuleGeometry(0.065, 0.34, 3, 8),
    barrel: new THREE.CylinderGeometry(0.4, 0.4, 0.95, 18), hoop: new THREE.CylinderGeometry(0.41, 0.41, 0.1, 18), rock: new THREE.DodecahedronGeometry(1, 0), log: new THREE.CylinderGeometry(0.3, 0.3, 1.95, 14), tire: new THREE.TorusGeometry(0.42, 0.17, 10, 20) };
  const mk = (type, it) => { const g = new THREE.Group(); const add = (geo, mat, x, y, z, sx = 1, sy = 1, sz = 1, ol) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.scale.set(sx, sy, sz); if (ol) outline(m, ol); g.add(m); return m; };
    if (type === 'cone') { add(cube, M.ink, 0, 0.03, 0, 0.8, 0.06, 0.8); add(G3.cone, M.orange, 0, 0.47, 0, 1, 1, 1, 1.08); add(G3.band, M.white, 0, 0.5, 0); }
    else if (type === 'puddle') { const a = add(G3.circle, M.puddle, 0, 0.02, 0, 0.95, 0.6, 1); a.rotation.x = -Math.PI / 2; const b = add(G3.circle, M.shine, -0.25, 0.025, -0.1, 0.25, 0.08, 1); b.rotation.x = -Math.PI / 2; }
    else if (type === 'hurdle') { for (const sx of [-1, 1]) { add(cube, M.ink, sx * 0.9, 0.45, 0, 0.08, 0.9, 0.08); add(cube, M.ink, sx * 0.9, 0.03, 0.2, 0.1, 0.06, 0.6); } add(cube, M.bar, 0, 0.86, 0, 1.9, 0.24, 0.06); }
    else if (type === 'can') { g.userData.spin = add(G3.canB, M.can, 0, 0, 0, 1, 1, 1, 1.1); add(G3.canT, M.lid, 0, 0.3, 0); add(G3.canT, M.lid, 0, -0.3, 0); }
    else if (type === 'big') { const a = add(G3.circle, M.puddle, 0, 0.02, 0, 2.15, 1.0, 1); a.rotation.x = -Math.PI / 2;
      for (const [px, k] of [[-0.9, 0.3], [0.8, 0.22]]) { const b = add(G3.circle, M.shine, px, 0.025, -0.15, k, 0.07, 1); b.rotation.x = -Math.PI / 2; } }
    else if (type === 'wall') { for (const sx of [-1, 1]) add(cube, M.ink, sx * 0.95, 0.95, 0, 0.12, 1.9, 0.12);
      for (const y of [0.55, 1.1, 1.65]) add(cube, M.bar, 0, y, 0, 1.9, 0.3, 0.08);
      add(G3.circle, M.red, 0, 2.25, 0.05, 0.34, 0.34, 1); add(cube, M.white, 0, 2.25, 0.08, 0.42, 0.1, 0.02); }
    else if (type === 'dog') { const fur = M.furs[(it && it.fur) || 0], dk = M.furDk[(it && it.fur) || 0];   // 🐕 a cartoon dog: round body, big head, floppy ears, collar and tongue
      const body = new THREE.Group(); g.add(body); g.userData.body = body; const bd = (geo, mat, x, y, z, sx, sy, sz, ol) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.scale.set(sx, sy, sz); if (ol) outline(m, ol); body.add(m); return m; };
      bd(ball, fur, 0, 0.62, 0, 0.58, 0.32, 0.3, 1.07); bd(ball, dk, -0.12, 0.8, 0, 0.26, 0.12, 0.2);                       // body + a patch on the back
      bd(ball, M.white, 0.12, 0.5, 0, 0.36, 0.18, 0.24);                                                                   // light belly
      const head = new THREE.Group(); head.position.set(0.6, 0.98, 0); body.add(head); g.userData.head = head;
      const hd = (geo, mat, x, y, z, sx, sy, sz, ol) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.scale.set(sx, sy, sz); if (ol) outline(m, ol); head.add(m); return m; };
      hd(ball, fur, 0, 0, 0, 0.3, 0.28, 0.27, 1.07); hd(ball, M.white, 0.22, -0.08, 0, 0.17, 0.12, 0.15); hd(ball, M.ink, 0.38, -0.03, 0, 0.065, 0.055, 0.065);
      for (const sz of [-1, 1]) { hd(ball, M.white, 0.17, 0.08, sz * 0.13, 0.075, 0.085, 0.06); hd(ball, M.ink, 0.22, 0.08, sz * 0.14, 0.04, 0.05, 0.04);
        const e = hd(cube, dk, -0.04, 0.12, sz * 0.25, 0.14, 0.3, 0.06, 1.1); e.rotation.x = sz * 0.35; e.position.y = 0.02; (g.userData.ears = g.userData.ears || []).push(e); }
      g.userData.tongue = hd(cube, M.tongue, 0.27, -0.2, 0.04, 0.09, 0.12, 0.07);
      bd(G3.collar, M.mag, 0.42, 0.86, 0, 1, 1, 1).rotation.z = Math.PI / 2 - 0.5; bd(ball, M.gold, 0.5, 0.72, 0, 0.05, 0.05, 0.05);
      g.userData.legs = [[-0.32, -1], [-0.32, 1], [0.3, -1], [0.3, 1]].map(([lx, sz]) => { const q = new THREE.Group(); q.position.set(lx, 0.5, sz * 0.15);
        const l = new THREE.Mesh(G3.leg, fur); l.position.y = -0.24; outline(l, 1.1); q.add(l); const pw = new THREE.Mesh(ball, M.white); pw.scale.set(0.1, 0.06, 0.09); pw.position.set(0.03, -0.47, 0); q.add(pw); body.add(q); return q; });
      g.userData.tail = new THREE.Group(); g.userData.tail.position.set(-0.52, 0.74, 0); body.add(g.userData.tail);
      { const t = new THREE.Mesh(G3.leg, fur); t.scale.set(0.8, 0.75, 0.8); t.position.y = 0.17; outline(t, 1.1); g.userData.tail.add(t); g.userData.tail.rotation.z = 0.6; }
      g.scale.setScalar(it && it.boss ? 3.1 : 1.25); }
    else if (type === 'magnet') { const a = add(G3.arc, M.mag, 0, 0.05, 0, 1, 1, 1, 1.1); a.rotation.z = Math.PI;
      for (const sx of [-1, 1]) add(cube, M.steel, sx * 0.3, -0.12, 0, 0.2, 0.16, 0.2, 1.1); }
    else if (type === 'shield') { add(ball, M.shield, 0, 0, 0, 0.42, 0.42, 0.42); add(cube, M.cap, 0, 0, 0, 0.34, 0.4, 0.08, 1.1); add(cube, M.white, 0, 0.02, 0.05, 0.08, 0.26, 0.02); }
    else if (type === 'rocket') { add(G3.body, M.rocket, 0, 0, 0, 1, 1, 1, 1.1); add(G3.nose, M.mag, 0, 0.46, 0, 1, 1, 1, 1.1);
      for (const sx of [-1, 1]) add(cube, M.mag, sx * 0.2, -0.22, 0, 0.14, 0.22, 0.05); add(G3.nose, M.flame, 0, -0.42, 0, 0.8, -0.8, 0.8); }
    else if (type === 'turbo') { const a = add(cube, M.gold, 0.06, 0.18, 0, 0.16, 0.42, 0.12, 1.12); a.rotation.z = -0.5; const b = add(cube, M.gold, -0.06, -0.18, 0, 0.16, 0.42, 0.12, 1.12); b.rotation.z = -0.5;
      add(cube, M.gold, 0, 0, 0, 0.36, 0.1, 0.12, 1.12); }                                                                    // ⚡ a lightning bolt
    else if (type === 'spring') { for (let i = 0; i < 4; i++) { const c = add(G3.collar, M.shield, 0, -0.3 + i * 0.17, 0, 1.3, 1.3, 1.3, 1.1); c.rotation.x = Math.PI / 2; }
      add(cube, M.mag, 0, 0.36, 0, 0.5, 0.07, 0.5, 1.1); }                                                                    // 🦘 a spring
    else if (type === 'barrel') { add(G3.barrel, M.orange, 0, 0.48, 0, 1, 1, 1, 1.07); for (const y of [0.3, 0.68]) add(G3.hoop, M.white, 0, y, 0); }   // 🏎️ GP obstacles
    else if (type === 'rock') { const a = add(G3.rock, M.rock, 0, 0.42, 0, 0.62, 0.5, 0.55, 1.07); a.rotation.set(0.4, 0.7, 0.2); }
    else if (type === 'log') { const a = add(G3.log, M.wood, 0, 0.32, 0, 1, 1, 1, 1.06); a.rotation.z = Math.PI / 2; for (const sx of [-1, 1]) { const e = add(G3.capG, M.ring, sx * 0.99, 0.32, 0, 3.4, 0.3, 3.4); e.rotation.z = Math.PI / 2; } }
    else if (type === 'tire') { for (let i = 0; i < 3; i++) { const a = add(G3.tire, M.tyre, 0, 0.16 + i * 0.3, 0, 1, 1, 1, 1.06); a.rotation.x = Math.PI / 2; } }
    else if (type === 'lava' || type === 'ice' || type === 'oil') { const a = add(G3.circle, M[type], 0, 0.02, 0, 1.0, 0.65, 1); a.rotation.x = -Math.PI / 2; const b = add(G3.circle, M.shine, -0.25, 0.025, -0.1, 0.25, 0.08, 1); b.rotation.x = -Math.PI / 2; }
    else if (type === 'gold') { const md = add(G3.medal, M.gold, 0, 0, 0, 1, 1, 1, 1.12); md.rotation.x = Math.PI / 2;
      add(cube, M.rib1, -0.12, 0.45, 0, 0.13, 0.5, 0.04); add(cube, M.rib2, 0.12, 0.45, 0, 0.13, 0.5, 0.04); }
    else { add(G3.bottle, M.water, 0, 0, 0, 1, 1, 1, 1.08); add(G3.neck, M.water, 0, 0.39, 0); add(G3.capG, M.cap, 0, 0.5, 0); }
    sc.add(g); return g; };
  // 👻 ghosts: your best run (blue), today's #1 (gold), your challenger (red). Each one is that player's own chibi (t3GhostDress),
  // see-through in the ghost's colour with a glowing outline, a halo and a wispy trail; this is just the empty holder.
  const ghost = (col) => { const g = new THREE.Group(); g.userData.col = col; g.visible = false; sc.add(g); return g; };
  const bubble = new THREE.Mesh(ball, M.shield); bubble.scale.setScalar(1.35); bubble.visible = false; sc.add(bubble);
  const fx = new THREE.InstancedMesh(cube, new THREE.MeshBasicMaterial({ color: 0xffffff }), 400); fx.frustumCulled = false; fx.count = 0; fx.setColorAt(0, new THREE.Color()); sc.add(fx);
  const T = { ren, sc, cam, land, track, lane, lane2, rails, LW: 2.2, deck, P, skyMat, fx, items: new Map(), runner: null, look: '', mk, W: 1, H: 1, bubble, rivals: [],
    ghosts: { me: ghost(0x7FD3FF), top: ghost(0xFFD23F), duel: ghost(0xFF5A5A) }, newGhost: ghost,
    resize(w, h) { T.W = w; T.H = h; ren.setSize(w, h, false); cam.aspect = w / h; cam.fov = h > w ? 72 : 56; cam.updateProjectionMatrix(); } };
  return T;
}
// 🛣️ lane width: 2.2 m on foot; wider for the vehicles of the circuits (the whole track, kerbs, fence and crowd move out with it)
function t3SetLW(T, lw) { T.LW = lw; const E = 2.5 * (lw - 2.2);
  T.track.scale.x = 12 + 2 * E; T.lane.scale.x = T.lane2.scale.x = lw; T.lane.position.x = -lw; T.lane2.position.x = lw;
  T.deck.scale.x = 15.4 + 2 * E; T.rails.forEach((m) => (m.position.x = Math.sign(m.position.x) * (7.4 + E))); }
const t3LW = () => (T3 && T3.LW) || 2.2;
const t3Qpi = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
const t3M = new THREE.Matrix4(), t3P = new THREE.Vector3(), t3S = new THREE.Vector3(), t3Q = new THREE.Quaternion(), t3C = new THREE.Color(), t3V = new THREE.Vector3();
const t3Clear = (it, G) => (['puddle', 'big', 'lava', 'oil', 'ice'].includes(it.type) ? 0.15 : it.type === 'wall' ? (G.spring > 0 ? 1.6 : 99) : it.boss ? 1.15 : it.type === 'hurdle' ? 0.85 : it.type === 'log' ? 0.6 : it.type === 'tire' ? 0.95 : 0.5);   // how high you must be to pass over it
const T3WET = new Set(['puddle', 'big', 'lava', 'oil', 'ice']);
const T3PICK = new Set(['can', 'water', 'gold', 'magnet', 'shield', 'rocket', 'turbo', 'spring']);
// ✨ the stretch's particles: a burst when you grab something, dust from your feet and when you change lane
const FX = { list: [],
  add(x, y, z, vx, vy, vz, t, col, s, g = 1) { if (FX.list.length < 400) FX.list.push({ x, y, z, vx, vy, vz, t, col, s, g }); },
  burst(it, G) { if (!T3PICK.has(it.type)) return; const x = (it.lane - 2) * t3LW(), cols = { can: [0xFFD23F, 0xFFFFFF, 0xFF9A1F], water: [0x7FD3FF, 0xFFFFFF, 0x2F7BE0], gold: [0xFFD23F, 0xFF5A5A, 0x2F7BE0, 0xFFFFFF] }[it.type] || [0xFF6B6B, 0xFFD23F, 0x6FD0FF];
    const n = it.type === 'gold' ? 46 : it.type === 'can' ? 26 : 14;
    for (let i = 0; i < n; i++) { const a = Math.random() * Math.PI * 2, v = 2 + Math.random() * 4; FX.add(x, 1.1, -0.4, Math.cos(a) * v, 2 + Math.random() * 4, Math.sin(a) * v - G.speed * 0.6, 0.7 + Math.random() * 0.5, cols[i % cols.length], 0.11 + Math.random() * 0.1); }
    G.flash = { t: 0.22, col: it.type === 'gold' ? '255,210,63' : it.type === 'can' ? '255,190,40' : '127,211,255' }; },
  dust(G) { const x = (G.lx - 2) * t3LW(); for (let i = 0; i < 9; i++) FX.add(x + (Math.random() - 0.5) * 0.6, 0.15, 0.2, (Math.random() - 0.5) * 3, 1 + Math.random() * 1.5, 1 + Math.random() * 2, 0.45, 0xF0E6D2, 0.18, 0.4); } };
const t3Put = (im, n, x, y, z, sx, sy, sz, col) => { t3P.set(x, y, z); t3S.set(sx, sy, sz); im.setMatrixAt(n, t3M.compose(t3P, t3Q, t3S)); if (col !== undefined) im.setColorAt(n, t3C.set(col)); };
// your runner (and the rivals) as the same 3D characters as in the race, turned to run away from the camera
function t3Runner(r) {
  const g = makeRunner(r); globe.remove(g);
  const tags = []; g.traverse((o) => { if (o.isCSS2DObject) tags.push(o); }); tags.forEach((o) => { o.element.remove(); o.parent.remove(o); });
  g.userData.mini = g.userData.label = null; dressUp(g);
  g.position.set(0, 0, 0); g.quaternion.identity(); g.rotation.set(0, Math.PI, 0); g.scale.setScalar(0.78);
  (g.userData.puffs || []).forEach((m) => (m.visible = false)); (g.userData.detail || []).forEach((d) => (d.visible = true));
  return g;
}
// 👻 a player's chibi turned into a ghost: translucent body tinted with the ghost colour, glowing outline, a halo and a trail
const t3GlowTex = (() => { let t = null; return () => { if (t) return t; const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d');
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64); g.addColorStop(0, 'rgba(255,255,255,0.9)'); g.addColorStop(0.35, 'rgba(255,255,255,0.35)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128); t = new THREE.CanvasTexture(c); return t; }; })();
function t3GhostDress(holder, user) {
  const col = new THREE.Color(holder.userData.col);
  while (holder.children.length) holder.remove(holder.children[0]);
  let body = null;
  try { const r = RUN.find((x) => x.user === user) || { user: user || '?', km: 0, pos: 999, last: 0, comments: 0 }; body = t3Runner(r); } catch (e) { body = null; }
  if (body) {
    body.traverse((o) => { if (!o.isMesh) return; const m = o.material = o.material.clone(); m.transparent = true; m.depthWrite = false;
      if (m.side === THREE.BackSide) { m.color = col.clone(); m.opacity = 0.9; m.userData.o0 = 0.9; o.scale.multiplyScalar(1.04); }               // the ink outline becomes a glowing rim
      else { if (m.color) m.color.lerp(col, 0.6); m.opacity = 0.5; m.userData.o0 = 0.5; if ('emissive' in m) { m.emissive = col.clone(); m.emissiveIntensity = 0.45; } } });
    holder.add(body);
  } else {                                                                                       // (no character data: the old simple ghost)
    const mat = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.45, depthWrite: false });
    const b = new THREE.Mesh(new THREE.CapsuleGeometry(0.42, 1.0, 4, 10), mat); b.position.y = 1.05; holder.add(b);
    const h = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), mat); h.scale.setScalar(0.34); h.position.y = 2.05; holder.add(h); }
  const sp = (o, y, z, sc) => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t3GlowTex(), color: col, transparent: true, opacity: o, depthWrite: false, blending: THREE.AdditiveBlending }));
    s.position.set(0, y, z); s.scale.set(sc, sc * 1.25, 1); holder.add(s); return s; };
  const halo = sp(0.55, 1.2, -0.05, 3.2);
  const trail = [0, 1, 2, 3].map((i) => sp(0.32 - i * 0.07, 1.1 - i * 0.05, 0.9 + i * 0.85, 1.9 - i * 0.3));    // behind the ghost = towards the camera (+z)
  holder.userData = { ...holder.userData, user, body, halo, trail };
}
function t3Stride(g, d, air) {
  const u = g.userData, a = Math.sin(d * 0.75 + u.phase);
  u.legs[0].rotation.x = air ? 0.8 : a * 1.1; u.legs[1].rotation.x = air ? -0.6 : -a * 1.1;
  if (u.arms) { u.arms[0].rotation.x = air ? -1.6 : -a * 0.95; u.arms[1].rotation.x = air ? -1.6 : a * 0.95; }
  if (u.tail) u.tail.rotation.x = 0.3 + Math.abs(a) * 0.4;
  return a;
}
function tramoWorld(r, special, TT, force) {
  if (!TT && !T3) T3 = tramoBuild();
  const T = TT || T3, km = kmNow(r) % LAP, sea = force ? force === 'puente' : liftAt(lonOf(km)) > 0.5 || (!!TT && biome(km) === 'mar'), zone = force ? ({ desierto: 'desierto', caribe: 'caribe' }[force] || 'mexico') : biome(km);   // (force: the look of the circuit you chose)   // (the on-foot view is seen from space, where the sea detail isn't loaded: the stretch of ocean says it)
  const city = force ? force === 'ciudad' : !sea && PLACES.some(([k, n]) => !/OCÉANO|MAR |BAHÍA|ISLA|ATOLÓN/.test(n) && Math.min(Math.abs(km - k), LAP - Math.abs(km - k)) < 20);
  T.look = sea ? 'puente' : city ? 'ciudad' : zone;
  const TRACK = { ciudad: [0x5B5F69, 0x50545E], desierto: [0xD98A4E, 0xC97C44], puente: [0x9AA3B0, 0x8D96A3], caribe: [0xC98F5A, 0xB98250], pacifico: [0xC98F5A, 0xB98250] }[T.look] || [0xF2654A, 0xE95A40];
  const ground = sea ? 0x3F9BE0 : { mexico: 0x86C95A, caribe: 0xF2D59A, desierto: 0xE8C27A, asia: 0x6FBF5A, pacifico: 0xF2D59A }[zone] || 0x86C95A;
  T.track.material.color.set(TRACK[0]); T.lane.material.color.set(TRACK[1]); T.land.material.color.set(ground);
  T.land.position.y = sea ? -3.2 : -0.12; T.deck.visible = sea;
  T.dust = { ciudad: 0xCFD2D8, desierto: 0xE8C27A, puente: 0xE6EAF0 }[T.look] || 0xF2C9B8; FX.list = [];
  T.ground = ground; T.palms = T.look === 'caribe' || T.look === 'pacifico';
  const night = special === 'noche' || (typeof nightNow !== 'undefined' && nightNow), wet = special === 'lluvia';
  T.special = special; T.night = night;
  T.skyMat.uniforms.top.value.set(night ? 0x0B1233 : wet ? 0x6F7F94 : 0x3E8FE0); T.skyMat.uniforms.hor.value.set(night ? 0x5A5F9A : wet ? 0xB4BFCC : 0xD6EEFF);
  T.sc.fog.color.set(night ? 0x5A5F9A : wet ? 0xB4BFCC : 0xD6EEFF); T.sc.fog.near = wet ? 40 : 70;
  // far hills (fixed): a soft horizon in the colour of the land
  const hc = new THREE.Color(ground).multiplyScalar(0.82).getHex(); let n = 0;
  if (!sea) for (let i = 0; i < 30; i++) { const sx = i % 2 ? 1 : -1, Wd = 40 + hash('h' + i, 1) * 90; t3Put(T.P.hills, n++, sx * (Wd + 22 + hash('h' + i, 2) * 160), -Wd * 0.05, -120 - hash('h' + i, 3) * 420, Wd, Wd * (0.14 + hash('h' + i, 4) * 0.2), Wd * 0.8, hc); }
  if (sea) for (let i = 0; i < 9; i++) { const sx = i % 2 ? 1 : -1, Wd = 25 + hash('i' + i, 1) * 50; t3Put(T.P.hills, n++, sx * (Wd + 18 + hash('i' + i, 2) * 140), -3.2 - Wd * 0.04, -110 - hash('i' + i, 3) * 380, Wd, Wd * 0.12, Wd * 0.7, i % 3 ? 0xF2D59A : 0x5DAE5A); }   // 🏝️ islands on the horizon
  T.P.hills.count = n; T.P.hills.instanceMatrix.needsUpdate = true; if (T.P.hills.instanceColor) T.P.hills.instanceColor.needsUpdate = true;
  // your runner: the same 3D character as in the race (outfit, number, hair), turned to run away from the camera
  if (T.runner) T.sc.remove(T.runner);
  if (T.veh) { T.sc.remove(T.veh); T.veh = null; }
  t3SetLW(T, 2.2);
  const g = t3Runner(r); T.sc.add(g); T.runner = g;
  // 🏃 rivals: the 3 real runners closest ahead of you in the race, running at the edge of the track; you pass them
  T.rivals.forEach((q) => T.sc.remove(q.g)); T.rivals = [];
  const k0 = kmNow(r), near = RUN.filter((o) => o !== r).map((o) => ({ o, dk: kmNow(o) - k0 })).filter((q) => q.dk >= 0).sort((a, b) => a.dk - b.dk).slice(0, 3);
  if (near.length < 3) RUN.filter((o) => o !== r && !near.some((q) => q.o === o)).map((o) => ({ o, dk: Math.abs(kmNow(o) - k0) })).sort((a, b) => a.dk - b.dk).slice(0, 3 - near.length).forEach((q) => near.push(q));
  near.forEach((q, i) => { const rg = t3Runner(q.o); T.sc.add(rg); T.rivals.push({ g: rg, user: q.o.user, d0: 45 + i * 70, v: 10 + i, x: i % 2 ? 4.4 : -4.4, passed: false }); });
  for (const m of T.items.values()) T.sc.remove(m); T.items.clear();
  // 🪧 fans on the sidewalk with signs: your name, the leader, the runners around you and others from the race
  (T.signs || []).forEach((s) => { T.sc.remove(s.g); s.tex.dispose(); s.mat.dispose(); }); T.signs = [];
  { const pool = [r.user, r.user, RUN[0] && RUN[0].user, ...near.map((q) => q.o.user), ...RUN.slice(0, 40).filter(() => Math.random() < 0.4).map((o) => o.user)].filter(Boolean);
    const say = ['¡VAMOS @{u}!', '¡CORRE @{u}!', '@{u} 💪', '¡TÚ PUEDES @{u}!', '@{u} ❤️', '¡ARRIBA @{u}!'], cols = ['#E53935', '#2F7BE0', '#3E9E4A', '#FF7A1A', '#B048C8', '#1A0A10'];
    const cube = new THREE.BoxGeometry(1, 1, 1), body = new THREE.CapsuleGeometry(0.28, 0.9, 3, 8), headG = new THREE.SphereGeometry(0.2, 10, 8);
    for (let i = 0; i < 16; i++) { const u = i < 3 ? pool[i] : pool[3 + Math.floor(Math.random() * Math.max(1, pool.length - 3))] || r.user;
      const cv = document.createElement('canvas'); cv.width = 320; cv.height = 160; const x = cv.getContext('2d');
      x.fillStyle = ['#FFFFFF', '#FFE81F', '#FFFFFF', '#7FD3FF', '#FFC0D9'][i % 5]; x.fillRect(0, 0, 320, 160); x.lineWidth = 12; x.strokeStyle = '#1A0A10'; x.strokeRect(6, 6, 308, 148);
      const t = say[i % say.length].replace('{u}', u), [a, b] = t.includes('@') && t.length > 14 ? [t.slice(0, t.indexOf('@')).trim() || t, t.indexOf('@') > 0 ? t.slice(t.indexOf('@')) : ''] : [t, ''];
      x.fillStyle = cols[i % cols.length]; x.textAlign = 'center'; x.textBaseline = 'middle';
      if (b) { x.font = '900 44px "Arial Black", sans-serif'; x.fillText(a, 160, 54, 290); x.font = '900 40px "Arial Black", sans-serif'; x.fillText(b, 160, 110, 296); }
      else { x.font = '900 46px "Arial Black", sans-serif'; x.fillText(a, 160, 82, 296); }
      const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
      const mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }), g = new THREE.Group();
      const board = new THREE.Mesh(new THREE.PlaneGeometry(3.0, 1.5), mat); board.position.y = 3.0; g.add(board);
      const stick = new THREE.Mesh(cube, toon(0x8A5A34)); stick.scale.set(0.08, 1.7, 0.08); stick.position.set(0, 1.85, -0.02); g.add(stick);
      const per = new THREE.Mesh(body, toon(new THREE.Color(SHIRTS[i % SHIRTS.length]).getHex())); per.position.y = 0.75; g.add(per);
      const hd = new THREE.Mesh(headG, toon(new THREE.Color(SKINS[i % SKINS.length]).getHex())); hd.position.y = 1.55; g.add(hd);
      T.sc.add(g); T.signs.push({ g, tex, mat, board, sx: i % 2 ? 1 : -1, ph: Math.random() * 6 }); } }
  T.frame = (G) => tramoFrame(T, G);
  T.head = () => { t3V.set(T.runner.position.x, T.runner.position.y + 2.5, 0).project(T.cam); return { x: (t3V.x + 1) / 2, y: (1 - t3V.y) / 2 }; };
  t3BendAll(T.sc);
  return T;
}
function tramoFrame(T, G) {
  const d = G.dist, P = T.P, sea = T.look === 'puente', now = performance.now() / 1000;
  { const C = G.course, dt = Math.min(0.05, now - (T.cT || now)); T.cT = now;      // 🏁 the circuit: how the track bends ahead of you
    if ((T.bf = (T.bf || 0) + 1) % 30 === 1) t3BendAll(T.sc);
    if (C) { const tx = Math.max(-0.0036, Math.min(0.0036, -circK(C, (d || 0) + 30) * 0.16)), ty = (Math.sin((d || 0) / 70 + C.p1) * 0.6 + Math.sin((d || 0) / 29 + C.p2) * 0.4) * 0.00032 * C.hills;
      G.bx = (G.bx || 0) + (tx - (G.bx || 0)) * Math.min(1, dt * 2.5); G.by = (G.by || 0) + (ty - (G.by || 0)) * Math.min(1, dt * 2);
      T3BEND.value.set(G.bx, G.by, T.H > T.W ? 10 : 8);
      const k = circK(C, (d || 0) + 45), st = k > 0.009 ? 'L' : k < -0.009 ? 'R' : 'S';
      if (G.t > 0 && !G.done && st !== G.cSt) { if (G.cSt !== undefined) circSign(st === 'L' ? '↰ CURVA IZQUIERDA' : st === 'R' ? '↱ CURVA DERECHA' : '⬆ ¡RECTA!', st === 'S' ? '#7CFF6A' : '#FFE36B'); G.cSt = st; }
      if (G.t < 0) G.cSt = st;
      if (G.t > 0 && !G.done) { const lp = Math.floor((d || 0) / C.L); if (lp > (G.lapN || 0)) { const lt = G.t - (G.lapT || 0); G.lapN = lp; G.lapT = G.t; G.bestLap = Math.min(G.bestLap || 999, lt);
        G.pops.push({ txt: `🏁 VUELTA ${lp}: ${lt.toFixed(1)} s`, col: '#FFD23F', t: 1.6 }); } }
      circMap(C, d || 0); }
    else T3BEND.value.set(0, 0, 10); }
  const roll = (S, L, i) => { const m = (((i * S - d) % L) + L) % L; return 30 - m; };          // a slot that comes towards the camera as you run
  const LW = T.LW || 2.2, E = 2.5 * (LW - 2.2), ox = (v) => v + Math.sign(v) * E;   // (wider lanes push everything beside the track out)
  let n = 0;
  for (const x of [-1.5 * LW, -0.5 * LW, 0.5 * LW, 1.5 * LW]) for (let i = 0; i < 100; i++) t3Put(P.dash, n++, x, 0.012, roll(4, 400, i), 0.12, 0.02, 2);
  P.dash.count = n; n = 0;
  for (const x of [-6.05 - E, 6.05 + E]) for (let i = 0; i < 300; i++) t3Put(P.kerb, n++, x, 0.06, roll(2, 600, i), 0.55, 0.12, 2.02, i % 2 ? 0xFFD23F : 0xffffff);
  P.kerb.count = n; n = 0;
  for (const x of [-7.4 - E, 7.4 + E]) for (let i = 0; i < 200; i++) t3Put(P.posts, n++, x, 0.55, roll(3, 600, i), 0.1, 1.1, 0.1);
  P.posts.count = n; n = 0;
  for (const x of [-7.45 - E, 7.45 + E]) for (let i = 0; i < 43; i++) { const z = roll(14, 602, i); t3P.set(x, 0.78, z); t3S.set(4.2, 0.62, 1);
    P.banners.setMatrixAt(n++, t3M.compose(t3P, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), x < 0 ? Math.PI / 2 : -Math.PI / 2), t3S)); }
  P.banners.count = n; n = 0;
  let nh = 0;                                                       // the crowd behind the fence, cheering (hands-up bounce)
  if (!sea && !T.calm) for (const sx of [-1, 1]) for (let i = 0; i < 300; i++) { const k = sx * 1000 + i, z = roll(2, 600, i) + hash('c' + k, 1) * 1.2;
    if (hash('c' + k, 2) < 0.2) continue; const row = hash('c' + k, 3) < 0.5 ? 0 : 1, h = 0.85 + hash('c' + k, 4) * 0.3, j = Math.max(0, Math.sin(now * 7 + i)) * 0.25;
    const x = sx * (8.4 + E + row * 1.3 + hash('c' + k, 5) * 0.4);
    t3Put(P.people, nh, x, 0.75 * h + j, z, h, h, h, SHIRTS[Math.floor(hash('c' + k, 6) * SHIRTS.length)]); t3Put(P.heads, nh, x, 1.62 * h + j, z, h, h, h, SKINS[Math.floor(hash('c' + k, 7) * SKINS.length)]); nh++; }
  P.people.count = P.heads.count = nh;
  let nt = 0, nf = 0, nc = 0, nb = 0, np = 0;
  for (const sx of [-1, 1]) for (let i = 0; i < 50; i++) { const k = sx * 500 + i, z = roll(12, 600, i) + hash('t' + k, 1) * 6, x = sx * (13.5 + E + hash('t' + k, 2) * 9);
    if (T.look === 'ciudad') { const Wd = 7 + hash('t' + k, 3) * 8, H = 8 + hash('t' + k, 4) * 26;
      t3Put(P.blocks, nb++, sx * (15.5 + E + Wd / 2 + hash('t' + k, 5) * 6), H / 2, z, Wd, H, 9 + hash('t' + k, 6) * 4, [0xF2B66B, 0x8FB8E8, 0xE8E2D6, 0xF28A8A, 0xB9E0A5, 0xC9B6E8, 0xFFE08A][Math.floor(hash('t' + k, 7) * 7)]); }
    else if (T.look === 'desierto') { if (hash('t' + k, 8) < 0.4) continue; const H = 2.4 + hash('t' + k, 9) * 2.4;
      t3Put(P.cacti, nc++, x, H / 2, z, 1, H, 1); t3Put(P.cacti, nc++, x - 0.9, H * 0.62, z, 0.55, H * 0.4, 0.55); t3Put(P.cacti, nc++, x + 0.9, H * 0.5, z, 0.55, H * 0.35, 0.55); }
    else if (!sea) { const kk = 0.85 + hash('t' + k, 10) * 0.5, H = (T.palms ? 7 : 4.6) * kk;
      t3Put(P.trunks, nt++, x, H / 2, z, kk, H, kk);
      if (T.palms) { t3Put(P.leaves, nf++, x, H + 0.3, z, 2.6 * kk, 0.55 * kk, 2.6 * kk, 0x3E9E4A); t3Put(P.leaves, nf++, x, H + 0.6, z, 1.5 * kk, 0.5 * kk, 1.5 * kk, 0x4FB55A); }
      else { t3Put(P.leaves, nf++, x, H + 1.1 * kk, z, 2.5 * kk, 2.1 * kk, 2.5 * kk, 0x3E9E4A); t3Put(P.leaves, nf++, x + 1.1 * kk, H + 0.4 * kk, z + 0.7 * kk, 1.7 * kk, 1.5 * kk, 1.7 * kk, 0x4FB55A); } } }
  if (sea) for (const sx of [-1, 1]) for (let i = 0; i < 25; i++) t3Put(P.pillars, np++, sx * (6.2 + E), -2.2, roll(24, 600, i), 1.6, 3.2, 1.6);
  { let nh2 = 0, nc2 = 0, nm = 0, ns = 0, nbu = 0, ndo = 0, nfi = 0, ngu = 0, nfo = 0; const WY = -3.2;   // 🌊 life on the water
    const roll2 = (S, L, i, v) => 30 - ((((i * S - d - v * now) % L) + L) % L);                      // like roll, but it also moves by itself
    const rot = (im, n, x, y, z, rx, ry, rz, sx, sy, sz, col) => { t3P.set(x, y, z); t3S.set(sx, sy, sz); const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz));
      im.setMatrixAt(n, t3M.compose(t3P, q, t3S)); if (col !== undefined) im.setColorAt(n, t3C.set(col)); };
    if (sea) {
      const HULL = [0xE53935, 0xFFFFFF, 0x2F7BE0, 0xFFD23F, 0x3E9E4A, 0xFF7A1A];
      for (let i = 0; i < 32; i++) { const sx = i % 2 ? 1 : -1, k = 'b' + i, v = (hash(k, 1) - 0.5) * 8, z = roll2(19, 610, i, v) - hash(k, 2) * 10, x = sx * (10.5 + hash(k, 3) * 12 + (T.calm ? 35 + hash(k, 7) * 60 : 0));   // (calm view: the boats sail far off, small against the horizon)
        if (z > 20) continue; const B = 1.7, big = hash(k, 4) < 0.4, L = (big ? 8 : 5) * B, bob = Math.sin(now * 1.6 + i) * 0.18, y = WY + 0.45 * B + bob, tilt = Math.sin(now * 1.2 + i * 2) * 0.05;
        const ry = v > 0 ? Math.PI : 0, bs = v > 0 ? -1 : 1, Wb = (big ? 2.6 : 1.8) * B, hc = HULL[Math.floor(hash(k, 5) * HULL.length)];   // (the bow points where it sails)
        rot(P.hulls, nh2, x, y, z, tilt, ry, tilt * 0.6, Wb, 0.9 * B, L, hc);
        rot(P.rims, nh2, x, y + 0.42 * B, z + bs * 0.05 * L, tilt, ry, tilt * 0.6, Wb * 1.02, 0.12 * B, L * 0.78, hc === 0xFFFFFF ? 0xE53935 : 0xFFFFFF);
        rot(P.decks, nh2++, x, y + 0.45 * B, z + bs * 0.08 * L, tilt, ry, tilt * 0.6, Wb * 0.86, 0.05, L * 0.7);
        if (big) { const cz = z + bs * 0.12 * L; rot(P.cabins, nc2, x, y + 0.95 * B, cz, tilt, ry, 0, Wb * 0.6, 0.9 * B, L * 0.32, 0xF7F7F2);
          rot(P.roofs, nc2, x, y + 1.45 * B, cz, tilt, ry, 0, Wb * 0.66, 0.12 * B, L * 0.36, hc === 0xFFFFFF ? 0x2F7BE0 : hc);
          rot(P.wins, nc2++, x, y + 1.05 * B, cz - bs * L * 0.165, tilt, ry, 0, Wb * 0.5, 0.35 * B, 0.05); }
        else { rot(P.masts, nm++, x, y + 2.2 * B, z, tilt, 0, 0, 0.1 * B, 3.6 * B, 0.1 * B); rot(P.sails, ns++, x + 0.06, y + 0.55 * B, z, tilt, ry, 0, 1, 3.4 * B, L * 0.55, hash(k, 6) < 0.5 ? 0xFFFFFF : 0xFFE08A); }
        const ppl = big ? 3 : 1;                                                                   // people on deck, waving at you
        for (let j = 0; j < ppl; j++) { const h = 1.25, jj = Math.max(0, Math.sin(now * 6 + i + j * 2)) * 0.3, px = x + (j - (ppl - 1) / 2) * 1.0, pz = z - (big ? 2.6 : 2.0);
          t3Put(P.people, nh, px, y + 0.45 * B + 0.75 * h + jj, pz, h, h, h, SHIRTS[Math.floor(hash(k + j, 6) * SHIRTS.length)]); t3Put(P.heads, nh++, px, y + 0.45 * B + 1.62 * h + jj, pz, h, h, h, SKINS[Math.floor(hash(k + j, 7) * SKINS.length)]); }
        if (Math.abs(v) > 1) for (let f = 0; f < 3; f++) rot(P.foam, nfo++, x + (f - 1) * 0.5, WY + 0.06, z + Math.sign(v) * (L / 2 + 0.6 + f * 0.7), 0, 0, 0, 0.5 + f * 0.3, 0.05, 0.4); }
      if (!T.calm) for (let i = 0; i < 24; i++) { const sx = i % 2 ? 1 : -1, z = roll(25, 600, i), x = sx * (9.5 + hash('u' + i, 1) * 3), y = WY + 0.25 + Math.sin(now * 2 + i) * 0.12;   // 🔴 buoys
        t3Put(P.buoys, nbu++, x, y, z, 0.45, 0.45, 0.45, i % 3 ? 0xE53935 : 0xFFD23F); t3Put(P.buoys, nbu++, x, y + 0.42, z, 0.18, 0.18, 0.18, 0xffffff); }
      for (let i = 0; i < 14; i++) { const sx = i % 2 ? 1 : -1, k = 'd' + i, z = roll2(40, 560, i, 2), x0 = sx * (10 + hash(k, 1) * 14), ph = (now * 0.32 + hash(k, 2)) % 1;   // 🐬 dolphins jumping
        if (ph < 0.3) { const u = ph / 0.3, x = x0 + (u - 0.5) * 6 * sx, y = WY - 0.4 + Math.sin(Math.PI * u) * 3.0, a = (0.5 - u) * 2.2 * sx;
          rot(P.dolphins, ndo++, x, y, z, 0, 0, a, 1.3, 0.42, 0.42); rot(P.fins, nfi++, x - Math.sin(a) * 0.35, y + Math.cos(a) * 0.45, z, 0, 0, a, 0.16, 0.42, 0.08);
          if (u < 0.15 || u > 0.85) for (let f = 0; f < 4; f++) rot(P.foam, nfo++, x + (f - 1.5) * 0.4, WY + 0.08 + f % 2 * 0.25, z + (f % 2 - 0.5) * 0.5, 0, f, 0, 0.35, 0.35, 0.35); }
        else if (ph > 0.6 && ph < 0.9) { const u = (ph - 0.6) / 0.3; rot(P.fins, nfi++, x0 + (u - 0.5) * 8 * sx, WY + 0.2, z, 0, 0, 0, 0.18, 0.5, 0.1); } }   // just the fin, cruising
      for (let i = 0; i < 40; i++) { const z = roll(15, 600, i) + hash('f' + i, 1) * 8, x = (hash('f' + i, 2) < 0.5 ? -1 : 1) * (8.5 + hash('f' + i, 3) * 40);   // little waves
        rot(P.foam, nfo++, x, WY + 0.04, z, 0, 0, 0, 1.2 + hash('f' + i, 4) * 1.5, 0.04, 0.18 + Math.max(0, Math.sin(now * 2 + i)) * 0.12); } }
    if (sea || T.palms) for (let i = 0; i < 14; i++) { const k = 'g' + i, z = roll2(44, 620, i, 4) , x = (hash(k, 1) - 0.5) * 34, y = 5 + hash(k, 2) * 5 + Math.sin(now * 1.3 + i) * 0.6, fl = Math.sin(now * 9 + i * 1.7) * 0.6;   // 🕊️ gulls
      rot(P.gulls, ngu++, x - 0.6, y, z, 0, 0, fl, 1.3, 0.08, 0.4); rot(P.gulls, ngu++, x + 0.6, y, z, 0, 0, -fl, 1.3, 0.08, 0.4); }
    P.hulls.count = P.rims.count = P.decks.count = nh2; P.cabins.count = P.roofs.count = P.wins.count = nc2; P.masts.count = nm; P.sails.count = ns; P.buoys.count = nbu; P.dolphins.count = ndo; P.fins.count = nfi; P.gulls.count = ngu; P.foam.count = nfo;
    P.people.count = P.heads.count = nh; }
  { let nr = 0, nl = 0;
    if (T.special === 'lluvia') for (let i = 0; i < 260; i++) { const x = (hash('r' + i, 1) - 0.5) * 30, z = 8 - hash('r' + i, 2) * 70, y = 12 - (((now * 22 + hash('r' + i, 3) * 12) % 12));
      t3Put(P.rain, nr++, x, y, z, 0.03, 0.7, 0.03); }
    if ((T.night && !sea) || T.calm) for (const sx of [-1, 1]) for (let i = 0; i < 50; i++) { const z = T.calm ? roll(22, 1100, i) : roll(12, 600, i);   // (calm view: street lamps along the track, day and night)
      t3Put(P.poles, nl, sx * (7.8 + E), 1.7, z, 0.12, 3.4, 0.12); t3Put(P.lamps, nl++, sx * (7.5 + E), 3.45, z, 0.3, 0.22, 0.3); }
    P.rain.count = nr; P.poles.count = P.lamps.count = nl; }
  { let nw = 0; const fast = Math.max(0, (G.speed || 0) - 17);                   // 💨 speed streaks once you go fast
    for (let i = 0; i < Math.min(60, Math.round(fast * 5)); i++) { const sx = hash('w' + i, 1) < 0.5 ? -1 : 1;
      t3Put(P.wind, nw++, sx * (1.6 + hash('w' + i, 2) * 6), 0.4 + hash('w' + i, 3) * 3.4, 10 - ((((i * 9.7 - d * 1.8) % 60) + 60) % 60), 0.03, 0.03, 2.5 + fast * 0.25); }
    P.wind.count = nw; }
  for (const [im, c] of [[P.trunks, nt], [P.leaves, nf], [P.cacti, nc], [P.blocks, nb], [P.pillars, np]]) im.count = c;
  (T.signs || []).forEach((s, i) => { const z = roll(39, 624, i) - (i % 3) * 4; s.g.visible = z < 12 && z > -180; if (!s.g.visible) return;   // 🪧 the fans bounce their signs
    const j = Math.max(0, Math.sin(now * 5 + s.ph)) * 0.28; s.g.position.set(s.sx * (6.75 + E), j, z); s.g.rotation.y = -s.sx * 0.3; s.board.rotation.z = Math.sin(now * 3 + s.ph) * 0.12; });
  for (const im of Object.values(P)) { im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true; }
  // obstacles and items
  const seen = new Set();
  for (const it of G.items) {
    if ((it.done && T3PICK.has(it.type)) || it.d > 190) continue;
    let m = T.items.get(it); if (!m) { m = T.mk(it.type, it); t3BendAll(m); T.items.set(it, m); }
    seen.add(it); const x = (it.lane - 2) * LW, z = -it.d;
    if (T3PICK.has(it.type)) { m.position.set(x, (it.type === 'can' || it.type === 'water' ? 0.95 : 1.25) + Math.sin(now * 5 + it.d) * 0.12, z); m.rotation.y = now * 3; }
    else { m.position.set(x, 0, z); m.rotation.set(0, 0, 0); if (it.type !== 'dog') m.scale.x = LW / 2.2;   // (obstacles as wide as the lane)
      if (it.type === 'dog') { const U = m.userData, ph = now * (it.hit ? 22 : 15); m.rotation.y = it.dir > 0 ? 0 : Math.PI; m.position.y = Math.abs(Math.sin(ph)) * 0.16;
        U.body.rotation.z = Math.sin(ph) * 0.12; U.legs.forEach((l, j) => (l.rotation.z = Math.sin(ph + (j < 2 ? 0 : Math.PI) + (j % 2) * 0.5) * 0.85));
        U.tail.rotation.z = 0.6 + Math.sin(now * 24) * 0.55; U.ears.forEach((e, j) => (e.rotation.z = -0.3 + Math.sin(ph + j) * 0.45)); U.head.rotation.z = it.bark > 0.8 ? 0.25 : Math.sin(ph * 0.5) * 0.08;
        U.tongue.scale.y = 0.12 + Math.abs(Math.sin(ph)) * 0.06; t3Proj(t3V.set(x, 2.0, z), T.cam); it.sx = (t3V.x + 1) / 2; it.sy = (1 - t3V.y) / 2; }
      if (it.fly) { const t = now - it.ft; m.position.x += it.fx * t * 3; m.position.y = Math.max(0, 7 * t - 14 * t * t); m.rotation.z = t * it.fx * 9; m.rotation.x = -t * 6; }  // 💥 sent flying
      else if (it.hit && it.type !== 'dog') { m.rotation.z = 0.4; m.rotation.x = -0.3; } }
  }
  for (const [it, m] of T.items) if (!seen.has(it)) { T.sc.remove(m); T.items.delete(it); }
  { const dt = Math.min(0.05, now - (T.fxT || now)); T.fxT = now; const fx = T.fx, L = FX.list; let n = 0;   // ✨ particles
    if (G.t >= 0 && !G.done && G.y <= 0.01 && Math.random() < dt * 14) FX.add((G.lx - 2) * LW + (Math.random() - 0.5) * 0.4, 0.1, 0.3, (Math.random() - 0.5) * 1.2, 0.8 + Math.random(), 2 + Math.random() * 2, 0.5, T.dust || 0xE8D8C0, 0.16);
    for (const q of L) { q.t -= dt; q.vy -= 9 * dt * q.g; q.x += q.vx * dt; q.y = Math.max(0.03, q.y + q.vy * dt); q.z += (q.vz + (G.speed || 0)) * dt;
      if (q.t > 0 && n < 400) { const s = q.s * Math.min(1, q.t * 3); t3P.set(q.x, q.y, q.z); t3S.set(s, s, s); t3Q.setFromEuler(new THREE.Euler(q.t * 7, q.t * 5, 0)); fx.setMatrixAt(n, t3M.compose(t3P, t3Q, t3S)); fx.setColorAt(n++, t3C.set(q.col)); } }
    t3Q.identity(); FX.list = L.filter((q) => q.t > 0); fx.count = n; fx.instanceMatrix.needsUpdate = true; if (fx.instanceColor) fx.instanceColor.needsUpdate = true; }
  // your runner: lane, jump, stride, stumble
  const g = T.runner, air = G.y > 0.02, a = t3Stride(g, d * (G.rocket > 0 ? 1.4 : 1), air), x = (G.lx - 2) * LW;
  g.position.set(x, G.y * 0.9 + (air ? 0 : Math.abs(a) * 0.07) + (G.rocket > 0 ? 0.35 : 0), 0);
  T.bubble.visible = !!G.shield; T.bubble.position.set(x, g.position.y + 1.05, 0); T.bubble.scale.setScalar(1.35 + Math.sin(now * 6) * 0.04);
  for (const q of T.rivals) { const rz = -(q.d0 + q.v * Math.max(0, G.t) - d); q.z = rz; q.g.visible = rz < 8 && rz > -170;
    if (q.g.visible) { q.g.position.set(q.x, 0, rz); t3Stride(q.g, q.d0 + q.v * G.t, false); } }
  g.rotation.z = G.stumble > 0 ? Math.sin(G.stumble * 18) * 0.25 : -(G.bx || 0) * 60;
  if (T.veh) { const V = T.veh, U = V.userData, gu = g.userData, two = U.ride === 'moto' || U.ride === 'bike' || U.ride === 'stand';   // 🏎️ riding (creator, 2026-12-07: «que fluya bien… con el personaje»)
    const dv = Math.min(0.05, now - (U.t || now)); U.t = now; const ease = (k) => Math.min(1, dv * k);
    const lc = Math.max(-1, Math.min(1, (G.lane ?? G.lx) - G.lx)), curve = -(G.bx || 0) * 60;
    U.rz += ((two ? -lc * 0.42 + curve * 1.4 : lc * 0.07 + curve * 0.4) + (G.stumble > 0 ? Math.sin(G.stumble * 18) * 0.2 : 0) - U.rz) * ease(9);   // two wheels lean into the turn; cars roll a little out of it
    U.ry += (-lc * (two ? 0.22 : 0.3) - U.ry) * ease(10);                                                  // the nose points where you're going
    U.rx += ((air ? (G.vy > 0 || G.y > 0.6 ? 0.14 : -0.08) : 0) - U.rx) * ease(6);                          // nose up off the ground, down to land
    const bob = air ? 0 : U.ride === 'car' || U.ride === 'kart' ? Math.sin(d * 3.1) * 0.012 : U.ride === 'stand' ? Math.abs(Math.sin(d * 0.9)) * 0.01 : 0;
    V.position.set(x, G.y * 0.9 + (G.rocket > 0 ? 0.35 : 0) + bob, 0); V.rotation.set(U.rx, U.ry + (G.spin > 0 ? G.spin * 9 : 0), U.rz);
    U.wheels.forEach((w) => (w.rotation.x = -d / (w.userData.r || 0.4)));                                   // they roll at the true speed
    U.steer.forEach((p) => (p.rotation.y = -lc * 0.45));
    if (U.wheelSt) U.wheelSt.rotation.z = lc * 1.2;
    if (U.crank) U.crank.rotation.x = -d * 1.3;
    if (U.flag) U.flag.rotation.y = Math.sin(now * 13) * 0.35 + U.ry;
    if (U.blink) U.blink.visible = Math.sin(now * 9) > 0;
    const hot = G.turbo > 0 || G.rocket > 0;
    U.flames.forEach((f) => { const k = (hot ? 1.8 : 0.7) + Math.random() * 0.5; f.scale.set(1, k, 1); f.position.z = f.userData.z0 + 0.15 * k; f.material.color.setHex(hot ? 0x6FD0FF : 0xFF9A1F); });
    // the runner sits on it and moves with it (lean, roll, pitch, spin)
    t3Q.setFromEuler(new THREE.Euler(-U.lean, 0, 0)); g.quaternion.copy(V.quaternion).multiply(t3Q).multiply(t3Qpi); t3Q.identity();
    g.position.set(0, U.seat * V.scale.y, U.seatZ * V.scale.z).applyQuaternion(V.quaternion).add(V.position);
    const L = gu.legs, A = gu.arms, F0 = 0.05 + FEET;
    if (L) { L.forEach((l) => { l.visible = U.ride !== 'car'; l.position.set(l.position.x, F0, 0); });
      if (U.ride === 'moto') L.forEach((l) => { l.rotation.x = 0.75; l.position.set(l.position.x, F0 + 0.12, 0.05); });   // knees tucked in, feet back on the pegs
      else if (U.ride === 'bike') L.forEach((l, i) => { const ph = d * 1.3 + i * Math.PI; l.rotation.x = -0.35 + Math.sin(ph) * 0.5; l.position.set(l.position.x, F0 + 0.04 + Math.cos(ph) * 0.07, 0.1 + Math.sin(ph) * 0.05); });   // pedalling
      else if (U.ride === 'kart') L.forEach((l) => { l.rotation.x = -1.5; l.position.set(l.position.x, F0 + 0.22, 0.38); });   // legs straight out to the pedals
      else if (U.ride === 'stand') { const push = Math.max(0, Math.sin(d * 0.32)) ** 2;                     // the back foot pushes now and then
        L[0].rotation.x = -0.2; L[1].rotation.x = 0.2 + push * 0.9; L[1].position.y = F0 - push * 0.05; g.position.y -= push * 0.06; } }
    if (A) A.forEach((a, i) => { const sd = i ? 1 : -1;
      if (U.ride === 'stand') { a.rotation.set(-0.25 + Math.sin(now * 3 + i) * 0.08, 0, sd * (1.05 - U.rz * sd * 0.8)); }   // arms out for balance
      else { a.rotation.set(U.ride === 'moto' ? -0.55 : U.ride === 'bike' ? -0.75 : U.ride === 'kart' ? -1.0 : -1.25, 0, sd * 0.12); } });
  }
  // camera: behind and above, following the lane a little
  const sp = Math.max(0, (G.speed || 15) - 15), sh = Math.max(0, G.shake || 0), jx = (Math.random() - 0.5) * sh * 0.9, jy = (Math.random() - 0.5) * sh * 0.6;
  if (T.camFn) T.camFn(T, now); else {
  const fov = (T.H > T.W ? 72 : 56) + sp * 0.55; if (Math.abs(T.cam.fov - fov) > 0.05) { T.cam.fov = fov; T.cam.updateProjectionMatrix(); }   // faster = wider view
  const tilt = (G.lane - G.lx) * 0.06;                                                  // leans into a lane change
  const ck = 1 + (LW / 2.2 - 1) * 0.55;                                               // (wider track: the camera steps back to see it all)
  T.cam.position.set(x * 0.6 + jx, (T.H > T.W ? 5.0 : 3.9) * ck + jy, (T.H > T.W ? 9.0 : 7.0) * ck);
  T.cam.lookAt(x * 0.8 + jx * 0.5, 1.1, -12); T.cam.rotation.z += tilt - (G.bx || 0) * 16; }   // (leans into the curves)
  T.cam.updateMatrixWorld();
  for (const q of T.rivals) if (q.g.visible) { t3Proj(t3V.set(q.x, 2.7, q.z), T.cam); q.sx = (t3V.x + 1) / 2; q.sy = (1 - t3V.y) / 2; }
  for (const k of Object.keys(T.ghosts)) T.ghosts[k].visible = false;
  for (const k of Object.keys(G.ghosts || {})) { const gh = G.ghosts[k]; if (!gh) continue; const m = T.ghosts[k] || (T.ghosts[k] = T.newGhost(gh.col || 0xffffff)); if (!m.userData.bent) { m.userData.bent = 1; t3BendAll(m); } m.visible = false; gh.show = false;
    if (!gh || G.t < 0) continue;
    const f = G.t * 10, i = Math.min(gh.n - 1, Math.floor(f)), j = Math.min(gh.n - 1, i + 1), z = -(gh.dist[i] + (gh.dist[j] - gh.dist[i]) * (f - i) - d);
    if (z > 1.5 || z < -160) continue;   // (behind you it would block the view)
    const ln = gh.s[i].lane + (gh.s[j].lane - gh.s[i].lane) * Math.min(1, (f - i) * 2);
    if (!m.userData.body && !m.userData.halo || m.userData.user !== gh.user) t3GhostDress(m, gh.user);
    const U = m.userData, air = !!gh.s[i].air, pul = 0.5 + 0.5 * Math.sin(now * 5 + (k === 'top' ? 1 : k === 'duel' ? 2 : 0));
    m.visible = true; gh.show = true; m.position.set((ln - 2) * LW + (k === 'top' ? 0.3 : k === 'duel' ? 0 : k === 'me' ? -0.3 : ((+k.slice(1) || 0) % 3 - 1) * 0.3), (air ? 0.85 : 0.18 + Math.sin(now * 3 + i) * 0.06), z);   // floats a little above the track
    if (U.body) t3Stride(U.body, gh.dist[i] * 1.6 + now * 0.5, air);
    if (U.halo) { U.halo.material.opacity = 0.35 + 0.25 * pul; U.halo.scale.set(3 + 0.3 * pul, 3.75 + 0.35 * pul, 1); }
    (U.trail || []).forEach((s, q) => { s.position.x = Math.sin(now * 4 + q * 0.9) * 0.18; s.material.opacity = (0.3 - q * 0.065) * (0.8 + 0.2 * pul); });
    t3Proj(t3V.set(m.position.x, m.position.y + 2.7, z), T.cam); gh.sx = (t3V.x + 1) / 2; gh.sy = (1 - t3V.y) / 2; }
  // 👻 bunched up (with you or with each other) the ghosts fade out so you can see the track; apart they're back to normal
  { const vis = Object.keys(G.ghosts || {}).filter((k) => G.ghosts[k] && G.ghosts[k].show).map((k) => [G.ghosts[k], T.ghosts[k]]);
    for (const [gh, m] of vis) { let dd = Math.hypot(m.position.x - x, m.position.z);
      for (const [, o] of vis) if (o !== m) dd = Math.min(dd, Math.hypot(m.position.x - o.position.x, m.position.z - o.position.z));
      const a = 0.18 + 0.82 * Math.min(1, Math.max(0, (dd - 1.5) / 5)); gh.fade = a; const U = m.userData;
      if (U.body) U.body.traverse((o) => { if (o.isMesh && o.material.userData.o0 != null) o.material.opacity = o.material.userData.o0 * a; });
      if (U.halo) U.halo.material.opacity *= a; (U.trail || []).forEach((s) => (s.material.opacity *= a)); } }
  T.ren.render(T.sc, T.cam);
}
// 🗓️ DESAFÍO DEL DÍA: everyone gets the same stretch that day (same obstacles, items and powers, from a seed = the date in CDMX).
// Players who crash a lot see a few obstacles quietly removed (never added), so the course stays the same for everybody.
const cdmxDow = () => new Date().toLocaleDateString('en-US', { timeZone: 'America/Mexico_City', weekday: 'short' });
const seeded = (str) => { let a = 7; for (const ch of str) a = Math.imul(a ^ ch.charCodeAt(0), 2654435761) >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
// ⚔️ a friend's challenge link (?reto=<their tramo>) is kept until you win it
const duelGet = () => { try { return JSON.parse(localStorage.getItem('lgv_duel') || 'null'); } catch (e) { return null; } };
{ const rid = new URLSearchParams(location.search).get('reto');
  if (rid && /^[0-9a-f-]{36}$/i.test(rid)) setTimeout(() => {   // (after the page has set itself up)
    const qs = new URLSearchParams(location.search); qs.delete('reto'); history.replaceState(null, '', location.pathname + (qs.toString() ? '?' + qs : ''));
    rpc('lgv_duel', { p_id: rid }).then((d) => { if (!d || !d.username) return toast('⚔️ Ese reto ya venció (duran 7 días)', 4500);
      if (d.username === (me || '')) return toast('⚔️ Este es tu propio reto: mándaselo a un amigo', 4500);
      try { localStorage.setItem('lgv_duel', JSON.stringify({ id: rid, user: d.username, m: d.minutes })); } catch (e) {}
      setTimeout(() => toast(`⚔️ @${d.username} te retó en el ⚡ TRAMO TURBO: hizo ${d.minutes} min. ¡Gánale y llévate +10 min! (abre ⚡ ENERGÍA)`, 8000), 2500); }).catch(() => {}); }, 0); }
// 🎬 the last 6 seconds of your stretch as a vertical video (with the HUD), to share
function tramoRecorder(T, overlay, label) {
  if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) return null;
  const mime = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m)); if (!mime) return null;
  const cv = document.createElement('canvas'); cv.width = 540; cv.height = 960; const x = cv.getContext('2d');
  let rec, parts = [], on = false;
  const R = { blob: null, mime, ext: /mp4/.test(mime) ? 'mp4' : 'webm',
    start() { try { rec = new MediaRecorder(cv.captureStream(30), { mimeType: mime, videoBitsPerSecond: 3500000 }); } catch (e) { return; }
      rec.ondataavailable = (e) => e.data.size && parts.push(e.data); rec.onstop = () => { R.blob = new Blob(parts, { type: mime }); if (R.ready) R.ready(); }; rec.start(); on = true; },
    frame() { if (!on) return; const src = T.ren.domElement, sw = src.width, sh = src.height, k = Math.max(540 / sw, 960 / sh), w = sw * k, h = sh * k;
      x.drawImage(src, (540 - w) / 2, (960 - h) / 2, w, h); const o = overlay, ok = Math.max(540 / o.width, 960 / o.height);
      x.drawImage(o, (540 - o.width * ok) / 2, (960 - o.height * ok) / 2, o.width * ok, o.height * ok);
      x.font = '900 30px "Arial Black", sans-serif'; x.textAlign = 'center'; x.lineWidth = 7; x.strokeStyle = '#1A0A10'; x.fillStyle = '#FFD23F'; x.lineJoin = 'round';
      x.strokeText(label, 270, 905, 520); x.fillText(label, 270, 905, 520); },
    stop() { if (on) { on = false; try { rec.stop(); } catch (e) {} } } };
  return R;
}
function markShare() { if (token) rpc('lgv_mission_share', { p_token: token }).then(() => { if (MIS) MIS.shared = true; }).catch(() => {}); }
async function shareFile(blob, name, text) {
  markShare();
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], text }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast('📥 Guardado: súbelo a tu historia y etiqueta a @lagranvuelta_', 5500);
}
// 🔊 SOUND: everything made on the fly with WebAudio (no files to load). 🎵 suave (default) · 👾 arcade · 🔇 sin sonido,
// a volume and the 🎶 TURBO music on/off, all remembered on this device. Browsers only allow sound after the first touch.
const SND = (() => {
  const LS = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch (e) { return d; } };
  const SV = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
  let ac = null, nb = null, mg = null, on = LS('lgv_snd', '1') !== '0', pack = LS('lgv_pack', 'suave'), vol = Math.max(0, Math.min(1, +LS('lgv_vol', '0.7') || 0.7)), music = LS('lgv_music', '1') !== '0';
  const ctx = () => { if (!ac) { try { ac = new (window.AudioContext || window.webkitAudioContext)(); mg = ac.createGain(); mg.gain.value = vol; mg.connect(ac.destination); } catch (e) { return null; } }
    if (ac.state === 'suspended') ac.resume(); return ac; };
  const arc = () => pack === 'arcade', rv = () => 0.94 + Math.random() * 0.12;   // a little different every time, so nothing sounds repeated
  const tone = (f0, f1, dur, type = 'sine', v = 0.2, delay = 0, dest) => { const a = on && ctx(); if (!a) return;
    const t = a.currentTime + delay, o = a.createOscillator(), g = a.createGain(); o.type = type;
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(v, t + 0.006); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(dest || mg); o.start(t); o.stop(t + dur + 0.02); };
  const nbuf = (a) => { if (!nb) { nb = a.createBuffer(1, a.sampleRate * 2, a.sampleRate); const d = nb.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; } return nb; };
  const noise = (dur, f, q, v, delay = 0, att = 0.005, type = 'bandpass', dest) => { const a = on && ctx(); if (!a) return;
    const t = a.currentTime + delay, s = a.createBufferSource(), fl = a.createBiquadFilter(), g = a.createGain(); s.buffer = nbuf(a); fl.type = type; fl.frequency.value = f; fl.Q.value = q;
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(v, t + att); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(fl).connect(g).connect(dest || mg); s.start(t, Math.random()); s.stop(t + dur + 0.05); };
  const sweep = (dur, f0, f1, v, delay = 0) => { const a = on && ctx(); if (!a) return;
    const t = a.currentTime + delay, s = a.createBufferSource(), fl = a.createBiquadFilter(), g = a.createGain(); s.buffer = nbuf(a); fl.type = 'bandpass'; fl.Q.value = 1.6;
    fl.frequency.setValueAtTime(f0, t); fl.frequency.exponentialRampToValueAtTime(f1, t + dur * 0.6); fl.frequency.exponentialRampToValueAtTime(f0, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(v, t + dur * 0.55); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(fl).connect(g).connect(mg); s.start(t, Math.random()); s.stop(t + dur + 0.05); };
  const PENTA = [523, 587, 659, 784, 880, 1047, 1175, 1319];
  const pk = (L) => L[Math.floor(Math.random() * L.length)];
  let lastTick = 0, lastReact = 0;
  const ui = {
    tick() { const n = performance.now(); if (n - lastTick < 70) return; lastTick = n; const k = rv();
      arc() ? tone(880 * k, 900 * k, 0.035, 'square', 0.03) : tone(1500 * k, 1250 * k, 0.045, 'sine', 0.045); },
    pop() { const f = pk([523, 587, 659]); if (arc()) { tone(f, f * 1.5, 0.08, 'square', 0.04); tone(f * 1.5, f * 2, 0.1, 'square', 0.035, 0.07); }
      else { tone(f, f * 2, 0.14, 'sine', 0.07); tone(f * 1.5, f * 3, 0.16, 'triangle', 0.035, 0.05); } },
    chime() { const i = Math.floor(Math.random() * 5), a = PENTA[i], b = PENTA[i + 2];
      if (arc()) { tone(a, a, 0.07, 'square', 0.03); tone(b, b, 0.1, 'square', 0.03, 0.08); }
      else { tone(a, a * 1.002, 0.45, 'sine', 0.045); tone(b, b * 1.002, 0.55, 'sine', 0.035, 0.1); } },
    react() { const n = performance.now(); if (n - lastReact < 400) return; lastReact = n; const k = rv(); tone(500 * k, 950 * k, 0.12, arc() ? 'square' : 'sine', arc() ? 0.025 : 0.05); },
    whoosh() { sweep(0.7, 300, 1900, 0.05); },
    gold() { (arc() ? [784, 988, 1175, 1568] : [659, 784, 988, 1319]).forEach((f, i) => tone(f, f * 1.01, 0.3, arc() ? 'square' : 'triangle', arc() ? 0.04 : 0.08, i * 0.09)); },
    thunder(far = 800) { const k = Math.max(0.35, 1 - far / 2000); noise(2.6, 90, 0.6, 0.32 * k, 0, 0.02, 'lowpass'); noise(1.8, 160, 0.8, 0.22 * k, 0.12, 0.05, 'lowpass'); noise(0.35, 900, 0.7, 0.12 * k, 0, 0.003); tone(55, 32, 2.2, 'sine', 0.16 * k, 0.05); },
    beat() { tone(70, 45, 0.16, 'sine', 0.3); tone(62, 40, 0.18, 'sine', 0.24, 0.22); },
    gust() { sweep(2.6, 180, 900, 0.08); sweep(2.2, 400, 1600, 0.04, 0.6); },
    wind() { sweep(1.8, 250, 1400, 0.11); sweep(1.4, 500, 2200, 0.06, 0.5); noise(1.6, 3200, 0.7, 0.035, 0.1, 0.4, 'highpass'); tone(660, 330, 1.4, 'sine', 0.03, 0.2); tone(990, 495, 1.4, 'sine', 0.02, 0.35); },
    sting() { sweep(0.9, 260, 2600, 0.12); tone(120, 50, 0.45, 'sine', 0.18, 0.5); const r = pk([0, 2, 5, 7]), f = (x) => 392 * Math.pow(2, (x + r) / 12);
      [0, 4, 7, 12].forEach((x, i) => tone(f(x), f(x) * 1.003, 0.5, arc() ? 'square' : 'triangle', arc() ? 0.03 : 0.06, 0.5 + i * 0.05)); },
  };
  // 🎶 MUSIC THAT FOLLOWS THE STORY. Four moods; a change waits for the next bar, so it always lands on the beat:
  //   epic    (TURBO, overtakes, the leader): sporty action, 140 bpm, kick + claps + pumping bass + power stabs + riff
  //   run     (someone running): upbeat and bright, 118 bpm, major key
  //   tension (duels, someone running out of hours): 122 bpm, pulsing 16th bass, heartbeat kick, risers
  //   calm    (someone walking): slow and a bit sad, 80 bpm, soft pads and a sparse melody, almost no drums
  // Everything changes all the time (8 bars of a progression, then another; the melody is picked at random over the chord).
  const MOODS = {
    epic: { bpm: 140, maj: false, progs: [[0, 8, 3, 10], [0, 10, 8, 10], [0, 5, 8, 7], [8, 10, 0, 0], [0, 3, 10, 8]], kick: 4, clap: true, hats: 1, bass: 'pump', stabs: true, riff: 0.7, pad: 0, vol: 0.55 },
    run: { bpm: 118, maj: true, progs: [[0, 7, 9, 5], [5, 0, 7, 9], [0, 5, 9, 7], [9, 5, 0, 7]], kick: 4, clap: true, hats: 1, bass: 'pump', stabs: false, riff: 0.6, pad: 0.6, vol: 0.5 },
    tension: { bpm: 122, maj: false, progs: [[0, 0, 8, 7], [0, 1, 0, 8], [0, 8, 1, 7]], kick: 2, clap: false, hats: 2, bass: 'pulse', stabs: false, riff: 0.22, pad: 1, vol: 0.5 },
    calm: { bpm: 80, maj: false, progs: [[0, 8, 3, 10], [0, 5, 8, 7], [8, 3, 10, 0]], kick: 0, clap: false, hats: 0, bass: 'long', stabs: false, riff: 0.32, pad: 1.3, vol: 0.45 },
  };
  const MINOR = new Set([0, 5, 7]), MAJ_MINOR = new Set([2, 4, 9]);  // which degrees are minor chords (minor key / major key)
  const RIFF = [0, 3, 5, 7, 10, 12, 15], RIFF_MAJ = [0, 2, 4, 7, 9, 12, 14];   // pentatonic
  const nf = (x) => 220 * Math.pow(2, x / 12);
  let mus = null;
  const kick = (t, d, v) => { const o = ac.createOscillator(), g = ac.createGain(); o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.14);
    g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.22); o.connect(g).connect(d); o.start(t); o.stop(t + 0.24); };
  const nz = (t, d, v, dur, f, type = 'highpass', q = 0.7) => { const s = ac.createBufferSource(), fl = ac.createBiquadFilter(), g = ac.createGain(); s.buffer = nbuf(ac); fl.type = type; fl.frequency.value = f; fl.Q.value = q;
    g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur); s.connect(fl).connect(g).connect(d); s.start(t, Math.random()); s.stop(t + dur + 0.02); };
  const nt = (f, t, dur, type, v, d, cut) => { const o = ac.createOscillator(), g = ac.createGain(); o.type = type; o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(v, t + 0.008); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    if (cut) { const fl = ac.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.value = cut; o.connect(fl).connect(g); } else o.connect(g); g.connect(d); o.start(t); o.stop(t + dur + 0.02); };
  const pad = (f, t, dur, v, d) => { const o = ac.createOscillator(), o2 = ac.createOscillator(), g = ac.createGain(), fl = ac.createBiquadFilter(); o.type = 'triangle'; o2.type = 'sine';
    o.frequency.value = f; o2.frequency.value = f * 1.004; fl.type = 'lowpass'; fl.frequency.value = 1400;
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(v, t + dur * 0.3); g.gain.linearRampToValueAtTime(0.0001, t + dur);
    o.connect(fl); o2.connect(fl); fl.connect(g).connect(d); o.start(t); o2.start(t); o.stop(t + dur + 0.05); o2.stop(t + dur + 0.05); };
  function sched(m) {
    let s = m.step % 16; const t = m.t, A = arc();
    if (s === 0 && m.want && m.want !== m.mood) { const was = m.mood; m.mood = m.want; const M = MOODS[m.mood];   // the mood changes on the first beat of a bar
      m.st = 60 / M.bpm / 4; m.prog = pk(M.progs); m.bar0 = Math.floor(m.step / 16); if (was) nz(t, m.g, 0.06, 0.9, 4000, 'highpass'); }
    const M = MOODS[m.mood], st = m.st, bar = Math.floor(m.step / 16) - (m.bar0 || 0);
    if (s === 0) { if (bar && bar % 8 === 0) { m.prog = pk(M.progs); m.key = pk([0, 0, 2, -2, 3]); m.half = Math.random() < 0.25; }
      const RF = M.maj ? RIFF_MAJ : RIFF, dens = M.riff;           // a melody for this bar, picked at random over the chord
      m.pat = Array.from({ length: 16 }, (_, i) => (i % 2 === 0 ? (Math.random() < dens ? pk(RF) : -1) : Math.random() < dens * 0.28 ? pk(RF) : -1)); }
    const deg = m.prog[bar % 4], root = deg + m.key + (M.maj ? 3 : 0), third = (M.maj ? MAJ_MINOR : MINOR).has(deg) ? 3 : 4, ph = bar % 8;
    const breakdown = m.half && ph >= 4 && ph < 6 && m.mood === 'epic';
    if (M.kick === 4 && s % 4 === 0 && !breakdown) kick(t, m.g, A ? 0.2 : 0.16);
    if (M.kick === 2 && (s === 0 || s === 3 || s === 8)) kick(t, m.g, s === 3 ? 0.07 : 0.13);   // tension: a heartbeat
    if (M.clap && (s === 4 || s === 12)) { nz(t, m.g, A ? 0.09 : 0.07, 0.12, 1500, 'bandpass', 0.8); nz(t + 0.008, m.g, 0.04, 0.09, 2400, 'bandpass', 1); }
    if (M.hats === 1 && s % 2 === 1) nz(t, m.g, s % 4 === 3 ? 0.03 : 0.018, 0.035, 8000);
    if (M.hats === 2) nz(t, m.g, s % 4 === 2 ? 0.022 : 0.01, 0.03, 9000);
    if (M.bass === 'pump' && s % 2 === 0) nt(nf(root - 24 + (s % 4 === 2 ? 12 : 0)), t, st * 1.6, A ? 'square' : 'sawtooth', A ? 0.04 : 0.05, m.g, A ? 0 : 700);
    if (M.bass === 'pulse') nt(nf(root - 24), t, st * 0.9, 'sawtooth', 0.035, m.g, 500);
    if (M.bass === 'long' && s === 0) nt(nf(root - 24), t, st * 15, 'triangle', 0.07, m.g);
    if (M.pad && s === 0) [0, third, 7].forEach((x) => pad(nf(root + x), t, st * 16, 0.012 * M.pad, m.g));
    if (M.stabs && (s === 0 || s === 6 || s === 10) && !breakdown) [0, third, 7].forEach((x) => nt(nf(root + x), t, st * 1.5, 'sawtooth', 0.018, m.g, A ? 3200 : 1800));
    const r = m.pat[s]; if (r >= 0 && !breakdown && (ph >= 2 || m.mood !== 'epic'))
      nt(nf(root + r + 12), t, st * (m.mood === 'calm' ? 3.5 : 1.3), A ? 'square' : m.mood === 'calm' ? 'sine' : 'triangle', A ? 0.02 : m.mood === 'calm' ? 0.045 : 0.035, m.g, A ? 0 : 3000);
    if (m.mood !== 'calm' && ph === 7 && s >= 8) nz(t, m.g, 0.008 + (s - 8) * 0.006, st * 1.2, 1200 + (s - 8) * 700, 'bandpass', 1.5);   // riser before the change
    if (m.mood === 'tension' && ph === 3 && s >= 8) nz(t, m.g, 0.006 + (s - 8) * 0.005, st * 1.2, 900 + (s - 8) * 600, 'bandpass', 2);
    if (m.mood === 'epic' && ph === 0 && s === 0 && bar) nz(t, m.g, 0.08, 0.8, 4000, 'highpass');                              // crash
  }
  function crowdSet(want) {                                        // 👥 a quiet crowd at the side of the track while the TURBO lasts
    if (!want) { if (crowdSet.n) { const n = crowdSet.n; try { n.g.gain.setTargetAtTime(0.0001, ac.currentTime, 0.5); } catch (e) {} setTimeout(() => { try { n.s.stop(); } catch (e) {} }, 3000); clearTimeout(crowdSet.t); crowdSet.n = null; } return; }
    if (crowdSet.n) return; const a = ctx(); if (!a) return;
    const s = a.createBufferSource(), fl = a.createBiquadFilter(), g = a.createGain(); s.buffer = nbuf(a); s.loop = true; fl.type = 'bandpass'; fl.frequency.value = 900; fl.Q.value = 0.5;
    g.gain.setValueAtTime(0.0001, a.currentTime); g.gain.linearRampToValueAtTime(0.018, a.currentTime + 3); s.connect(fl).connect(g).connect(mg); s.start();
    crowdSet.n = { s, g };
    const cheer = () => { if (!crowdSet.n) return; noise(2.2, 1300, 0.6, 0.05, 0, 0.6); crowdSet.t = setTimeout(cheer, 14000 + Math.random() * 14000); }; crowdSet.t = setTimeout(cheer, 6000); }
  function musicSet(want, mood) {
    crowdSet(want && on && !document.hidden && TURBO_ON);
    if (mus && mood && MOODS[mood]) mus.want = mood;
    if (!want || !on || !music || document.hidden) { if (mus) { clearInterval(mus.iv); const g = mus.g; try { g.gain.setTargetAtTime(0.0001, ac.currentTime, 0.4); } catch (e) {} setTimeout(() => { try { g.disconnect(); } catch (e) {} }, 2500); mus = null; } return; }
    if (mus) return; const a = ctx(); if (!a) return;
    const g = a.createGain(); g.gain.setValueAtTime(0.0001, a.currentTime); g.gain.linearRampToValueAtTime(0.55, a.currentTime + 2); g.connect(mg);
    const md = MOODS[mood] ? mood : 'epic';
    mus = { g, step: 0, t: a.currentTime + 0.15, st: 60 / MOODS[md].bpm / 4, mood: md, want: md, prog: pk(MOODS[md].progs), key: 0, pat: [], half: false };
    const m = mus; m.iv = setInterval(() => { if (mus !== m) return; while (m.t < a.currentTime + 0.3) { try { sched(m); } catch (e) {} m.t += m.st; m.step++; } }, 60);
  }
  // 👟 footsteps of the runner you are watching up close: soft, a little different each one (running, walking, faster in TURBO)
  let lastFoot = 0;
  const foot = (running, turbo) => { const a = on && ac && ac.state === 'running' && ac; if (!a) return; const n = performance.now(); if (n - lastFoot < 90) return; lastFoot = n;
    const k = rv(), v = (running ? (turbo ? 0.05 : 0.04) : 0.028) * (0.8 + Math.random() * 0.4);
    noise(running ? 0.05 : 0.07, (running ? 1100 : 750) * k, 1.1, v, 0, 0.002, 'bandpass'); tone(95 * k, 55, 0.06, 'sine', v * 0.9); };
  return { get on() { return on; }, get pack() { return on ? pack : 'off'; }, get vol() { return vol; }, get music() { return music; },
    wake: () => on && ctx(), ready: () => !!(on && ac && ac.state === 'running'),
    toggle() { on = !on; SV('lgv_snd', on ? '1' : '0'); if (on) ctx(); musicSet(on && (TURBO_ON || !!window.__dirOn)); return on; },
    set(pp) { if (pp === 'off') on = false; else { on = true; pack = pp; SV('lgv_pack', pp); } SV('lgv_snd', on ? '1' : '0'); if (on) { ctx(); ui.pop(); } musicSet(on && (TURBO_ON || !!window.__dirOn)); },
    setVol(v) { vol = v; SV('lgv_vol', String(v)); if (mg) mg.gain.setTargetAtTime(v, ac.currentTime, 0.05); },
    setMusic(b) { music = b; SV('lgv_music', b ? '1' : '0'); musicSet(b && (TURBO_ON || !!window.__dirOn)); },
    ui,
    turbo: () => { const r = pk([0, 2, 5, 7, -3]), f = (x) => 523.25 * Math.pow(2, (x + r) / 12), A = arc();
      sweep(1.5, 300, 3200, 0.22); tone(70, 240, 1.3, A ? 'square' : 'sawtooth', 0.06); noise(0.5, 120, 0.7, 0.3, 0.02);
      const run = pk([[0, 4, 7, 12], [0, 7, 12, 16], [0, 4, 7, 11, 12], [7, 4, 7, 12]]);
      run.forEach((x, i) => tone(f(x), f(x) * 1.01, 0.22, A ? 'square' : 'triangle', A ? 0.05 : 0.09, 0.55 + i * 0.09)); tone(f(12), f(12) * 1.003, 0.8, 'triangle', 0.1, 0.6 + run.length * 0.09); },
    drone: musicSet, foot,
    step: () => noise(0.05, 700 + Math.random() * 300, 1.4, 0.07),
    beep: (go) => tone(go ? 988 : 523, go ? 990 : 524, go ? 0.4 : 0.15, 'square', 0.07),
    hop: () => tone(300, 640, 0.14, 'triangle', 0.1),
    bling: () => { tone(988, 1976, 0.12, 'triangle', 0.16); tone(1319, 2637, 0.2, 'triangle', 0.11, 0.07); },
    water: () => tone(480, 1150, 0.16, 'sine', 0.2),
    hit: () => { noise(0.25, 170, 0.8, 0.5); tone(150, 45, 0.28, 'sine', 0.35); },
    combo: (n) => [0, 1, 2].forEach((i) => { const f = 660 * Math.pow(1.26, i) * (n > 2 ? 1.33 : 1); tone(f, f * 1.01, 0.11, 'square', 0.06, i * 0.06); }),
    gold: () => [784, 988, 1175, 1568].forEach((f, i) => tone(f, f * 1.01, 0.22, 'triangle', 0.14, i * 0.08)),
    woof: () => { tone(430, 210, 0.12, 'sawtooth', 0.09); tone(410, 200, 0.12, 'sawtooth', 0.08, 0.17); },
    swish: () => tone(820, 420, 0.09, 'sine', 0.05),
    cheer: () => { noise(2.6, 1300, 0.6, 0.3, 0, 0.5); noise(2.2, 2600, 1.2, 0.12, 0.25, 0.4); } };
})();
{ const m = document.getElementById('sndMenu'), btn = document.getElementById('sndBtn'), vol = document.getElementById('sndVol'), mu = document.getElementById('sndMus');
  const sync = () => { m.querySelectorAll('[data-sp]').forEach((b) => b.classList.toggle('on', b.dataset.sp === SND.pack)); vol.value = SND.vol; mu.checked = SND.music;
    btn.textContent = SND.on ? '🔊' : '🔇'; const tb = document.querySelector('#boost .snd'); if (tb) tb.textContent = SND.on ? '🔊' : '🔇'; };
  window.openSnd = (e) => { if (e) e.stopPropagation(); sync();
    const src = e && e.target && e.target.closest ? e.target.closest('#sndBtn, [data-snd]') : null, rc = src && src.getBoundingClientRect();   // right under the button you tapped
    if (rc && rc.width && innerWidth > 760) { m.style.top = Math.min(innerHeight - 190, rc.bottom + 6) + 'px'; m.style.right = Math.max(6, innerWidth - rc.right) + 'px'; if (rc.top > innerHeight / 2) m.style.top = Math.max(6, rc.top - 186) + 'px'; }
    else { m.style.top = ''; m.style.right = ''; }
    m.classList.toggle('open'); };
  btn.onclick = window.openSnd;
  m.querySelectorAll('[data-sp]').forEach((b) => (b.onclick = () => { SND.set(b.dataset.sp); sync(); }));
  vol.oninput = () => SND.setVol(+vol.value); vol.onchange = () => SND.ui.chime();
  mu.onchange = () => SND.setMusic(mu.checked);
  addEventListener('pointerdown', (e) => { if (m.classList.contains('open') && !m.contains(e.target) && e.target !== btn && !e.target.closest('[data-snd]')) m.classList.remove('open'); });
  sync(); }
// 🔊 a soft click on every button, a chime with every notice, a pop when a card opens
document.addEventListener('click', (e) => { if (e.target.closest('button, a.ebtn, a.golike, .chip') && !e.target.closest('#sndMenu')) try { SND.ui.tick(); } catch (x) {} }, true);
// 📸 your result as a story-sized image (1080×1920) to post and tag @lagranvuelta_
async function tramoShare(r, mins, G, shot, ch) {
  const W = 1080, H = 1920, cv = document.createElement('canvas'); cv.width = W; cv.height = H; const x = cv.getContext('2d');
  const k = Math.max(W / shot.width, H / shot.height), sw = shot.width * k, sh = shot.height * k; x.drawImage(shot, (W - sw) / 2, (H - sh) / 2, sw, sh);
  const gr = x.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, 'rgba(26,10,16,.8)'); gr.addColorStop(0.28, 'rgba(26,10,16,0)'); gr.addColorStop(0.6, 'rgba(26,10,16,0)'); gr.addColorStop(1, 'rgba(26,10,16,.9)');
  x.fillStyle = gr; x.fillRect(0, 0, W, H);
  const txt = (t, y, px, col, lw) => { x.font = `900 ${px}px "Arial Black", sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.lineJoin = 'round';
    x.lineWidth = lw; x.strokeStyle = '#1A0A10'; x.strokeText(t, W / 2, y, W - 80); x.fillStyle = col; x.fillText(t, W / 2, y, W - 80); };
  txt('⚡ TRAMO TURBO', 150, 96, '#FFD23F', 16); txt('@' + r.user + (r.pos ? ` · #${r.pos} en la carrera` : ''), 265, 56, '#ffffff', 12);
  txt(`+${mins} min`, 1400, 200, '#FFD23F', 24); txt('a 60 km/h en La Gran Vuelta', 1545, 52, '#ffffff', 10);
  txt(`${G.hits ? `😣 ${G.hits} tropiezo${G.hits > 1 ? 's' : ''}` : '🏆 sin tropezar'} · 🔥 combo ${G.best}`, 1640, 48, '#7FD3FF', 10);
  if (ch) { txt(ch.line, 1740, 64, '#FF7A7A', 14); txt('lagranvuelta.com · @lagranvuelta_', 1850, 44, '#FFD23F', 10); }
  else { txt('¿Me ganas? lagranvuelta.com', 1785, 58, '#ffffff', 12); txt('@lagranvuelta_', 1860, 44, '#FFD23F', 10); }
  const blob = await new Promise((ok) => cv.toBlob(ok, 'image/png'));
  await shareFile(blob, ch ? 'reto-tramo-turbo.png' : 'tramo-turbo.png', ch ? ch.text : `Hice +${mins} min en el ⚡ TRAMO TURBO de La Gran Vuelta. ¿Me ganas? https://lagranvuelta.com @lagranvuelta_`);
}
function runTramo(r, id, left) {
  const box = document.getElementById('tramo'), cv = document.getElementById('tramoCv'), c = cv.getContext('2d');
  box.dataset.k = id === 'race' ? 'carrera' : id === 'gp' ? 'circuitos' : 'tramo';   // (📊 usoScreen)
  const lead = r.pos === 1, top = r.pos <= 3;
  const shirt = lead ? '#FFD23F' : top ? '#FFFFFF' : ['#7CFF6A', '#3EC4B4', '#F27A9A', '#B48CE8', '#F29A4A'][Math.floor(hash(r.user, 3) * 5)];
  const skin = ['#F5C9A0', '#E0A47A', '#C0845A', '#8E5B3C'][Math.floor(hash(r.user, 5) * 4)];
  const RND = seeded('lgv-tramo-' + cdmxDay(nowMin())), dow = cdmxDow(), first = localStorage.getItem('lgv_tut') !== '1';
  const G = { lane: 2, lx: 2, y: 0, vy: 0, dist: 0, speed: 0, t: first ? -5 : -3, items: [], next: 0.6, imp: 0, cans: 0, canSpawns: 0, hits: 0, stumble: 0, emo: '', emoT: 0, done: false,
    combo: 0, mult: 1, best: 0, shake: 0, goldT: 10 + RND() * 22, gold: false, pops: [], rec: 'v5', recN: 0, ghosts: {}, stepD: 0, beepN: first ? 6 : 4, place: '',
    ease: 0, powers: 0, magnet: 0, shield: false, rocket: 0, passed: 0, first, special: dow === 'Sat' ? 'noche' : dow === 'Sun' ? 'lluvia' : '' };
  const race = id === 'race'; G.race = race;
  const gp = id === 'gp' ? GPRUN : null; G.gp = gp; if (gp && location.hash === '#gpdemo') { window.__G = G; window.__T3 = () => T3; }                 // 🏎️ GRAN PREMIO: a themed circuit (own obstacles and reto) on foot or in a vehicle, practice only
  if (gp) { G.special = gp.c.night ? 'noche' : ''; G.vk = gp.v.v; }                       // 🏁 CARRERA DEL DÍA: the same stretch, against the best recordings of today
  if (race) { G.theme = raceTheme(); G.special = G.theme.sp || ''; }   // 🎨 the theme of the day (same for everybody)
  const duel = !race && !gp && r.user === me ? duelGet() : null;
  if (duel && duel.user !== r.user) rpc('lgv_duel', { p_id: duel.id }).then((d) => { if (d && d.ghost) G.ghosts.duel = ghostOf(d.ghost, d.minutes, `⚔️ @${d.username} · ${d.minutes} min`, d.username); }).catch(() => {});
  G.circ = gp ? Object.assign({}, gp.c) : circPick(); G.course = lgvCircuit(gp ? 'gp_' + gp.c.id : G.circ.id === 'dia' ? cdmxDay(nowMin()) : G.circ.id, G.circ);   // 🏁 the circuit you chose (only the look: same obstacles for everyone)
  if ((TEST || location.hash === '#tramodemo') && race) window.__G = G;                                   // (#tramotest: to inspect the race)
  if (id === 'demo') { window.__G = G; if (window.__SP !== undefined) G.special = window.__SP; }                                  // (demo only: to inspect the stretch)
  // 👻 ghosts: 2 letters per 0.1 s (lane+jump, speed) → replayed next to you
  const ghostOf = (str, m, label, user) => { if (!str || str.length < 40) return null; const gs = [], dist = []; let acc = 0;
    const off = str.startsWith('v5') ? 0 : 1; if (!off) str = str.slice(2);                     // (old 3-lane runs: v5 marks the 5-lane ones)
    for (let i = 0; i + 1 < str.length; i += 2) { const a = str.charCodeAt(i) - 97, v = parseInt(str[i + 1], 36) || 0; gs.push({ lane: Math.max(0, Math.min(4, (a >> 1) + off)), air: a & 1 }); dist.push(acc); acc += v * 0.1; }
    return { s: gs, dist, n: gs.length, m, label, user }; };
  if (!race && !gp) try { const mine = JSON.parse(localStorage.getItem('lgv_ghost_' + r.user) || 'null'); if (mine) G.ghosts.me = ghostOf(mine.g, mine.m, `👻 TU RÉCORD · ${mine.m} min`, r.user); } catch (e) {}
  // from the database: today's #1 and your best ever (on any phone or computer where you're verified); the phone copy is only a backup
  const RCOL = [0xFFD23F, 0xFF5A5A, 0x7CFF6A, 0xB48CE8, 0xFF9A3A, 0x3EC4B4, 0xF27A9A];
  if (race) rpc('lgv_race_day', { p_token: token || null }).then((d) => { if (!d) return; G.raceDay = d;
    (d.ghosts || []).forEach((x, i) => { if (x.u === r.user || i > 6) return; const gh = ghostOf(x.g, x.d, `${i + 1}º @${x.u}`, x.u); if (gh) G.ghosts['r' + i] = Object.assign(gh, { col: RCOL[i], css: '#' + RCOL[i].toString(16).padStart(6, '0') }); });
    if (d.mine && d.mine.g) { const gh = ghostOf(d.mine.g, d.mine.d, '👻 TU MEJOR', r.user); if (gh) G.ghosts.me = Object.assign(gh, { css: '#7FD3FF' }); } }).catch(() => {});
  // 🤝 your team's best runs of today run next to you, in green (creator, 2026-12-06)
  { const rd = rduelGet(); if (race && rd && rd.u !== (me || '').toLowerCase()) rpc('lgv_race_ghost', { p_user: rd.u }, true).then((x) => { if (!x || !x.g) return; const gh = ghostOf(x.g, x.d, `⚔️ @${rd.u}`, rd.u); if (gh) { G.ghosts.duel = Object.assign(gh, { css: '#FF5A5A' }); G.duelU = rd.u; G.duelD = x.d; } }).catch(() => {}); }
  if (race && token && me && typeof crewOf === 'function' && crewOf(me)) rpc('lgv_race_team', { p_token: token }, true).then((L) => { (Array.isArray(L) ? L : []).slice(0, 4).forEach((x, i) => {
    if (!x || x.u === r.user.toLowerCase()) return; const gh = ghostOf(x.g, x.d, `🤝 @${x.u}`, x.u); if (gh) G.ghosts['t' + i] = Object.assign(gh, { col: 0x5CFF8A, css: '#5CFF8A' }); }); }).catch(() => {});
  if (!race && !gp) rpc('lgv_ghost_top', { p_token: (r.user === me && token) || null }).then((t) => { if (!t) return;
    if (t.ghost && t.username !== r.user) G.ghosts.top = ghostOf(t.ghost, t.minutes, `👑 @${t.username} · ${t.minutes} min`, t.username);
    const m = t.mine; if (m && m.ghost && (!G.ghosts.me || m.minutes >= G.ghosts.me.m)) G.ghosts.me = ghostOf(m.ghost, m.minutes, `👻 TU RÉCORD · ${m.minutes} min`, r.user); }).catch(() => {});
  SND.wake();
  const sb = document.getElementById('tramoSnd'); sb.textContent = SND.on ? '🔊' : '🔇';
  sb.onclick = (e) => { e.stopPropagation(); sb.textContent = SND.toggle() ? '🔊' : '🔇'; };
  let W = 0, H = 0, last = performance.now(), raf = 0;
  const size = () => { const d = Math.min(2, devicePixelRatio || 1); W = innerWidth; H = innerHeight; cv.width = W * d; cv.height = H * d; c.setTransform(d, 0, 0, d, 0, 0); if (T3) T3.resize(W, H); };
  size(); addEventListener('resize', size);
  TR.on = true; box.style.display = 'block'; document.getElementById('tramoEnd').style.display = 'none';
  document.getElementById('tramoHint').style.display = localStorage.getItem('lgv_tut') !== '1' ? 'none' : 'block';   // (first time: an animated hand shows how)
  const emote = (e) => { G.emo = e; G.emoT = 0.9; };
  const jump = () => { if (G.t < 0 || G.done) return; if (G.y <= 0.01) { G.vy = G.spring > 0 ? 11.6 : 9.2; SND.hop(); } };   // 🦘 higher with the spring
  const move = (d) => { if (G.t < 0 || G.done) return; const was = G.lane; G.lane = Math.max(0, Math.min(4, G.lane + d)); if (G.lane !== was) { SND.swish && SND.swish(); FX.dust(G); } else G.shake = Math.max(G.shake, 0.12); };
  let p0 = null;
  cv.onpointerdown = (e) => { p0 = { x: e.clientX, y: e.clientY }; SND.wake(); };
  cv.onpointerup = (e) => { if (!p0) return; const dx = e.clientX - p0.x, dy = e.clientY - p0.y; p0 = null;
    if (Math.abs(dx) > 28 && Math.abs(dx) > Math.abs(dy)) move(Math.sign(dx)); else jump(); };
  const key = (e) => { if (!TR.on) return;
    if (['ArrowLeft', 'a', 'A'].includes(e.key)) move(-1); else if (['ArrowRight', 'd', 'D'].includes(e.key)) move(1);
    else if ([' ', 'ArrowUp', 'w', 'W'].includes(e.key)) jump(); else return; e.preventDefault(); };
  addEventListener('keydown', key);
  const close = () => { TR.on = false; cancelAnimationFrame(raf); if (REC) REC.stop(); removeEventListener('resize', size); removeEventListener('keydown', key); box.style.display = 'none'; };
  document.getElementById('tramoX').onclick = () => { if (G.done || confirm('¿Salir del tramo? Se cuenta como jugado y no ganas nada.')) close(); };

  // what comes at you: more kinds of obstacles as the stretch goes on (dogs from 8 s, big puddles from 14 s, barriers from 20 s)
  const spawn = () => {
    const lanes = [0, 1, 2, 3, 4].map((l) => [l, RND()]).sort((a, b) => a[1] - b[1]).map((q) => q[0]), k = RND(), D = 110;
    const pool = gp ? gp.c.obs.filter((o) => (o !== 'dog' || G.t > 6) && (o !== 'wall' || G.t > 12) && (o !== 'big' || G.t > 8))
      : ['cone', 'puddle', 'hurdle', 'cone', 'puddle', 'hurdle'].concat(G.t > 8 ? ['dog'] : [], G.t > 14 ? ['big'] : [], G.t > 20 ? ['wall', 'wall'] : [],
      G.special === 'lluvia' ? ['puddle', 'puddle', 'big'] : [], G.theme && G.theme.add ? G.theme.add(G.t) : []);
    const ob = (lane) => { const type = pool[Math.floor(RND() * pool.length)], f = RND();
      if (type === 'big') return { d: D, lane: Math.max(0.5, Math.min(3.5, lane + (f < 0.5 ? -0.5 : 0.5))), type };   // covers 2 lanes
      if (type === 'dog') { const dir = f < 0.5 ? 1 : -1; return { d: D, lane: dir > 0 ? -0.3 : 4.3, dir, type, fur: Math.floor(RND() * 4), chase: RND() < 0.4 }; }    // crosses the track (some chase you)
      return { d: D, lane, type }; };
    const put = (it) => { if (!G.race && G.ease > 0 && Math.random() < G.ease) return; G.items.push(it); };   // (in the race everyone gets the same stretch)   // 🤝 easier for who crashes a lot
    if (!G.gold && G.t >= G.goldT) { G.gold = true; G.items.push({ d: D, lane: lanes[0], type: 'gold' }); }
    else if (k < 0.6) { const a = ob(lanes[0]), two = RND() < 0.6, b = ob(lanes[1]), three = RND() < 0.4, cc = ob(lanes[2]); put(a);   // 5 lanes: up to 3 at once, always a way through
      if (G.t > 6 && two && a.type !== 'big' && b.type !== 'big' && !(a.type === 'wall' && b.type === 'wall')) put(b);
      if (G.t > 16 && two && three && ![a, b, cc].some((q) => q.type === 'big' || q.type === 'dog') && [a, b, cc].filter((q) => q.type === 'wall').length < 2) put(cc);
      if (RND() < 0.5) { const l = lanes[4]; for (let i = 0; i < 4; i++) G.items.push({ d: D + 6 + i * 3.2, lane: l, type: 'water', row: 1 }); } }   // 💧 a line of bottles in the free lane
    else if (k < 0.66 && G.t > 6 && G.powers < 3) { G.powers++; G.items.push({ d: D, lane: lanes[0], type: ['magnet', 'shield', 'rocket', 'turbo', 'spring'][Math.floor(RND() * 5)] }); }
    else if (k < 0.82 || G.canSpawns >= 4) G.items.push({ d: D, lane: lanes[0], type: 'water' });
    else { G.items.push({ d: D, lane: lanes[0], type: 'can' }); G.canSpawns++; }
    G.next = G.t + Math.max(0.42, 1.05 - G.t * 0.013) + RND() * 0.35;
  };
  const pick = (base, emo) => { G.combo++; G.best = Math.max(G.best, G.combo); const mult = G.combo >= 6 ? 3 : G.combo >= 3 ? 2 : 1;
    if (mult > G.mult) { G.pops.push({ txt: `🔥 ¡COMBO ×${mult}!`, col: '#FF7A1A', t: 1.2 }); SND.combo(mult); }
    G.mult = mult; G.imp += base * mult; emote(emo); };
  const step = (dt) => {
    if (G.t < 0) { G.t += dt; const nb = Math.max(0, Math.ceil(-G.t)); if (nb < G.beepN) { G.beepN = nb; SND.beep(nb === 0); }
      if (G.t >= 0) document.getElementById('tramoHint').style.display = 'none'; return; }
    G.t += dt;
    if (G.t >= TLEN) return finish();
    G.stumble -= dt; G.emoT -= dt; G.shake = Math.max(0, G.shake - dt * 1.6); G.ease = Math.max(0, G.ease - dt * 0.012);
    G.magnet = Math.max(0, G.magnet - dt); G.rocket = Math.max(0, G.rocket - dt); if (G.rocket > 0) G.imp += dt * 1.5;
    G.turbo = Math.max(0, (G.turbo || 0) - dt); G.spring = Math.max(0, (G.spring || 0) - dt);
    // 🐕‍🦺 JEFE DEL DÍA (creator, 2026-12-06): at 30 s a giant dog crosses the track; jump it at the right time or get out of its way (same for everyone)
    if (!G.bossOn && G.t >= 30 && (!gp || gp.c.boss)) { G.bossOn = true; G.items.push({ d: 110, lane: -0.6, dir: 1, type: 'dog', fur: 2, boss: true }); G.pops.push({ txt: '⚠️ ¡JEFE DEL DÍA: PERRO GIGANTE! salta o esquiva', col: '#FF5A5A', t: 2.4 }); try { SND.woof(); } catch (e) {} }
    for (const q of T3.rivals) if (!q.passed && q.z > 1.5) { q.passed = true; G.passed++; G.pops.push({ txt: `🏃 ¡Rebasaste a @${q.user}!`, col: '#7CFF6A', t: 1.4 }); SND.combo(1); }
    G.pops.forEach((q) => (q.t -= dt)); G.pops = G.pops.filter((q) => q.t > 0);
    const want = (G.rocket > 0 ? 42 : G.stumble > 0 ? 5 : 14 + G.t * 0.34 + (G.turbo > 0 ? 2.2 : 0)) * (G.vk || 1); G.speed += (want - G.speed) * Math.min(1, dt * 3);
    G.spin = Math.max(0, (G.spin || 0) - dt);   // faster and faster: ~29 at the end
    G.dist += G.speed * dt;
    while (G.recN <= G.t * 10 && G.recN < 460) { G.rec += String.fromCharCode(97 + G.lane * 2 + (G.y > 0.3 ? 1 : 0)) + Math.max(0, Math.min(35, Math.round(G.speed))).toString(36); G.recN++; }
    if (G.y <= 0.01 && G.stumble <= 0) { G.stepD += G.speed * dt; if (G.stepD > 4.2) { G.stepD = 0; SND.step(); } }
    if (G.y > 0 || G.vy > 0) { G.vy -= 28 * dt; G.y += G.vy * dt; if (G.y < 0) { G.y = 0; G.vy = 0; } }
    G.lx += (G.lane - G.lx) * Math.min(1, dt * 13);
    if (G.stumble <= 0) G.imp += dt * 0.6;
    for (const it of G.items) {
      it.d -= G.speed * dt;
      if (it.type === 'dog') {
        if (it.chase && !it.hit && it.d < 60 && it.d > 18) { const to = Math.sign(G.lx - it.lane); if (to) it.dir = to; }   // 🐕 this one comes after you
        it.lane += it.dir * dt * (it.hit ? 4 : it.chase ? 1.5 : it.boss ? 0.9 : 1.15);
        if (!it.hit && (it.lane < -0.3 || it.lane > 4.3)) { it.dir *= -1; it.lane = Math.max(-0.3, Math.min(4.3, it.lane)); }
        if (!it.barked && it.d < 45) { it.barked = true; it.bark = 1.2; SND.woof(); }
        it.bark = Math.max(0, (it.bark || 0) - dt); }
      if (G.magnet > 0 && !it.done && T3PICK.has(it.type) && it.d < 30) it.lane += (G.lx - it.lane) * Math.min(1, dt * 7);   // 🧲 pulls them to you
      // (creator, 2026-12-06: «a la par hay un obstáculo y siempre se tropieza»): when you already swiped away from it, what counts is the
      // lane you are going to, not where the runner still is mid-slide; a late dodge is a dodge
      const px = Math.abs(G.lane - G.lx) > 0.02 && Math.abs(G.lane - it.lane) >= (it.type === 'big' ? 1.0 : 0.6) && !T3PICK.has(it.type) ? G.lane : G.lx;
      // (creator, 2026-12-07: «me tropiezo con el agua y las vallas aunque voy en la línea correcta»): obstacles only hit you when you are
      // really in their lane (smaller box than the drawing); pickups keep the generous box so they are easy to grab
      const hitR = T3PICK.has(it.type) ? 0.42 : it.type === 'big' ? 0.85 : it.boss ? 0.8 : it.type === 'dog' ? 0.3 : 0.32;
      if (it.done || it.d > (it.boss ? 1.4 : T3PICK.has(it.type) ? 0.9 : 0.6) || it.d < (it.boss ? -1.0 : T3PICK.has(it.type) ? -0.6 : -0.35) || Math.abs(px - it.lane) > hitR) continue;
      // (creator, 2026-12-09: «voy corriendo y me cae un charco y me tropiezo»): a puddle used to be judged on ONE frame as it reached you,
      // so a jump a bit early or late counted as stepping in it. Now you only get wet if your feet touch the ground while you are over the water.
      if (T3WET.has(it.type) && !(G.rocket > 0 || G.shield) && (Math.abs(it.d) > (it.type === 'big' ? 0.75 : 0.42) || G.y >= 0.15)) continue;
      it.done = true;
      if (['magnet', 'shield', 'rocket', 'turbo', 'spring'].includes(it.type)) G.powUsed = (G.powUsed || 0) + 1;
      FX.burst(it, G); if (it.type === 'can') { G.cans++; pick(9, '⚡'); SND.bling(); }
      else if (it.type === 'water') { pick(4, '💧'); SND.water(); }
      else if (it.type === 'gold') { pick(17, '🏅'); SND.gold(); G.pops.push({ txt: '🏅 ¡MEDALLA DE ORO!', col: '#FFD23F', t: 1.6 }); }
      else if (it.type === 'ice' && G.y < 0.5 && !(G.rocket > 0 || G.shield)) { it.hit = true; const d0 = G.lane <= 0 ? 1 : G.lane >= 4 ? -1 : (Math.random() < 0.5 ? -1 : 1); G.lane += d0; G.shake = 0.25; G.combo = 0; G.mult = 1; G.hits++;   // 🧊 slips you one lane
        G.pops.push({ txt: '🧊 ¡TE RESBALASTE!', col: '#CFF1FF', t: 1 }); SND.swish && SND.swish(); }
      else if (it.type === 'magnet') { G.magnet = 6; pick(2, '🧲'); SND.gold(); G.pops.push({ txt: '🧲 ¡IMÁN! 6 s', col: '#FF6B6B', t: 1.4 }); }
      else if (it.type === 'shield') { G.shield = true; pick(2, '🛡️'); SND.gold(); G.pops.push({ txt: '🛡️ ¡ESCUDO! aguanta 1 choque', col: '#6FD0FF', t: 1.4 }); }
      else if (it.type === 'rocket') { G.rocket = 3; pick(2, '🚀'); SND.gold(); G.shake = 0.3; G.pops.push({ txt: '🚀 ¡COHETE!', col: '#FFD23F', t: 1.4 }); }
      else if (it.type === 'turbo') { G.turbo = 4; pick(2, '⚡'); SND.gold(); G.pops.push({ txt: '⚡ ¡TURBO! 4 s', col: '#FFE36B', t: 1.4 }); }
      else if (it.type === 'spring') { G.spring = 8; pick(2, '🦘'); SND.gold(); G.pops.push({ txt: '🦘 ¡SÚPER SALTO! 8 s · saltas hasta las vallas grandes', col: '#7CFF6A', t: 1.8 }); }
      else if ((G.rocket > 0 || G.shield) && G.y < t3Clear(it, G)) {   // 🚀/🛡️ smash through
        it.hit = true; if (it.type === 'dog') it.dir = it.lane < 2 ? -1 : 1; else if (!['puddle', 'big', 'lava', 'oil', 'ice'].includes(it.type)) { it.fly = true; it.ft = performance.now() / 1000; it.fx = Math.random() < 0.5 ? -1 : 1; }
        if (G.rocket <= 0) { G.shield = false; G.pops.push({ txt: '🛡️ ¡El escudo te salvó!', col: '#6FD0FF', t: 1.2 }); } G.shake = 0.3; SND.hit(); }
      else if (G.y < t3Clear(it, G)) {           // 💥 crash
        it.hit = true; const wet = ['puddle', 'big', 'lava', 'oil', 'ice'].includes(it.type);
        if (it.type === 'oil') { G.spin = 0.7; G.pops.push({ txt: '🛢️ ¡ACEITE! das vueltas', col: '#ffffff', t: 1 }); } else if (it.type === 'lava') G.pops.push({ txt: '🌋 ¡QUEMA!', col: '#FF7A3A', t: 1 });
        if (it.type === 'dog') it.dir = it.lane < 2 ? -1 : 1;                                 // the dog runs off
        else if (!wet) { it.fly = true; it.ft = performance.now() / 1000; it.fx = Math.random() < 0.5 ? -1 : 1; }
        G.stumble = it.type === 'wall' ? 1.1 : 0.85; G.hits++; G.imp = Math.max(0, G.imp - 7); G.shake = 0.55; G.ease = Math.min(0.45, G.ease + 0.12);
        if (G.combo >= 3) G.pops.push({ txt: '💔 combo perdido', col: '#ffffff', t: 1 }); G.combo = 0; G.mult = 1;
        emote(wet ? '💦' : '😣'); SND.hit(); if (navigator.vibrate) navigator.vibrate(120); G.flash = { t: 0.3, col: '229,57,53' }; FX.dust(G); }
      else { pick(it.boss ? 6 : 1.5, '💪'); if (it.boss) { G.bossOk = true; G.pops.push({ txt: '🏆 ¡LE GANASTE AL JEFE!', col: '#FFD23F', t: 1.6 }); }
        else if (it.type === 'wall' || it.type === 'dog' || it.type === 'hurdle') G.pops.push({ txt: it.type === 'dog' ? '🐕 ¡LO ESQUIVASTE!' : '😮 ¡POR POQUITO!', col: '#7FD3FF', t: 0.9 }); }
    }
    G.items = G.items.filter((it) => it.d > -4);
    G.imp = Math.min(100, G.imp);
    if (G.t >= G.next) spawn();
  };
  // ---- drawing: the real track in 3D (the same look as VERLO CORRER for where your runner is), your runner from behind
  tramoWorld(r, G.circ && G.circ.night ? 'noche' : G.special, null, G.circ && G.circ.look); T3.resize(W, H);
  if (race || gp) { T3.rivals.forEach((q) => T3.sc.remove(q.g)); T3.rivals = []; }
  if (gp) { const tn = gp.c.tint || {}; if (tn.land) { T3.land.material.color.set(tn.land); T3.ground = tn.land; } if (tn.track) { T3.track.material.color.set(tn.track[0]); T3.lane.material.color.set(tn.track[1]); }
    if (gp.v.id !== 'pie') { T3.veh = t3Vehicle(gp.v.id); T3.sc.add(T3.veh); t3BendAll(T3.veh); }
    t3SetLW(T3, { bici: 2.5, patin: 2.4, moto: 2.6, kart: 2.9, carro: 3.3, f1: 3.2 }[gp.v.id] || 2.2);   // 🛣️ lanes as wide as what you ride
    G.place = `${gp.c.n} · ${gp.v.e} ${gp.v.n}`; }      // (in the race the others are today's players)
  document.querySelector('#tramoBar span').textContent = race ? '🏁 CARRERA' : gp ? '🏎️ GP' : 'IMPULSO';
  const ov = cv, REC = tramoRecorder(T3, ov, `⚡ TRAMO TURBO · @${r.user} · lagranvuelta.com`);
  if (!gp) G.place = `📍 ${placeAt(kmNow(r))} · ${{ ciudad: 'pista de asfalto', desierto: 'pista de tierra', puente: 'sobre el puente', caribe: 'pista de madera', pacifico: 'pista de madera' }[T3.look] || 'pista de tartán'}`;
  const draw = () => {
    T3.frame(G);
    c.clearRect(0, 0, W, H);
    if (G.emoT > 0) { const q = T3.head(); c.font = `${Math.round(Math.min(W, H) * 0.075)}px system-ui, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(G.emo, q.x * W + Math.min(W, H) * 0.08, q.y * H - (0.9 - G.emoT) * 40); }
    if (G.t < 0) { const n = Math.ceil(-G.t); c.font = `900 ${Math.round(Math.min(W, H) * 0.22)}px "Arial Black", sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.lineWidth = 14; c.strokeStyle = '#1A0A10'; c.fillStyle = '#FFD23F'; c.strokeText(String(n), W / 2, H * 0.36); c.fillText(String(n), W / 2, H * 0.36);
      c.font = `900 ${Math.round(Math.min(W, H) * 0.045)}px "Arial Black", sans-serif`; c.lineWidth = 7; c.fillStyle = '#fff'; c.strokeText(G.place, W / 2, H * 0.5, W - 20); c.fillText(G.place, W / 2, H * 0.5, W - 20);
      const vs = [G.ghosts.duel && '⚔️ gánale a tu retador', G.ghosts.me && '👻 gánale a tu récord', G.ghosts.top && '👑 gánale al #1 de hoy'].filter(Boolean).join(' · ');
      const sub = (t, y, col) => { c.font = `900 ${Math.round(Math.min(W, H) * 0.035)}px "Arial Black", sans-serif`; c.lineWidth = 6; c.fillStyle = col; c.strokeText(t, W / 2, y, W - 20); c.fillText(t, W / 2, y, W - 20); };
      if (gp) sub(`🎯 Reto: ${gpRetoTxt(gp.c.reto, gp.v.v)}`, H * 0.56, '#7CFF6A');
      if (G.race) sub(`🏁 CARRERA DEL DÍA · ${Object.keys(G.ghosts).filter((k) => k[0] === 'r').length + 1} corredores`, H * 0.505 + Math.min(W, H) * 0.0, '#7CFF6A');
      if (!gp) sub(G.theme ? G.theme.label : G.special === 'noche' ? '🌙 Sábado: tramo nocturno' : G.special === 'lluvia' ? '🌧️ Domingo de lluvia: más charcos' : '🗓️ Desafío del día: la misma pista para todos', H * 0.555, '#FFE81F');
      if (vs) sub(vs, H * 0.605, '#7FD3FF');
      if (G.first) { const ph = (-G.t) % 2, hx = W / 2 + Math.sin(performance.now() / 260) * Math.min(W, H) * 0.16;           // 🖐️ first time: how to play
        c.font = `${Math.round(Math.min(W, H) * 0.11)}px system-ui, sans-serif`; c.fillText(ph > 1 ? '👆' : '🖐️', ph > 1 ? W / 2 : hx, H * 0.8);
        sub(ph > 1 ? 'TOCA = SALTAR' : '👈 DESLIZA = CAMBIAR DE CARRIL 👉', H * 0.9, '#fff'); } }
    else if (G.t < 0.8) { c.font = `900 ${Math.round(Math.min(W, H) * 0.16)}px "Arial Black", sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.lineWidth = 12; c.strokeStyle = '#1A0A10'; c.fillStyle = '#7CFF6A'; c.strokeText('¡YA!', W / 2, H * 0.36); c.fillText('¡YA!', W / 2, H * 0.36); }
    c.textAlign = 'center'; c.textBaseline = 'middle';
    if (G.flash && G.flash.t > 0) { G.flash.t -= 1 / 60; const gr = c.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.max(W, H) * 0.75);   // 💥 a flash at the edges
      gr.addColorStop(0, `rgba(${G.flash.col},0)`); gr.addColorStop(1, `rgba(${G.flash.col},${Math.min(0.55, G.flash.t * 2)})`); c.fillStyle = gr; c.fillRect(0, 0, W, H); }
    if (G.t >= 0 && !G.done && G.mult > 1) { const p = 0.18 + 0.1 * Math.sin(performance.now() / 120), gr = c.createLinearGradient(0, H, 0, H * 0.7);   // 🔥 combo: the bottom glows
      gr.addColorStop(0, `rgba(255,${G.mult > 2 ? 90 : 150},20,${p})`); gr.addColorStop(1, 'rgba(255,120,20,0)'); c.fillStyle = gr; c.fillRect(0, H * 0.7, W, H * 0.3); }
    for (const it of G.items) if (it.type === 'dog' && it.bark > 0 && it.sx !== undefined) { const s = Math.round(Math.min(W, H) * 0.045), bx = it.sx * W, by = it.sy * H - (1.2 - it.bark) * 18;   // 🐕 ¡GUAU!
      c.globalAlpha = Math.min(1, it.bark * 3); c.font = `900 ${s}px "Arial Black", sans-serif`; const tw = c.measureText('¡GUAU!').width;
      c.fillStyle = '#fff'; c.strokeStyle = '#1A0A10'; c.lineWidth = 4; c.beginPath(); if (c.roundRect) c.roundRect(bx - tw / 2 - 10, by - s * 0.8, tw + 20, s * 1.6, 12); else c.rect(bx - tw / 2 - 10, by - s * 0.8, tw + 20, s * 1.6); c.fill(); c.stroke();
      c.fillStyle = '#E53935'; c.fillText('¡GUAU!', bx, by + 1); c.globalAlpha = 1; }
    for (const q of T3.rivals) if (q.g.visible && !q.passed && q.z > -60) { c.font = `900 ${Math.round(Math.min(W, H) * 0.024 + 4)}px "Arial Black", sans-serif`; c.lineWidth = 5;
      c.strokeStyle = '#1A0A10'; c.fillStyle = '#fff'; c.strokeText('@' + q.user, q.sx * W, q.sy * H); c.fillText('@' + q.user, q.sx * W, q.sy * H); }
    if (G.t >= 0 && !G.done && (G.magnet > 0 || G.rocket > 0 || G.shield)) { const t = [G.magnet > 0 && `🧲 ${Math.ceil(G.magnet)}`, G.rocket > 0 && `🚀 ${Math.ceil(G.rocket)}`, G.shield && '🛡️'].filter(Boolean).join('  ');
      c.font = `900 ${Math.round(Math.min(W, H) * 0.045)}px "Arial Black", sans-serif`; c.lineWidth = 6; c.strokeStyle = '#1A0A10'; c.fillStyle = '#fff'; c.strokeText(t, W / 2, H * 0.215); c.fillText(t, W / 2, H * 0.215); }
    // 👻 rivals (creator: «los nombres bloquean la vista de lo que viene»): over each one only a small round badge (its initial, in the same colour as its row in the list, or its emoji); the names go in a small list at the side
    { const gcol = (k, gh) => gh.css || (k === 'top' ? '#FFD23F' : k === 'duel' ? '#FF7A7A' : '#7FD3FF'), gtag = (gh) => (/^\d+º/.test(gh.label) && gh.user ? ((gh.user.match(/[a-z0-9]/i) || [gh.user[0]])[0]).toUpperCase() : [...gh.label][0]);
      const R = Math.round(Math.min(W, H) * 0.026 + 3);
      for (const k of Object.keys(G.ghosts)) { const gh = G.ghosts[k]; if (!gh || !gh.show || gh.sy * H < H * 0.2) continue; const x = gh.sx * W, y = gh.sy * H - R;
        c.globalAlpha = 0.35 + 0.65 * (gh.fade == null ? 1 : gh.fade); c.beginPath(); c.arc(x, y, R, 0, Math.PI * 2); c.fillStyle = gcol(k, gh); c.fill(); c.lineWidth = 3; c.strokeStyle = '#1A0A10'; c.stroke();
        c.font = `900 ${Math.round(R * 1.05)}px "Arial Black", sans-serif`; c.fillStyle = '#1A0A10'; c.textBaseline = 'middle'; c.fillText(gtag(gh), x, y + 1); c.textBaseline = 'alphabetic'; c.globalAlpha = 1; }
      if (G.t >= 0 && !G.done) { const f = Math.floor(G.t * 10), at = (gh) => gh.dist[Math.min(gh.n - 1, f)] || 0;
        const rows = Object.keys(G.ghosts).filter((k) => G.ghosts[k]).map((k) => ({ c: gcol(k, G.ghosts[k]), n: '@' + (G.ghosts[k].user || '').slice(0, 13), d: at(G.ghosts[k]) }));
        if (rows.length) { rows.push({ c: '#FFFFFF', n: 'TÚ', d: G.dist, me: 1 }); rows.sort((p, q) => q.d - p.d);
          const fs = Math.round(Math.min(W, H) * 0.026 + 2), lh = fs * 1.45, r = fs * 0.5; let y = H * 0.215;
          c.font = `900 ${fs}px "Arial Black", sans-serif`; c.textAlign = 'left'; c.textBaseline = 'middle'; c.strokeStyle = '#1A0A10';
          rows.slice(0, 8).forEach((q, i) => { c.globalAlpha = q.me ? 1 : 0.85; c.beginPath(); c.arc(16 + r, y, r, 0, Math.PI * 2); c.fillStyle = q.c; c.fill(); c.lineWidth = 2; c.stroke(); c.lineWidth = 4;
            const t = `${i + 1}. ${q.n}`; c.fillStyle = q.me ? '#FFD23F' : '#fff'; c.strokeText(t, 16 + r * 2 + 6, y); c.fillText(t, 16 + r * 2 + 6, y); y += lh; });
          c.globalAlpha = 1; c.textAlign = 'center'; c.textBaseline = 'alphabetic'; } } }
    G.pops.forEach((q, i) => { const y = H * (0.25 - i * 0.07) - (1.2 - q.t) * 30; c.globalAlpha = Math.min(1, q.t * 2.5);
      c.font = `900 ${Math.round(Math.min(W, H) * 0.075)}px "Arial Black", sans-serif`; c.lineWidth = 10; c.strokeStyle = '#1A0A10'; c.fillStyle = q.col;
      c.strokeText(q.txt, W / 2, y, W - 20); c.fillText(q.txt, W / 2, y, W - 20); c.globalAlpha = 1; });
    if (G.t >= 0 && !G.done && G.combo >= 2) { const t = `🔥 ×${G.mult} · ${G.combo} seguidos`; c.font = `900 ${Math.round(Math.min(W, H) * 0.04)}px "Arial Black", sans-serif`; c.lineWidth = 6;
      c.strokeStyle = '#1A0A10'; c.fillStyle = G.mult > 1 ? '#FF9A3A' : '#fff'; c.strokeText(t, W / 2, H * 0.17); c.fillText(t, W / 2, H * 0.17); }
    if (G.race && G.t >= 0) { const f = Math.min(459, Math.floor(G.t * 10)), rs = Object.keys(G.ghosts).filter((k) => k[0] === 'r').map((k) => G.ghosts[k]);
      const pl = 1 + rs.filter((gh) => gh.dist[Math.min(gh.n - 1, f)] > G.dist).length; G.place1 = pl; G.of = rs.length + 1;
      const t = `🏁 ${pl}º de ${rs.length + 1}`; c.font = `900 ${Math.round(Math.min(W, H) * 0.07)}px "Arial Black", sans-serif`; c.textAlign = 'left'; c.lineWidth = 9; c.strokeStyle = '#1A0A10';
      c.fillStyle = pl === 1 ? '#FFD23F' : pl <= 3 ? '#7CFF6A' : '#fff'; c.strokeText(t, 14, H * 0.12); c.fillText(t, 14, H * 0.12); c.textAlign = 'center';
      if (G.lastPl && pl < G.lastPl) { G.reb = (G.reb || 0) + (G.lastPl - pl); pick(3, '🏃'); G.pops.push({ txt: pl === 1 ? '🥇 ¡VAS PRIMERO! +3' : `🏃 ¡REBASASTE! ${pl}º · +3`, col: '#7CFF6A', t: 1.1 }); SND.combo(1); } G.lastPl = pl; }   // (creator: «que cada que rebasas te dé algo»)
    const m = Math.round(G.imp * 0.3);
    document.getElementById('tramoTime').textContent = `⏱ ${Math.max(0, Math.ceil(TLEN - Math.max(0, G.t)))}`;
    document.getElementById('tramoFill').style.width = (G.race || gp ? Math.min(100, Math.max(0, G.t) / TLEN * 100) : G.imp) + '%';
    document.getElementById('tramoMin').textContent = G.race || gp ? `${gp ? gp.v.e : '🏁'} ${Math.round(G.dist)} m` : `≈ ${m} min a ${tramoKmh()} km/h`;
    document.getElementById('tramoCans').textContent = `⚡ ×${G.cans}`;
    if (REC) { if (!G.recOn && G.t >= TLEN - 15 && !G.done) { G.recOn = true; REC.start(); } REC.frame(); }
  };
  const loop = (now) => { const dt = Math.min(TEST || location.hash === '#tramodemo' ? 1 : 0.05, (now - last) / 1000); last = now; if (!G.done) step(dt); draw(); if (TR.on) raf = requestAnimationFrame(loop); };
  raf = requestAnimationFrame(loop);
  async function finish() {
    if (G.done) return; G.done = true;
    const end = document.getElementById('tramoEnd'), mins = Math.round(G.imp * 0.3);
    SND.cheer(); try { localStorage.setItem('lgv_tut', '1'); } catch (e) {}
    if (REC) setTimeout(() => REC.stop(), 900);
    T3.frame(G); const shot = document.createElement('canvas'); shot.width = T3.ren.domElement.width; shot.height = T3.ren.domElement.height; shot.getContext('2d').drawImage(T3.ren.domElement, 0, 0);
    if (race) return raceEnd(r, G, close, REC);
    if (gp) return gpEnd(r, G, close, REC);
    const gk = 'lgv_ghost_' + r.user, prev = (() => { try { return JSON.parse(localStorage.getItem(gk) || 'null'); } catch (e) { return null; } })();
    if (G.rec.length > 100 && (!prev || mins > prev.m)) try { localStorage.setItem(gk, JSON.stringify({ m: mins, g: G.rec })); } catch (e) {}
    const vsTxt = [G.ghosts.me && (mins > G.ghosts.me.m ? `👻 ¡Nuevo récord! Antes: ${G.ghosts.me.m} min` : `👻 Tu récord sigue en ${G.ghosts.me.m} min`),
      G.ghosts.top && (mins > G.ghosts.top.m ? `👑 ¡Le ganaste al #1 de hoy (${G.ghosts.top.label.split(' · ')[0].slice(3)})!` : `👑 El #1 de hoy hizo ${G.ghosts.top.m} min`)].filter(Boolean);
    end.style.display = 'grid'; end.innerHTML = `<div class="te"><div class="tt">¡TRAMO TERMINADO!</div><p>Cobrando tu premio…</p></div>`;
    let res = null, err = '';
    try { res = await rpc('lgv_tramo_end', { p_token: token, p_id: id, p_minutes: mins, p_cans: G.cans }); } catch (e) { err = e.message; }
    if (res && res.minutes > 0) applyBoostLocal(r, res.start / 60, res.end / 60, allNight(res.start / 60) ? NOCHE_X.tramo : ENERGY_X);
    if (res && id !== 'demo' && G.rec.length > 100) await rpc('lgv_tramo_ghost', { p_token: token, p_id: id, p_ghost: G.rec }).catch(() => {});
    let duelTxt = '';
    if (res && duel && id !== 'demo') { try { const dr = await rpc('lgv_duel_claim', { p_token: token, p_tramo: id, p_duel: duel.id });
        if (dr.ok) { duelTxt = `⚔️ ¡Le ganaste el reto a @${dr.rival}! +10 min`; applyBoostLocal(r, dr.end / 60 - 10, dr.end / 60); localStorage.removeItem('lgv_duel'); }
        else if (dr.why === 'perdiste') duelTxt = `⚔️ @${duel.user} sigue ganando (${dr.need} min). ¡Inténtalo otra vez!`;
        else if (['ya', 'tuyo', 'no'].includes(dr.why)) localStorage.removeItem('lgv_duel'); } catch (e) {} }
    const more = left > 0;
    const rk = kmNow(r), rival = RUN.filter((o) => o !== r && kmNow(o) > rk).sort((a, b) => kmNow(a) - kmNow(b))[0];
    end.innerHTML = `<div class="te"><div class="tt">¡TRAMO TERMINADO!</div>${res && res.hora_turbo ? '<p><b>🔥 HORA TURBO: ¡premio doble!</b></p>' : ''}
      ${res ? `<div class="tb">⚡ +${res.minutes} min</div><p>energizado a <b>${res.noche || nocheOn(res.start / 60) ? '120' : '60'} km/h</b> en la carrera${res.noche ? ' 👻 ¡escapa del Fantasma!' : ''}${res.start / 60 > nowMin() + 1 ? ' (empieza cuando se acabe tu energía de ahora)' : ''}</p>
        ${res.cans ? `<p>🥫 +${res.cans} lata${res.cans > 1 ? 's' : ''} guardada${res.cans > 1 ? 's' : ''}</p>` : G.cans ? '<p>🥫 Ya tienes el máximo de latas por hoy</p>' : ''}
        <p class="ts">${G.hits ? `😣 Tropezaste ${G.hits} ${G.hits === 1 ? 'vez' : 'veces'}` : '🏆 ¡Sin tropezar!'} · 🔥 mejor combo: ${G.best}</p>`
        : `<p>😕 ${err || 'No se pudo cobrar'}</p>`}
      ${(duelTxt ? [duelTxt] : []).concat(vsTxt, G.passed ? [`🏃 Rebasaste a ${G.passed} corredor${G.passed > 1 ? 'es' : ''}`] : []).map((t) => `<p class="ts"><b>${t}</b></p>`).join('')}
      <div style="display:flex;gap:6px;justify-content:center;flex-wrap:wrap">
        <button id="tShare" class="ebtn">📸 FOTO</button>${REC ? '<button id="tVid" class="ebtn" disabled>🎬 VIDEO…</button>' : ''}
        ${res && id !== 'demo' ? '<button id="tDuel" class="ebtn">⚔️ A UN AMIGO</button>' : ''}</div>
      ${res && id !== 'demo' && rival ? `<button id="tRival" class="ebtn big">⚔️ RETA A @${rival.user}<br><small>va justo delante de ti · foto + link para tu historia</small></button>` : ''}
      ${more ? `<button id="tAgain" class="ebtn big">🏃 JUGAR OTRO (te quedan ${left} hoy)</button>` : `<p class="ts">Ya jugaste tus ${(EN && EN.tramos_max) || 3} tramos de hoy</p>`}
      <button id="tBack" class="ebtn">VOLVER A LA CARRERA</button></div>`;
    document.getElementById('tBack').onclick = () => { close(); loadEN(); select(r.user); };
    if (more) document.getElementById('tAgain').onclick = () => { close(); openTramo(); };
    document.getElementById('tShare').onclick = () => tramoShare(r, res ? res.minutes : mins, G, shot);
    const pm = res ? res.minutes : mins, vb = document.getElementById('tVid');
    if (vb) { const ok = () => { vb.disabled = false; vb.textContent = '🎬 VIDEO'; vb.onclick = () => shareFile(REC.blob, 'tramo-turbo.' + REC.ext, `Mi sprint en el ⚡ TRAMO TURBO: +${pm} min. ¿Me ganas? https://lagranvuelta.com @lagranvuelta_`); };
      if (REC.blob) ok(); else REC.ready = ok; }
    const rb = document.getElementById('tRival');
    if (rb) rb.onclick = () => { const url = `https://lagranvuelta.com/?reto=${id}`;
      tramoShare(r, pm, G, shot, { line: `⚔️ @${rival.user}, ¿me ganas?`, text: `⚔️ @${rival.user} te reto en el TRAMO TURBO de La Gran Vuelta: hice ${pm} min. Si me ganas te llevas +10 min 👉 ${url} @lagranvuelta_` }); };
    setTimeout(() => askPush('tramo'), 2500);
    const db = document.getElementById('tDuel');
    if (db) db.onclick = async () => { const url = `https://lagranvuelta.com/?reto=${id}`, text = `⚔️ Te reto en el TRAMO TURBO de La Gran Vuelta: hice ${pm} min. Si me ganas te llevas +10 min 👉`;
      markShare(); if (navigator.share) { try { await navigator.share({ text, url }); return; } catch (e) { if (e.name === 'AbortError') return; } }
      try { await navigator.clipboard.writeText(text + ' ' + url); toast('⚔️ Link del reto copiado: mándaselo a tu amigo por DM', 5000); } catch (e) { prompt('Manda este link a tu amigo:', url); } };
    loadEN();
  }
}

setInterval(() => { if (replay || live) return; for (const g of runners) { g.userData.r.km = kmNow(g.userData.r); placeRunner(g); } }, 2000);

// ⏩ replay the last 6 hours in 8 seconds: you see who shoots off running and who is walking
let replay = null;
// 📺 EN VIVO: the camera rides with one runner and the last hour of the race plays sped up, in a loop,
// so you can actually see everyone run, overtake and walk. Real speeds, only the clock goes faster.
const LIVE_SPEED = 600, LIVE_START = 30;              // ×600: one real second = 10 minutes of race; starts 30 min ago
const SHOT = 0.016, SHOT_NEAR = 0.03;                // a side shot covers ~10 km of track
let live = null;
// you moved the camera away from your runner: a button brings it back (keeping your zoom)
function followBtn() {
  const b = document.getElementById('vFollow');
  b.style.display = live && live.free && focused ? 'block' : 'none';
  if (live) b.textContent = '🎯 SEGUIR A @' + live.g.userData.r.user;
}
document.getElementById('vFollow').onclick = () => { if (!live) return; live.free = false; live.glide = { from: controls.target.clone(), start: performance.now() }; followBtn(); };
controls.addEventListener('start', () => { if (live) { live.hold = true; live.glide = null; if (live.director) stopTour(); } });
controls.addEventListener('end', () => { if (!live) return; live.hold = false;
  const v = live.g.position.clone().project(camera);             // is your runner still on screen?
  live.free = !street.grp.visible && (Math.abs(v.x) > 1 || Math.abs(v.y) > 1 || v.z > 1); followBtn(); });   // 👟 up close it never lets go
// 🎥 camera angles for the shots (u = up, n = north/side of the track, e = east/where they run to, d = distance)
const ANGLES = [
  // (height = angle above the track: about 35° for the TV shots, 55° from above, 14° at ground level)
  { u: 0.57, n: -0.82, e: -0.08, d: 0.050, ahead: 0.004 },    // side, the classic TV shot
  { u: 0.50, n: -0.30, e: 0.81,  d: 0.046, ahead: -0.002 },   // in front, they run towards you
  { u: 0.82, n: -0.48, e: -0.30, d: 0.080, ahead: 0.004 },    // from above: the runner and the ones around
  { u: 0.57, n: -0.25, e: -0.78, d: 0.050, ahead: 0.006 },    // behind, chasing them, the road ahead of them
  { u: 0.24, n: 0.93,  e: 0.27,  d: 0.036, ahead: 0.002 },    // low, from the other side of the track
  { u: 0.28, n: -0.40, e: -0.87, d: 3.2e-5, ahead: 7e-6, street: true },
  { u: 0.26, n: -0.30, e: 0.92,  d: 3.4e-5, ahead: -9e-6, street: true, back: true },   // 🔄 in front of them, looking back: who is coming
  { u: 0.38, n: PHONE ? -0.35 : -0.5, e: -0.78, d: 0.3, ahead: PHONE ? 0.012 : 0.05 },                  // 7 ✈️ from the air, behind them, looking ahead down the road
  { u: 0.38, n: PHONE ? -0.35 : -0.5, e: 0.78,  d: 0.3, ahead: PHONE ? -0.012 : -0.05, back: true },     // 8 ✈️ the TV shot: from the air, ahead and to the side, the leader with the rest coming behind
];
// 🎥 TOUR (also on opening the page): the camera visits runners on its own, each with another angle, until you touch the screen
function tourList() {
  const out = [], has = (u) => runners.some((g) => g.userData.r.user === u), add = (u) => { if (u && has(u) && !out.includes(u)) out.push(u); };
  add(me); RUN.slice(0, 5).forEach((r) => add(r.user));
  const running = RUN.slice(5).filter(isRunning);                 // a few from the pack who are running right now
  for (let i = 0; i < 4 && running.length; i++) add(running.splice(Math.floor(Math.random() * running.length), 1)[0].user);
  RUN.slice(5, 10).forEach((r) => add(r.user));
  return out;
}
function tourNext() {
  if (window.__dirOn) return dirShot();                            // 📺 modo directo: the TV director chooses the shots
  const d = live.director; d.i = (d.i + 1) % d.list.length;
  live.angle = ANGLES[d.k++ % ANGLES.length]; live.smooth = true;
  live.tSim = nowMin() - 20; live.nearAt = 0;                     // each shot: the last 20 minutes, then on
  select(d.list[d.i]);
  d.next = performance.now() + 8500;
}
const liveTarget = () => (me && runners.find((g) => g.userData.r.user === me)) || selected || runners[0];
function startLive(tourMode = false, stay = false) {
  if (replay) return;
  stopTour();
  const target = liveTarget();
  if (!stay) select(target.userData.r.user);
  // time always moves forward: from 30 min ago to now, and then on as a forecast (what is left in their tanks)
  // stay = the race plays EN VIVO but the camera stays where it is (opening the page: the whole world)
  live = { g: target, tSim: nowMin() - LIVE_START, last: performance.now(), glide: null, near: [], nearAt: 0, cut: !stay, free: stay };
  LANE_SCALE = 0.12;                                   // pack closer to the middle of the track (still in lanes)
  document.getElementById('vLive').textContent = '⏹ SALIR'; document.getElementById('clock').style.display = 'block';
  if (tourMode) { live.director = { list: tourList(), i: -1, k: 0, next: 0 }; tourNext(); document.getElementById('vTour').textContent = '⏹ PARAR'; }
}
function stopLive() {
  if (!live) return; live = null; LANE_SCALE = 1; followBtn(); stopTour();
  document.querySelectorAll('#angles button').forEach((x) => x.classList.remove('on'));
  for (const g of runners) { g.visible = true; g.userData.r.km = kmNow(g.userData.r); g.userData.running = isRunning(g.userData.r); placeRunner(g); }
  document.getElementById('vLive').textContent = '📺 EN VIVO'; document.getElementById('clock').style.display = 'none';
}
const easeIO = (k) => (k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2);
function stepLive() {
  if (live.director && !flight && performance.now() > live.director.next) tourNext();
  // while the camera flies to a new shot the race waits, so the runner is still there when it lands
  const nowP = performance.now(), dts = flight ? 0 : Math.min(0.1, (nowP - live.last) / 1000); live.last = nowP;
  // catch up fast (×600) from a little while ago, then real time: everyone exactly where they really are.
  // At 40 km/h nobody seems to move on a 40,000 km world, so speed lines and the meters ticking show who runs.
  const t = (live.tSim = Math.min(nowMin(), live.tSim + dts * LIVE_SPEED / 60));
  const kmAtT = (g) => kmAt(g.userData.r, t), myKm = kmAtT(live.g);
  // smooth and light: every frame move the runners near the camera; the rest once a second
  if (nowP - live.nearAt > 1000) { live.nearAt = nowP;
    // everyone the camera can see moves every frame (not only those near your runner), so from any angle nobody jumps
    const camD = camera.position.distanceTo(controls.target), reach = Math.max(0.35, camD * 12);
    // (from space once a second is enough)
    live.near = camD > 3 ? [] : runners.filter((g) => Math.abs(kmAtT(g) - myKm) < 60 || g.position.distanceTo(camera.position) < reach);
    for (const g of runners) { const r = g.userData.r; placeRunner(g, kmAtT(g), t);
      g.userData.running = r.noche || r.fant ? true : r.segs ? r.segs.some(([a, b, x]) => x !== 0 && t >= a && t < b) : false; g.visible = !r.segs || t >= r.segs[0][0]; } }
  for (const g of live.near) { const r = g.userData.r; placeRunner(g, kmAtT(g), t);
    g.userData.running = r.noche || r.fant ? true : r.segs ? r.segs.some(([a, b, x]) => x !== 0 && t >= a && t < b) : false; g.visible = !r.segs || t >= r.segs[0][0]; }
  // camera: zoom, turn and move it as you like. It only slides along with your runner when they reach the edge of
  // the shot, moving target and camera by the same amount, so your zoom and angle stay exactly as you left them.
  const P = live.g.position, up = P.clone().normalize(), east = Y.clone().cross(up).normalize(), north = Y.clone().addScaledVector(up, -up.y).normalize();
  const dist = camera.position.distanceTo(controls.target);
  const lookFor = () => P.clone().addScaledVector(east, dist * 0.16).addScaledVector(up, Math.min(dist * 0.067, 0.002));
  if (live.cut) {                                                   // first shot (or another runner chosen)
    live.cut = false; live.glide = null; live.free = false; followBtn();
    if (streetBase !== null) { streetBase = baseFor(live.g.userData.r); street.g = null; }   // up close already: lanes around the new runner first
    placeRunner(live.g, kmAtT(live.g), t); live.nearAt = 0;          // from far away they are placed once a second: aim at where they are now
    const A = live.angle || ANGLES[0], nn = A.street && camera.aspect < 1 ? A.n * 0.35 : A.n;   // on a vertical phone: right behind them
    const off = up.clone().multiplyScalar(A.u).addScaledVector(north, nn).addScaledVector(east, A.e).normalize();
    const look = P.clone().addScaledVector(east, A.ahead).addScaledVector(up, A.street ? A.d * 0.04 : 0.002), to = look.clone().addScaledVector(off, A.d);
    controls.minDistance = Math.min(SHOT_NEAR, A.d); focused = true;
    controls.maxPolarAngle = Math.PI * 0.47; controls.enablePan = true;   // always looking from above the track, never from under it
    if (live.smooth) {                                              // 🎥 fly there: a dive from space, or a hop from runner to runner
      live.smooth = false; const far = camera.position.distanceTo(to), high = camera.position.length() - R > 0.05;
      if (A.street && (high || far > 0.5)) { startDive(to, look, up); }   // 🚀 up to space, then down through the clouds
      else flight = { from: camera.position.clone(), to, tFrom: controls.target.clone(), tTo: look, t: 0, upFrom: camera.up.clone(), upTo: up,
        dur: far > 5 ? 3.2 : 1.8, hop: far > 5 ? 0 : Math.min(3, far * 0.6) };
    } else { flight = null; controls.target.copy(look); camera.position.copy(to); setCamUp(up); }
  } else if (flight) {                                              // flying to the shot: nothing to follow yet
  } else if (live.glide) {                                          // "🎯 SEGUIR": glide back to the runner
    const k = Math.min(1, (nowP - live.glide.start) / 1400), e = easeIO(k);
    const step = live.glide.from.clone().lerp(lookFor(), e).sub(controls.target);
    controls.target.add(step); camera.position.add(step); setCamUp(up);
    if (k >= 1) live.glide = null;
  } else if (!live.free && (!live.hold || street.grp.visible) && live.lastP) {   // continuous (👟 up close even while you turn the camera): moves exactly as much as
    const step = P.clone().sub(live.lastP);                         // the runner each frame, so they stay where you left them
    controls.target.add(step); camera.position.add(step); setCamUp(up);
  }
  live.lastP = P.clone();
  const d = Math.round(t - nowMin()), h = Math.floor(Math.abs(d) / 60), m = Math.abs(d) % 60, span = h ? `${h} h ${m} min` : `${m} min`;
  document.getElementById('clock').textContent = (live.director ? `🎥 @${live.g.userData.r.user} · ` : '') +
    (d < 0 ? `⏩ poniéndose al día · hace ${span}` : '🔴 EN VIVO · tiempo real');
}
document.getElementById('vLive').onclick = () => (live ? stopLive() : startLive());
// new data while the page is open: every 3 minutes (and when you come back to the tab) it is merged in quietly —
// no reload, no button: the board, the km and the runners on the globe just move on (the camera stays where it is)
async function pullData() { try {
  const t = await (await fetch('data.js?v=' + Date.now(), { cache: 'no-store' })).text();
  const d = JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1));
  if (!d.updated || d.updated === window.LGV.updated || !Array.isArray(d.runners)) return;
  const by = new Map(RUN.map((r) => [r.user, r]));
  for (const n of d.runners) {
    const { pos, ...rest } = n;                                 // (the position comes from rerank, with the live km)
    let r = by.get(n.user);
    if (!r) { addNewRunner(n.user); r = RUN.find((x) => x.user === n.user); }
    if (r) { Object.assign(r, rest); r.fresh = false; }
  }
  for (const k of ['kings', 'latest', 'source']) if (d[k] !== undefined) window.LGV[k] = d[k];
  if (d.medals) { for (const k of Object.keys(MEDALS)) delete MEDALS[k]; Object.assign(MEDALS, d.medals); }
  if (d.boosts) { Object.assign(BOOSTS, d.boosts); TURBOS.splice(0, TURBOS.length, ...(d.boosts.turbos || [])); TURBOS.sort((p, q) => p[0] - q[0]); }
  window.LGV.updated = d.updated; pendApply();
  rerank(); renderBoard(); document.getElementById('sub').innerHTML = subTxt();
  checkPhotos();
} catch (e) {} }
setInterval(pullData, 180000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) pullData(); });
document.getElementById('fresh').onclick = () => location.reload();
document.getElementById('vReplay').onclick = () => {
  if (replay) return; stopLive();
  if (!selected) flyTo(toVec(LAT, START_LON + 0.6, R), 1.1, 0.45);
  replay = { t0: nowMin() - 360, start: performance.now() + (selected ? 0 : 1200), dur: 8000 };
  document.getElementById('clock').style.display = 'block';
};
function stepReplay() {
  const k = Math.min(1, Math.max(0, (performance.now() - replay.start) / replay.dur)), t = replay.t0 + 360 * k; replay.tNow = t;
  for (const g of runners) { const r = g.userData.r, km = kmAt(r, t); placeRunner(g, km, t);
    g.userData.running = r.noche || r.fant ? true : r.segs ? r.segs.some(([s, e, x]) => x !== 0 && t >= s && t < e) : false;
    g.visible = !r.segs || t >= r.segs[0][0]; }
  const h = Math.round((360 - 360 * k) / 60);
  document.getElementById('clock').textContent = h > 0 ? `⏩ hace ${h} h` : '⏩ ahora';
  if (k >= 1) { replay = null; setTimeout(() => (document.getElementById('clock').style.display = 'none'), 1200);
    for (const g of runners) { g.visible = true; g.userData.running = isRunning(g.userData.r); placeRunner(g); } }
}
document.getElementById('cx').onclick = () => { if (innerWidth < 760) { document.body.classList.remove('cardOpen'); layoutTop(); return; }   // phone: ✕ only folds the card, you stay with the runner
  document.getElementById('card').style.display = 'none'; flyHome(); };
document.getElementById('home').onclick = () => flyHome();

// quick camera buttons
document.getElementById('vLead').onclick = () => { stopTour(); select(RUN[0].user); setMode('run'); };
const step = (d) => { const i = selected ? RUN.findIndex((r) => r.user === selected.userData.r.user) : -1;
  select(RUN[(i + d + RUN.length) % RUN.length].user); };
document.getElementById('vPrev').onclick = () => { stopTour(); step(-1); };
addEventListener('keydown', (e) => { if (e.target.tagName === 'INPUT') return;
  if (e.key === 'ArrowRight') { stopTour(); step(1); } if (e.key === 'ArrowLeft') { stopTour(); step(-1); } });
// 🎥 TOUR: stops as soon as you touch the screen; you stay EN VIVO with the runner on screen
function stopTour() { if (live && live.director) live.director = null; document.getElementById('vTour').textContent = '🎥 TOUR'; }
document.getElementById('vTour').onclick = () => {
  if (live && live.director) return stopTour();
  stopLive(); startLive(true);
};
// 📐 the race in one shot: tilted, from behind the pack looking east along the route, the leader up ahead
function raceShotPose() {
  const T = toVec(LAT, lonOf((RUN[0].km % LAP) * 0.5), R), up = T.clone().normalize();
  const east = Y.clone().cross(up).normalize(), north = Y.clone().addScaledVector(up, -up.y).normalize();
  const off = up.clone().multiplyScalar(0.78).addScaledVector(east, -0.56).addScaledVector(north, -0.28).normalize();
  return { to: T.clone().addScaledVector(off, 5.2), tTo: T, up };
}
function raceShot(dur = 2.2) {
  const p = raceShotPose();
  flight = { from: camera.position.clone(), to: p.to, tFrom: controls.target.clone(), tTo: p.tTo, t: 0, upFrom: camera.up.clone(), upTo: p.up, dur };
  controls.autoRotate = false; focused = true; controls.enablePan = true; controls.minDistance = 0.02; controls.maxPolarAngle = Math.PI * 0.47;
}
// 🌊 life on the two long ocean stretches (Atlantic and Pacific), so the route over the sea isn't empty: boats, whales,
// dolphins, turtles and little islands beside the route, bobbing gently (only the side of the globe facing you shows them)
{ const LIFE = ['⛵', '🐋', '🚢', '🐬', '🏝️', '🐢', '⛵', '🐋', '🛳️', '🐬'];
  [[2400, 8600], [23950, 39200]].forEach(([a, b]) => { for (let km = a, j = 0; km < b; km += 650, j++) {
    const d = document.createElement('div'); d.className = 'sealife'; d.textContent = LIFE[(j + Math.floor(a / 1000)) % LIFE.length];
    d.style.animationDelay = (-hash(String(km)) * 4).toFixed(2) + 's';
    const o = new CSS2DObject(d); o.position.copy(toVec(LAT + (j % 2 ? 1 : -1) * (2.2 + hash(String(km), 2) * 2.5), lonOf(km + 200), R * 1.002)); globe.add(o); } }); }
// 📍 next stop: a sign on the route where the leader arrives next
const nextSign = (() => { const d = document.createElement('div'); d.className = 'lbl nextstop'; const o = new CSS2DObject(d); globe.add(o); return o; })();
function updateNextSign() {
  const k = RUN[0].km % LAP, p = PLACES.find((q) => q[0] > k) || [LAP, 'CDMX · META'];
  nextSign.position.copy(toVec(LAT + 2.4, lonOf(p[0]), R * 1.01));
  nextSign.element.innerHTML = `📍 PRÓXIMA PARADA<br>${p[1]}<br><small>al líder le faltan ${fmt(p[0] - k)} km</small>`;
}
updateNextSign(); setInterval(updateNextSign, 60000);
// 🎬 opening: from deep space the camera flies along the route down to the race, with three big lines; touch to skip
let intro = null;
function startIntro() {
  const lead = RUN[0];
  camera.position.copy(toVec(LAT + 28, lonOf(lead.km % LAP) - 95, 1).normalize().multiplyScalar(95)); controls.target.set(0, 0, 0); setCamUp(Y.clone());
  if (PHONE) { const to = toVec(LAT + 8, lonOf(lead.km % LAP), 1).normalize().multiplyScalar(homeDist());   // phone: land on the whole globe
    flight = { from: camera.position.clone(), to, tFrom: controls.target.clone(), tTo: new THREE.Vector3(), t: 0, upFrom: camera.up.clone(), upTo: Y.clone(), dur: 6.5 };
    focused = false; controls.minDistance = 11.2; controls.enablePan = false; controls.maxPolarAngle = Math.PI; }
  else raceShot(6.5);
  const box = $('intro'), lines = ['🌍 Una carrera alrededor del mundo', `🏃 ${fmt(RUN.length)} corredores · 40.000 km por vuelta`, `🏆 Va ganando @${lead.user}`];
  intro = { timers: lines.map((t, i) => setTimeout(() => { box.innerHTML = `<span class="introLine">${t}</span>`; box.style.display = 'grid'; }, 300 + i * 2000)) };
  intro.timers.push(setTimeout(endIntro, 6600));
}
function endIntro() {
  if (!intro) return; intro.timers.forEach(clearTimeout); intro = null; $('intro').style.display = 'none';
  if (flight && flight.dur === 6.5) { if (PHONE) { camera.position.copy(flight.to); controls.target.set(0, 0, 0); setCamUp(Y.clone()); flight = null; }
    else { const p = raceShotPose(); flight = null; camera.position.copy(p.to); controls.target.copy(p.tTo); setCamUp(p.up); } }
  markMode(PHONE ? 'space' : 'route'); updateWatch();                // the opening lands on the race (the whole globe on phones)
  setTimeout(() => aviso(3, 'card', () => awayReport(true), { drop: () => awayReport(false) }), 1200);
  { const K = window.LGV.kings || [], y = K[K.length - 1];                  // 👑 once a day: yesterday's king
    let seen = ''; try { seen = localStorage.getItem('lgv_king') || ''; } catch (e) {}
    if (y && seen !== y[0]) setTimeout(() => aviso(5, 'card', () => { showKing(y); try { localStorage.setItem('lgv_king', y[0]); } catch (e) {} }, { ttl: 60000 }), 2600); }
  setTimeout(() => document.body.classList.remove('intro'), 1000);
  setTimeout(() => aviso(1, 'card', showWelcome), 1100);
}
addEventListener('pointerdown', endIntro, { capture: true }); addEventListener('wheel', endIntro, { capture: true }); addEventListener('keydown', endIntro);
// 👋 first visit only: find yourself, or how to get in
function showWelcome() {
  let seen = false; try { seen = !!localStorage.getItem('lgv_seen'); } catch (e) {}
  if (seen || me) return;
  AV.welcomed = true;
  const w = $('welcome'), done = () => { w.style.display = 'none'; try { localStorage.setItem('lgv_seen', '1'); } catch (e) {} };
  $('wvideo').href = window.LGV.latest || IG; w.style.display = 'block';
  $('wfind').onclick = () => { done(); $('q').focus(); };
  $('wrun').onclick = () => { $('whow').style.display = 'block'; $('wrun').style.display = 'none'; };
  $('wvideo').onclick = done; $('wx').onclick = done;
}
// 🎛 the four ways to watch your runner: 🌍 from space · 🗺️ where they are · 🏃 watch them run · 🎥 like on TV
let mode = null;
const watched = () => (live && live.g) || selected || liveTarget();
function markMode(m) {
  if (m !== 'space' && window.__nocheAuto) { window.__nocheAuto = 0; document.getElementById('noche').style.display = 'none'; }   // 👻 the announcement belongs to space only
  mode = m; document.querySelectorAll('#dock button').forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
  document.body.classList.remove('m-aerial');                         // (goAerial puts it back right after)
  if (live) LANE_SCALE = 0.12;                                       // back to the pack near the middle
  document.body.classList.toggle('m-run', m === 'run'); document.body.classList.toggle('m-space', m === 'space'); document.body.classList.toggle('m-route', m === 'route'); document.body.classList.toggle('m-tv', m === 'tv');                // (phones show the 🙈 button while watching them run)
  try { placeWatch(); setTimeout(placeWatch, 400); } catch (e) {}
  document.getElementById('angles').classList.toggle('open', m === 'tv');
}
function useAngle(i) {                                              // fly to the watched runner with that shot and stay EN VIVO there
  if (!live) startLive(); else if (!focused || live.free) select(watched().userData.r.user);
  stopTour(); live.angle = ANGLES[i]; live.smooth = true; live.cut = true; live.free = false; live.hold = false;
  document.querySelectorAll('#aList button').forEach((x) => x.classList.toggle('on', +x.dataset.a === i));
}
function setMode(m) {
  endIntro(); markMode(m); stopTour(); if (!live) startLive(false, true);
  const g = watched();
  if (m === 'space') { live.free = true; live.glide = null; flyHome(); followBtn(); return; }
  if (m === 'route') {                                              // their stretch of the route from above, looking ahead to the next stop
    select(g.userData.r.user); live.cut = false; live.free = true; live.glide = null; flyTo(g.position, 1.3, 0.35); followBtn(); return; }
  if (m === 'run') { document.body.classList.remove('lookback'); document.getElementById('lookBtn').textContent = '🔄 VER QUIÉN VIENE ATRÁS'; }
  useAngle(m === 'run' ? 5 : 0);
}
document.querySelectorAll('#dock button').forEach((b) => (b.onclick = () => setMode(b.dataset.mode)));
document.querySelectorAll('#aList button').forEach((b) => (b.onclick = () => { markMode(+b.dataset.a === 5 ? 'run' : 'tv'); useAngle(+b.dataset.a); }));
// 🏃 quick ways down to the runners: the leader, the pack (where most of them run together), or your own
// (from the air, close enough to see them run with their names — at human scale the pack is spread over ~400 km)
let AIR_K = 1.9;
function goAerial(user, k = 1.9) {
  AIR_K = k;                                                         // runner size in this shot (smaller over the crowded pack)
  endIntro(); stopTour(); if (!live) startLive(false, true);
  select(user); markMode('route'); document.body.classList.add('m-aerial'); setLookLabel(true);
  LANE_SCALE = 0.85;                                                 // ✈️ spread over the whole width of the track, not in single file
  live.angle = ANGLES[8]; live.smooth = true; live.cut = true; live.free = false; live.hold = false; updateWatch();
}
// the stretch of road with the most runners together (a 25 km window), and the runner in the middle of it
function densest() {
  const s = [...RUN].sort((a, b) => kmNow(a) - kmNow(b)), k = s.map(kmNow); let best = [0, 0];
  for (let i = 0, j = 0; i < s.length; i++) { while (k[i] - k[j] > 25) j++; if (i - j > best[0]) best = [i - j, (i + j) >> 1]; }
  return s[best[1]] || RUN[0];
}
document.getElementById('airGo').onclick = () => { stopTour(); if (live && live.g) select(live.g.userData.r.user); setMode('run'); updateWatch(); };   // 👟 see how they really run
document.getElementById('qLead').onclick = () => goAerial(RUN[0].user);            // the same chase shot as on foot, from the air
document.getElementById('qPack').onclick = () => (window.__hubGo && window.__hubGo('race'));   // 🏁 CARRERA DEL DÍA (took the place of «ver donde hay más»)
document.getElementById('qMe').onclick = () => { if (!me || !RUN.some((r) => r.user === me)) return;
  if (typeof PISTA !== 'undefined') { PISTA.tour = null; PISTA.tourReq = false; }   // (creator, 2026-12-05: straight to your runner, no trip down the track first)
  select(me); setMode('run'); if (live) live.smooth = false; updateWatch();
  const now = () => { if (live && live.g && live.g.userData.r && live.g.userData.r.user === me) live.tSim = nowMin(); };   // 🎮 your own runner: live right away, so the lane control shows without waiting or tapping (creator, 2026-12-05)
  now(); setTimeout(now, 60); setTimeout(now, 600); };   // (creator, 2026-12-04: straight to your runner, without the trip up to space and down through the clouds)   // (creator, 2026-12-04: straight to your runner, without the trip up to space and down through the clouds)
setInterval(() => document.body.classList.toggle('has-me', !!(me && RUN.some((r) => r.user === me))), 2000);
// 🔄 look back / look ahead while watching them run (a quick turn of the camera, staying on the track)
function setLookLabel(back) { document.body.classList.toggle('lookback', back); document.getElementById('lookBtn').textContent = back ? '🔄 VER HACIA ADELANTE' : '🔄 VER QUIÉN VIENE ATRÁS'; }
function setLook(back) {
  setLookLabel(back);
  if (typeof LB !== 'undefined' && LB.on) { LB.camK = 0; return; }   // 🎮 carriles: the lane camera turns around by itself (no flight, the game stays on)
  const air = document.body.classList.contains('m-aerial');
  if (live && (mode === 'run' || air)) { live.angle = ANGLES[air ? (back ? 8 : 7) : (back ? 6 : 5)]; live.smooth = true; live.cut = true; live.free = false; live.hold = false; }
}
document.getElementById('lookBtn').onclick = () => setLook(!document.body.classList.contains('lookback'));
// 👀 who you are watching, with ◀ ▶ to go through the ranking (keeping the same way of watching)
function updateWatch() { const g = watched(); if (g && g.userData.r && g.userData.r.noche && typeof ghIdx === 'function') { const j = ghIdx(g); $('wName').textContent = '👀 👻 FANTASMA ' + (j + 1) + ' de ' + (NS.extra.length || 1) + ' · ' + nocheV(NS.n[j] || 0) + ' km/h · 🧊 ' + (NS.n[j] || 0); return; } if (g) $('wName').textContent = `👀 #${g.userData.r.pos} @${g.userData.r.user}`; }
const hop = (d) => { const gr = live && live.g && live.g.userData.r; if (gr && gr.noche && typeof ghGo === 'function' && NS.extra.length > 1) { ghGo(((ghIdx(live.g) + d) % NS.extra.length + NS.extra.length) % NS.extra.length); return; }
  stopTour(); step(d); setMode('run'); updateWatch(); };   // straight down to the track, watching them run
document.getElementById('wPrev').onclick = () => hop(-1);
document.getElementById('wNext').onclick = () => hop(1);
setInterval(updateWatch, 500);
// ⬇ one column at the bottom: the row of the moment, who you watch + clock, the four modes, the call to comment
{ const id = (x) => document.getElementById(x), b = document.createElement('div'), ctx = document.createElement('div');
  b.id = 'bottom'; ctx.id = 'ctx'; ctx.append(id('airNote'), id('quick'), id('rebase'), id('playBtn'), id('lookBtn'), id('near'), id('angles'), id('vFollow')); b.append(ctx, id('boost'), id('hud'), id('dock'), id('cta')); document.body.append(b);
  // 📱 phone: «VER MI CORREDOR» goes under ESPACIO · RUTA · CORRER, edge to edge; the other buttons stay above (computer: as before)
  const mq = matchMedia('(max-width: 760px)'), qm = id('qMe'), place = () => { if (mq.matches) id('dock').after(qm); else id('quick').append(qm); };
  // 📱 phone: the 🔊 sound button sits right under the ☰ menu
  const sb = id('sndBtn'), placeS = () => { if (!sb) return; if (mq.matches) document.body.append(sb); else id('views').append(sb); };
  // 📱 phone: one row of three (🏆 líder · 👥 donde hay más · 🔥 turbo), then VER MI CORREDOR, then ESPACIO · RUTA · CORRER
  const row = document.createElement('div'); row.id = 'row3';
  const placeR = () => { if (mq.matches) { row.append(id('qLead'), id('qPack'), id('boost')); b.append(row); } else { id('quick').prepend(id('qLead'), id('qPack')); ctx.after(id('boost')); row.remove(); } };
  row.addEventListener('click', (e) => { const bo = e.target.closest('#boost'); if (!bo || e.target.closest('a')) return; const a = bo.querySelector('a.golike'); if (a) a.click(); });
  const both = () => { place(); placeS(); placeR(); }; both(); try { mq.addEventListener('change', both); } catch (e) {} }
// on smaller screens the runner card starts compact; a tap opens or closes the rest
document.getElementById('card').addEventListener('click', (e) => { if (innerWidth <= 1300 && !e.target.closest('button, a, #cx')) document.getElementById('card').classList.toggle('open'); });
// 📱 on a phone the board starts small (top 3); a tap opens the top 10
if (false) { const bd = document.getElementById('board'); bd.classList.add('mini');   // (phones now show the board open)
  bd.addEventListener('click', (e) => { if (bd.classList.contains('mini')) { bd.classList.remove('mini'); e.stopPropagation(); } }, { capture: true }); }
renderer.domElement.addEventListener('pointerdown', stopTour);
document.getElementById('vPack').onclick = () => { stopTour(); flyTo(toVec(LAT, START_LON + 0.6, R), 1.1, 0.45); };
document.getElementById('vNext').onclick = () => { stopTour(); // jump to the next runner down the ranking
  const i = selected ? RUN.findIndex((r) => r.user === selected.userData.r.user) : -1; select(RUN[(i + 1) % RUN.length].user); };

// someone who is not in the race yet: gray runner at CDMX + how to enter
const IG = `https://www.instagram.com/${window.LGV.account || 'lagranvuelta_'}/`;
function showGhost(name) {
  if (selected) { const r0 = selected.userData.r; if (r0.pos > 3) { selected.remove(selected.userData.label); selected.userData.label = null; } else addLabel(selected, r0.pos === 1 ? 'lead' : ''); selected = null; }
  document.getElementById('card').style.display = 'none';
  ghost.visible = true; ghost.userData.label.element.textContent = name ? '@' + name + ' · ¿TÚ?' : 'ESTE PODRÍAS SER TÚ';
  document.getElementById('gwho').textContent = name ? '@' + name : '';
  document.getElementById('ghostcard').style.display = 'block';
  flyTo(ghost.position);
}
// ---------------------------------------------------------------- verify your @ with a code commented on Instagram
const CFG = window.LGV_CONFIG || {}, ONLINE = !!(CFG.supabaseUrl && CFG.supabaseKey);
let me = localStorage.getItem('lgv_me'), poller = null;
const $ = (id) => document.getElementById(id);
// 👀 in CORRER the chip of who you watch (◀ #1 @user ▶) sits right above ESPACIO · RUTA · CORRER, as wide as them; elsewhere back in its row
function placeWatch() {
  const w = $('watch'), hud = $('hud'), dock = $('dock'), bt = $('bottom'); if (!w || !hud || !dock || !bt) return;
  const run = document.body.classList.contains('m-run') && dock.parentElement === bt;   // (computer, card open: the modes sit under the card, the chip stays in its row)
  if (run) { if (w.nextElementSibling !== dock) dock.before(w); w.style.width = innerWidth > 760 ? dock.offsetWidth + 'px' : ''; }
  else if (w.parentElement !== hud) { const c = $('clock'); c && c.parentElement === hud ? hud.insertBefore(w, c) : hud.append(w); w.style.width = ''; }
}
addEventListener('resize', () => { try { placeWatch(); } catch (e) {} });
async function rpc(fn, args, raw) {                    // raw: the function returns a json list (keep all of it)
  const r = await fetch(`${CFG.supabaseUrl}/rest/v1/rpc/${fn}`, { method: 'POST', body: JSON.stringify(args),
    headers: { apikey: CFG.supabaseKey, Authorization: 'Bearer ' + CFG.supabaseKey, 'Content-Type': 'application/json' } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.message || 'No se pudo conectar');
  return Array.isArray(j) && !raw ? j[0] : j;
}
// 📊 anonymous visit counter (no IP, no personal data): a random id per browser, where you came from, phone or computer,
// who you searched, and your @ only if you verified it. Read it with: select * from private.visit_stats;
const VISIT = { id: null, vid: null };
(async () => { try {
  let v = localStorage.getItem('lgv_vid');
  if (!v) { v = crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem('lgv_vid', v); }
  VISIT.vid = v;
  const r = document.referrer ? new URL(document.referrer).hostname : '', ua = navigator.userAgent;
  const src = new URLSearchParams(location.search).get('r') ? 'invitación' : /instagram|facebook|threads/i.test(r + ' ' + ua) ? 'instagram'
    : r && !/lagranvuelta\.com$/.test(r) ? 'otro sitio' : 'directo';
  const dev = /ipad|tablet/i.test(ua) ? 'tablet' : /mobi|android|iphone/i.test(ua) ? 'celular' : 'computadora';
  let tk = null; try { tk = localStorage.getItem('lgv_token'); } catch (e) {}
  if (tk && !/^[0-9a-f-]{36}$/i.test(tk)) tk = null;
  VISIT.id = await rpc('lgv_visit', { p_vid: v, p_src: src, p_ref: r, p_device: dev, p_token: tk });
} catch (e) {} })();
function logSearch(u) { if (VISIT.id && u) rpc('lgv_visit_search', { p_visit: VISIT.id, p_vid: VISIT.vid, p_user: u }).catch(() => {}); }
function toast(t, ms = 3500) { const el = $('toast'), hide = () => { clearTimeout(toast.t); el.style.display = 'none'; };
  const s = document.createElement('span'), x = document.createElement('button'); s.textContent = t; x.className = 'tx'; x.textContent = '✕'; x.setAttribute('aria-label', 'Cerrar');
  el.replaceChildren(s, x); el.onclick = hide; el.style.display = 'block'; clearTimeout(toast.t); toast.t = setTimeout(hide, ms);
  if (!document.body.classList.contains('directo')) try { SND.ui.chime(); } catch (e) {} }
function showMe() { const c = $('meChip'); if (me) { c.textContent = '✅ @' + me; c.style.display = 'inline-block'; } else c.style.display = 'none'; }
function vstate(txt, cls = '') { const s = $('vstate'); s.textContent = txt; s.className = cls; }
function openVerify(claim) {
  $('vuser').textContent = claim.user; $('vcode').textContent = claim.code;
  $('vopen').href = window.LGV.latest || IG; $('verify').style.display = 'grid';
  vstate('⏳ Esperando tu comentario…'); poll(claim);
  if (Date.now() - (claim.t || 0) > 30e3) vsent();           // a code from before: they probably already commented
}
async function startVerify(user) {
  user = (user || '').trim().replace(/^@+/, '').toLowerCase(); if (!user) return;
  $('vuser').textContent = user; $('vcode').textContent = 'GV-····'; $('verify').style.display = 'grid'; vstate('Creando tu código…');
  try { const old = JSON.parse(localStorage.getItem('lgv_claim') || 'null');   // this browser's own pending code (the server no longer hands it to anyone else)
    if (old && old.user === user && Date.now() - (old.t || 0) < 100 * 60e3) { openVerify(old); return; }
    const c = await rpc('start_claim', { p_username: user });
    const claim = { id: c.claim_id, code: c.claim_code, user: c.claim_user, t: Date.now() };
    localStorage.setItem('lgv_claim', JSON.stringify(claim)); openVerify(claim);
  } catch (e) { vstate('⚠️ ' + e.message, 'bad'); }
}
// 🔎 while waiting: after "Ya lo comenté" the browser asks the server to check Instagram right now (claim_nudge:
// at most once every 10 s for the whole game) and shows live what is happening. Old servers: claim_status + the 1-minute clock.
var VP = { claim: null, sent: 0, opened: false, checks: 0, last: 0, skew: 0, nudge: true, tick: null };
const escH = (t) => String(t).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
function stopPoll() { clearInterval(poller); clearInterval(VP.tick); }
function poll(claim) {
  stopPoll();
  const same = VP.claim && VP.claim.id === claim.id;
  VP = { claim, sent: same ? VP.sent : 0, opened: same && VP.opened, checks: 0, last: 0, skew: 0, nudge: true, tick: null };
  const check = async () => {
    let s = null;
    try {
      if (VP.sent && VP.nudge && Date.now() - VP.sent < 15 * 60e3) {
        try { s = await rpc('claim_nudge', { p_id: claim.id });
          if (s && s.checks != null) { VP.checks = s.checks; VP.last = s.last_check ? s.last_check * 1000 : 0; VP.skew = Date.now() - s.now * 1000; } }
        catch (e) { VP.nudge = false; s = null; }        // not installed yet: the 1-minute clock still works
      }
      if (!s) { const t = await rpc('claim_status', { p_id: claim.id }); s = t ? { status: t.claim_status } : null; }
      if (s && s.status === 'verified') return verified(claim.user, claim.id);
      if (!s || s.status === 'expired') { stopPoll(); localStorage.removeItem('lgv_claim'); vstate('⌛ El código caducó (2 horas). Pide uno nuevo.', 'bad'); return; }
      vprog();
    } catch (e) { /* no internet for a moment: keep trying */ }
  };
  check(); poller = setInterval(check, 4000); VP.tick = setInterval(vprog, 1000); vprog();
}
function vsent() { if (!VP.sent) { VP.sent = Date.now(); if (poller) { const c = VP.claim; poll(c); } } }
function vprog() {
  const c = VP.claim; if (!c) return;
  const s = $('vstate'), code = escH(c.code), user = escH(c.user);
  if (!VP.sent) { s.className = ''; s.textContent = '⏳ Esperando tu comentario… cuando lo publiques toca «Ya lo comenté»'; return; }
  const sec = Math.floor((Date.now() - VP.sent) / 1000), clock = Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
  const ago = VP.last ? Math.max(0, Math.round((Date.now() - VP.skew - VP.last) / 1000)) : 0;
  const rev = !VP.nudge ? '📨 Revisamos los comentarios de Instagram 1 vez por minuto'
    : VP.checks ? `📨 Revisión ${VP.checks} de los comentarios de Instagram · hace ${ago} s`
    : '📨 Pidiéndole a Instagram los comentarios nuevos…';
  let h = `<div class="vl">✅ Código <b>${code}</b> listo para @${user}</div>`
    + `<div class="vl">${rev}</div>`
    + `<div class="vl wait">🔎 Buscando <b>${code}</b> de @${user}… ${clock}</div>`
    + `<div class="vwhy">¿Por qué tarda? Instagram no nos avisa cuando comentas: le preguntamos cada ${VP.nudge ? '10 segundos' : 'minuto'}`
    + ` y a veces tarda unos segundos más en mostrarnos los comentarios nuevos. Casi siempre es menos de ${VP.nudge ? '30 segundos' : '1 minuto'}.</div>`;
  if (sec > 75) h += `<div class="vhint">🤔 ¿Aún nada? Revisa que:<br>• lo comentaste en el <b>último video</b> de @lagranvuelta_<br>`
    + `• desde la cuenta <b>@${user}</b> (no otra)<br>• el código esté igual: <b>${code}</b>` + (sec > 900 ? '<br>Puedes cerrar esto: seguimos revisando y se guarda.' : '') + '</div>';
  s.className = 'prog'; s.innerHTML = h;
}
document.addEventListener('visibilitychange', () => {       // came back from Instagram after opening the video: start checking
  if (!document.hidden && VP.opened && !VP.sent && $('verify').style.display === 'grid') vsent();
});
function verified(user, id) {
  stopPoll(); localStorage.removeItem('lgv_claim'); localStorage.setItem('lgv_me', user); me = user; showMe();
  if (id) { token = id; localStorage.setItem('lgv_token', id);
    const ref = localStorage.getItem('lgv_ref');
    if (ref) rpc('lgv_invite', { p_token: id, p_ref: ref }).then((r) => { localStorage.removeItem('lgv_ref');
      if (r && r.ok) { addHours(user, r.hours); toast(`🤝 ¡Llegaste invitado por @${r.friend}! +2 h para los dos`, 5000); } }).catch(() => {});
    setTimeout(loadEnergy, 1500); }
  vstate('✅ ¡Listo, @' + user + '! Ya eres tú.', 'ok');
  setTimeout(() => { $('verify').style.display = 'none';
    addNewRunner(user);
    if (RUN.find((r) => r.user === user && !r.fresh)) { select(user); toast('🏃 ¡Hola @' + user + '! Este es tu corredor'); }
    else { select(user); toast('🏁 ¡Ya estás en la carrera, @' + user + '! Tus km se suman en unos minutos', 5000); } }, 1400);
}
$('vcode').onclick = () => { navigator.clipboard && navigator.clipboard.writeText($('vcode').textContent).then(() => ($('vtap').textContent = '¡Copiado! ✓')); };
$('vsent').onclick = () => { const c = JSON.parse(localStorage.getItem('lgv_claim') || 'null'); if (!c) return; if (!VP.claim || VP.claim.id !== c.id) poll(c); vsent(); };
$('vopen').addEventListener('click', () => { VP.opened = true; });
$('vnot').onclick = () => { stopPoll(); localStorage.removeItem('lgv_claim'); $('verify').style.display = 'none'; };
$('iam').onclick = () => selected && startVerify(selected.userData.r.user);
$('giam').onclick = () => startVerify($('gwho').textContent);
$('meChip').onclick = () => (RUN.some((r) => r.user === me) ? select(me) : showGhost(me));
if (!ONLINE) $('giam').style.display = 'none';
showMe();

// ---------------------------------------------------------------- ⚡ ENERGÍA: daily check-in with streak, invite a friend, vote
// The token is the id of the code this browser verified with: only this browser ever saw it.
let token = localStorage.getItem('lgv_token');
// 🔗 personal link (lagranvuelta.com/?k=…&u=…): opening it on another phone or browser enters already verified
{ const qs = new URLSearchParams(location.search), k = qs.get('k'), u = (qs.get('u') || '').toLowerCase().replace(/^@+/, '');
  // 🔒 the @ in the link is never trusted: the server says whose key it is (changing u= no longer lets anyone in as someone else)
  if (k || qs.get('u')) history.replaceState(null, '', location.pathname);
  window.__lgvLink = !!k;
  if (k && /^[0-9a-f-]{36}$/i.test(k) && ONLINE) {
    rpc('claim_status', { p_id: k }).then((t) => {
      const who = t && t.claim_status === 'verified' ? String(t.claim_user || '').toLowerCase() : '';
      if (!who) { toast('🔒 Ese link no es válido o ya caducó. Verifica tu @ otra vez', 5000); return; }
      token = k; me = who; try { localStorage.setItem('lgv_token', k); localStorage.setItem('lgv_me', who); } catch (e) {}
      showMe(); window.LGV_GO = who; if (who !== u) console.warn('link: @ ignored');
      setTimeout(() => { if (RUN.some((r) => r.user === who)) select(who); toast(`✅ Entraste como @${who}`, 4000); }, 1500);
      loadEnergy(); }).catch(() => toast('🔒 No pude comprobar tu link, inténtalo en un momento', 4000)); } }
// 🔒 the @ saved in this browser must match its key too (an edited lgv_me is put back to the real one, or dropped)
if (ONLINE && token && !window.__lgvLink && /^[0-9a-f-]{36}$/i.test(token)) rpc('claim_status', { p_id: token }).then((t) => {
  const who = t && t.claim_status === 'verified' ? String(t.claim_user || '').toLowerCase() : '';
  if (!who) { token = null; try { localStorage.removeItem('lgv_token'); } catch (e) {} return; }
  if (who !== (me || '').toLowerCase()) { me = who; try { localStorage.setItem('lgv_me', who); } catch (e) {} showMe(); } }).catch(() => {});
function copyMyLink() {
  if (!token || !me) return toast('🔒 Primero verifica tu @', 3000);
  const link = `https://lagranvuelta.com/?k=${token}&u=${encodeURIComponent(me)}`;
  const done = () => toast('🔗 Link copiado. Ábrelo en tu otro teléfono o navegador para entrar ya verificado. No lo compartas: es tu llave 🔑', 6500);
  if (navigator.clipboard) navigator.clipboard.writeText(link).then(done, () => prompt('Tu link personal (no lo compartas):', link)); else prompt('Tu link personal (no lo compartas):', link);
}
{ const ref = new URLSearchParams(location.search).get('r');   // arrived through a friend's link
  if (ref && ref.toLowerCase() !== (me || '').toLowerCase()) localStorage.setItem('lgv_ref', ref.toLowerCase()); }
const REWARD = (day) => (day >= 7 ? 3 : day >= 3 ? 2 : 1);
const hTxt = (h) => (h >= 1 ? `+${h} h` : `+${Math.round(h * 60)} min`);
// show the new hours on the globe right away (the official count adds them within 10 minutes)
function addHours(user, h) {
  const r = RUN.find((x) => x.user.toLowerCase() === user.toLowerCase()); if (!r) return;
  const t = nowMin(), add = h * 60;
  if (!r.segs) r.segs = [[t, t + add]];
  else { const last = r.segs[r.segs.length - 1]; if (last[2] === 0) { const a = Math.max(t, last[1]); r.segs.push([a, a + add]); } else if (last[2] && last[1] >= t) r.segs.push([last[1], last[1] + add]); else if (last[1] >= t) last[1] += add; else r.segs.push([t, t + add]); }
  const g = runners.find((x) => x.userData.r === r); if (g) { g.userData.running = isRunning(r); placeRunner(g); }
  if (selected && selected.userData.r === r) select(r.user);
}
let meState = null, predData = null;
async function loadEnergy() {
  if (!ONLINE) return;
  try { meState = token ? await rpc('lgv_me', { p_token: token }) : null; } catch (e) { meState = null; }
  if (meState && !meState.ok) { meState = null; }
  try { predData = await rpc('lgv_prediction', { p_token: token || null }); } catch (e) { predData = null; }
  await loadDaily();
  try { TOP = await rpc('lgv_top_tramos', { p_token: token || null }); } catch (e) { TOP = null; }
  try { WEEK = await rpc('lgv_top_week', {}, true); } catch (e) { WEEK = null; }
  const ready = meState && !meState.today, b = $('vEnergy');
  b.classList.toggle('ready', !!ready || !!(predData && predData.open && !predData.open.mine && meState));
  b.textContent = ready ? '⚡ ¡RECARGA LISTA!' : '⚡ ENERGÍA';
  if ($('energy').style.display === 'grid') renderEnergy();
}
function renderEnergy() {
  const box = $('ebody');
  try { renderEnergyIn(box); }
  catch (e) {                                                            // never leave the panel empty: show what failed
    console.error('energía', e);
    box.innerHTML = (box.innerHTML || '') + `<div class="esec"><b>⚠️ Algo no cargó</b><p class="small">Cierra y vuelve a abrir. Si sigue, mándanos captura: ${String(e && e.message || e).slice(0, 140)}</p></div>`;
  }
}
function renderEnergyIn(box) {
  const who = me || '';
  let h = '';
  const part = (name, f) => { try { h += f(); } catch (e) { console.error(name, e); h += `<div class="esec"><b>⚠️ ${name}</b><p class="small">No cargó: ${String(e && e.message || e).slice(0, 120)}</p></div>`; } };
  if (!meState) {
    h += `<div class="esec"><b>Primero verifica tu @</b><p>Es gratis y toma un minuto: comentas un código en el último video y listo.</p>
      <div class="erow"><input id="euser" placeholder="tu @ de Instagram" value="${who}"><button id="ever" class="ebtn">✅ VERIFICAR</button></div></div>`;
  }
  // 1) daily check-in
  const st = meState ? meState.streak : 0, today = meState && meState.today, next = today ? st + 1 : st + 1;
  let dots = ''; for (let d = 1; d <= 7; d++) dots += `<span class="${d <= st ? 'on' : ''}">${d === 7 ? '🔥' : d}</span>`;
  h += `<div class="esec"><b>⚡ Recarga diaria</b><p>Entra cada día y recarga tu tanque. Días seguidos valen más:
      +1 h · desde el día 3 +2 h · desde el día 7 +3 h.</p><div class="dots">${dots}</div>
      <button id="echeck" class="ebtn big" ${!meState || today ? 'disabled' : ''}>${!meState ? '🔒 Verifícate para recargar'
        : today ? `✅ Ya recargaste hoy · mañana ${hTxt(REWARD(st + 1))}` : `⚡ ¡RECARGAR ENERGÍA! ${hTxt(REWARD(next))}`}</button>
      ${meState ? `<p class="small">Racha: <b>${st} ${st === 1 ? 'día' : 'días'}</b> · energía ganada en la web: <b>${Math.round(meState.bonus_h * 10) / 10} h</b></p>` : ''}</div>`;
  part('Retos y ruleta', () => dailyHtml(st, today));
  // 2) invite
  const link = `https://lagranvuelta.com/?r=${encodeURIComponent(who || 'tu_usuario')}`;
  h += `<div class="esec"><b>🤝 Invita a un amigo</b><p>Cuando un amigo entra con tu link y se verifica, <b>ganan +2 h los dos</b>.</p>
      ${meState ? `<div class="erow"><input readonly value="${link}"><button id="ecopy" class="ebtn">📋 COPIAR</button></div>
      <p class="small">Amigos que ya entraron: <b>${meState.invites}</b></p>` : '<p class="small">🔒 Verifícate para tener tu link.</p>'}</div>`;
  // 3) 🔮 prediction: who will be #1 tomorrow at 9 pm (Mexico City)
  if (predData && predData.open) {
    const O = predData.open, L = predData.live, Z = predData.last;
    const left = (ep) => { const m = Math.max(0, Math.round((ep * 1000 - Date.now()) / 60000)); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`; };
    h += `<div class="esec"><b>🔮 Predicción · ${O.mine ? 'ya apostaste' : '+15 min por apostar'}</b>`;
    if (Z && Z.winner) {                                                  // the last round that was decided
      const won = Z.mine && Z.mine === Z.winner;
      h += `<p class="small">Última ronda: a las 9 pm iba #1 <b>@${Z.winner}</b> · acertaron ${Z.right} de ${Z.total}.` +
        (Z.mine ? (won ? ' <b>✅ ¡Acertaste! +1 h</b>' : ` Tú dijiste @${Z.mine}.`) : '') + '</p>';
    }
    if (L && !L.resolved && L.mine)                                       // today's round, still being decided
      h += `<p class="small">Hoy a las 9 pm: apostaste por <b>@${L.mine}</b> · ahora va #1 <b>@${RUN[0].user}</b> · faltan ${left(L.cutoff)}.</p>`;
    const tot = Object.values(O.counts).reduce((a, n) => a + n, 0);
    h += `<p class="q">¿Quién irá #1 mañana a las 9 pm (hora CDMX)?</p><p class="small">Si aciertas: <b>+1 h</b> en tu tanque. Puedes cambiar tu apuesta hasta las 11:59 pm.</p>` +
      RUN.slice(0, 10).map((r) => { const u = r.user.toLowerCase(), n = O.counts[u] || 0, pc = tot ? Math.round(n * 100 / tot) : 0;
        return `<button class="opt ${O.mine === u ? 'mine' : ''}" data-u="${u}" ${!meState ? 'disabled' : ''}>
          <i style="width:${O.mine ? pc : 0}%"></i><span>#${r.pos} @${r.user}</span>${O.mine ? `<em>${pc}%</em>` : ''}</button>`; }).join('') +
      `${!meState ? '<p class="small">🔒 Verifícate para apostar.</p>' : `<p class="small">${tot} ${tot === 1 ? 'apuesta' : 'apuestas'} · se decide en ${left(O.cutoff)}</p>`}</div>`;
  }
  box.innerHTML = h;
  if ($('ever')) $('ever').onclick = () => { $('energy').style.display = 'none'; startVerify($('euser').value); };
  if ($('echeck')) $('echeck').onclick = async () => {
    const b = $('echeck'); b.disabled = true; b.textContent = '⏳ Recargando…';
    try { const r = await rpc('lgv_checkin', { p_token: token });
      if (!r.already) { addHours(me, r.hours); toast(`⚡ ¡${hTxt(r.hours)} en tu tanque, @${me}! Racha: ${r.streak} ${r.streak === 1 ? 'día' : 'días'}`, 5000); }
    } catch (e) { toast('⚠️ ' + e.message); }
    loadEnergy();
  };
  if ($('ecopy')) $('ecopy').onclick = () => {
    if (navigator.share) navigator.share({ title: 'La Gran Vuelta', text: '¡Corre conmigo en La Gran Vuelta! 🏃', url: link }).catch(() => {});
    else navigator.clipboard && navigator.clipboard.writeText(link).then(() => ($('ecopy').textContent = '¡COPIADO! ✓'));
  };
  dailyWire();
  box.querySelectorAll('.opt').forEach((b) => (b.onclick = async () => {
    if (predData.open.mine === b.dataset.u) return;
    box.querySelectorAll('.opt').forEach((x) => (x.disabled = true));
    try { const r = await rpc('lgv_predict', { p_token: token, p_pick: b.dataset.u });
      if (!r.already) { addHours(me, r.hours); toast(`🔮 Apostaste por @${r.pick} · ${hTxt(r.hours)} en tu tanque. Si acierta, +1 h más`, 5000); }
      else toast(`🔮 Cambiaste tu apuesta a @${r.pick}`, 3000);
    } catch (e) { toast('⚠️ ' + e.message); }
    loadEnergy();
  }));
}
$('vEnergy').onclick = () => { $('energy').style.display = 'grid'; renderEnergy(); loadEnergy(); };
// 👤 phone: open / close the runner card from its tab under the board
document.getElementById('cardTab').onclick = () => { const on = document.body.classList.toggle('cardOpen');
  document.getElementById('cardTab').textContent = on ? '🏆 VAN PRIMERO' : '👤 FICHA'; layoutTop(); };
setInterval(() => { if (innerWidth < 760) layoutTop(); }, 700);
// 📱 ☰ menu on phones: the secondary buttons, built from the real ones so they do exactly the same thing
{ const btn = document.getElementById('menuBtn'), menu = document.getElementById('menu');
  // 📱 everything in one menu, in groups, from the most important to the least (H: = an option of 🎉 MÁS)
  const items = (mine = document.getElementById('meChip').style.display !== 'none' && document.getElementById('meChip').textContent) => [
    ['#', '🏃 TU CORREDOR'], ...(mine ? [['meChip', '🏃 Ver mi corredor']] : [['_find', '🔍 Búscate']]), ['vLook', '🎨 Personalízalo'], ['H:rival', '🎯 Tu rival'], ['H:diary', '📔 Tu diario'],
    ['H:album', '📸 Álbum de viaje'], ...(mine ? [['myLink', '🔗 Mi link']] : []),
    ['#', '🎮 JUEGA Y GANA'], ['vEnergy', '⚡ Ganar energía'], ['vFlash', document.getElementById('vFlash').textContent.includes('VIVO') ? '🔴 Relámpago EN VIVO' : '⚡ Carrera relámpago'],
    ['_barco', '🚤 Carrera de barquitos · inscríbete'], ['_salto', '🦔 Salta erizos (+15 min)'], ['_sprintMini', '🏃 Sprint final (+15 min)'], ['H:month', '🏁 Final del mes'], ['H:vote', '🗳️ Vota el evento'],
    ['#', '👀 LA CARRERA'], ['vLead', '🏆 Ver al líder'], ['vPack', '👥 Ver el pelotón'], ...(mine ? [['_find', '🔍 Buscar a alguien']] : []), ['H:fant', '👻 El Fantasma'],
    ['H:records', '🏆 Récords'], ['H:pais', '🌎 Países'], ['H:res', '📋 Resumen del día'], ['H:hall', '🏛️ Salón de la fama'],
    ['#', '💬 COMUNIDAD'], ['H:comm', '🤝 Comunidad'], ['H:friends', '⭐ Mis amigos'], ['H:msg', '💬 Mensaje en la pista'], ['vIdeas', '💡 Ideas'], ['H:dir', '📺 Modo directo'],
    ['#', '⚙️ AYUDA'], ['vHow', '❓ ¿Cómo funciona?'], ['_snd', (() => { try { return SND.on ? '🔊 Sonido' : '🔇 Sonido (apagado)'; } catch (e) { return '🔊 Sonido'; } })()],
    ['clean', document.body.classList.contains('clean') ? '👀 Mostrar botones' : '🙈 Ocultar botones'], ['_priv', '🔒 Privacidad']];
  const act = (id) => { try { usoEv('menu:' + id.replace(/^H:/, '')); } catch (e) {} if (id === '_priv') return openPriv(); if (id === '_salto') return saltoOpen(); if (id === '_barco') return openBarco(); if (id === '_sprintMini') return miniOpen(); if (id === '_snd') return setTimeout(() => window.openSnd && window.openSnd(), 50); if (id.startsWith('H:')) return hubGo(id.slice(2));
    if (id !== '_find') return document.getElementById(id).click();
    document.querySelector('#dock button[data-mode=space]').click(); setTimeout(() => { const q = document.getElementById('q'); q.scrollIntoView({ block: 'center' }); q.focus(); }, 300); };
  btn.onclick = (e) => { e.stopPropagation();
    if (menu.classList.toggle('open')) { menu.innerHTML = ''; const NW = typeof newsUnseen === 'function' ? newsUnseen() : [];
      if (NW.length) { const h = document.createElement('div'); h.className = 'mh nwh'; h.textContent = '🆕 NOVEDADES · ' + NW.length; menu.appendChild(h);
        for (const n of NW) { const b = document.createElement('button'); b.className = 'nw wide'; b.innerHTML = escH(n.t) + '<small>' + escH(n.d) + '</small>';
          b.onclick = () => { newsSeen(n.k); menu.classList.remove('open'); if (n.id) act(n.id); }; menu.appendChild(b); } }
      for (const [id, label] of items()) { if (id === '#') { const h = document.createElement('div'); h.className = 'mh'; h.textContent = label; menu.appendChild(h); continue; }
        const b = document.createElement('button'); b.textContent = label; const nk = NW.find((n) => n.id === id); if (nk) b.classList.add('nw');
        b.onclick = () => { if (nk) newsSeen(nk.k); menu.classList.remove('open'); act(id); }; menu.appendChild(b); }
      NW.filter((n) => !n.id).forEach((n) => newsSeen(n.k)); } };
  addEventListener('pointerdown', (e) => { if (menu.classList.contains('open') && !menu.contains(e.target) && e.target !== btn) menu.classList.remove('open'); }); }
// 🙈 hide / show all the buttons (remembered on this device)
{ const b = document.getElementById('clean'), set = (on) => { document.body.classList.toggle('clean', on); b.textContent = on ? '👀 MOSTRAR' : '🙈 OCULTAR';
    try { localStorage.setItem('lgv_clean', on ? '1' : ''); } catch (e) {} };
  let saved = false; try { saved = !!localStorage.getItem('lgv_clean'); } catch (e) {}
  set(saved); b.onclick = () => set(!document.body.classList.contains('clean')); }
// 💡 ideas box: players propose things for the game and vote; the most voted gets made (the creator marks them in Supabase)
let ideasT = 0;
async function loadIdeas() {
  const list = $('ilist'), form = $('iform'), esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  form.innerHTML = meState ? `<textarea id="itext" maxlength="180" placeholder="Mi idea es… (por ejemplo: que haya carreras de equipos)"></textarea>
      <button id="isend" class="ebtn big">💡 ENVIAR MI IDEA</button>`
    : '<p class="small">🔒 Para proponer y votar, verifica tu @ (es gratis y toma un minuto).</p><button id="iver" class="ebtn big">✅ VERIFICARME</button>';
  if ($('iver')) $('iver').onclick = () => { $('ideas').style.display = 'none'; startVerify(me || ''); };
  if ($('isend')) $('isend').onclick = async () => { const t = $('itext').value.trim(); if (t.length < 8) return toast('✍️ Escribe un poquito más'); $('isend').disabled = true;
    try { await rpc('lgv_idea_add', { p_token: token, p_text: t }); toast('💡 ¡Idea enviada! Que voten los demás', 3500); loadIdeas(); } catch (e) { toast('⚠️ ' + e.message); $('isend').disabled = false; } };
  let items;
  try { items = await rpc('lgv_ideas', { p_token: token || null }); } catch (e) { list.innerHTML = '<p class="small">El buzón de ideas abre muy pronto 🙌</p>'; return; }
  if (!items.length) { list.innerHTML = '<p class="small">Todavía no hay ideas. ¡Sé el primero!</p>'; return; }
  const ST = { nueva: '', haciendo: ' · ⚙️ en proceso', hecha: ' · ✅ ¡ya está en el juego!' };
  list.innerHTML = items.map((i) => `<div class="irow ${i.status === 'hecha' ? 'done' : i.status === 'haciendo' ? 'doing' : ''}">
      <button class="vote ${i.mine ? 'mine' : ''}" data-id="${i.id}" ${!meState || i.status === 'hecha' ? 'disabled' : ''}>▲<br>${i.votes}</button>
      <div><div class="itext">${esc(i.text)}</div><div class="imeta">@${esc(i.username)}${ST[i.status] || ''}</div></div></div>`).join('');
  list.querySelectorAll('.vote').forEach((b) => (b.onclick = async () => { b.disabled = true;
    try { await rpc('lgv_idea_vote', { p_token: token, p_idea: +b.dataset.id }); } catch (e) { toast('⚠️ ' + e.message); } loadIdeas(); }));
}
$('vIdeas').onclick = () => { $('ideas').style.display = 'grid'; loadIdeas(); };
$('ix').onclick = () => ($('ideas').style.display = 'none');
$('ideas').onclick = (e) => { if (e.target.id === 'ideas') $('ideas').style.display = 'none'; };
$('myLink').onclick = (e) => { e.stopPropagation(); copyMyLink(); };
$('sprintBtn').onclick = (e) => { e.stopPropagation(); doSprint(); };
$('logBtn').onclick = (e) => { e.stopPropagation(); openLog(); };
$('lookBtn2').onclick = (e) => { e.stopPropagation(); openLook(); };
// 📱 the runner card never runs under the bottom bar: it stops above it and scrolls inside
setInterval(() => { const c = $('card'); if (!c) return;
  if (c.style.display !== 'block' || innerWidth > 760) { c.style.removeProperty('max-height'); c.style.removeProperty('overflow-y'); return; }
  const d = document.getElementById('dock'), lim = d && d.getBoundingClientRect().height ? d.getBoundingClientRect().top : innerHeight;
  c.style.setProperty('max-height', Math.max(220, lim - 8 - c.getBoundingClientRect().top) + 'px', 'important'); c.style.setProperty('overflow-y', 'auto', 'important'); }, 600);
pendApply();
// 🎮 phone right column (watching them run): sprint, energy, play the turbo stretch, look back
$('qSprint').onclick = (e) => { e.stopPropagation(); doSprint(); };
$('qEnergy').onclick = (e) => { e.stopPropagation(); $('vEnergy').click(); };
$('qTurbo').onclick = (e) => { e.stopPropagation(); $('playBtn').click(); };
$('qLook').onclick = (e) => { e.stopPropagation(); $('lookBtn').click(); };
setInterval(() => { const sp = me && RUN.find((x) => x.user === me), on = sp && sprintNow(sp);
  $('qSprint').textContent = on ? `🚀 ${Math.max(1, Math.round(on[1] - nowMin()))} min` : '🚀 SPRINT';
  $('qLook').textContent = document.body.classList.contains('lookback') ? '🔄 ADELANTE' : '🔄 ATRÁS';
  if (sp) { const m = tankLeft(sp), w = $('tankW');                       // ⛽ your tank: hours left (the bar fills up to the 50 h sprint mark)
    $('tankH').textContent = m <= 0 ? 'VACÍO' : m >= 600 ? `${Math.floor(m / 60)} horas` : m >= 60 ? `${Math.floor(m / 60)} h ${Math.round(m % 60)} min` : `${Math.round(m)} min`; $('tankF').style.width = `${Math.min(100, m / (SPRINT_H * 60) * 100)}%`;
    w.classList.toggle('low', m > 0 && m < 60); w.classList.toggle('empty', m <= 0);
    w.title = m > 0 ? `Te quedan ${fmtLeft(m)} corriendo a 40 km/h · con ${SPRINT_H} h puedes usar el SPRINT` : 'Tanque vacío: vas caminando a 10 km/h. ¡Comenta para llenarlo!'; } }, 1000);
$('tankW').onclick = (e) => { e.stopPropagation(); $('vEnergy').click(); };
// ❓ how it works
$('vHow').onclick = () => { $('hvideo').href = window.LGV.latest || IG; $('how').style.display = 'grid'; };
$('hx').onclick = () => ($('how').style.display = 'none');
$('how').onclick = (e) => { if (e.target.id === 'how') $('how').style.display = 'none'; };
$('ex').onclick = () => ($('energy').style.display = 'none');
$('energy').onclick = (e) => { if (e.target.id === 'energy') $('energy').style.display = 'none'; };
if (!ONLINE) $('vEnergy').style.display = 'none';
// verified before tokens existed: ask once to verify again so the energy works
loadEnergy().then(() => { if (me && !token) toast('⚡ Vuelve a verificar tu @ para ganar energía en la web', 5000);
  else if (meState && !meState.today) setTimeout(() => toast('⚡ ¡Tu recarga diaria está lista! Toca ⚡ arriba', 5000), 4000); });
setInterval(loadEnergy, 5 * 60e3);
// verified players who are not in the last count yet also appear on the globe
if (ONLINE) fetch(`${CFG.supabaseUrl}/rest/v1/rpc/list_players`, { method: 'POST', body: '{}',
  headers: { apikey: CFG.supabaseKey, Authorization: 'Bearer ' + CFG.supabaseKey, 'Content-Type': 'application/json' } })
  .then((r) => r.json()).then((list) => { if (Array.isArray(list)) list.forEach((p) => addNewRunner(p.username, p.verified_at)); }).catch(() => {});
{ const c = JSON.parse(localStorage.getItem('lgv_claim') || 'null'); // a code still waiting from before
  if (ONLINE && c && Date.now() - c.t < 2 * 3600e3) setTimeout(() => openVerify(c), 1200); }

function hideGhost() { ghost.visible = false; document.getElementById('ghostcard').style.display = 'none'; }
document.getElementById('gx').onclick = () => { hideGhost(); flyHome(); };
document.getElementById('gfollow').href = IG;

// ---------------------------------------------------------------- card for stories (1080x1920)
const ACC = window.LGV.account || 'lagranvuelta_';
const hex = (n) => '#' + n.toString(16).padStart(6, '0');
function storyCard(g) {
  const r = g.userData.r, W = 1080, H = 1920, c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d'), INK = '#1A0A10';
  const T = (s, px, py, size, fill, o = {}) => { x.font = `${o.w || 900} ${size}px ${o.f || '"Arial Black", Impact, sans-serif'}`; x.textAlign = o.a || 'center'; x.textBaseline = 'middle';
    x.lineJoin = 'round'; if (o.stroke !== 0) { x.lineWidth = o.stroke || size * 0.2; x.strokeStyle = INK; x.strokeText(s, px, py); } x.fillStyle = fill; x.fillText(s, px, py); };
  const fitT = (s, px, py, size, max, fill, o) => { x.font = `${o && o.w || 900} ${size}px ${o && o.f || '"Arial Black", sans-serif'}`; while (x.measureText(s).width > max && size > 20) { size -= 2; x.font = `${o && o.w || 900} ${size}px ${o && o.f || '"Arial Black", sans-serif'}`; } T(s, px, py, size, fill, o); };
  const box = (bx, by, bw, bh, fill, rad = 34) => { x.fillStyle = INK; x.beginPath(); x.roundRect(bx, by + 10, bw, bh, rad); x.fill();
    x.fillStyle = fill; x.lineWidth = 9; x.strokeStyle = INK; x.beginPath(); x.roundRect(bx, by, bw, bh, rad); x.fill(); x.stroke(); };
  const circ = (cx, cy, rr, fill, lw = 10) => { x.beginPath(); x.arc(cx, cy, rr, 0, 7); x.fillStyle = fill; x.fill(); x.lineWidth = lw; x.strokeStyle = INK; x.stroke(); };
  // background + stars
  const bg = x.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#1C1650'); bg.addColorStop(1, '#7B3FD1'); x.fillStyle = bg; x.fillRect(0, 0, W, H);
  for (let i = 0; i < 90; i++) { x.beginPath(); x.arc((i * 197) % W, (i * 263) % H, 2 + (i % 3), 0, 7); x.fillStyle = 'rgba(255,255,255,.6)'; x.fill(); }
  // planet at the bottom with the dashed route
  circ(540, 2350, 1050, '#4FA8E8', 14);
  x.save(); x.beginPath(); x.arc(540, 2350, 1043, 0, 7); x.clip();
  for (const [lx, ly, lr] of [[160, 1420, 260], [820, 1380, 300], [500, 1600, 200]]) { circ(lx, ly, lr, '#7CC86A', 10); }
  x.setLineDash([46, 30]); x.lineWidth = 14; x.strokeStyle = '#F2741E'; x.beginPath(); x.arc(540, 2350, 830, Math.PI * 1.15, Math.PI * 1.85); x.stroke(); x.restore();
  // title
  T('LA GRAN VUELTA', 540, 150, 104, '#FFFFFF', { stroke: 22 });
  T('ASÍ VA MI CORREDOR', 540, 255, 52, '#FFD23F', { stroke: 13 });
  const md = medalsOf(r.user), cnt = [0, 1, 2].map((i) => md.filter((m) => m[0] === i).length);
  if (md.length) T(cnt.map((n, i) => (n ? `${MEDAL[i]} ${n}` : '')).filter(Boolean).join('    '), 540, 350, 64, '#FFFFFF', { stroke: 12 });
  // big runner: a 3D photo of THEIR runner, exactly as they customized it (head, shirt, hat, flag, trail), like the PERSONALIZA preview
  const run = g.userData.running; let drew = false;
  try { const { c: s3 } = snap3d([r], false); x.drawImage(s3, 110, 470, 860, 860); drew = true; } catch (e) { console.error('foto 3D', e); }
  if (!drew) {                                                       // (no 3D on this phone: the drawn chibi, same colours as on the globe)
  const cx = 540, by = 990;
  x.save(); x.translate(cx, by); x.rotate(run ? -0.06 : 0);
  const leg = (dx, ang) => { x.save(); x.translate(dx, 150); x.rotate(ang); x.fillStyle = '#2A2F6A'; x.lineWidth = 10; x.strokeStyle = INK; x.beginPath(); x.roundRect(-34, 0, 68, 170, 34); x.fill(); x.stroke(); x.restore(); };
  leg(-55, run ? 0.5 : 0.15); leg(55, run ? -0.55 : -0.15);
  x.fillStyle = hex(g.userData.shirt); x.lineWidth = 12; x.strokeStyle = INK; x.beginPath(); x.roundRect(-130, -60, 260, 260, 120); x.fill(); x.stroke();
  T('#' + r.pos, 0, 75, 92, INK, { stroke: 0 });
  circ(0, -250, 200, hex(g.userData.skin), 12);
  x.fillStyle = '#2A1A14'; x.beginPath(); x.arc(0, -262, 206, Math.PI * 1.02, Math.PI * 1.98); x.closePath(); x.fill(); x.lineWidth = 12; x.stroke();
  for (const dx of [-72, 72]) { x.fillStyle = INK; x.beginPath(); x.ellipse(dx, -215, 30, 42, 0, 0, 7); x.fill(); x.fillStyle = '#fff'; x.beginPath(); x.arc(dx + 10, -232, 11, 0, 7); x.fill(); }
  x.fillStyle = '#F27A9A'; for (const dx of [-120, 120]) { x.globalAlpha = .55; x.beginPath(); x.ellipse(dx, -160, 30, 18, 0, 0, 7); x.fill(); } x.globalAlpha = 1;
  x.lineWidth = 9; x.strokeStyle = INK; x.beginPath(); x.arc(0, -165, 34, 0.15 * Math.PI, 0.85 * Math.PI); x.stroke();
  x.restore();
  }
  if (run) for (const [lx, ly] of [[300, 900], [270, 1000], [310, 1100]]) { x.lineWidth = 12; x.strokeStyle = '#fff'; x.lineCap = 'round'; x.beginPath(); x.moveTo(lx, ly); x.lineTo(lx - 90, ly); x.stroke(); }
  // @handle
  box(110, 1330, 860, 120, '#FFFFFF'); fitT('@' + r.user, 540, 1390, 64, 800, INK, { stroke: 0, w: 'bold', f: 'Verdana, sans-serif' });
  // stats
  box(80, 1490, 920, 300, '#1E2A66');
  T(fmt(r.km) + ' KM', 540, 1555, 92, '#7CFF6A', { stroke: 16 });
  { const k = r.km % LAP, nx = PLACES.find((q) => q[0] > k) || [LAP, 'CDMX'];
    T((r.pos === 1 ? '#1 · ' : `#${r.pos} · `) + `RUMBO A ${nx[1]} · ${fmt(nx[0] - k)} KM`, 540, 1650, 40, '#FFFFFF', { stroke: 10 }); }
  const pct = (r.km % LAP) / LAP; x.fillStyle = '#ddd'; x.lineWidth = 7; x.strokeStyle = INK; x.beginPath(); x.roundRect(170, 1715, 740, 40, 20); x.fill(); x.stroke();
  x.fillStyle = '#7CFF6A'; x.beginPath(); x.roundRect(174, 1719, Math.max(40, 732 * pct), 32, 16); x.fill();
  T(`VUELTA ${Math.floor(r.km / LAP) + 1} · ${(pct * 100).toFixed(1)}%`, 540, 1736, 26, INK, { stroke: 0 });
  // call to action: who they chase, and the invitation to run together
  const rv = rivalOf(r), kings = (window.LGV.kings || []).filter((q) => q[1] === r.user).length;
  if (rv) T(`🎯 A ${fmt(rv.gap)} KM DE @${rv.a.user}`, 540, 445, 40, '#FFFFFF', { stroke: 10 });
  if (kings) T(`👑 REY DEL DÍA ×${kings}`, 540, rv ? 510 : 445, 44, '#FFD23F', { stroke: 11 });
  box(60, 1795, 960, 110, '#F2741E', 26);
  fitT('¡CORRE CONMIGO EN LAGRANVUELTA.COM!', 540, 1832, 44, 900, '#FFFFFF', { stroke: 10 });
  fitT(`COMENTA EN @${ACC} = 1 HORA CORRIENDO`, 540, 1880, 28, 900, '#FFD23F', { stroke: 7 });
  return c;
}
let cardBlob = null;
document.getElementById('share').onclick = () => {
  if (!selected) return;
  storyCard(selected).toBlob((b) => { cardBlob = b; document.getElementById('shot').src = URL.createObjectURL(b); document.getElementById('modal').style.display = 'grid'; }, 'image/png');
};
const fileName = () => `lagranvuelta-${selected.userData.r.user}.png`;
const download = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(cardBlob); a.download = fileName(); a.click(); };
document.getElementById('doSave').onclick = download;
document.getElementById('doShare').onclick = async () => {
  markShare();
  const file = new File([cardBlob], fileName(), { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], text: `Voy #${selected.userData.r.pos} en La Gran Vuelta 🏃 ¡Corre conmigo! lagranvuelta.com @${ACC}` }); } catch (e) {} }
  else download(); // on a computer there is no share sheet: download it
};
document.getElementById('doClose').onclick = () => (document.getElementById('modal').style.display = 'none');
// ---------------------------------------------------------------- 📸 3D photos (finish line, podium) with the same chibis as on the globe
let SNAP = null;
function snap3d(rs, podium) {
  if (!SNAP) { const ren = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true }); ren.setPixelRatio(1); ren.setSize(760, 760, false);
    const sc = new THREE.Scene(); sc.add(new THREE.AmbientLight(0xFFFFFF, 2.0)); const s = new THREE.DirectionalLight(0xFFF6E8, 1.3); s.position.set(-4, 10, 8); sc.add(s);
    SNAP = { ren, sc, cam: new THREE.PerspectiveCamera(30, 1, 0.1, 100) }; }
  const { ren, sc, cam } = SNAP, grp = new THREE.Group(); sc.add(grp);
  const HH = [1.15, 0.8, 0.5], XX = [0, -1.95, 1.95], COL = [0xFFD23F, 0xDDE3EE, 0xE8995A], pts = [];
  if (podium) { cam.fov = 36; cam.position.set(0, 2.4, 9.6); cam.lookAt(0, 1.75, 0); } else { cam.fov = 30; cam.position.set(0.6, 1.7, 6); cam.lookAt(0, 1.25, 0); }
  cam.updateProjectionMatrix(); cam.updateMatrixWorld();
  rs.forEach((r, i) => { if (!r) return;
    const g = t3Runner(r), x = podium ? XX[i] : 0, y = podium ? HH[i] : 0, u = g.userData;
    g.rotation.set(0, podium ? -XX[i] * 0.1 : -0.3, 0); g.position.set(x, y, 0); grp.add(g);
    if (!podium) t3Stride(g, 1.3, false);
    else if (i === 0 && u.arms) { u.arms[0].rotation.z = -2.6; u.arms[1].rotation.z = 2.6; }              // the winner raises both arms
    else if (u.arms) u.arms[i === 1 ? 1 : 0].rotation.z = i === 1 ? 2.5 : -2.5;                           // 2nd and 3rd wave one
    if (podium) { const b = outline(new THREE.Mesh(new THREE.BoxGeometry(1.8, HH[i], 1.5), toon(COL[i])), 1.03); b.position.set(x, HH[i] / 2, 0); grp.add(b);
      const v = new THREE.Vector3(x, HH[i] * 0.45, 0.75).project(cam); pts[i] = [(v.x + 1) / 2 * 760, (1 - v.y) / 2 * 760]; }
  });
  ren.render(sc, cam);
  const c = document.createElement('canvas'); c.width = c.height = 760; c.getContext('2d').drawImage(ren.domElement, 0, 0);
  sc.remove(grp);
  return { c, pts };
}
function photoCard(kind, title, sub, rs, lines) {
  const W = 1080, H = 1920, c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'), INK = '#1A0A10';
  const bg = x.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#1C1650'); bg.addColorStop(1, '#7B3FD1'); x.fillStyle = bg; x.fillRect(0, 0, W, H);
  x.save(); x.translate(540, 900); for (let i = 0; i < 24; i++) { x.rotate(Math.PI / 12); x.fillStyle = i % 2 ? 'rgba(255,210,63,.10)' : 'rgba(255,255,255,.05)'; x.beginPath(); x.moveTo(0, 0); x.lineTo(-130, -1500); x.lineTo(130, -1500); x.fill(); } x.restore();
  for (let i = 0; i < 110; i++) { x.fillStyle = ['#FFD23F', '#7CFF6A', '#F27A9A', '#4FA3EC', '#FFFFFF'][i % 5]; x.save(); x.translate((i * 397) % W, 380 + (i * 233) % 1100); x.rotate(i); x.fillRect(-10, -5, 20, 10); x.restore(); }
  const T = (str, px, py, size, fill, st = size * 0.2) => { const f = () => (x.font = `900 ${size}px "Arial Black", Impact, sans-serif`); f();
    while (x.measureText(str).width > 1000 && size > 20) { size -= 2; f(); st = Math.min(st, size * 0.2); }
    x.textAlign = 'center'; x.textBaseline = 'middle'; x.lineJoin = 'round'; if (st) { x.lineWidth = st; x.strokeStyle = INK; x.strokeText(str, px, py); } x.fillStyle = fill; x.fillText(str, px, py); };
  T('LA GRAN VUELTA', 540, 120, 92, '#FFFFFF', 20);
  T(title, 540, 250, 86, '#FFD23F', 18); T(sub, 540, 345, 44, '#FFFFFF', 11);
  const { c: s3, pts } = snap3d(rs, kind === 'podio');
  // the ground: a big shadow ellipse under the photo
  x.fillStyle = 'rgba(26,10,16,.35)'; x.beginPath(); x.ellipse(540, kind === 'podio' ? 1330 : 1310, 470, 60, 0, 0, 7); x.fill();
  x.drawImage(s3, 40, 400, 1000, 1000);
  if (kind === 'podio') pts.forEach((pt, i) => { if (!pt) return; x.font = '90px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(MEDAL[i], 40 + pt[0] * 1000 / 760, 400 + pt[1] * 1000 / 760); });
  (lines || []).forEach((l, i) => T(l, 540, 1470 + i * 84, 56, i === 0 ? '#7CFF6A' : '#FFFFFF', 13));
  x.fillStyle = INK; x.beginPath(); x.roundRect(60, 1805, 960, 110, 26); x.fill(); x.fillStyle = '#F2741E'; x.lineWidth = 9; x.strokeStyle = INK; x.beginPath(); x.roundRect(60, 1795, 960, 110, 26); x.fill(); x.stroke();
  T('¡CORRE CONMIGO EN LAGRANVUELTA.COM!', 540, 1832, 44, '#FFFFFF', 10); T(`COMENTA EN @${ACC} = 1 HORA CORRIENDO`, 540, 1880, 28, '#FFD23F', 7);
  return c;
}
const PH = {};
function showPhoto(kind, rs, title, sub, lines, text, name, note) {
  try { SND.ui.gold(); } catch (e) {}
  let c; try { c = photoCard(kind, title, sub, rs, lines); } catch (e) { console.error('foto', e); toast('📸 No se pudo hacer la foto en este teléfono'); return; }
  c.toBlob((b) => { if (!b) return; PH.blob = b; PH.name = name; PH.text = text; const im = document.getElementById('photoImg'); if (im.src) URL.revokeObjectURL(im.src); im.src = URL.createObjectURL(b);
    document.getElementById('photoTxt').innerHTML = note || 'Súbela a tu historia y etiqueta a <b>@lagranvuelta_</b>'; document.getElementById('photo').style.display = 'grid'; }, 'image/png');
}
document.getElementById('phShare').onclick = () => PH.blob && shareFile(PH.blob, PH.name, PH.text);
document.getElementById('phX').onclick = () => (document.getElementById('photo').style.display = 'none');
const ghostR = (u) => RUN.find((r) => r.user === u) || { user: u, pos: 999, km: 0, segs: null };
function podiumPhoto(place) {
  const us = MEDALS[place]; if (!us || !us.length) return;
  const rs = [0, 1, 2].map((i) => (us[i] ? ghostR(us[i]) : null));
  showPhoto('podio', rs, `🏁 PODIO EN ${place.toUpperCase()}`, 'LOS 3 PRIMEROS EN LLEGAR', us.slice(0, 3).map((u, i) => `${MEDAL[i]} @${u}`),
    `🏁 Podio en ${place} en La Gran Vuelta: ${us.slice(0, 3).map((u, i) => `${MEDAL[i]} @${u}`).join(' ')} · ¡corre tú también! https://lagranvuelta.com @${ACC}`, `podio-${place.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`,
    me && us.includes(me) ? `¡Estás en el podio de <b>${escH(place)}</b>! Súbela a tu historia y etiqueta a <b>@lagranvuelta_</b>` : '');
}
function finishPhoto(r, lap) {
  showPhoto('meta', [r], `🏁 ¡VUELTA ${lap} COMPLETA!`, `@${r.user} DIO LA VUELTA AL MUNDO`, [`${fmt(lap * LAP)} KM CORRIENDO`, `VA #${r.pos} DE ${RUN.length}`],
    `🏁 ¡Di la vuelta ${lap} al mundo en La Gran Vuelta! ${fmt(lap * LAP)} km · ¿Me alcanzas? https://lagranvuelta.com @${ACC}`, `vuelta-${lap}-${r.user}.png`, '🏁 <b>¡Diste la vuelta al mundo!</b> Súbela a tu historia y etiqueta a <b>@lagranvuelta_</b>');
}
// the moment it happens: a new podium of yours, or a lap completed (compared with what this phone saw last time)
function checkPhotos() {
  if (!me || TR.on) return; const r = RUN.find((x) => x.user === me); if (!r) return;
  const kL = 'lgv_lap_' + me, kM = 'lgv_pod_' + me, lap = Math.floor(kmNow(r) / LAP);
  const mine = Object.entries(MEDALS).filter(([, us]) => us.includes(me)).map(([p]) => p);
  let oldL = null, oldM = null; try { oldL = localStorage.getItem(kL); oldM = JSON.parse(localStorage.getItem(kM) || 'null'); } catch (e) {}
  try { localStorage.setItem(kL, lap); localStorage.setItem(kM, JSON.stringify(mine)); } catch (e) {}
  if (oldL != null && lap > +oldL) { aviso(2, 'card', () => finishPhoto(r, lap), { ttl: 3600e3 }); return; }
  if (Array.isArray(oldM)) { const nw = mine.filter((p) => !oldM.includes(p)); if (nw.length) aviso(2, 'card', () => podiumPhoto(nw[nw.length - 1]), { ttl: 3600e3 }); }
}
setTimeout(checkPhotos, 9000); setInterval(checkPhotos, 60000);
if (location.hash === '#fotodemo') setTimeout(() => { const p = Object.keys(MEDALS)[0]; if (p) podiumPhoto(p); }, 2500);
if (location.hash === '#metademo') setTimeout(() => finishPhoto(RUN[0], 1), 2500);

// ---------------------------------------------------------------- 📈 MI CARRERA: your race day by day (from the same data the globe uses)
const DAY_M = 1440;
const dayLbl = (t) => new Date((t - 1) * 60000).toLocaleDateString('es-MX', { timeZone: 'America/Mexico_City', day: 'numeric', month: 'short' }).replace('.', '');
function careerData(r) {
  const now = nowMin(), d0 = Math.floor((now - 360) / DAY_M) * DAY_M + 360;        // today's midnight in Mexico City (UTC-6)
  const first = r.segs ? r.segs[0][0] : r.since ? Date.parse(r.since) / 60000 : now;
  const ts = []; for (let k = 13; k >= 1; k--) { const t = d0 - (k - 1) * DAY_M; if (t > first) ts.push(t); } ts.push(now);
  const pts = ts.map((t) => { const km = kmAt(r, t); let pos = 1; for (const o of RUN) if (o !== r && kmAt(o, t) > km) pos++;
    return { t, km, pos, day: km - kmAt(r, Math.max(first, t === now ? d0 : t - DAY_M)), today: t === now }; });
  let best = pts[0], climb = 0;
  pts.forEach((p, i) => { if (p.day > best.day) best = p; if (i && pts[i - 1].pos - p.pos > climb) climb = pts[i - 1].pos - p.pos; });
  return { pts, best, climb, days: Math.max(1, Math.ceil((now - first) / DAY_M)), first };
}
function posSvg(pts, W = 360, H = 130) {
  const lo = Math.min(...pts.map((p) => p.pos)), hi = Math.max(...pts.map((p) => p.pos)), span = Math.max(1, hi - lo);
  const X = (i) => 22 + (pts.length < 2 ? (W - 44) / 2 : i * (W - 44) / (pts.length - 1)), Y = (p) => 18 + (p - lo) / span * (H - 44);
  const line = pts.map((p, i) => `${X(i).toFixed(1)},${Y(p.pos).toFixed(1)}`).join(' ');
  return `<svg viewBox="0 0 ${W} ${H}"><polyline points="${line}" fill="none" stroke="#1A0A10" stroke-width="7" stroke-linejoin="round" stroke-linecap="round"/>
    <polyline points="${line}" fill="none" stroke="#7CFF6A" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round"/>
    ${pts.map((p, i) => `<circle cx="${X(i).toFixed(1)}" cy="${Y(p.pos).toFixed(1)}" r="${i === pts.length - 1 ? 6 : 3.5}" fill="${i === pts.length - 1 ? '#FFD23F' : '#fff'}" stroke="#1A0A10" stroke-width="2"/>`).join('')}
    ${pts.map((p, i) => (i === 0 || i === pts.length - 1 || pts[i - 1].pos !== p.pos && i % 2 === 0) ? `<text x="${X(i).toFixed(1)}" y="${(Y(p.pos) - 9).toFixed(1)}" font-size="11" font-weight="900" text-anchor="middle" font-family="Arial Black,sans-serif" fill="#1A0A10">#${p.pos}</text>` : '').join('')}
    ${pts.map((p, i) => (i % 2 === (pts.length - 1) % 2 ? `<text x="${X(i).toFixed(1)}" y="${H - 4}" font-size="9" text-anchor="middle" font-family="Verdana,sans-serif" fill="#6A6094">${p.today ? 'hoy' : dayLbl(p.t)}</text>` : '')).join('')}</svg>`;
}
function kmSvg(pts, W = 360, H = 110) {
  const mx = Math.max(1, ...pts.map((p) => p.day)), bw = (W - 20) / pts.length;
  return `<svg viewBox="0 0 ${W} ${H}">${pts.map((p, i) => { const h = Math.max(2, p.day / mx * (H - 34)), x = 10 + i * bw;
    return `<rect x="${(x + 2).toFixed(1)}" y="${(H - 16 - h).toFixed(1)}" width="${(bw - 4).toFixed(1)}" height="${h.toFixed(1)}" rx="3" fill="${p.today ? '#FFD23F' : '#4FA3EC'}" stroke="#1A0A10" stroke-width="2"/>`
      + (p === pts.reduce((a, b) => (b.day > a.day ? b : a)) ? `<text x="${(x + bw / 2).toFixed(1)}" y="${(H - 20 - h).toFixed(1)}" font-size="10" font-weight="900" text-anchor="middle" font-family="Arial Black,sans-serif">${fmt(p.day)}</text>` : '')
      + `<text x="${(x + bw / 2).toFixed(1)}" y="${H - 4}" font-size="8" text-anchor="middle" font-family="Verdana,sans-serif" fill="#6A6094">${p.today ? 'hoy' : dayLbl(p.t).split(' ')[0]}</text>`; }).join('')}</svg>`;
}
let CAR = null;
function openCareer(r) {
  const D = careerData(r), md = medalsOf(r.user), kd = (window.LGV.kings || []).filter((q) => q[1] === r.user).length, rm = RM[r.user.toLowerCase()] || 0, mine = me === r.user;
  CAR = { r, D };
  const tile = (ic, v, t) => `<div>${ic}<b>${v}</b>${t}</div>`;
  document.getElementById('carBody').innerHTML = `<h2>📈 ${mine ? 'MI CARRERA' : 'LA CARRERA DE'}<br>@${escH(r.user)}</h2>
    <div class="tiles">${tile('🏃', fmt(kmNow(r)), 'km en total')}${tile('🌍', Math.floor(kmNow(r) / LAP) + ' · ' + ((kmNow(r) % LAP) / LAP * 100).toFixed(1) + '%', 'vueltas')}${tile('💬', fmt(r.comments || 0), 'comentarios')}
      ${tile('📅', D.days, D.days === 1 ? 'día corriendo' : 'días corriendo')}${tile('🚀', fmt(D.best.day), `km su mejor día<br><small>${D.best.today ? 'hoy' : dayLbl(D.best.t)}</small>`)}${tile('📈', D.climb ? '+' + D.climb : '—', 'mayor subida en un día')}
      ${tile('🏅', md.length, 'medallas')}${tile('👑', kd, 'veces rey del día')}${tile('🔥', rm, 'rachas de 7 días')}</div>
    <div class="esec"><b>📊 ${mine ? 'Tu' : 'Su'} lugar, día por día</b>${D.pts.length > 1 ? posSvg(D.pts) : '<p class="small">Mañana ya verás la gráfica: empezó hoy.</p>'}
      <p class="small">${D.pts.length > 1 ? `Hace ${D.pts.length - 1} ${D.pts.length === 2 ? 'día' : 'días'}: <b>#${D.pts[0].pos}</b> · hoy: <b>#${r.pos}</b>` : ''}</p></div>
    <div class="esec"><b>🏃 Km por día</b>${kmSvg(D.pts)}</div>
    <div class="pbtns btns"><button id="carShare">📸 COMPARTIR</button></div>`;
  document.getElementById('carShare').onclick = careerShare;
  document.getElementById('career').style.display = 'grid';
}
document.getElementById('careerBtn').onclick = (e) => { e.stopPropagation(); if (selected) openCareer(selected.userData.r); };
document.getElementById('carX').onclick = () => (document.getElementById('career').style.display = 'none');
function careerCanvas() {
  const { r, D } = CAR;
  const W = 1080, H = 1920, c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'), INK = '#1A0A10';
  const bg = x.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#1C1650'); bg.addColorStop(1, '#7B3FD1'); x.fillStyle = bg; x.fillRect(0, 0, W, H);
  for (let i = 0; i < 80; i++) { x.beginPath(); x.arc((i * 197) % W, (i * 263) % H, 2 + (i % 3), 0, 7); x.fillStyle = 'rgba(255,255,255,.55)'; x.fill(); }
  const T = (str, px, py, size, fill, st = size * 0.2) => { const f = () => (x.font = `900 ${size}px "Arial Black", Impact, sans-serif`); f();
    while (x.measureText(str).width > 1000 && size > 18) { size -= 2; f(); st = Math.min(st, size * 0.2); }
    x.textAlign = 'center'; x.textBaseline = 'middle'; x.lineJoin = 'round'; if (st) { x.lineWidth = st; x.strokeStyle = INK; x.strokeText(str, px, py); } x.fillStyle = fill; x.fillText(str, px, py); };
  const box = (bx, by, bw, bh, fill, rad = 28) => { x.fillStyle = INK; x.beginPath(); x.roundRect(bx, by + 9, bw, bh, rad); x.fill(); x.fillStyle = fill; x.lineWidth = 8; x.strokeStyle = INK; x.beginPath(); x.roundRect(bx, by, bw, bh, rad); x.fill(); x.stroke(); };
  T('LA GRAN VUELTA', 540, 110, 90, '#FFFFFF', 20); T(me === r.user ? 'MI CARRERA' : 'LA CARRERA DE', 540, 215, 66, '#FFD23F', 15);
  try { const { c: s3 } = snap3d([r], false); x.drawImage(s3, 290, 250, 500, 500); } catch (e) {}
  box(110, 760, 860, 110, '#FFFFFF'); T('@' + r.user, 540, 815, 62, INK, 0);
  const tiles = [['🏃', fmt(kmNow(r)), 'KM'], ['🏁', '#' + r.pos, 'LUGAR'], ['🚀', fmt(D.best.day), 'KM MEJOR DÍA'], ['📅', D.days, 'DÍAS'], ['🏅', medalsOf(r.user).length, 'MEDALLAS'], ['📈', D.climb ? '+' + D.climb : '—', 'MAYOR SUBIDA']];
  tiles.forEach(([ic, v, t], i) => { const bx = 70 + (i % 3) * 320, by = 910 + Math.floor(i / 3) * 200; box(bx, by, 300, 175, '#1E2A66', 24);
    x.font = '44px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = '#fff'; x.fillText(ic, bx + 150, by + 38);
    T(String(v), bx + 150, by + 95, 58, '#7CFF6A', 12); T(t, bx + 150, by + 148, 24, '#FFFFFF', 6); });
  // place, day by day
  box(70, 1320, 940, 440, '#FFF4C8', 30); T(D.pts.length > 1 ? (me === r.user ? 'MI LUGAR, DÍA POR DÍA' : 'SU LUGAR, DÍA POR DÍA') : '¡EMPEZÓ HOY!', 540, 1370, 38, INK, 0);
  if (D.pts.length > 1) { const P = D.pts, lo = Math.min(...P.map((p) => p.pos)), hi = Math.max(...P.map((p) => p.pos)), sp = Math.max(1, hi - lo);
    const X = (i) => 140 + i * 800 / (P.length - 1), Y = (p) => 1440 + (p - lo) / sp * 240;
    for (const [w, col] of [[18, INK], [9, '#2BB24C']]) { x.lineWidth = w; x.strokeStyle = col; x.lineJoin = x.lineCap = 'round'; x.beginPath(); P.forEach((p, i) => (i ? x.lineTo(X(i), Y(p.pos)) : x.moveTo(X(i), Y(p.pos)))); x.stroke(); }
    P.forEach((p, i) => { x.beginPath(); x.arc(X(i), Y(p.pos), i === P.length - 1 ? 16 : 9, 0, 7); x.fillStyle = i === P.length - 1 ? '#FFD23F' : '#fff'; x.fill(); x.lineWidth = 5; x.strokeStyle = INK; x.stroke(); });
    T('#' + P[0].pos, X(0), Y(P[0].pos) - 36, 34, '#FFFFFF', 8); T('#' + P[P.length - 1].pos, X(P.length - 1), Y(P[P.length - 1].pos) - 40, 40, '#FFD23F', 9);
    T(dayLbl(P[0].t).toUpperCase(), X(0), 1730, 24, INK, 0); T('HOY', X(P.length - 1), 1730, 24, INK, 0); }
  x.fillStyle = INK; x.beginPath(); x.roundRect(60, 1795, 960, 110, 26); x.fill(); x.fillStyle = '#F2741E'; x.lineWidth = 9; x.strokeStyle = INK; x.beginPath(); x.roundRect(60, 1787, 960, 110, 26); x.fill(); x.stroke();
  T('¡CORRE CONMIGO EN LAGRANVUELTA.COM!', 540, 1824, 44, '#FFFFFF', 10); T(`COMENTA EN @${ACC} = 1 HORA CORRIENDO`, 540, 1872, 28, '#FFD23F', 7);
  return c;
}
function careerShare() {
  if (!CAR) return; const { r } = CAR, c = careerCanvas();
  c.toBlob((b) => b && shareFile(b, `carrera-${r.user}.png`, `📈 Así va mi carrera en La Gran Vuelta: #${r.pos} con ${fmt(kmNow(r))} km. ¡Corre conmigo! https://lagranvuelta.com @${ACC}`), 'image/png');
}
if (location.hash === '#carrerademo') setTimeout(() => { select(RUN[4].user); openCareer(RUN[4]); }, 2500);

// ---------------------------------------------------------------- 😂 live reactions over the runners (everyone with the page open sees them)
const REACTS = ['🔥', '😂', '💨', '👏', '😱', '❤️'];
function renderReact(r) {
  const el = document.getElementById('reactRow'); if (!el) return;
  if (!ONLINE || me === r.user) { el.style.display = 'none'; return; }
  el.style.display = 'flex'; el.innerHTML = REACTS.map((e) => `<button data-re="${e}" title="Mandarle ${e} a @${escH(r.user)}">${e}</button>`).join('');
  el.querySelectorAll('button').forEach((b) => (b.onclick = (ev) => { ev.stopPropagation(); doReact(r, b.dataset.re); }));
}
let reactN = 0;
async function doReact(r, e) {
  if (!me || !token) { toast('🔒 Para mandar reacciones primero verifica tu @', 4000); return; }
  floatReact(r.user, e, me);
  if (++reactN === 1) toast(`${e} ¡Se la mandaste a @${r.user}! Todos los que están viendo la carrera la ven en vivo`, 4000);
  try { await rpc('lgv_react', { p_token: token, p_to: r.user, p_emoji: e }); } catch (err) { toast(e + ' ' + soon(err, 'Las reacciones')); }
}
function floatReact(user, e, from) {
  try { SND.ui.react(); } catch (x) {}
  const g = runners.find((x) => x.userData.r.user === user); if (!g) return;
  const d = document.createElement('div'); d.className = 'lbl react'; d.innerHTML = `<span class="rf">${e}<small>@${escH(from || '')}</small></span>`;
  const o = new CSS2DObject(d); o.position.set((Math.random() - 0.5) * 2, 3.8 + Math.random(), 0); g.add(o);
  setTimeout(() => g.remove(o), 2500);
}
let REACT_LAST = 0, reactMeT = 0;
async function pollReacts() {
  if (!ONLINE || document.hidden || TR.on) return;
  let rows; try { rows = await rpc('lgv_reactions', { p_after: REACT_LAST }, true); } catch (e) { return; }
  if (!Array.isArray(rows)) return;
  for (const [id, to, from, e] of rows) {
    REACT_LAST = Math.max(REACT_LAST, id);
    if (me && from === me.toLowerCase()) continue;                                      // yours already floated when you tapped
    const r = RUN.find((x) => x.user.toLowerCase() === to); if (!r) continue;
    floatReact(r.user, e, from);
    if (me && to === me.toLowerCase() && Date.now() - reactMeT > 8000) { reactMeT = Date.now(); toast(`${e} @${from} le mandó ${e} a tu corredor`, 4500); }
  }
}
setTimeout(pollReacts, 5000); setInterval(pollReacts, 30000);   // 📉 every 30 s (Supabase egress)
// ---------------------------------------------------------------- ⚡ CARRERA RELÁMPAGO: every Saturday 9 to 10 pm (Mexico City), the km of that hour
var FLASH_H = 21;
function flashNext() {                                       // the saturday window [a, b] in minutes: the one running now, or the next one
  const now = nowMin(), d = new Date(now * 60000 - 6 * 3600e3);
  let a = (Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), FLASH_H) + 6 * 3600e3) / 60000 + ((6 - d.getUTCDay() + 7) % 7) * 1440;
  if (a + 60 <= now) a += 7 * 1440;
  return [a, a + 60];
}
function flashPast(n = 8) { const [a] = flashNext(), out = []; for (let k = 1; k <= n; k++) { const x = a - k * 7 * 1440; if (x + 60 > FANT_T0) out.push([x, x + 60]); } return out; }
var flashCache = new Map();
function flashRank(a, b) {
  const now = nowMin(), done = b <= now; if (done && flashCache.has(a)) return flashCache.get(a);
  const t = Math.min(b, now), list = RUN.map((r) => [r.user, kmAt(r, t) - kmAt(r, a)]).filter((x) => x[1] > 0.05).sort((p, q) => q[1] - p[1]);
  if (done) flashCache.set(a, list); return list;
}
const flashDay = (a) => new Date(a * 60000).toLocaleDateString('es-MX', { timeZone: 'America/Mexico_City', day: 'numeric', month: 'short' }).replace('.', '');
function podiumOf(users, title, sub, fname, note, text) {
  const rs = [0, 1, 2].map((i) => (users[i] ? ghostR(users[i]) : null));
  showPhoto('podio', rs, title, sub, users.slice(0, 3).map((u, i) => `${MEDAL[i]} @${u}`), text || `${title} · La Gran Vuelta: ${users.slice(0, 3).map((u, i) => `${MEDAL[i]} @${u}`).join(' ')} https://lagranvuelta.com @${ACC}`, fname, note);
}
function openFlash() {
  const [a, b] = flashNext(), now = nowMin(), on = now >= a, list = on ? flashRank(a, b) : [], mi = me ? list.findIndex((x) => x[0] === me) : -1;
  const row = (x, i) => `<li class="${x[0] === me ? 'me' : ''}"><span>${MEDAL[i] || '#' + (i + 1)} @${escH(x[0])}</span><b>${kmTxt(x[1])}</b></li>`;
  const past = flashPast().filter(([x, y]) => y <= now).map(([x, y]) => [x, flashRank(x, y).slice(0, 3)]).filter(([, t]) => t.length);
  document.getElementById('flBody').innerHTML = `<h2>⚡ CARRERA RELÁMPAGO</h2>
    <div class="esec"><b>${on ? `🔴 EN VIVO · quedan ${Math.ceil(b - now)} min` : `⏳ Sábado ${flashDay(a)} a las 9 pm · faltan ${fmtLeft(a - now)}`}</b>
      <p class="small">Una carrera aparte de <b>1 hora</b>: gana quien haga <b>más km de 9 a 10 pm</b> (hora de CDMX), vaya donde vaya en la vuelta grande. <b>Los 10 primeros ganan 1 hora de 🔥 TURBO a 80 km/h</b> justo al terminar. Llega con horas en el tanque y usa tus 🥫 latas, el 🚀 sprint o el ⚡ tramo turbo justo a esa hora.</p>
      ${on ? (list.length ? `<ol class="lst">${list.slice(0, 10).map(row).join('')}</ol>${mi >= 10 ? `<p class="small">Tú vas <b>#${mi + 1}</b> con ${kmTxt(list[mi][1])}</p>` : ''}` : '<p class="small">Todavía nadie suma km… ¡arranca!</p>') : ''}</div>
    ${past.length ? `<div class="esec"><b>🏆 Podios anteriores</b>${past.map(([x, t]) => `<p class="small"><b>Sábado ${flashDay(x)}</b></p><div class="pod3">${t.map((q, i) => `<span>${MEDAL[i]} @${escH(q[0])}<br><b>${kmTxt(q[1])}</b></span>`).join('')}</div>
      <button class="ebtn mini" data-fpod="${x}">📸 FOTO DEL PODIO</button>`).join('')}</div>` : ''}`;
  document.querySelectorAll('#flBody [data-fpod]').forEach((bt) => (bt.onclick = () => { const x = +bt.dataset.fpod, t = flashRank(x, x + 60).slice(0, 3).map((q) => q[0]);
    podiumOf(t, `⚡ RELÁMPAGO ${flashDay(x).toUpperCase()}`, 'CARRERA DE 1 HORA · SÁBADO 9 PM', `relampago-${x}.png`, me && t.includes(me) ? '⚡ <b>¡Subiste al podio del relámpago!</b> Súbela a tu historia y etiqueta a <b>@lagranvuelta_</b>' : ''); }));
  document.getElementById('flash').style.display = 'grid';
  clearTimeout(openFlash.t); if (on) openFlash.t = setTimeout(() => { if (document.getElementById('flash').style.display === 'grid') openFlash(); }, 5000);
}
document.getElementById('flX').onclick = () => { clearTimeout(openFlash.t); document.getElementById('flash').style.display = 'none'; };
function checkFlash() {                                      // on the podium of the last flash race: your photo, once
  if (!me || TR.on) return; const last = flashPast(1)[0]; if (!last || last[1] > nowMin() || nowMin() - last[1] > 1440) return;
  const t = flashRank(last[0], last[1]).slice(0, 3).map((q) => q[0]), k = 'lgv_flash_' + last[0];
  if (!t.includes(me) || localStorage.getItem(k)) return; try { localStorage.setItem(k, '1'); } catch (e) {}
  aviso(2, 'card', () => podiumOf(t, `⚡ RELÁMPAGO ${flashDay(last[0]).toUpperCase()}`, 'CARRERA DE 1 HORA · SÁBADO 9 PM', `relampago-${last[0]}.png`, '⚡ <b>¡Subiste al podio del relámpago!</b> Súbela a tu historia y etiqueta a <b>@lagranvuelta_</b>'), { ttl: 3600e3 });
}
setTimeout(checkFlash, 12000); setInterval(checkFlash, 120000);
setTimeout(() => { const [a] = flashNext(), m = a - nowMin(); if (m > 0 && m < 360) avisoToast(5, `⚡ Hoy a las 9 pm: CARRERA RELÁMPAGO. 1 hora, gana quien haga más km (faltan ${fmtLeft(m)})`, 6500); }, 20000);
function extraMedals(r) {                                    // 👻 fantasma · ⚡ flash podiums · 🏛️ hall of fame, for the card
  let h = '';
  try { if (beatFant(r)) h += `<span title="Fue delante del Fantasma (15 km/h)">👻 Venció al Fantasma</span>`;
    for (const [a, b] of flashPast()) { if (b > nowMin()) continue; const i = flashRank(a, b).slice(0, 3).findIndex((q) => q[0] === r.user);
      if (i >= 0) h += `<span title="Podio de la carrera relámpago del sábado ${flashDay(a)}">⚡ ${MEDAL[i]} Relámpago ${flashDay(a)}</span>`; }
    for (const s of HALL) { const i = (s.top || []).findIndex((q) => q[0] === r.user); if (i >= 0) h += `<span title="Temporada ${s.n}">🏛️ ${MEDAL[i]} Temporada ${s.n}</span>`; }
  } catch (e) {}
  return h;
}

// ---------------------------------------------------------------- 🏛️ temporadas y salón de la fama
function openHall() {
  const lead = RUN[0], pc = Math.min(100, lead.km / LAP * 100);
  document.getElementById('haBody').innerHTML = `<h2>🏛️ SALÓN DE LA FAMA</h2>
    <div class="esec"><b>🏁 Temporada ${SEASON.n} en curso</b><p class="small">La gana quien complete primero la vuelta al mundo (<b>40.000 km</b>). Los 3 primeros entran aquí para siempre y la carrera arranca de nuevo para todos.</p>
      <div class="ebar"><i style="width:${pc.toFixed(2)}%"></i></div><p class="small">Va adelante <b>@${escH(lead.user)}</b>: ${fmt(lead.km)} km (${pc.toFixed(1)}%) · le faltan <b>${fmt(LAP - lead.km)} km</b></p></div>
    ${HALL.length ? HALL.slice().reverse().map((t) => `<div class="esec"><b>🏆 Temporada ${t.n}</b>${t.end ? `<p class="small">Terminó el ${flashDay(t.end)}</p>` : ''}<div class="pod3">${(t.top || []).map((q, i) => `<span>${MEDAL[i]} @${escH(q[0])}</span>`).join('')}</div>
      <button class="ebtn mini" data-hall="${t.n}">📸 FOTO DEL PODIO</button></div>`).join('')
      : '<div class="esec"><b>🏆 Aún vacío</b><p class="small">Nadie ha completado la vuelta todavía. ¿Serás tú el primero en entrar?</p></div>'}`;
  document.querySelectorAll('#haBody [data-hall]').forEach((b) => (b.onclick = () => { const t = HALL.find((x) => x.n === +b.dataset.hall); if (!t) return;
    podiumOf(t.top.map((q) => q[0]), `🏛️ CAMPEONES T${t.n}`, 'SALÓN DE LA FAMA · LA VUELTA AL MUNDO', `temporada-${t.n}.png`); }));
  document.getElementById('hall').style.display = 'grid';
}
document.getElementById('haX').onclick = () => (document.getElementById('hall').style.display = 'none');
{ const k = 'lgv_season_seen', n = String(SEASON.n);                // a new season started since your last visit
  try { const old = localStorage.getItem(k); if (old && old !== n && HALL.length) setTimeout(() => aviso(2, 'card', () => { toast(`🏛️ ¡Terminó la temporada ${HALL[HALL.length - 1].n}! Campeón: @${HALL[HALL.length - 1].top[0][0]}. Arranca la temporada ${n}: todos desde CDMX`, 9000); openHall(); }, { ttl: 3600e3 }), 6000);
    localStorage.setItem(k, n); } catch (e) {} }

// ---------------------------------------------------------------- 📋 RESUMEN DEL DÍA: the strongest facts of the day, ready for a Reel
function dayRanks(t) { const L = RUN.map((r) => [r, kmAt(r, t)]).sort((p, q) => q[1] - p[1]); const m = new Map(); L.forEach(([r, k], i) => m.set(r.user, [i + 1, k])); return m; }
function resumenData(k) {
  const now = nowMin(), d0 = Math.floor((now - 360) / 1440) * 1440 + 360, a = d0 - k * 1440, b = k ? a + 1440 : now;
  const A = dayRanks(a), B = dayRanks(b), first = (r) => (r.segs ? r.segs[0][0] : Infinity);
  const rows = RUN.map((r) => ({ r, pa: A.get(r.user)[0], pb: B.get(r.user)[0], kb: B.get(r.user)[1], km: B.get(r.user)[1] - A.get(r.user)[1], old: first(r) < a }));
  const climb = rows.filter((x) => x.old).sort((p, q) => (q.pa - q.pb) - (p.pa - p.pb)).slice(0, 3);
  const most = [...rows].sort((p, q) => q.km - p.km).slice(0, 3);
  const nuevos = rows.filter((x) => first(x.r) >= a && first(x.r) < b);
  const sprint = [...new Set(RUN.filter((r) => r.segs && r.segs.some((g) => g[2] >= 3 && g[0] >= a && g[0] < b)).map((r) => r.user))];
  const top = [...rows].sort((p, q) => p.pb - q.pb).slice(0, 20); let close = null;
  for (let i = 1; i < top.length; i++) { const gap = top[i - 1].kb - top[i].kb; if (gap > 0.01 && (!close || gap < close.gap)) close = { a: top[i - 1], b: top[i], gap }; }
  const leadA = [...rows].sort((p, q) => p.pa - q.pa)[0], leadB = top[0];
  const fa = fantKm(a), fb = fantKm(b), caught = rows.filter((x) => x.kb < fb).length, passed = rows.filter((x) => x.kb > fb && A.get(x.r.user)[1] <= fa && x.old).map((x) => x.r.user);
  const total = rows.reduce((s, x) => s + Math.max(0, x.km), 0);
  const fl = [...flashPast(), flashNext()].find(([x, y]) => x >= a && y <= b);
  return { k, a, b, climb, most, nuevos, sprint, close, leadA, leadB, caught, passed, total, fl, n: RUN.length };
}
function resumenHtml(D) {
  const H = [], hook = (t, e) => H.push(`<div class="hook"><b>${t}</b>${e ? `<em>🎬 ${e}</em>` : ''}</div>`), u = (x) => '@' + escH(x.r.user);
  if (D.leadA && D.leadB && D.leadA.r !== D.leadB.r) hook(`👑 ¡Nuevo líder! ${u(D.leadB)} le quitó el #1 a ${u(D.leadA)}`, `"${D.k ? 'Ayer' : 'Hoy'} cambió el primer lugar de La Gran Vuelta"`);
  else if (D.leadB) hook(`👑 ${u(D.leadB)} sigue en el #1 con ${fmt(D.leadB.kb)} km`, `"Nadie puede con ${u(D.leadB)}… ¿o sí?"`);
  if (D.climb[0] && D.climb[0].pa - D.climb[0].pb > 0) hook(`📈 ${u(D.climb[0])} subió ${D.climb[0].pa - D.climb[0].pb} lugares (del #${D.climb[0].pa} al #${D.climb[0].pb})`, `"Subió ${D.climb[0].pa - D.climb[0].pb} puestos en un solo día 😱"`);
  if (D.most[0]) hook(`🏃 Más km del día: ${u(D.most[0])} con ${fmt(D.most[0].km)} km`, D.most[1] ? `Le siguen ${u(D.most[1])} (${fmt(D.most[1].km)} km)${D.most[2] ? ` y ${u(D.most[2])} (${fmt(D.most[2].km)} km)` : ''}` : '');
  if (D.close) hook(`🔥 La pelea más cerrada: ${u(D.close.a)} (#${D.close.a.pb}) y ${u(D.close.b)} (#${D.close.b.pb}) a solo ${kmTxt(D.close.gap)}`, `"Están a ${kmTxt(D.close.gap)}… ¿quién rebasa primero?"`);
  if (D.sprint.length) hook(`🚀 ${D.sprint.length} ${D.sprint.length === 1 ? 'corredor quemó' : 'corredores quemaron'} 50 horas en un sprint`, D.sprint.slice(0, 5).map((x) => '@' + escH(x)).join(' '));
  if (D.fl) { const t = flashRank(D.fl[0], D.fl[1]).slice(0, 3); if (t.length) hook(`⚡ Carrera relámpago: ganó @${escH(t[0][0])} con ${kmTxt(t[0][1])}`, t.slice(1).map((q, i) => `${MEDAL[i + 1]} @${escH(q[0])}`).join(' ')); }
  hook(`👻 El Fantasma tiene atrapados a ${fmt(D.caught)} de ${fmt(D.n)} corredores`, D.passed.length ? `Se le escaparon: ${D.passed.slice(0, 5).map((x) => '@' + escH(x)).join(' ')}` : '"¿Te alcanzó el Fantasma? Revisa tu ficha"');
  if (D.nuevos.length) hook(`🆕 ${D.nuevos.length} ${D.nuevos.length === 1 ? 'corredor nuevo' : 'corredores nuevos'} en la carrera`, D.nuevos.slice(0, 6).map((x) => u(x)).join(' '));
  if (!D.k && TOP && TOP.top && TOP.top[0]) hook(`⚡ Récord del tramo turbo hoy: @${escH(TOP.top[0][0])} con ${TOP.top[0][1]} min`, '');
  hook(`🌍 Entre todos corrieron ${fmt(D.total)} km`, `Eso es ${(D.total / LAP).toFixed(1).replace('.', ',')} vueltas al mundo en un día`);
  return H.join('');
}
let RES_K = 0;
function openResumen(k = RES_K) {
  RES_K = k; const D = resumenData(k);
  document.getElementById('reBody').innerHTML = `<h2>📋 RESUMEN DEL DÍA</h2>
    <div class="pod3"><button class="ebtn mini" data-rk="0" ${k ? '' : 'disabled'}>HOY (hasta ahora)</button><button class="ebtn mini" data-rk="1" ${k ? 'disabled' : ''}>AYER</button></div>
    <p class="small">${k ? 'Ayer' : 'Hoy'}, ${flashDay(D.b - 1)} · los datos más fuertes para contarlo en un Reel</p>${resumenHtml(D)}
    <div class="pmodal-b btns" style="display:flex;gap:8px;margin-top:10px"><button id="reCopy" class="ebtn big" style="flex:1">📋 COPIAR TODO</button></div>`;
  document.querySelectorAll('#reBody [data-rk]').forEach((b) => (b.onclick = () => openResumen(+b.dataset.rk)));
  document.getElementById('reCopy').onclick = () => { const t = [...document.querySelectorAll('#reBody .hook')].map((h) => h.innerText.replace(/\n/g, ' · ')).join('\n');
    (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => toast('📋 Copiado')).catch(() => toast('No se pudo copiar en este navegador')); };
  document.getElementById('resumen').style.display = 'grid';
}
document.getElementById('reX').onclick = () => (document.getElementById('resumen').style.display = 'none');

// ---------------------------------------------------------------- 📺 MODO DIRECTO: a clean race for Instagram Lives (no buttons, big letters)
const DIR = { on: false, prev: new Map(), q: [], t: 0, k: 0 };
function enterDirecto() {
  document.querySelectorAll('.pmodal').forEach((m) => (m.style.display = 'none'));
  document.body.classList.add('directo'); DIR.on = true; DIR.prev = new Map(RUN.slice(0, 60).map((r) => [r.user, r.pos]));
  window.__dirOn = true; DIR.prog = [{ sting: '📺 EN VIVO' }]; DIR.cur = null; DIR.ev = []; DIR.recent = []; DIR.beat = 0; DIR.tp = -1; DIR.last = null;
  try { if (intro) endIntro(); } catch (e) {}                              // no opening from space: straight down to the track
  try { stopLive(); startLive(true); if (live) { live.angle = DIR_ANG.chase; live.smooth = false; live.cut = true; } } catch (e) { console.error('directo', e); }
  try { SND.wake(); SND.drone(true, TURBO_ON ? 'epic' : 'run'); } catch (e) {}
  dirIdle();
  DIR.q = [`🏁 ¡Bienvenidos a La Gran Vuelta! ${RUN.length} corredores alrededor del mundo`, `💬 Comenta en @${ACC} = 1 hora corriendo`]; dirTick(true);
  try { document.documentElement.requestFullscreen && document.documentElement.requestFullscreen().catch(() => {}); } catch (e) {}
}
function exitDirecto() { document.body.classList.remove('directo'); DIR.on = false; window.__dirOn = false; dirLower(null); try { SND.drone(TURBO_ON, 'epic'); } catch (e) {} try { stopTour(); stopLive(); } catch (e) {} try { document.fullscreenElement && document.exitFullscreen(); } catch (e) {} }
document.getElementById('dX').onclick = exitDirecto;
function dirIdle() { const d = document.getElementById('dir'); d.classList.remove('idle'); clearTimeout(dirIdle.t); dirIdle.t = setTimeout(() => d.classList.add('idle'), 4000); }   // the SALIR button shows when you move or touch
addEventListener('pointermove', () => { if (DIR.on) dirIdle(); }, { passive: true }); addEventListener('pointerdown', () => { if (DIR.on) dirIdle(); }, { passive: true });
addEventListener('keydown', (e) => { if (e.key === 'Escape' && DIR.on) exitDirecto(); });
function dirTick(force) {
  const el = document.getElementById('dTick'), now = Date.now();
  if (!force && now - DIR.t < 4500) return;
  if (!DIR.q.length) { const ideas = [`👑 Va primero @${RUN[0].user} con ${fmt(RUN[0].km)} km`, `👻 El Fantasma va en el km ${fmt(fantKm())}`,
      `💬 Cada comentario en @${ACC} = 1 hora corriendo`, `🌍 ${RUN.filter(isRunning).length} corredores corriendo ahora mismo`];
    DIR.q.push(ideas[DIR.k++ % ideas.length]); }
  el.textContent = DIR.q.shift(); el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); DIR.t = now;
}
setInterval(() => {
  if (!DIR.on) return;
  rerank();
  const top = RUN.slice(0, 5); document.getElementById('dBoard').innerHTML = top.map((r) => `<li class="${r.pos === 1 ? 'f1' : ''}"><span class="p">#${r.pos}</span><span class="u">@${escH(r.user)}</span><span class="k">${fmt(r.km)} km</span></li>`).join('');
  document.getElementById('dClock').textContent = new Date().toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' }) + ' ' + ((new Intl.DateTimeFormat('es', { timeZoneName: 'short' }).formatToParts(new Date()).find((q) => q.type === 'timeZoneName')) || { value: '' }).value;
  const g = watched(); if (g && g.userData.r.noche) document.getElementById('dWatch').textContent = '👀 👻 EL FANTASMA · ' + nocheSpeed() + ' km/h'; else if (g) document.getElementById('dWatch').textContent = `👀 #${g.userData.r.pos} @${g.userData.r.user}${sprintNow(g.userData.r) ? ' 🚀' : isRunning(g.userData.r) ? ' 🏃' : ''}`;
  for (const r of RUN.slice(0, 100)) { const was = DIR.prev.get(r.user);                // who passed whom in the top 100: news, and the director goes there
    if (was && r.pos < was) { const b = RUN[r.pos]; if (b && DIR.prev.get(b.user) && DIR.prev.get(b.user) < was) { DIR.q.push(`🏁 ¡@${r.user} rebasa a @${b.user}! Ahora va #${r.pos}`);
      if (!DIR.ev.some((e) => e.a === r)) DIR.ev.push({ a: r, b }); if (DIR.ev.length > 3) DIR.ev.shift(); } } }
  DIR.prev = new Map(RUN.slice(0, 110).map((r) => [r.user, r.pos]));
  if (DIR.q.length > 6) DIR.q.splice(0, DIR.q.length - 6);
  dirTick();
  if (DIR.cur) dirLower(DIR.cur, true);                                   // the numbers on screen keep ticking
  try { if (!live) startLive(true); else if (!live.director) { live.director = { list: [], i: -1, k: 0, next: 0 }; } } catch (e) {}   // (someone touched the screen: the show goes on)
}, 1000);

// 🎬 THE TV DIRECTOR: segments with a transition, a camera angle per shot and the graphics of who you are watching
function dirDuel() {                                                       // the closest fight in the top 40 (better if someone is running)
  let best = null; const top = RUN.slice(0, 40);
  for (let i = 1; i < top.length; i++) { const a = top[i - 1], b = top[i], gap = kmNow(a) - kmNow(b); if (!(gap > 0.005)) continue;
    const sc = gap * (isRunning(a) || isRunning(b) ? 1 : 4); if (!best || sc < best.sc) best = { a, b, gap, sc }; }
  return best;
}
// 📺 camera angles of the directo: all down on the track, where they really run (never from the sky)
const DIR_ANG = { chase: ANGLES[5], front: ANGLES[6], side: { u: 0.22, n: -0.97, e: 0.06, d: 2.6e-5, ahead: 1e-6, street: true },
  high: { u: 0.62, n: -0.35, e: -0.7, d: 6.5e-5, ahead: 1.6e-5, street: true }, low: { u: 0.12, n: 0.55, e: 0.83, d: 2.2e-5, ahead: -3e-6, street: true } };
DIR_ANG.ghost = { u: 0.2, n: -0.9, e: 0.3, d: 1.5e-5, ahead: 3e-6, street: true };
DIR_ANG.ghostP = { u: 0.34, n: -0.6, e: 0.75, d: 2.1e-5, ahead: 0, street: true };   // 📱 on a phone: centred, a little in front so you see its face (the side shot left it cut off)
const ghAng = () => (innerWidth < 760 ? DIR_ANG.ghostP : DIR_ANG.ghost);   // 👻 close, from the side, the fog trail to the left of the ghost
// 🎬 THE STORY: every beat looks for the most interesting thing happening right now (an overtake, someone who just commented and
// started running, someone walking, someone running out of hours, a duel, a sprint…), with music that matches. Every 3rd beat, the map.
function dirCur(r, now) { return r.segs ? r.segs.find((g) => g[2] !== 0 && now >= g[0] && now < g[1]) : null; }
function dirBeat() {
  const now = nowMin(), B = [], ok = (r) => r && runners.some((g) => g.userData.r === r);
  const fresh = (L) => L.filter((r) => ok(r) && !DIR.recent.includes(r.user));
  const one = (L) => { const F = fresh(L); return F.length ? F[Math.floor(Math.random() * Math.min(F.length, 6))] : null; };
  const mark = (r) => { DIR.recent.push(r.user); if (DIR.recent.length > 10) DIR.recent.shift(); DIR.last = r; };
  const mood = (m) => (TURBO_ON && m === 'run' ? 'epic' : m);
  const shot = (r, a, dur, tag, md, say, kind = 'card', extra = {}) => B.push({ user: r.user, a, dur, tag, mood: mood(md), say, kind, ...extra });
  DIR.beat++;
  { const gb = ghDirBeat(); if (gb) return gb; }
  if (DIR.beat % 3 === 0 && DIR.last) return [{ kind: 'map', user: DIR.last.user, a: 'chase', dur: 8500, tag: '🗺️ ASÍ VA LA CARRERA', mood: null }];
  if (DIR.beat % 8 === 0) return [{ sting: '📊 ANÁLISIS' }, { kind: 'panel', user: RUN[0].user, a: 'high', dur: 12000, mood: mood('run') }];
  const ev = DIR.ev.shift();
  if (ev && ok(ev.a) && ok(ev.b)) { mark(ev.a); B.push({ sting: '🏁 ¡REBASE!' });
    shot(ev.a, 'chase', 5000, `🏁 ¡ACABA DE REBASAR! · AHORA #${ev.a.pos}`, 'epic', `💨 Le pasó a @${escH(ev.b.user)} hace un momento`);
    shot(ev.b, 'front', 3500, `😱 LO ACABAN DE REBASAR · AHORA #${ev.b.pos}`, 'tension', `@${escH(ev.a.user)} lo dejó atrás… ¿lo recupera?`); return B; }
  // the whole top 50, not only the first places: who runs, who walks, who is about to pass whom
  const TOPICS = ['lider', 'alcanza', 'arranco', 'top', 'camina', 'duelo', 'alcanza', 'tanque', 'top', 'sprint', 'camina', 'top', 'pelo', 'alcanza', 'arranco', 'masKm'];
  for (let k = 0; k < TOPICS.length; k++) {
    DIR.tp = (DIR.tp + 1) % TOPICS.length; const tp = TOPICS[DIR.tp];
    if (tp === 'lider') { const r = RUN[0], b = RUN[1]; if (!ok(r) || DIR.recent.slice(-4).includes(r.user)) continue; mark(r);
      if (DIR.beat < 3) B.push({ sting: '👑 EL LÍDER' });
      shot(r, 'chase', 5000, '👑 VA PRIMERO EN LA VUELTA AL MUNDO', 'epic', b ? `Le saca ${kmTxt(Math.max(0, kmNow(r) - kmNow(b)))} a @${escH(b.user)}` : '');
      shot(r, 'front', 3500, '👑 VA PRIMERO EN LA VUELTA AL MUNDO', 'epic', isRunning(r) ? 'Y sigue corriendo…' : 'Pero va caminando: ¡lo pueden alcanzar!'); return B; }
    if (tp === 'arranco') { const L = RUN.slice(0, 400).map((r) => [r, dirCur(r, now)]).filter(([r, g]) => g && now - g[0] < 40).sort((x, y) => y[1][0] - x[1][0]).map((x) => x[0]);
      const r = one(L); if (!r) continue; mark(r); const g = dirCur(r, now), m = Math.max(1, Math.round(now - g[0]));
      shot(r, 'side', 4500, '💬 ¡ACABA DE COMENTAR Y ARRANCÓ!', 'run', `Comentó hace ${m} min y volvió a correr: ya lleva +${kmTxt(Math.max(0, kmNow(r) - kmAt(r, g[0])))}`);
      shot(r, 'chase', 3500, '💬 ¡ACABA DE COMENTAR Y ARRANCÓ!', 'run', `Ahora va #${r.pos}`); return B; }
    if (tp === 'camina') { const r = one(RUN.slice(0, 60).filter((x) => !isRunning(x)).sort(() => Math.random() - 0.5)); if (!r) continue; mark(r);
      const i = RUN.indexOf(r), back = RUN.slice(i + 1, i + 4).find(isRunning);
      shot(r, 'front', 5000, '🚶 SE QUEDÓ SIN HORAS · VA CAMINANDO', 'calm', back ? `😰 @${escH(back.user)} viene corriendo atrás, a ${kmTxt(Math.max(0, kmNow(r) - kmNow(back)))}` : 'Un comentario y vuelve a correr a 40 km/h');
      if (back && ok(back)) shot(back, 'chase', 4000, `🏃 VIENE POR EL LUGAR #${r.pos}`, 'tension', `Va por @${escH(r.user)}, que camina`);
      else shot(r, 'low', 3500, '🚶 SE QUEDÓ SIN HORAS · VA CAMINANDO', 'calm', '¿Quién le comenta para que vuelva a correr?'); return B; }
    if (tp === 'duelo') { const du = dirDuel(); if (!du || !ok(du.a) || !ok(du.b) || DIR.recent.includes(du.a.user)) continue; mark(du.a);
      B.push({ sting: '⚔️ DUELO' }); B.push({ user: du.a.user, a: 'front', dur: 5000, kind: 'duel', du, mood: 'tension' }); B.push({ user: du.b.user, a: 'chase', dur: 4500, kind: 'duel', du, mood: 'tension' }); return B; }
    if (tp === 'tanque') { const r = one(RUN.slice(0, 300).filter((x) => isRunning(x) && tankLeft(x) < 30)); if (!r) continue; mark(r);
      shot(r, 'chase', 4500, `⛽ ¡LE QUEDAN ${Math.max(1, Math.ceil(tankLeft(r)))} MIN DE HORAS!`, 'tension', 'Si no comenta pronto, empieza a caminar…');
      shot(r, 'front', 3500, `⛽ ¡LE QUEDAN ${Math.max(1, Math.ceil(tankLeft(r)))} MIN DE HORAS!`, 'tension', `Va #${r.pos}: ¿aguanta?`); return B; }
    if (tp === 'sprint') { const r = one(RUN.filter((x) => sprintNow(x))); if (!r) continue; mark(r);
      shot(r, 'chase', 4500, '🚀 ¡EN SPRINT!', 'epic', 'Quemó 50 horas de golpe para ir a toda velocidad'); shot(r, 'side', 3000, '🚀 ¡EN SPRINT!', 'epic', `Va #${r.pos}`); return B; }
    if (tp === 'alcanza') { const C = []; for (let i = 1; i < Math.min(60, RUN.length); i++) { const a = RUN[i - 1], b = RUN[i], gap = kmNow(a) - kmNow(b);
        if (isRunning(b) && !isRunning(a) && gap > 0 && gap < 60) C.push([b, a, gap]); }               // b runs, a walks just ahead: b is catching a
      const F = C.filter(([b]) => ok(b) && !DIR.recent.includes(b.user)).sort((x, y) => x[2] - y[2]); if (!F.length) continue;
      const [b, a, gap] = F[Math.floor(Math.random() * Math.min(3, F.length))]; if (!ok(a)) continue; mark(b);
      shot(b, 'chase', 5000, `🔥 ¡VA POR EL LUGAR #${a.pos}!`, 'tension', `Corre y @${escH(a.user)} va caminando: le faltan ${kmTxt(gap)}`);
      shot(a, 'front', 3500, `😰 LO VIENEN ALCANZANDO · #${a.pos}`, 'tension', `@${escH(b.user)} viene corriendo a ${kmTxt(gap)}… ¡necesita comentar!`);
      shot(b, 'side', 3000, `🔥 ¡VA POR EL LUGAR #${a.pos}!`, 'epic', 'A este paso lo rebasa pronto'); return B; }
    if (tp === 'top') { const r = one(RUN.slice(1, 50).sort(() => Math.random() - 0.5)); if (!r) continue; mark(r);
      shot(r, pk2(['chase', 'side']), 4500, `🎙️ LUGAR #${r.pos} DEL MUNDO`, isRunning(r) ? 'run' : 'calm'); shot(r, 'front', 3000, `🎙️ LUGAR #${r.pos} DEL MUNDO`, isRunning(r) ? 'run' : 'calm'); return B; }
    if (tp === 'pelo') { const r = one(RUN.slice(10, 400).filter(isRunning).sort(() => Math.random() - 0.5)); if (!r) continue; mark(r);
      shot(r, 'side', 4500, '🎲 DESDE EL PELOTÓN', 'run', `Corre en el lugar #${r.pos}`); shot(r, 'chase', 3000, '🎲 DESDE EL PELOTÓN', 'run'); return B; }
    if (tp === 'masKm') { let L = []; try { L = resumenData(0).most.map((x) => x.r); } catch (e) {} const r = one(L); if (!r) continue; mark(r);
      shot(r, 'chase', 4500, '📈 DE LOS QUE MÁS CORREN HOY', isRunning(r) ? 'run' : 'calm'); shot(r, 'side', 3000, '📈 DE LOS QUE MÁS CORREN HOY', isRunning(r) ? 'run' : 'calm'); return B; }
  }
  const r = RUN[0]; mark(r); shot(r, 'chase', 5000, '👑 VA PRIMERO', 'epic'); return B;
}
function pk2(L) { return L[Math.floor(Math.random() * L.length)]; }
// 🗺️ the report map: the cartoon world map (not space), every runner a dot, zooming in on who we are following
function dirMap(s) {
  const cv = document.getElementById('dMap'), x = cv.getContext('2d'), WC = WORLD_CANVAS, r0 = RUN.find((q) => q.user === s.user); if (!WC || !r0) return;
  const t0 = performance.now(), V = new THREE.Vector3(), dpr = Math.min(2, devicePixelRatio || 1);
  cv.className = ''; void cv.offsetWidth; cv.className = 'in';
  const loop = () => {
    if (DIR.cur !== s || !DIR.on) { cv.className = ''; return; }
    const W = Math.round(innerWidth * dpr), H = Math.round(innerHeight * dpr); if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    const k = Math.min(1, (performance.now() - t0) / 3500), e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
    const lonC = lonOf(kmNow(r0)), latC = LAT + 2, span = 90 * (1 - e) + (W > H ? 16 : 9) * e, ppd = W / span, cpd = WC.width / 360;
    const lon0 = lonC - span / 2, latTop = latC + H / 2 / ppd;
    x.fillStyle = '#2F78D0'; x.fillRect(0, 0, W, H);
    let sx = ((lon0 + 180) % 360 + 360) % 360 * cpd; const sy = (90 - latTop) * cpd, sw = span * cpd, sh = H / ppd * cpd;
    const part = (sx0, dx) => { const w = Math.min(sw - dx / ppd * cpd, WC.width - sx0); if (w > 0) x.drawImage(WC, sx0, sy, w, sh, dx, 0, w / cpd * ppd, H); return w; };
    const w1 = part(sx, 0); if (w1 < sw) part(0, w1 / cpd * ppd);
    x.fillStyle = 'rgba(20,10,40,.18)'; x.fillRect(0, 0, W, H);
    const P = (lon, lat) => [W / 2 + (((lon - lonC + 540) % 360) - 180) * ppd, H / 2 - (lat - latC) * ppd];
    x.textAlign = 'center'; x.lineJoin = 'round';
    for (const [km, name] of PLACES) { const [px, py] = P(lonOf(km), LAT); if (px < -200 || px > W + 200) continue;    // the places on the route
      x.fillStyle = '#fff'; x.strokeStyle = '#1A0A10'; x.lineWidth = 3 * dpr; x.beginPath(); x.arc(px, py, 5 * dpr, 0, 7); x.fill(); x.stroke();
      x.font = `900 ${13 * dpr}px "Arial Black", sans-serif`; x.lineWidth = 5 * dpr; x.strokeText(name, px, py - 14 * dpr); x.fillText(name, px, py - 14 * dpr); }
    let near = 0; const myKm = kmNow(r0), rad = Math.max(2.5, Math.min(6, ppd * 0.12)) * dpr;
    for (const g of runners) { const r = g.userData.r; if (r === r0 || !g.visible) continue; g.getWorldPosition(V);
      const lat = 90 - Math.acos(Math.max(-1, Math.min(1, V.y / V.length()))) * 180 / Math.PI, lon = ((Math.atan2(V.z, -V.x) * 180 / Math.PI) + 360) % 360 - 180;
      const [px, py] = P(lon, lat); if (px < -10 || px > W + 10) continue; if (Math.abs(kmNow(r) - myKm) < 200) near++;
      x.fillStyle = r.pos <= 3 ? '#FFD23F' : sprintNow(r) ? '#FF7A1A' : isRunning(r) ? '#7CFF6A' : '#D8DBE6';
      x.beginPath(); x.arc(px, py, r.pos <= 3 ? rad * 1.5 : rad, 0, 7); x.fill(); x.lineWidth = 1.5 * dpr; x.strokeStyle = '#1A0A10'; x.stroke(); }
    { const g = runners.find((q) => q.userData.r === r0); if (g) g.getWorldPosition(V);
      const lat = g ? 90 - Math.acos(V.y / V.length()) * 180 / Math.PI : LAT, [px, py] = P(lonC, lat), pul = (performance.now() / 1000) % 1;
      x.strokeStyle = `rgba(255,61,90,${1 - pul})`; x.lineWidth = 4 * dpr; x.beginPath(); x.arc(px, py, (12 + pul * 30) * dpr, 0, 7); x.stroke();
      x.fillStyle = '#FF3D5A'; x.beginPath(); x.arc(px, py, 10 * dpr, 0, 7); x.fill(); x.lineWidth = 3 * dpr; x.strokeStyle = '#1A0A10'; x.stroke();
      const lab = `#${r0.pos} @${r0.user}`; x.font = `900 ${17 * dpr}px "Arial Black", sans-serif`; const tw = x.measureText(lab).width + 20 * dpr;
      x.fillStyle = '#fff'; x.beginPath(); x.roundRect(px - tw / 2, py - 52 * dpr, tw, 30 * dpr, 10 * dpr); x.fill(); x.stroke(); x.fillStyle = '#1A0A10'; x.fillText(lab, px, py - 31 * dpr); }
    x.font = `900 ${12 * dpr}px Verdana, sans-serif`; x.textAlign = 'left';                                       // legend
    [['#7CFF6A', 'corriendo'], ['#D8DBE6', 'caminando'], ['#FF7A1A', 'sprint'], ['#FFD23F', 'top 3']].forEach(([c, t], i) => { const lx = 14 * dpr, ly = H - (150 + i * 20) * dpr;
      x.fillStyle = c; x.beginPath(); x.arc(lx + 6 * dpr, ly, 6 * dpr, 0, 7); x.fill(); x.strokeStyle = '#1A0A10'; x.lineWidth = 2 * dpr; x.stroke(); x.fillStyle = '#fff'; x.lineWidth = 4 * dpr; x.strokeText(t, lx + 18 * dpr, ly + 4 * dpr); x.fillText(t, lx + 18 * dpr, ly + 4 * dpr); });
    s.near = near; requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
}
function dirShot() {
  const d = live && live.director; if (!d) return;
  if (!DIR.prog || !DIR.prog.length) DIR.prog = dirBeat();
  const s = DIR.prog.shift();
  if (s.sting) { try { SND.ui.sting(); } catch (e) {} const el = document.getElementById('dSting'); el.querySelector('b').textContent = s.sting; el.classList.remove('go'); void el.offsetWidth; el.classList.add('go');
    clearTimeout(dirShot.h); dirShot.h = setTimeout(() => el.classList.remove('go'), 1500);
    d.next = performance.now() + 620; DIR.cur = null; setTimeout(() => { if (!DIR.cur) dirLower(null); }, 450); return; }   // the cut happens behind the band
  if (s.kind === 'replay') { d.next = performance.now() + s.dur; DIR.cur = null; dirLower(null); ghReplayStart(true, 22); return; }
  live.angle = DIR_ANG[s.a] || DIR_ANG.chase; live.smooth = false; live.tSim = nowMin() - 20; live.nearAt = 0;   // ✂️ a hard cut, no flying through space
  const same = DIR.cur && DIR.cur.user === s.user && DIR.cur.kind === s.kind && DIR.cur.tag === s.tag;
  if (s.kind === 'ghost' && nocheGr) { live.g = nocheGr; } else select(s.user); live.cut = true; d.next = performance.now() + s.dur; DIR.cur = s; dirLower(s, same);
  if (s.mood) try { SND.drone(true, s.mood); } catch (e) {}                 // 🎶 the music follows the story
  if (s.kind === 'map') dirMap(s);
  const f = document.getElementById('dFlash'); f.classList.remove('go'); void f.offsetWidth; f.classList.add('go');
}
function dirStatus(r) {
  if (sprintNow(r)) return ['fire', '🚀 EN SPRINT'];
  if (isRunning(r)) return TURBO_ON ? ['fire', '🔥 A 80 KM/H'] : ['hot', '🏃 CORRIENDO A 40 KM/H'];
  return frozenAt(r) ? ['', '👻 ATRAPADO POR EL FANTASMA'] : ['', '🚶 CAMINANDO (sin horas)'];
}
function dirLower(s, refresh) {
  const L = document.getElementById('dLower'), P = document.getElementById('dPanel'), dir = document.getElementById('dir');
  if (!s) { L.className = ''; P.className = ''; dir.classList.remove('lt', 'pn'); return; }
  dir.classList.toggle('pn', s.kind === 'panel');
  if (s.kind === 'panel') { L.className = ''; dir.classList.remove('lt'); if (refresh) return; P.innerHTML = dirPanel(); P.className = ''; void P.offsetWidth; P.className = 'in'; return; }
  P.className = ''; dir.classList.add('lt');
  let html = '';
  if (s.kind === 'duel') { const { a, b } = s.du, ga = kmNow(a) - kmNow(b), ra = isRunning(a), rb = isRunning(b);
    const say = ra && !rb ? `💨 @${escH(a.user)} se escapa: @${escH(b.user)} va caminando` : !ra && rb ? `😱 @${escH(b.user)} se acerca corriendo… ¡lo va a rebasar!` : ra && rb ? '🔥 Los dos corren: ¿quién comenta primero para escaparse?' : '😴 Los dos caminan: el primero que comente se lleva el lugar';
    const pa = Math.max(8, Math.min(92, 50 + Math.max(-1, Math.min(1, ga / 2)) * 42));
    html = `<span class="tag">⚔️ DUELO POR EL LUGAR #${a.pos}</span><div class="main"><div class="vs"><span class="side">${flagOf(ccOf(a.user)) || ''} @${escH(a.user)}</span><i>VS</i><span class="side">@${escH(b.user)} ${flagOf(ccOf(b.user)) || ''}</span></div>
      <div class="tug"><b style="width:${pa}%"></b></div><div class="chips"><span class="fire">📏 SEPARADOS POR ${kmTxt(Math.max(0, ga))}</span><span class="${dirStatus(a)[0]}">#${a.pos} ${dirStatus(a)[1]}</span><span class="${dirStatus(b)[0]}">#${b.pos} ${dirStatus(b)[1]}</span></div><div class="gaps">${say}</div></div>`; }
  else if (s.kind === 'ghost') { html = ghLowerHtml(s); }
  else { const r = RUN.find((x) => x.user === s.user); if (!r) return; const i = RUN.indexOf(r), up = RUN[i - 1], dn = RUN[i + 1], k = kmNow(r), st = dirStatus(r), tk = tankLeft(r), md = medalsOf(r.user).length;
    html = `<span class="tag">${s.tag || '📺 EN VIVO'}</span><div class="main"><div class="nm"><span class="ps">#${r.pos}</span><span class="u">${flagOf(ccOf(r.user)) || ''} @${escH(r.user)}</span></div>
      <div class="chips"><span>📍 ${fmt(k)} km</span><span class="${st[0]}">${st[1]}</span>${tk > 0 ? `<span>⛽ ${tk >= 2880 ? Math.floor(tk / 1440) + ' días' : tk >= 60 ? Math.floor(tk / 60) + ' h' : Math.round(tk) + ' min'} en el tanque</span>` : ''}${md ? `<span>🏅 ${md} medalla${md > 1 ? 's' : ''}</span>` : ''}<span>🌍 ${((k % LAP) / LAP * 100).toFixed(1)}% de la vuelta</span><span>📍 ${escH(placeAt(k))}</span></div>
      ${s.say ? `<div class="say">${s.say}</div>` : ''}
      <div class="gaps">${s.kind === 'map' ? `📍 Va por ${escH(placeAt(k))} · faltan ${fmt(((PLACES.find((q) => q[0] > k % LAP) || [LAP])[0]) - k % LAP)} km para ${escH((PLACES.find((q) => q[0] > k % LAP) || [0, 'CDMX'])[1])}${s.near ? ` · 👥 ${s.near} corredores a menos de 200 km` : ''}`
        : `${up ? `⬆️ A ${kmTxt(Math.max(0, kmNow(up) - k))} de @${escH(up.user)} (#${up.pos})` : '👑 Nadie adelante'}${dn ? ` · ⬇️ Le saca ${kmTxt(Math.max(0, k - kmNow(dn)))} a @${escH(dn.user)}` : ''}`}</div></div>`; }
  if (L.innerHTML !== html) L.innerHTML = html;
  if (!refresh) { L.className = ''; void L.offsetWidth; L.className = 'in'; } else if (!L.className) L.className = 'in';
}
function dirPanel() {
  const n = RUN.length, run = RUN.filter(isRunning).length, spr = RUN.filter((r) => sprintNow(r)).length, lead = RUN[0], pct = (kmNow(lead) % LAP) / LAP * 100, rows = [];
  const row = (em, txt, bar) => rows.push(`<div class="row" style="animation-delay:${rows.length * 0.35}s"><em>${em}</em><span>${txt}</span></div>${bar != null ? `<div class="bar" style="animation-delay:${rows.length * 0.35}s"><i style="width:${Math.max(2, Math.min(100, bar)).toFixed(1)}%"></i></div>` : ''}`);
  row('👑', `@${escH(lead.user)} lleva <b>${pct.toFixed(1)}%</b> de la vuelta al mundo`, pct);
  row('🏃', `<b>${run}</b> corriendo ahora · ${n - run} caminando`, run / n * 100);
  if (spr) row('🚀', `<b>${spr}</b> en sprint ahora mismo`);
  try { const D = resumenData(0);
    if (D.most[0]) row('📈', `Más km hoy: <b>@${escH(D.most[0].r.user)}</b> (+${fmt(D.most[0].km)} km)`);
    if (D.climb[0] && D.climb[0].pa - D.climb[0].pb > 0) row('⬆️', `Subió más hoy: <b>@${escH(D.climb[0].r.user)}</b> (+${D.climb[0].pa - D.climb[0].pb} lugares)`);
    if (D.close) row('🔥', `Pelea más cerrada: <b>@${escH(D.close.a.r.user)}</b> vs <b>@${escH(D.close.b.r.user)}</b> (${kmTxt(D.close.gap)})`);
    row('👻', `El Fantasma tiene atrapados a <b>${D.caught}</b> corredores`); } catch (e) {}
  try { const C = countryTable().slice(0, 3); if (C.length) row('🌎', 'Países: ' + C.map((x, i) => `${MEDAL[i]} ${flagOf(x.cc)} <b>${fmt(x.km)}</b> km`).join(' · ')); } catch (e) {}
  if (TURBO_ON) row('🔥', '<b>TURBO x2</b>: todos los que corren van a 80 km/h');
  if (ONLINE_N > 0) row('🟢', `<b>${fmt(ONLINE_N)}</b> viendo el juego ahora` + (DAY_N > 0 ? ` · <b>${fmt(DAY_N)}</b> jugaron hoy` : ''));
  return `<h3>📊 ANÁLISIS DE LA CARRERA</h3>${rows.join('')}`;
}
if (location.hash === '#directo') { window.__cam = () => (camera.position.length() - R).toFixed(5) + ' ' + (live ? 'L' : '-') + (flight ? 'F' : '') + (live && live.director ? 'D' : '') + ' ' + (DIR.cur ? DIR.cur.user + ':' + DIR.cur.a : 'sting'); }
// 🟢 who is watching: every open page says "here" once a minute (only while it is on screen)
{ let sid = ''; try { sid = sessionStorage.getItem('lgv_sid') || ''; if (!sid) { sid = Math.random().toString(36).slice(2) + Date.now().toString(36); sessionStorage.setItem('lgv_sid', sid); } } catch (e) { sid = Math.random().toString(36).slice(2) + 'x'; }
  const show = () => { document.getElementById('sub').innerHTML = subTxt(); const d = document.getElementById('dOn');
    if (d) d.textContent = `🟢 ${fmt(ONLINE_N)} en vivo` + (DAY_N > 0 ? ` · 👥 ${fmt(DAY_N)} hoy` : ''); };
  const ping = async () => { if (!ONLINE || document.hidden) return;
    try { const j = await rpc('lgv_presence', { p_sid: sid }); if (j && typeof j.live === 'number') { ONLINE_N = j.live; DAY_N = j.day || 0; return show(); } } catch (e) {}
    try { const n = await rpc('lgv_ping', { p_sid: sid }); if (typeof n === 'number') { ONLINE_N = n; show(); } } catch (e) {} };   // (until paquete5.sql is run again)
  setTimeout(ping, 2500); setInterval(ping, 60000); document.addEventListener('visibilitychange', () => { if (!document.hidden) ping(); }); }

// ---------------------------------------------------------------- 🌪️ route weather: sandstorm while the runner you watch crosses the desert
let sandSeen = false;
setInterval(() => {
  const g = (mode === 'run' || mode === 'route') && !TR.on ? watched() : null, km = g ? kmNow(g.userData.r) % LAP : 0, on = !!g && biome(km) === 'desierto' && liftAt(lonOf(km)) <= 0.5;   // (not on the bridge over the sea: creator, «por qué se ve así», a white haze over the ocean)
  if (on && !document.body.classList.contains('sand') && !sandSeen) { sandSeen = true; toast(`🌪️ ¡TORMENTA DE ARENA! @${g.userData.r.user} cruza el desierto`, 4500); }
  document.body.classList.toggle('sand', on);
}, 2000);

// ---------------------------------------------------------------- 🎉 MÁS: everything new in one place
function openHub() {
  const [a] = flashNext(), now = nowMin(), on = now >= a;
  const items = [['hall', '🏛️', 'Temporadas y salón de la fama', `Temporada ${SEASON.n} · gana quien complete la vuelta`],
    ['res', '📋', 'Resumen del día', 'Quién subió más, la pelea más cerrada…'], ['fant', '👻', 'Ver al Fantasma', `Va a 15 km/h · km ${fmt(fantKm())}`], ['dir', '📺', 'Modo directo', 'Pantalla limpia para un Live de Instagram'],
    ...(window.__more || []).filter((x) => x[0] !== 'look')];
  document.getElementById('hubBody').innerHTML = items.map(([id, ic, t, sub]) => `<button data-hub="${id}"><i>${ic}</i><span>${t}<small>${sub}</small></span></button>`).join('');
  document.querySelectorAll('#hubBody [data-hub]').forEach((b) => (b.onclick = () => { document.getElementById('hub').style.display = 'none'; hubGo(b.dataset.hub); }));
  document.getElementById('hub').style.display = 'grid';
}
function hubGo(id) {
  if (id === 'flash') openFlash(); if (id === 'hall') openHall(); if (id === 'res') openResumen(0); if (id === 'dir') enterDirecto();
  if (id === 'fant' && fantG) { try { stopTour(); stopLive(); } catch (e) {} flyTo(fantG.position); toast(`👻 El Fantasma va en el km ${fmt(fantKm())}. Todos los que van detrás están ATRAPADOS`, 5000); }
  if (window.__hubGo) window.__hubGo(id);
}
document.getElementById('vMore').onclick = openHub;
// ⚡ the flash race and 🎨 your runner are out of MÁS, right on screen (the flash chip turns red while it is live)
document.getElementById('vFlash').onclick = () => openFlash();
document.getElementById('vLook').onclick = () => (window.__hubGo ? window.__hubGo('look') : null);
function updFlashChip() { try { const [a, b] = flashNext(), n = nowMin(), el = document.getElementById('vFlash'), live = n >= a && n < b;
  el.textContent = live ? '🔴 RELÁMPAGO EN VIVO' : '⚡ RELÁMPAGO'; el.classList.toggle('live', live); } catch (e) {} }
setTimeout(updFlashChip, 500); setInterval(updFlashChip, 30000);
document.getElementById('hubX').onclick = () => (document.getElementById('hub').style.display = 'none');
// ---------------------------------------------------------------- 🌎 TABLA DE PAÍSES: the km of every runner add up for their country
var CCMAP = {};
function flagOf(cc) { if (!cc) return ''; try { const c = COUNTRIES.find((x) => x[0] === cc); if (c) return c[1]; } catch (e) {}
  return /^[A-Z]{2}$/.test(cc) && cc !== 'XX' ? String.fromCodePoint(...[...cc].map((ch) => 0x1F1E6 + ch.charCodeAt(0) - 65)) : ''; }
function ccName(cc) { try { const c = COUNTRIES.find((x) => x[0] === cc); if (c) return c[2]; } catch (e) {} return cc; }
function ccOf(u) { if (!u) return null; const c = CCMAP && CCMAP[u.toLowerCase()]; if (c) return c;
  try { if (u === me) return localStorage.getItem('lgv_cc_' + me); } catch (e) {} return null; }      // (me does not exist yet while the page first loads)
function countryTable() {
  const m = new Map();
  for (const r of RUN) { const cc = ccOf(r.user); if (!cc || cc === 'XX') continue; const x = m.get(cc) || { cc, n: 0, km: 0, best: r }; x.n++; x.km += r.km; if (r.km > x.best.km) x.best = r; m.set(cc, x); }
  return [...m.values()].sort((a, b) => b.km - a.km);
}
function renderCountries() {
  const L = countryTable(), mine = ccOf(me);
  if (!L.length) { list.innerHTML = `<li style="display:block;font-size:13px;line-height:1.35">🌎 Aún no hay países. Verifica tu @ y elige el tuyo: tus km suman para tu país.</li>`; return; }
  L.slice(0, 10).forEach((x, i) => { const li = document.createElement('li'); li.className = 'cc' + (x.cc === mine ? ' sel' : '');
    li.innerHTML = `<span class="p">#${i + 1}</span><span class="u">${flagOf(x.cc)} ${escH(ccName(x.cc))}<small>${x.n} ${x.n === 1 ? 'corredor' : 'corredores'}</small></span><span class="k">${fmt(x.km)} km</span>`;
    li.onclick = () => openCountry(x.cc); list.appendChild(li); });
  const ch = document.createElement('li'); ch.className = 'ccChg'; ch.innerHTML = `<button>🌎 ${mine ? `${flagOf(mine)} CAMBIAR MI PAÍS` : 'ELEGIR MI PAÍS'}</button>`;
  ch.onclick = () => (me && token ? askCountry(true) : toast('🌎 Primero verifica tu @ (búscate arriba) y luego eliges tu país', 4500)); list.appendChild(ch);
}
function openCountry(cc) {
  const rs = RUN.filter((r) => ccOf(r.user) === cc), L = countryTable(), i = L.findIndex((x) => x.cc === cc), x = L[i];
  document.getElementById('coBody').innerHTML = `<h2>${flagOf(cc)} ${escH(ccName(cc)).toUpperCase()}</h2>
    <div class="esec"><b>${i >= 0 ? `#${i + 1} de ${L.length} países` : ''}</b><p class="small">${rs.length} ${rs.length === 1 ? 'corredor' : 'corredores'} · <b>${fmt(x ? x.km : 0)} km</b> entre todos</p>
      <ol class="lst">${rs.slice(0, 20).map((r) => `<li class="${r.user === me ? 'me' : ''}" data-go="${escH(r.user)}" style="cursor:pointer"><span>#${r.pos} @${escH(r.user)}</span><b>${fmt(r.km)} km</b></li>`).join('')}</ol>
      <p class="small">¿Corres por ${escH(ccName(cc))}? Invita a tus amigos: cada corredor suma sus km para el país.</p></div>`;
  document.querySelectorAll('#coBody [data-go]').forEach((li) => (li.onclick = () => { document.getElementById('country').style.display = 'none'; select(li.dataset.go); setMode('run'); }));
  document.getElementById('country').style.display = 'grid';
}
document.getElementById('coX').onclick = () => (document.getElementById('country').style.display = 'none');
async function loadCountries() { if (!ONLINE) return; try { const j = await rpc('lgv_countries', {}); if (j && typeof j === 'object') { CCMAP = {}; for (const [k, v] of Object.entries(j)) CCMAP[k.toLowerCase()] = v; renderBoard(); try { ccWorld(); } catch (e) {} } } catch (e) {} }
setTimeout(loadCountries, 3000); setInterval(loadCountries, 600000);
// 🗺️ THE WORLD FILLS UP: every country with registered runners gets painted on the globe with its colour (stronger the more
// runners it has) and a label with its flag and how many there are, seen from space. A transparent layer over the globe.
var CC_NUM = { MX: 484, CO: 170, AR: 32, US: 840, ES: 724, PE: 604, CL: 152, VE: 862, EC: 218, GT: 320, HN: 340, SV: 222, NI: 558, CR: 188, PA: 591, DO: 214, CU: 192, PR: 630, BO: 68, PY: 600, UY: 858, BR: 76 };
var CC_COL = { MX: '#FF2E7E', CO: '#FFD000', AR: '#2EC8FF', US: '#4A5CFF', ES: '#FF8A00', PE: '#FF3333', CL: '#A24BFF', VE: '#FFB000', EC: '#00D9B5', GT: '#2F9BFF', HN: '#00C8E8', SV: '#3D6BFF',
  NI: '#4FE3FF', CR: '#FF4FB0', PA: '#C33BFF', DO: '#2B44FF', CU: '#FF4040', PR: '#FF3E86', BO: '#FFE033', PY: '#FF6A2E', UY: '#6E9BFF', BR: '#14E36B' };   // candy colours, game style
var CCW = { topo: null, shapes: null, tex: null, cv: null, mesh: null, labels: {}, key: '' };
async function ccWorld() {
  if (CCW.run) { CCW.again = true; return CCW.run; }                 // one at a time (and once more if something changed meanwhile)
  CCW.run = ccWorld1(); try { await CCW.run; } finally { CCW.run = null; } if (CCW.again) { CCW.again = false; return ccWorld(); }
}
async function ccWorld1() {
  try {
    if (!CCW.shapes) { if (typeof topojson === 'undefined') return;
      const topo = await (await fetch('https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json')).json();
      const byNum = {}; for (const [cc, n] of Object.entries(CC_NUM)) byNum[n] = cc; CCW.shapes = {};
      for (const f of topojson.feature(topo, topo.objects.countries).features) { const cc = byNum[+f.id]; if (!cc) continue;
        const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates; let big = null, bigN = 0;
        for (const poly of polys) if (poly[0].length > bigN) { bigN = poly[0].length; big = poly[0]; }
        let sx = 0, sy = 0; big.forEach(([lo, la]) => { sx += lo; sy += la; });                     // label: middle of the biggest piece
        CCW.shapes[cc] = { polys, c: [sy / big.length, sx / big.length] }; }
      const W = PHONE ? 2048 : 4096; CCW.cv = document.createElement('canvas'); CCW.cv.width = W; CCW.cv.height = W / 2;
      CCW.tex = new THREE.CanvasTexture(CCW.cv); CCW.tex.colorSpace = THREE.SRGBColorSpace;
      CCW.mesh = new THREE.Mesh(new THREE.SphereGeometry(R * 1.00015, 96, 64), new THREE.MeshBasicMaterial({ map: CCW.tex, transparent: true, depthWrite: false }));
      CCW.mesh.renderOrder = 1; CCW.mesh.raycast = () => {}; globe.add(CCW.mesh); }
    const T = countryTable().filter((x) => CCW.shapes[x.cc]), key = T.map((x) => x.cc + x.n).join(',');
    if (key === CCW.key) return; CCW.key = key;
    const cv = CCW.cv, x = cv.getContext('2d'), W = cv.width, H = cv.height, P = (lo, la) => [(lo + 180) / 360 * W, (90 - la) / 180 * H];
    x.clearRect(0, 0, W, H); x.lineJoin = 'round';
    for (const t of T) { const sh = CCW.shapes[t.cc], path = new Path2D(); let y0 = H, y1 = 0;
      for (const poly of sh.polys) for (const ring of poly) { let prev = null, off = 0;
        const pts = ring.map(([lo, la]) => { if (prev !== null) { const d = lo - prev; if (d > 180) off -= 360; else if (d < -180) off += 360; } prev = lo; return [lo + off, la]; });
        for (const s of [-360, 0, 360]) { pts.forEach(([lo, la], i) => { const [px, py] = P(lo + s, la); if (!s) { y0 = Math.min(y0, py); y1 = Math.max(y1, py); } i ? path.lineTo(px, py) : path.moveTo(px, py); }); path.closePath(); } }
      const col = CC_COL[t.cc] || '#FF8A1F', a = 0.78 + 0.2 * Math.min(1, Math.log10(t.n + 1) / 2.3);   // bold colour from the first runner, a bit stronger with more
      x.save(); x.translate(W / 2600, W / 1700); x.fillStyle = 'rgba(26,10,16,.45)'; x.fill(path); x.restore();          // a drop shadow under the country
      x.globalAlpha = a; x.fillStyle = col; x.fill(path); x.globalAlpha = 1;
      x.save(); x.clip(path);                                                                                          // glossy: light on top, darker below
      const gl = x.createLinearGradient(0, y0, 0, y1 + 1); gl.addColorStop(0, 'rgba(255,255,255,.42)'); gl.addColorStop(0.45, 'rgba(255,255,255,.06)'); gl.addColorStop(1, 'rgba(40,0,60,.22)');
      x.fillStyle = gl; x.fill(path);
      x.lineWidth = W / 600; x.strokeStyle = 'rgba(255,255,255,.85)'; x.stroke(path);                                    // a white inner rim
      x.restore();
      x.lineWidth = W / 1400; x.strokeStyle = '#1A0A10'; x.stroke(path);                                                // thick ink outline
      let L = CCW.labels[t.cc];
      if (!L) { const d = document.createElement('div'); d.className = 'lbl ccl'; d.style.background = CC_COL[t.cc] || '#FF8A1F';
        d.onclick = () => openCountry(t.cc); const o = new CSS2DObject(d); o.position.copy(toVec(sh.c[0], sh.c[1], R * 1.004)); globe.add(o); L = CCW.labels[t.cc] = o; }
      L.element.innerHTML = `${flagOf(t.cc)} <b>${fmt(t.n)}</b><small>${t.n === 1 ? 'corredor' : 'corredores'}</small>`; L.userData.n = t.n; }
    for (const [cc, L] of Object.entries(CCW.labels)) if (!T.some((t) => t.cc === cc)) { L.element.remove(); globe.remove(L); delete CCW.labels[cc]; }
    CCW.tex.needsUpdate = true;
  } catch (e) { console.warn("países en el mapa", e); }
}
setTimeout(ccWorld, 4500); setInterval(ccWorld, 60000);
{ const N = new THREE.Vector3(), C = new THREE.Vector3();                                   // the labels: only from space, only on the side you see
  setInterval(() => { const far = camera.position.length() - R > 2.5 && !document.body.classList.contains('directo'); C.copy(camera.position).normalize();
    const shown = [], V = new THREE.Vector3();
    for (const L of Object.values(CCW.labels).sort((a, b) => (b.userData.n || 0) - (a.userData.n || 0))) {
      let vis = far && N.copy(L.position).normalize().dot(C) > 0.25;
      if (vis) { L.getWorldPosition(V).project(camera); const px = (V.x + 1) / 2 * innerWidth, py = (1 - V.y) / 2 * innerHeight;
        if (shown.some(([x, y]) => Math.abs(x - px) < 74 && Math.abs(y - py) < 40)) vis = false; else shown.push([px, py]); }
      L.visible = vis; L.element.style.display = vis ? '' : 'none'; } }, 300); }

// ---------------------------------------------------------------- 🎨 PERSONALIZA TU CORREDOR: shirt, hat, trail and flag, unlocked by playing
var LOOKS = null, LOOK_DRAFT = null, LK = { cans: 0 };
const LOOK_C = { rojo: 0xFF5A5A, azul: 0x4FA3EC, verde: 0x7CFF6A, morado: 0xB48CE8, naranja: 0xF29A4A, rosa: 0xF27A9A, negro: 0x2A2A33, oro: 0xFFD23F, turquesa: 0x2EC4C4, arena: 0xE8C98A };
// 👟 shoes: colour, and the special ones change shape (boots, flippers) or burn
const SHOE_C = { rojos: 0xFF4040, azules: 0x3E7BEA, negros: 0x22222A, neon: 0x9CFF2E, dorados: 0xFFD23F, botas: 0x8A5A2E, aletas: 0x1FB5E8, fuego: 0xFF5A1F };
const LOOK_CAT = {
  s: [['auto', '🎲 La mía'], ['rojo', 'Roja'], ['azul', 'Azul'], ['verde', 'Verde'], ['morado', 'Morada', { cans: 3 }], ['naranja', 'Naranja', { cans: 3 }],
    ['rosa', 'Rosa', { cans: 10 }], ['negro', 'Negra', { cans: 10 }], ['oro', 'Dorada', { medal: 1 }], ['turquesa', 'Turquesa', { place: 'PUERTO RICO' }], ['arena', 'Arena', { place: 'MAURITANIA' }]],
  c: [['auto', '🙂 La mía'], ['sorpresa', '🎲 Sorpresa', { hrs: 3 }], ['gato', '🐱 Gato', { hrs: 3 }], ['perro', '🐶 Perro', { hrs: 5 }], ['rana', '🐸 Rana', { hrs: 8 }],
    ['panda', '🐼 Panda', { hrs: 12 }], ['robot', '🤖 Robot', { hrs: 18 }], ['zorro', '🦊 Zorro', { hrs: 25 }], ['alien', '👽 Alien', { hrs: 35 }], ['calabaza', '🎃 Calabaza', { hrs: 45 }],
    ['calavera', '💀 Calavera', { hrs: 60 }], ['unicornio', '🦄 Unicornio', { hrs: 75 }], ['dragon', '🐲 Dragón', { hrs: 100 }],
    ['luchador', '🎭 Luchador', { place: 'VERACRUZ' }], ['mono', '🐵 Mono', { place: 'LA HABANA' }], ['tiburon', '🦈 Tiburón', { place: 'OCÉANO ATLÁNTICO' }], ['pulpo', '🐙 Pulpo', { place: 'PUERTO RICO' }],
    ['leon', '🦁 León', { place: 'MAURITANIA' }], ['pinguino', '🐧 Pingüino', { mis: 3 }], ['oso', '🐻 Oso', { tramo: 10 }], ['astronauta', '🧑‍🚀 Astronauta', { hrs: 200 }]],
  r: [['nada', '— Nada'], ['rayas', '🦓 Rayas', { tramo: 3 }], ['mochila', '🎒 Mochila', { hrs: 40 }], ['bufanda', '🧣 Bufanda', { place: 'MÉRIDA' }], ['salvavidas', '🛟 Chaleco salvavidas', { place: 'OCÉANO ATLÁNTICO' }],
    ['capa', '🦸 Capa de héroe', { mis: 5 }], ['alas', '🪽 Alas', { hrs: 150 }]],
  z: [['auto', '👟 Blancos'], ['rojos', '❤️ Rojos', { hrs: 5 }], ['azules', '💙 Azules', { tramo: 1 }], ['negros', '🖤 Negros', { cans: 3 }], ['neon', '💚 Neón', { mis: 1 }],
    ['botas', '🥾 Botas', { place: 'MÉRIDA' }], ['aletas', '🤿 Aletas de buzo', { place: 'OCÉANO ATLÁNTICO' }], ['dorados', '✨ Dorados', { medal: 1 }], ['fuego', '🔥 De fuego', { tramo: 15 }]],
  h: [['auto', '🎲 El mío'], ['nada', '🙂 Nada'], ['gorra', '🧢 Gorra'], ['cinta', '🎽 Cinta', { cans: 3 }], ['sombrero', '🤠 Sombrero', { racha: 1 }], ['aureola', '😇 Aureola', { fant: 1 }], ['corona', '👑 Corona', { king: 1 }], ['casco', '🏁 Casco de carreras', { circ: 3 }]],
  t: [['nada', '— Sin estela'], ['chispas', '⚡ Chispas', { cans: 5 }], ['fuego', '🔥 Fuego', { medal: 1 }], ['arcoiris', '🌈 Arcoíris', { cans: 15 }], ['estrellas', '⭐ Estrellas', { flash: 1 }], ['cuadros', '🏁 Bandera a cuadros', { reb: 20 }]],
  p: [['nada', '— Sin mascota'], ['conejo', '🐰 Conejito', { hrs: 3 }], ['pollito', '🐥 Pollito', { hrs: 10 }], ['pato', '🦆 Patito', { tramo: 2 }], ['zorro', '🦊 Zorrito', { place: 'MÉRIDA' }],
    ['perro', '🐶 Perrito', { hrs: 25 }], ['tortuga', '🐢 Tortuga', { place: 'OCÉANO ATLÁNTICO' }], ['delfin', '🐬 Delfín', { place: 'PUERTO RICO' }], ['gato', '🐱 Gatito', { hrs: 50 }],
    ['robot', '🤖 Dron', { mis: 4 }], ['unicornio', '🦄 Unicornito', { hrs: 90 }], ['dragon', '🐲 Dragoncito', { hrs: 120 }], ['jefecito', '🐕‍🦺 Jefecito', { jefe: 1 }]],
};
// 🐾 a little pet that runs beside you (unlocked with hours running, like the heads)
const PETS_ON = true;    // 🐾 pets: they show in PERSONALIZA and run beside you (false = hidden)
const petOk = (r, id) => { if (!PETS_ON) return false; const q = (LOOK_CAT.p.find((x) => x[0] === id) || [])[2]; return !!q && (!q.hrs || runH(r) >= q.hrs); };   // (country, mission and tramo pets: checked when saved)
function buildPet(id) {
  const g = new THREE.Group(), M = (geo, col, x, y, z, ol) => { const m = new THREE.Mesh(geo, toon(col)); if (ol) outline(m, ol); m.position.set(x, y, z); g.add(m); return m; };
  const ball = (r) => new THREE.SphereGeometry(r, 14, 10), cone = (r, h) => new THREE.ConeGeometry(r, h, 8), eyes = (y, z, sp) => { for (const sd of [-1, 1]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), new THREE.MeshBasicMaterial({ color: 0x1A0A10 })); e.position.set(sd * sp, y, z); g.add(e); } };
  if (id === 'pollito') { M(ball(0.34), 0xFFD84A, 0, 0.36, 0, 1.08); M(ball(0.24), 0xFFD84A, 0, 0.78, 0.1, 1.08); const b = M(cone(0.07, 0.16), 0xF2741E, 0, 0.75, 0.36); b.rotation.x = Math.PI / 2; eyes(0.84, 0.3, 0.1);
    for (const sd of [-1, 1]) { const w = M(ball(0.13), 0xFFC21F, sd * 0.32, 0.4, 0); w.scale.set(0.5, 1, 1); } }
  const jefe = id === 'jefecito'; if (jefe) id = 'perro';   // 🐕‍🦺 the boss of the day, small and dark
  if (id === 'perro' || id === 'gato') { const c = jefe ? 0x3A2E2A : id === 'perro' ? 0xC98F5A : 0xF2A54A;
    const b = M(new THREE.CapsuleGeometry(0.2, 0.42, 4, 10), c, 0, 0.36, 0, 1.08); b.rotation.x = Math.PI / 2; M(ball(0.25), c, 0, 0.62, 0.36, 1.08); eyes(0.68, 0.58, 0.1);
    M(ball(0.06), id === 'perro' ? 0x1A0A10 : 0xF27A9A, 0, 0.6, 0.6);
    for (const sd of [-1, 1]) { if (id === 'perro') { const e = M(ball(0.12), 0x6A3E22, sd * 0.22, 0.66, 0.3); e.scale.set(0.5, 1.2, 0.8); } else { const e = M(cone(0.09, 0.2), c, sd * 0.15, 0.88, 0.34); e.rotation.z = -sd * 0.3; }
      for (const fz of [-0.22, 0.22]) M(new THREE.CylinderGeometry(0.06, 0.06, 0.22, 6), c, sd * 0.11, 0.11, fz); }
    const t = M(new THREE.CapsuleGeometry(0.05, 0.3, 3, 6), c, 0, 0.55, -0.42); t.rotation.x = id === 'perro' ? -0.8 : -0.3; g.userData.tail = t; }
  if (id === 'dragon') { const c = 0x3EC46A; const b = M(new THREE.CapsuleGeometry(0.22, 0.4, 4, 10), c, 0, 0.45, 0, 1.08); b.rotation.x = Math.PI / 2.4; M(ball(0.26), c, 0, 0.8, 0.32, 1.08); eyes(0.88, 0.55, 0.11);
    for (const sd of [-1, 1]) { const w = M(cone(0.18, 0.4), 0xFFD23F, sd * 0.32, 0.7, -0.05); w.rotation.z = -sd * 1.2; g.userData['w' + sd] = w; const h = M(cone(0.05, 0.16), 0xFFF4E0, sd * 0.12, 1.06, 0.3); h.rotation.z = -sd * 0.3; }
    for (let i = 0; i < 3; i++) M(cone(0.06, 0.14), 0xFFD23F, 0, 0.72 - i * 0.12, -0.05 - i * 0.16); }
  if (id === 'conejo') { const c = 0xF4F1EC; M(ball(.3), c, 0, .32, 0, 1.08); M(ball(.24), c, 0, .7, .18, 1.08); eyes(.74, .4, .09); M(ball(.05), 0xF27A9A, 0, .68, .42);
    for (const sd of [-1, 1]) { const e = M(new THREE.CapsuleGeometry(.06, .3, 3, 8), c, sd * .09, 1.05, .12, 1.1); e.rotation.z = -sd * .15; M(new THREE.CapsuleGeometry(.03, .22, 3, 6), 0xF7A8C0, sd * .09, 1.05, .17).rotation.z = -sd * .15; }
    M(ball(.1), 0xFFFFFF, 0, .36, -.3); }
  if (id === 'pato') { const c = 0xFFE24A; const b = M(ball(.3), c, 0, .34, 0, 1.08); b.scale.set(1, .85, 1.25); M(ball(.22), c, 0, .7, .22, 1.08); eyes(.76, .4, .09);
    const bk = M(ball(.1), 0xF2741E, 0, .65, .44); bk.scale.set(1.2, .5, 1.3); for (const sd of [-1, 1]) { const w = M(ball(.14), 0xF2C81E, sd * .28, .38, 0); w.scale.set(.4, .8, 1.1); } }
  if (id === 'zorro') { const c = 0xF2741E; const b = M(new THREE.CapsuleGeometry(.18, .36, 4, 10), c, 0, .36, 0, 1.08); b.rotation.x = Math.PI / 2; M(ball(.23), c, 0, .6, .34, 1.08); eyes(.66, .54, .09);
    const sn = M(cone(.1, .22), 0xFFF1DE, 0, .56, .58); sn.rotation.x = Math.PI / 2; M(ball(.04), 0x1A0A10, 0, .56, .7);
    for (const sd of [-1, 1]) { const e = M(cone(.08, .2), c, sd * .13, .86, .3); e.rotation.z = -sd * .25; for (const fz of [-.2, .2]) M(new THREE.CylinderGeometry(.05, .05, .2, 6), 0x2A1A14, sd * .1, .1, fz); }
    const t = M(new THREE.CapsuleGeometry(.11, .32, 3, 8), c, 0, .5, -.42, 1.08); t.rotation.x = -.7; M(ball(.1), 0xFFF1DE, 0, .66, -.58); g.userData.tail = t; }
  if (id === 'tortuga') { const sh = M(ball(.36), 0x3E8A3A, 0, .34, 0, 1.08); sh.scale.set(1, .65, 1.15);
    for (let i = 0; i < 5; i++) { const a = i / 5 * Math.PI * 2, p = M(new THREE.CylinderGeometry(.09, .09, .03, 6), 0x6FBF5A, Math.sin(a) * .18, .55, Math.cos(a) * .2); p.rotation.x = Math.cos(a) * .5; }
    M(ball(.15), 0x8BD06A, 0, .4, .45, 1.08); eyes(.45, .58, .07); for (const sd of [-1, 1]) for (const fz of [-.22, .22]) M(ball(.09), 0x8BD06A, sd * .3, .16, fz); }
  if (id === 'delfin') { const c = 0x5AA8E8; const b = M(new THREE.CapsuleGeometry(.2, .5, 4, 10), c, 0, .55, 0, 1.08); b.rotation.x = Math.PI / 2.3;
    const sn = M(cone(.09, .25), c, 0, .66, .5); sn.rotation.x = Math.PI / 2.2; eyes(.72, .32, .13); const bl = M(ball(.18), 0xDDEFFF, 0, .45, .12); bl.scale.set(.9, .6, 1.4);
    const fin = M(cone(.1, .24), c, 0, .82, -.05); fin.rotation.x = -.4; const tl = M(cone(.16, .14), c, 0, .42, -.5); tl.rotation.x = -Math.PI / 2; tl.scale.set(1.6, 1, .4); g.userData.tail = tl; }
  if (id === 'robot') { M(new THREE.BoxGeometry(.4, .3, .4), 0xB8C2D0, 0, .95, 0, 1.06); const v = M(new THREE.BoxGeometry(.3, .1, .05), 0x1A0A10, 0, .98, .21); v.material = new THREE.MeshBasicMaterial({ color: 0x5CF2FF });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) { M(new THREE.CylinderGeometry(.02, .02, .14, 5), 0x8A8F99, sx * .26, 1.08, sz * .26); const p = M(new THREE.CylinderGeometry(.14, .14, .02, 14), 0xE8EEF6, sx * .26, 1.15, sz * .26); p.material = new THREE.MeshBasicMaterial({ color: 0xE8EEF6, transparent: true, opacity: .6 }); }
    g.userData.fly = true; }
  if (id === 'unicornio') { const c = 0xFFFFFF; const b = M(new THREE.CapsuleGeometry(.2, .38, 4, 10), c, 0, .45, 0, 1.08); b.rotation.x = Math.PI / 2; M(ball(.22), c, 0, .75, .32, 1.08); eyes(.8, .5, .09);
    const hn = M(cone(.05, .26), 0xFFD23F, 0, 1.02, .38); hn.rotation.x = .4; [0xFF4FA3, 0xB48CE8, 0x4FA3EC].forEach((col, i) => M(ball(.09), col, 0, .92 - i * .1, .14 - i * .1));
    for (const sd of [-1, 1]) for (const fz of [-.2, .2]) M(new THREE.CylinderGeometry(.06, .06, .3, 6), c, sd * .11, .15, fz); const t = M(ball(.12), 0xFF4FA3, 0, .5, -.42); g.userData.tail = t; }
  g.scale.setScalar(1.1); return g;
}
const placeKm = (n) => (PLACES.find((p) => p[1] === n) || [1e9])[0];
const placeTxt = (n) => n.charAt(0) + n.slice(1).toLowerCase().replace(/ (\S)/g, (m, c) => ' ' + c.toUpperCase());
const REQ_TXT = (q) => (q.circ ? `🏁 desbloquear ${q.circ} circuitos` : q.reb ? `🏃 ${q.reb} rebases en la carrera` : q.jefe ? '🐕‍🦺 vencer al jefe del día' : q.place ? `🌎 llegar a ${placeTxt(q.place)}` : q.mis ? `🎯 misiones completas ${q.mis} ${q.mis === 1 ? 'día' : 'días'}` : q.tramo ? `🏃 ${q.tramo} tramos turbo` : q.hrs ? `⏱️ ${q.hrs} h corriendo` : q.cans ? `🥫 ${q.cans} latas` : q.medal ? '🏅 una medalla' : q.racha ? '🔥 racha de 7 días' : q.fant ? '👻 vencer al Fantasma' : q.king ? '👑 rey del día' : q.flash ? '⚡ podio relámpago o 30 latas' : '');
// ⏱️ hours this runner has really run (the whole race), for the heads
function runH(r) { if (!r) return 0; if (!r.segs) return (r.km || 0) / 40; const now = nowMin(); return r.segs.reduce((a, g) => a + (g[2] === 0 ? 0 : Math.max(0, Math.min(g[1], now) - g[0])), 0) / 60; }
// 🎲 sorpresa: a different head every day, among the ones this runner has unlocked (the same for everyone who looks)
function headKind(r, L) {
  const c = L && L.c && L.c !== 'auto' ? L.c : null; if (!c) return null;
  const h = runH(r), ok = (id) => { const q = (LOOK_CAT.c.find((x) => x[0] === id) || [])[2]; return !q || !q.hrs || h >= q.hrs; };   // (country, mission and tramo heads: checked when saved)
  if (c !== 'sorpresa') return ok(c) ? c : null;
  const all = LOOK_CAT.c.filter(([id, , q]) => q && id !== 'sorpresa' && h >= q.hrs).map((x) => x[0]);
  return all.length ? all[Math.floor(hash(r.user, 900 + Math.floor((Date.now() - 6 * 3600e3) / 86400e3) % 997) * all.length)] : null;
}
function lookOf(user) { if (LOOK_DRAFT && user === me) return LOOK_DRAFT; return (LOOKS && LOOKS[String(user).toLowerCase()]) || null; }
const TRAIL_GEO = new THREE.SphereGeometry(0.13, 8, 6), STAR_GEO = new THREE.OctahedronGeometry(0.16);
const TRAIL_COLS = { cuadros: [0x1A0A10, 0xFFFFFF], chispas: [0xFFE81F, 0xFFF6A0], fuego: [0xFF3D1F, 0xFFB01F, 0xFF7A1F], arcoiris: [0xFF4040, 0xFF9A2A, 0xFFE81F, 0x5CE65C, 0x4FA3EC, 0xB48CE8], estrellas: [0xFFFFFF, 0xFFE81F] };
const trailMats = {}; const trailMat = (c) => trailMats[c] || (trailMats[c] = new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.9 }));
const flagTexs = {};
function flagTex(cc) {
  if (flagTexs[cc]) return flagTexs[cc];
  // the emoji flag drawn big, then cut to its own edges so the cloth IS the flag (no white card around it)
  const W = 160, H = 108, c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d');
  const tmp = document.createElement('canvas'); tmp.width = tmp.height = 220; const y = tmp.getContext('2d');
  y.font = '160px sans-serif'; y.textAlign = 'center'; y.textBaseline = 'middle'; y.fillText(flagOf(cc) || '', 110, 118);
  let x0 = 220, y0 = 220, x1 = -1, y1 = -1, sat = 0;
  try { const d = y.getImageData(0, 0, 220, 220).data;
    for (let j = 0; j < 220; j++) for (let i = 0; i < 220; i++) { const k = (j * 220 + i) * 4; if (d[k + 3] < 140) continue;
      if (i < x0) x0 = i; if (i > x1) x1 = i; if (j < y0) y0 = j; if (j > y1) y1 = j;
      if (Math.max(d[k], d[k + 1], d[k + 2]) - Math.min(d[k], d[k + 1], d[k + 2]) > 60) sat++; } } catch (e) {}
  const bw = x1 - x0, bh = y1 - y0;
  if (bw > 40 && bh > 25 && bw / bh < 2.2 && sat > 300) x.drawImage(tmp, x0 + 2, y0 + 2, bw - 4, bh - 4, 0, 0, W, H);   // a real colour flag
  else { x.fillStyle = '#FFE36B'; x.fillRect(0, 0, W, H); x.fillStyle = '#1A0A10'; x.font = '900 64px "Arial Black", Arial, sans-serif';   // no flag emoji on this device: the country code
    x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(cc, W / 2, H / 2 + 4); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.repeat.x = -1; t.offset.x = 1;   // (reads right from behind, where the cameras look from)
  return (flagTexs[cc] = t);
}
const FLAG_W = 0.9, FLAG_H = 0.6;
// 🏳️ the cloth waves from the pole (the free end moves most); also used once when built, so a still runner shows a soft wave
function flagWave(f, t) { const P = f.geometry.attributes.position, b = f.userData.base;
  for (let i = 0; i < P.count; i++) { const u = Math.max(0, (-b[i * 3] - 0.03) / FLAG_W); P.setZ(i, Math.sin(u * 5.2 - t * 9) * 0.07 * u + u * u * 0.05); P.setY(i, b[i * 3 + 1] - u * u * 0.06); }
  P.needsUpdate = true; f.geometry.computeVertexNormals(); }
function applyLook(g) {
  const u = g && g.userData; if (!u || !u.r || u.ghost || !u.body) return;
  const L = lookOf(u.r.user); if (!L && !u.lookOn) return;
  (u.lookObj || []).forEach((o) => o.parent && o.parent.remove(o)); u.lookObj = []; u.trail = null; u.pet = null;
  if (u.shirt0 == null) u.shirt0 = u.shirt;
  const sc = (L && LOOK_C[L.s]) || u.shirt0; u.shirt = sc; u.body.material.color.setHex(sc); (u.sleeves || []).forEach((m) => m.material.color.setHex(sc));
  const hat = L && L.h && L.h !== 'auto' ? L.h : null;
  const hk = headKind(u.r, L);
  if (!u.eyeS) u.eyeS = (u.eyes || []).map((e) => e.scale.clone());
  (u.eyes || []).forEach((e, i) => e.scale.copy(u.eyeS[i])); u.headOn = true; u.head.visible = !u.imp; u.head.scale.setScalar(1);
  u.head.material.color.setHex(hk && HEAD_COL[hk] != null ? HEAD_COL[hk] : u.skin);
  u.hairOn = !hk || hk === 'unicornio'; u.hair.visible = u.hairOn && !u.imp; if (u.tail) u.tail.visible = !hk; if (u.tie) u.tie.visible = !hk;
  if (u.visor) u.visor.visible = !hat && !hk;
  u.hair.material.color.setHex(hk === 'unicornio' ? 0xFF8AD8 : u.capHair && !hat ? u.capHair : 0x2A1A14);
  u.lookOn = !!L; if (!L) return;
  const add = (o) => { g.add(o); u.lookObj.push(o); return o; }, Y = FEET, HC = 1.95 + Y;
  if (hk) try { buildHead(hk, add, HC, u); } catch (e) { console.error('head', e); }
  if (hat === 'gorra') { const c = 0xE8407A; const d = outline(new THREE.Mesh(new THREE.SphereGeometry(0.72, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.42), toon(c)), 1.04); d.position.y = HC + 0.03; add(d);
    const v = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.44, 0.05, 16, 1, false, -Math.PI / 2, Math.PI), toon(c)); v.position.set(0, HC + 0.26, 0.47); v.scale.set(1, 1, 0.95); add(v); }
  if (hat === 'cinta') { const b = new THREE.Mesh(new THREE.TorusGeometry(0.665, 0.075, 8, 28), toon(0xFF3D3D)); b.rotation.x = Math.PI / 2; b.position.y = HC + 0.16; add(b); }
  if (hat === 'sombrero') { const c = 0xC98F5A; const br = outline(new THREE.Mesh(new THREE.CylinderGeometry(1.02, 1.02, 0.06, 28), toon(c)), 1.03); br.position.y = HC + 0.5; add(br);
    const cr = outline(new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.56, 0.46, 22), toon(c)), 1.05); cr.position.y = HC + 0.74; add(cr);
    const bd = new THREE.Mesh(new THREE.CylinderGeometry(0.565, 0.565, 0.1, 22, 1, true), toon(0x5A2A14)); bd.position.y = HC + 0.56; add(bd); }
  if (hat === 'corona') { const c = 0xFFD23F, cr = new THREE.Group(); cr.position.y = HC + 0.62; add(cr);
    const ring = outline(new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.46, 0.26, 18, 1, true), toon(c, { side: THREE.DoubleSide })), 1.04); cr.add(ring);
    for (let i = 0; i < 5; i++) { const a = i / 5 * Math.PI * 2, k = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.26, 8), toon(c)); k.position.set(Math.sin(a) * 0.42, 0.24, Math.cos(a) * 0.42); cr.add(k);
      const gem = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), new THREE.MeshBasicMaterial({ color: [0xFF3D5A, 0x3EC4B4, 0x4FA3EC][i % 3] })); gem.position.set(Math.sin(a) * 0.45, 0, Math.cos(a) * 0.45); cr.add(gem); } }
  if (hat === 'casco') { const d = outline(new THREE.Mesh(new THREE.SphereGeometry(0.76, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), toon(0xF4F6FA)), 1.04); d.position.y = HC - 0.06; add(d);   // 🏁 racing helmet
    const st = new THREE.Mesh(new THREE.SphereGeometry(0.775, 20, 12, -0.16, 0.32, 0, Math.PI * 0.55), toon(0xE8243C)); st.position.y = HC - 0.06; add(st);
    const vz = new THREE.Mesh(new THREE.SphereGeometry(0.78, 16, 8, -0.9, 1.8, Math.PI * 0.38, Math.PI * 0.16), new THREE.MeshBasicMaterial({ color: 0x1A0A10 })); vz.position.y = HC - 0.06; add(vz); }
  if (hat === 'aureola') { const h = new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.055, 8, 28), new THREE.MeshBasicMaterial({ color: 0xFFF27A })); h.rotation.x = Math.PI / 2; h.position.y = HC + 1.0; add(h); }
  // 👟 shoes (only on runners already dressed up close) and 🧥 outfit pieces hung on the torso, so they bounce with it
  (u.shoes || []).forEach((s) => { s.material.color.setHex(SHOE_C[L.z] || 0xffffff); s.scale.set(1, L.z === 'botas' ? 1.05 : .6, L.z === 'aletas' ? 2.1 : 1.45);
    s.position.set(0, L.z === 'botas' ? -.22 : -.3, L.z === 'aletas' ? .25 : .1); });
  if (L.z === 'fuego' && u.shoes) u.shoes.forEach((s) => { const f = new THREE.Mesh(new THREE.ConeGeometry(.12, .4, 8), new THREE.MeshBasicMaterial({ color: 0xFFB01F, transparent: true, opacity: .85 }));
    f.position.set(0, .2, -.35); f.rotation.x = -1.2; s.parent.add(f); u.lookObj.push(f); });
  const B = u.body, onB = (o) => { B.add(o); u.lookObj.push(o); return o; }, BM = (geo, col, x, y, z) => { const m = outline(new THREE.Mesh(geo, toon(col)), 1.05); m.position.set(x, y, z); return onB(m); };
  if (B && L.r === 'rayas') for (const y of [-.25, .05, .35]) { const s = new THREE.Mesh(new THREE.TorusGeometry(.505, .05, 6, 28), toon(0xFFFFFF)); s.rotation.x = Math.PI / 2; s.position.y = y; onB(s); }
  if (B && L.r === 'mochila') { BM(new THREE.BoxGeometry(.6, .7, .3), 0xF2741E, 0, .1, -.6); BM(new THREE.BoxGeometry(.42, .25, .12), 0xFFD23F, 0, -.05, -.78); }
  if (B && L.r === 'bufanda') { const s = BM(new THREE.TorusGeometry(.36, .12, 8, 20), 0xE8243C, 0, .72, 0); s.rotation.x = Math.PI / 2; const e = BM(new THREE.BoxGeometry(.18, .5, .08), 0xE8243C, .2, .45, -.42); e.rotation.x = .4; }
  if (B && L.r === 'salvavidas') { const v = BM(new THREE.CylinderGeometry(.56, .56, .62, 18, 1, true), 0xFF7A1F, 0, .1, 0); v.material.side = THREE.DoubleSide;
    for (const y of [-.1, .25]) { const s = new THREE.Mesh(new THREE.TorusGeometry(.565, .03, 6, 26), toon(0xF4F6FA)); s.rotation.x = Math.PI / 2; s.position.y = y; onB(s); } }
  if (B && L.r === 'capa') { const c = BM(new THREE.PlaneGeometry(1.0, 1.25), 0xE8243C, 0, -.05, -.56); c.material.side = THREE.DoubleSide; c.rotation.x = .18; u.cape = c; }
  if (B && L.r === 'alas') for (const sd of [-1, 1]) { const w = BM(new THREE.SphereGeometry(.42, 12, 8), 0xFFFFFF, sd * .42, .3, -.55); w.scale.set(1.3, .75, .18); w.rotation.z = sd * .5; }
  if (L.t && TRAIL_COLS[L.t]) { const tr = new THREE.Group(), cols = TRAIL_COLS[L.t];
    for (let i = 0; i < 7; i++) tr.add(new THREE.Mesh(L.t === 'estrellas' ? STAR_GEO : TRAIL_GEO, trailMat(cols[i % cols.length])));
    tr.children.forEach((m, j) => m.position.set(0, 1.1 + Y, -0.5 - j * 0.35)); add(tr); u.trail = tr; }
  if (L.p && L.p !== 'nada' && petOk(u.r, L.p)) try { const pet = buildPet(L.p); pet.position.set(-1.05, Y, 0.2); add(pet); u.pet = pet; } catch (e) { console.error('mascota', e); }
  const cc = L.f ? ccOf(u.r.user) : null;
  u.flag = null;
  if (cc && cc !== 'XX') { const fg = new THREE.Group(); fg.position.set(-0.42, Y, -0.62); fg.rotation.y = 0.75; add(fg);   // on a pole on the back, over the head, flying behind
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 2.6, 6), toon(0x8A8F99)); pole.position.y = 2.2; fg.add(pole);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.08, 10, 8), toon(0xFFD23F)); tip.position.y = 3.55; fg.add(tip);
    const geo = new THREE.PlaneGeometry(FLAG_W, FLAG_H, 10, 2); geo.translate(-FLAG_W / 2 - 0.03, 0, 0);
    const fl = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: flagTex(cc), side: THREE.DoubleSide })); fl.position.y = 3.5 - FLAG_H / 2 - 0.02;
    fl.userData.base = Float32Array.from(geo.attributes.position.array); fg.add(fl); flagWave(fl, 0); u.flag = fl; }
  g.traverse((m) => (m.userData.runner = g));
}
const HEAD_COL = { gato: 0xF2A54A, perro: 0xC98F5A, rana: 0x6FD25A, panda: 0xFFFFFF, zorro: 0xF2741E, alien: 0x8BE06A, calabaza: 0xF28A1E, calavera: 0xF4F1E6, unicornio: 0xFFFFFF, dragon: 0x3EC46A,
  luchador: 0xE8243C, mono: 0x8A5A3A, tiburon: 0x7F9BB5, pulpo: 0xB46CE8, leon: 0xF2B23E, pinguino: 0x22262E, oso: 0x9A6A44, astronauta: 0xF4F6FA };
function buildHead(hk, add, HC, u) {
  const M = (geo, col, x, y, z, ol) => { const m = new THREE.Mesh(geo, col === 'ink' ? new THREE.MeshBasicMaterial({ color: 0x1A0A10 }) : toon(col)); if (ol) outline(m, ol); m.position.set(x, HC + y, z); add(m); return m; };
  const ball = (r) => new THREE.SphereGeometry(r, 14, 10), cone = (r, h) => new THREE.ConeGeometry(r, h, 10);
  const ears = (col, inner, h, sp, tip) => [-1, 1].forEach((sd) => { const e = M(cone(.2, h), col, sd * sp, .5, -.02, 1.1); e.rotation.z = -sd * .38;
    if (inner) { const i = M(cone(.11, h * .6), inner, sd * sp * 1.02, .47, .07); i.rotation.z = -sd * .38; }
    if (tip) { const t = M(cone(.09, h * .32), tip, sd * (sp + .1), .5 + h * .42, -.02); t.rotation.z = -sd * .38; } });
  const hideEyes = () => (u.eyes || []).forEach((e) => e.scale.setScalar(1e-4));
  if (hk === 'gato') { ears(HEAD_COL.gato, 0xF7A8C0, .42, .4); M(ball(.07), 0xF27A9A, 0, -.1, .61);
    for (const sd of [-1, 1]) for (const dy of [-.04, .04]) { const w = M(new THREE.BoxGeometry(.34, .015, .015), 'ink', sd * .42, -.12 + dy, .5); w.rotation.z = sd * dy * 3; } }
  if (hk === 'perro') { for (const sd of [-1, 1]) { const e = M(ball(.3), 0x6A3E22, sd * .62, .05, -.02, 1.08); e.scale.set(.45, 1, .7); e.rotation.z = sd * .25; }
    const sn = M(ball(.3), 0xFFF1DE, 0, -.22, .45); sn.scale.set(1.15, .75, .9); M(ball(.09), 'ink', 0, -.12, .7); }
  if (hk === 'rana') { hideEyes();
    for (const sd of [-1, 1]) { M(ball(.22), HEAD_COL.rana, sd * .27, .5, .18, 1.08); M(ball(.15), 0xFFFFFF, sd * .27, .55, .3); M(ball(.075), 'ink', sd * .27, .56, .42); }
    const mo = M(new THREE.TorusGeometry(.28, .035, 6, 18, Math.PI), 'ink', 0, -.1, .55); mo.rotation.z = Math.PI; }
  if (hk === 'panda') { for (const sd of [-1, 1]) { M(ball(.2), 'ink', sd * .44, .48, -.05);
      const pt = M(ball(.2), 'ink', sd * .22, .0, .46); pt.scale.set(.85, 1.15, .45); pt.rotation.z = sd * .45; }
    M(ball(.08), 'ink', 0, -.16, .6); u.eyes.forEach((e, i) => { if (i % 2 === 0) e.scale.multiplyScalar(.7); }); }
  if (hk === 'robot') { u.headOn = false; u.head.visible = false;
    M(new THREE.BoxGeometry(1.15, 1.0, 1.05), 0xB8C2D0, 0, 0, 0, 1.05);
    hideEyes(); for (const sd of [-1, 1]) { M(new THREE.CylinderGeometry(.13, .13, .05, 14), 'ink', sd * .25, .05, .53).rotation.x = Math.PI / 2;
      const gl = M(ball(.09), 0x00E5FF, sd * .25, .05, .56); gl.material = new THREE.MeshBasicMaterial({ color: 0x5CF2FF }); }
    for (let i = -1; i <= 1; i++) M(new THREE.BoxGeometry(.06, .14, .03), 'ink', i * .13, -.27, .53);
    M(new THREE.CylinderGeometry(.03, .03, .4, 6), 0x8A8F99, 0, .68, 0); const bl = M(ball(.1), 0xFF3D3D, 0, .9, 0); bl.material = new THREE.MeshBasicMaterial({ color: 0xFF4040 }); }
  if (hk === 'zorro') { ears(HEAD_COL.zorro, 0xFFF1DE, .55, .38, 0x2A1A14);
    const sn = M(cone(.26, .5), 0xFFF1DE, 0, -.2, .55); sn.rotation.x = Math.PI / 2; M(ball(.07), 'ink', 0, -.2, .82);
    for (const sd of [-1, 1]) { const ch = M(ball(.22), 0xFFF1DE, sd * .36, -.22, .4); ch.scale.set(1, .7, .6); } }
  if (hk === 'alien') { hideEyes(); u.head.scale.set(1.12, 1.18, 1.08);
    for (const sd of [-1, 1]) { const e = M(ball(.2), 'ink', sd * .27, .02, .55); e.scale.set(.85, 1.35, .45); e.rotation.z = sd * .5;
      M(ball(.04), 0xFFFFFF, sd * .23, .12, .66).material = new THREE.MeshBasicMaterial({ color: 0xffffff });
      const an = M(new THREE.CylinderGeometry(.025, .025, .5, 6), HEAD_COL.alien, sd * .22, .85, 0); an.rotation.z = -sd * .35;
      M(ball(.09), 0xFFE81F, sd * .32, 1.1, 0).material = new THREE.MeshBasicMaterial({ color: 0xFFE81F }); } }
  if (hk === 'calabaza') { hideEyes(); u.head.scale.set(1.12, .95, 1.12);
    for (let i = 0; i < 4; i++) { const rb = M(new THREE.TorusGeometry(.6, .025, 6, 26), 0xC96A10, 0, 0, 0); rb.rotation.y = i * Math.PI / 4; rb.scale.set(1.12, .97, 1.12); }
    M(new THREE.CylinderGeometry(.06, .09, .28, 8), 0x3E7A2A, 0, .66, 0, 1.15);
    const lf = M(ball(.14), 0x4FB55A, .16, .66, 0); lf.scale.set(1.3, .35, .8);
    for (const sd of [-1, 1]) { const e = M(new THREE.ConeGeometry(.13, .2, 3), 0x1A0A10, sd * .24, .1, .6); e.material = new THREE.MeshBasicMaterial({ color: 0xFFD23F }); e.rotation.x = Math.PI / 2; e.rotation.z = Math.PI; e.scale.z = .2; }
    for (let i = -2; i <= 2; i++) { const t = M(new THREE.BoxGeometry(.11, i % 2 ? .1 : .16, .04), 0x1A0A10, i * .11, -.25 + (i % 2 ? .02 : 0), .6); t.material = new THREE.MeshBasicMaterial({ color: 0xFFD23F }); } }
  if (hk === 'calavera') { hideEyes();
    for (const sd of [-1, 1]) { const e = M(ball(.18), 'ink', sd * .23, .02, .52); e.scale.set(1, 1.15, .45); }
    const n = M(new THREE.ConeGeometry(.07, .13, 3), 'ink', 0, -.15, .6); n.rotation.z = Math.PI;
    M(new THREE.BoxGeometry(.42, .1, .05), 'ink', 0, -.33, .52); for (let i = -1; i <= 1; i++) M(new THREE.BoxGeometry(.03, .1, .06), 0xF4F1E6, i * .1, -.33, .53); }
  if (hk === 'unicornio') { const hn = M(cone(.1, .55), 0xFFD23F, 0, .7, .2, 1.1); hn.rotation.x = .35;
    for (let i = 0; i < 3; i++) { const sp = M(new THREE.TorusGeometry(.085 - i * .02, .012, 4, 12), 0xF2A51E, 0, .55 + i * .14, .16 + i * .05); sp.rotation.x = Math.PI / 2 + .35; }
    ears(0xFFFFFF, 0xF7A8C0, .3, .36);
    [0xFF4FA3, 0xB48CE8, 0x4FA3EC, 0x7CFF6A].forEach((c, i) => M(ball(.17), c, 0, .45 - i * .26, -.55 - i * .04, 1.06)); }
  if (hk === 'luchador') {                                            // 🎭 a wrestler's mask: white eye and mouth holes, gold trim
    for (const sd of [-1, 1]) { const e = M(ball(.2), 0xFFFFFF, sd * .23, .02, .5); e.scale.set(1.2, .9, .4); e.rotation.z = sd * .35;
      const t = M(new THREE.TorusGeometry(.2, .025, 6, 18), 0xFFD23F, sd * .23, .02, .56); t.scale.set(1.2, .9, 1); t.rotation.z = sd * .35; }
    const mo = M(ball(.17), 0xFFFFFF, 0, -.3, .5); mo.scale.set(1.1, .7, .4);
    const st = M(new THREE.BoxGeometry(.1, .7, .05), 0xFFD23F, 0, .35, .48); st.rotation.x = -.5; }
  if (hk === 'mono') { for (const sd of [-1, 1]) { const e = M(ball(.18), 0xE8B48A, sd * .66, .02, 0, 1.08); e.scale.set(.5, 1, 1); }
    const f = M(ball(.3), 0xF2C9A0, 0, -.22, .42); f.scale.set(1.3, .8, .7); M(ball(.04), 'ink', -.07, -.16, .62); M(ball(.04), 'ink', .07, -.16, .62);
    const mo = M(new THREE.TorusGeometry(.12, .02, 6, 14, Math.PI), 'ink', 0, -.3, .62); mo.rotation.z = Math.PI; }
  if (hk === 'tiburon') { const fin = M(cone(.22, .55), HEAD_COL.tiburon, 0, .65, -.1, 1.1); fin.rotation.x = -.35; fin.scale.z = .35;
    const b = M(ball(.45), 0xFFFFFF, 0, -.3, .3); b.scale.set(1.05, .55, .7);
    for (let i = -3; i <= 3; i++) { const t = M(cone(.045, .1), 0xFFFFFF, i * .08, -.27, .62); t.rotation.x = Math.PI; } }
  if (hk === 'pulpo') { u.head.scale.set(1.05, 1.15, 1.05);
    for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2, t = M(new THREE.CapsuleGeometry(.08, .35, 3, 8), HEAD_COL.pulpo, Math.sin(a) * .5, -.55, Math.cos(a) * .45, 1.1); t.rotation.set(Math.cos(a) * .6, 0, -Math.sin(a) * .6); }
    for (const sd of [-1, 1]) M(ball(.07), 0xF7A8E0, sd * .3, .35, .5); }
  if (hk === 'leon') { for (let i = 0; i < 14; i++) { const a = i / 14 * Math.PI * 2, m = M(ball(.26), 0xC4621E, Math.cos(a) * .66, Math.sin(a) * .66, -.12, 1.06); m.scale.z = .6; }
    const sn = M(ball(.24), 0xFFE8B8, 0, -.2, .48); sn.scale.set(1.2, .8, .7); M(ball(.07), 'ink', 0, -.1, .66); }
  if (hk === 'pinguino') { const f = M(ball(.5), 0xFFFFFF, 0, -.08, .2); f.scale.set(1, .95, .85);
    const bk = M(cone(.1, .24), 0xFFA21F, 0, -.12, .7); bk.rotation.x = Math.PI / 2; }
  if (hk === 'oso') { for (const sd of [-1, 1]) { M(ball(.2), HEAD_COL.oso, sd * .45, .5, -.05, 1.08); M(ball(.1), 0xE8C49A, sd * .45, .5, .06); }
    const sn = M(ball(.24), 0xE8C49A, 0, -.2, .46); sn.scale.set(1.1, .8, .7); M(ball(.08), 'ink', 0, -.12, .64); }
  if (hk === 'astronauta') {                                          // 🧑‍🚀 a glass helmet over your own face
    hideEyes(); M(ball(.8), 0xF4F6FA, 0, .02, 0, 1.04);
    const vz = M(ball(.5), 0x1E2A4A, 0, .02, .58); vz.scale.set(1.15, .82, .55); vz.material = new THREE.MeshBasicMaterial({ color: 0x23305A });
    const sh = M(ball(.12), 0xFFFFFF, -.2, .16, .86); sh.scale.set(1, .5, .4); sh.material = new THREE.MeshBasicMaterial({ color: 0xBFE8FF });
    for (const sd of [-1, 1]) M(new THREE.CylinderGeometry(.14, .14, .12, 14), 0xFFB01F, sd * .8, .02, 0).rotation.z = Math.PI / 2;
    const an = M(new THREE.CylinderGeometry(.025, .025, .4, 6), 0x8A8F99, .35, .9, 0); an.rotation.z = -.2; M(ball(.07), 0xFF4040, .39, 1.1, 0).material = new THREE.MeshBasicMaterial({ color: 0xFF4040 }); }
  if (hk === 'dragon') { for (const sd of [-1, 1]) { const h = M(cone(.11, .5), 0xFFF1C8, sd * .3, .55, -.15, 1.1); h.rotation.set(-.5, 0, -sd * .3);
      M(ball(.05), 'ink', sd * .1, -.08, .82); }
    const sn = M(ball(.32), HEAD_COL.dragon, 0, -.18, .45, 1.06); sn.scale.set(1.05, .7, 1);
    for (let i = 0; i < 3; i++) { const sp = M(cone(.09, .22), 0xFF7A1F, 0, .55 - i * .32, -.38 - i * .12); sp.rotation.x = -.6 - i * .35; } }
}
function lookTrail(u, t) {
  const tr = u.trail; tr.visible = u.running && !replay && !u.far; if (!tr.visible) return;
  tr.children.forEach((m, j) => { const ph = (t * 1.3 + j / tr.children.length + u.phase) % 1;
    m.position.set(Math.sin(j * 2.1 + t * 4) * 0.2, 1.0 + FEET + Math.sin(ph * 6 + j) * 0.15, -0.45 - ph * 2.8); m.scale.setScalar(Math.max(0.05, 1 - ph * 0.9)); m.rotation.set(t * 3 + j, t * 2, 0); });
}
async function loadLooks() { if (!ONLINE) return; try { const j = await rpc('lgv_looks', {}); if (!j || typeof j !== 'object') return; LOOKS = {}; for (const [k, v] of Object.entries(j)) LOOKS[k.toLowerCase()] = v;
  runners.forEach((g) => { if (LOOKS[g.userData.r.user.toLowerCase()] || g.userData.lookOn) applyLook(g); }); } catch (e) {} }
setTimeout(loadLooks, 3500); setInterval(loadLooks, 600000);
function lookStats() {
  const r = RUN.find((x) => x.user === me);
  return { hrs: runH(r), km: r ? kmNow(r) : 0, mis: LK.mis || 0, tramo: LK.tramos || 0, cans: LK.cans || 0, medal: medalsOf(me).length, racha: RM[me.toLowerCase()] || 0, fant: r ? beatFant(r) : false, king: (window.LGV.kings || []).some((q) => q[1] === me),
    circ: CIRCS.filter((c) => c.req && circOk(c)).length, reb: progGet().reb || 0, jefe: progGet().jefe || 0,
    flash: flashPast().some(([a, b]) => b <= nowMin() && flashRank(a, b).slice(0, 3).some((q) => q[0] === me)) };
}
const lookOk = (q, st) => !q || (q.circ ? st.circ >= q.circ : q.reb ? st.reb >= q.reb : q.jefe ? st.jefe >= q.jefe : q.place ? st.km >= placeKm(q.place) : q.mis ? st.mis >= q.mis : q.tramo ? st.tramo >= q.tramo : q.hrs ? st.hrs >= q.hrs : q.cans ? st.cans >= q.cans : q.medal ? st.medal > 0 : q.racha ? st.racha > 0 : q.fant ? st.fant : q.king ? st.king : q.flash ? st.flash || st.cans >= 30 : true);
function lookPreview() {
  const r = RUN.find((x) => x.user === me); if (!r) return;
  try { const { c } = snap3d([r], false); document.getElementById('lkImg').src = c.toDataURL('image/png'); } catch (e) { console.error('look', e); }
}
function lookRender() {
  const st = lookStats(), D = LOOK_DRAFT, cc = ccOf(me);
  const sec = (k, title) => `<h3>${title}</h3><div class="opts">${LOOK_CAT[k].map(([id, t, q]) => { const ok = lookOk(q, st), col = (k === 's' && LOOK_C[id]) || (k === 'z' && SHOE_C[id]);
    return `<button data-k="${k}" data-v="${id}" class="${(D[k] || (k === 't' || k === 'p' || k === 'r' ? 'nada' : 'auto')) === id ? 'on' : ''}" ${ok ? '' : 'disabled'}>${col ? `<i style="background:#${col.toString(16).padStart(6, '0')}"></i>` : ''}${t}${ok ? '' : `<small>🔒 ${REQ_TXT(q)}</small>`}</button>`; }).join('')}</div>`;
  const nx = LOOK_CAT.c.find(([, , q]) => q && q.hrs > st.hrs);
  const all = ['c', 's', 'h', 'r', 'z', 't', 'p'].flatMap((k) => LOOK_CAT[k].filter((x) => x[2])), got = all.filter((x) => lookOk(x[2], st)).length;
  document.getElementById('lkBody').innerHTML = `<p class="small">Llevas <b>⏱️ ${Math.floor(st.hrs)} h corriendo</b> · <b>🌎 ${fmt(st.km)} km</b> · <b>🎯 ${st.mis} días de misiones</b> · <b>🏃 ${st.tramo} tramos</b> · <b>🥫 ${st.cans} latas</b> · 🏅 ${st.medal} medallas.</p>
    <p class="small">🔓 <b>${got} de ${all.length}</b> cosas desbloqueadas. Cada país al que llegas, cada hora, cada misión y cada tramo turbo abre más.</p>`
    + sec('c', '🐱 Cabeza') + (nx ? `<p class="small">⏱️ Te faltan <b>${Math.ceil(nx[2].hrs - st.hrs)} h corriendo</b> para ${nx[1]}. Cada comentario = 1 hora.</p>` : '<p class="small">🐲 ¡Tienes todas las cabezas!</p>')
    + sec('s', '👕 Playera') + sec('r', '🧥 Ropa') + sec('z', '👟 Tenis') + sec('h', '🧢 Gorro') + sec('t', '✨ Estela (se ve cuando corres)') + (PETS_ON ? sec('p', '🐾 Mascota (corre a tu lado)') : '')
    + `<h3>🏳️ Bandera</h3><div class="opts">${cc && cc !== 'XX' ? `<button data-k="f" data-v="1" class="${D.f ? 'on' : ''}">${flagOf(cc)} Llevar mi bandera</button><button data-k="f" data-v="0" class="${D.f ? '' : 'on'}">Sin bandera</button>`
      : '<button data-cc="1">🌎 Elegir mi país</button>'}${cc && cc !== 'XX' ? `<button data-cc="1">🌎 Cambiar mi país</button>` : ''}</div>`;
  document.querySelectorAll('#lkBody [data-k]').forEach((b) => (b.onclick = () => { LOOK_DRAFT = { ...LOOK_DRAFT, [b.dataset.k]: b.dataset.k === 'f' ? b.dataset.v === '1' : b.dataset.v }; lookRender(); lookPreview(); }));
  document.querySelectorAll('#lkBody [data-cc]').forEach((ccb) => (ccb.onclick = () => { document.getElementById('look').style.display = 'none'; askCountry(true); }));
}
async function openLook() {
  if (!me || !token) { toast('🔒 Para personalizar tu corredor primero verifica tu @', 4500); return; }
  if (!RUN.find((x) => x.user === me)) { toast('Tu corredor aún no aparece en la carrera: comenta en el último video', 4500); return; }
  try { const j = await rpc('lgv_my_look', { p_token: token }); LK.cans = (j && j.cans) || 0; LK.mis = (j && j.mis) || 0; LK.tramos = (j && j.tramos) || 0;
    LOOK_DRAFT = { s: 'auto', c: 'auto', h: 'auto', t: 'nada', f: false, p: 'nada', r: 'nada', z: 'auto', ...((j && j.look) || {}) }; }
  catch (e) { toast('🎨 ' + soon(e, 'Personalizar tu corredor'), 4500); return; }
  lookRender(); lookPreview(); document.getElementById('look').style.display = 'grid';
}
document.getElementById('lkX').onclick = () => { LOOK_DRAFT = null; document.getElementById('look').style.display = 'none'; };
document.getElementById('lkSave').onclick = async () => {
  const b = document.getElementById('lkSave'); b.disabled = true;
  try { const j = await rpc('lgv_set_look', { p_token: token, p_look: LOOK_DRAFT }); LOOKS = LOOKS || {}; LOOKS[me.toLowerCase()] = j.look || LOOK_DRAFT; LOOK_DRAFT = null;
    const g = runners.find((x) => x.userData.r.user === me); if (g) applyLook(g);
    document.getElementById('look').style.display = 'none'; toast('🎨 ¡Listo! Así se ve tu corredor en la carrera para todos', 5000); }
  catch (e) { toast('🎨 ' + soon(e, 'Personalizar tu corredor'), 5000); }
  b.disabled = false;
};
window.__more = [['pais', '🌎', 'Tabla de países', 'Tus km suman para tu país'], ['look', '🎨', 'Personaliza tu corredor', 'Cabezas, playera, gorro, estela y bandera']];
window.__hubGo = (id) => { if (id === 'pais') { boardMode = 'pais'; document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('on', x.dataset.m === 'pais')); renderBoard();
    const L = countryTable(); if (L[0]) openCountry(ccOf(me) && L.find((x) => x.cc === ccOf(me)) ? ccOf(me) : L[0].cc); else toast('🌎 Aún no hay países: verifica tu @ y elige el tuyo', 4500); }
  if (id === 'look') openLook(); };
if (location.hash === '#p4demo') window.__p4 = { setCC: (m) => { CCMAP = m; renderBoard(); CCW.key = ''; return ccWorld(); }, ccw: () => [Object.keys(CCW.shapes || {}).join(','), Object.keys(CCW.labels).join(','), !!CCW.mesh, CCW.mesh && CCW.mesh.parent === globe, globe.children.filter((c) => c.isMesh).length, (() => { const d = CCW.cv.getContext('2d').getImageData(0, 0, CCW.cv.width, CCW.cv.height).data; let n = 0; for (let i = 3; i < d.length; i += 400) if (d[i]) n++; return n; })()].join(' / '), country: openCountry, table: countryTable,
  look: (user, L) => { LOOKS = LOOKS || {}; LOOKS[user.toLowerCase()] = L; const g = runners.find((x) => x.userData.r.user === user); dressUp(g); applyLook(g); return !!g.userData.lookObj.length; },
  snap: (user) => { const r = RUN.find((x) => x.user === user); return snap3d([r], false).c.toDataURL('image/png'); },
  menu: (lk) => { LK.mis = lk.mis || 0; LK.tramos = lk.tramos || 0; LK.cans = lk.cans || 0; LOOK_DRAFT = { s: 'auto', c: 'auto', h: 'auto', t: 'nada', f: false, p: 'nada', r: 'nada', z: 'auto' }; lookRender(); document.getElementById('look').style.display = 'grid'; return document.getElementById('lkBody').innerText.slice(0, 900); },
  mode: (m) => { boardMode = m; renderBoard(); return document.getElementById('list').innerText.slice(0, 300); } };

if (location.hash === '#p3demo') window.__p3 = { flash: openFlash, hall: openHall, res: openResumen, dir: enterDirecto, hub: openHub, fant: () => [fantKm(), RUN.filter((r) => kmNow(r) < fantKm()).length],
  setSeason: (s, h) => { SEASON = s; HALL = h; RUN.forEach((r) => (r.k0 = null)); rerank(); }, flashNext, flashRank, extra: (i) => extraMedals(RUN[i]) };

if (location.hash === '#p2demo') window.__p2 = { goal: (g) => { GOAL = g; updateBoost.k = false; updateBoost(); }, react: (u, e) => floatReact(u, e, 'prueba'),
  career: (i) => { select(RUN[i].user); openCareer(RUN[i]); }, pod: podiumPhoto, fin: (i) => finishPhoto(RUN[i], 1), carCard: () => careerCanvas().toDataURL('image/jpeg', .8),
  img: async () => { const b = await (await fetch(document.getElementById('photoImg').src)).blob(); return await new Promise((ok) => { const f = new FileReader(); f.onload = () => ok(f.result); f.readAsDataURL(b); }); }, energy: () => { $('energy').style.display = 'grid'; renderEnergy(); } };

const q = document.getElementById('q'), sugg = document.getElementById('sugg');
// while the suggestions list is open, hide the camera buttons so they don't get in the way
new MutationObserver(() => { document.getElementById('views').style.visibility = sugg.style.display === 'block' ? 'hidden' : 'visible'; })
  .observe(sugg, { attributes: true, attributeFilter: ['style'] });
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#sugg, #search')) sugg.style.display = 'none'; });
const placeSugg = () => { const b = q.getBoundingClientRect(); sugg.style.top = b.bottom + 6 + 'px'; };
q.addEventListener('input', () => {
  const s = q.value.trim().toLowerCase().replace(/^@/, '');
  sugg.innerHTML = ''; if (!s) { sugg.style.display = 'none'; return; }
  const hits = RUN.filter((r) => r.user.toLowerCase().includes(s)).slice(0, 8);
  if (!hits.length) { const d = document.createElement('div'); d.textContent = `@${s} todavía no corre · ver cómo entrar`; d.onclick = () => { sugg.style.display = 'none'; showGhost(s); }; sugg.appendChild(d); }
  hits.forEach((r) => { const d = document.createElement('div'); d.textContent = `#${r.pos} @${r.user} · ${fmt(r.km)} km`; d.onclick = () => { q.value = '@' + r.user; sugg.style.display = 'none'; logSearch(r.user); stopTour(); select(r.user); setMode('run'); updateWatch(); q.blur(); }; sugg.appendChild(d); });
  placeSugg(); sugg.style.display = 'block';
});
const go = () => { const s = q.value.trim().toLowerCase().replace(/^@/, ''); const r = RUN.find((r) => r.user.toLowerCase() === s) || RUN.find((r) => r.user.toLowerCase().includes(s)); sugg.style.display = 'none'; if (s) logSearch(s); if (s && r) { stopTour(); select(r.user); setMode('run'); updateWatch(); q.blur(); } else if (s) showGhost(s); };   // found: straight down to watch them run
document.getElementById('go').onclick = go;
q.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });

// tocar un corredor en el globo
const ray = new THREE.Raycaster(), mouse = new THREE.Vector2(); let down = null;
renderer.domElement.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener('pointerup', (e) => {
  if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
  mouse.set(e.clientX / innerWidth * 2 - 1, -e.clientY / innerHeight * 2 + 1); ray.setFromCamera(mouse, camera);
  const hit = ray.intersectObjects(runners, true)[0]; if (hit) select(hit.object.userData.runner.userData.r.user);
});

renderer.domElement.addEventListener('dblclick', (e) => {
  mouse.set(e.clientX / innerWidth * 2 - 1, -e.clientY / innerHeight * 2 + 1); ray.setFromCamera(mouse, camera);
  const hit = ray.intersectObject(globe, false)[0]; if (!hit) return;
  stopTour(); const cd = camera.position.distanceTo(controls.target), near = focused ? (MUNDO3D ? Math.max(0.004, cd * 0.3) : Math.max(0.15, cd)) : 1.2;
  flyTo(hit.point.clone().normalize().multiplyScalar(R * ROAD_H), near, 0.25);
});
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); camera.userData.st = null; renderer.setSize(innerWidth, innerHeight); labels.setSize(innerWidth, innerHeight); });

// ---------------------------------------------------------------- loop
const clock = new THREE.Clock(), WP = new THREE.Vector3(), NEAR = { t: 0, listT: -1, frame: 0, set: new Set(), list: [] }; let odoT = 0, frameN = 0, poolT = 0;
renderer.setAnimationLoop(() => {
  if (TR.on) { flatShow(false); clock.getDelta(); return; }                              // ⚡ the turbo stretch is on screen: the globe rests
  if (pistaTick()) { flatShow(false); try { pipPista(); } catch (e) {} clock.getDelta(); return; }
  if (flatWanted()) { flatShow(true); flatTick(); clock.getDelta(); return; } flatShow(false);   // 🗺️ ESPACIO as a flat map: the globe rests                         // 🏃 the race on foot is on screen instead of space: the globe rests
  const dt = Math.min(clock.getDelta(), 0.1), t = clock.elapsedTime;
  // from far away the runners grow so they can be seen; close up they go back to their real size
  if (replay) stepReplay();
  if (live) stepLive();
  controls.enableRotate = focused;                       // world view turns with the free spin above
  if (!focused && !flight && controls.target.lengthSq() > 1e-8) controls.target.multiplyScalar(0.8);   // from space it always turns around the planet's centre
  if (!focused && spin.id === null && Math.abs(spin.vx) + Math.abs(spin.vy) > 0.01) {   // let go: it glides on and slows down in about a second
    const ms = dt * 1000, k = Math.exp(-dt * 4); spinBy(spin.vx * ms, spin.vy * ms); spin.vx *= k; spin.vy *= k; }
  else if (focused || spin.id === null) spin.vx = spin.vy = 0;
  if (globalWater) { const u = globalWater.material.uniforms; u.uTime.value = t; u.fogNear.value = scene.fog.near; u.fogFar.value = scene.fog.far;
    u.uNight.value += (((nightNow && camera.position.length() - R < 3) ? 1 : 0) - u.uNight.value) * 0.05; }
  if (patch && patch.water.visible) { const u = patch.water.material.uniforms; u.uTime.value = t;
    u.fogNear.value = scene.fog.near; u.fogFar.value = scene.fog.far; u.uNight.value += ((nightNow ? 1 : 0) - u.uNight.value) * 0.05; }
  updatePatch(camera.position.length() - R);
  { const close = camera.position.length() - R < 3; for (const d of PLACE_DOTS) d.visible = !close; }
  const alt = camera.position.length() - R;
  // the size follows the camera: big enough to see from far away, small (real) when you zoom in,
  // so you can see the gaps between them and how they move
  if (dream) { dream.userData.ring.scale.setScalar(1 + 0.25 * Math.sin(t * 4)); dream.userData.body.position.y = .75 + FEET + 0.2 + 0.15 * Math.sin(t * 2); }
  const AIR = document.body.classList.contains('m-aerial') ? AIR_K : 1;   // ✈️ líder / pelotón from the air: bigger runners so they read like on foot
  const camT = camera.position.distanceTo(controls.target), PXK = innerHeight / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
  let nB = 0, nH = 0, nR = 0, nL = 0; impRoom(runners.length);
  const IMPF = (IMP.fr = ((IMP.fr || 0) + 1) % 3) === 0 || IMP.dirty; IMP.dirty = false;   // 🚀 far dots (in the shared batches) are refreshed every 3rd frame: on a phone that is most of the work
  for (const g of [...runners, ghost, ...(dream ? [dream] : [])]) { const u = g.userData;
    if (u.imp && !IMPF && g !== ghost) { nB++; if (u.headOn !== false) nH++; if (u.hairOn !== false) nR++; nL += 2; continue; }
    const sp = u.running ? (u.sprint ? 30 : TURBO_ON ? 22 : u.energy ? 18 : 12) : 5, a = Math.sin(t * sp + u.phase);
    const cd = camera.position.distanceTo(g.position);                 // (the globe never moves: a runner's position is already its world position)
    // EN VIVO: they grow only a little as you back away, so zooming in and out really changes the view
    const k = live && focused ? THREE.MathUtils.clamp(0.009 + (cd - 0.03) * 0.13, 0.004, 0.12) : THREE.MathUtils.clamp(cd * 0.2, 0.004, u.cap);
    // 👟 at human scale (camera within ~300 m) everyone is life-size (~3.7 m with the cartoon head) next to the life-size
    // scenery; zooming further out they grow little by little back to the sizes that make them visible from far away
    if (live && focused) { const sN = Math.min(u.base * k, cd * 0.07), f = THREE.MathUtils.smoothstep(camT, STREET_D, STREET_D * 4);
      g.scale.setScalar(THREE.MathUtils.lerp(Math.min(HUMAN_S, sN), sN * AIR, f)); }
    else g.scale.setScalar(u.base * k);
    // 🚀 far away (under ~18 px tall) a runner skips its small details: eyes, shines, leg outlines, dust
    if (u.detail) { const far = g.scale.x * 2.6 / Math.max(cd, 1e-9) * PXK < 18;
      if (far !== u.far) { u.far = far; for (const d of u.detail) d.visible = !far; } }
    u.legs[0].rotation.x = a * (u.running ? 1.1 : .4); u.legs[1].rotation.x = -a * (u.running ? 1.1 : .4);
    if (u.arms) { const sw = u.running ? 0.95 : 0.35;                // arms swing against the legs, elbows bent while running
      u.arms[0].rotation.x = -a * sw; u.arms[1].rotation.x = a * sw; u.arms[0].rotation.z = u.arms[1].rotation.z = 0;
      u.arms[0].children[0].rotation.x = u.arms[1].children[0].rotation.x = u.running ? -0.7 : -0.15; }
    if (u.tail) { u.tail.rotation.z = Math.sin(t * sp * 0.5 + u.phase) * (u.running ? 0.35 : 0.1); u.tail.rotation.x = u.running ? 0.75 : 0.2; }   // the ponytail swings and flies back
    if (!u.dream) u.body.position.y = .75 + FEET + Math.abs(a) * (u.running ? .22 : .05);
    u.body.rotation.x = u.running ? 0.28 : 0;                     // leaning forward when running
    if (u.gfly) ghPose(u, performance.now() / 1000 - GHFX.t0 / 1000 + u.phase); else if (u.frz) frzPose(u); if (u.puffs) u.puffs.forEach((m, j) => { m.visible = u.running && !replay && !u.far; m.material = u.sprint ? FIRE_MAT : u.energy ? ENERGY_MAT : PUFF_MAT;
      if (!m.visible) return; const ph = (t * 1.6 + j / 3 + u.phase) % 1;
      m.position.set((j - 1) * 0.25, 0.15 + ph * 0.5, -0.5 - ph * 1.8); m.scale.setScalar(Math.max(0.01, 1 - ph)); });
    if (u.trail) lookTrail(u, t);
    if (u.flag && !u.far) flagWave(u.flag, t * (u.running ? 1 : 0.35));
    if (u.pet) { u.pet.visible = !u.far; if (!u.far) { u.pet.position.y = FEET + Math.abs(Math.sin(t * sp * 0.6 + u.phase + 1)) * (u.running ? 0.3 : 0.08); const pd = u.pet.userData;
      if (pd.tail) pd.tail.rotation.y = Math.sin(t * 9) * 0.6; if (pd['w-1']) { pd['w-1'].rotation.z = 1.2 + Math.sin(t * 8) * 0.4; pd.w1.rotation.z = -1.2 - Math.sin(t * 8) * 0.4; } } }
    if (!u.ghost && !u.dream && u.r && !u.r.fant && !u.r.noche) try { rideTick(g, u, t); } catch (e) { u.ride = null; }
    const imp = !!u.far && !u.ghost && !u.dream && g !== nocheGr && g.visible && g.parent === globe && Number.isFinite(g.position.x + g.position.y + g.position.z + g.scale.x);   // 🚀 far: into the shared batches (a runner with no valid spot stays out: in a batch it would smear across the screen)
    if (imp !== !!u.imp) { u.imp = imp; if (!IMPF) IMP.dirty = true; u.body.visible = u.legs[0].visible = u.legs[1].visible = !imp; u.head.visible = !imp && u.headOn !== false; u.hair.visible = !imp && u.hairOn !== false; }
    if (imp) { g.updateMatrix(); const put = (im, i, p) => { p.updateMatrix(); im.setMatrixAt(i, IMP.M.multiplyMatrices(g.matrix, p.matrix)); im.setColorAt(i, p.material.color); };
      put(IMP.body, nB++, u.body); if (u.headOn !== false) put(IMP.head, nH++, u.head); if (u.hairOn !== false) put(IMP.hair, nR++, u.hair);
      put(IMP.leg, nL++, u.legs[0]); put(IMP.leg, nL++, u.legs[1]); } }
  for (const [im, n] of [[IMP.body, nB], [IMP.head, nH], [IMP.hair, nR], [IMP.leg, nL]]) { im.count = n; if (n && IMPF) { im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true; } }
  try { const wg = (live || selected) && watched();                    // 👟 the footsteps of the runner you watch, when the camera is close
    if (wg && wg.visible && !wg.userData.gfly && !wg.userData.frz && camT < 0.12 && !replay && !document.hidden) { const u = wg.userData, sp = u.running ? (u.sprint ? 30 : TURBO_ON ? 22 : u.energy ? 18 : 12) : 5;
      const ph = Math.floor((t * sp + u.phase) / Math.PI); if (ph !== u.stepPh) { u.stepPh = ph; SND.foot(u.running, TURBO_ON); } } } catch (e) {}
  { const on = !!turboNow();                                           // 🔥 TURBO in action
    if (on !== TURBO_ON) { TURBO_ON = on; PUFF_MAT.color.setHex(on ? 0xFF8A2A : 0xF6EAD0); PUFF_MAT.opacity = on ? 0.95 : 0.8;
      document.body.classList.toggle('turbo', on); if (on) turboAnnounce(); else if (!window.__dirOn) try { SND.drone(false); } catch (e) {} } }
  updateStreaks(t); updateStreet(t); updateRadar(t);
  { // the camera's near/far planes follow the zoom: down at human scale it needs to see things a metre away
    // (a tight near/far range keeps the depth precise, so clothes and bib never flicker through the shirt)
    const cdn = camera.position.distanceTo(controls.target), st = cdn < STREET_D;
    const nearW = st ? THREE.MathUtils.clamp(cdn * 0.2, 2e-6, 0.0005) : THREE.MathUtils.clamp(cdn * 0.02, 5e-7, 0.0005), farW = st ? 0.05 : 500;
    if (camera.near !== nearW || camera.far !== farW || camera.userData.st !== st) { camera.near = nearW; camera.far = farW; camera.updateProjectionMatrix();
      // 👟 the logarithmic depth buffer (great from space) only has ~7 cm of precision at human scale on this world, so shirt and
      // shorts flicker. Scaling the projection (same picture) makes three.js use the normal depth, precise with a 4 m–32 km range.
      if (st) { camera.projectionMatrix.multiplyScalar(2); camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert(); }
      camera.userData.st = st; } }
  // following a runner: the road slides under them at their pace (fast running, slow walking)
  if ((frameN = (frameN + 1) % 2) === 0) { updateCrowds(t);
    for (const m of MONUMENTS) m.g.scale.setScalar(MON_UNIT * THREE.MathUtils.clamp(camera.position.distanceTo(m.pos) * 0.5, 0.3, 4));
    cityPts.visible = camera.position.length() - R > 1.5;
    const an = allNight(); sun.intensity += ((an ? 0.06 : 1.1) - sun.intensity) * 0.04; ambient.intensity += ((an ? 1.0 : 2.0) - ambient.intensity) * 0.04;
    ambient.color.lerp(an ? AMB_NIGHT : AMB_DAY, 0.04); if (an !== GHFX.wasNight) { GHFX.wasNight = an; updateCityLights(); }
    for (const w of [globalWater, patch && patch.water]) if (w) { if (an) w.material.uniforms.uSun.value.set(0, 0, 0); else w.material.uniforms.uSun.value.copy(SUN); } }
  if (t - (poolT || 0) > 0.5) { poolT = t; updateRoadsidePool(); document.getElementById('sky').classList.toggle('night', nightNow);
    if (allNight() && typeof street !== 'undefined' && street.skyMat) { street.skyMat.uniforms.top.value.set(0x0B1233); street.skyMat.uniforms.hor.value.set(0x5A5F9A); } }
  { // down on the road: blue sky and a soft haze on the horizon instead of black space
    const a = camera.position.length() - R, sk = THREE.MathUtils.smoothstep(1.6 - a, 0, 1.3);
    document.getElementById('sky').style.opacity = sk.toFixed(3);
    if (STARS) STARS.material.opacity = 0.8 * (1 - sk);
    if (sk > 0.01) { scene.fog.near = a * 4 + 0.25; scene.fog.far = a * 14 + 1.1; } else { scene.fog.near = 1e4; scene.fog.far = 2e4; }
    if (street.grp.visible) { scene.fog.near = 400 * M_U; scene.fog.far = 9000 * M_U; scene.fog.color.copy(street.skyMat.uniforms.hor.value); } else scene.fog.color.set(nightNow ? 0x3A3F7A : 0xD6EEFF);   // 👟 human scale: a soft haze on the horizon
    for (const arch of CITY_ARCHES) arch.visible = a < 2.5; }
  // live odometer: card (every frame), labels over heads and the board (every half second)
  if (!replay) {
    if (selected && document.getElementById('card').style.display === 'block') {
      const r = selected.userData.r, el = document.getElementById('ckm');
      el.textContent = fmtKm(kmNow(r)); el.classList.toggle('run', isRunning(r)); }
    if (t - (odoT || 0) > 0.2) { odoT = t;                          // the meters tick up as they run (11 m every second at 40 km/h)
      for (const g of runners) { const lbl = g.userData.label, r = g.userData.r; g.userData.sprint = !!sprintNow(r); g.userData.energy = !g.userData.sprint && isRunning(r) && !!energyNow(r);
        if (lbl && lbl.element.style.visibility !== 'hidden') lbl.element.textContent = (sprintNow(r) ? '🚀 @' : isRunning(r) && energyNow(r) ? '⚡ @' : isRunning(r) ? '🏃 @' : '🚶 @') + r.user + (innerWidth < 760 ? '' : ' · ' + fmtKm(kmNow(r))) + speedTxt(r); }
      document.querySelectorAll('#board li[data-live="1"]').forEach((li) => { const r = RUN.find((x) => x.user === li.dataset.user);
        if (r) li.querySelector('.k').textContent = kmNow(r).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' km'; });
    } }
  if (flight && flight.dive) stepDive(dt);
  else if (flight) { flight.t = Math.min(1, flight.t + dt / (flight.dur || 1.6)); const k = flight.t < .5 ? 2 * flight.t * flight.t : 1 - (-2 * flight.t + 2) ** 2 / 2;
    const len = THREE.MathUtils.lerp(flight.from.length(), flight.to.length(), k) + (flight.hop || 0) * Math.sin(Math.PI * k);   // hop: an arc over the world
    camera.position.copy(flight.from.clone().normalize().lerp(flight.to.clone().normalize(), k).normalize().multiplyScalar(len));
    controls.target.lerpVectors(flight.tFrom, flight.tTo, k);
    if (flight.upTo) setCamUp(flight.upFrom.clone().lerp(flight.upTo, k).normalize()); // the horizon turns level little by little
    if (flight.t >= 1) flight = null; }
  else if (focused && camera.position.distanceTo(controls.target) > 8) { if (live) { live.free = true; live.glide = null; } flyHome(); followBtn(); markMode('space'); } // zoom out = back to the whole world (still EN VIVO)
  // hide labels on the far side of the globe; when close, a name over the nearest heads
  // (speed: who is near is re-sorted 4 times a second; the label pass runs every other frame on a list of labels that is
  // refreshed twice a second, and only touches a label when it changes — hidden labels are skipped by the label renderer)
  if (t - NEAR.t > 0.25) { NEAR.t = t; NEAR.set.clear();
    if (alt < 4.5) runners.map((g) => [g, g.getWorldPosition(WP).distanceToSquared(camera.position)])
      .sort((a, b) => a[1] - b[1]).slice(0, 24).forEach(([g]) => NEAR.set.add(g)); }
  if (t - NEAR.listT > 0.5) { NEAR.listT = t; NEAR.list.length = 0; scene.traverse((o) => { if (o.isCSS2DObject) NEAR.list.push(o); }); }
  if ((NEAR.frame = (NEAR.frame + 1) % 2) === 0) { const cam = camera.position.clone().normalize(), lim = Math.max(0.25, R / camera.position.length());
    for (const o of NEAR.list) {
      const front = o.getWorldPosition(WP).normalize().dot(cam) > lim; let show;
      if (o.userData.kmTag) show = front && o.userData.on;
      else if (o.userData.frz) show = front && !!o.parent && o.parent.visible && NEAR.set.has(o.parent);
      else if (o === packSign) show = front && alt > 4;
      else { const g = o.parent; show = !!g && front && g.visible && (!o.userData.mini || (NEAR.set.has(g) && !g.userData.label && !g.userData.frz)); }
      if (o.visible !== show) { o.visible = show; o.element.style.visibility = show ? 'visible' : 'hidden'; } } }
  controls.update();
  { // never below the ground: neither the camera nor the point it looks at can sink under the road / land / sea
    const lonOf3 = (v) => ((Math.atan2(v.z, -v.x) * 180 / Math.PI) + 360) % 360 - 180;
    const floorC = roadTop(lonOf3(camera.position)) + Math.min(0.004, camera.position.distanceTo(controls.target) * 0.3), floorT = R * ROAD_H;
    if (camera.position.length() < floorC) camera.position.setLength(floorC);
    // the farther you zoom out, the more the camera looks down, so behind the horizon you never see the empty space under the world
    if (focused && !flight) controls.maxPolarAngle = Math.PI * (0.47 - 0.07 * THREE.MathUtils.clamp((camera.position.distanceTo(controls.target) - 0.05) / 0.5, 0, 1));
    if (focused && !flight && controls.target.length() < floorT) controls.target.setLength(floorT);   // (world view looks at the centre)
    if (street.grp.visible && !flight) {                              // 👟 the camera stays over the track: within the lanes, at least 1.5 m up
      street.grp.updateMatrixWorld(); const lc = street.grp.worldToLocal(camera.position.clone()), m = 1 / M_U;
      const x = THREE.MathUtils.clamp(lc.x * m, -11.5, 11.5), y = Math.max(lc.y * m, 1.5);
      if (x !== lc.x * m || y !== lc.y * m) { lc.x = x * M_U; lc.y = y * M_U; camera.position.copy(street.grp.localToWorld(lc)); camera.lookAt(controls.target); } } }
  try { speedFeel(); } catch (e) {}
  renderer.render(scene, camera); try { pipRender(); } catch (e) { if (!PIP.err) console.error('pip', e); PIP.err = 1; } drawLabels(t);
});
// 🚀 lighter than CSS2DRenderer.render (which walked the whole world every frame and rewrote every label): only the labels in
// NEAR.list (refreshed twice a second), only the ones still in the scene, and a label's style is touched only when it changes
const LBL_M = new THREE.Matrix4(), LBL_V = new THREE.Vector3(); let lblZT = -1;
function drawLabels(t) {
  LBL_M.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); const w2 = innerWidth / 2, h2 = innerHeight / 2, dom = labels.domElement, zs = t - lblZT > 0.25 ? [] : null;
  for (const o of NEAR.list) { let on = o.visible, p = o.parent, top = o;
    while (p) { if (!p.visible) on = false; top = p; p = p.parent; }
    if (top !== scene) continue;                                         // (taken out of the world since the list was made)
    if (on) { LBL_V.setFromMatrixPosition(o.matrixWorld).applyMatrix4(LBL_M); on = LBL_V.z >= -1 && LBL_V.z <= 1; }
    const el = o.element, d = on ? '' : 'none'; if (o.userData.lD !== d) { o.userData.lD = d; el.style.display = d; }
    if (el.parentNode !== dom) dom.appendChild(el);
    if (!on) continue;
    const tr = 'translate(' + (-100 * o.center.x) + '%,' + (-100 * o.center.y) + '%) translate(' + (LBL_V.x * w2 + w2).toFixed(1) + 'px,' + (-LBL_V.y * h2 + h2).toFixed(1) + 'px)';
    if (o.userData.lT !== tr) { o.userData.lT = tr; el.style.transform = tr; }
    if (zs) zs.push([o, LBL_V.set(0, 0, 0).setFromMatrixPosition(o.matrixWorld).distanceToSquared(camera.position)]); }
  if (zs) { lblZT = t; zs.sort((a, b) => a[1] - b[1]).forEach(([o], i) => { const z = String(zs.length - i); if (o.element.style.zIndex !== z) o.element.style.zIndex = z; }); } }

let globalWater = null;
// 🔎 PRUEBA: más detalle mientras más te acercas, como un mapa pero en 3D de juego. Cuatro niveles (cada uno con celdas 4 veces
// más chicas): de cerca aparecen ciudades con edificios, pueblos con casitas, bosques, campos y rocas, siempre los mismos en el mismo
// lugar (salen de un número fijo por celda). Solo se dibuja el pedazo que estás viendo, con figuras 3D repetidas (ligero para el celular).
const W3_CITIES = [['Ciudad de México',19.43,-99.13,10],['Guadalajara',20.67,-103.35,7],['Monterrey',25.67,-100.31,7],['Puebla',19.04,-98.2,5],['Tijuana',32.51,-117.04,5],['León',21.12,-101.68,4],
  ['Mérida',20.97,-89.62,4],['Cancún',21.16,-86.85,3],['Veracruz',19.17,-96.13,3],['Toluca',19.29,-99.66,4],['Querétaro',20.59,-100.39,4],['Chihuahua',28.63,-106.07,3],['Hermosillo',29.07,-110.96,3],
  ['Acapulco',16.85,-99.88,3],['Oaxaca',17.07,-96.72,2],['Culiacán',24.8,-107.39,3],['Aguascalientes',21.88,-102.29,3],['Morelia',19.7,-101.19,3],['San Luis Potosí',22.15,-100.98,3],['Saltillo',25.42,-101.0,3],
  ['Puerto Vallarta',20.65,-105.23,2],['Tuxtla',16.75,-93.12,3],['Villahermosa',17.99,-92.93,3],['Guatemala',14.63,-90.51,5],['San Salvador',13.69,-89.22,4],['Tegucigalpa',14.07,-87.19,4],['San Pedro Sula',15.5,-88.03,3],
  ['Managua',12.13,-86.25,4],['San José',9.93,-84.08,4],['Panamá',8.98,-79.52,5],['La Habana',23.11,-82.37,5],['Santo Domingo',18.49,-69.93,5],['Santiago (RD)',19.45,-70.69,3],['San Juan',18.47,-66.11,4],
  ['Puerto Príncipe',18.54,-72.34,4],['Kingston',17.97,-76.79,3],['Bogotá',4.71,-74.07,8],['Medellín',6.24,-75.58,6],['Cali',3.45,-76.53,5],['Barranquilla',10.96,-74.8,4],['Cartagena',10.39,-75.48,3],
  ['Caracas',10.48,-66.9,6],['Maracaibo',10.65,-71.64,4],['Valencia (VE)',10.16,-68.0,4],['Quito',-0.18,-78.47,5],['Guayaquil',-2.17,-79.92,5],['Lima',-12.05,-77.04,8],['Arequipa',-16.41,-71.54,3],
  ['La Paz',-16.5,-68.15,4],['Santa Cruz',-17.78,-63.18,4],['Santiago',-33.45,-70.67,7],['Valparaíso',-33.05,-71.62,3],['Buenos Aires',-34.6,-58.38,9],['Córdoba',-31.42,-64.18,5],['Rosario',-32.95,-60.64,4],
  ['Mendoza',-32.89,-68.84,3],['Montevideo',-34.9,-56.16,5],['Asunción',-25.26,-57.58,4],['São Paulo',-23.55,-46.63,10],['Río de Janeiro',-22.91,-43.17,8],['Brasilia',-15.79,-47.88,5],['Salvador',-12.97,-38.5,5],
  ['Fortaleza',-3.73,-38.52,5],['Recife',-8.05,-34.88,5],['Belo Horizonte',-19.92,-43.94,6],['Porto Alegre',-30.03,-51.23,5],['Curitiba',-25.43,-49.27,5],['Manaos',-3.12,-60.02,4],['Belém',-1.46,-48.5,4],
  ['Nueva York',40.71,-74.0,10],['Los Ángeles',34.05,-118.24,9],['Chicago',41.88,-87.63,8],['Houston',29.76,-95.37,7],['Dallas',32.78,-96.8,7],['Miami',25.76,-80.19,7],['Atlanta',33.75,-84.39,6],
  ['Phoenix',33.45,-112.07,6],['San Francisco',37.77,-122.42,7],['Seattle',47.61,-122.33,6],['Denver',39.74,-104.99,5],['Boston',42.36,-71.06,6],['Washington',38.9,-77.04,6],['Filadelfia',39.95,-75.17,6],
  ['Las Vegas',36.17,-115.14,5],['San Antonio',29.42,-98.49,5],['San Diego',32.72,-117.16,5],['Toronto',43.65,-79.38,7],['Montreal',45.5,-73.57,6],['Vancouver',49.28,-123.12,5],['Calgary',51.05,-114.07,4],
  ['Madrid',40.42,-3.7,8],['Barcelona',41.39,2.17,7],['Valencia',39.47,-0.38,4],['Sevilla',37.39,-5.98,4],['Lisboa',38.72,-9.14,5],['París',48.86,2.35,9],['Londres',51.51,-0.13,9],['Berlín',52.52,13.4,7],
  ['Roma',41.9,12.5,7],['Milán',45.46,9.19,6],['Ámsterdam',52.37,4.9,5],['Bruselas',50.85,4.35,5],['Viena',48.21,16.37,5],['Múnich',48.14,11.58,5],['Varsovia',52.23,21.01,5],['Moscú',55.76,37.62,9],
  ['San Petersburgo',59.93,30.34,6],['Estambul',41.01,28.98,9],['Atenas',37.98,23.73,5],['Kiev',50.45,30.52,5],['Estocolmo',59.33,18.07,4],['Dublín',53.35,-6.26,4],['El Cairo',30.04,31.24,9],['Lagos',6.52,3.38,9],
  ['Kinsasa',-4.44,15.27,8],['Johannesburgo',-26.2,28.05,7],['Ciudad del Cabo',-33.92,18.42,5],['Nairobi',-1.29,36.82,6],['Adís Abeba',9.03,38.74,6],['Casablanca',33.57,-7.59,5],['Argel',36.75,3.06,5],
  ['Dakar',14.72,-17.47,4],['Acra',5.6,-0.19,4],['Luanda',-8.84,13.23,5],['Riad',24.71,46.68,7],['Dubái',25.2,55.27,6],['Teherán',35.69,51.39,8],['Bagdad',33.31,44.36,6],['Tel Aviv',32.08,34.78,4],
  ['Tokio',35.68,139.69,10],['Osaka',34.69,135.5,8],['Seúl',37.57,126.98,9],['Pekín',39.9,116.4,10],['Shanghái',31.23,121.47,10],['Cantón',23.13,113.26,9],['Shenzhen',22.54,114.06,8],['Hong Kong',22.32,114.17,7],
  ['Chongqing',29.56,106.55,7],['Wuhan',30.59,114.31,6],['Taipéi',25.03,121.57,6],['Manila',14.6,120.98,8],['Yakarta',-6.21,106.85,9],['Bangkok',13.76,100.5,8],['Ho Chi Minh',10.82,106.63,7],['Hanói',21.03,105.85,6],
  ['Kuala Lumpur',3.14,101.69,6],['Singapur',1.35,103.82,6],['Delhi',28.61,77.21,10],['Bombay',19.08,72.88,10],['Calcuta',22.57,88.36,8],['Bangalore',12.97,77.59,7],['Daca',23.81,90.41,8],['Karachi',24.86,67.0,8],
  ['Lahore',31.55,74.34,7],['Sídney',-33.87,151.21,7],['Melbourne',-37.81,144.96,7],['Brisbane',-27.47,153.03,5],['Perth',-31.95,115.86,5],['Auckland',-36.85,174.76,5]];
function worldDetail() {
  const ih = (a, b, c) => { let h = (Math.imul(a, 374761393) + Math.imul(b, 668265263) + Math.imul(c, 1442695041)) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
  const sm = (t) => t * t * (3 - 2 * t);
  const vn = (x, y, sd) => { const xi = Math.floor(x), yi = Math.floor(y), fx = sm(x - xi), fy = sm(y - yi), a = ih(xi, yi, sd), b = ih(xi + 1, yi, sd), c = ih(xi, yi + 1, sd), d = ih(xi + 1, yi + 1, sd);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy; };
  const wm = WORLD_MASK && WORLD_MASK.getContext('2d').getImageData(0, 0, WORLD_MASK.width, WORLD_MASK.height);
  const land = (lat, lon) => {
    if (patch && patch.md) { const dl = ((lon - patch.lon0 + 540) % 360) - 180, x = Math.floor((dl + patch.WL) / (2 * patch.WL) * patch.MS), y = Math.floor((patch.lat0 + patch.HL - lat) / (2 * patch.HL) * patch.MS);
      if (x >= 0 && y >= 0 && x < patch.MS && y < patch.MS) return patch.md.data[(y * patch.MS + x) * 4] < 128; }
    if (!wm) return true; const x = Math.floor(((lon + 180) % 360 + 360) % 360 / 360 * wm.width), y = Math.min(wm.height - 1, Math.max(0, Math.floor((90 - lat) / 180 * wm.height))); return wm.data[(y * wm.width + x) * 4] < 128; };
  const inBox = (B, la, lo) => B.some(([a0, a1, o0, o1]) => la > a0 && la < a1 && lo > o0 && lo < o1);
  const DESERT = [[15, 32, -17, 35], [15, 32, 36, 58], [-32, -19, 118, 145], [-28, -18, -71, -68], [26, 33, -116, -103], [38, 47, 90, 115], [-27, -19, 15, 25], [27, 36, 52, 62], [24, 30, 69, 74]];
  const JUNGLE = [[-12, 4, -76, -48], [-5, 5, 10, 29], [-6, 18, 95, 122], [14, 18.5, -93, -86], [7, 12, -84, -77]];
  const ICE = [[60, 84, -60, -18], [-90, -62, -180, 180]];
  const N = PHONE ? 24 : 40, CAP = Math.round(N * N * 1.35);
  const LV = [{ cell: 0.25, lo: 0.2, hi: 1.8 }, { cell: 0.07, lo: 0.05, hi: 0.5 }, { cell: 0.018, lo: 0.012, hi: 0.13 }, { cell: 0.005, lo: 0, hi: 0.035 }];
  const Yv = new THREE.Vector3(0, 1, 0), M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), Qs = new THREE.Quaternion(), S = new THREE.Vector3(), P = new THREE.Vector3(), Nn = new THREE.Vector3(), C = new THREE.Color();
  const ink = new THREE.MeshBasicMaterial({ color: 0x1A0A10, side: THREE.BackSide });
  const G = { box: new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), roof: new THREE.ConeGeometry(0.78, 1, 4).rotateY(Math.PI / 4).translate(0, 0.5, 0),
    ico: new THREE.IcosahedronGeometry(1, 0), cone: new THREE.ConeGeometry(1, 1, 5).translate(0, 0.5, 0), cyl: new THREE.CylinderGeometry(1, 1, 1, 5).translate(0, 0.5, 0), rock: new THREE.DodecahedronGeometry(1, 0) };
  const im = (g, m, grp) => { const x = new THREE.InstancedMesh(g, m, CAP); x.count = 0; x.frustumCulled = false; x.raycast = () => {}; grp.add(x); return x; };
  const T = (c, e) => toon(c, e ? { emissive: e } : {});
  for (const L of LV) { L.cu = L.cell * Math.PI / 180 * R; L.grp = new THREE.Group(); L.grp.visible = false; globe.add(L.grp);
    const g = L.grp; L.m = { towerI: im(G.box, ink, g), tower: im(G.box, T(0xffffff, 0x202028), g), houseI: im(G.box, ink, g), house: im(G.box, T(0xffffff, 0x2a2018), g), roof: im(G.roof, T(0xffffff, 0x200a00), g),
      crownI: im(G.ico, ink, g), crown: im(G.ico, toon(0xffffff, { flatShading: true }), g), trunk: im(G.cyl, T(0x8A5A3B), g), pineI: im(G.cone, ink, g), pine: im(G.cone, toon(0xffffff, { flatShading: true }), g),
      field: im(G.box, T(0xffffff, 0x101808), g), rock: im(G.rock, toon(0xffffff, { flatShading: true }), g) }; }
  const put = (mesh, lat, lon, base, sx, sy, sz, spin, col) => { if (mesh.count >= CAP) return; Nn.copy(toVec(lat, lon, 1)).normalize(); P.copy(Nn).multiplyScalar(R * 1.0001 + base);
    Q.setFromUnitVectors(Yv, Nn); Qs.setFromAxisAngle(Yv, spin); Q.multiply(Qs); S.set(sx, sy, sz); M4.compose(P, Q, S); mesh.setMatrixAt(mesh.count, M4); if (col != null) mesh.setColorAt(mesh.count, C.setHex(col)); mesh.count++; };
  const pick = (arr, h) => arr[Math.floor(h * arr.length) % arr.length];
  const TOW = [0x8FD3FF, 0xF2F2F2, 0xFFD27A, 0xFF9EAA, 0xB7A6FF, 0x9AE6B4, 0x7FC8F8], WALL = [0xFFF4E0, 0xFFE0B5, 0xE8F4FF, 0xFFD6E0, 0xFFF0A8], ROOF = [0xE8553A, 0xF2741E, 0x5A7BD8, 0xC0392B, 0x8E5A3C];
  const FIELD = [0xF4D35E, 0xA7D86A, 0xD9B26F, 0x7FCB5A, 0xC8E07A], LEAF = [0x3FAE4A, 0x58C454, 0x2E9E4F, 0x6CCB4E], PINE = [0x2FA866, 0x2A8F5A, 0x3E7D5A];
  function build(li, flat, flon) {
    const L = LV[li], c = L.cell, cu = L.cu, m = L.m, gi0 = Math.floor(flat / c) - (N >> 1), gj0 = Math.floor(flon / c) - (N >> 1);
    for (const k in m) m[k].count = 0;
    const near = W3_CITIES.filter(([, a, o]) => Math.abs(a - flat) < N * c + 1 && Math.abs(((o - flon + 540) % 360) - 180) < (N * c + 1) / Math.max(0.2, Math.cos(flat * Math.PI / 180)))
      .map(([n, a, o, sz]) => [a, o, 0.05 + 0.024 * sz, sz]);
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      const gi = gi0 + i, gj = gj0 + j, h = (k) => ih(gi, gj, li * 16 + k);
      const lat = (gi + 0.15 + h(1) * 0.7) * c; let lon = (gj + 0.15 + h(2) * 0.7) * c; lon = ((lon + 180) % 360 + 360) % 360 - 180;
      if (Math.abs(lat - LAT) < 0.4 || lat > 84 || inBox(ICE, lat, lon) || !land(lat, lon)) continue;
      let city = 0; const cl = Math.cos(lat * Math.PI / 180);
      for (const [a, o, r] of near) { const dy = lat - a, dx = (((lon - o + 540) % 360) - 180) * cl, v = Math.exp(-(dx * dx + dy * dy) / (r * r)); if (v > city) city = v; }
      const sp = h(3) * 6.28, jit = (k) => (h(k) - 0.5) * c * 0.4;
      if (city > 0.12) { const street = ((gi % 4) + 4) % 4 === 0 || ((gj % 4) + 4) % 4 === 0;        // 🛣️ the city floor: grey blocks and darker streets every 4 cells
        put(m.field, (gi + 0.5) * c, ((gj + 0.5) * c + 540) % 360 - 180, 0, cu * 1.01, cu * 0.008, cu * 1.01, 0, street ? 0x7A7F8C : city > 0.62 ? 0xC9C6CF : 0xB9D99A);
        if (street) continue; }
      if (city > 0.62) {                                                             // 🏙️ downtown: towers, taller in the middle
        const n = h(4) < 0.45 ? 2 : 1;
        for (let q = 0; q < n; q++) { const la = lat + (q ? jit(5) : 0), lo = lon + (q ? jit(6) / cl : 0), w = cu * (0.2 + h(7 + q) * 0.12), hh = cu * (0.3 + city * city * (0.3 + h(9 + q) * h(9 + q) * 1.4));
          put(m.towerI, la, lo, -cu * 0.01, w * 1.12, hh * 1.04, w * 1.12, sp, null); put(m.tower, la, lo, 0, w, hh, w, sp, pick(TOW, h(11 + q))); }
      } else if (city > 0.12) {                                                       // 🏘️ neighbourhoods: little houses
        const n = 1 + (h(4) < 0.55 ? 1 : 0) + (h(5) < 0.25 ? 1 : 0);
        for (let q = 0; q < n; q++) { const la = lat + (q ? jit(6 + q) : 0), lo = lon + (q ? jit(8 + q) / cl : 0), w = cu * (0.2 + h(10 + q) * 0.08), hh = w * 0.75;
          put(m.houseI, la, lo, -cu * 0.005, w * 1.14, hh * 1.1, w * 1.14, sp, null); put(m.house, la, lo, 0, w, hh, w, sp, pick(WALL, h(12 + q)));
          put(m.roof, la, lo, hh, w * 1.05, w * 0.55, w * 1.05, sp, pick(ROOF, h(13 + q))); }
        if (h(15) < 0.35) { const s2 = cu * 0.12; put(m.crownI, lat + jit(14), lon, s2 * 1.6, s2 * 1.12, s2 * 1.12, s2 * 1.12, sp, null); put(m.crown, lat + jit(14), lon, s2 * 1.6, s2, s2, s2, sp, pick(LEAF, h(3))); }
      } else if (inBox(DESERT, lat, lon)) {                                           // 🏜️ desert: a few rocks
        if (h(4) < 0.3) { const s2 = cu * (0.1 + h(5) * 0.12); put(m.rock, lat, lon, s2 * 0.3, s2, s2 * 0.6, s2, sp, h(6) < 0.5 ? 0xD9B98A : 0xB89470); }
      } else {
        const polar = Math.abs(lat) > 58, jungle = inBox(JUNGLE, lat, lon), f = Math.min(1, vn(lat / 2.2, lon / 2.2, 7) * 0.9 + (jungle ? 0.45 : 0) + (polar ? 0.1 : 0));
        const tree = (la, lo, k) => { if (polar || Math.abs(la) > 45 || h(k) < 0.25) { const r = cu * (0.11 + h(k + 1) * 0.06), H = r * 3;
            put(m.pineI, la, lo, -r * 0.05, r * 1.15, H * 1.06, r * 1.15, sp, null); put(m.pine, la, lo, 0, r, H, r, sp, pick(PINE, h(k + 2))); }
          else { const r = cu * (0.11 + h(k + 1) * 0.07); put(m.trunk, la, lo, 0, r * 0.22, r * 1.2, r * 0.22, sp, null);
            put(m.crownI, la, lo, r * 1.6, r * 1.12, r * 1.12, r * 1.12, sp, null); put(m.crown, la, lo, r * 1.6, r, r, r, sp, pick(LEAF, h(k + 2))); } };
        if (h(4) < f * 1.05) { tree(lat, lon, 20); if (f > 0.55 && h(5) < 0.7) tree(lat + jit(6), lon + jit(7) / cl, 24); if (jungle && h(8) < 0.6) tree(lat + jit(9), lon + jit(10) / cl, 28); }
        else if (!polar && h(4) < f * 1.05 + 0.3) { put(m.field, lat, lon, 0, cu * 0.78, cu * 0.015, cu * 0.78, Math.round(sp / 1.57) * 1.57, pick(FIELD, h(11)));
          if (h(12) < 0.1) { const w = cu * 0.2, hh = w * 0.75, la = lat + c * 0.3; put(m.houseI, la, lon, 0, w * 1.14, hh * 1.1, w * 1.14, sp, null);
            put(m.house, la, lon, 0, w, hh, w, sp, 0xFFF4E0); put(m.roof, la, lon, hh, w * 1.05, w * 0.55, w * 1.05, sp, 0xC0392B); } }
      }
    }
    for (const k in m) { m[k].instanceMatrix.needsUpdate = true; if (m[k].instanceColor) m[k].instanceColor.needsUpdate = true; }
    L.at = [flat, flon];
  }
  // 🏷️ names of the cities you are looking at
  const tags = Array.from({ length: 10 }, () => { const d = document.createElement('div'); d.className = 'lbl cityTag'; const o = new CSS2DObject(d); o.visible = false; globe.add(o); return o; });
  const updTags = (alt, flat, flon) => {
    const minSz = alt > 1.2 ? 7 : alt > 0.5 ? 5 : alt > 0.15 ? 3 : 0, rad = Math.max(0.15, alt * 3.2);
    const L = W3_CITIES.filter(([, a, o, sz]) => sz >= minSz && Math.abs(a - flat) < rad * 1.2 && Math.abs(((o - flon + 540) % 360) - 180) * Math.cos(flat * Math.PI / 180) < rad * 1.6).sort((x, y) => y[3] - x[3]).slice(0, tags.length);
    tags.forEach((t, i) => { const c = L[i]; t.visible = !!c && alt < 1.8 && !document.body.classList.contains('m-run'); if (!c) return;
      if (t.element.textContent !== c[0]) t.element.textContent = c[0]; t.position.copy(toVec(c[1], c[2], R * 1.0002 + Math.min(0.05, alt * 0.03))); }); };
  setInterval(() => {
    const alt = camera.position.length() - R, run = document.body.classList.contains('m-run');
    if (focused && controls.minDistance > 0.003 && controls.minDistance <= 0.02) controls.minDistance = 0.003;   // 🔎 let the camera go all the way down
    const d = controls.target.lengthSq() > 1 ? controls.target.clone().normalize() : camera.position.clone().normalize();
    const flat = 90 - Math.acos(Math.max(-1, Math.min(1, d.y))) * 180 / Math.PI, flon = ((Math.atan2(d.z, -d.x) * 180 / Math.PI) + 360) % 360 - 180;
    LV.forEach((L, li) => { const vis = !run && alt >= L.lo && alt <= L.hi; L.grp.visible = vis; if (!vis) return;
      if (!L.at || Math.abs(L.at[0] - flat) > N * L.cell / 5 || Math.abs(((L.at[1] - flon + 540) % 360) - 180) > N * L.cell / 5 / Math.max(0.2, Math.cos(flat * Math.PI / 180)) || L.patchKey !== (patch && patch.HL + ',' + patch.lat0)) {
        L.patchKey = patch && patch.HL + ',' + patch.lat0; build(li, flat, flon); } });
    updTags(alt, flat, flon);
  }, 250);
  window.__goto = (lat, lon, d) => { try { stopTour(); } catch (e) {} flyTo(toVec(lat, lon, R * ROAD_H), d, 0.25); };
  window.__det = () => LV.map((L) => (L.grp.visible ? 'on' : 'off') + ':' + Object.values(L.m).reduce((a, x) => a + x.count, 0)).join(' ');
}
// 🏔️ PRUEBA «mundo 3D» (solo con ?mundo3d en el link): montañas, volcanes, bosques, nubes y atmósfera de verdad sobre el globo.
// Todo son figuras 3D repetidas (InstancedMesh: una pieza copiada cientos de veces), nada de imágenes gigantes, para no pasar la memoria del celular.
function world3d() {
  const Yv = new THREE.Vector3(0, 1, 0), M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), Qs = new THREE.Quaternion(), S = new THREE.Vector3(), P = new THREE.Vector3(), N = new THREE.Vector3();
  const mk = WORLD_MASK && WORLD_MASK.getContext('2d').getImageData(0, 0, WORLD_MASK.width, WORLD_MASK.height);
  const isLand = (lat, lon) => { if (!mk) return true; const x = Math.floor(((lon + 180) % 360 + 360) % 360 / 360 * mk.width), y = Math.min(mk.height - 1, Math.floor((90 - lat) / 180 * mk.height)); return mk.data[(y * mk.width + x) * 4] < 128; };
  const offRoute = (lat, m = 2.6) => Math.abs(lat - LAT) > m;                 // nothing on top of the race
  const rnd = (k) => hash('w3' + k);
  const place = (lat, lon, r, sx, sy, sz, spin) => { N.copy(toVec(lat, lon, 1)).normalize(); P.copy(N).multiplyScalar(r);
    Q.setFromUnitVectors(Yv, N); Qs.setFromAxisAngle(Yv, spin); Q.multiply(Qs); S.set(sx, sy, sz); return M4.compose(P, Q, S); };
  const all = [];
  // ⛰️ the big ranges, as low-poly toy mountains with snow on top
  const RANGES = [[3, [[62, -150], [61, -146]]], [3, [[60, -128], [55, -122], [50, -116], [45, -111], [40, -106], [36, -106]]],
    [2, [[30, -108], [26.5, -106], [23.5, -104.5]]], [2, [[27, -100.5], [24, -99.5]]], [2, [[16.8, -97], [16.2, -94]]], [2, [[15, -90], [13, -86.5], [10, -84]]],
    [4, [[8, -73], [4, -75.5], [0, -78], [-5, -79], [-10, -76.5], [-15, -72], [-20, -68], [-25, -68], [-30, -69.5], [-35, -70], [-40, -71.5], [-45, -72], [-50, -73]]],
    [1, [[35, -83], [38, -80], [41, -77], [44, -72]]], [3, [[45.5, 6.5], [46.5, 9], [47, 11.5], [47, 13.5]]], [2, [[42.7, -1], [42.6, 1.5]]],
    [2, [[31, -8], [32.5, -4], [34, 0]]], [3, [[43, 41], [42.5, 44.5], [41.5, 47.5]]], [2, [[35, 46], [32, 49], [29.5, 52]]],
    [5, [[35, 74], [32, 78], [29.5, 82], [28, 86], [27.8, 89], [27.5, 92], [28, 95]]], [3, [[42, 75], [43, 80], [43, 85]]], [3, [[38, 70], [37, 73]]],
    [2, [[65, 60], [60, 59.5], [55, 58.5]]], [2, [[13, 38], [10, 39], [7, 38.5]]], [2, [[-29, 29.5], [-31, 28]]], [2, [[68, 17], [64, 13], [61, 8.5]]],
    [2, [[-17, 145.5], [-23, 148], [-28, 152], [-33, 150], [-37, 148]]], [2, [[-43.5, 170.5], [-44.5, 168.5]]], [2, [[36.5, 137.5], [35.5, 138.5]]], [2, [[-6.5, 143], [-5, 140]]]];
  const mts = []; let k = 0;
  for (const [h, line] of RANGES) for (let i = 0; i < line.length - 1; i++) { const [a1, o1] = line[i], [a2, o2] = line[i + 1], n = Math.max(1, Math.round(Math.hypot(a2 - a1, o2 - o1) / (PHONE ? 2.2 : 1.5)));
    for (let j = 0; j < n; j++) { const t = j / n, la = a1 + (a2 - a1) * t + (rnd(k++) - 0.5) * 1.4, lo = o1 + (o2 - o1) * t + (rnd(k++) - 0.5) * 1.4;
      if (!offRoute(la) || !isLand(la, lo)) continue; mts.push([la, lo, h * (0.5 + rnd(k++) * 0.5)]); } }
  const VOLC = [[-3.07, 37.35], [35.36, 138.73], [37.75, 15], [46.85, -121.76], [-0.68, -78.44], [63.6, -19.6], [-39.3, -71.9]];
  const coneG = new THREE.ConeGeometry(1, 1, 6, 1); coneG.translate(0, 0.5, 0);
  const capG = new THREE.ConeGeometry(1, 1, 6, 1); capG.translate(0, 0.5, 0);
  const mtM = new THREE.InstancedMesh(coneG, toon(0xFFFFFF, { flatShading: true, emissive: 0x2A1A0E }), mts.length + VOLC.length), capM = new THREE.InstancedMesh(capG, toon(0xFFFFFF, { flatShading: true, emissive: 0x9AA6C0 }), mts.length);
  const inkM = new THREE.InstancedMesh(coneG, new THREE.MeshBasicMaterial({ color: 0x1A0A10, side: THREE.BackSide }), mts.length + VOLC.length);
  mts.forEach(([la, lo, h], i) => { const H = 0.16 + h * 0.07, W = H * (0.8 + rnd('w' + i) * 0.3), sp = rnd('s' + i) * 6.28;
    mtM.setMatrixAt(i, place(la, lo, R * 0.998, W, H, W, sp)); inkM.setMatrixAt(i, place(la, lo, R * 0.9975, W * 1.05, H * 1.03, W * 1.05, sp));
    capM.setMatrixAt(i, place(la, lo, R * 0.998 + H * 0.56, W * 0.47, H * 0.45, W * 0.47, sp)); });
  const lava = new THREE.InstancedMesh(capG, toon(0xFF5A1F, { emissive: 0xFF3D00, emissiveIntensity: 0.6 }), VOLC.length);
  VOLC.forEach(([la, lo], j) => { const i = mts.length + j, H = 0.42, sp = j; mtM.setMatrixAt(i, place(la, lo, R * 0.998, H * 0.85, H, H * 0.85, sp));
    inkM.setMatrixAt(i, place(la, lo, R * 0.9975, H * 0.9, H * 1.03, H * 0.9, sp)); lava.setMatrixAt(j, place(la, lo, R * 0.998 + H * 0.78, H * 0.2, H * 0.24, H * 0.2, sp)); });
  mtM.setColorAt(0, new THREE.Color(0xA8876A)); for (let i = 0; i < mts.length + VOLC.length; i++) mtM.setColorAt(i, new THREE.Color(i >= mts.length ? 0x8A706A : rnd('c' + i) < 0.5 ? 0xD9A877 : 0xC99668));
  all.push(inkM, mtM, capM, lava);
  // 🌲 forests: little pines and round trees where the big forests are
  const FOREST = [[-12, 3, -75, -48, 1.2], [-5, 5, 11, 28, 1], [50, 62, -125, -65, 0.9], [52, 64, 30, 135, 0.8], [32, 45, -92, -72, 0.8], [-5, 18, 95, 120, 0.8], [45, 56, 5, 32, 0.7], [-38, -28, 145, 153, 0.5], [6, 12, -12, 0, 0.5]];
  const trees = []; k = 0;
  for (const [a0, a1, o0, o1, d] of FOREST) { const n = Math.round((a1 - a0) * (o1 - o0) / 5 * d * (PHONE ? 0.45 : 1));
    for (let i = 0; i < n; i++) { const la = a0 + rnd(k++) * (a1 - a0), lo = o0 + rnd(k++) * (o1 - o0); if (offRoute(la, 2) && isLand(la, lo)) trees.push([la, lo, la > 45 ? 1 : 0]); } }
  const pineG = new THREE.ConeGeometry(1, 1, 5, 1); pineG.translate(0, 0.5, 0); const roundG = new THREE.IcosahedronGeometry(1, 0); roundG.translate(0, 1, 0);
  const pines = trees.filter((t) => t[2]), rounds = trees.filter((t) => !t[2]);
  const pineM = new THREE.InstancedMesh(pineG, toon(0x2FA866, { flatShading: true }), Math.max(1, pines.length)), roundM = new THREE.InstancedMesh(roundG, toon(0x3FAE4A, { flatShading: true }), Math.max(1, rounds.length));
  pines.forEach(([la, lo], i) => { const s = 0.07 + rnd('p' + i) * 0.035; pineM.setMatrixAt(i, place(la, lo, R * 0.999, s, s * 2.6, s, i)); });
  rounds.forEach(([la, lo], i) => { const s = 0.065 + rnd('r' + i) * 0.035; roundM.setMatrixAt(i, place(la, lo, R * 0.999, s, s * 0.9, s, i));
    roundM.setColorAt(i, new THREE.Color(rnd('g' + i) < 0.5 ? 0x3FAE4A : 0x58C454)); });
  pineM.count = pines.length; roundM.count = rounds.length; all.push(pineM, roundM);
  // ☁️ puffy cartoon clouds that drift slowly around the world (never over the route)
  const clouds = new THREE.Group(), puffs = []; k = 0;
  for (let c = 0; c < (PHONE ? 18 : 30); c++) { let la; do { la = -60 + rnd(k++) * 125; } while (!offRoute(la, 7)); const lo = -180 + rnd(k++) * 360, np = 3 + Math.floor(rnd(k++) * 3);
    for (let j = 0; j < np; j++) puffs.push([la + (rnd(k++) - 0.5) * 1.8, lo + (j - np / 2) * 1.4 + (rnd(k++) - 0.5) * 0.6, 0.3 + rnd(k++) * 0.25]); }
  const puffG = new THREE.IcosahedronGeometry(1, 2), puffM = new THREE.InstancedMesh(puffG, toon(0xFFFFFF, { emissive: 0xB8C2D8 }), puffs.length);
  const puffInk = new THREE.InstancedMesh(puffG, new THREE.MeshBasicMaterial({ color: 0x9FB6D8, side: THREE.BackSide }), puffs.length);
  puffs.forEach(([la, lo, s], i) => { puffM.setMatrixAt(i, place(la, lo, R * 1.05, s, s * 0.62, s, i)); puffInk.setMatrixAt(i, place(la, lo, R * 1.05, s * 1.08, s * 0.68, s * 1.08, i)); });
  clouds.add(puffInk, puffM); globe.add(clouds); puffM.onBeforeRender = () => { clouds.rotation.y = performance.now() * 0.0000035; };
  // 🌫️ the atmosphere: a soft blue glow around the edge of the world
  const atmo = new THREE.Mesh(new THREE.SphereGeometry(R * 1.11, 64, 32), new THREE.ShaderMaterial({ side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `#include <common>
#include <logdepthbuf_pars_vertex>
varying float vI; void main() { vec3 n = normalize(normalMatrix * normal); vI = pow(max(0.0, 0.78 - dot(n, vec3(0.0, 0.0, 1.0))), 3.0); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
#include <logdepthbuf_vertex>
}`, fragmentShader: `#include <logdepthbuf_pars_fragment>
varying float vI; void main() {
#include <logdepthbuf_fragment>
gl_FragColor = vec4(vec3(0.45, 0.78, 1.0) * vI, vI); }` }));
  scene.add(atmo);
  for (const m of all) { m.raycast = () => {}; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; globe.add(m); }
  puffM.raycast = puffInk.raycast = () => {};
  setInterval(() => { const alt = camera.position.length() - R, run = document.body.classList.contains('m-run');
    for (const m of all) m.visible = alt > 0.7 && !run; clouds.visible = alt > 4 && !run; atmo.visible = alt > 2; }, 250);
  window.__w3 = { mts: mts.length, trees: trees.length, puffs: puffs.length };
}
worldTexture().then((tex) => { globe.material.map = tex; globe.material.needsUpdate = true; { const L = document.getElementById('loading'); L.classList.add('done'); setTimeout(() => L.remove(), 900); }   // ⏳ the bar fills to 100% and fades
  if (WORLD_MASK) { // animated sea on every ocean: big swells you can see from space; the detailed patch adds finer waves up close
    const m = waterMat.clone(); const mt = new THREE.CanvasTexture(WORLD_MASK); mt.wrapS = THREE.RepeatWrapping;
    m.uniforms.uMask.value = mt; m.uniforms.uK.value = new THREE.Vector2(90, 45); m.uniforms.uNoise.value = 0; m.uniforms.uVig.value = 0;
    globalWater = new THREE.Mesh(new THREE.SphereGeometry(R * 1.00003, 192, 96), m); globalWater.renderOrder = 0.5; globe.add(globalWater); }
  if (MUNDO3D) { try { world3d(); } catch (e) { console.warn('mundo 3D', e); } try { worldDetail(); } catch (e) { console.warn('detalle', e); } }
  try { buildRoadside(); } catch (e) { console.warn('paisaje', e); }
  // open the page: the whole world (the race around the planet); the 🎬 buttons take you down to the runners
  // and the race already plays 📺 EN VIVO (sped up) without moving the camera
  setTimeout(() => { if (!live && !replay) startLive(false, true); }, 600);
  const go = window.LGV_GO && RUN.find((r) => r.user === window.LGV_GO);   // came from their personal link (DM): straight to their runner, running
  if (go) { try { localStorage.setItem('lgv_seen', '1'); } catch (e) {} document.body.classList.remove('intro');
    const down = (n) => { if (!live && n < 30) return setTimeout(() => down(n + 1), 300);
      select(go.user); setMode('run'); updateWatch(); setTimeout(awayReport, 5000); };
    setTimeout(() => down(0), 1500); }
  else if (location.hash === '#directo') { document.body.classList.remove('intro'); enterDirecto(); }   // 📺 straight to the track, no opening from space
  else startIntro(); });


// ================================================================ 🎉 PAQUETE 6: récords, diario, rival de la semana, amigos, álbum de viaje,
// caja sorpresa, votación del evento, mensajes en la pista y final del mes. (Lo que se guarda en el servidor necesita supabase/paquete6.sql)
{
  const DAYM = 1440, cdmx = (m) => new Date(m * 60000 - 6 * 3600e3);                    // CDMX = UTC-6
  const weekStart = (m = nowMin()) => { const d = cdmx(m), off = (d.getUTCDay() + 6) % 7; return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - off) / 60000 + 360; };
  const monthStart = (m = nowMin()) => { const d = cdmx(m); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 60000 + 360; };
  const monthEnd = (m = nowMin()) => { const d = cdmx(m); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) / 60000 + 360; };
  const MES = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];
  const K = (r, t) => { try { return r.segs || r.since ? kmAbs(r, t) : r.km || 0; } catch (e) { return 0; } };   // absolute km at minute t
  const between = (r, a, b) => Math.max(0, K(r, b) - K(r, a));
  const mine = () => me && RUN.find((x) => x.user === me);
  const real = () => RUN.filter((r) => !r.fant && !r.noche);
  const ls = (k, v) => { try { if (v === undefined) return JSON.parse(localStorage.getItem(k) || 'null'); localStorage.setItem(k, JSON.stringify(v)); } catch (e) { return null; } };
  const T = (s) => escH(String(s));
  // one panel for everything in this package
  const box = document.createElement('div'); box.id = 'p6'; box.className = 'pmodal';
  box.innerHTML = '<div class="box chip"><button class="px">✕</button><h2></h2><div class="p6b"></div></div>'; document.body.appendChild(box);
  box.querySelector('.px').onclick = () => (box.style.display = 'none'); box.onclick = (e) => { if (e.target === box) box.style.display = 'none'; };
  const panel = (title, html) => { box.querySelector('h2').innerHTML = title; const b = box.querySelector('.p6b'); b.innerHTML = html; box.style.display = 'grid'; return b; };
  const needMe = (what) => { if (!me) { toast(`🔎 Búscate arriba y verifica tu @ para ver ${what}`, 4500); return null; } const r = mine(); if (!r) { toast('Tu corredor aún no aparece: comenta en el último video', 4500); return null; } return r; };
  const goTo = (u) => { box.style.display = 'none'; try { stopTour(); } catch (e) {} select(u); };

  // ------------------------------------------------ 🏆 RÉCORDS DEL MUNDO (se anuncian cuando alguien rompe uno)
  const longestRun = (r) => { if (!r.segs) return 0; const n = nowMin(); let b = 0; for (const g of r.segs) if (g[2] !== 0) b = Math.max(b, Math.min(g[1], n) - g[0]); return b / 60; };
  function records() {
    const n = nowMin(), ws = weekStart(n), L = real(), best = (f) => { let w = null, v = -1; for (const r of L) { const x = f(r); if (x > v) { v = x; w = r; } } return w ? [w.user, v] : null; };
    return [['km', '🌍', 'Más km en toda la carrera', best((r) => K(r, n)), (v) => fmt(v) + ' km'],
      ['dia', '⚡', 'Más km en las últimas 24 h', best((r) => between(r, n - DAYM, n)), (v) => fmt(v) + ' km'],
      ['sem', '📅', 'Más km esta semana', best((r) => between(r, ws, n)), (v) => fmt(v) + ' km'],
      ['racha', '🔥', 'Más tiempo corriendo sin parar', best(longestRun), (v) => Math.floor(v) + ' h'],
      ['com', '💬', 'Más comentarios', best((r) => r.comments || 0), (v) => fmt(v)]].filter((x) => x[3]);
  }
  function checkRecords() { try {
    const R = records(), old = ls('lgv_rec') || {}, now = {};
    for (const [id, ic, t, [u]] of R) { now[id] = u; if (old[id] && old[id] !== u && id !== 'sem' && id !== 'dia') avisoToast(4, `${ic} ¡NUEVO RÉCORD! @${u}: ${t.toLowerCase()}`, 5000); }
    ls('lgv_rec', now); } catch (e) { console.error('récords', e); } }
  setTimeout(checkRecords, 20000); setInterval(checkRecords, 600000);
  function openRecords() {
    const R = records();
    panel('🏆 RÉCORDS DEL MUNDO', `<p class="small">Cuando alguien rompe un récord, sale anunciado en el juego.</p><div class="p6list">${R.map(([, ic, t, [u, v], f]) =>
      `<div class="p6row" data-u="${T(u)}"><i>${ic}</i><span>${T(t)}<small>@${T(u)}${u === me ? ' (¡tú!)' : ''}</small></span><b>${f(v)}</b></div>`).join('')}</div>`)
      .querySelectorAll('[data-u]').forEach((d) => (d.onclick = () => goTo(d.dataset.u)));
  }

  // ------------------------------------------------ 🎯 RIVAL DE LA SEMANA: el que iba justo delante de ti el lunes
  function rivalAt(r, ws) {
    const k = K(r, ws); let best = null, bk = Infinity, back = null, bb = -Infinity;
    for (const o of real()) { if (o === r || (o.segs && o.segs[0][0] > ws)) continue; const x = K(o, ws); if (x > k && x < bk) { bk = x; best = o; } if (x <= k && x > bb) { bb = x; back = o; } }
    return best || back;
  }
  function rivalInfo(r) {
    const n = nowMin(), ws = weekStart(n), rv = rivalAt(r, ws); if (!rv) return null;
    const a = between(r, ws, n), b = between(rv, ws, n), lw = ws - 7 * DAYM, prv = rivalAt(r, lw);
    const la = prv && between(r, lw, ws), lb = prv && between(prv, lw, ws), last = prv && la + lb > 1 ? { rv: prv, a: la, b: lb } : null;
    return { rv, a, b, left: ws + 7 * DAYM - n, last };
  }
  function openRival() {
    const r = needMe('tu rival'); if (!r) return; const I = rivalInfo(r);
    if (!I) { panel('🎯 TU RIVAL DE LA SEMANA', '<p>Aún no hay con quién compararte. ¡Vuelve el lunes!</p>'); return; }
    const d = I.a - I.b, won = I.last && I.last.a > I.last.b, claimed = ls('lgv_rival_' + weekStart());
    const b = panel('🎯 TU RIVAL DE LA SEMANA', `<p class="small">Cada lunes el juego te pone de rival a quien iba justo delante de ti. Gana quien haga más km en la semana.</p>
      <div class="p6vs"><div><b>@${T(me)}</b><span>${fmt(I.a)} km</span></div><i>VS</i><div data-u="${T(I.rv.user)}"><b>@${T(I.rv.user)}</b><span>${fmt(I.b)} km</span></div></div>
      <p class="p6big">${d >= 0 ? `🟢 Le ganas por <b>${fmt(d)} km</b>` : `🔴 Te gana por <b>${fmt(-d)} km</b>`}</p>
      <p class="small">⏳ Quedan ${fmtLeft(I.left)} · si le ganas, el lunes reclamas <b>1 hora a 60 km/h</b></p>
      ${I.last ? `<p class="small">Semana pasada contra @${T(I.last.rv.user)}: ${fmt(I.last.a)} km vs ${fmt(I.last.b)} km · ${won ? '🏆 ¡ganaste!' : 'perdiste'}</p>` : ''}
      ${won && !claimed ? '<button class="ebtn big" id="rvClaim">🎁 RECLAMAR 1 HORA A 60 KM/H</button>' : ''}`);
    b.querySelector('[data-u]').onclick = () => goTo(I.rv.user);
    const c = b.querySelector('#rvClaim'); if (c) c.onclick = async () => { if (!token) return toast('Verifica tu @ primero', 4000);
      try { await rpc('lgv_rival_claim', { p_token: token, p_rival: I.last.rv.user }); ls('lgv_rival_' + weekStart(), 1); toast('🎯 ¡Premio! 1 hora a 60 km/h', 4500); c.remove(); }
      catch (e) { if (/reclamaste/.test(e.message || '')) { ls('lgv_rival_' + weekStart(), 1); c.remove(); } toast('🎯 ' + soon(e, 'El premio del rival'), 4500); } };
  }
  setTimeout(() => { try { const r = mine(); if (!r) return; const k = 'lgv_rival_seen_' + weekStart(); if (ls(k)) return; const I = rivalInfo(r); if (!I) return; ls(k, 1);
    avisoToast(4, `🎯 Tu rival de esta semana: @${I.rv.user}. Hazle más km antes del lunes (MÁS → Tu rival)`, 6500); } catch (e) {} }, 30000);

  // ------------------------------------------------ 📔 DIARIO DE TU CORREDOR (con imagen para historias)
  function diary(r) {
    const n = nowMin(), ws = weekStart(n), a = K(r, ws), b = K(r, n), placesN = (k) => Math.floor(k / LAP) * PLACES.length + PLACES.filter((q) => q[0] <= k % LAP).length;
    const crossed = []; for (let i = placesN(a); i < placesN(b); i++) crossed.push(PLACES[i % PLACES.length][1]);
    let up = 0, down = 0; for (const o of real()) { if (o === r) continue; const oa = K(o, ws), ob = K(o, n); if (oa > a && ob < b) up++; else if (oa < a && ob > b) down++; }
    const runMin = r.segs ? r.segs.reduce((s, g) => s + (g[2] === 0 ? 0 : Math.max(0, Math.min(g[1], n) - Math.max(g[0], ws))), 0) : 0;
    return { km: b - a, crossed, up, down, hrs: runMin / 60 };
  }
  const fitTxt = (x, s, px, py, size, fill, st, max = 980) => { x.font = `900 ${size}px "Arial Black", sans-serif`; while (x.measureText(s).width > max && size > 22) { size -= 2; x.font = `900 ${size}px "Arial Black", sans-serif`; }
    x.textAlign = 'center'; x.textBaseline = 'middle'; x.lineJoin = 'round'; if (st) { x.lineWidth = st; x.strokeStyle = '#1A0A10'; x.strokeText(s, px, py); } x.fillStyle = fill; x.fillText(s, px, py); };
  function diaryCard(r, D) {
    const W = 1080, H = 1920, c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'), INK = '#1A0A10';
    const bg = x.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#0E3B6E'); bg.addColorStop(1, '#3FA0E8'); x.fillStyle = bg; x.fillRect(0, 0, W, H);
    fitTxt(x, 'MI SEMANA EN', 540, 120, 60, '#FFD23F', 12); fitTxt(x, 'LA GRAN VUELTA', 540, 205, 96, '#FFFFFF', 20);
    try { const { c: s3 } = snap3d([r], false); x.drawImage(s3, 190, 250, 700, 700); } catch (e) {}
    const rows = [['🏃', `${fmt(D.km)} KM CORRIDOS`], ['⏱️', `${Math.floor(D.hrs)} HORAS CORRIENDO`], ['📍', D.crossed.length ? `PASÉ POR ${D.crossed.length} LUGARES` : 'SIGO EN CAMINO'],
      ['🔥', `REBASÉ A ${D.up}`], ['😤', `ME REBASARON ${D.down}`]];
    rows.forEach(([ic, s], i) => { const y = 1010 + i * 118; x.fillStyle = 'rgba(255,255,255,.95)'; x.beginPath(); x.roundRect(90, y - 50, 900, 100, 30); x.fill(); x.lineWidth = 8; x.strokeStyle = INK; x.stroke();
      x.font = '60px sans-serif'; x.textAlign = 'left'; x.textBaseline = 'middle'; x.fillStyle = INK; x.fillText(ic, 120, y + 4); fitTxt(x, s, 580, y, 52, INK, 0, 740); });
    if (D.crossed.length) fitTxt(x, D.crossed.slice(-4).join(' · '), 540, 1640, 36, '#FFFFFF', 8);
    fitTxt(x, '@' + r.user, 540, 1730, 64, '#FFD23F', 12); fitTxt(x, '¡CORRE CONMIGO EN LAGRANVUELTA.COM!', 540, 1840, 44, '#FFFFFF', 9);
    return c;
  }
  function openDiary(user) {
    const r = user ? RUN.find((x) => x.user === user) : needMe('tu diario'); if (!r) return; const D = diary(r);
    const b = panel('📔 DIARIO DE ' + (r.user === me ? 'TU CORREDOR' : '@' + T(r.user)), `<p class="small">Desde el lunes:</p><div class="p6list">
      <div class="p6row"><i>🏃</i><span>Km corridos</span><b>${fmt(D.km)}</b></div><div class="p6row"><i>⏱️</i><span>Horas corriendo</span><b>${Math.floor(D.hrs)}</b></div>
      <div class="p6row"><i>📍</i><span>Lugares por los que pasó<small>${T(D.crossed.slice(-6).join(' · ') || 'todavía ninguno esta semana')}</small></span><b>${D.crossed.length}</b></div>
      <div class="p6row"><i>🔥</i><span>Rebasó a</span><b>${D.up}</b></div><div class="p6row"><i>😤</i><span>Lo rebasaron</span><b>${D.down}</b></div></div>
      <button class="ebtn big" id="dyShare">📸 IMAGEN PARA MI HISTORIA</button>`);
    b.querySelector('#dyShare').onclick = () => { try { diaryCard(r, D).toBlob((bl) => { if (!bl) return; PH.blob = bl; PH.name = `mi-semana-${r.user}.png`; PH.text = `Mi semana en La Gran Vuelta: ${fmt(D.km)} km 🏃 lagranvuelta.com @${ACC}`;
      const im = document.getElementById('photoImg'); if (im.src) URL.revokeObjectURL(im.src); im.src = URL.createObjectURL(bl); document.getElementById('photoTxt').innerHTML = 'Súbela a tu historia y etiqueta a <b>@lagranvuelta_</b>';
      box.style.display = 'none'; document.getElementById('photo').style.display = 'grid'; }, 'image/png'); } catch (e) { toast('📸 No se pudo hacer la imagen'); } };
  }

  // ------------------------------------------------ ⭐ AMIGOS: sigue a quien quieras y ve cuánto le llevas
  const friends = () => (ls('lgv_friends') || []).filter((u) => RUN.some((r) => r.user === u));
  const friendTags = new Map();
  function paintFriends() { const F = new Set(friends());
    for (const [u, o] of friendTags) if (!F.has(u)) { o.parent && o.parent.remove(o); o.element.remove(); friendTags.delete(u); }
    for (const u of F) { if (friendTags.has(u)) continue; const g = runners.find((x) => x.userData.r.user === u); if (!g) continue;
      const d = document.createElement('div'); d.className = 'lbl friendTag'; d.textContent = '⭐ @' + u; const o = new CSS2DObject(d); o.position.set(0, 4.2, 0); g.add(o); friendTags.set(u, o); } }
  setTimeout(paintFriends, 3000);
  function openFriends() {
    const r = mine(), n = nowMin(), me0 = r ? K(r, n) : null, F = friends();
    const b = panel('⭐ MIS AMIGOS', `<p class="small">Sigue a tus amigos: salen con ⭐ en el mapa y ves cuánto les llevas.</p>
      <div class="p6add"><input id="frQ" placeholder="@usuario de tu amigo" autocomplete="off" autocapitalize="off"><button class="ebtn" id="frAdd">⭐ SEGUIR</button></div><div id="frSug" class="p6sug"></div>
      <div class="p6list">${F.length ? F.map((u) => { const o = RUN.find((x) => x.user === u), k = K(o, n), d = me0 == null ? null : me0 - k;
        return `<div class="p6row" data-u="${T(u)}"><i>⭐</i><span>@${T(u)}<small>#${o.pos} · ${fmt(k)} km</small></span><b class="${d == null ? '' : d >= 0 ? 'up' : 'dn'}">${d == null ? '' : d >= 0 ? `le llevas ${fmt(d)} km` : `te lleva ${fmt(-d)} km`}</b><button class="p6x" data-x="${T(u)}">✕</button></div>`; }).join('')
        : '<p class="small">Aún no sigues a nadie.</p>'}</div>`);
    const q = b.querySelector('#frQ'), sg = b.querySelector('#frSug'), add = (u) => { const L = ls('lgv_friends') || []; if (!L.includes(u) && u !== me) { L.push(u); ls('lgv_friends', L.slice(-30)); } paintFriends(); openFriends(); };
    q.oninput = () => { const s = q.value.trim().toLowerCase().replace(/^@/, ''); sg.innerHTML = s.length < 2 ? '' : RUN.filter((x) => x.user.toLowerCase().includes(s)).slice(0, 5).map((x) => `<button data-a="${T(x.user)}">@${T(x.user)}</button>`).join('');
      sg.querySelectorAll('[data-a]').forEach((z) => (z.onclick = () => add(z.dataset.a))); };
    b.querySelector('#frAdd').onclick = () => { const s = q.value.trim().toLowerCase().replace(/^@/, ''); if (!s) return; const o = RUN.find((x) => x.user.toLowerCase() === s) || RUN.find((x) => x.user.toLowerCase().includes(s)); if (o) add(o.user); else toast('No encontré ese @ en la carrera', 3500); };
    b.querySelectorAll('[data-x]').forEach((z) => (z.onclick = (e) => { e.stopPropagation(); ls('lgv_friends', (ls('lgv_friends') || []).filter((u) => u !== z.dataset.x)); paintFriends(); openFriends(); }));
    b.querySelectorAll('.p6row[data-u]').forEach((z) => (z.onclick = () => goTo(z.dataset.u)));
  }

  // ------------------------------------------------ 📸 ÁLBUM DE VIAJE: una postal en cada lugar por el que pasas
  const PIC = { 'CDMX': '🌮', 'VERACRUZ': '⚓', 'MÉRIDA': '🛕', 'LA HABANA': '🚗', 'OCÉANO ATLÁNTICO': '🐋', 'HAITÍ': '🌴', 'PUERTO RICO': '🏖️', 'CABO VERDE': '🏝️', 'MAURITANIA': '🐪', 'TOMBUCTÚ': '🕌',
    'JARTUM': '🏜️', 'MAR ROJO': '🐠', 'ARABIA': '🏜️', 'OMÁN': '🏰', 'MAR ARÁBIGO': '⛵', 'MUMBAI': '🕌', 'BAHÍA DE BENGALA': '🐅', 'MYANMAR': '🛕', 'LAOS': '🐘', 'MAR DE CHINA': '🐉', 'FILIPINAS': '🥥',
    'OCÉANO PACÍFICO': '🐬', 'ISLAS MARIANAS': '🌺', 'ISLA WAKE': '✈️', 'ATOLÓN JOHNSTON': '🐢', 'HAWÁI': '🌋', 'REVILLAGIGEDO': '🦈', 'PUERTO VALLARTA': '🌅' };
  const SKY = [['#FF9A5A', '#FFD27A'], ['#3FA0E8', '#BDE6FF'], ['#7B3FD1', '#F27A9A'], ['#0E8F7A', '#9AE6B4']];
  function whenAt(r, km) { if (!r.segs) return null; let lo = r.segs[0][0], hi = nowMin(); if (K(r, hi) < km) return null; for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (K(r, m) < km) lo = m; else hi = m; } return hi; }
  function album(r) { const k = K(r, nowMin()), out = []; for (let lap = 0; lap <= Math.floor(k / LAP); lap++) for (const [pk, name] of PLACES) { const at = lap * LAP + pk; if (at <= k) out.push({ name, km: at, lap }); } return out; }
  function postcard(r, p) {
    const W = 1080, H = 1920, c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'), INK = '#1A0A10', sk = SKY[Math.floor(hash(p.name) * SKY.length)];
    const bg = x.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, sk[0]); bg.addColorStop(1, sk[1]); x.fillStyle = bg; x.fillRect(0, 0, W, H);
    x.fillStyle = 'rgba(255,255,255,.25)'; for (let i = 0; i < 8; i++) { x.beginPath(); x.arc((i * 290) % W, 380 + (i % 3) * 120, 90 + (i % 2) * 40, 0, 7); x.fill(); }
    x.font = '480px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = INK; x.fillText(PIC[p.name] || '📍', 540, 700);
    x.fillStyle = '#7CC86A'; x.beginPath(); x.ellipse(540, 1520, 760, 260, 0, 0, 7); x.fill(); x.lineWidth = 12; x.strokeStyle = INK; x.stroke();
    try { const { c: s3 } = snap3d([r], false); x.drawImage(s3, 230, 860, 620, 620); } catch (e) {}
    fitTxt(x, 'SALUDOS DESDE', 540, 150, 64, '#FFFFFF', 13); fitTxt(x, p.name, 540, 255, 110, '#FFD23F', 22);
    const w = whenAt(r, p.km); fitTxt(x, `@${r.user} · KM ${fmt(p.km)}${w ? ' · ' + new Date(w * 60000).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' }) : ''}`, 540, 1720, 46, '#FFFFFF', 10);
    fitTxt(x, 'LAGRANVUELTA.COM', 540, 1830, 50, '#FFFFFF', 10); return c;
  }
  function openAlbum() {
    const r = needMe('tu álbum'); if (!r) return; const A = album(r), all = PLACES.length, got = new Set(A.map((p) => p.name));
    const b = panel('📸 MI ÁLBUM DE VIAJE', `<p class="small">Cada lugar por el que pasa tu corredor te deja una postal. Llevas <b>${got.size} de ${all}</b>. Toca una para compartirla.</p>
      <div class="p6grid">${PLACES.map(([, name]) => { const p = [...A].reverse().find((q) => q.name === name);
        return `<button ${p ? `data-p="${p.km}"` : 'disabled'}><i>${p ? PIC[name] || '📍' : '🔒'}</i><small>${T(name)}</small></button>`; }).join('')}</div>`);
    b.querySelectorAll('[data-p]').forEach((z) => (z.onclick = () => { const p = A.find((q) => String(q.km) === z.dataset.p); try { postcard(r, p).toBlob((bl) => { if (!bl) return; PH.blob = bl; PH.name = `postal-${p.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`;
      PH.text = `📸 Saludos desde ${p.name} en La Gran Vuelta 🏃 lagranvuelta.com @${ACC}`; const im = document.getElementById('photoImg'); if (im.src) URL.revokeObjectURL(im.src); im.src = URL.createObjectURL(bl);
      document.getElementById('photoTxt').innerHTML = 'Tu postal: súbela a tu historia y etiqueta a <b>@lagranvuelta_</b>'; box.style.display = 'none'; document.getElementById('photo').style.display = 'grid'; }, 'image/png'); } catch (e) { toast('📸 No se pudo hacer la postal'); } }));
  }
  setInterval(() => { try { const r = mine(); if (!r) return; const A = album(r), k = 'lgv_album_n_' + me, n0 = ls(k); ls(k, A.length);
    if (n0 != null && A.length > n0) avisoToast(3, `📸 ¡Llegaste a ${A[A.length - 1].name}! Tienes una postal nueva (MÁS → Álbum de viaje)`, 6000); } catch (e) {} }, 60000);

  // ------------------------------------------------ 🎁 CAJA SORPRESA: cada comentario nuevo te deja abrir una (máx. 3 al día)
  const boxChip = document.createElement('button'); boxChip.id = 'boxChip'; boxChip.className = 'chip'; boxChip.textContent = '🎁 ¡CAJA SORPRESA!'; boxChip.style.display = 'none'; document.body.appendChild(boxChip);
  function boxCheck() { try { const r = mine(); if (!r || !token) { boxChip.style.display = 'none'; return; } const k = 'lgv_box_c_' + me, c0 = ls(k), c = r.comments || 0, rk = 'lgv_box_ready_' + me;
    if (c0 == null) { ls(k, c); return; } if (c > c0) { ls(rk, Math.min(3, (ls(rk) || 0) + (c - c0))); ls(k, c); }
    boxChip.style.display = (ls(rk) || 0) > 0 ? 'block' : 'none'; } catch (e) {} }
  setTimeout(boxCheck, 8000); setInterval(boxCheck, 30000);
  boxChip.onclick = async () => {
    const b = panel('🎁 CAJA SORPRESA', '<div class="p6gift">🎁</div><p>Abriendo…</p>'), rk = 'lgv_box_ready_' + me;
    try { const j = await rpc('lgv_box', { p_token: token }); ls(rk, Math.max(0, (ls(rk) || 1) - 1)); boxCheck();
      const pz = j && j.prize, txt = pz === 'nada' ? '😅 Esta vez venía vacía… ¡comenta otra vez y abre otra!' : pz === 'lata' ? '🥫 ¡Una LATA! Úsala cuando quieras para correr a 60 km/h' : `⚡ ¡${T(pz)} a 60 km/h! Ya empezó`;
      b.innerHTML = `<div class="p6gift open">${pz === 'nada' ? '📦' : pz === 'lata' ? '🥫' : '⚡'}</div><p class="p6big">${txt}</p>`; try { SND.ui.gold(); } catch (e) {} }
    catch (e) { if (/3 cajas/.test(e.message || '')) { ls(rk, 0); boxCheck(); } b.innerHTML = `<p class="p6big">🎁 ${T(soon(e, 'La caja sorpresa'))}</p>`; } };

  // ------------------------------------------------ 🗳️ VOTACIÓN: qué evento se juega el domingo
  const EV = [['lluvia', '🌧️', 'Lluvia de turbos', 'Más horas de TURBO durante el día'], ['noche', '🌙', 'Carrera nocturna', 'Una carrera especial de noche'], ['corta', '🏁', 'Ruta corta', 'Una mini carrera en una ruta corta']];
  async function openVote() {
    const b = panel('🗳️ VOTA EL EVENTO DEL DOMINGO', '<p>Cargando…</p>'); let j = null;
    try { j = await rpc('lgv_event_votes', { p_token: token || null }); } catch (e) { b.innerHTML = `<p>🗳️ ${T(soon(e, 'La votación'))}</p>`; return; }
    const V = (j && j.votes) || {}, tot = Object.values(V).reduce((a, x) => a + x, 0), last = j && j.last && EV.find((e) => e[0] === j.last);
    b.innerHTML = `<p class="small">Cada semana la comunidad elige. Un voto por persona (lo puedes cambiar hasta el domingo).</p>${last ? `<p class="small">La semana pasada ganó: <b>${last[1]} ${last[2]}</b></p>` : ''}
      <div class="p6list">${EV.map(([id, ic, t, sub]) => { const n = V[id] || 0, pc = tot ? Math.round(n / tot * 100) : 0;
        return `<button class="p6row p6vote ${j && j.mine === id ? 'on' : ''}" data-v="${id}"><i>${ic}</i><span>${t}<small>${sub}</small><em style="width:${pc}%"></em></span><b>${pc}%</b></button>`; }).join('')}</div><p class="small">${fmt(tot)} votos</p>`;
    b.querySelectorAll('[data-v]').forEach((z) => (z.onclick = async () => { if (!me || !token) return toast('🔎 Verifica tu @ para votar', 4000);
      try { await rpc('lgv_vote_event', { p_token: token, p_opt: z.dataset.v }); toast('🗳️ ¡Voto guardado!', 2500); openVote(); } catch (e) { toast('🗳️ ' + soon(e, 'Votar'), 4000); } }));
  }

  // ------------------------------------------------ 💬 MENSAJES EN LA PISTA: pintados donde iba tu corredor, los ven los que pasan
  let MSGS = [], msgObjs = [];
  async function loadMsgs() { try { const j = await rpc('lgv_msgs', {}); if (Array.isArray(j)) { MSGS = j; paintMsgs(); } } catch (e) {} }
  function paintMsgs() {
    msgObjs.forEach((o) => { o.parent && o.parent.remove(o); o.element.remove(); }); msgObjs = [];
    for (const m of MSGS.slice(0, 120)) { const lon = lonOf(+m.km), d = document.createElement('div'); d.className = 'lbl trackMsg'; d.innerHTML = `💬 ${T(m.t)}<small>@${T(m.u)}</small>`;
      const o = new CSS2DObject(d); o.position.copy(toVec(LAT + 0.12, lon, roadTop(lon) * 1.0002)); o.visible = false; globe.add(o); msgObjs.push(o); } }
  setInterval(() => { if (!msgObjs.length) return; const alt = camera.position.length() - R, P = controls.target.lengthSq() > 1 ? controls.target : camera.position;
    for (const o of msgObjs) o.visible = alt < 0.9 && !document.body.classList.contains('directo') && o.position.distanceTo(P) < Math.max(0.25, alt * 1.6); }, 500);
  setTimeout(loadMsgs, 6000); setInterval(loadMsgs, 300000);
  function openMsg() {
    const r = needMe('los mensajes'); if (!r) return; const place = placeAt(kmNow(r));
    const b = panel('💬 MENSAJE EN LA PISTA', `<p class="small">Se pinta en la pista justo donde va tu corredor (cerca de <b>${T(place)}</b>) y lo ven todos los que pasen por ahí. Uno por persona, dura 7 días.</p>
      <div class="p6add"><input id="msgT" maxlength="28" placeholder="¡Vamos México! 🇲🇽"><button class="ebtn" id="msgGo">🖌️ PINTAR</button></div>
      <p class="small">${MSGS.length} mensajes en la pista</p>`);
    b.querySelector('#msgGo').onclick = async () => { if (!token) return toast('🔎 Verifica tu @ primero', 4000); const t = b.querySelector('#msgT').value.trim();
      try { await rpc('lgv_msg_set', { p_token: token, p_km: Math.round(kmNow(r) * 1000) / 1000, p_text: t }); toast('🖌️ ¡Pintado en la pista!', 3500); box.style.display = 'none'; loadMsgs(); }
      catch (e) { toast('💬 ' + soon(e, 'Los mensajes en la pista'), 4500); } };
  }

  // ------------------------------------------------ 🏁 FINAL DEL MES: tabla del mes, cuenta atrás y foto del podio
  function monthTable() { const n = nowMin(), a = monthStart(n); return real().map((r) => [r.user, between(r, a, n)]).filter((x) => x[1] > 0).sort((p, q) => q[1] - p[1]); }
  function openMonth() {
    const n = nowMin(), L = monthTable(), mi = L.findIndex((x) => x[0] === me), mes = MES[cdmx(n).getUTCMonth()];
    const b = panel(`🏁 GRAN FINAL DE ${mes}`, `<p class="small">Cada mes se reinicia esta tabla: cuentan solo los km del mes, así que cualquiera puede ganar. El podio se lleva su foto de campeones.</p>
      <p class="p6big">⏳ Termina en ${fmtLeft(monthEnd(n) - n)}</p>
      <div class="p6list">${L.slice(0, 10).map(([u, k], i) => `<div class="p6row" data-u="${T(u)}"><i>${MEDAL[i] || '#' + (i + 1)}</i><span>@${T(u)}${u === me ? ' (tú)' : ''}</span><b>${fmt(k)} km</b></div>`).join('')}
      ${mi >= 10 ? `<div class="p6row me"><i>#${mi + 1}</i><span>@${T(me)} (tú)</span><b>${fmt(L[mi][1])} km</b></div>` : ''}</div>
      <button class="ebtn big" id="moPod">📸 FOTO DEL PODIO</button>`);
    b.querySelectorAll('[data-u]').forEach((z) => (z.onclick = () => goTo(z.dataset.u)));
    b.querySelector('#moPod').onclick = () => { const top = L.slice(0, 3); if (!top.length) return; box.style.display = 'none';
      showPhoto('podio', [0, 1, 2].map((i) => (top[i] ? ghostR(top[i][0]) : null)), `🏁 PODIO DE ${mes}`, 'LOS QUE MÁS CORRIERON EL MES', top.map(([u, k], i) => `${MEDAL[i]} @${u} · ${fmt(k)} km`),
        `🏁 Podio de ${mes.toLowerCase()} en La Gran Vuelta: ${top.map(([u], i) => `${MEDAL[i]} @${u}`).join(' ')} · lagranvuelta.com @${ACC}`, `podio-${mes.toLowerCase()}.png`); };
  }
  setTimeout(() => { try { const n = nowMin(), left = monthEnd(n) - n, k = 'lgv_month_' + monthStart(n); if (left < 3 * DAYM && !ls(k)) { ls(k, 1); avisoToast(4, `🏁 ¡Faltan ${fmtLeft(left)} para la gran final del mes! Mira el podio (MÁS → Final del mes)`, 6500); } } catch (e) {} }, 40000);

  // ------------------------------------------------ everything in 🎉 MÁS
  window.__more = [...(window.__more || []),
    ['rival', '🎯', 'Tu rival de la semana', 'Gánale en km y llévate 1 hora a 60 km/h'], ['diary', '📔', 'Diario de tu corredor', 'Tu semana: km, lugares, rebases'],
    ['album', '📸', 'Álbum de viaje', 'Una postal en cada lugar por el que pasas'], ['friends', '⭐', 'Mis amigos', 'Síguelos en el mapa y mira cuánto les llevas'],
    ['records', '🏆', 'Récords del mundo', 'Los mejores en km, rachas y comentarios'], ['month', '🏁', 'Final del mes', 'La tabla del mes y su podio'],
    ['vote', '🗳️', 'Vota el evento del domingo', 'Lluvia de turbos, carrera nocturna o ruta corta'], ['msg', '💬', 'Mensaje en la pista', 'Píntalo donde va tu corredor']];
  const prevGo = window.__hubGo, GO = { rival: openRival, diary: () => openDiary(), album: openAlbum, friends: openFriends, records: openRecords, month: openMonth, vote: openVote, msg: openMsg };
  window.__hubGo = (id) => (GO[id] ? GO[id]() : prevGo && prevGo(id));
  window.__p6 = { records, monthTable, diary: (u) => diary(RUN.find((x) => x.user === u)), album: (u) => album(RUN.find((x) => x.user === u)), open: (id) => GO[id] && GO[id](), rival: (u) => { const I = rivalInfo(RUN.find((x) => x.user === u)); return I && [I.rv.user, I.a, I.b]; } };
}

// ---------------------------------------------------------------- 🏁 CARRERA DEL DÍA
// Everyone runs the same 45 s stretch of the day (same obstacles) against the recordings of today's 7 best.
// The server counts the metres from your recording and keeps your best run of the day; you can play as many times as you want.
const raceM = (g) => { let d = 0; for (let i = 3; i < (g || '').length; i += 2) d += (parseInt(g[i], 36) || 0) * 0.1; return Math.round(d * 10) / 10; };
const MEDAL3 = ['🥇', '🥈', '🥉'];
async function raceEnd(r, G, close, REC) {
  const end = document.getElementById('tramoEnd'), m = raceM(G.rec), pl = G.place1 || 1, of = G.of || 1;
  end.style.display = 'grid'; end.innerHTML = `<div class="te"><div class="tt">🏁 ¡META!</div><p>Guardando tu carrera…</p></div>`;
  let res = null, err = '';
  if (me && token && r.user === me) { try { res = await rpc('lgv_race_submit', { p_token: token, p_ghost: G.rec }); } catch (e) { err = /schema cache/.test(e.message) ? 'La tabla del día se activa muy pronto' : e.message; } }
  else err = 'Verifica tu @ para entrar a la tabla del día';
  const big = pl <= 3 ? `${MEDAL3[pl - 1]} ${pl}º lugar` : `${pl}º de ${of}`;
  end.innerHTML = `<div class="te"><div class="tt">🏁 ¡META!</div>
    <div class="tb">${big}</div><p>en esta carrera · <b>${fmt(Math.round(m))} m</b> en 45 s</p>
    ${res ? `<p class="ts"><b>${res.new ? (res.rank <= 3 ? `${MEDAL3[res.rank - 1]} ¡Vas ${res.rank}º de hoy!` : `🏆 Vas ${res.rank}º de ${res.n} hoy`) : `Tu mejor de hoy sigue en ${fmt(Math.round(res.best))} m (${res.rank}º de ${res.n})`}</b></p>` : `<p class="ts">😕 ${escH(err || 'No se pudo guardar')}</p>`}
    <p class="ts">${G.hits ? `😣 Tropezaste ${G.hits} ${G.hits === 1 ? 'vez' : 'veces'}` : '🏆 ¡Sin tropezar!'} · 🔥 mejor combo: ${G.best}</p>
    ${G.bossOn ? `<p class="ts">${G.bossOk ? '🐕‍🦺 ¡Le ganaste al jefe del día!' : '🐕‍🦺 El jefe del día te ganó esta vez'}</p>` : ''}
    ${G.duelU ? `<p class="ts"><b>${m > G.duelD ? `⚔️ ¡Le ganaste a @${escH(G.duelU)}! (${fmt(Math.round(G.duelD))} m)` : `⚔️ @${escH(G.duelU)} te ganó por ${fmt(Math.round(G.duelD - m))} m`}</b></p>` : ''}
    ${G.circ ? `<p class="ts">${G.circ.n}${G.bestLap ? ` · ⏱️ mejor vuelta <b>${G.bestLap.toFixed(1)} s</b>${circLaps()[G.circ.id] && circLaps()[G.circ.id] < G.bestLap ? ` (tu récord: ${circLaps()[G.circ.id].toFixed(1)} s)` : ' 🏆 ¡récord!'}` : ''}${G.reb ? ` · 🏃 ${G.reb} rebase${G.reb === 1 ? '' : 's'}` : ''}</p>` : ''}
    <div class="rRetos">${retosHtml(retosDone())}</div><div class="rRacha"></div>
    <div class="rTor">${torneoRaceLine()}</div>
    <button id="rAgain" class="ebtn big">🔁 CORRER OTRA VEZ</button>
    <div style="display:flex;gap:6px;justify-content:center;flex-wrap:wrap"><button id="rTable" class="ebtn">🏆 TABLA DE HOY</button><button id="rShare" class="ebtn">📸 PRESUMIR</button>${REC ? '<button id="rVid" class="ebtn" disabled>🎬 VIDEO…</button>' : ''}<button id="rDuel" class="ebtn">⚔️ RETAR</button><button id="rMini" class="ebtn">🏃 SPRINT FINAL</button></div>
    <button id="rBack" class="ebtn">VOLVER A LA CARRERA</button></div>`;
  try { SND.cheer(); } catch (e) {}
  document.getElementById('rAgain').onclick = () => { close(); runTramo(r, 'race', 0); };
  document.getElementById('rTable').onclick = () => { close(); openRace(); };
  document.getElementById('rBack').onclick = () => { close(); select(r.user); };
  if (res && typeof TORNEO !== 'undefined' && TORNEO && tPhase() === 'juego' && TORNEO.me_in) loadTorneo().then(() => { const el = end.querySelector('.rTor'); if (el) el.innerHTML = torneoRaceLine(); });
  end.querySelectorAll('[data-tor]').forEach((x) => (x.onclick = () => { close(); openComm('torneo'); }));
  document.getElementById('rShare').onclick = () => raceShare(r, res ? res.best : m, res && res.rank, res && res.n);
  // 🎬 the video of this run (and kept on this phone if it is your best of today)
  document.getElementById('rDuel').onclick = () => raceDuelShare(res ? res.best : m);
  document.getElementById('rMini').onclick = () => { close(); miniOpen(); };
  { const was = circUnlocked().map((c) => c.id), P = progGet(); P.races = (P.races || 0) + 1; P.best = Math.max(P.best || 0, res ? res.best : m); P.jefe = (P.jefe || 0) + (G.bossOk ? 1 : 0); P.reb = (P.reb || 0) + (G.reb || 0);
    if (G.duelU && m > G.duelD) P.duel = (P.duel || 0) + 1; if (RACHA_C && RACHA_C.streak) P.racha = Math.max(P.racha || 0, RACHA_C.streak); progSet(P);
    if (G.circ && G.bestLap) { const L = circLaps(); if (!L[G.circ.id] || G.bestLap < L[G.circ.id]) { L[G.circ.id] = G.bestLap; try { localStorage.setItem('lgv_laps', JSON.stringify(L)); } catch (e) {} } }
    circUnlocked().filter((c) => !was.includes(c.id)).forEach((c, i) => setTimeout(() => toast(`🔓 ¡Desbloqueaste un circuito nuevo: ${c.n}!`, 5000), 1500 + i * 5200));
    badgeCheck(); }
  const vb = document.getElementById('rVid');
  if (vb) { const ok = () => { vb.disabled = false; vb.textContent = '🎬 VIDEO'; vb.onclick = () => shareFile(REC.blob, 'carrera-del-dia.' + REC.ext, `🏁 Hice ${fmt(Math.round(m))} m en la CARRERA DEL DÍA de La Gran Vuelta. ¿Me ganas? https://lagranvuelta.com @lagranvuelta_`);
      if (res && res.new) bestVidSave({ day: raceDayKey(), m, blob: REC.blob, ext: REC.ext }); };
    if (REC.blob) ok(); else REC.ready = ok; }
  if (res) { // ✅ today's challenges (+15 min each, once a day) and 🔥 the race streak
    const got = [];
    if (!G.hits) got.push('limpio'); if (G.best >= 10) got.push('combo'); if ((res.best || m) >= RETO_META) got.push('meta'); if ((G.reb || 0) >= 5) got.push('rebase');
    const done = retosDone(), fresh = got.filter((k) => !done.includes(k));
    for (const k of fresh) { try { const j = await rpc('lgv_reto_claim', { p_token: token, p_k: k }, true); if (j && j.ok) { done.push(k); retosMark(done); toast(`✅ ¡Reto cumplido: ${RETOS[k][1]}! +15 min (llegan en unos minutos)`, 4500); } } catch (e) {} }
    const el = end.querySelector('.rRetos'); if (el) el.innerHTML = retosHtml(done);
    try { const st = await rpc('lgv_race_streak', { p_token: token }, true); RACHA_C = st; const rc = end.querySelector('.rRacha'); if (rc) rc.innerHTML = rachaHtml(st); if (st && st.prize) toast(`🔥 ¡Racha de ${st.streak} días en la carrera! +${st.prize >= 1 ? st.prize + ' h' : Math.round(st.prize * 60) + ' min'}`, 5000); } catch (e) {}
  }
}
// ✅ RETOS DEL DÍA (creator, 2026-12-06): three small goals, +15 min each, once a day (lgv_reto_claim)
const RETO_META = 800;
const RETOS = { limpio: ['😇', 'Sin tropezar'], combo: ['🔥', 'Combo de 10'], meta: ['📏', 'Llega a ' + RETO_META + ' m'], rebase: ['🏃', 'Rebasa a 5'], mini: ['🏃', 'Gana el sprint final'] };
const raceDayKey = () => cdmxDay(nowMin());
function retosDone() { try { const j = JSON.parse(localStorage.getItem('lgv_retos') || 'null'); return j && j.d === raceDayKey() ? j.k : []; } catch (e) { return []; } }
function retosMark(k) { try { localStorage.setItem('lgv_retos', JSON.stringify({ d: raceDayKey(), k })); } catch (e) {} }
function retosHtml(done) { return '<div class="retos"><b>✅ RETOS DE HOY</b> <small>+15 min cada uno</small><div>' + Object.entries(RETOS).map(([k, [e, t]]) => `<span class="${done.includes(k) ? 'ok' : ''}">${done.includes(k) ? '✅' : e} ${t}</span>`).join('') + '</div></div>'; }
// 🔥 RACHA DE CARRERA: days in a row playing the Carrera del Día (lgv_race_streak), prizes at 3, 7, 14 and 30 days
var RACHA_C = null;
function rachaHtml(st) { if (!st || !st.streak) return ''; const nx = [3, 7, 14, 30].find((n) => n > st.streak);
  return `<p class="ts">🔥 <b>Racha: ${st.streak} día${st.streak === 1 ? '' : 's'}</b> seguidos en la carrera${nx ? ` · a los ${nx} días ganas ${{ 3: '30 min', 7: '1 h', 14: '2 h', 30: '3 h' }[nx]}` : ''}</p>`; }
// 🎬 your best run of today, kept on this phone (IndexedDB) to share later
const bestVidDB = () => new Promise((ok, no) => { try { const q = indexedDB.open('lgv', 1); q.onupgradeneeded = () => q.result.createObjectStore('kv'); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); } catch (e) { no(e); } });
async function bestVidSave(v) { try { const db = await bestVidDB(); db.transaction('kv', 'readwrite').objectStore('kv').put(v, 'bestRace'); } catch (e) {} }
async function bestVidGet() { try { const db = await bestVidDB(); return await new Promise((ok) => { const q = db.transaction('kv').objectStore('kv').get('bestRace'); q.onsuccess = () => ok(q.result || null); q.onerror = () => ok(null); }); } catch (e) { return null; } }
// 🏆 your place in the tournament, for the race screens
function torneoRaceLine() { const T = typeof TORNEO !== 'undefined' && TORNEO; if (!T) return ''; const ph = tPhase();
  if (ph === 'ins') return '<button class="p6row tRace" data-tor="1"><i>🏆</i><span>TORNEO DEL PUENTE · ' + (T.me_in ? '✅ ya estás inscrito' : 'INSCRÍBETE') + '<small>se compite aquí, en la Carrera del Día · la inscripción cierra en ' + tLeft(T.reg_end - tNow()) + '</small></span></button>';
  if (ph !== 'juego' || !T.me_in) return '';
  const M = T.mine; return torneoTeamsMini() + '<div class="p6row tRace" data-tor="1"><i>🏆</i><span>TORNEO: ' + (M ? 'vas <b>#' + M.rank + '</b> con ' + fmt(Math.round(M.best)) + ' m' : 'aún no corres') + '<small>'
    + (M && M.next ? '📈 te faltan ' + fmt(Math.ceil(M.next - M.best + 1)) + ' m para el #' + (M.rank - 1) : M && M.rank === 1 ? '¡vas ganando!' : 'corre ahora: cuenta tu mejor') + ' · termina en ' + tLeft(T.end - tNow()) + '</small></span></div>'; }
// 📸 a picture for your stories: your metres, your place and a challenge
async function raceShare(r, m, rk, n) {
  const c = document.createElement('canvas'); c.width = 1080; c.height = 1920; const x = c.getContext('2d'), F = (w, px) => `${w} ${px}px "Arial Black", Arial, sans-serif`;
  const gr = x.createLinearGradient(0, 0, 0, 1920); gr.addColorStop(0, '#2B1260'); gr.addColorStop(1, '#E8743C'); x.fillStyle = gr; x.fillRect(0, 0, 1080, 1920);
  for (let i = 0; i < 14; i++) for (let j = 0; j < 2; j++) { x.fillStyle = (i + j) % 2 ? '#1A0A10' : '#FFFFFF'; x.fillRect(i * 78, 1500 + j * 78, 78, 78); }   // 🏁 finish line
  x.textAlign = 'center'; x.fillStyle = '#FFE36B'; x.font = F(900, 70); x.fillText('🏁 CARRERA DEL DÍA', 540, 230);
  x.fillStyle = '#fff'; x.font = F(900, 54); x.fillText('@' + r.user, 540, 360, 980);
  x.font = F(900, 250); x.lineWidth = 16; x.strokeStyle = '#1A0A10'; const big = fmt(Math.round(m)) + ' m'; x.strokeText(big, 540, 720, 1000); x.fillStyle = '#FFE36B'; x.fillText(big, 540, 720, 1000);
  x.fillStyle = '#fff'; x.font = F(900, 60); x.fillText('en 45 segundos', 540, 820);
  if (rk) { x.font = F(900, 96); x.fillText((rk <= 3 ? MEDAL3[rk - 1] + ' ' : '') + 'Voy ' + rk + 'º de hoy', 540, 1020, 1000); if (n) { x.font = F(700, 46); x.fillText('de ' + fmt(n) + ' corredores', 540, 1090); } }
  const T = typeof TORNEO !== 'undefined' && TORNEO; if (T && T.me_in && T.mine && tPhase() !== 'ins') { x.fillStyle = '#FFE36B'; x.font = F(900, 54); x.fillText('🏆 Torneo del Puente: #' + T.mine.rank, 540, 1210, 1000); }
  x.fillStyle = '#fff'; x.font = F(900, 80); x.fillText('¿Me ganas?', 540, 1360); x.font = F(900, 56); x.fillText('lagranvuelta.com', 540, 1440);
  x.fillStyle = '#FFE36B'; x.font = F(900, 50); x.fillText('@lagranvuelta_', 540, 1780);
  const blob = await new Promise((ok) => c.toBlob(ok, 'image/png')), file = new File([blob], 'carrera-del-dia.png', { type: 'image/png' }),
    text = `🏁 Hice ${fmt(Math.round(m))} m en la CARRERA DEL DÍA de La Gran Vuelta${rk ? ` y voy ${rk}º` : ''}. ¿Me ganas? https://lagranvuelta.com @lagranvuelta_`;
  try { if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], text }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'carrera-del-dia.png'; document.body.appendChild(a); a.click(); a.remove();
  toast('📸 Imagen guardada: súbela a tu historia', 4000); }
// 🎨 the theme of the day: the same for everybody (from the date), it changes which obstacles come
const RACE_THEMES = [
  { k: 'normal', label: '🏁 Carrera del día: la misma pista para todos' },
  { k: 'lluvia', sp: 'lluvia', label: '🌧️ Hoy: lluvia · muchos charcos' },
  { k: 'noche', sp: 'noche', label: '🌙 Hoy: carrera de noche' },
  { k: 'perros', label: '🐕 Hoy: ¡día de perros!', add: (t) => (t > 3 ? ['dog', 'dog', 'dog'] : []) },
  { k: 'vallas', label: '🚧 Hoy: día de vallas · ¡a saltar!', add: (t) => ['hurdle', 'hurdle', 'hurdle'].concat(t > 10 ? ['wall'] : []) },
  { k: 'conos', label: '🔶 Hoy: lluvia de conos · ¡zigzag!', add: () => ['cone', 'cone', 'cone', 'cone'] }];
function raceTheme() { if ((TEST || location.hash === '#tramodemo') && window.__RT !== undefined) return RACE_THEMES[window.__RT]; const d = cdmxDay(nowMin()); if (d < '2026-12-07') return RACE_THEMES[0]; return RACE_THEMES[Math.floor(seeded('lgv-tema-' + d)() * RACE_THEMES.length)]; }
async function openRace() {
  let box = document.getElementById('raceP');
  if (!box) { box = document.createElement('div'); box.id = 'raceP'; box.className = 'pmodal';
    box.innerHTML = '<div class="box chip"><button class="px">✕</button><h2>🏁 CARRERA DEL DÍA</h2><div class="rb"></div></div>'; document.body.appendChild(box);
    box.querySelector('.px').onclick = () => (box.style.display = 'none'); box.onclick = (e) => { if (e.target === box) box.style.display = 'none'; }; }
  const b = box.querySelector('.rb'); box.style.display = 'grid';
  b.innerHTML = `<div class="rGrid"><div class="rPlay">
    <div class="rHero"><p class="rTheme">${raceTheme().label}</p><small>45 s · la misma pista para todos · contra los <b>7 mejores de hoy</b> · cuenta tu mejor</small></div>
    ${rduelBanner()}<button class="ebtn big" id="raceGo">🏁 ¡CORRER AHORA!</button>
    <div class="circSel"><b>🏁 ELIGE TU CIRCUITO</b><div class="circRow">${CIRCS.map((c) => circCard(c)).join('')}</div></div>
    <div class="rMinis"><button class="ebtn" id="raceMini"><i>🏃</i>SPRINT FINAL<small>gánale · +15 min</small></button><button class="ebtn" id="raceSalto"><i>🦔</i>SALTA ERIZOS<small>llega a 400 m · +15 min</small></button></div>
    <div class="rVidBest"></div>${torneoRaceLine()}${retosHtml(retosDone())}<div class="rRacha">${rachaHtml(RACHA_C)}</div>
    <details class="rHow"><summary>❓ ¿Cómo se juega?</summary><p>Salta, cambia de carril y no tropieces. Gana quien llegue más lejos en 45 s. Juega las veces que quieras: cuenta tu mejor. ⚡ Hay <b>turbo</b> y <b>súper salto</b>, y a los 30 s llega el 🐕‍🦺 <b>jefe del día</b>.</p></details>
    </div><div class="rlist"><p class="small">Cargando la tabla…</p></div></div>`;
  b.querySelectorAll('[data-tor]').forEach((x) => (x.onclick = () => { box.style.display = 'none'; openComm('torneo'); }));
  bestVidGet().then((v) => { const el = b.querySelector('.rVidBest'); if (!el || !v || v.day !== raceDayKey()) return;
    el.innerHTML = `<button class="ebtn" id="rBestVid">🎬 MI MEJOR CARRERA DE HOY · ${fmt(Math.round(v.m))} m</button>`;
    el.querySelector('#rBestVid').onclick = () => shareFile(v.blob, 'mi-mejor-carrera.' + v.ext, `🏁 Mi mejor carrera de hoy: ${fmt(Math.round(v.m))} m en la CARRERA DEL DÍA de La Gran Vuelta. ¿Me ganas? https://lagranvuelta.com @lagranvuelta_`); });
  if (token && me && !RACHA_C) rpc('lgv_race_streak', { p_token: token }, true).then((st) => { RACHA_C = st; const el = b.querySelector('.rRacha'); if (el) el.innerHTML = rachaHtml(st); }).catch(() => {});
  b.querySelectorAll('[data-circ]').forEach((x) => { const c = CIRCS.find((q) => q.id === x.dataset.circ); circDraw(x.querySelector('canvas'), c);
    x.onclick = () => { if (!circOk(c)) return toast(`🔒 ${c.n}: se desbloquea con ${circReq(c)}`, 4000); try { localStorage.setItem('lgv_circ', c.id); } catch (e) {} b.querySelectorAll('[data-circ]').forEach((y) => y.classList.toggle('on', y === x)); }; });
  b.querySelector('#raceMini').onclick = () => { box.style.display = 'none'; miniOpen(); };
  b.querySelector('#raceSalto').onclick = () => { box.style.display = 'none'; saltoOpen(); };
  b.querySelector('#raceGo').onclick = () => { const r = me && RUN.find((x) => x.user === me);
    if (!r) return toast(me ? 'Tu corredor aún no aparece: comenta en el último video' : '🔎 Búscate arriba y verifica tu @ para competir', 4500);
    box.style.display = 'none'; runTramo(r, 'race', 0); };
  let d = null; try { d = await rpc('lgv_race_day', { p_token: token || null }); } catch (e) {}
  const L = b.querySelector('.rlist');
  if (!d) { L.innerHTML = '<p class="small">La carrera del día se activa muy pronto.</p>'; return; }
  const row = (x, i) => `<div class="p6row${i < 3 ? ' pod' + i : ''}${x.u === me ? ' me' : ''}" data-u="${escH(x.u)}"><i${i < 3 ? '' : ' class="rk"'}>${MEDAL3[i] || i + 1 + 'º'}</i><span>@${escH(x.u)}${x.u === me ? ' (¡tú!)' : ''}</span><b>${fmt(Math.round(x.d))} m</b></div>`;
  L.innerHTML = (d.top.length ? `<p class="rTop"><b>🏆 HOY</b><span>${d.n} corredor${d.n === 1 ? '' : 'es'}${d.mine ? ` · tú vas <b>${d.mine.rank}º</b>` : ''}</span></p><div class="p6list">${d.top.map(row).join('')}</div>`
      : '<p class="p6big">Nadie ha corrido hoy. ¡Sé el primero en la tabla!</p>')
    + (d.yesterday && d.yesterday.length ? `<div class="rAyer"><b>Podio de ayer</b>${d.yesterday.map((x, i) => `<span>${MEDAL3[i]} @${escH(x.u)} <em>${fmt(Math.round(x.d))} m</em></span>`).join('')}</div>` : '');
  L.querySelectorAll('[data-u]').forEach((x) => (x.onclick = () => { box.style.display = 'none'; select(x.dataset.u); }));
}
window.__more = [['race', '🏁', 'Carrera del día', 'Controla a tu monito y gánale a los mejores de hoy'], ...(window.__more || [])];
{ const prev = window.__hubGo; window.__hubGo = (id) => (id === 'race' ? openRace() : prev && prev(id)); }
window.openRace = openRace;

// ---------------------------------------------------------------- 🏃 LA PISTA: instead of space, the race seen on foot
// (creator, 2026-12-04) Opening the page shows the leading pack running on a 3D track (same engine and scenery as the stretch
// game, the landscape of the place where the leader is), each one with their @ and km; tap one to go and watch them on the globe.
// «🌎 VER LA TIERRA» goes back to space; «🏃 VER LA PISTA» (in space) comes back here.
var PISTA = { off: false, on: false, T: null, box: null, crowd: [], key: '', d: 0, last: 0, keyT: 0 };
const PISTA_N = PHONE ? 14 : 20;
function pistaMake() {
  const box = document.createElement('div'); box.id = 'pista';
  box.innerHTML = '<div class="ptags"></div><div class="phead"><b>🏃 ASÍ VAN LOS PRIMEROS</b><span class="pwhere"></span></div><button class="pearth">🌎 VER LA TIERRA</button>';
  renderer.domElement.after(box); PISTA.box = box;
  box.querySelector('.pearth').onclick = () => { PISTA.off = true; };   // (only for this visit: opening the page again starts on the track)
  const back = document.createElement('button'); back.id = 'pistaBack'; back.textContent = '🏃 VER LA PISTA'; document.body.appendChild(back);
  back.onclick = () => { PISTA.off = false; };
  PISTA.T = tramoBuild(box);
  addEventListener('resize', () => PISTA.on && PISTA.T.resize(innerWidth, innerHeight));
}
function pistaCrowd(list, at) {
  const T = PISTA.T, top = list || RUN.slice(0, PISTA_N), lead = top[0]; if (!lead) return;
  PISTA.key = list ? 'tour' : top.map((r) => r.user).join(','); PISTA.keyT = performance.now();
  T.calm = true; tramoWorld(at || lead, nightNow ? 'noche' : '', T);
  T.rivals.forEach((q) => T.sc.remove(q.g)); T.rivals = []; T.runner.visible = false;
  (T.signs || []).forEach((s) => T.sc.remove(s.g)); T.signs = [];                                   // 🎨 like «ver correr»: open sky and sea, a far horizon, soft colours, no crowd
  if (!nightNow) { T.skyMat.uniforms.top.value.set(0x5E9BE0); T.skyMat.uniforms.hor.value.set(0xEAF3FB); T.sc.fog.color.set(0xEAF3FB); }
  T.sc.fog.near = 120; T.sc.fog.far = 420; T.cam.far = 900; T.cam.updateProjectionMatrix();
  if (T.look === 'puente') T.land.material.color.set(0x4F9BE2);
  PISTA.crowd.forEach((q) => { T.sc.remove(q.g); if (q.V) { T.sc.remove(q.V); q.V.traverse((m) => { if (m.geometry && m.geometry !== RG.body) m.geometry.dispose(); if (m.material && m.material.map && m.material.map.isCanvasTexture) m.material.map.dispose(); }); } q.tag.remove(); }); PISTA.crowd = [];
  const tags = PISTA.box.querySelector('.ptags'); let z = -14; const k0 = kmNow(at || lead);
  top.forEach((r, i) => {
    const rk = RUN.indexOf(r);
    if (i) z -= 4.5 + Math.min(4, Math.log1p(Math.max(0, kmNow(top[i - 1]) - kmNow(r))) * 0.9) + (rk - RUN.indexOf(top[i - 1]) > 1 ? 14 : 0);   // bigger gap in km = farther back (and a stretch of empty road where places are skipped)
    const g = t3Runner(r); T.sc.add(g); const lane = [2, 1, 3, 0, 4][i % 5];
    const tag = document.createElement('div'); tag.className = 'ptag' + (rk === 0 ? ' lead' : '') + (r.user === me ? ' me' : '');
    const vid = rideFor(kmhAt(r, nowMin())), vv = vid && GP_VEH.find((q) => q.id === vid);   // 🚲 the vehicle of their speed right now
    tag.innerHTML = `${rk === 0 ? '👑 ' : rk + 1 + 'º '}@${escH(r.user)}<small>${fmt(Math.round(kmNow(r)))} km${vv ? ` · ${vv.e} ${kmhAt(r, nowMin())} km/h` : isRunning(r) ? '' : ' · 😴'}</small>`;
    tag.onclick = () => { PISTA.off = true; stopTour(); select(r.user); setMode('run'); updateWatch(); };
    tags.appendChild(tag);
    let V = null; if (vid) try { V = t3Vehicle(vid); T.sc.add(V); } catch (e) { V = null; }
    PISTA.crowd.push({ g, V, tag, r, x: (lane - 2) * 2.2 + (hash(r.user, 21) - 0.5) * 0.8, z0: z, ph: hash(r.user, 22) * 6.28, run: isRunning(r) }); });
  PISTA.box.querySelector('.pwhere').textContent = `📍 ${placeAt(k0)} · ${fmt(Math.round(k0))} km`;
  PISTA.box.querySelector('.phead b').textContent = list ? '🏃 VAMOS POR TU CORREDOR…' : '🏃 ASÍ VAN LOS PRIMEROS';
  // camera: slides along the pack, from the leader to the last one and back, a little to the side and above
  const back = z;
  T.camFn = (T, now) => { const u = 0.5 - 0.5 * Math.cos(now * 0.09), sw = Math.sin(now * 0.05) * 1.5; let cz = 10 + (back + 6) * u;
    const R_ = PISTA.tour; if (R_) { const k = Math.min(1, (now - R_.t0) / R_.dur), e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2; cz = R_.z0 + 10 + (R_.z1 - R_.z0) * e; }   // 🏃 the trip to your runner: down the track past everyone   // (from behind and to one side, a little high: the road runs off diagonally)
    const fov = T.H > T.W ? 62 : 48; if (Math.abs(T.cam.fov - fov) > 0.05) { T.cam.fov = fov; T.cam.updateProjectionMatrix(); }
    T.cam.position.set(1.4 + sw * 0.5, T.H > T.W ? 8 : 6.5, cz); T.cam.lookAt(-0.6, 0.4, cz - 34); };   // (closer to the middle of the track, so the runners stay in the shot)   // (same height, aimed at the runners on the track; the sea stays at the side)
}
// 🏃 «VER MI CORREDOR» from the track (creator, 2026-12-04): a quick run down the track from the leader, past the ones ahead
// of you, until it reaches you (with the few just behind you in sight), then it watches you run — no trip out to space
// 🚲 a rider on the track: the same pose as riding in CIRCUITOS (tramoFrame), without the steering
function pistaRide(q, x, z, d, now) {
  const V = q.V, U = V.userData, g = q.g, gu = g.userData, two = U.ride === 'moto' || U.ride === 'bike' || U.ride === 'stand';
  const bob = U.ride === 'car' || U.ride === 'kart' ? Math.sin(d * 3.1) * 0.012 : U.ride === 'stand' ? Math.abs(Math.sin(d * 0.9)) * 0.01 : 0;
  V.position.set(x, bob, z); V.rotation.set(0, Math.sin(now * 0.21 + q.ph) * 0.04, two ? Math.sin(now * 0.7 + q.ph) * 0.06 : 0);
  U.wheels.forEach((w) => (w.rotation.x = -d / (w.userData.r || 0.4)));
  if (U.crank) U.crank.rotation.x = -d * 1.3;
  if (U.flag) U.flag.rotation.y = Math.sin(now * 13 + q.ph) * 0.35;
  if (U.blink) U.blink.visible = Math.sin(now * 9) > 0;
  const hot = TURBO_ON || !!sprintNow(q.r);
  U.flames.forEach((f) => { const k = (hot ? 1.8 : 0.7) + Math.random() * 0.5; f.scale.set(1, k, 1); f.position.z = f.userData.z0 + 0.15 * k; f.material.color.setHex(hot ? 0x6FD0FF : 0xFF9A1F); });
  t3Q.setFromEuler(new THREE.Euler(-U.lean, 0, 0)); g.quaternion.copy(V.quaternion).multiply(t3Q).multiply(t3Qpi); t3Q.identity();
  g.position.set(0, U.seat * V.scale.y, U.seatZ * V.scale.z).applyQuaternion(V.quaternion).add(V.position);
  const L = gu.legs, A = gu.arms, F0 = 0.05 + FEET;
  if (L) { L.forEach((l) => { l.visible = U.ride !== 'car'; l.position.set(l.position.x, F0, 0); });
    if (U.ride === 'moto') L.forEach((l) => { l.rotation.x = 0.75; l.position.set(l.position.x, F0 + 0.12, 0.05); });
    else if (U.ride === 'bike') L.forEach((l, i) => { const ph = d * 1.3 + i * Math.PI; l.rotation.x = -0.35 + Math.sin(ph) * 0.5; l.position.set(l.position.x, F0 + 0.04 + Math.cos(ph) * 0.07, 0.1 + Math.sin(ph) * 0.05); });
    else if (U.ride === 'kart') L.forEach((l) => { l.rotation.x = -1.5; l.position.set(l.position.x, F0 + 0.22, 0.38); });
    else if (U.ride === 'stand') { const push = Math.max(0, Math.sin(d * 0.32)) ** 2; L[0].rotation.x = -0.2; L[1].rotation.x = 0.2 + push * 0.9; L[1].position.y = F0 - push * 0.05; g.position.y -= push * 0.06; } }
  if (gu.body) { gu.body.rotation.x = 0; gu.body.position.y = .75 + FEET; }
  if (A) A.forEach((a, i) => { const sd = i ? 1 : -1;
    if (U.ride === 'stand') a.rotation.set(-0.25 + Math.sin(now * 3 + i) * 0.08, 0, sd * 1.05);
    else a.rotation.set(U.ride === 'moto' ? -0.55 : U.ride === 'bike' ? -0.75 : U.ride === 'kart' ? -1.0 : -1.25, 0, sd * 0.12);
    if (a.children[0]) a.children[0].rotation.x = 0; });
}
function pistaTour() {
  const i = RUN.findIndex((r) => r.user === me); if (i < 0) return false;
  const seen = new Set(), list = [], add = (r) => { if (r && !seen.has(r.user)) { seen.add(r.user); list.push(r); } };
  RUN.slice(0, Math.min(5, i)).forEach(add); RUN.slice(Math.max(0, i - 6), i + 4).forEach(add);
  pistaCrowd(list, RUN[i]); const mq = PISTA.crowd.find((q) => q.r.user === me); if (!mq) return false;
  PISTA.tour = { t0: performance.now() / 1000, z0: PISTA.crowd[0].z0, z1: mq.z0, dur: Math.min(7, 2.5 + Math.abs(mq.z0 - PISTA.crowd[0].z0) / 40) };
  return true;
}
function pistaTick() {
  const sp = typeof RUN !== 'undefined' && RUN.length > 0 && inSpace() && !document.body.classList.contains('directo'), want = sp && !PISTA.off;
  const bk = document.getElementById('pistaBack'); if (bk) { const s = sp && PISTA.off ? 'block' : 'none'; if (bk.style.display !== s) bk.style.display = s; }   // (only in space: never over a runner's card)
  if (!want) { if (PISTA.on) { PISTA.on = false; PISTA.box.style.display = 'none'; labels.domElement.style.display = ''; document.body.classList.remove('pista'); } return false; }
  if (!PISTA.box) pistaMake();
  if (!PISTA.on) { PISTA.on = true; PISTA.box.style.display = 'block'; labels.domElement.style.display = 'none'; document.body.classList.add('pista'); PISTA.T.resize(innerWidth, innerHeight); PISTA.key = ''; }
  const now = performance.now(), dt = Math.min(0.05, (now - (PISTA.last || now)) / 1000); PISTA.last = now;
  if (now - (PISTA.lookT || 0) > 4000) { PISTA.lookT = now; const k = kmNow(RUN[0]) % LAP;          // (the map may still be loading the first time: the landscape catches up)
    if (PISTA.T && PISTA.T.look && (liftAt(lonOf(k)) > 0.5 || biome(k) === 'mar') !== (PISTA.T.look === 'puente')) PISTA.key = ''; }
  if (PISTA.tourReq) { PISTA.tourReq = false; pistaTour(); }
  if (PISTA.tour && now / 1000 > PISTA.tour.t0 + PISTA.tour.dur + 1.2) {          // arrived: straight down to watch your runner, without leaving the planet
    PISTA.tour = null; PISTA.key = ''; select(me); setMode('run'); if (live) live.smooth = false; updateWatch(); }
  if (!PISTA.tour && (!PISTA.key || (now - PISTA.keyT > 30000 && RUN.slice(0, PISTA_N).map((r) => r.user).join(',') !== PISTA.key))) pistaCrowd();
  const T = PISTA.T, t = now / 1000; PISTA.d += 15 * dt;
  for (const q of PISTA.crowd) {                                   // each one runs at their own rhythm, overtaking a little back and forth
    const z = q.z0 + Math.sin(t * 0.35 + q.ph) * 1.6;
    if (q.V) { pistaRide(q, q.x + Math.sin(t * 0.21 + q.ph) * 0.4, z, PISTA.d * 1.6 + q.ph * 3, t); continue; }
    q.g.position.set(q.x + Math.sin(t * 0.21 + q.ph) * 0.4, 0, z); t3Stride(q.g, PISTA.d * (q.run ? 1 : 0.55) + q.ph * 3, false);
    q.g.position.y = Math.abs(Math.sin(PISTA.d * 0.75 + q.ph * 3)) * 0.07; }
  tramoFrame(T, { dist: PISTA.d, items: [], ghosts: {}, t: -1, y: 0, lane: 2, lx: 2, speed: 15, done: true });
  for (const q of PISTA.crowd) { t3V.set(q.g.position.x, 2.9, q.g.position.z).project(T.cam);
    const far = T.cam.position.z - q.g.position.z, vis = t3V.z < 1 && Math.abs(t3V.x) < 1.1 && Math.abs(t3V.y) < 1.1 && far > 2 && far < 48, el = q.tag.style;   // (only the ones near the camera: far away they would pile up)
    el.display = vis ? 'block' : 'none'; if (vis) { el.left = Math.max(75, Math.min(innerWidth - 75, (t3V.x + 1) / 2 * innerWidth)) + 'px'; el.top = ((1 - t3V.y) / 2 * 100) + '%'; el.zIndex = String(1000 - Math.round(far)); el.opacity = String(Math.min(1, (48 - far) / 12)); el.fontSize = Math.round(Math.max(9, 14 - far * 0.1)) + 'px'; } }
  return true;
}

// ================================================================ 🤝 COMUNIDAD (creator, 2026-12-04): que se sientan un equipo.
// 🚌 pelotón (ig_sync.py convoy_update gives the speed; here it is shown live) · 🧱 metas de la comunidad with a monument on the
// globe and the names of everyone who helped · 💬 muro de cada ciudad · 🤝 equipos de 5 · 🛟 rescatar a quien va caminando.
// What is kept on the server needs supabase/paquete8.sql.
var CREWS = {}, RESC = null;
var CONV_GAP = 2, CONV_PLUS = 5, CONV_MAX = 20;
var convoys = (() => { let t = 0, of = new Map();
  return () => { if (Date.now() - t < 15000) return of; t = Date.now(); of = new Map(); const n = nowMin();
    const run = RUN.filter((r) => !r.fant && !r.noche && isRunning(r)).map((r) => [kmAbs(r, n), r]).sort((a, b) => a[0] - b[0]);
    let cur = []; const flush = () => { if (cur.length > 1) { const g = cur.map((x) => x[1]); g.forEach((r) => of.set(r.user, g)); } cur = []; };
    for (const p of run) { if (cur.length && p[0] - cur[cur.length - 1][0] > CONV_GAP) flush(); cur.push(p); } flush(); return of; }; })();
var crewOf = (u) => { const k = String(u).toLowerCase(); for (const [code, c] of Object.entries(CREWS)) if ((c.members || []).includes(k)) return { code, ...c }; return null; };
function commLine(r) {
  if (typeof convoys !== 'function' || typeof crewOf !== 'function') return '';   // (the card can open before this part of the page has loaded)
  let s = '';
  const c = crewOf(r.user); if (c) s += `<br><small>🤝 Equipo <b style="color:${escH(c.color)}">${escH(c.name)}</b> · ${(c.members || []).length}/5</small>`;
  { const bg = (BADGES[r.user.toLowerCase()] || []).filter((k) => BADGE_INFO[k]); if (bg.length) s += `<br><small>🏅 ${bg.map((k) => `<span title="${BADGE_INFO[k][1]}">${BADGE_INFO[k][0]}</span>`).join(' ')} <i style="opacity:.7">${bg.length === 1 ? BADGE_INFO[bg[0]][1] : bg.length + ' insignias'}</i></small>`; }
  if (me && token && r.user !== me && !isRunning(r) && !r.fant && !r.noche) s += `<br><button class="ebtn" data-rescue="${escH(r.user)}" style="margin-top:6px;width:100%;font-size:12px">🛟 RESCATAR · regálale 1 hora (gratis, 1 al día)</button>`;
  return s;
}
document.getElementById('crival').addEventListener('click', async (e) => { const b = e.target.closest('[data-rescue]'); if (!b) return; e.stopPropagation();
  if (!token) return toast('🔎 Verifica tu @ para rescatar', 4000); const u = b.dataset.rescue; b.disabled = true;
  try { await rpc('lgv_rescue', { p_token: token, p_target: u }); b.textContent = '🛟 ¡Rescatado!'; toast(`🛟 ¡Rescataste a @${u}! Recibe 1 hora en su tanque en unos minutos`, 5500); if (RESC) RESC.today = true; }
  catch (err) { b.disabled = false; toast('🛟 ' + soon(err, 'El rescate'), 4500); } });
// 🧱 metas de la comunidad: one after another; the km of EVERYONE since the goal began fill the bar. Each one built leaves a monument on the globe.
const HITOS = [
  { id: 'faro', goal: 1000000, name: '🗼 El Faro de La Gran Vuelta', lead: 'Entre todos crucemos el Atlántico', km: 5600 },
  { id: 'puente', goal: 2500000, name: '🌉 El Gran Puente', lead: 'Un puente para cruzar al otro lado del mar', km: 7300 },
  { id: 'arco', goal: 5000000, name: '🏛️ El Arco de los Corredores', lead: 'La puerta de África, hecha por todos', km: 8750 } ];
const HITO_T0 = 1796400000 / 60;   // 4 dic 2026, 10 am CDMX: the first goal starts
const totalKm = (t) => { let k = 0; for (const r of RUN) if (!r.fant && !r.noche) { try { k += r.segs || r.since ? kmAbs(r, t) : 0; } catch (e) {} } return k; };
const hitos = (() => { let t = 0, v = null;
  return () => { if (v && Date.now() - t < 60000) return v; t = Date.now(); const n = nowMin(); let a = HITO_T0, base = totalKm(a); v = [];
    for (const H of HITOS) { const now = Math.max(0, totalKm(n) - base);
      if (now < H.goal) { v.push({ ...H, a, have: now, done: null }); break; }
      let lo = a, hi = n; for (let i = 0; i < 26; i++) { const m = (lo + hi) / 2; if (totalKm(m) - base >= H.goal) hi = m; else lo = m; }
      v.push({ ...H, a, have: H.goal, done: hi }); a = hi; base = totalKm(a); }
    return v; }; })();
const helpers = (H) => RUN.filter((r) => !r.fant && !r.noche).map((r) => { let d = 0; try { d = kmAbs(r, H.done || nowMin()) - kmAbs(r, H.a); } catch (e) {} return [r.user, d]; })
  .filter((x) => x[1] > 0.5).sort((p, q) => q[1] - p[1]);
// 🎨 teams by km given to a goal (only members' km inside the goal's window): [[code, crew, km], ...] best first
function crewBoard(H) { const a = H.a, b = H.done || nowMin();
  return Object.entries(CREWS).map(([code, cc]) => [code, cc, (cc.members || []).reduce((acc, u) => { const x = RUN.find((q) => q.user.toLowerCase() === u); if (!x) return acc; try { return acc + Math.max(0, kmAbs(x, b) - kmAbs(x, a)); } catch (e) { return acc; } }, 0)])
    .filter((x) => x[2] > 0).sort((p, q) => q[2] - p[2]); }
// the monuments on the globe, next to the road
const MONU = {};
function buildMonument(id, paint, crewName) {
  const PC = paint && /^#[0-9a-f]{6}$/i.test(paint) ? parseInt(paint.slice(1), 16) : 0xE8743C;
  const g = new THREE.Group(), M = (geo, col, x, y, z) => { const m = outline(new THREE.Mesh(geo, toon(col)), 1.04); m.position.set(x, y, z); g.add(m); return m; };
  if (id === 'faro') { M(new THREE.CylinderGeometry(2.6, 3.1, .7, 22), 0xE9C98E, 0, -.2, 0); M(new THREE.CylinderGeometry(1.7, 1.9, .5, 18), 0x8E8478, 0, .25, 0);
    for (const [a, r] of [[0.4, .5], [2.2, .4], [4.1, .55]]) M(new THREE.DodecahedronGeometry(r), 0x9A8F82, Math.cos(a) * 2.3, .15, Math.sin(a) * 2.3);
    for (let i = 0; i < 6; i++) M(new THREE.CylinderGeometry(1.25 - i * .12, 1.37 - i * .12, 1.1, 18), i % 2 ? 0xE8243C : 0xFFFFFF, 0, .55 + i * 1.1, 0);
    M(new THREE.CylinderGeometry(.75, .75, .9, 14), 0xFFE36B, 0, 7.1, 0); M(new THREE.ConeGeometry(.95, 1.1, 14), 0xE8243C, 0, 8.1, 0);
    M(new THREE.TorusGeometry(.95, .09, 6, 20), 0x2A2A3A, 0, 6.6, 0).rotation.x = Math.PI / 2;
    const lt = new THREE.Mesh(new THREE.SphereGeometry(.6, 12, 8), new THREE.MeshBasicMaterial({ color: 0xFFF6A0 })); lt.position.y = 7.1; g.add(lt); g.userData.lamp = lt;
    const rot = new THREE.Group(); rot.position.y = 7.1; g.add(rot); g.userData.rot = rot;
    const bm = new THREE.MeshBasicMaterial({ color: 0xFFE680, transparent: true, opacity: .4, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
    for (const sd of [-1, 1]) { const c = new THREE.Mesh(new THREE.ConeGeometry(1.6, 9, 16, 1, true), bm); c.rotation.z = sd * Math.PI / 2; c.position.x = sd * 4.5; rot.add(c); }
    const d = document.createElement('div'); d.className = 'lbl faro'; d.textContent = '🗼 EL FARO'; const o = new CSS2DObject(d); o.position.set(0, 10.5, 0); g.add(o); g.userData.label = o; }
  if (id === 'puente') {   // 🌉 the La Gran Vuelta bridge: the towers are finish arches with the sign, a checkered finish line, pennants; team color on towers and cables
    const ST = 0xC9BBA4, DK = 0x5E6470, cy = (x) => { const a = Math.abs(x); return a <= 5 ? 3.3 + 6.2 * (a / 5) ** 2 : 9.5 - 6.9 * ((a - 5) / 3) ** 0.8; };
    M(new THREE.BoxGeometry(17, .55, 3.4), DK, 0, 2.2, 0);                                                   // deck
    for (let x = -7.5; x <= 7.5; x += 1.5) if (Math.abs(x) > 1) M(new THREE.BoxGeometry(.8, .04, .14), 0xFFFFFF, x, 2.5, 0);   // lane dashes
    for (let i = 0; i < 2; i++) for (let j = 0; j < 8; j++) { const b = new THREE.Mesh(new THREE.BoxGeometry(.42, .05, .42), toon((i + j) % 2 ? 0x1A0A10 : 0xFFFFFF)); b.position.set(-.21 + i * .42, 2.5, -1.47 + j * .42); g.add(b); }   // 🏁 finish line
    const RL = crewName ? PC : 0xFFFFFF;   // painted by the winning team: railings, anchors and deck edges in its colour too
    for (const sz of [-1.62, 1.62]) { M(new THREE.BoxGeometry(17, .32, .2), RL, 0, 2.95, sz);           // railings
      for (let x = -8; x <= 8; x += 1) M(new THREE.BoxGeometry(.12, .5, .12), RL, x, 2.7, sz);
      if (crewName) M(new THREE.BoxGeometry(17, .3, .08), PC, 0, 2.05, sz * 1.06); }
    const sign = (() => { const c = document.createElement('canvas'); c.width = 512; c.height = 160; const x = c.getContext('2d');
      x.fillStyle = '#FFE36B'; x.fillRect(0, 0, 512, 160); for (let i = 0; i < 32; i++) { x.fillStyle = i % 2 ? '#1A0A10' : '#FFFFFF'; x.fillRect(i * 16, 0, 16, 16); x.fillRect(((i + 1) % 32) * 16, 144, 16, 16); }
      x.fillStyle = '#1A0A10'; x.font = '900 62px "Arial Black", Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('LA GRAN VUELTA', 256, 82, 488);
      const t = new THREE.CanvasTexture(c); t.anisotropy = 4; return new THREE.MeshBasicMaterial({ map: t }); })();
    for (const sx of [-5, 5]) { M(new THREE.CylinderGeometry(.75, .95, 3.4, 12), ST, sx, .4, 0);              // piers in the water
      for (const sz of [-1.45, 1.45]) M(new THREE.BoxGeometry(.65, 7.4, .65), PC, sx, 5.7, sz);                 // arch legs
      const a = M(new THREE.TorusGeometry(1.45, .33, 8, 22, Math.PI), PC, sx, 9.4, 0); a.rotation.y = Math.PI / 2;   // rounded top of the finish arch
      M(new THREE.BoxGeometry(.3, .95, 2.3), 0x1A0A10, sx, 8.5, 0);                                             // sign board, between the legs
      for (const f of [-1, 1]) { const pl = new THREE.Mesh(new THREE.PlaneGeometry(2.2, .69), sign); pl.position.set(sx + f * .16, 8.5, 0); pl.rotation.y = f * Math.PI / 2; g.add(pl); }
      M(new THREE.CylinderGeometry(.04, .04, 1.5, 6), 0x2A2A3A, sx, 11.4, 0);                                   // flag on top
      const fl = M(new THREE.BoxGeometry(1.1, .65, .05), PC, sx + .55, 11.8, 0); fl.rotation.y = .25; }
    for (const sx of [-8.2, 8.2]) M(new THREE.BoxGeometry(1.2, 1, 3.6), crewName ? PC : ST, sx, 2.2, 0);       // anchors
    if (crewName) {   // 🏆 the team that painted it: its name on a banner over the finish line
      const c = document.createElement('canvas'); c.width = 512; c.height = 200; const x = c.getContext('2d'), hex = '#' + PC.toString(16).padStart(6, '0');
      x.fillStyle = '#FFFFFF'; x.fillRect(0, 0, 512, 200); x.fillStyle = hex; x.fillRect(0, 0, 512, 18); x.fillRect(0, 182, 512, 18);
      x.fillStyle = '#1A0A10'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.font = '900 30px "Arial Black", Arial, sans-serif'; x.fillText('EL PUENTE DE', 256, 52);
      x.font = '900 72px "Arial Black", Arial, sans-serif'; x.fillText(String(crewName).toUpperCase(), 256, 122, 490);
      const mat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), side: THREE.DoubleSide });
      M(new THREE.BoxGeometry(.12, 1.75, 3.0), 0x1A0A10, 0, 5.6, 0); for (const f of [-1, 1]) { const pl = new THREE.Mesh(new THREE.PlaneGeometry(2.9, 1.55), mat); pl.position.set(f * .07, 5.6, 0); pl.rotation.y = f * Math.PI / 2; g.add(pl); }
      for (const sz of [-1.45, 1.45]) M(new THREE.CylinderGeometry(.06, .06, 3.9, 6), 0xFFFFFF, 0, 4.45, sz); }
    const PEN = [0xFFD23F, 0xE8243C, 0x3C7BE8, 0x7BE35A, 0xFFFFFF, 0xC86BFF], tri = new THREE.ShapeGeometry(new THREE.Shape([new THREE.Vector2(-.22, 0), new THREE.Vector2(.22, 0), new THREE.Vector2(0, -.5)]));
    for (const sz of [-1.45, 1.45]) {
      const pts = []; for (let x = -8; x <= 8.001; x += .5) pts.push(new THREE.Vector3(x, cy(x), sz));
      M(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 64, .13, 6, false), PC, 0, 0, 0);              // main cable
      for (let x = -7.5; x <= 7.5; x += .75) { if (Math.abs(Math.abs(x) - 5) < .4) continue; const h = cy(x) - 2.5; if (h < .2) continue;
        const c = new THREE.Mesh(new THREE.CylinderGeometry(.035, .035, h, 4), toon(0xF2F2F2)); c.position.set(x, 2.5 + h / 2, sz); g.add(c); }
      let k = 0; for (let x = -4.4; x <= 4.41; x += .55) { const pn = new THREE.Mesh(tri, new THREE.MeshBasicMaterial({ color: PEN[k++ % PEN.length], side: THREE.DoubleSide }));   // 🎏 pennants on the cable
        pn.position.set(x, cy(x) - .1, sz + Math.sign(sz) * .02); g.add(pn); } } }
  if (id === 'arco') { for (const sx of [-2.6, 2.6]) M(new THREE.BoxGeometry(1.4, 6, 1.4), 0xF2D8A0, sx, 3, 0); M(new THREE.BoxGeometry(7, 1.4, 1.6), 0xF2D8A0, 0, 6.6, 0);
    const a = M(new THREE.TorusGeometry(1.9, .3, 8, 20, Math.PI), 0xE8C070, 0, 4.4, 0); a.scale.z = 2; M(new THREE.BoxGeometry(2.6, .5, .3), 0xFFD23F, 0, 6.6, .85); }
  g.scale.setScalar(id === 'faro' ? 0.09 : 0.07); return g;
}
// the Faro's lamp turns; the first time you see it, it rises floor by floor (2.5 s)
const FARO_FX = { t0: 0, raf: 0, last: 0 }, GHW2 = new THREE.Vector3();
function faroLoop() { const g = MONU.faro; if (!g) { FARO_FX.raf = 0; return; } FARO_FX.raf = requestAnimationFrame(faroLoop); if (document.hidden) return;
  const t = performance.now() / 1000, dt = Math.min(0.05, t - (FARO_FX.last || t)); FARO_FX.last = t; if (g.userData.rot) g.userData.rot.rotation.y = t * 0.9;
  if (FIN.on) faroInStep(dt); else { const el = document.getElementById('faroIn'); if (el && el.className === 'out' && !flight && camera.position.distanceTo(g.getWorldPosition(GHW2)) > 4) { el.remove(); document.documentElement.classList.remove('faroV'); } }
  if (FARO_FX.t0) { const u = Math.min(1, (performance.now() - FARO_FX.t0) / 2500), e = 1 - Math.pow(1 - u, 3); g.scale.set(0.09, 0.09 * Math.max(0.02, e), 0.09); if (u >= 1) FARO_FX.t0 = 0; } }

function placeMonuments() { try { for (const H of hitos()) { if (!H.done || (H.id === 'puente' && ONLINE && (!Object.keys(CREWS).length || (!TORNEO && !TORNEO_TRIED)))) continue;
  const pw = H.id === 'puente' ? puenteWinner(H) : null, pwKey = pw ? pw.name + pw.color : '';
  if (MONU[H.id]) { if (H.id !== 'puente' || MONU.puente.userData.pwKey === pwKey) continue; globe.remove(MONU.puente); MONU.puente = null; }   // 🌉 the winner arrived late or changed: paint it again
  const g = buildMonument(H.id, pw && pw.color, pw && pw.name), lon = lonOf(H.km), pos = H.id === 'faro' ? toVec(LAT + 3.2, lon, R * 1.0004) : H.id === 'puente' ? toVec(LAT - 5.0, lon, R * 1.0004) : toVec(LAT + 1.3, lon, roadTop(lon)); g.position.copy(pos); g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), pos.clone().normalize());
  globe.add(g); MONU[H.id] = g;
  if (H.id === 'puente') { g.userData.pwKey = pwKey; const d = document.createElement('div'); d.className = 'lbl faro puenteL';
    const champ = TORNEO && TORNEO.closed && TORNEO.win_user;
    d.innerHTML = pw && pw.name ? `🌉 EL PUENTE DE <b style="border-bottom:4px solid ${escH(pw.color || '#FFD23F')}">${escH(String(pw.name).toUpperCase())}</b>${champ ? `<small>🏆 Campeón: @${escH(champ)}</small>` : ''}` : '🌉 EL GRAN PUENTE';
    d.onclick = () => goSpot('puente'); const o = new CSS2DObject(d); o.position.set(0, 13, 0); g.add(o); g.userData.label = o; }
  if (H.id === 'faro') { const n = helpers(H).length; if (g.userData.label) g.userData.label.element.textContent = `🗼 EL FARO · ${fmt(n)} constructores`;
    let seen = false; try { seen = localStorage.getItem('lgvFaroSeen') === '1'; localStorage.setItem('lgvFaroSeen', '1'); } catch (e) {}
    if (!seen) { FARO_FX.t0 = performance.now() + 1500; g.scale.set(0.09, 0.0018, 0.09); setTimeout(() => toast(`🗼 ¡El Faro está construido! 1.000.000 km entre ${fmt(n)} corredores · tu nombre está ahí · ☰ MENÚ → COMUNIDAD → Meta para verlo`, 8000), 1500); }
    if (!FARO_FX.raf) FARO_FX.raf = requestAnimationFrame(faroLoop); faroBtn(); } } } catch (e) { console.error('monumento', e); } }
function faroGoOld() { const g = MONU.faro; if (!g) return; if (document.body.classList.contains('pista') && typeof PISTA !== 'undefined') { PISTA.off = true; setTimeout(faroGo, 1300); return; } try { document.getElementById('p6').style.display = 'none'; } catch (e) {} try { stopTour(); } catch (e) {} try { stopLive(); } catch (e) {}
  FARO_FX.t0 = performance.now() + 1400; flyTo(g.position.clone().addScaledVector(g.position.clone().normalize(), 0.45), 2.4, 0.3); }
// the Faro's frame: its base, "up", north and east there (world space)
function faroFrame() { const g = MONU.faro, p = g.getWorldPosition(new THREE.Vector3()), up = p.clone().normalize(), east = Y.clone().cross(up).normalize(), north = up.clone().cross(east).normalize(); return { g, p, up, east, north }; }
const FIN = { on: false, a: 0, spin: 0.12, H: null };
function faroLeave() { try { endIntro(); } catch (e) {} try { stopTour(); } catch (e) {} try { stopLive(); } catch (e) {} try { document.getElementById('p6').style.display = 'none'; } catch (e) {} for (const k of ['toast', 'welcome', 'king']) { const el = document.getElementById(k); if (el) el.style.display = 'none'; } }
/** 🗼 VER EL FARO: from the sea side, the whole tower in frame, the road behind it; you can turn around it */
function faroGo() { const g = MONU.faro; if (!g) return; if (document.body.classList.contains('pista') && typeof PISTA !== 'undefined') { PISTA.off = true; setTimeout(faroGo, 1300); return; }
  faroInOff(); faroLeave(); const { p, up, east, north } = faroFrame(), tgt = p.clone().addScaledVector(up, 0.40);
  const to = tgt.clone().addScaledVector(north, 2.6).addScaledVector(east, -1.2).addScaledVector(up, 0.95);
  flight = { from: camera.position.clone(), to, tFrom: controls.target.clone(), tTo: tgt, t: 0, dur: 1.8, upFrom: camera.up.clone(), upTo: up };
  controls.autoRotate = false; focused = true; controls.enablePan = true; controls.minDistance = 0.02; controls.maxPolarAngle = Math.PI * 0.47;
  FARO_FX.t0 = performance.now() + 1500; faroUI('out'); }
/** 🔭 DESDE EL FARO: you stand in the lamp room; the view turns slowly over the sea and the road; the builders' names below */
function faroIn() { const g = MONU.faro; if (!g) return; faroLeave(); const { p, up, north } = faroFrame();
  const eye = p.clone().addScaledVector(up, 0.64).addScaledVector(north, -0.17), look = eye.clone().addScaledVector(north, -1).addScaledVector(up, -0.6);
  flight = { from: camera.position.clone(), to: eye, tFrom: controls.target.clone(), tTo: look, t: 0, dur: 1.5, upFrom: camera.up.clone(), upTo: up };
  FIN.a = 0; FIN.spin = 0.12; setTimeout(() => { if (MONU.faro) { FIN.on = true; controls.enabled = false; controls.autoRotate = false; for (const k of ['rot', 'lamp', 'label']) { const o = MONU.faro.userData[k]; if (o) o.visible = false; } } }, 1500);
  faroUI('in'); }
function faroInOff() { if (PVW.g) { globe.remove(PVW.g); PVW.g = null; } if (!FIN.on && !document.getElementById('faroIn')) return; FIN.on = false; controls.enabled = true;
  const g = MONU.faro; if (g) for (const k of ['rot', 'lamp', 'label']) { const o = g.userData[k]; if (o) o.visible = true; }
  const el = document.getElementById('faroIn'); if (el) el.remove(); document.documentElement.classList.remove('faroV'); }
function faroInStep(dt) { if (!FIN.on || !MONU.faro) return; FIN.a += FIN.spin * dt; const { p, up, east, north } = faroFrame();
  const dir = north.clone().multiplyScalar(-Math.cos(FIN.a)).addScaledVector(east, Math.sin(FIN.a)), eye = p.clone().addScaledVector(up, 0.64).addScaledVector(dir, 0.17);
  camera.position.copy(eye); controls.target.copy(eye.clone().add(dir).addScaledVector(up, -0.6)); setCamUp(up); camera.lookAt(controls.target); }
// the panels: outside = a button to go up; inside = the names + turn / leave
function faroUI(m) { let el = document.getElementById('faroIn'); if (el) el.remove(); el = document.createElement('div'); el.id = 'faroIn'; el.className = m;
  const H = hitos().find((x) => x.id === 'faro'), hs = H ? helpers(H) : [], mi = me ? hs.findIndex((x) => x[0] === me) : -1;
  if (m === 'out') el.innerHTML = '<button class="fi-up">🔭 SUBIR AL FARO</button><button class="fi-x">✕</button>';
  else { el.innerHTML = '<div class="fi-h"><b>🗼 DESDE EL FARO</b><span>Lo construyeron <b>' + fmt(hs.length) + '</b> corredores · 1.000.000 km</span></div>'
      + (mi >= 0 ? '<p class="fi-me">💛 Tu nombre está aquí: <b>#' + (mi + 1) + '</b> con <b>' + fmt(hs[mi][1]) + ' km</b></p>' : '')
      + '<input class="fi-q" placeholder="🔍 Busca un nombre…" maxlength="30"><div class="fi-list"></div>'
      + '<div class="fi-b"><button data-t="-1">◀</button><button data-t="0">⏸</button><button data-t="1">▶</button><button class="fi-out">🗼 VER DE FUERA</button><button class="fi-x">✕ SALIR</button></div>';
    const list = el.querySelector('.fi-list'), draw = (q) => { q = (q || '').trim().toLowerCase().replace(/^@/, '');
      const rows = hs.map((x, i) => [x, i]).filter(([x]) => !q || x[0].toLowerCase().includes(q)).slice(0, 400);
      list.innerHTML = rows.map(([[u, k], i]) => '<span class="' + (u === me ? 'me' : '') + '">' + (i < 3 ? ['🥇', '🥈', '🥉'][i] : '#' + (i + 1)) + ' @' + escH(u) + ' <em>' + fmt(k) + ' km</em></span>').join('') + (rows.length ? '' : '<span>Nadie con ese nombre</span>'); };
    draw(''); el.querySelector('.fi-q').oninput = (e) => draw(e.target.value);
    el.querySelectorAll('[data-t]').forEach((b) => (b.onclick = () => { const d = +b.dataset.t; FIN.spin = d === 0 ? (FIN.spin ? 0 : 0.12) : d * 0.6; if (d) setTimeout(() => { if (Math.abs(FIN.spin) === 0.6) FIN.spin = d * 0.12; }, 900); }));
    el.querySelector('.fi-out').onclick = () => faroGo(); }
  const up = el.querySelector('.fi-up'); if (up) up.onclick = () => faroIn();
  el.querySelector('.fi-x').onclick = () => { faroInOff(); };
  document.body.appendChild(el); document.documentElement.classList.add('faroV'); }
/** 🌉 how the Puente would look painted in a team's color (a preview at km 7,300 until the real one is built) */
const PVW = { g: null };
function puentePreview(code) { const H = hitos().find((x) => x.id === 'puente'), cc = CREWS[code]; if (!H || !cc) return;
  faroInOff(); faroLeave();
  const g = buildMonument('puente', cc.color, cc.name), lon = lonOf(H.km), pos = toVec(LAT - 5.0, lon, R * 1.0004); g.position.copy(pos); g.quaternion.setFromUnitVectors(Y, pos.clone().normalize());   // out at sea, away from the road (same spot as the real one)
  globe.add(g); PVW.g = g;
  const p = g.getWorldPosition(new THREE.Vector3()), up = p.clone().normalize(), east = Y.clone().cross(up).normalize(), north = up.clone().cross(east).normalize();
  const side = new THREE.Vector3(0, 0, 1).applyQuaternion(g.getWorldQuaternion(new THREE.Quaternion())), along = new THREE.Vector3(1, 0, 0).applyQuaternion(g.getWorldQuaternion(new THREE.Quaternion()));
  if (side.dot(north) > 0) side.negate(); if (along.dot(east) > 0) along.negate();   // and from the west end: the runners coming (from the west) stay out of the picture   // camera on the open-sea side: the road (to the north) stays behind the bridge
  const tgt = p.clone().addScaledVector(up, 0.32), to = tgt.clone().addScaledVector(side, 2.0).addScaledVector(along, 2.5).addScaledVector(up, 0.75);   // from the side: both arches in view
  flight = { from: camera.position.clone(), to, tFrom: controls.target.clone(), tTo: tgt, t: 0, dur: 1.8, upFrom: camera.up.clone(), upTo: up };
  controls.autoRotate = false; focused = true; controls.enablePan = true; controls.minDistance = 0.02; controls.maxPolarAngle = Math.PI * 0.47;
  const el = document.createElement('div'); el.id = 'faroIn'; el.className = 'out pv';
  el.innerHTML = '<span class="pv-t">🎨 Así quedaría el Puente si gana <b style="color:' + escH(cc.color) + '">' + escH(cc.name) + '</b><small>Se construye a los 2,500,000 km · el equipo que más km aporte lo pinta</small></span><button class="fi-x">✕</button>';
  el.querySelector('.fi-x').onclick = () => faroInOff(); document.body.appendChild(el); document.documentElement.classList.add('faroV'); }
document.getElementById('dock')?.addEventListener('click', () => { if (document.documentElement.classList.contains('faroV')) faroInOff(); }, true);   // ESPACIO · RUTA · CORRER leaves the Faro
// 🤝 COMUNIDAD right under 🗼 VER EL FARO (creator, 2026-12-06): during the tournament it opens on 🏆 Torneo
{ const cb = document.createElement('button'); cb.id = 'commTop'; cb.textContent = '🤝 COMUNIDAD';
  cb.onclick = () => openComm(typeof TORNEO !== 'undefined' && TORNEO && tPhase() !== 'fin' ? 'torneo' : 'hito'); document.body.appendChild(cb); }
// 💡 IDEAS under Comunidad and the Faro (creator, 2026-12-06): one tap to see and vote the players' ideas
{ const ib = document.createElement('button'); ib.id = 'ideasTop'; ib.textContent = '💡 IDEAS'; ib.onclick = () => openComm('ideas'); document.body.appendChild(ib); }
function faroBtn() { if (document.getElementById('faroBtn')) return; const b = document.createElement('button'); b.id = 'faroBtn'; b.textContent = '📍 IR A…'; b.onclick = spotMenu; document.body.appendChild(b); }
// 📍 IR A…: one tap takes you to each place/event of the map, already framed (no zooming by hand)
function spotList() { const L = [], pw = MONU.puente ? puenteWinner(hitos().find((x) => x.id === 'puente')) : null;
  if (MONU.faro) L.push(['faro', '🗼', 'El Faro', 'construido entre todos · 1,000,000 km']);
  if (MONU.puente) L.push(['puente', '🌉', 'El Gran Puente', pw && pw.name ? 'lo pintó ' + pw.name + (TORNEO && TORNEO.win_user ? ' · 🏆 @' + TORNEO.win_user : '') : 'el puente sobre el mar']);
  if (MONU.barco) L.push(['barco', '🚤', 'Muelle de barquitos', BARCO ? fmt(BARCO.n) + ' / ' + fmt(BARCO.goal) + ' inscritos' : 'la próxima carrera']);
  const H = hitos().find((x) => !x.done); if (H) L.push(['meta', '🚧', H.name || 'Próxima obra', 'se construye a los ' + fmt(H.goal) + ' km']);
  if (RUN[0]) L.push(['lider', '🥇', 'El líder', '@' + RUN[0].user]);
  if (me && RUN.some((x) => x.user === me)) L.push(['yo', '📍', 'Yo', '@' + me]);
  return L; }
function spotMenu() { let m = document.getElementById('spotMenu'); if (m) { m.remove(); return; }
  m = document.createElement('div'); m.id = 'spotMenu';
  m.innerHTML = '<b>📍 IR A…</b>' + spotList().map(([k, e, n, d]) => `<button data-k="${k}"><i>${e}</i><span>${escH(n)}<small>${escH(d)}</small></span></button>`).join('');
  m.querySelectorAll('button').forEach((x) => (x.onclick = () => { m.remove(); goSpot(x.dataset.k); }));
  document.body.appendChild(m); setTimeout(() => document.addEventListener('pointerdown', function off(e) { if (!m.contains(e.target) && e.target.id !== 'faroBtn') { m.remove(); } document.removeEventListener('pointerdown', off); }), 50); }
function goSpot(k) { spotOff();
  if (k === 'faro') return faroGo();
  if (k === 'lider') return RUN[0] && select(RUN[0].user);
  if (k === 'yo') return me && select(me);
  if (document.body.classList.contains('pista') && typeof PISTA !== 'undefined') { PISTA.off = true; setTimeout(() => goSpot(k), 1300); return; }
  try { document.getElementById('p6').style.display = 'none'; } catch (e) {} try { stopTour(); } catch (e) {} try { stopLive(); } catch (e) {} try { faroInOff(); } catch (e) {}
  if (typeof mode !== 'undefined' && mode !== 'space') { try { markMode('space'); } catch (e) {} }
  let p, dist = 1.1, hgt = 0.55, info = '';
  if (k === 'meta') { const H = hitos().find((x) => !x.done); if (!H) return; p = toVec(LAT + 1.3, lonOf(H.km), R); dist = 1.4; info = `🚧 Aquí se construirá ${H.name} cuando sumemos ${fmt(H.goal)} km entre todos`; }
  else { const g = MONU[k]; if (!g) return; p = g.position.clone();
    if (k === 'puente') { const pw = puenteWinner(hitos().find((x) => x.id === 'puente')); dist = 1.25; hgt = 0.45; info = pw && pw.name ? `🌉 El Puente de ${pw.name}: lo pintó el equipo ganador del Torneo del Puente${TORNEO && TORNEO.win_user ? ` · 🏆 campeón @${TORNEO.win_user}` : ''}` : '🌉 El Gran Puente'; }
    if (k === 'barco') { dist = 2.0; hgt = 0.9; info = '🚤 El muelle de la Carrera de Barquitos · toca el barco para inscribirte y diseñar el tuyo'; } }
  const up = p.clone().normalize(), north = Y.clone().addScaledVector(up, -up.y).normalize(), east = Y.clone().cross(up).normalize(), tgt = p.clone().addScaledVector(up, 0.12);
  if (innerWidth < innerHeight) { dist *= 1.6; hgt *= 1.6; }   // 📱 a tall phone screen sees less to the sides
  let to = tgt.clone().addScaledVector(north, -dist).addScaledVector(east, dist * 0.45).addScaledVector(up, hgt);
  if (k === 'puente') { const g = MONU.puente, side = new THREE.Vector3(0, 0, 1).applyQuaternion(g.quaternion).normalize(), along = new THREE.Vector3(1, 0, 0).applyQuaternion(g.quaternion).normalize();   // from the side, so the whole bridge, its colour and the banner show
    const zk = innerWidth < innerHeight ? 1.9 : 1; tgt.copy(p).addScaledVector(up, 0.4); to = tgt.clone().addScaledVector(side, 1.7 * zk).addScaledVector(along, 0.35).addScaledVector(up, 0.35 * zk); }
  flight = { from: camera.position.clone(), to, tFrom: controls.target.clone(), tTo: tgt, t: 0, dur: 1.8, upFrom: camera.up.clone(), upTo: up };
  controls.autoRotate = false; focused = true; controls.enablePan = true; controls.minDistance = 0.02; controls.maxPolarAngle = Math.PI * 0.47;
  spotBar(info, to);   // 🗺️ the flat map would cover the globe: keep the 3D view on while you look, with a bar to go back
  if (k === 'barco') setTimeout(() => { try { openBarco(); } catch (e) {} }, 2600); }
function spotOff() { document.documentElement.classList.remove('spotV'); const el = document.getElementById('spotBar'); if (el) el.remove(); clearInterval(spotOff.t); }
function spotBar(info, at) { spotOff(); document.documentElement.classList.add('spotV');
  const el = document.createElement('div'); el.id = 'spotBar'; el.innerHTML = `<span>${escH(info || '')}</span><button class="fi-x" title="Volver al mapa">✕</button>`;
  el.querySelector('button').onclick = spotOff; document.body.appendChild(el);
  spotOff.t = setInterval(() => { if (!flight && camera.position.distanceTo(at) > 4) spotOff(); }, 1000); }
document.getElementById('dock')?.addEventListener('click', () => { if (document.documentElement.classList.contains('spotV')) spotOff(); }, true);
window.goSpot = goSpot;
setTimeout(placeMonuments, 4000); setInterval(placeMonuments, 120000);
// the community panel (reuses the 🎉 MÁS panel box)
function commPanel(title, html) { try { faroInOff(); } catch (e) {} const box = document.getElementById('p6'); box.querySelector('h2').innerHTML = title; const b = box.querySelector('.p6b'); b.innerHTML = html; box.style.display = 'grid'; return b; }
const lastPlaceOf = (km) => { const k = km % LAP; let p = null; for (const q of PLACES) if (k >= q[0]) p = q; return p; };
const nextPlaceOf = (km) => { const k = km % LAP; return PLACES.find((q) => q[0] > k) || PLACES[0]; };
async function openComm(tab = 'hito') {
  const r = me && RUN.find((x) => x.user === me), H = hitos(), cur = H[H.length - 1];
  const tabs = [['hito', '🧱 Meta'], ['ideas', '💡 Ideas'], ['torneo', '🏆 Torneo'], ['crew', '🤝 Equipo'], ['muro', '💬 Muro'], ['resc', '🛟 Rescates']];
  const head = `<div class="ctabs">${tabs.map(([k, t]) => `<button data-ct="${k}" class="${k === tab ? 'on' : ''}">${t}</button>`).join('')}</div>`;
  let html = '';
  if (tab === 'hito') {
    const pct = Math.min(100, cur.have / cur.goal * 100), hs = helpers(cur), mine = r ? hs.findIndex((x) => x[0] === r.user) : -1;
    html = `<p class="p6big">${cur.done ? '✅ ' : ''}${cur.name}</p><p class="small">${cur.lead}: cuando entre todos corramos <b>${fmt(cur.goal)} km</b>, aparece en el mapa (km ${fmt(cur.km)}) con los nombres de todos los que ayudaron. Se queda para siempre.</p>
      <div class="hbar"><i style="width:${pct.toFixed(1)}%"></i><span>${fmt(cur.have)} / ${fmt(cur.goal)} km · ${pct.toFixed(1)}%</span></div>
      <p class="small">👥 Ya ayudaron <b>${hs.length}</b> corredores${mine >= 0 ? ` · tú: <b>${fmt(hs[mine][1])} km</b> (#${mine + 1})` : r ? ' · <b>¡comenta para ayudar!</b>' : ''}</p>
      ${cur.id === 'puente' && TORNEO ? puenteTorneoHtml(cur, r) : ''}${cur.id === 'puente' && !TORNEO ? (() => { const cb = crewBoard(cur), myc = r && crewOf(r.user); return `<p class="p6big">🎨 El equipo que más km aporte pinta el Puente de su color</p>` + (cb.length ? cb.slice(0, 5).map(([code, cc, k], i) => `<div class="p6row ${myc && myc.code === code ? 'me' : ''}" ${cur.done ? '' : `data-pv="${escH(code)}"`}><i>${i ? '#' + (i + 1) : '🎨'}</i><span><b style="color:${escH(cc.color)}">${escH(cc.name)}</b><small>${i ? '' : (cur.done ? 'pintó el Puente' : 'hoy lo pintaría de su color')}</small></span><b>${fmt(k)} km</b></div>`).join('') : '<p class="small">Aún ningún equipo aporta km. ¡Arma el tuyo en 🤝 Equipo!</p>') + (cb.length && !cur.done ? `<button class="p6row pvbtn" data-pv="${escH(cb[0][0])}"><i>👀</i><span>VER CÓMO QUEDARÍA<small>con el color de ${escH(cb[0][1].name)} · toca cualquier equipo para ver el suyo</small></span></button>` : '') + (myc ? '' : '<p class="small">👉 Arma un equipo de 5 en la pestaña 🤝 Equipo para pintarlo.</p>'); })() : ''}
      <div class="hnames">${hs.slice(0, 30).map(([u, k], i) => `<span class="${u === me ? 'me' : ''}">${i < 3 ? ['🥇', '🥈', '🥉'][i] : ''}@${escH(u)} <em>${fmt(k)}</em></span>`).join('')}${hs.length > 30 ? `<span>y ${hs.length - 30} más…</span>` : ''}</div>`
      + H.filter((x) => x.done).map((x) => `<button class="p6row" data-monu="${x.id}"><i>${x.name.split(' ')[0]}</i><span>${x.name.slice(x.name.indexOf(' ') + 1)}<small>Construido el ${new Date(x.done * 60000).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', timeZone: 'America/Mexico_City' })} por ${helpers(x).length} corredores · toca para verlo</small></span></button>`).join('');
  }
  if (tab === 'torneo') { if (!TORNEO) await loadTorneo(); html = torneoHtml(); }
  if (tab === 'crew') {
    const c = r && crewOf(r.user), ws = weekStartMin(), score = (cc) => (cc.members || []).reduce((a, u) => { const x = RUN.find((q) => q.user.toLowerCase() === u); if (!x) return a; try { return a + Math.max(0, kmAbs(x, nowMin()) - kmAbs(x, ws)); } catch (e) { return a; } }, 0);
    const rank = Object.entries(CREWS).map(([code, cc]) => [code, cc, score(cc)]).sort((p, q) => q[2] - p[2]);
    html = c ? `<p class="p6big" style="color:${escH(c.color)}">🤝 ${escH(c.name)}</p><p class="small">Sus km de esta semana se suman. Son <b>${c.members.length}/5</b> · código para invitar: <b>${c.code}</b></p>
        <div class="p6add"><input readonly value="lagranvuelta.com/?equipo=${c.code}"><button class="ebtn" id="crewShare">📤 INVITAR</button></div>
        ${c.members.map((u) => { const x = RUN.find((q) => q.user.toLowerCase() === u); return `<div class="p6row ${u === me.toLowerCase() ? 'me' : ''}"><i>🏃</i><span>@${escH(u)}<small>${x ? (isRunning(x) ? 'corriendo' : 'caminando') + ' · #' + x.pos : 'aún no corre'}</small></span></div>`; }).join('')}
        ${crewCardHtml(c.code, c, false)}
        <div class="qchat"><b>💬 CHAT DEL EQUIPO</b> <small>un toque y les llega a tu equipo</small><div class="qbtns">${QUICK.map((q, i) => `<button class="ebtn" data-q="${i}">${q}</button>`).join('')}</div><div class="qlist"><p class="small">Cargando…</p></div></div>
        <details class="crewColD"><summary>💬 ¿Por qué unirse a ${escH(c.name)}? (lo escribe quien lo creó)</summary><textarea id="crewPitch" maxlength="120" rows="2" placeholder="Ej.: Corremos todos los días a las 8 pm y vamos por el Puente 🔥">${escH(c.pitch || '')}</textarea><button class="ebtn" id="crewPitchGo">GUARDAR MENSAJE</button></details>
        <details class="crewColD"><summary>🎨 Cambiar el color del equipo</summary>${crewPalHtml(c.color)}<button class="ebtn" id="crewRecolor">GUARDAR COLOR</button><p class="small">Solo quien creó el equipo puede cambiarlo.</p></details>
        <button class="ebtn" id="crewLeave" style="margin-top:8px">Salir del equipo</button>`
      : `<p class="small">Arma un equipo de hasta <b>5 corredores</b>: sus km de la semana se suman y compiten contra los demás equipos. ¡Cada lunes empieza de nuevo!</p>
        ${crewOpenHtml(null)}<p class="p6big" style="margin-top:10px">➕ O crea el tuyo</p>
        <div class="p6add"><input id="crewName" maxlength="20" placeholder="Nombre del equipo"></div>${crewPalHtml('')}<button class="ebtn big" id="crewNew">🤝 CREAR EQUIPO</button>
        <div class="p6add"><input id="crewCode" maxlength="5" placeholder="Código de un amigo" style="text-transform:uppercase"><button class="ebtn" id="crewJoin">ENTRAR</button></div>`;
    html += `<p class="p6big">🏆 Equipos de la semana</p>` + (rank.length ? rank.slice(0, 10).map(([code, cc, k], i) => `<div class="p6row ${c && c.code === code ? 'me' : ''}"><i>${i < 3 ? ['🥇', '🥈', '🥉'][i] : '#' + (i + 1)}</i><span><b style="color:${escH(cc.color)}">${escH(cc.name)}</b><small>${(cc.members || []).length}/5 · ${(cc.members || []).map((u) => '@' + escH(u)).join(' ')}</small></span><b>${fmt(k)} km</b></div>`).join('') : '<p class="small">Todavía no hay equipos. ¡Crea el primero!</p>');
  }
  if (tab === 'muro') {
    const k = r ? kmNow(r) : 0, nxt = nextPlaceOf(k), last = r ? lastPlaceOf(k) : null;
    let msgs = []; try { msgs = await rpc('lgv_wall', { p_place: nxt[1] }, true); } catch (e) {}
    html = `<p class="small">Los que ya pasaron por <b>${placeTxt(nxt[1])}</b> te dejaron esto. ${r ? `Tu corredor llega en <b>${fmt(Math.max(0, (nxt[0] - k % LAP)))} km</b>.` : ''}</p>
      ${(msgs || []).length ? msgs.map(([u, m]) => `<div class="p6row"><i>💬</i><span>${escH(m)}<small>— @${escH(u)}</small></span></div>`).join('') : '<p class="small">Nadie ha dejado mensaje aquí todavía.</p>'}
      ${last && me && token ? `<p class="p6big">✍️ Deja tu mensaje en ${placeTxt(last[1])}</p><p class="small">Lo leen todos los que vienen detrás de ti. Máx. 80 letras, sin links.</p>
        <div class="p6add"><input id="wallT" maxlength="80" placeholder="¡Ánimo, ya casi llegan!"><button class="ebtn" id="wallGo">✍️ DEJAR</button></div>` : '<p class="small">🔎 Verifica tu @ para dejar mensajes en las ciudades por las que pasas.</p>'}`;
    commPanel('🤝 COMUNIDAD', head + html).dataset.place = last ? last[1] : '';
  }
  if (tab === 'ideas') html = '<p class="small">💡 Propón cosas para el juego y <b>vota las de los demás</b> (toca ▲). La más votada se hace. Tocar otra vez quita tu voto.</p><div class="cideas"><div class="ciform"></div><div class="cilist"><p class="small">Cargando ideas…</p></div></div>';
  if (tab === 'resc') {
    if (token) try { RESC = await rpc('lgv_rescued', { p_token: token }); } catch (e) {}
    try { HERO = await rpc('lgv_rescue_board', {}); } catch (e) {}
    const walk = RUN.filter((x) => !x.fant && !x.noche && !isRunning(x) && x.user !== me).sort((p, q) => q.km - p.km).slice(0, 15);
    html = `<p class="small">🛟 Una vez al día puedes regalarle <b>1 hora</b> a alguien que va caminando sin horas. A ti no te cuesta nada${RESC ? ` · has rescatado a <b>${RESC.given}</b>` : ''}.</p>`
      + (RESC && RESC.by && RESC.by.length ? `<p class="small">💛 Te rescataron: ${RESC.by.map(([u]) => '@' + escH(u)).join(', ')}</p>` : '')
      + (RESC && RESC.today ? '<p class="p6big">✅ Ya rescataste a alguien hoy</p>' : '')
      + (typeof heroHtml === 'function' ? heroHtml() : '')
      + (walk.length ? '<p class="small" style="margin-top:10px"><b>🚶 Van caminando</b> · toca a alguien para ver su corredor</p>' : '')
      + (!(me && token) ? '<p class="small" style="background:#FFF4C2;border:2px solid var(--ink);border-radius:10px;padding:6px 8px">🔎 Para rescatar tienes que <b>verificar tu @</b> en este aparato (en tu ficha: «✋ SOY YO · VERIFICARME»). Toca a alguien para ver su corredor.</p>' : '')
      + walk.map((x) => `<div class="p6row" data-u="${escH(x.user)}" style="cursor:pointer"><i>🚶</i><span>@${escH(x.user)}<small>#${x.pos} · ${fmt(x.km)} km · caminando</small></span>${me && token && !(RESC && RESC.today) ? `<button class="ebtn" data-resc="${escH(x.user)}">🛟</button>` : ''}</div>`).join('');
  }
  const b = tab === 'muro' ? document.querySelector('#p6 .p6b') : commPanel('🤝 COMUNIDAD', head + html);
  b.querySelectorAll('[data-ct]').forEach((x) => (x.onclick = () => openComm(x.dataset.ct)));
  if (tab === 'ideas') commIdeas(b);
  b.querySelectorAll('[data-u]').forEach((x) => (x.onclick = () => { document.getElementById('p6').style.display = 'none'; select(x.dataset.u); setMode('run'); }));
  b.querySelectorAll('.tjoin').forEach((x) => (x.onclick = async () => { if (!token) { toast('🔐 Primero verifica tu @ (toca «Este es tu corredor» en tu ficha)', 5000); return; }
    if (!crewOf(me)) { toast('🤝 Primero únete a un equipo', 4000); openComm('crew'); return; }
    x.disabled = true; let j = null; try { j = await rpc('lgv_torneo_join', { p_token: token }, true); } catch (e) { j = { error: e.message }; }
    if (j && j.error) toast('⚠️ ' + j.error, 4500); else if (j) { TORNEO = j; TORNEO._t = Date.now() / 1000; toast('🏆 ¡Inscrito en el Torneo del Puente!', 4000); } openComm('torneo'); }));
  b.querySelectorAll('.tplay').forEach((x) => (x.onclick = () => { document.getElementById('p6').style.display = 'none'; window.__hubGo && window.__hubGo('race'); }));
  b.querySelectorAll('[data-pv]').forEach((x) => (x.onclick = () => { document.getElementById('p6').style.display = 'none'; puentePreview(x.dataset.pv); }));
  b.querySelectorAll('[data-monu]').forEach((x) => (x.onclick = () => { const g = MONU[x.dataset.monu]; if (!g) return; document.getElementById('p6').style.display = 'none'; try { stopTour(); stopLive(); } catch (e) {} if (x.dataset.monu === 'faro') FARO_FX.t0 = performance.now() + 1200; flyTo(g.position.clone().addScaledVector(g.position.clone().normalize(), 0.45), 2.4, 0.3); }));
  b.querySelectorAll('[data-resc]').forEach((x) => (x.onclick = async (ev) => { ev.stopPropagation(); x.disabled = true;
    try { await rpc('lgv_rescue', { p_token: token, p_target: x.dataset.resc }); toast(`🛟 ¡Rescataste a @${x.dataset.resc}! Recibe 1 hora en unos minutos`, 5000); openComm('resc'); }
    catch (e) { x.disabled = false; toast('🛟 ' + soon(e, 'El rescate'), 4500); } }));
  const q = (id) => b.querySelector('#' + id);
  if (q('wallGo')) q('wallGo').onclick = async () => { try { await rpc('lgv_wall_post', { p_token: token, p_place: b.dataset.place, p_msg: q('wallT').value }); toast('✍️ ¡Mensaje dejado! Lo leerán los que vienen detrás', 4500); q('wallT').value = ''; }
    catch (e) { toast('💬 ' + soon(e, 'El muro'), 4500); } };
  b.querySelectorAll('.cpal button').forEach((x) => (x.onclick = () => { if (x.disabled) return; x.parentNode.querySelectorAll('button').forEach((y) => y.classList.toggle('on', y === x)); x.parentNode.dataset.v = x.dataset.c; }));
  b.querySelectorAll('[data-join]').forEach((x) => (x.onclick = () => joinCrew(x.dataset.join)));
  b.querySelectorAll('[data-q]').forEach((x) => (x.onclick = async () => { x.disabled = true; try { await rpc('lgv_crew_say', { p_token: token, p_k: +x.dataset.q }); toast('💬 ¡Enviado a tu equipo!', 2500); qchatLoad(b); } catch (e) { toast('💬 ' + soon(e, 'El chat del equipo'), 4000); } setTimeout(() => (x.disabled = false), 4000); }));
  if (b.querySelector('.qlist')) qchatLoad(b);
  if (q('crewPitchGo')) q('crewPitchGo').onclick = async () => { try { await rpc('lgv_crew_pitch', { p_token: token, p_pitch: q('crewPitch').value }); await loadCrews(); openComm('crew'); toast('💬 ¡Mensaje guardado! Lo verán en la lista de equipos', 4000); } catch (e) { toast('💬 ' + soon(e, 'El mensaje del equipo'), 4500); } };
  if (q('crewRecolor')) q('crewRecolor').onclick = async () => { const v = b.querySelector('.crewColD .cpal').dataset.v; if (!v) return toast('🎨 Elige un color', 3000);
    try { await rpc('lgv_crew_color', { p_token: token, p_color: v }); await loadCrews(); openComm('crew'); toast('🎨 ¡Color cambiado!', 3500); } catch (e) { toast('🎨 ' + soon(e, 'Cambiar el color'), 4500); } };
  if (q('crewNew')) q('crewNew').onclick = async () => { if (!token) return toast('🔎 Verifica tu @ primero', 4000);
    const col = (b.querySelector('.cpal') || {}).dataset; if (!col || !col.v) return toast('🎨 Elige un color para tu equipo', 3500);
    try { await rpc('lgv_crew_create', { p_token: token, p_name: q('crewName').value, p_color: col.v }); await loadCrews(); openComm('crew'); toast('🤝 ¡Equipo creado! Invita a 4 amigos con el código', 5000); }
    catch (e) { toast('🤝 ' + soon(e, 'Los equipos'), 4500); } };
  if (q('crewJoin')) q('crewJoin').onclick = () => joinCrew(q('crewCode').value);
  if (q('crewLeave')) q('crewLeave').onclick = async () => { if (!confirm('¿Salir de tu equipo?')) return; try { await rpc('lgv_crew_leave', { p_token: token }); await loadCrews(); openComm('crew'); } catch (e) { toast('🤝 ' + soon(e, 'Los equipos'), 4500); } };
  if (q('crewShare')) q('crewShare').onclick = () => { const c = crewOf(me), url = `https://lagranvuelta.com/?equipo=${c.code}`, t = `🤝 Únete a mi equipo «${c.name}» en La Gran Vuelta: ${url}`;
    if (navigator.share) navigator.share({ text: t }).catch(() => {}); else { try { navigator.clipboard.writeText(t); toast('🔗 Link copiado', 3000); } catch (e) {} } };
}
const weekStartMin = () => { const d = new Date(Date.now() - 6 * 3600e3), off = (d.getUTCDay() + 6) % 7; return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - off) / 60000 + 360; };
async function loadCrews() { if (!ONLINE) return; try { const j = await rpc('lgv_crews', {}); if (j && typeof j === 'object' && !Array.isArray(j)) CREWS = j; } catch (e) {} }
async function joinCrew(code) { if (!me || !token) { toast('🔎 Verifica tu @ para entrar a un equipo', 4500); return; }
  try { await rpc('lgv_crew_join', { p_token: token, p_code: String(code || '').trim() }); await loadCrews(); const tor = typeof TORNEO !== 'undefined' && TORNEO && tPhase() === 'ins' && !TORNEO.me_in; openComm(tor ? 'torneo' : 'crew'); toast(tor ? '🤝 ¡Ya estás en el equipo! Ahora inscríbete al torneo 🏆' : '🤝 ¡Ya estás en el equipo!', 4500); }
  catch (e) { toast('🤝 ' + soon(e, 'Los equipos'), 4500); } }
setTimeout(loadCrews, 3000); setInterval(loadCrews, 300000);
{ const q = new URLSearchParams(location.search).get('equipo'); if (q) setTimeout(() => joinCrew(q), 6000); }
// 💛 somebody rescued you: say so once
setTimeout(async () => { if (!ONLINE || !token) return; try { RESC = await rpc('lgv_rescued', { p_token: token }); const by = (RESC && RESC.by) || [];
  const seen = +(localStorage.getItem('lgv_resc_seen') || 0), fresh = by.filter(([, t]) => t > seen);
  if (fresh.length) { toast(`🛟 ¡${fresh.map(([u]) => '@' + u).join(', ')} te ${fresh.length > 1 ? 'rescataron' : 'rescató'}! +${fresh.length} h en tu tanque 💛`, 7000); localStorage.setItem('lgv_resc_seen', String(Math.max(...fresh.map((x) => x[1])))); } } catch (e) {} }, 7000);
document.getElementById('commBtn').onclick = (e) => { e.stopPropagation(); openComm('hito'); };
window.__more = [['comm', '🤝', 'Comunidad', 'Meta de todos, equipos, muro y rescates'], ...(window.__more || [])];
{ const prev = window.__hubGo; window.__hubGo = (id) => (id === 'comm' ? openComm('hito') : prev && prev(id)); }
if (location.hash === '#commdemo') window.__comm = { open: openComm, hitos, convoys, crews: (c) => (CREWS = c), torneo: (x) => { TORNEO = x; if (x) TORNEO._t = Date.now() / 1000; }, monu: MONU, fly: flyTo, cam: () => camera, THREE, draw: () => { renderer.render(scene, camera); labels.render(scene, camera); }, ctl: () => controls, setUp: (v) => setCamUp(v) };

// 🆕 NOVEDADES (creator, 2026-12-04): every update gets a red dot with a number on ☰, and the updated options are marked in the
// menu until you open them. To announce a new one, add a line at the top of NEWS with a new k (id = the menu option it opens).
var NEWS = [
  { k: 'barco1', id: '_barco', t: '🚤 Carrera de barquitos', d: 'Inscríbete en el muelle junto a Veracruz. Rema por tu país: arranca cuando seamos 100' },
  { k: 'salto1', id: '_salto', t: '🦔 Nuevo minijuego: SALTA ERIZOS', d: 'Salta erizos, conos y charcos. Llega a 400 m = +15 min (idea de @luisferng1)' },
  { k: 'tramo5', id: null, t: '⚡ 5 tramos turbo al día', d: 'Antes eran 3 (idea de @fer.riv.roj4s)' },
  { k: 'rebase6', id: null, t: '🏁 Premio por rebasar', d: 'Cada rebase = 10 min a +5 km/h, hasta 6 al día (idea de @itzae_013)' },
  { k: 'flash10', id: 'vFlash', t: '⚡ Relámpago con premio', d: 'Los 10 primeros del sábado ganan 1 hora de TURBO a 80 km/h (idea de @fer.riv.roj4s)' },
  { k: 'comm1', id: 'H:comm', t: '🤝 Comunidad', d: 'Equipos de 5, muro de cada ciudad y rescates' },
  { k: 'look2', id: 'vLook', t: '🎨 Personalízalo', d: '8 cabezas, ropa, tenis y 7 mascotas nuevas para desbloquear' },
  { k: 'fast1', id: null, t: '🚀 Más fluido', d: 'El juego ya no se traba tanto en el celular' }];
function newsSeenSet() { try { return new Set(JSON.parse(localStorage.getItem('lgv_news') || '[]')); } catch (e) { return new Set(); } }
function newsUnseen() { const s = newsSeenSet(); return NEWS.filter((n) => !s.has(n.k)); }
function newsSeen(k) { const s = newsSeenSet(); s.add(k); try { localStorage.setItem('lgv_news', JSON.stringify([...s])); } catch (e) {} newsBadge(); }
function newsBadge() { const btn = document.getElementById('menuBtn'); if (!btn) return; let d = btn.querySelector('.nbadge'); const n = newsUnseen().length;
  if (!n) { if (d) d.remove(); return; } if (!d) { d = document.createElement('span'); d.className = 'nbadge'; btn.appendChild(d); } d.textContent = n; }
newsBadge();

// ---------------------------------------------------------------- 🚤 CARRERA DE BARQUITOS · INSCRIPCIÓN (creator, 2026-12-09)
// A dock with a little boat in the Gulf next to Veracruz, with a label you can tap from space. You sign up with your verified @ and
// row for your country (players.country). When `goal` (100) have signed up, the race starts (same system as La Gran Vuelta:
// comments = km; at each city the last ones drop out). Server: supabase/paquete19_barquitos.sql.
var BARCO = null;
var BARCO_FAKE = false;
const BOAT_T = [['velero', '⛵ Velero'], ['lancha', '🚤 Lancha'], ['pirata', '🏴‍☠️ Pirata'], ['yate', '🛥️ Yate'], ['canoa', '🛶 Canoa'], ['vikingo', '🪓 Vikingo']];
const BOAT_C = ['#E8243C', '#FF8A1F', '#FFD23F', '#3DDC84', '#1FA2FF', '#7B4DFF', '#FF5FA8', '#FFFFFF', '#1A0A10', '#8B5A2B', '#D4AF37'];
const BOAT_SF = [['PIRATA', '🏴‍☠️', 'Pirata'], ['ARCOIRIS', '🏳️‍🌈', 'Arcoíris'], ['META', '🏁', 'Meta'], ['BLANCA', '🏳️', 'Blanca']];
const BOAT_P = [['', '🚫', 'Sin mascota'], ['loro', '🦜', 'Loro'], ['gato', '🐱', 'Gato'], ['perro', '🐶', 'Perro'], ['pato', '🦆', 'Pato'], ['pulpo', '🐙', 'Pulpo'], ['tiburon', '🦈', 'Tiburón']];
const BOAT_V = [['', '◻️', 'Lisa'], ['rayas', '〰️', 'Rayas'], ['estrellas', '⭐', 'Estrellas'], ['corazones', '❤️', 'Corazones'], ['calavera', '☠️', 'Calavera'], ['llamas', '🔥', 'Llamas']];
const BOAT_E = [['', '🚫', 'Sin estela'], ['burbujas', '🫧', 'Burbujas'], ['chispas', '✨', 'Chispas'], ['fuego', '🔥', 'Fuego'], ['arcoiris', '🌈', 'Arcoíris']];
// 🔓 things you unlock with km (your comments): key → km needed
const BOAT_LOCK = { 'c:#D4AF37': 1000, 'p:pulpo': 300, 'p:tiburon': 1000, 'v:calavera': 300, 'v:llamas': 600, 'e:fuego': 300, 'e:arcoiris': 2000 };
function barcoMyKm() { try { if (!me) return 0; const r = RUN.find((x) => x.user && x.user.toLowerCase() === me.toLowerCase()); return r ? Math.floor(r.km) : 0; } catch (e) { return 0; } }
function boatLocked(key) { const need = BOAT_LOCK[key]; return need && barcoMyKm() < need ? need : 0; }
function boatFlag(f, cc) { const k = f || cc; const x = BOAT_SF.find((q) => q[0] === k); return x ? x[1] : (k && flagOf(k)) || '🏳️'; }
function boatOf(b, cc) { const d = { t: 'velero', h: '#E8243C', s: '#FFFFFF', f: cc || null, n: '', p: '', v: '', e: '' }; if (!b || typeof b !== 'object') return d;
  const ok = (L, v) => (L.some((x) => x[0] === v) ? v : '');
  return { t: BOAT_T.some((x) => x[0] === b.t) ? b.t : d.t, h: /^#[0-9A-F]{6}$/i.test(b.h || '') ? b.h : d.h, s: /^#[0-9A-F]{6}$/i.test(b.s || '') ? b.s : d.s, f: b.f || d.f, n: b.n || '',
    p: ok(BOAT_P, b.p || ''), v: ok(BOAT_V, b.v || ''), e: ok(BOAT_E, b.e || '') }; }
let BSV = 0;
// 2D cartoon boat (SVG) from a design {t,h,s,f,n,p,v,e}
function boatSVG(b, w, cc) { const O = 'stroke="#1A0A10" stroke-width="3" stroke-linejoin="round"', H = b.h, S = b.s, F = boatFlag(b.f, cc), id = 'bp' + (++BSV);
  const T = {
    velero: { m: `<line x1="60" y1="12" x2="60" y2="56" ${O}/>`, sl: [['M63 16 L63 52 L98 52 Z', 74, 42], ['M57 22 L57 52 L32 52 Z', 49, 44]], hu: 'M10 55 L110 55 L95 72 L25 72 Z', fx: 60, fy: 12, dx: 88, dy: 50 },
    lancha: { m: `<line x1="26" y1="30" x2="26" y2="56" ${O}/>`, sl: [['M44 42 L74 42 L80 54 L40 54 Z', 60, 48]], x: `<path d="M50 45 L70 45 L73 51 L48 51 Z" fill="#BFE9FF" stroke="#1A0A10" stroke-width="2"/>`, hu: 'M8 56 L112 50 L100 72 L20 72 Z', fx: 26, fy: 30, dx: 92, dy: 47 },
    pirata: { m: `<line x1="46" y1="6" x2="46" y2="54" ${O}/><line x1="80" y1="14" x2="80" y2="54" ${O}/>`, sl: [['M30 14 Q46 20 62 14 L62 36 Q46 42 30 36 Z', 46, 26], ['M68 22 Q80 27 92 22 L92 42 Q80 47 68 42 Z', 80, 33]], hu: 'M6 48 L26 54 L92 54 L114 44 L102 76 L22 76 Z', x2: '<circle cx="40" cy="64" r="3" fill="#1A0A10"/><circle cx="58" cy="64" r="3" fill="#1A0A10"/><circle cx="76" cy="64" r="3" fill="#1A0A10"/>', fx: 46, fy: 6, dx: 100, dy: 42 },
    yate: { m: `<line x1="84" y1="22" x2="84" y2="38" ${O}/>`, sl: [['M30 38 h62 v16 h-62 Z', 61, 46], ['M42 26 h38 v13 h-38 Z', 61, 32]], x: '<rect x="36" y="43" width="50" height="5" fill="#BFE9FF" stroke="#1A0A10" stroke-width="2"/>', hu: 'M6 56 L114 56 L104 72 L18 72 Z', fx: 84, fy: 22, dx: 102, dy: 51 },
    canoa: { m: `<line x1="60" y1="30" x2="60" y2="62" ${O}/><line x1="30" y1="40" x2="48" y2="76" ${O}/>`, sl: [['M44 72 a4 7 -28 1 0 8 -10 a4 7 -28 1 0 -8 10 Z', 48, 70]], hu: 'M8 58 Q60 82 112 58 Q104 72 60 74 Q16 72 8 58 Z', x2: `<path d="M20 62 Q60 74 100 62" fill="none" stroke="${S}" stroke-width="3"/>`, fx: 60, fy: 30, dx: 84, dy: 60 },
    vikingo: { m: `<line x1="60" y1="8" x2="60" y2="56" ${O}/>`, sl: [['M36 16 h48 v32 h-48 Z', 60, 32]], hu: 'M12 44 Q18 72 60 72 Q102 72 108 44 L100 56 Q60 62 20 56 Z', x2: `<path d="M108 44 q6 -10 0 -16 q-8 2 -6 10" fill="${H}" ${O}/><circle cx="36" cy="60" r="5" fill="${S}" ${O}/><circle cx="60" cy="62" r="5" fill="${S}" ${O}/><circle cx="84" cy="60" r="5" fill="${S}" ${O}/>`, fx: 60, fy: 8, dx: 26, dy: 50 } }[b.t] || null;
  if (!T) return '';
  const pat = { rayas: `<pattern id="${id}" width="10" height="10" patternUnits="userSpaceOnUse"><rect width="10" height="5" fill="${H}" opacity=".85"/></pattern>`,
    estrellas: `<pattern id="${id}" width="14" height="14" patternUnits="userSpaceOnUse"><text x="2" y="11" font-size="9" fill="#FFD23F">★</text></pattern>`,
    corazones: `<pattern id="${id}" width="14" height="14" patternUnits="userSpaceOnUse"><text x="2" y="11" font-size="9" fill="#FF3B6B">♥</text></pattern>`,
    llamas: `<linearGradient id="${id}" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#FF3B1F"/><stop offset=".45" stop-color="#FFB21F" stop-opacity=".9"/><stop offset=".75" stop-color="#FFB21F" stop-opacity="0"/></linearGradient>` }[b.v] || '';
  let sails = '';
  for (const [d, cx, cy] of T.sl) { sails += `<path d="${d}" fill="${S}" ${O}/>`;
    if (b.t === 'vikingo' && !b.v) sails += `<rect x="36" y="22" width="48" height="6" fill="${H}"/><rect x="36" y="36" width="48" height="6" fill="${H}"/>`;
    if (pat) sails += `<path d="${d}" fill="url(#${id})"/>`;
    if (b.v === 'calavera') sails += `<text x="${cx}" y="${cy}" font-size="11" text-anchor="middle" dominant-baseline="middle">☠️</text>`; }
  const tr = { burbujas: '<circle cx="6" cy="66" r="3" fill="#fff" stroke="#1FA2FF" stroke-width="1.5"/><circle cx="13" cy="61" r="2" fill="#fff" stroke="#1FA2FF" stroke-width="1.5"/><circle cx="3" cy="58" r="1.6" fill="#fff" stroke="#1FA2FF" stroke-width="1.2"/>',
    chispas: '<text x="1" y="62" font-size="10">✨</text>', fuego: '<path d="M2 68 Q6 56 10 64 Q12 54 18 66 Q14 72 2 68 Z" fill="#FF8A1F" stroke="#1A0A10" stroke-width="2"/><path d="M6 67 Q9 61 12 66 Z" fill="#FFD23F"/>',
    arcoiris: '<path d="M0 70 Q10 56 20 66" fill="none" stroke="#E8243C" stroke-width="3"/><path d="M0 73 Q10 60 20 69" fill="none" stroke="#FFD23F" stroke-width="3"/><path d="M0 76 Q10 64 20 72" fill="none" stroke="#1FA2FF" stroke-width="3"/>' }[b.e] || '';
  const pet = b.p ? `<text x="${T.dx}" y="${T.dy}" font-size="13" text-anchor="middle" dominant-baseline="middle">${(BOAT_P.find((x) => x[0] === b.p) || [])[1] || ''}</text>` : '';
  return `<svg viewBox="0 0 120 90" width="${w}" height="${Math.round(w * .75)}" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><defs>${pat}</defs><path d="M0 74 q10 -5 20 0 t20 0 t20 0 t20 0 t20 0 t20 0 V90 H0 Z" fill="#7FD3FF"/>${tr}${T.m}${sails}${T.x || ''}<path d="${T.hu}" fill="${H}" ${O}/>${T.x2 || ''}${pet}<text x="${T.fx + 2}" y="${T.fy + 1}" font-size="15" dominant-baseline="middle">${F}</text></svg>`; }
function barcoPaint() { const g = MONU.barco; if (!g || !g.userData.mats) return; const b = BARCO && BARCO.my_boat ? boatOf(BARCO.my_boat) : null;
  if (b) { const m = g.userData.mats; try { m.hull.forEach((x) => x.color.set(b.h)); m.sail.color.set(b.s); } catch (e) {} }
  barcoFleet3D(); }
// ⚓ the fleet floating next to the dock on the 3D globe: up to 12 boats in their own colours
function barcoFleet3D() { const g = MONU.barco; if (!g) return; const F = (BARCO && BARCO.fleet) || [];
  const sig = F.slice(0, 12).map((x) => x.u + (x.b ? x.b.h + x.b.s : '')).join('|'); if (g.userData.fsig === sig) return; g.userData.fsig = sig;
  if (g.userData.fleet) { g.remove(g.userData.fleet); g.userData.fleet.traverse((o) => { if (o.geometry) o.geometry.dispose(); }); }
  const fl = new THREE.Group(); g.add(fl); g.userData.fleet = fl;
  F.slice(0, 12).forEach((x, i) => { const b = boatOf(x.b, x.c), bt = new THREE.Group();
    const hull = outline(new THREE.Mesh(new THREE.BoxGeometry(2.6, .7, 1.1), toon(new THREE.Color(b.h).getHex())), 1.06); hull.position.y = .2; bt.add(hull);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(.08, .08, 2.4, 6), toon(0x6A4A2A)); mast.position.y = 1.5; bt.add(mast);
    const sail = outline(new THREE.Mesh(new THREE.ConeGeometry(.9, 2, 3), toon(new THREE.Color(b.s).getHex())), 1.05); sail.scale.z = .12; sail.position.set(.45, 1.6, 0); bt.add(sail);
    const col = i % 4, row = Math.floor(i / 4); bt.position.set(-6 + col * 3.6 + (row % 2) * 1.6, 0, 4.2 + row * 2.6); bt.rotation.y = (i * 0.7) % 0.6 - 0.3; bt.userData.ph = i * 1.3;
    fl.add(bt); });
  if (!g.userData.fbob) { g.userData.fbob = 1; const bob = () => { requestAnimationFrame(bob); if (document.hidden || !g.userData.fleet) return; const t = performance.now() / 1000;
    g.userData.fleet.children.forEach((bt) => { bt.position.y = Math.sin(t * 1.5 + bt.userData.ph) * .15; bt.rotation.x = Math.sin(t * 1.2 + bt.userData.ph) * .07; }); }; requestAnimationFrame(bob); } }
// 📯 a ship's horn (WebAudio) the first time we reach the goal
function barcoHorn() { try { if (!SND.on) return; const a = new (window.AudioContext || window.webkitAudioContext)(), g = a.createGain(); g.connect(a.destination); g.gain.setValueAtTime(0, a.currentTime);
  g.gain.linearRampToValueAtTime(.18 * (SND.vol || .7), a.currentTime + .08); g.gain.setValueAtTime(.18 * (SND.vol || .7), a.currentTime + 1.1); g.gain.linearRampToValueAtTime(0, a.currentTime + 1.5);
  for (const f of [110, 165]) { const o = a.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.connect(g); o.start(); o.stop(a.currentTime + 1.6); } setTimeout(() => a.close(), 2000); } catch (e) {} }
// 📸 a square picture of your boat to share in stories
async function barcoShareImg(b, cc) { const W = 1080, cv = document.createElement('canvas'); cv.width = W; cv.height = W; const x = cv.getContext('2d');
  const gr = x.createLinearGradient(0, 0, 0, W); gr.addColorStop(0, '#2E8BFF'); gr.addColorStop(1, '#BFE9FF'); x.fillStyle = gr; x.fillRect(0, 0, W, W);
  const svg = boatSVG(b, 900, cc), img = new Image(); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await new Promise((r) => { img.onload = r; img.onerror = r; setTimeout(r, 2500); }); try { x.drawImage(img, 90, 230, 900, 675); } catch (e) {}
  x.textAlign = 'center'; x.lineJoin = 'round'; const txt = (t, y, sz, col) => { x.font = `900 ${sz}px "Arial Black", Arial, sans-serif`; x.lineWidth = sz / 5; x.strokeStyle = '#1A0A10'; x.strokeText(t, W / 2, y); x.fillStyle = col; x.fillText(t, W / 2, y); };
  txt('🚤 CARRERA DE BARQUITOS', 120, 62, '#FFD23F'); if (b.n) txt(b.n, 205, 56, '#fff'); txt('@' + (me || ''), 950, 54, '#fff'); txt('lagranvuelta.com · ¡súbete!', 1030, 40, '#FFD23F');
  const blob = await new Promise((r) => cv.toBlob(r, 'image/png')); if (!blob) return;
  const file = new File([blob], 'mi-barco.png', { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], text: '🚤 Mi barco para la Carrera de Barquitos de La Gran Vuelta. ¡Súbete! https://lagranvuelta.com' }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'mi-barco.png'; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500); toast('📸 Imagen guardada: súbela a tus historias', 3500); }
async function barcoLoad() { if (BARCO_FAKE) { barcoLabel(); barcoPaint(); return BARCO; } if (!ONLINE) return null; try { BARCO = await rpc('lgv_barco', { p_token: token || null }, true); } catch (e) { BARCO = null; } barcoLabel(); return BARCO; }
function barcoLabel() { const g = MONU.barco; if (!g) return; const d = g.userData.label.element, B = BARCO;
  d.innerHTML = B ? `🚤 CARRERA DE BARQUITOS<small>${B.started ? '¡ya arrancó!' : `${B.me_in ? '✅ estás inscrito · ' : 'inscríbete · '}${fmt(B.n)}/${fmt(B.goal)}`}</small>` : '🚤 CARRERA DE BARQUITOS<small>inscríbete aquí</small>'; }
function barcoBuild() { if (MONU.barco) return;
  const g = new THREE.Group(), M = (geo, col, x, y, z) => { const m = outline(new THREE.Mesh(geo, toon(col)), 1.05); m.position.set(x, y, z); g.add(m); return m; };
  M(new THREE.BoxGeometry(7, .5, 2.6), 0xB07A45, -1.5, .1, -2.2);                                          // the dock
  for (const x of [-4.6, -1.5, 1.6]) M(new THREE.CylinderGeometry(.22, .22, 1.4, 8), 0x7A5330, x, -.3, -1);
  const boat = new THREE.Group(); g.add(boat);
  const hull = outline(new THREE.Mesh(new THREE.BoxGeometry(4.2, 1, 1.8), toon(0xE8243C)), 1.05); hull.position.y = .3; boat.add(hull);
  const bow = outline(new THREE.Mesh(new THREE.ConeGeometry(.9, 1.6, 4), toon(0xE8243C)), 1.05); bow.rotation.z = -Math.PI / 2; bow.rotation.x = Math.PI / 4; bow.position.set(2.85, .3, 0); bow.scale.set(1, 1, .7); boat.add(bow);
  const mast = outline(new THREE.Mesh(new THREE.CylinderGeometry(.12, .12, 4.2, 8), toon(0x6A4A2A)), 1.1); mast.position.set(0, 2.6, 0); boat.add(mast);
  const sail = outline(new THREE.Mesh(new THREE.ConeGeometry(1.5, 3.4, 3), toon(0xFFFFFF)), 1.04); sail.scale.z = .12; sail.position.set(.75, 2.8, 0); boat.add(sail);
  const flag = new THREE.Mesh(new THREE.BoxGeometry(.9, .5, .05), toon(0xFFD23F)); flag.position.set(.45, 4.6, 0); boat.add(flag);
  boat.position.set(0, 0, 1.2); g.userData.boat = boat; g.userData.mats = { hull: [hull.material, bow.material], sail: sail.material };
  const d = document.createElement('div'); d.className = 'lbl barco'; const o = new CSS2DObject(d); o.position.set(0, 7.5, 0); g.add(o); g.userData.label = o;
  d.onclick = (e) => { e.stopPropagation(); openBarco(); };
  const lon = lonOf(PLACES.find((q) => q[1] === 'VERACRUZ')[0]) + 0.9, pos = toVec(LAT - 1.6, lon, R * 1.0004);
  g.position.copy(pos); g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), pos.clone().normalize()); g.scale.setScalar(0.07);
  globe.add(g); MONU.barco = g; barcoLabel();
  const bob = () => { if (!MONU.barco) return; requestAnimationFrame(bob); if (document.hidden) return; const t = performance.now() / 1000; boat.position.y = Math.sin(t * 1.6) * .18; boat.rotation.x = Math.sin(t * 1.1) * .06; };
  requestAnimationFrame(bob); }
var BARCO_FILTER = '';
// one action against the server (or, in the #barcodemo preview, against the fake data)
async function barcoAct(fn, args, fake) { if (BARCO_FAKE) { fake(); barcoLabel(); barcoPaint(); openBarco(true); return; }
  let j = null; try { j = await rpc(fn, Object.assign({ p_token: token }, args), true); } catch (e) { j = { error: e.message }; }
  if (j && j.error) { toast('🚤 ' + j.error, 4500); return null; } BARCO = j; barcoLabel(); barcoPaint(); openBarco(true); return j; }
async function openBarco(keep) {
  const sv0 = []; if (keep) { let n = document.querySelector('#p6 .p6b'); while (n && n !== document.body) { sv0.push([n, n.scrollTop]); n = n.parentElement; } }
  const b = commPanel('🚤 CARRERA DE BARQUITOS', '<p class="small">Cargando…</p>'); const B = keep ? BARCO : await barcoLoad();
  if (!B) { b.innerHTML = '<p class="small">La inscripción se abre muy pronto. ¡Vuelve en un rato!</p>'; return; }
  const pct = Math.min(100, B.n / B.goal * 100), myCC = me ? ccOf(me) : null, F = B.fleet || [], meL = ((B.me || me || '') + '').toLowerCase();
  const likes = new Set(B.my_likes || []), crewN = {}; F.forEach((x) => { if (x.k) crewN[x.k] = (crewN[x.k] || 0) + 1; });
  const amCap = !!crewN[meL], myCap = B.my_crew_of || null, left = Math.max(0, B.goal - B.n);
  if (B.n >= B.goal && !B.started) { try { if (!localStorage.getItem('lgv_barco_horn')) { localStorage.setItem('lgv_barco_horn', '1'); barcoHorn(); } } catch (e) {} }
  const top = F.filter((x) => x.w > 0).sort((p, q) => q.w - p.w)[0];
  const card = (x, big) => { const bb = boatOf(x.b, x.c), own = x.u.toLowerCase() === meL, liked = likes.has(x.u), n = crewN[x.u] || 0;
    const canCrew = B.me_in && !B.started && !own && !x.k && n < 2 && !amCap && myCap !== x.u;
    return `<div class="${big ? 'btop' : ''}${own ? ' mine' : ''}" data-cc="${escH(x.c || '')}">${boatSVG(bb, big ? 200 : 84, x.c)}<b>${bb.n ? escH(bb.n) : '&nbsp;'}</b><small>@${escH(x.u)}</small>
      ${x.k ? `<small class="bk">⚓ con @${escH(x.k)}</small>` : n ? `<small class="bk">👥 +${n} tripulante${n > 1 ? 's' : ''}</small>` : ''}
      <span class="bact"><button class="blk${liked ? ' on' : ''}" data-u="${escH(x.u)}" ${own || !B.me ? 'disabled' : ''}>${liked ? '❤️' : '🤍'} ${x.l || 0}</button>${canCrew ? `<button class="bcr" data-u="${escH(x.u)}" title="Subirme a este barco">👥</button>` : ''}</span></div>`; };
  const ctry = [...new Set(F.map((x) => x.c).filter(Boolean))];
  const opt = (L, k, cur) => L.map(([v, e, l]) => { const lk = boatLocked(k + ':' + v); return `<button data-v="${v}" class="${lk ? 'lock' : ''}" data-need="${lk}" title="${escH(l)}${lk ? ` · 🔒 ${fmt(lk)} km` : ''}">${lk ? '🔒' : e}<small>${escH(l)}</small></button>`; }).join('');
  const sw = (k) => BOAT_C.map((c) => { const lk = boatLocked('c:' + c); return `<button data-v="${c}" class="${lk ? 'lock' : ''}" data-need="${lk}" style="background:${c}" aria-label="${c}${lk ? ' bloqueado' : ''}">${lk ? '🔒' : ''}</button>`; }).join('');
  b.innerHTML = `<p class="small">Una vuelta al mundo <b>en barquito</b>, ciudad por ciudad. Avanzas igual que en la Gran Vuelta: <b>comentando</b>. En cada ciudad se quedan fuera los últimos, hasta que solo quede uno. Rema por tu <b>país</b>.</p>
    <p class="p6big">${B.started ? '🏁 ¡La carrera ya arrancó!' : left ? `⏳ Faltan <b>${fmt(left)}</b> para zarpar` : `⚓ ¡Ya somos ${fmt(B.n)}! Zarpamos muy pronto 📯`}</p>
    <div class="hbar"><i style="width:${pct.toFixed(1)}%"></i><span>🚤 ${fmt(B.n)} / ${fmt(B.goal)} inscritos</span></div>
    ${B.me_in ? `<p class="p6big">✅ ¡Ya estás inscrito${myCC ? ` por ${flagOf(myCC)} ${escH(ccName(myCC))}` : ''}!</p>
      ${myCap ? `<p class="small">⚓ Vas de tripulante en el barco de <b>@${escH(myCap)}</b>. <button class="ebtn sm" id="bLeave">Bajarme</button></p>` : amCap ? `<p class="small">👥 Tu tripulación: ${F.filter((x) => x.k === meL).map((x) => '@' + escH(x.u)).join(', ')}</p>` : `<p class="small">👥 Pulsa 👥 en un barco de la flota para subirte con un amigo (capitán + 2).</p>`}
      <div class="brow"><button class="ebtn" id="barcoShare">📤 INVITAR</button><button class="ebtn" id="bImg">📸 COMPARTIR MI BARCO</button></div>
      <details class="bcus" open><summary>🎨 DISEÑA TU BARCO</summary>
        <div class="bprev" id="bPrev"></div>
        <input id="bName" maxlength="20" placeholder="Ponle nombre a tu barco" autocomplete="off">
        <p class="small"><b>Tipo de barco</b></p><div class="bopt" id="bT">${BOAT_T.map(([k, l]) => `<button data-v="${k}">${l}</button>`).join('')}</div>
        <p class="small"><b>Casco</b></p><div class="bsw" id="bH">${sw('h')}</div>
        <p class="small"><b>Vela / cabina</b></p><div class="bsw" id="bS">${sw('s')}</div>
        <p class="small"><b>Estampado de la vela</b></p><div class="bico" id="bV">${opt(BOAT_V, 'v')}</div>
        <p class="small"><b>Mascota a bordo</b></p><div class="bico" id="bP">${opt(BOAT_P, 'p')}</div>
        <p class="small"><b>Estela</b></p><div class="bico" id="bE">${opt(BOAT_E, 'e')}</div>
        <p class="small"><b>Bandera</b></p><select id="bF">${myCC ? `<option value="${myCC}">${flagOf(myCC)} ${escH(ccName(myCC))} (tu país)</option>` : ''}${BOAT_SF.map(([k, e, l]) => `<option value="${k}">${e} ${l}</option>`).join('')}${COUNTRIES.filter((c) => c[0] !== myCC).map((c) => `<option value="${c[0]}">${c[1]} ${escH(c[2])}</option>`).join('')}</select>
        <p class="small bkm">🔓 Tienes <b>${fmt(barcoMyKm())} km</b>. Comenta para desbloquear lo que tiene 🔒 (oro 1,000 km · tiburón 1,000 · arcoíris 2,000…)</p>
        <button class="ebtn big" id="bSave">💾 GUARDAR MI BARCO</button>
      </details>`
      : B.started ? '' : me && token ? '<button class="ebtn big" id="barcoGo">🚤 ¡INSCRIBIRME!</button><p class="small">Al inscribirte podrás diseñar tu barco: tipo, colores, estampado, mascota, estela, bandera y nombre.</p>' : '<p class="small">🔎 Verifica tu @ (arriba, «SOY YO») para inscribirte.</p>'}
    ${top ? `<p class="small" style="margin-top:10px"><b>🏆 El barco más bonito de la semana</b> (${top.w} ❤️)</p><div class="bfleet one">${card(top, true)}</div>` : ''}
    ${F.length ? `<p class="small" style="margin-top:10px"><b>⚓ La flota</b> · ${fmt(F.length)} barcos · dale ❤️ a los que más te gusten</p>
      ${ctry.length > 1 ? `<div class="bcc bfil"><span data-cc="" class="${BARCO_FILTER ? '' : 'on'}">🌎 Todos</span>${ctry.map((c) => `<span data-cc="${escH(c)}" class="${BARCO_FILTER === c ? 'on' : ''}">${flagOf(c)} ${escH(ccName(c))} <b>${F.filter((x) => x.c === c).length}</b></span>`).join('')}</div>` : ''}
      <div class="bfleet" id="bFleet">${F.map((x) => card(x)).join('')}</div>`
      : B.last.length ? `<p class="small" style="margin-top:8px"><b>Los últimos en subir al barco:</b> ${B.last.map((u) => '@' + escH(u)).join(' · ')}</p>` : '<p class="small">Nadie se ha inscrito todavía. ¡Sé el primero!</p>'}`;
  // filter by country
  const applyF = () => b.querySelectorAll('#bFleet > div').forEach((d) => { d.style.display = !BARCO_FILTER || d.dataset.cc === BARCO_FILTER ? '' : 'none'; });
  b.querySelectorAll('.bfil span').forEach((s) => { s.onclick = () => { BARCO_FILTER = s.dataset.cc; b.querySelectorAll('.bfil span').forEach((q) => q.classList.toggle('on', q === s)); applyF(); }; }); applyF();
  // ❤️ likes and 👥 crew
  b.querySelectorAll('.blk').forEach((x) => { x.onclick = () => { const u = x.dataset.u; x.disabled = true;
    barcoAct('lgv_barco_like', { p_target: u }, () => { const it = F.find((q) => q.u === u), on = likes.has(u); B.my_likes = on ? [...likes].filter((q) => q !== u) : [...likes, u]; it.l = (it.l || 0) + (on ? -1 : 1); it.w = (it.w || 0) + (on ? -1 : 1); }); }; });
  b.querySelectorAll('.bcr').forEach((x) => { x.onclick = () => { const u = x.dataset.u; if (!confirm(`¿Subirte al barco de @${u}? Navegarán juntos y sumarán sus comentarios.`)) return;
    barcoAct('lgv_barco_crew', { p_captain: u }, () => { B.my_crew_of = u; const mine = F.find((q) => q.u.toLowerCase() === meL); if (mine) mine.k = u; }); }; });
  const lv = b.querySelector('#bLeave'); if (lv) lv.onclick = () => barcoAct('lgv_barco_crew', { p_captain: '' }, () => { B.my_crew_of = null; const mine = F.find((q) => q.u.toLowerCase() === meL); if (mine) mine.k = null; });
  if (B.me_in) { const cur = boatOf(B.my_boat, myCC), pv = b.querySelector('#bPrev'), nm = b.querySelector('#bName'), fl = b.querySelector('#bF');
    const groups = [['#bT', 't'], ['#bH', 'h'], ['#bS', 's'], ['#bV', 'v'], ['#bP', 'p'], ['#bE', 'e']];
    const draw = () => { pv.innerHTML = boatSVG(cur, 230, myCC) + `<b>${cur.n ? escH(cur.n) : 'Tu barco'}</b>`;
      for (const [id, k] of groups) b.querySelectorAll(id + ' button').forEach((x) => x.classList.toggle('on', x.dataset.v.toUpperCase() === String(cur[k] || '').toUpperCase())); };
    nm.value = cur.n; if (cur.f) fl.value = cur.f; else if (myCC) fl.value = myCC;
    for (const [id, k] of groups) b.querySelectorAll(id + ' button').forEach((x) => { x.onclick = () => { if (+x.dataset.need) { toast(`🔒 Se desbloquea con ${fmt(+x.dataset.need)} km. ¡Comenta en los videos para sumar km!`, 4000); return; } cur[k] = x.dataset.v; draw(); }; });
    nm.oninput = () => { cur.n = nm.value.slice(0, 20); draw(); }; fl.onchange = () => { cur.f = fl.value; draw(); }; draw();
    const sv = b.querySelector('#bSave');
    sv.onclick = () => { sv.disabled = true; const pay = { t: cur.t, h: cur.h, s: cur.s, f: cur.f || '', n: cur.n.trim(), p: cur.p || '', v: cur.v || '', e: cur.e || '' };
      barcoAct('lgv_barco_style', { p_boat: pay }, () => { B.my_boat = { ...pay }; const mine = F.find((q) => q.u.toLowerCase() === meL); if (mine) mine.b = { ...pay }; }).then(() => toast(BARCO_FAKE ? '🧪 Prueba: en la versión real esto guarda tu barco' : '⛵ ¡Barco guardado! Ya sale en la flota', 3500)); };
    b.querySelector('#bImg').onclick = () => barcoShareImg(cur, myCC); }
  const go = b.querySelector('#barcoGo');
  if (go) go.onclick = async () => { go.disabled = true; let j = null; try { j = await rpc('lgv_barco_join', { p_token: token }, true); } catch (e) { j = { error: e.message }; }
    if (j && j.error) { toast('🚤 ' + j.error, 4500); go.disabled = false; return; } toast('🚤 ¡Ya estás en el barco! Ahora diseña el tuyo 🎨', 5000); BARCO = j; barcoLabel(); openBarco(); };
  const sh = b.querySelector('#barcoShare');
  if (sh) sh.onclick = () => { const text = `🚤 Me inscribí a la CARRERA DE BARQUITOS de La Gran Vuelta. Arranca cuando seamos ${fmt(B.goal)}: ¡súbete! https://lagranvuelta.com`;
    if (navigator.share) navigator.share({ text }).catch(() => {}); else { try { navigator.clipboard.writeText(text); toast('📋 Copiado: pégalo donde quieras', 3500); } catch (e) {} } };
  sv0.forEach(([n, t]) => { n.scrollTop = t; });
}
window.openBarco = openBarco;
{ const bb = document.createElement('button'); bb.id = 'barcoTop'; bb.textContent = '🚤 BARQUITOS'; bb.onclick = () => openBarco(); document.body.appendChild(bb); }
{ const prev = window.__hubGo; window.__hubGo = (id) => (id === 'barco' ? openBarco() : prev && prev(id)); }
setTimeout(() => { try { barcoBuild(); barcoLoad(); } catch (e) { console.error('barco', e); } }, 3500); setInterval(() => { if (!document.hidden) barcoLoad(); }, 120000);
if (location.hash === '#barcodemo') setTimeout(() => { const cc = (me && ccOf(me)) || 'MX', u0 = me || 'tu_usuario'; BARCO_FAKE = true;
  BARCO = { n: 49, goal: 100, started: false, me: u0.toLowerCase(), me_in: true, my_crew_of: null, my_likes: ['ejemplo_2'], my_boat: { t: 'pirata', h: '#1A0A10', s: '#FFFFFF', f: 'PIRATA', n: 'La Chancla Negra', p: 'loro', v: 'calavera', e: 'burbujas' }, countries: [[cc, 12], ['CO', 5], ['AR', 3]], last: [],
  fleet: [{ u: u0.toLowerCase(), c: cc, l: 3, w: 3, b: { t: 'pirata', h: '#1A0A10', s: '#FFFFFF', f: 'PIRATA', n: 'La Chancla Negra', p: 'loro', v: 'calavera', e: 'burbujas' } }, { u: 'ejemplo_1', c: 'MX', l: 5, w: 2, b: { t: 'yate', h: '#FFFFFF', s: '#1FA2FF', f: 'MX', n: 'Yate Veloz', p: 'perro', e: 'chispas' } },
    { u: 'ejemplo_2', c: 'CO', l: 9, w: 7, b: { t: 'velero', h: '#FFD23F', s: '#E8243C', f: 'CO', n: 'Cafetera', v: 'estrellas', p: 'gato' } }, { u: 'ejemplo_3', c: 'AR', l: 2, w: 1, b: { t: 'vikingo', h: '#8B5A2B', s: '#1FA2FF', f: 'AR', n: 'Drakkar', e: 'fuego' } },
    { u: 'ejemplo_4', c: 'CO', k: 'ejemplo_2', l: 1, w: 1, b: { t: 'canoa', h: '#3DDC84', s: '#FF8A1F', f: 'ARCOIRIS', e: 'arcoiris', p: 'pato' } }, { u: 'ejemplo_5', c: 'US', l: 0, w: 0, b: { t: 'lancha', h: '#7B4DFF', s: '#FFFFFF', f: 'META', n: 'Rayo', v: 'llamas' } }, { u: 'ejemplo_6', c: 'MX', l: 0, w: 0, b: null }] };
  barcoLabel(); barcoPaint(); openBarco(true); toast('🧪 Vista de prueba: así ve el panel alguien inscrito (no se guarda nada)', 6000); }, 5000);
if (location.hash === '#barcodemo') window.__barco = { set: (x) => { BARCO_FAKE = true; BARCO = x; barcoLabel(); }, open: openBarco, info: () => { const g = MONU.barco; if (!g) return 'no dock'; const p = g.getWorldPosition(new THREE.Vector3()); return { pos: p.toArray().map((v) => +v.toFixed(2)), lbl: g.userData.label.element.isConnected, txt: g.userData.label.element.textContent }; }, fly: () => { const g = MONU.barco; if (g) flyTo(g.getWorldPosition(new THREE.Vector3())); } };

// 🎁 REGALOS (gifts.json, handed out by the bot): whoever got one sees it once, big; on their card everyone sees it for a week
var GIFTS = [];
setTimeout(async () => { try { GIFTS = await (await fetch('gifts.json?x=' + Date.now(), { cache: 'no-store' })).json(); } catch (e) { return; }
  if (!me) return; const now = Date.now() / 1000, mine = GIFTS.filter((g) => g.u.toLowerCase() === me.toLowerCase() && now - g.a < 14 * 86400);
  const seen = +(localStorage.getItem('lgv_gift_seen') || 0), fresh = mine.filter((g) => g.a > seen); if (!fresh.length) return;
  const h = fresh.reduce((a, g) => a + (g.h || 0), 0);
  const b = commPanel('🎁 ¡TE LLEGÓ UN REGALO!', `<div class="p6gift open">🎁</div><p class="p6big">${h ? `El creador de La Gran Vuelta te regaló <b>${h} horas</b> de carrera` : 'El creador de La Gran Vuelta te regaló energía extra'}</p>
    <p class="small">Ya están en tu tanque: mientras te queden horas, tu corredor va <b>corriendo</b>. ¡Gracias por jugar! 💛</p><button class="ebtn big" id="giftOk">🏃 ¡VER MI CORREDOR!</button>`);
  try { SND.ui.gold(); } catch (e) {}
  localStorage.setItem('lgv_gift_seen', String(Math.max(...fresh.map((g) => g.a))));
  b.querySelector('#giftOk').onclick = () => { document.getElementById('p6').style.display = 'none'; try { select(me); setMode('run'); } catch (e) {} }; }, 6000);
function giftLine(r) { const now = Date.now() / 1000, g = GIFTS.filter((q) => q.u.toLowerCase() === r.user.toLowerCase() && now - q.a < 7 * 86400 && q.h);
  return g.length ? `<small class="gift">🎁 <b>Regalo del creador: +${g.reduce((a, q) => a + q.h, 0)} h</b> en su tanque</small>` : ''; }

// 💻 computer (creator, 2026-12-04): the row of buttons was too long and fell over the names; now only the main ones stay
// and the rest open from «☰ MENÚ» (same menu as on the phone, with the red dot of novedades), as a dropdown under the row
{ const btn = document.getElementById('menuBtn'), menu = document.getElementById('menu'), views = document.getElementById('views'), mq = matchMedia('(min-width: 761px)');
  const label = (t) => { const n = [...btn.childNodes].find((x) => x.nodeType === 3); if (n) n.textContent = t; else btn.prepend(t); };
  const place = () => { if (mq.matches) { if (btn.parentNode !== views) { views.appendChild(btn); label('☰ MENÚ'); } }
    else if (btn.parentNode !== document.body) { document.body.insertBefore(btn, menu); label('☰'); } };
  place(); mq.addEventListener ? mq.addEventListener('change', place) : mq.addListener(place);
  btn.addEventListener('click', () => { if (!mq.matches) { menu.style.top = ''; return; } const b = btn.getBoundingClientRect(); menu.style.top = Math.round(b.bottom + 8) + 'px'; }); }

// 🛟 RESCATE A LA VISTA (creator, 2026-12-04): while you watch someone who is walking, a big button floats over the race to give
// them your hour of the day right there (once a day; it hides once you used it, for your own runner, or for someone running)
{ const fab = document.createElement('button'); fab.id = 'rescFab'; fab.className = 'chip'; document.body.appendChild(fab); let cur = null, done = {};
  const tick = () => { let g = null; try { g = watched(); } catch (e) {} const r = g && g.userData && g.userData.r;
    const on = !!r && !document.body.classList.contains('intro') && !document.body.classList.contains('directo') && !document.body.classList.contains('clean')
      && (document.body.classList.contains('m-run') || document.body.classList.contains('m-aerial') || (!!selected && !document.body.classList.contains('pista'))) && r.user !== me && !isRunning(r) && !r.fant && !(RESC && RESC.today) && !done[r.user];
    if (!on) { if (fab.style.display !== 'none') fab.style.display = 'none'; cur = null; return; }
    if (cur !== r.user) { cur = r.user; fab.disabled = false; fab.innerHTML = `🛟 <b>¡RESCÁTALO!</b> @${escH(r.user)} va caminando<small>${token ? 'Regálale 1 hora gratis (1 al día)' : 'Verifica tu @ para regalarle 1 hora'}</small>`; }
    const bt = document.getElementById('bottom'); const y = bt ? bt.getBoundingClientRect().top : innerHeight - 140;
    fab.style.bottom = Math.max(8, innerHeight - y + 8) + 'px'; fab.style.display = 'block'; };
  setInterval(tick, 700);
  fab.onclick = async () => { const u = cur; if (!u) return;
    if (!token) { toast('🔎 Para rescatar, verifica tu @: abre tu ficha y toca «✋ SOY YO · VERIFICARME»', 5500); return; }
    fab.disabled = true;
    try { await rpc('lgv_rescue', { p_token: token, p_target: u }); done[u] = true; if (RESC) RESC.today = true; else RESC = { today: true, given: 1, by: [] };
      toast(`🛟 ¡Rescataste a @${u}! Le llega 1 hora en su tanque en unos minutos 💛`, 6000); try { SND.ui.gold(); } catch (e) {} tick(); }
    catch (e) { fab.disabled = false; if (/hoy/.test(e.message || '')) { RESC = Object.assign(RESC || {}, { today: true }); tick(); } toast('🛟 ' + soon(e, 'El rescate'), 5000); } };
  setTimeout(async () => { if (ONLINE && token && !RESC) try { RESC = await rpc('lgv_rescued', { p_token: token }); } catch (e) {} }, 9000); }

// 🦸 HÉROE DE LA SEMANA (creator, 2026-12-04; paquete9.sql): whoever rescues the most people Monday to Sunday wins 10 hours
// (given by lgv_rescue_board itself, once) and wears 🦸 on their card all the next week
var HERO = null;
const heroUser = (u) => { const x = RUN.find((q) => q.user.toLowerCase() === String(u).toLowerCase()); return x ? x.user : u; };
function heroHtml() { const H = HERO; if (!H) return '';
  const wk = H.week || [], lst = H.last, mine = (me || '').toLowerCase();
  return '<div class="heroBox"><p class="p6big">🦸 HÉROE DE LA SEMANA</p>'
    + '<p class="small">El que más rescate de <b>lunes a domingo</b> gana <b>' + ((lst && lst.h) || 10) + ' horas</b> en su tanque y la insignia 🦸 en su ficha. Empate: gana quien llegó primero.</p>'
    + (lst ? '<p class="small heroLast">🏆 La semana pasada ganó <b>@' + escH(heroUser(lst.u)) + '</b> con ' + lst.n + ' rescate' + (lst.n === 1 ? '' : 's') + ' (+' + lst.h + ' h)</p>' : '')
    + (wk.length ? wk.slice(0, 5).map(([u, n], i) => '<div class="p6row ' + (u === mine ? 'me' : '') + '" data-u="' + escH(heroUser(u)) + '" style="cursor:pointer"><i>' + (['🥇', '🥈', '🥉'][i] || '🛟') + '</i><span>@' + escH(heroUser(u)) + '<small>' + n + ' rescate' + (n === 1 ? '' : 's') + ' esta semana</small></span></div>').join('')
      : '<p class="small">Nadie ha rescatado esta semana todavía. ¡Sé el primero!</p>') + '</div>'; }
function heroLine(r) { return heroLine0(r) + torneoLine(r) + raceMedalLine(r); }
function heroLine0(r) { const l = HERO && HERO.last; return l && l.u.toLowerCase() === r.user.toLowerCase() ? '<small class="gift">🦸 <b>Héroe de la semana</b>: rescató a ' + l.n + ' corredor' + (l.n === 1 ? '' : 'es') + '</small>' : ''; }
const loadHero = async () => { if (!ONLINE) return; try { HERO = await rpc('lgv_rescue_board', {}); } catch (e) {} };
setTimeout(loadHero, 5000); setInterval(loadHero, 600000);
NEWS.unshift({ k: 'heroe1', id: 'H:comm', t: '🦸 Héroe de la semana', d: 'Rescata a quien va caminando: el que más rescate en la semana gana 10 horas' }); newsBadge();

// 📺 on the pista (the phone's main view) the globe rests, so the small window can't be drawn: instead a big button
// takes you straight down to the street to watch the Fantasma run at real size (creator, 2026-12-05: «el directo no se ve en mobile»)
function pipPista() { if (PIP.removed) return pipRender(); const on = nocheOn() && NS.extra.length > 0 && !!nocheGr; if (!on && !document.getElementById('pip')) return;
  pipUI().style.display = 'none'; const po = document.getElementById('pipOpen'), t = '📺 DIRECTO · VER AL FANTASMA CORRER';
  po.style.display = on ? 'block' : 'none'; if (po.textContent !== t) po.textContent = t; po.classList.add('big'); }

// 🔄 AUTO-ACTUALIZAR (creator, 2026-12-05: «haz que todos refresquen para que se vean los cambios»): every 2 minutes the page
// asks for index.html and compares the app.js?v= fingerprint with its own. New version → a banner counts 8 s and reloads
// (in the background: right when you come back to the tab). While you play the lanes it waits until you stop.
{ const mine = ((document.querySelector('script[src*="app.js?v="]') || {}).src || '').match(/v=([a-z0-9]+)/);
  let newer = false, bar = null, left = 0, tk = null;
  const busy = () => document.body.classList.contains('lbon') || (typeof GHR !== 'undefined' && GHR.on);
  const go = () => { try { sessionStorage.setItem('lgv_fresh', '1'); } catch (e) {} location.reload(); };
  const show = () => { if (!bar) { bar = document.createElement('button'); bar.id = 'freshBar'; bar.type = 'button'; bar.onclick = go; document.body.appendChild(bar); }
    if (tk) return; left = 8; const step = () => { if (document.hidden) return;
      if (busy()) { bar.innerHTML = '🆕 <b>¡Hay cambios nuevos!</b> toca para actualizar'; return; }
      bar.innerHTML = '🆕 <b>¡Hay cambios nuevos!</b> actualizando en ' + left + ' s · toca para ya'; if (left-- <= 0) go(); };
    step(); tk = setInterval(step, 1000); };
  const check = async () => { if (!mine || newer) return;
    try { const h = await (await fetch('index.html?x=' + Date.now(), { cache: 'no-store' })).text(), m = h.match(/app\.js\?v=([a-z0-9]+)/);
      if (m && m[1] !== mine[1]) { newer = true; if (document.hidden) return; show(); } } catch (e) {} };
  setTimeout(check, 30000); setInterval(check, 120000);
  document.addEventListener('visibilitychange', () => { if (document.hidden) return; if (newer) go(); else check(); });
  try { if (sessionStorage.getItem('lgv_fresh')) { sessionStorage.removeItem('lgv_fresh'); setTimeout(() => toast('✅ Página actualizada con lo más nuevo', 3500), 2500); } } catch (e) {} }



// 👻 CADA FANTASMA (creator, 2026-12-05: «¿cómo puedo ver a cada fantasma?»): a list of all of them (speed, catches, how far from
// you); tap one to watch it run on foot, and ◀ ▶ go from one Fantasma to the next while you watch them
const ghMesh = (j) => (j === NS.focus && nocheGr ? nocheGr : NS.extra[j]);
const ghIdx = (g) => { if (g === nocheGr) return NS.focus; const j = NS.extra.indexOf(g); return j < 0 ? NS.focus : j; };
function ghGo(j) { try { if (nocheGr) { NS.focus = j; NOCHE_R.km = nocheKm(); NS.extra.forEach((x, i) => (x.visible = i !== j)); }   // 👻 the real Fantasma (tail, glowing eyes, floating) takes this one's place
  const g = ghMesh(j); if (!g) return; document.getElementById('p6').style.display = 'none';
  try { stopTour(); if (!mode || mode === 'space' || document.body.classList.contains('pista')) markMode('run'); } catch (e) {}
  if (!live) startLive(false, true); if (!live) return;
  live.g = g; live.cut = true; live.angle = ghAng(); live.smooth = false; live.tSim = nowMin(); live.nearAt = 0; live.free = false; live.hold = false;
  const n = document.getElementById('noche'); if (n) n.style.display = 'none';
  $('wName').textContent = '👀 👻 FANTASMA ' + (j + 1) + ' de ' + NS.extra.length + ' · ' + nocheV(NS.n[j] || 0) + ' km/h'; } catch (e) { console.error('ghGo', e); } }
function ghAllOpen() { try { const t = nowMin(), mr = me && RUN.find((x) => x.user === me), mk = mr ? kmNow(mr) : null, n = NS.extra.length || 1;
  const rows = []; for (let j = 0; j < n; j++) { const k = nocheKm(t, j); if (k == null) continue; rows.push([j, k, nocheV(NS.n[j] || 0), NS.n[j] || 0]); }
  rows.sort((a, b) => b[2] - a[2] || b[3] - a[3]);
  const html = '<p class="small">Hay <b>' + n + ' Fantasmas</b> sueltos. Cada uno acelera +' + NOCHE.plus + ' km/h con cada corredor que atrapa (hasta ' + NOCHE.max + '). Toca uno para verlo correr; con ◀ ▶ pasas al siguiente.</p>'
    + rows.map(([j, k, v, c], i) => { const d = mk != null ? k - mk : null;
      const far = d == null ? '' : d < 0 ? ' · <b>' + kmTxt(-d) + ' atrás de ti</b>' : ' · ' + kmTxt(d) + ' adelante de ti';
      return '<div class="p6row" data-gj="' + j + '" style="cursor:pointer"><i>' + (i === 0 ? '🔥' : '👻') + '</i><span>Fantasma ' + (j + 1) + ' · <b>' + v + ' km/h</b><small>🧊 ' + c + ' atrapado' + (c === 1 ? '' : 's') + ' · km ' + fmt(Math.round(k)) + far + '</small></span><b style="margin-left:auto">👁 VER</b></div>'; }).join('');
  const b = commPanel('👻 LOS ' + n + ' FANTASMAS', html); b.querySelectorAll('[data-gj]').forEach((x) => (x.onclick = () => ghGo(+x.dataset.gj))); } catch (e) { console.error('ghAll', e); } }

// 🏆 TORNEO DEL PUENTE (creator, 2026-12-06; supabase/paquete11_torneo.sql): first everyone signs up, then for 2 days each
// one plays the 🏁 CARRERA DEL DÍA whenever they want (as many times as they want); the best distance counts.
// The best player wins +10 h and 🏆 on their card; the team whose players add up the most paints the Puente with its color and name.
var TORNEO = null, TORNEO_TRIED = false;
const loadTorneo = async () => { if (!ONLINE) return; TORNEO_TRIED = true; try { const j = await rpc('lgv_torneo', { p_token: token || null }, true); if (j && j.id) { TORNEO = j; TORNEO._t = Date.now() / 1000; try { placeMonuments(); } catch (e) {} } } catch (e) {} };
setTimeout(loadTorneo, 3500); setInterval(loadTorneo, 300000);
// 📊 TABLA EN VIVO DE EQUIPOS (creator, 2026-12-06): while the tournament is on, every minute; tell when a team passes another
var T_ORDER = null;
setInterval(async () => { if (tPhase() !== 'juego' || document.visibilityState !== 'visible') return; await loadTorneo();
  const ord = torneoCrews().map((c) => c[0]); if (T_ORDER) { const myc = me && crewOf(me);
    for (let i = 0; i < ord.length; i++) { const was = T_ORDER.indexOf(ord[i]); if (was > i && was >= 0) { const a = CREWS[ord[i]], b = CREWS[ord[i + 1]];
      if (a && b && i < 5) { toast(`🎨 ¡${a.name} rebasó a ${b.name} en el Torneo! ${myc && myc.code === ord[i] ? '🔥 ¡Ese es tu equipo!' : myc && myc.code === ord[i + 1] ? '😱 ¡A correr!' : ''}`, 5000); break; } } } }
  T_ORDER = ord; }, 60000);
function torneoTeamsMini() { const cr = torneoCrews(); if (!cr.length) return ''; const myc = me && crewOf(me), top = Math.max(1, cr[0][2]);
  const rows = cr.slice(0, 3).concat(myc && !cr.slice(0, 3).some((c) => c[0] === myc.code) ? cr.filter((c) => c[0] === myc.code) : []);
  return '<div class="tTeams"><b>🎨 EQUIPOS EN VIVO</b>' + rows.map(([code, cc, m]) => `<div class="tTeam${myc && myc.code === code ? ' me' : ''}"><span style="color:${escH(cc.color)}">#${cr.findIndex((c) => c[0] === code) + 1} ${escH(cc.name)}</span><i><u style="width:${Math.round(100 * m / top)}%;background:${escH(cc.color)}"></u></i><b>${fmt(Math.round(m))} m</b></div>`).join('') + '</div>'; }
const tNow = () => (TORNEO ? TORNEO.now + (Date.now() / 1000 - TORNEO._t) : Date.now() / 1000);
const tPhase = () => (!TORNEO ? '' : TORNEO.closed || tNow() >= TORNEO.end ? 'fin' : tNow() < TORNEO.reg_end ? 'ins' : 'juego');
const tLeft = (sec) => { sec = Math.max(0, Math.round(sec)); const d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60);
  return d ? d + ' d ' + h + ' h' : h ? h + ' h ' + m + ' min' : m + ' min'; };
const tDay = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'short' });
function torneoCrews() { return (TORNEO && TORNEO.crews || []).map(([code, m, n]) => [code, CREWS[code] || { name: code, color: '#E8743C' }, m, n]); }
function puenteWinner(H) { if (TORNEO && TORNEO.closed && TORNEO.win_crew) return { name: TORNEO.win_crew_name || (CREWS[TORNEO.win_crew] || {}).name, color: TORNEO.win_crew_color || (CREWS[TORNEO.win_crew] || {}).color };
  const c = TORNEO ? torneoCrews()[0] : (crewBoard(H)[0] || []); return c && c[1] ? { name: c[1].name, color: c[1].color } : null; }
function torneoHtml() { const T = TORNEO; if (!T) return '<p class="small">El torneo aún no empieza. ¡Pronto!</p>';
  const ph = tPhase(), mine = (me || '').toLowerCase(), pl = T.players || [], cr = torneoCrews();
  let h = '<div class="tBox"><p class="p6big">🏆 TORNEO DEL PUENTE</p>'
    + '<p class="small">🥇 El mejor corredor gana <b>+' + T.prize + ' horas</b> en su tanque y la insignia 🏆 · 🎨 El <b>equipo</b> que más metros sume <b>pinta el Puente</b> con su color y su nombre.</p>'
    + '<div class="tSteps"><span class="' + (ph === 'ins' ? 'on' : '') + '">1 · INSCRÍBETE</span><span class="' + (ph === 'juego' ? 'on' : '') + '">2 · COMPITE</span><span class="' + (ph === 'fin' ? 'on' : '') + '">3 · GANADOR</span></div>';
  if (ph === 'ins') h += '<p class="tClock">⏳ La inscripción cierra en <b>' + tLeft(T.reg_end - tNow()) + '</b></p>'
    + '<p class="small">Luego compites el <b>' + tDay(T.play_from) + '</b> y el <b>' + tDay(T.play_to) + '</b>, a la hora que quieras: juega la 🏁 CARRERA DEL DÍA las veces que quieras y cuenta tu mejor distancia.</p>'
    + (T.me_in ? '<p class="tIn">✅ Ya estás inscrito' + (crewOf(mine) ? ' con <b style="color:' + escH(crewOf(mine).color) + '">' + escH(crewOf(mine).name) + '</b>' : '') + '. ¡Practica en la Carrera del Día!</p>'
      : mine && !crewOf(mine) ? '<p class="small">🤝 <b>Para inscribirte necesitas un equipo</b>: el torneo es por equipos (el que más metros sume pinta el Puente).</p><button class="p6row" data-ct="crew"><i>🤝</i><span>ÚNETE O CREA UN EQUIPO<small>con un toque · luego vuelve aquí a inscribirte</small></span></button>'
      : '<button class="p6row tjoin"><i>✍️</i><span>INSCRÍBETE AL TORNEO<small>gratis · necesitas tu @ verificado y un equipo</small></span></button>')
    + '<p class="small">👥 Inscritos: <b>' + fmt(T.n) + '</b></p>';
  if (ph === 'juego') h += '<p class="tClock">🏁 ¡A competir! Termina en <b>' + tLeft(T.end - tNow()) + '</b></p>'
    + (T.me_in ? '<button class="p6row tplay"><i>🏁</i><span>JUGAR LA CARRERA DEL DÍA<small>a la hora que quieras · cuenta tu mejor distancia</small></span></button>' : '<p class="small">La inscripción ya cerró: este torneo solo lo juegan los ' + fmt(T.n) + ' inscritos. ¡Inscríbete al próximo!</p>');
  if (ph === 'fin') h += T.win_user ? '<p class="tWin">🏆 Ganó <b>@' + escH(heroUser(T.win_user)) + '</b> con ' + fmt(Math.round(T.win_dist)) + ' m (+' + T.prize + ' h)</p>'
      + (T.win_crew ? '<p class="tWin">🎨 <b style="color:' + escH(T.win_crew_color || '#1A0A10') + '">' + escH(T.win_crew_name || '') + '</b> pinta el Puente</p>' : '') : '<p class="small">El torneo terminó sin corredores.</p>';
  if (ph !== 'ins') {
    h += '<p class="p6big">🥇 Corredores</p>' + (pl.length ? pl.slice(0, 10).map(([u, m], i) => '<div class="p6row ' + (u === mine ? 'me' : '') + '"><i>' + (['🥇', '🥈', '🥉'][i] || '#' + (i + 1)) + '</i><span>@' + escH(heroUser(u)) + crewTag(u) + '</span><b>' + fmt(Math.round(m)) + ' m</b></div>').join('') : '<p class="small">Nadie ha corrido todavía.</p>');
    h += '<p class="p6big">🎨 Equipos (pinta el Puente)</p>' + (cr.length ? cr.slice(0, 5).map(([code, cc, m, n], i) => '<div class="p6row" data-pv="' + escH(code) + '"><i>' + (i ? '#' + (i + 1) : '🎨') + '</i><span><b style="color:' + escH(cc.color) + '">' + escH(cc.name) + '</b><small>' + n + ' corredor' + (n === 1 ? '' : 'es') + ' · toca para ver su Puente</small></span><b>' + fmt(Math.round(m)) + ' m</b></div>').join('') : '<p class="small">Ningún equipo ha sumado metros.</p>');
  }
  return h + '</div>'; }
function puenteTorneoHtml(cur, r) { const ph = tPhase(), cr = torneoCrews(), myc = r && crewOf(r.user);
  return '<p class="p6big">🏆 Lo pinta el equipo que gane el TORNEO DEL PUENTE</p>'
    + (ph === 'fin' && TORNEO.win_crew ? '<div class="p6row" data-pv="' + escH(TORNEO.win_crew) + '"><i>🎨</i><span><b style="color:' + escH(TORNEO.win_crew_color || '#1A0A10') + '">' + escH(TORNEO.win_crew_name || '') + '</b><small>ganó el torneo · pinta el Puente</small></span></div>'
      : cr.length ? cr.slice(0, 3).map(([code, cc, m], i) => '<div class="p6row ' + (myc && myc.code === code ? 'me' : '') + '" data-pv="' + escH(code) + '"><i>' + (i ? '#' + (i + 1) : '🎨') + '</i><span><b style="color:' + escH(cc.color) + '">' + escH(cc.name) + '</b><small>' + (i ? '' : 'va ganando el torneo') + '</small></span><b>' + fmt(Math.round(m)) + ' m</b></div>').join('') : '')
    + (cr.length || (TORNEO.win_crew && ph === 'fin') ? '<button class="p6row pvbtn" data-pv="' + escH(ph === 'fin' && TORNEO.win_crew ? TORNEO.win_crew : cr[0][0]) + '"><i>👀</i><span>VER CÓMO QUEDARÍA<small>toca cualquier equipo para ver el suyo</small></span></button>' : '')
    + '<button class="p6row" data-ct="torneo"><i>🏆</i><span>' + (ph === 'ins' ? 'INSCRÍBETE AL TORNEO' : 'VER EL TORNEO') + '<small>' + (ph === 'ins' ? 'cierra en ' + tLeft(TORNEO.reg_end - tNow()) : ph === 'juego' ? 'termina en ' + tLeft(TORNEO.end - tNow()) : 'resultados') + '</small></span></button>'; }
function torneoLine(r) { const T = TORNEO; return T && T.closed && T.win_user && T.win_user.toLowerCase() === r.user.toLowerCase() ? '<small class="gift">🏆 <b>Campeón del Torneo del Puente</b>: ' + fmt(Math.round(T.win_dist)) + ' m</small>' : ''; }
NEWS.unshift({ k: 'torneo1', id: 'H:comm', t: '🏆 Torneo del Puente', d: 'Inscríbete en COMUNIDAD → Torneo: el mejor gana 10 horas y su equipo pinta el Puente' }); newsBadge();
setTimeout(() => { if (tPhase() !== 'ins' || TORNEO.me_in) return; let seen = ''; try { seen = localStorage.getItem('lgvTorneoT') || ''; localStorage.setItem('lgvTorneoT', 'ins'); } catch (e) {}
  if (seen !== 'ins') toast('🏆 Torneo del Puente: inscríbete en 🤝 COMUNIDAD → Torneo · el mejor gana 10 h', 6000); }, 9000);

// 🥇 MEDALLAS DEL DÍA (creator, 2026-12-06): yesterday's podium of the Carrera del Día wears its medal on the card for a day
var RACE_Y = null;
const loadRaceY = async () => { if (!ONLINE) return; try { const d = await rpc('lgv_race_day', { p_token: null }); if (d && d.yesterday) RACE_Y = d.yesterday; } catch (e) {} };
setTimeout(loadRaceY, 6000); setInterval(loadRaceY, 3 * 3600000);
function raceMedalLine(r) { if (!RACE_Y) return ''; const i = RACE_Y.findIndex((x) => x.u.toLowerCase() === r.user.toLowerCase()); if (i < 0 || i > 2) return '';
  return '<small class="gift">' + MEDAL3[i] + ' <b>' + (i + 1) + 'º en la Carrera del Día de ayer</b>: ' + fmt(Math.round(RACE_Y[i].d)) + ' m</small>'; }

// 🤝 EQUIPOS (creator, 2026-12-06): a list of teams with room (join with one tap), how many each has (n/5), the team on the cards
// and the tournament table, and a colour nobody else has (most teams had kept the default orange)
const CREW_PAL = ['#E8243C', '#FF7A1F', '#FFD23F', '#8BE04A', '#1FAA59', '#20C5C5', '#2F80ED', '#1B3FA0', '#8E44EC', '#E84FC5', '#FF8FAB', '#8A5A3A', '#1A1A22', '#9AA3AD'];
function crewUsedCols() { return new Set(Object.values(CREWS).map((c) => String(c.color || '').toLowerCase())); }
function crewPalHtml(cur) { const used = crewUsedCols(), mine = String(cur || '').toLowerCase(); let first = '';
  const btns = CREW_PAL.map((c) => { const lc = c.toLowerCase(), taken = used.has(lc) && lc !== mine; if (!taken && !first && !mine) first = lc;
    return `<button type="button" data-c="${lc}" style="background:${c}" ${taken ? 'disabled title="ya lo usa otro equipo"' : ''}>${taken ? '✕' : ''}</button>`; }).join('');
  const sel = mine || first; return `<div class="cpal" data-v="${sel}">${btns.replace(`data-c="${sel}"`, `data-c="${sel}" class="on"`)}</div><p class="small" style="margin:2px 0 6px">🎨 Cada equipo con su color · ✕ = ya lo usa otro equipo</p>`; }
function crewOpenHtml(myCode) { const open = Object.entries(CREWS).filter(([code, c]) => code !== myCode && (c.members || []).length < 5)
    .sort((a, b) => b[1].members.length - a[1].members.length || a[1].name.localeCompare(b[1].name));
  if (!open.length) return '';
  return '<p class="p6big">🙋 Equipos con lugar · únete con un toque</p>' + open.slice(0, 15).map(([code, c]) => crewCardHtml(code, c, true)).join(''); }
// a team's card: colour, n/5, members, what they have done in the game (all km, best place, running now, medals) and the creator's «why join us»
function crewStats(c) { let km = 0, best = 0, run = 0, med = [0, 0, 0];
  for (const u of c.members || []) { const r = RUN.find((q) => q.user.toLowerCase() === u); if (!r) continue;
    try { km += kmNow(r); } catch (e) {} if (!best || r.pos < best) best = r.pos; if (isRunning(r)) run++; for (const [i] of medalsOf(r.user)) med[i]++; }
  return { km, best, run, med }; }
function crewCardHtml(code, c, join) { const st = crewStats(c), m = c.members || [];
  const facts = [`🏃 <b>${fmt(Math.round(st.km))} km</b> entre todos`, st.best ? `🏅 mejor lugar <b>#${st.best}</b>` : '', st.run ? `⚡ <b>${st.run}</b> corriendo ahora` : '',
    st.med[0] + st.med[1] + st.med[2] ? `${st.med[0] ? '🥇' + st.med[0] + ' ' : ''}${st.med[1] ? '🥈' + st.med[1] + ' ' : ''}${st.med[2] ? '🥉' + st.med[2] : ''}` : ''].filter(Boolean).join(' · ');
  return `<div class="crewCard" style="border-color:${escH(c.color)}"><div class="ccTop"><i style="background:${escH(c.color)}"></i><b style="color:${escH(c.color)}">${escH(c.name)}</b><span class="ccN">${m.length}/5</span>${join ? `<button class="ebtn" data-join="${escH(code)}">UNIRME</button>` : ''}</div>`
    + (c.pitch ? `<p class="ccPitch">💬 «${escH(c.pitch)}»<small> — @${escH(c.owner || m[0] || '')}</small></p>` : '')
    + `<p class="ccFacts">${facts}</p><p class="ccWho">${m.map((u) => '@' + escH(u)).join(' ')}</p></div>`; }
function crewTag(u) { const c = crewOf(u); return c ? ` <small style="color:${escH(c.color)};font-weight:900">· ${escH(c.name)}</small>` : ''; }

// 💬 CHAT RÁPIDO DEL EQUIPO (creator, 2026-12-06): fixed messages only (nothing to moderate), lgv_crew_say / lgv_crew_msgs
const QUICK = ['🔥 ¡Corre ya!', '🏁 ¡Vamos por el Puente!', '💪 ¡Superé mi récord!', '⏰ Corro en la noche', '👏 ¡Bien hecho, equipo!', '🆘 ¡Necesitamos metros!', '🙌 ¡Ya me inscribí!', '😴 Mañana corro'];
const qAgo = (s) => { const m = Math.max(0, Math.round((Date.now() / 1000 - s) / 60)); return m < 1 ? 'ahora' : m < 60 ? `hace ${m} min` : m < 1440 ? `hace ${Math.round(m / 60)} h` : `hace ${Math.round(m / 1440)} d`; };
async function qchatLoad(b) { const el = b.querySelector('.qlist'); if (!el || !token) return; let L = [];
  try { L = await rpc('lgv_crew_msgs', { p_token: token }, true); } catch (e) { el.innerHTML = '<p class="small">💬 ' + escH(soon(e, 'El chat del equipo')) + '</p>'; return; }
  L = Array.isArray(L) ? L : []; el.innerHTML = L.length ? L.slice(0, 12).map(([u, k, ts]) => `<p class="qm"><b>@${escH(u)}</b> ${QUICK[k] || ''} <small>${qAgo(ts)}</small></p>`).join('') : '<p class="small">Nadie ha escrito todavía. ¡Anima a tu equipo!</p>';
  if (L[0]) try { localStorage.setItem('lgv_qseen', String(L[0][2])); } catch (e) {} }
// a new message from your team: a toast (checked every 2 min while the page is open)
setInterval(async () => { if (!ONLINE || !token || !me || document.visibilityState !== 'visible' || !crewOf(me)) return; let L = [];
  try { L = await rpc('lgv_crew_msgs', { p_token: token }, true); } catch (e) { return; } if (!Array.isArray(L) || !L[0]) return;
  const seen = +(localStorage.getItem('lgv_qseen') || 0), nw = L.filter(([u, , ts]) => ts > seen && u !== me.toLowerCase()); try { localStorage.setItem('lgv_qseen', String(L[0][2])); } catch (e) {}
  if (seen && nw.length) toast(`🤝 @${nw[0][0]}: ${QUICK[nw[0][1]] || ''}${nw.length > 1 ? ` (+${nw.length - 1})` : ''}`, 5000); }, 120000);

// 💡 IDEAS inside COMUNIDAD (creator, 2026-12-06): everyone sees the ideas and votes them (same lgv_ideas / lgv_idea_add / lgv_idea_vote as the old box in the menu)
async function commIdeas(b) {
  const form = b.querySelector('.ciform'), list = b.querySelector('.cilist'); if (!form || !list) return;
  form.innerHTML = token ? `<textarea class="citext" maxlength="180" placeholder="Mi idea es… (por ejemplo: carreras por equipos)"></textarea><button class="ebtn cisend">💡 ENVIAR MI IDEA</button>`
    : '<p class="small">🔒 Para proponer y votar, <b>verifica tu @</b> (en tu ficha: «✋ SOY YO · VERIFICARME»). Ver las ideas es para todos.</p>';
  const sb = form.querySelector('.cisend');
  if (sb) sb.onclick = async () => { const t = form.querySelector('.citext').value.trim(); if (t.length < 8) return toast('✍️ Escribe un poquito más', 2500); sb.disabled = true;
    try { await rpc('lgv_idea_add', { p_token: token, p_text: t }); toast('💡 ¡Idea enviada! Ya la pueden votar los demás', 3500); openComm('ideas'); } catch (e) { toast('⚠️ ' + e.message, 4000); sb.disabled = false; } };
  let items; try { items = await rpc('lgv_ideas', { p_token: token || null }, true); } catch (e) { list.innerHTML = '<p class="small">Las ideas abren muy pronto 🙌</p>'; return; }
  if (!Array.isArray(items) || !items.length) { list.innerHTML = '<p class="small">Todavía no hay ideas. ¡Sé el primero!</p>'; return; }
  const ST = { haciendo: '⚙️ en proceso', hecha: '✅ ¡ya está en el juego!' };
  list.innerHTML = `<p class="small"><b>${items.length} idea${items.length === 1 ? '' : 's'}</b> · las más votadas arriba</p>` + items.map((i) => `<div class="irow ${i.status === 'hecha' ? 'done' : i.status === 'haciendo' ? 'doing' : ''}">
      <button class="vote ${i.mine ? 'mine' : ''}" data-iv="${i.id}" ${!token || i.status === 'hecha' ? 'disabled' : ''}>▲<br>${i.votes}</button>
      <div><div class="itext">${escH(i.text)}</div><div class="imeta">@${escH(i.username)}${ST[i.status] ? ' · ' + ST[i.status] : ''}${i.mine ? ' · 🧡 votaste' : ''}</div></div></div>`).join('');
  list.querySelectorAll('[data-iv]').forEach((x) => (x.onclick = async () => { x.disabled = true;
    try { const j = await rpc('lgv_idea_vote', { p_token: token, p_idea: +x.dataset.iv }); toast(j && j.voted === false ? 'Quitaste tu voto' : '🧡 ¡Votaste!', 2000); } catch (e) { toast('⚠️ ' + e.message, 3500); } commIdeas(b); }));
}

// 🗺️ the circuit map in the corner: the shape of today's track and where you are (like in car races)
function circMap(C, dist) {
  let cv = document.getElementById('tramoMap'); if (!cv) { cv = document.createElement('canvas'); cv.id = 'tramoMap'; cv.width = 192; cv.height = 192; document.getElementById('tramo').appendChild(cv); }
  if ((circMap.n = (circMap.n || 0) + 1) % 4) return;
  const x = cv.getContext('2d'), S = 192, pad = 26, P = C.pts, f = (((dist % C.L) + C.L) % C.L) / C.L, at = P[Math.floor(f * C.N) % C.N], X = (q) => S / 2 + q[0] * (S - pad * 2), Y = (q) => S / 2 - q[1] * (S - pad * 2);
  x.clearRect(0, 0, S, S); x.lineJoin = x.lineCap = 'round';
  x.beginPath(); P.forEach((q, i) => (i ? x.lineTo(X(q), Y(q)) : x.moveTo(X(q), Y(q)))); x.closePath();
  x.strokeStyle = '#1A0A10'; x.lineWidth = 16; x.stroke(); x.strokeStyle = '#fff'; x.lineWidth = 9; x.stroke();
  const s0 = P[0], s1 = P[2], ang = Math.atan2(Y(s1) - Y(s0), X(s1) - X(s0));               // 🏁 start / finish line
  x.save(); x.translate(X(s0), Y(s0)); x.rotate(ang + Math.PI / 2); for (let i = 0; i < 4; i++) { x.fillStyle = i % 2 ? '#fff' : '#1A0A10'; x.fillRect(-10 + i * 5, -4, 5, 4); x.fillStyle = i % 2 ? '#1A0A10' : '#fff'; x.fillRect(-10 + i * 5, 0, 5, 4); } x.restore();
  x.beginPath(); x.arc(X(at), Y(at), 11, 0, Math.PI * 2); x.fillStyle = '#FF7A1A'; x.fill(); x.lineWidth = 4; x.strokeStyle = '#fff'; x.stroke();
  x.font = '900 24px "Arial Black", sans-serif'; x.textAlign = 'center'; x.lineWidth = 6; x.strokeStyle = '#1A0A10'; const lap = 'VUELTA ' + (Math.floor(dist / C.L) + 1);
  x.strokeText(lap, S / 2, S - 4); x.fillStyle = '#FFE36B'; x.fillText(lap, S / 2, S - 4);
}

// 🏁 CIRCUITOS (creator, 2026-12-07: «haz varios mapas que se desbloquean y que se puedan jugar como los carros de carreras»):
// you pick the circuit for your Carrera del Día; it only changes the look (curves, hills, scenery), the obstacles are the same for everyone
const CIRCS = [
  { id: 'dia', n: '🏁 Circuito del Día', d: 'cambia cada día' },
  { id: 'ovalo', n: '🌉 Óvalo del Puente', look: 'puente', shape: 'ovalo', d: 'dos rectas largas' },
  { id: 'desierto', n: '🌵 GP del Desierto', look: 'desierto', nPts: 10, wild: true, req: { races: 3 }, d: 'muchas curvas' },
  { id: 'playa', n: '🌴 Curvas de la Playa', look: 'caribe', nPts: 9, req: { best: 800 }, d: 'curvas junto al mar' },
  { id: 'ciudad', n: '🏙️ Circuito Urbano', look: 'ciudad', shape: 'cuadro', req: { jefe: 1 }, d: 'esquinas cerradas' },
  { id: 'montana', n: '⛰️ Montaña Rusa', look: 'mexico', hills: 3.2, req: { racha: 3 }, d: 'subidas y bajadas' },
  { id: 'noche', n: '🌙 GP Nocturno', look: 'ciudad', night: true, wild: true, nPts: 8, req: { reb: 15 }, d: 'de noche en la ciudad' }];
function progGet() { try { return JSON.parse(localStorage.getItem('lgv_prog') || '{}') || {}; } catch (e) { return {}; } }
function progSet(P) { try { localStorage.setItem('lgv_prog', JSON.stringify(P)); } catch (e) {} }
const circLaps = () => { try { return JSON.parse(localStorage.getItem('lgv_laps') || '{}') || {}; } catch (e) { return {}; } };
const circRacha = () => Math.max(progGet().racha || 0, (typeof RACHA_C !== 'undefined' && RACHA_C && RACHA_C.streak) || 0);
function circOk(c) { const q = c.req, P = progGet(); if (!q) return true;
  return q.races ? (P.races || 0) >= q.races : q.best ? (P.best || 0) >= q.best : q.jefe ? (P.jefe || 0) >= q.jefe : q.racha ? circRacha() >= q.racha : q.reb ? (P.reb || 0) >= q.reb : true; }
const circReq = (c) => { const q = c.req || {}; return q.races ? `correr ${q.races} carreras` : q.best ? `llegar a ${q.best} m` : q.jefe ? 'vencer al jefe del día' : q.racha ? `una racha de ${q.racha} días` : q.reb ? `${q.reb} rebases en total` : ''; };
const circUnlocked = () => CIRCS.filter(circOk);
function circPick() { let id = ''; try { id = localStorage.getItem('lgv_circ') || ''; } catch (e) {} const c = CIRCS.find((q) => q.id === id); return Object.assign({}, c && circOk(c) ? c : CIRCS[0]); }
function circProg(c) { const q = c.req || {}, P = progGet(); const [have, need] = q.races ? [P.races || 0, q.races] : q.best ? [Math.round(P.best || 0), q.best] : q.jefe ? [P.jefe || 0, 1] : q.racha ? [circRacha(), q.racha] : q.reb ? [P.reb || 0, q.reb] : [0, 0];
  return need ? `${Math.min(have, need)}/${need}` : ''; }
function circCard(c) { const ok = circOk(c), sel = circPick().id === c.id, lap = circLaps()[c.id];
  return `<button class="circC${sel ? ' on' : ''}${ok ? '' : ' lock'}" data-circ="${c.id}"><canvas width="120" height="90"></canvas><b>${c.n}</b><small>${ok ? (lap ? `⏱️ vuelta ${lap.toFixed(1)} s` : c.d) : `🔒 ${circReq(c)} · ${circProg(c)}`}</small></button>`; }
function circDraw(cv, c) { if (!cv) return; const C = lgvCircuit(c.id === 'dia' ? cdmxDay(nowMin()) : c.id, c), x = cv.getContext('2d'), W = cv.width, H = cv.height, sc = Math.min(W, H) - 22;
  x.clearRect(0, 0, W, H); x.lineJoin = x.lineCap = 'round'; x.beginPath(); C.pts.forEach((q, i) => { const X = W / 2 + q[0] * sc, Y = H / 2 - q[1] * sc; i ? x.lineTo(X, Y) : x.moveTo(X, Y); }); x.closePath();
  x.strokeStyle = '#1A0A10'; x.lineWidth = 10; x.stroke(); x.strokeStyle = circOk(c) ? ({ puente: '#9AD8FF', desierto: '#F2B36B', caribe: '#7CFF6A', ciudad: '#C9CDD6', mexico: '#FFD23F' }[c.look] || '#FF7A1A') : '#8A8A96'; x.lineWidth = 5; x.stroke();
  if (c.night) { x.fillStyle = '#FFE36B'; x.beginPath(); x.arc(W - 14, 13, 6, 0, 7); x.fill(); } }
// ⚔️ DUELO EN LA CARRERA: a link that makes your friend race against your best run of today
const rduelGet = () => { try { const j = JSON.parse(localStorage.getItem('lgv_rduel') || 'null'); return j && j.day === cdmxDay(nowMin()) ? j : null; } catch (e) { return null; } };
const rduelBanner = () => { const d = rduelGet(); return d && d.u !== (me || '').toLowerCase() ? `<p class="rDuelB">⚔️ <b>@${escH(d.u)}</b> te retó: corre y gánale a su mejor carrera de hoy (sale en rojo)</p>` : ''; };
{ const qs = new URLSearchParams(location.search), u = (qs.get('carrera') || '').toLowerCase().replace(/^@+/, '').replace(/[^a-z0-9._]/g, '');
  if (u) { try { localStorage.setItem('lgv_rduel', JSON.stringify({ u, day: cdmxDay(nowMin()) })); } catch (e) {} qs.delete('carrera'); history.replaceState(null, '', location.pathname + (qs.toString() ? '?' + qs : ''));
    setTimeout(() => { toast(`⚔️ @${u} te retó a la CARRERA DEL DÍA. ¡Gánale!`, 6000); openRace(); }, 5000); } }
async function raceDuelShare(m) { const url = `https://lagranvuelta.com/?carrera=${encodeURIComponent((me || '').toLowerCase())}`, text = `⚔️ Te reto en la CARRERA DEL DÍA de La Gran Vuelta: hice ${fmt(Math.round(m))} m. ¿Me ganas?`;
  try { if (navigator.share) { await navigator.share({ text, url }); return; } } catch (e) { return; }
  try { await navigator.clipboard.writeText(text + ' ' + url); toast('⚔️ Link copiado: mándaselo a tu amigo', 3500); } catch (e) { toast(url, 6000); } }
// 🏅 INSIGNIAS: they show on your card for everybody (lgv_badges / lgv_badge_add)
const BADGE_INFO = { idea: ['💡', 'Creador de ideas'], torneo: ['🏆', 'Torneo del Puente'], jefe: ['🐕‍🦺', 'Venció al jefe'], racha7: ['🔥', 'Racha de 7 días'], duelo: ['⚔️', 'Ganó un duelo'],
  circuitos: ['🏁', 'Todos los circuitos'], rebase50: ['🏃', '50 rebases'], mini: ['⚡', 'Rayo del sprint (menos de 11.5 s)'],
  bug: ['🐛', 'Cazador de bugs (encontró un error del juego)'], salto: ['🦔', 'Saltador de erizos (1.000 m)'] };
var BADGES = {};
async function loadBadges() { if (!ONLINE) return; try { const j = await rpc('lgv_badges', {}, true); if (j && typeof j === 'object' && !Array.isArray(j)) BADGES = j; } catch (e) {} badgeNews(); }
// 🏅 a badge given by the server (🐛 bug hunter, 💡 idea hecha…): tell its owner once, on this phone
function badgeNews() { if (!me || !token) return; const mine = (BADGES[me.toLowerCase()] || []).filter((k) => BADGE_INFO[k]); let seen = null;
  try { seen = JSON.parse(localStorage.getItem('lgv_bseen') || 'null'); } catch (e) {}
  if (seen) for (const k of mine.filter((k) => !seen.includes(k) && ['bug', 'idea', 'torneo'].includes(k))) toast(`🏅 ¡Ganaste la insignia ${BADGE_INFO[k][0]} ${BADGE_INFO[k][1]}! Sale en tu ficha para que todos la vean`, 7000);
  try { localStorage.setItem('lgv_bseen', JSON.stringify(mine)); } catch (e) {} }
setTimeout(loadBadges, 4000); setInterval(loadBadges, 600000);
async function badgeCheck() { if (!token || !me) return; const P = progGet(), mine = BADGES[me.toLowerCase()] || [], want = [];
  if ((P.jefe || 0) >= 1) want.push('jefe'); if (circRacha() >= 7) want.push('racha7'); if ((P.duel || 0) >= 1) want.push('duelo');
  if (circUnlocked().length === CIRCS.length) want.push('circuitos'); if ((P.reb || 0) >= 50) want.push('rebase50'); if (P.sprintBest && P.sprintBest < 11.5) want.push('mini'); if ((P.saltoBest || 0) >= 1000) want.push('salto');
  for (const k of want.filter((k) => !mine.includes(k))) { try { await rpc('lgv_badge_add', { p_token: token, p_code: k }, true); (BADGES[me.toLowerCase()] = BADGES[me.toLowerCase()] || []).push(k); toast(`🏅 ¡Nueva insignia: ${BADGE_INFO[k][0]} ${BADGE_INFO[k][1]}! Sale en tu ficha`, 5000); } catch (e) {} } }
// 🏃 MINIJUEGO «SPRINT FINAL» (creator, 2026-12-07: replaces «atrapa latas», «no me gusta»): the last 100 m against a real runner of
// the race. Tap left and right in turn as fast as you can (the same side twice = you lose speed). Win = the day's reto (+15 min, once a day)
function miniOpen() {
  let box = document.getElementById('mini');
  if (!box) { box = document.createElement('div'); box.id = 'mini'; box.innerHTML = '<canvas></canvas><div class="mTop"><b class="mS">📏 100 m</b><b class="mT">⏱ 0.0</b><button class="mX">✕</button></div><div class="mEnd"></div>'; document.body.appendChild(box); }
  const cv = box.querySelector('canvas'), x = cv.getContext('2d'), end = box.querySelector('.mEnd'); box.style.display = 'block'; end.style.display = 'none';
  const dpr = Math.min(2, devicePixelRatio), W = cv.width = Math.round(innerWidth * dpr), H = cv.height = Math.round(innerHeight * dpr), u = Math.min(W, H * 0.6) / 100;
  const pool = RUN.slice(0, 12).filter((o) => o.user !== me), rv = pool[Math.floor(Math.random() * pool.length)] || RUN[0] || { user: 'rival' };
  const RT = 13.4 + Math.random() * 0.9, TAU = 0.9, RV = 100 / (RT - TAU * (1 - Math.exp(-RT / TAU)));   // the rival's time: 13.4-14.3 s (a good steady tapper beats it)
  const S = { t: -3, d: 0, v: 0, last: '', taps: 0, bad: 0, rd: 0, myT: 0, rT: 0, on: true, flash: 0, warn: 0, ph: 0, rph: 0, press: { L: 0, R: 0 } }; let lastF = performance.now(), raf = 0;
  const tap = (side) => { S.press[side] = 0.12; if (S.t < 0 || S.myT) return;
    if (side === S.last) { S.v *= 0.82; S.bad++; S.warn = 0.6; try { SND.hit(); } catch (e) {} if (navigator.vibrate) navigator.vibrate(30); }
    else { S.v += (11.5 - S.v) * 0.16; S.taps++; try { SND.step(); } catch (e) {} }
    S.last = side; };
  cv.onpointerdown = (e) => { e.preventDefault(); tap(e.clientX < innerWidth / 2 ? 'L' : 'R'); };
  const key = (e) => { if (e.repeat) return; if (e.key === 'ArrowLeft' || e.key === 'a') tap('L'); if (e.key === 'ArrowRight' || e.key === 'd') tap('R'); }; addEventListener('keydown', key);
  const stop = () => { S.on = false; cancelAnimationFrame(raf); removeEventListener('keydown', key); box.style.display = 'none'; };
  box.querySelector('.mX').onclick = stop;
  const finish = async () => { S.on = false; removeEventListener('keydown', key); const won = S.myT && S.myT < S.rT, P = progGet();
    if (S.myT && (!P.sprintBest || S.myT < P.sprintBest)) P.sprintBest = +S.myT.toFixed(2); if (won) P.sprintWins = (P.sprintWins || 0) + 1; progSet(P);
    const dif = Math.abs((S.myT || 99) - S.rT).toFixed(2);
    end.style.display = 'grid'; end.innerHTML = `<div class="te"><div class="tt">${won ? '🏆 ¡GANASTE!' : '😮 ¡CASI!'}</div><div class="tb">${S.myT ? S.myT.toFixed(2) + ' s' : '—'}</div>
      <p>${won ? `Le ganaste a <b>@${rv.user}</b> por ${dif} s` : `<b>@${rv.user}</b> llegó primero (${S.rT.toFixed(2)} s)`} · tu récord: <b>${P.sprintBest ? P.sprintBest.toFixed(2) + ' s' : '—'}</b></p>
      <p class="ts">${won ? '✅ ¡Reto cumplido! +15 min (una vez al día)' : 'Toca <b>izquierda y derecha</b> sin repetir el mismo lado. Gánale para ganar +15 min'}</p>
      <button class="ebtn big mAgain">🔁 OTRA VEZ</button><button class="ebtn mRace">🏁 IR A LA CARRERA</button><button class="ebtn mBack">VOLVER</button></div>`;
    end.querySelector('.mAgain').onclick = () => { stop(); miniOpen(); }; end.querySelector('.mBack').onclick = stop; end.querySelector('.mRace').onclick = () => { stop(); openRace(); };
    if (won && token && !retosDone().includes('mini')) { try { const j = await rpc('lgv_reto_claim', { p_token: token, p_k: 'mini' }, true); if (j && j.ok) { const d = retosDone(); d.push('mini'); retosMark(d); toast('✅ ¡Reto del minijuego! +15 min (llegan en unos minutos)', 4500); } } catch (e) {} }
    else if (won && !token) toast('🔎 Verifica tu @ para cobrar los +15 min', 4000);
    badgeCheck(); };
  const txt = (t, X, Y, size, col, lw) => { x.font = `900 ${Math.round(size)}px "Arial Black", sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.lineJoin = 'round';
    x.lineWidth = lw || size * 0.22; x.strokeStyle = '#1A0A10'; x.strokeText(t, X, Y, W * 0.94); x.fillStyle = col || '#fff'; x.fillText(t, X, Y, W * 0.94); };
  const runner = (X, Y, s, ph, shirt, skin, run) => { const a = Math.sin(ph) * (run ? 0.9 : 0.15), b = -a;   // side view, running to the right
    x.lineCap = 'round'; x.strokeStyle = '#1A0A10';
    const limb = (ox, oy, ang, len, w, col) => { x.lineWidth = w + s * 0.06; x.strokeStyle = '#1A0A10'; x.beginPath(); x.moveTo(X + ox, Y + oy); x.lineTo(X + ox + Math.sin(ang) * len, Y + oy + Math.cos(ang) * len); x.stroke();
      x.lineWidth = w; x.strokeStyle = col; x.beginPath(); x.moveTo(X + ox, Y + oy); x.lineTo(X + ox + Math.sin(ang) * len, Y + oy + Math.cos(ang) * len); x.stroke(); };
    limb(0, -s * 0.55, b, s * 0.58, s * 0.16, '#2B2B3A'); limb(0, -s * 0.55, a, s * 0.58, s * 0.16, '#3A3A4E');
    x.fillStyle = '#1A0A10'; x.beginPath(); x.ellipse(X + s * 0.04, Y - s * 0.9, s * 0.27, s * 0.42, 0.15, 0, 7); x.fill();
    x.fillStyle = shirt; x.beginPath(); x.ellipse(X + s * 0.04, Y - s * 0.9, s * 0.22, s * 0.37, 0.15, 0, 7); x.fill();
    limb(s * 0.05, -s * 1.12, a * 0.9 + 0.2, s * 0.42, s * 0.12, skin);
    x.fillStyle = '#1A0A10'; x.beginPath(); x.arc(X + s * 0.12, Y - s * 1.5, s * 0.25, 0, 7); x.fill(); x.fillStyle = skin; x.beginPath(); x.arc(X + s * 0.12, Y - s * 1.5, s * 0.2, 0, 7); x.fill();
    x.fillStyle = '#1A0A10'; x.beginPath(); x.arc(X + s * 0.22, Y - s * 1.53, s * 0.035, 0, 7); x.fill(); };
  const loop = (now) => { if (!S.on) return; const dt = Math.min(0.05, (now - lastF) / 1000); lastF = now; S.t += dt;
    for (const k of ['L', 'R']) S.press[k] = Math.max(0, S.press[k] - dt); S.warn = Math.max(0, S.warn - dt);
    if (S.t > 0) { if (!S.myT) { S.v = Math.max(0, S.v - S.v * 0.45 * dt); S.d += S.v * dt; if (S.d >= 100) { S.myT = S.t - (S.d - 100) / Math.max(1, S.v); S.d = 100; try { SND.cheer(); } catch (e) {} } }
      else { S.v *= 1 - 2 * dt; S.d += S.v * dt; }
      const rd = RV * (S.t - TAU * (1 - Math.exp(-S.t / TAU))); if (!S.rT && rd >= 100) S.rT = RT; S.rd = rd; }
    S.ph += S.v * dt * 1.25; S.rph += (S.t > 0 ? RV : 0) * dt * 1.25;
    if (S.myT && S.t > Math.max(S.myT, S.rT || 0) + 1.2 || S.t > 30) { if (!S.rT) S.rT = RT; return finish(); }
    // 🎨 the stadium: sky, stands with the crowd, a red tartan with two lanes; the camera follows you
    const cam = S.d - 3, ppm = W / 13, X0 = W * 0.3, px = (m) => X0 + (m - cam) * ppm, trackY = H * 0.43, laneH = H * 0.12;
    const g = x.createLinearGradient(0, 0, 0, trackY); g.addColorStop(0, '#3E8FE0'); g.addColorStop(1, '#D6EEFF'); x.fillStyle = g; x.fillRect(0, 0, W, H);
    x.fillStyle = '#4A4F5C'; x.fillRect(0, trackY - H * 0.2, W, H * 0.17);
    for (let r = 0; r < 5; r++) for (let i = -2; i < 34; i++) { const cx = ((i * 1.3 - cam * 0.6) % 44 + 44) % 44 * (W / 40) - W * 0.05, cy = trackY - H * 0.185 + r * H * 0.032;
      x.fillStyle = '#' + SHIRTS[((i * 7 + r * 3) % SHIRTS.length + SHIRTS.length) % SHIRTS.length].toString(16).padStart(6, '0'); x.beginPath(); x.arc(cx + (r % 2) * W * 0.02, cy + Math.sin(now / 120 + i + r) * (S.v > 6 ? 3 * dpr : 1), W * 0.013, 0, 7); x.fill(); }
    x.fillStyle = '#86C95A'; x.fillRect(0, trackY - H * 0.03, W, H * 0.03); x.fillRect(0, trackY + laneH * 2, W, H);
    x.fillStyle = '#F2654A'; x.fillRect(0, trackY, W, laneH * 2); x.fillStyle = '#fff'; for (const k of [0, 1, 2]) x.fillRect(0, trackY + laneH * k - dpr * 1.5, W, dpr * 3);
    for (let m = Math.floor(cam / 10) * 10; m < cam + 16; m += 10) if (m > 0 && m < 100) { const X = px(m); x.fillStyle = 'rgba(255,255,255,.5)'; x.fillRect(X - dpr, trackY, dpr * 2, laneH * 2); txt(`${100 - m} m`, X, trackY + laneH * 2 + H * 0.025, H * 0.022, '#fff'); }
    { const X = px(100), q = laneH / 4; for (let r = 0; r < 8; r++) for (let c = 0; c < 2; c++) { x.fillStyle = (r + c) % 2 ? '#1A0A10' : '#fff'; x.fillRect(X + c * q, trackY + r * q, q, q); }
      x.fillStyle = '#fff'; x.fillRect(X - dpr * 3, trackY - H * 0.12, dpr * 6, H * 0.12); txt('META', X + q, trackY - H * 0.135, H * 0.03, '#FFD23F'); }
    // speed lines when you fly
    if (S.v > 7) { x.strokeStyle = 'rgba(255,255,255,.55)'; x.lineWidth = dpr * 2; for (let i = 0; i < 8; i++) { const yy = trackY - H * 0.02 + ((i * 97 + now * 0.3) % (laneH * 2.4)), xx = ((i * 233 - now * 1.4) % W + W) % W; x.beginPath(); x.moveTo(xx, yy); x.lineTo(xx + W * 0.08 * (S.v - 7) / 4, yy); x.stroke(); } }
    const s = laneH * 0.72;
    const rX = px(S.rd); if (rX > -s && rX < W + s) { runner(rX, trackY + laneH * 0.9, s, S.rph, '#2F7BE0', '#C68B5E', S.t > 0); txt('@' + rv.user, rX, trackY + laneH * 0.9 - s * 1.95, H * 0.02, '#7FD3FF'); }
    else txt(rX >= W ? `@${rv.user} va ${Math.round(S.rd - S.d)} m adelante ▶` : `◀ @${rv.user} va ${Math.round(S.d - S.rd)} m atrás`, W / 2, trackY - H * 0.045, H * 0.022, '#7FD3FF');
    runner(px(S.d), trackY + laneH * 1.9, s, S.ph, '#F2741E', '#F0C29A', S.t > 0 || S.v > 0); txt('TÚ', px(S.d), trackY + laneH * 1.9 - s * 1.95, H * 0.024, '#FFD23F');
    // 📊 who leads: a bar with two dots
    { const bx = W * 0.08, bw = W * 0.84, by = H * 0.115; x.fillStyle = 'rgba(26,10,16,.55)'; x.fillRect(bx, by - dpr * 3, bw, dpr * 6);
      for (const [m, col] of [[S.rd, '#2F7BE0'], [S.d, '#F2741E']]) { x.fillStyle = '#1A0A10'; x.beginPath(); x.arc(bx + bw * Math.min(1, m / 100), by, dpr * 9, 0, 7); x.fill(); x.fillStyle = col; x.beginPath(); x.arc(bx + bw * Math.min(1, m / 100), by, dpr * 6.5, 0, 7); x.fill(); }
      txt('🏁', bx + bw + W * 0.03, by, H * 0.022); }
    txt(`${(S.v * 3.6).toFixed(0)} km/h`, W / 2, H * 0.17, H * 0.034, S.v > 8 ? '#FFD23F' : '#fff');
    // 👆 the two buttons: the one you must tap next glows
    const bh = H * 0.2, by0 = H - bh - H * 0.03;
    for (const [k, bx, lab] of [['L', W * 0.04, '◀ IZQ'], ['R', W * 0.52, 'DER ▶']]) { const want = S.t > 0 && !S.myT && S.last !== k, pr = S.press[k] > 0;
      x.fillStyle = '#1A0A10'; x.beginPath(); x.roundRect ? x.roundRect(bx, by0 + (pr ? dpr * 4 : 0), W * 0.44, bh, W * 0.04) : x.rect(bx, by0, W * 0.44, bh); x.fill();
      x.fillStyle = pr ? '#FFB01F' : want ? '#FFD23F' : '#C9CDD6'; x.beginPath(); x.roundRect ? x.roundRect(bx + dpr * 4, by0 + dpr * 4 + (pr ? dpr * 4 : 0), W * 0.44 - dpr * 8, bh - dpr * 12, W * 0.035) : x.rect(bx, by0, W * 0.44, bh); x.fill();
      x.font = `900 ${Math.round(bh * 0.24)}px "Arial Black", sans-serif`; x.fillStyle = '#1A0A10'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(lab, bx + W * 0.22, by0 + bh * 0.47 + (pr ? dpr * 4 : 0)); }
    if (S.warn > 0) txt('¡ALTERNA! ◀ ▶', W / 2, by0 - H * 0.05, H * 0.04, '#FF5A5A');
    if (S.t < 0) { const n = Math.ceil(-S.t); txt(String(n), W / 2, H * 0.3, H * 0.12, n === 1 ? '#FFD23F' : '#FF5A5A');
      txt(`🏃 Sprint final contra @${rv.user}`, W / 2, H * 0.62, H * 0.03, '#fff'); txt('Toca IZQ y DER, uno y uno, ¡rápido!', W / 2, H * 0.67, H * 0.026, '#FFD23F'); }
    else if (S.t < 0.7) txt('¡YA!', W / 2, H * 0.3, H * 0.12, '#7CFF6A');
    if (S.myT) txt(S.rT && S.rT < S.myT ? `😮 ${S.myT.toFixed(2)} s` : `🏆 ${S.myT.toFixed(2)} s`, W / 2, H * 0.3, H * 0.07, S.rT && S.rT < S.myT ? '#fff' : '#FFD23F');
    box.querySelector('.mS').textContent = `📏 ${Math.max(0, Math.ceil(100 - S.d))} m`; box.querySelector('.mT').textContent = `⏱ ${Math.max(0, S.myT || S.t).toFixed(1)}`;
    raf = requestAnimationFrame(loop); };
  raf = requestAnimationFrame(loop);
  if (location.hash === '#tramodemo' || location.hash === '#commdemo') { window.__mini = S; window.__tap = tap; }
}
if (location.hash === '#tramodemo' || location.hash === '#commdemo') { window.__miniOpen = miniOpen; window.__prog = (P) => progSet(P); }

// 🦔 MINIJUEGO «SALTA ERIZOS» (idea más votada del buzón, @luisferng1, 2026-12-09: «uno tipo saltar obstáculos… puedes poner erizos»).
// Our own endless jumper: your runner runs on its own and goes faster and faster; tap (or space) to jump, tap again in the air
// for a double jump. Erizos, conos, vallas and charcos; ⚡ cans in the air are +25 m. Reach SALTO_META m = reto 'salto' (+15 min, once a day).
const SALTO_META = 400;
function saltoOpen() {
  let box = document.getElementById('salto');
  if (!box) { box = document.createElement('div'); box.id = 'salto'; box.innerHTML = '<canvas></canvas><div class="mTop"><b class="mS">📏 0 m</b><b class="mT">🏆 0 m</b><button class="mX">✕</button></div><div class="mEnd"></div>'; document.body.appendChild(box); }
  const cv = box.querySelector('canvas'), x = cv.getContext('2d'), end = box.querySelector('.mEnd'); box.style.display = 'block'; end.style.display = 'none';
  const dpr = Math.min(2, devicePixelRatio), W = cv.width = Math.round(innerWidth * dpr), H = cv.height = Math.round(innerHeight * dpr);
  const tall = H > W * 1.2, ppm = tall ? W / 10.5 : Math.min(W / 13, H / 9), X0 = W * (tall ? 0.13 : 0.16), GY = H * (tall ? 0.6 : 0.68), VMAX = Math.min(21, ((W - X0) / ppm) / 0.75), P0 = progGet(), best0 = P0.saltoBest || 0;   // VMAX: never faster than 0.75 s of road in view (portrait phones)
  const S = { t: -2.2, d: 0, v: 8, y: 0, vy: 0, jumps: 0, obs: [], cans: [], next: 18, bonus: 0, on: true, dead: false, ph: 0, flash: 0, pops: [], shake: 0, deadT: 0 };
  let lastF = performance.now(), raf = 0;
  const KINDS = [{ k: 'erizo', w: 1.0, h: 0.7 }, { k: 'cono', w: 0.6, h: 0.9 }, { k: 'valla', w: 0.35, h: 1.25 }, { k: 'charco', w: 1.9, h: 0.08 }, { k: 'erizo2', w: 2.0, h: 0.7 }];
  const jump = () => { if (S.dead) return; if (S.t < 0) return;
    if (S.y <= 0.001) { S.vy = 11.2; S.jumps = 1; try { SND.hop(); } catch (e) {} }
    else if (S.jumps === 1) { S.vy = 9.5; S.jumps = 2; try { SND.swish(); } catch (e) {} } };
  cv.onpointerdown = (e) => { e.preventDefault(); jump(); };
  const key = (e) => { if (e.repeat) return; if (e.key === ' ' || e.key === 'ArrowUp' || e.key === 'w') { e.preventDefault(); jump(); } }; addEventListener('keydown', key);
  const stop = () => { S.on = false; cancelAnimationFrame(raf); removeEventListener('keydown', key); box.style.display = 'none'; };
  box.querySelector('.mX').onclick = stop;
  const score = () => Math.floor(S.d + S.bonus);
  const finish = async () => { S.on = false; removeEventListener('keydown', key); const m = score(), P = progGet(), rec = P.saltoBest > 0 && m > P.saltoBest;
    if (m > (P.saltoBest || 0)) P.saltoBest = m; P.saltos = (P.saltos || 0) + 1; progSet(P); const won = m >= SALTO_META;
    end.style.display = 'grid'; end.innerHTML = `<div class="te"><div class="tt">${rec ? '🏆 ¡NUEVO RÉCORD!' : won ? '🦔 ¡BIEN SALTADO!' : '💥 ¡AUCH!'}</div><div class="tb">${fmt(m)} m</div>
      <p>Tu récord: <b>${fmt(P.saltoBest || m)} m</b></p>
      <p class="ts">${won ? '✅ ¡Llegaste a ' + SALTO_META + ' m! +15 min (una vez al día)' : 'Llega a <b>' + SALTO_META + ' m</b> para ganar +15 min. Toca para saltar y otra vez en el aire = doble salto'}</p>
      <button class="ebtn big mAgain">🔁 OTRA VEZ</button><button class="ebtn mBack">VOLVER</button></div>`;
    end.querySelector('.mAgain').onclick = () => { stop(); saltoOpen(); }; end.querySelector('.mBack').onclick = stop;
    try { usoEv('salto:' + (won ? 'meta' : 'fin')); } catch (e) {}
    if (won && token && !retosDone().includes('salto')) { try { const j = await rpc('lgv_reto_claim', { p_token: token, p_k: 'salto' }, true);
      if (j && j.ok) { const d = retosDone(); d.push('salto'); retosMark(d); toast('✅ ¡Reto de SALTA ERIZOS! +15 min (llegan en unos minutos)', 4500); }
      else if (j && j.error) toast('🦔 ' + j.error, 4000); } catch (e) {} }
    else if (won && !token) toast('🔎 Verifica tu @ para cobrar los +15 min', 4000);
    badgeCheck(); };
  const txt = (t, X, Y, size, col, lw) => { x.font = `900 ${Math.round(size)}px "Arial Black", sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.lineJoin = 'round';
    x.lineWidth = lw || size * 0.22; x.strokeStyle = '#1A0A10'; x.strokeText(t, X, Y, W * 0.94); x.fillStyle = col || '#fff'; x.fillText(t, X, Y, W * 0.94); };
  const ink = '#1A0A10';
  const drawRunner = (X, Y, s, ph, air) => {   // side view, to the right (s = 1 m in px)
    const a = air ? 0.7 : Math.sin(ph) * 0.9, b = air ? -0.5 : -a;
    const limb = (ox, oy, ang, len, w, col) => { for (const [lw, c] of [[w + s * 0.07, ink], [w, col]]) { x.lineWidth = lw; x.strokeStyle = c; x.lineCap = 'round'; x.beginPath(); x.moveTo(X + ox, Y + oy); x.lineTo(X + ox + Math.sin(ang) * len, Y + oy + Math.cos(ang) * len); x.stroke(); } };
    limb(0, -s * 0.8, b, s * 0.8, s * 0.2, '#2B2B3A'); limb(0, -s * 0.8, a, s * 0.8, s * 0.2, '#3A3A4E');
    x.fillStyle = ink; x.beginPath(); x.ellipse(X + s * 0.05, Y - s * 1.2, s * 0.33, s * 0.5, 0.15, 0, 7); x.fill();
    x.fillStyle = '#F2741E'; x.beginPath(); x.ellipse(X + s * 0.05, Y - s * 1.2, s * 0.27, s * 0.44, 0.15, 0, 7); x.fill();
    limb(s * 0.06, -s * 1.45, (air ? -2.4 : a * 0.9 + 0.2), s * 0.5, s * 0.15, '#F0C29A');
    x.fillStyle = ink; x.beginPath(); x.arc(X + s * 0.15, Y - s * 1.9, s * 0.3, 0, 7); x.fill(); x.fillStyle = '#F0C29A'; x.beginPath(); x.arc(X + s * 0.15, Y - s * 1.9, s * 0.24, 0, 7); x.fill();
    x.fillStyle = ink; x.beginPath(); x.arc(X + s * 0.27, Y - s * 1.94, s * 0.045, 0, 7); x.fill(); };
  const drawObs = (o, X) => { const s = ppm, w = o.w * s, h = o.h * s;
    if (o.k === 'erizo' || o.k === 'erizo2') { const n = o.k === 'erizo2' ? 2 : 1; for (let i = 0; i < n; i++) { const cx = X + (i + 0.5) * (w / n), r = (w / n) * 0.5;
        x.fillStyle = ink; for (let j = 0; j <= 8; j++) { const an = Math.PI + (j / 8) * Math.PI; x.beginPath(); x.moveTo(cx + Math.cos(an) * r * 0.6, GY + Math.sin(an) * r * 0.6);
          x.lineTo(cx + Math.cos(an) * r * 1.25, GY + Math.sin(an) * h * 1.15); x.lineTo(cx + Math.cos(an + 0.2) * r * 0.6, GY + Math.sin(an + 0.2) * r * 0.6); x.fill(); }
        x.beginPath(); x.ellipse(cx, GY, r, h * 0.85, 0, Math.PI, 0); x.fill(); x.fillStyle = '#8A5A3A'; x.beginPath(); x.ellipse(cx, GY, r * 0.86, h * 0.72, 0, Math.PI, 0); x.fill();
        x.fillStyle = '#E8C49A'; x.beginPath(); x.ellipse(cx - r * 0.75, GY - h * 0.22, r * 0.3, h * 0.25, 0, 0, 7); x.fill();
        x.fillStyle = ink; x.beginPath(); x.arc(cx - r * 0.78, GY - h * 0.3, s * 0.04, 0, 7); x.fill(); x.beginPath(); x.arc(cx - r * 1.02, GY - h * 0.2, s * 0.05, 0, 7); x.fill(); } }
    else if (o.k === 'cono') { x.fillStyle = ink; x.beginPath(); x.moveTo(X - s * 0.06, GY); x.lineTo(X + w / 2, GY - h - s * 0.06); x.lineTo(X + w + s * 0.06, GY); x.fill();
      x.fillStyle = '#FF8A1F'; x.beginPath(); x.moveTo(X, GY - s * 0.03); x.lineTo(X + w / 2, GY - h); x.lineTo(X + w, GY - s * 0.03); x.fill();
      x.fillStyle = '#fff'; x.fillRect(X + w * 0.28, GY - h * 0.5, w * 0.44, h * 0.12); }
    else if (o.k === 'valla') { x.fillStyle = ink; x.fillRect(X - s * 0.05, GY - h - s * 0.05, w + s * 0.1, s * 0.3); x.fillRect(X, GY - h, s * 0.08, h); x.fillRect(X + w - s * 0.08, GY - h, s * 0.08, h);
      for (let i = 0; i < 3; i++) { x.fillStyle = i % 2 ? '#fff' : '#FF5A5A'; x.fillRect(X + (i * w) / 3, GY - h, w / 3, s * 0.2); } }
    else { x.fillStyle = ink; x.beginPath(); x.ellipse(X + w / 2, GY + s * 0.02, w / 2 + s * 0.05, s * 0.16, 0, 0, 7); x.fill();
      x.fillStyle = '#4FA3EC'; x.beginPath(); x.ellipse(X + w / 2, GY + s * 0.02, w / 2, s * 0.11, 0, 0, 7); x.fill(); x.fillStyle = '#BFE3FF'; x.fillRect(X + w * 0.3, GY - s * 0.02, w * 0.2, s * 0.03); } };
  const spawn = () => { const sp = Math.min(1, S.d / 900), pool = S.d < 120 ? KINDS.slice(0, 2) : S.d < 300 ? KINDS.slice(0, 4) : KINDS;
    const o = Object.assign({}, pool[Math.floor(Math.random() * pool.length)]); o.m = S.next; S.obs.push(o);
    if (Math.random() < 0.35) S.cans.push({ m: o.m + o.w / 2, y: 2.3 + Math.random() * 0.8, got: false });
    S.next += Math.max(6.5, S.v * (1.05 - sp * 0.3)) + Math.random() * S.v * 0.9; };
  const loop = (now) => { if (!S.on) return; const dt = Math.min(0.04, (now - lastF) / 1000); lastF = now; S.t += dt;
    if (S.t > 0 && !S.dead) {
      S.v = Math.min(VMAX, 8 + S.d * 0.012); S.d += S.v * dt; S.ph += S.v * dt * 1.6;
      S.vy -= 32 * dt; S.y = Math.max(0, S.y + S.vy * dt); if (S.y === 0) { S.vy = 0; S.jumps = 0; }
      while (S.next < S.d + 16) spawn();
      S.obs = S.obs.filter((o) => o.m + o.w > S.d - 4); S.cans = S.cans.filter((c) => c.m > S.d - 4);
      for (const o of S.obs) { const hitX = o.m < S.d + 0.28 && o.m + o.w > S.d - 0.25, hitY = o.k === 'charco' ? S.y < 0.05 : S.y < o.h * 0.85;
        if (hitX && hitY && o.k === 'charco' && o.m + 0.25 < S.d && o.m + o.w - 0.25 > S.d || hitX && hitY && o.k !== 'charco') {
          S.dead = true; S.deadT = S.t; S.shake = 0.35; try { o.k === 'charco' ? SND.water() : SND.hit(); } catch (e) {} if (navigator.vibrate) navigator.vibrate(80); break; } }
      for (const c of S.cans) if (!c.got && Math.abs(c.m - S.d) < 0.5 && Math.abs(S.y + 1.1 - c.y) < 0.9) { c.got = true; S.bonus += 25; S.pops.push({ t: 0.9, txt: '⚡ +25 m' }); try { SND.bling(); } catch (e) {} } }
    if (S.dead && S.t - S.deadT > 0.9) return finish();
    // 🎨 sky, hills, the road
    const g = x.createLinearGradient(0, 0, 0, GY); g.addColorStop(0, '#3E8FE0'); g.addColorStop(1, '#D6EEFF'); x.fillStyle = g; x.fillRect(0, 0, W, H);
    const sh = S.shake > 0 ? (Math.random() - 0.5) * 14 * dpr : 0; S.shake = Math.max(0, S.shake - dt); x.save(); x.translate(sh, 0);
    x.fillStyle = 'rgba(255,255,255,.9)'; for (let i = 0; i < 5; i++) { const cx = ((i * W * 0.31 - S.d * ppm * 0.08) % (W * 1.4) + W * 1.4) % (W * 1.4) - W * 0.2, cy = H * (0.12 + (i % 3) * 0.07);
      x.beginPath(); x.arc(cx, cy, W * 0.05, 0, 7); x.arc(cx + W * 0.05, cy - W * 0.02, W * 0.06, 0, 7); x.arc(cx + W * 0.11, cy, W * 0.045, 0, 7); x.fill(); }
    for (const [k, col, hh] of [[0.25, '#7FBF6A', 0.16], [0.5, '#5FA84E', 0.1]]) { x.fillStyle = col; x.beginPath(); x.moveTo(0, GY);
      for (let i = 0; i <= 24; i++) { const xx = (i / 24) * W, wv = (xx + S.d * ppm * k) / (W * 0.35); x.lineTo(xx, GY - H * hh * (0.6 + 0.4 * Math.sin(wv) * Math.sin(wv * 0.37 + 1))); }
      x.lineTo(W, GY); x.fill(); }
    x.fillStyle = '#86C95A'; x.fillRect(0, GY, W, H - GY); x.fillStyle = '#C9A26B'; x.fillRect(0, GY, W, H * 0.07); x.fillStyle = ink; x.fillRect(0, GY - dpr, W, dpr * 3);
    x.fillStyle = 'rgba(26,10,16,.18)'; for (let m = Math.floor(S.d - 3); m < S.d + 12; m++) { const X = X0 + (m - S.d) * ppm; x.fillRect(X, GY + H * 0.03, ppm * 0.4, dpr * 3); }
    for (let m = Math.ceil((S.d - 3) / 100) * 100; m < S.d + 12; m += 100) if (m > 0) { const X = X0 + (m - S.d) * ppm; x.fillStyle = '#fff'; x.fillRect(X - dpr * 2, GY - ppm * 1.8, dpr * 4, ppm * 1.8); txt(`${m} m`, X, GY - ppm * 2, ppm * 0.32, m === SALTO_META ? '#FFD23F' : '#fff'); }
    if (best0 > 0) { const X = X0 + (best0 - S.bonus - S.d) * ppm; if (X > -20 && X < W + 20) { x.fillStyle = '#FFD23F'; x.fillRect(X - dpr * 2, GY - ppm * 2.6, dpr * 4, ppm * 2.6); txt('🏆 RÉCORD', X, GY - ppm * 2.85, ppm * 0.28, '#FFD23F'); } }
    for (const o of S.obs) { const X = X0 + (o.m - S.d) * ppm; if (X < W + ppm * 2 && X + o.w * ppm > -ppm) drawObs(o, X); }
    for (const c of S.cans) if (!c.got) { const X = X0 + (c.m - S.d) * ppm, Y = GY - c.y * ppm + Math.sin(now / 200 + c.m) * ppm * 0.08; txt('⚡', X, Y, ppm * 0.75, '#FFD23F', ppm * 0.1); }
    x.fillStyle = 'rgba(26,10,16,.25)'; x.beginPath(); x.ellipse(X0, GY + dpr * 2, ppm * 0.4 * (1 - Math.min(0.6, S.y / 4)), ppm * 0.08, 0, 0, 7); x.fill();
    x.save(); if (S.dead) { x.translate(X0, GY - S.y * ppm); x.rotate(-0.5); x.translate(-X0, -(GY - S.y * ppm)); }
    drawRunner(X0, GY - S.y * ppm, ppm, S.ph, S.y > 0.05); x.restore(); x.restore();
    if (S.v > 13 && !S.dead) { x.strokeStyle = 'rgba(255,255,255,.5)'; x.lineWidth = dpr * 2; for (let i = 0; i < 6; i++) { const yy = GY - ppm * (0.3 + ((i * 0.71) % 2.2)), xx = ((i * 211 - now * 1.6) % W + W) % W; x.beginPath(); x.moveTo(xx, yy); x.lineTo(xx + W * 0.08, yy); x.stroke(); } }
    S.pops = S.pops.filter((p) => (p.t -= dt) > 0); for (const p of S.pops) txt(p.txt, X0 + ppm, GY - ppm * (2.6 + (0.9 - p.t) * 1.5), ppm * 0.4, '#FFD23F');
    txt(`${(S.v * 3.6).toFixed(0)} km/h`, W / 2, H * 0.15, Math.min(H * 0.034, W * 0.07), S.v > 15 ? '#FFD23F' : '#fff');
    if (S.t < 0) { const n = Math.ceil(-S.t / 0.75); txt(n > 0 ? String(n) : '', W / 2, H * 0.3, H * 0.1, '#FFD23F');
      txt('🦔 SALTA ERIZOS', W / 2, H * 0.8, Math.min(H * 0.04, W * 0.08), '#fff'); txt('Toca para saltar · otra vez en el aire = doble salto', W / 2, H * 0.86, Math.min(H * 0.024, W * 0.042), '#FFD23F');
      txt(`Llega a ${SALTO_META} m = +15 min`, W / 2, H * 0.91, Math.min(H * 0.024, W * 0.042), '#fff'); }
    else if (S.t < 0.6) txt('¡YA!', W / 2, H * 0.3, H * 0.1, '#7CFF6A');
    box.querySelector('.mS').textContent = `📏 ${fmt(score())} m`; box.querySelector('.mT').textContent = `🏆 ${fmt(Math.max(best0, score()))} m`;
    raf = requestAnimationFrame(loop); };
  raf = requestAnimationFrame(loop);
  if (location.hash === '#saltodemo') window.__salto = S;
}
if (location.hash === '#saltodemo') setTimeout(saltoOpen, 2500);

// ↰↱ the curve sign under the circuit map (it doesn't cover the middle of the screen)
function circSign(t, col) { let el = document.getElementById('tramoSign'); if (!el) { el = document.createElement('div'); el.id = 'tramoSign'; document.getElementById('tramo').appendChild(el); }
  el.textContent = t; el.style.color = col; el.classList.remove('on'); void el.offsetWidth; el.classList.add('on'); clearTimeout(circSign.t); circSign.t = setTimeout(() => el.classList.remove('on'), 1600); }

// 🏎️ GRAN PREMIO · CIRCUITOS (creator, 2026-12-07: «más circuitos diferentes, diferentes retos, obstáculos… carreras de carro, moto,
// bicicletas, todo tipo de carrera, bloqueados, que se desbloqueen según la carrera principal pero también por algunos circuitos»).
// Free practice on 10 themed circuits with their own obstacles and reto, on foot or in 6 vehicles. Nothing goes to the server
// (it never counts for the Carrera del Día): stars and records are kept on this phone (localStorage lgv_gp).
const GP_VEH = [
  { id: 'pie', e: '🏃', n: 'A pie', v: 1, d: 'como siempre' },
  { id: 'bici', e: '🚲', n: 'Bicicleta', v: 1.2, req: { races: 1 }, d: 'pedalea rápido' },
  { id: 'patin', e: '🛹', n: 'Patineta', v: 1.15, req: { gp: 'parque' }, d: 'ligera y ágil' },
  { id: 'moto', e: '🏍️', n: 'Moto', v: 1.45, req: { best: 700 }, d: 'muy rápida' },
  { id: 'kart', e: '🛞', n: 'Kart', v: 1.5, req: { gp: 'bosque' }, d: 'pegado al piso' },
  { id: 'carro', e: '🚗', n: 'Carro de carreras', v: 1.6, req: { jefe: 1 }, d: 'el más pesado' },
  { id: 'f1', e: '🏎️', n: 'Fórmula', v: 1.8, req: { stars: 15 }, d: 'el más rápido de todos' }];
const GP_OBS = { cone: '🔶 conos', puddle: '💧 charcos', hurdle: '🚧 vallas', log: '🪵 troncos', rock: '🪨 rocas', dog: '🐕 perros', barrel: '🛢️ barriles', wall: '⛔ barreras',
  big: '🌊 charcos grandes', ice: '🧊 hielo (te resbalas)', lava: '🌋 lava', tire: '⚫ llantas', oil: '🛢️ aceite (te hace girar)' };
const GP_CIRCS = [
  { id: 'parque', n: '🌳 Parque Central', look: 'mexico', nPts: 8, obs: ['cone', 'puddle', 'hurdle'], reto: { k: 'latas', n: 6 } },
  { id: 'bosque', n: '🌲 Bosque de Troncos', look: 'mexico', wild: true, nPts: 9, obs: ['log', 'log', 'puddle', 'rock', 'dog'], reto: { k: 'choques', n: 2 }, req: { races: 1 }, tint: { land: 0x3F8F3A } },
  { id: 'obras', n: '🚧 Zona de Obras', look: 'ciudad', shape: 'cuadro', obs: ['cone', 'cone', 'barrel', 'barrel', 'wall'], reto: { k: 'dist', n: 850 }, req: { gp: 'parque' } },
  { id: 'playa', n: '🏖️ Playa Loca', look: 'caribe', nPts: 9, obs: ['puddle', 'big', 'rock', 'cone'], reto: { k: 'power', n: 2 }, req: { stars: 3 } },
  { id: 'desierto', n: '🌵 Rally del Desierto', look: 'desierto', nPts: 10, wild: true, obs: ['rock', 'rock', 'barrel', 'big'], reto: { k: 'latas', n: 8 }, req: { best: 600 } },
  { id: 'hielo', n: '❄️ Pista de Hielo', look: 'mexico', nPts: 8, obs: ['ice', 'ice', 'cone', 'tire'], reto: { k: 'choques', n: 1 }, req: { stars: 6 }, tint: { land: 0xEAF4FF, track: [0xA8DCF5, 0x98CCE8] } },
  { id: 'volcan', n: '🌋 Volcán', look: 'desierto', hills: 2.2, nPts: 8, obs: ['lava', 'lava', 'rock', 'wall'], reto: { k: 'dist', n: 900 }, req: { jefe: 1 }, tint: { land: 0x5A4A48, track: [0x3A3034, 0x332A2E] } },
  { id: 'autodromo', n: '🏁 Autódromo', look: 'ciudad', shape: 'ovalo', obs: ['tire', 'tire', 'oil', 'cone'], reto: { k: 'choques', n: 0 }, req: { gp: 'obras' } },
  { id: 'medianoche', n: '🌃 GP de Medianoche', look: 'ciudad', night: true, wild: true, nPts: 8, obs: ['tire', 'oil', 'wall', 'barrel', 'dog'], reto: { k: 'latas', n: 10 }, req: { reb: 15 } },
  { id: 'estrellas', n: '⭐ GP de las Estrellas', look: 'puente', night: true, wild: true, nPts: 10, obs: ['tire', 'oil', 'lava', 'ice', 'log', 'rock', 'barrel', 'wall', 'dog'], boss: true, reto: { k: 'dist', n: 950 }, req: { stars: 18 } }];
const gpGet = () => { try { return JSON.parse(localStorage.getItem('lgv_gp') || '{}') || {}; } catch (e) { return {}; } };
const gpStars = () => Object.values(gpGet()).reduce((a, q) => a + (q.s || 0), 0);
function gpOk(q) { if (!q) return true; const P = progGet();
  return q.races ? (P.races || 0) >= q.races : q.best ? (P.best || 0) >= q.best : q.jefe ? (P.jefe || 0) >= q.jefe : q.reb ? (P.reb || 0) >= q.reb
    : q.stars ? gpStars() >= q.stars : q.gp ? ((gpGet()[q.gp] || {}).s || 0) >= 1 : true; }
function gpReq(q) { if (!q) return ''; const P = progGet(), c = q.gp && GP_CIRCS.find((x) => x.id === q.gp);
  return q.races ? `🏁 corre ${q.races} Carrera${q.races > 1 ? 's' : ''} del Día` : q.best ? `🏁 llega a ${q.best} m en la Carrera del Día (${Math.round(P.best || 0)})`
    : q.jefe ? '🐕‍🦺 vence al jefe en la Carrera del Día' : q.reb ? `🏃 ${q.reb} rebases en la Carrera del Día (${P.reb || 0})`
    : q.stars ? `⭐ junta ${q.stars} estrellas (${gpStars()})` : c ? `termina ${c.n}` : ''; }
const gpRetoTxt = (q, v = 1) => q.k === 'latas' ? `🥫 junta ${q.n} latas` : q.k === 'choques' ? (q.n ? `💥 choca ${q.n} vez${q.n > 1 ? 'es' : ''} o menos` : '💎 cero choques') : q.k === 'dist' ? `📏 llega a ${Math.round(q.n * v)} m` : `⚡ agarra ${q.n} poderes`;
const gpRetoOk = (q, G, v = 1) => q.k === 'latas' ? G.cans >= q.n : q.k === 'choques' ? G.hits <= q.n : q.k === 'dist' ? G.dist >= q.n * v : (G.powUsed || 0) >= q.n;
var GPRUN = null;
// 3D vehicles (forward = -z, the camera looks from +z): the runner rides on top
function t3Vehicle(id) {
  const g = new THREE.Group(), cube = new THREE.BoxGeometry(1, 1, 1), wheels = [];
  const add = (geo, mat, x, y, z, sx = 1, sy = 1, sz = 1, ol = 1.06) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.scale.set(sx, sy, sz); if (ol) outline(m, ol); g.add(m); return m; };
  const tyre = new THREE.MeshToonMaterial({ color: 0x24242C, gradientMap: ramp }), rim = toon(0xD9DDE4), ink = new THREE.MeshBasicMaterial({ color: 0x1A0A10 });
  const steer = [], flames = [], extra = {};
  const wheel = (x, y, z, r, w, front, rimMat) => { const q = new THREE.Group(); q.userData.r = r; const t = new THREE.Mesh(new THREE.CylinderGeometry(r, r, w, 20), tyre); t.rotation.z = Math.PI / 2; outline(t, 1.05); q.add(t);
    const h = new THREE.Mesh(new THREE.BoxGeometry(w * 1.05, r * 0.5, r * 0.5), rim); q.add(h);
    if (rimMat) { const d = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.58, r * 0.58, w * 1.04, 16), rimMat); d.rotation.z = Math.PI / 2; q.add(d);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.2, r * 0.2, w * 1.1, 10), ink); hub.rotation.z = Math.PI / 2; q.add(hub); }
    if (front) { const pv = new THREE.Group(); pv.position.set(x, y, z); pv.add(q); g.add(pv); steer.push(pv); } else { q.position.set(x, y, z); g.add(q); }
    wheels.push(q); return q; };
  const ballG = new THREE.SphereGeometry(1, 20, 14), cylG = new THREE.CylinderGeometry(1, 1, 1, 16);
  const bar = (x0, y0, z0, x1, y1, z1, mat, th = 0.07, ol = 1.12, par = g) => { const m = new THREE.Mesh(cylG, mat), L = Math.hypot(x1 - x0, y1 - y0, z1 - z0); m.scale.set(th / 2, L, th / 2);
    m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); m.lookAt(x1, y1, z1); m.rotateX(Math.PI / 2); if (ol) outline(m, ol); par.add(m); return m; };
  const numMat = (txt, bg = '#fff', fg = '#1A0A10') => { const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'); x.fillStyle = bg; x.beginPath(); x.arc(32, 32, 30, 0, 7); x.fill();
    x.lineWidth = 4; x.strokeStyle = '#1A0A10'; x.stroke(); x.fillStyle = fg; x.font = '900 38px "Arial Black", sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(txt, 32, 35);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return new THREE.MeshBasicMaterial({ map: t, transparent: true }); };
  const disc = (mat, r, x, y, z, ry = 0, rx = 0) => { const m = new THREE.Mesh(new THREE.CircleGeometry(r, 20), mat); m.position.set(x, y, z); m.rotation.set(rx, ry, 0); g.add(m); return m; };
  const flame = (x, y, z, r = 0.09) => { const f = new THREE.Mesh(new THREE.ConeGeometry(r, 0.3, 12), new THREE.MeshBasicMaterial({ color: 0xFF9A1F, transparent: true, opacity: 0.9 })); f.rotation.x = Math.PI / 2; f.position.set(x, y, z); f.userData.z0 = z - 0.2; g.add(f); flames.push(f); return f; };
  const lamp = (col, x, y, z, sx, sy, sz) => add(cube, new THREE.MeshBasicMaterial({ color: col }), x, y, z, sx, sy, sz, 0);
  let seat = 0, ride = 'sit', seatZ = 0, lean = 0;
  if (id === 'carro') {   // 🏎️ (creator, 2026-12-07: «mejora el carro») a low racing car: rounded body, fenders, open cockpit, stripes, big wing, rear lights and exhausts with flames
    const red = toon(0xE53935), dk = toon(0xA81E22), wh = toon(0xffffff), gold = toon(0xFFC21F), blk = toon(0x22222A), cyl = cylG;
    const plate = (() => { const c = document.createElement('canvas'); c.width = 128; c.height = 48; const x = c.getContext('2d'); x.fillStyle = '#FFE36B'; x.fillRect(0, 0, 128, 48);
      x.strokeStyle = '#1A0A10'; x.lineWidth = 6; x.strokeRect(3, 3, 122, 42); x.fillStyle = '#1A0A10'; x.font = '900 30px "Arial Black", sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('LGV 1', 64, 26);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return new THREE.MeshBasicMaterial({ map: t }); })();
    const num = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.beginPath(); x.arc(32, 32, 30, 0, 7); x.fill();
      x.fillStyle = '#1A0A10'; x.font = '900 40px "Arial Black", sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('1', 32, 35);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return new THREE.MeshBasicMaterial({ map: t, transparent: true }); })();
    add(ballG, red, 0, 0.5, -0.1, 0.78, 0.32, 1.65, 1.05);                                   // the rounded body
    add(cube, red, 0, 0.42, 0.2, 1.36, 0.34, 2.3);                                           // the low chassis
    add(ballG, red, 0, 0.55, -1.15, 0.7, 0.26, 0.75, 1.05);                                  // the nose
    add(cube, blk, 0, 0.2, -1.75, 1.6, 0.12, 0.35); add(cube, blk, 0, 0.26, 1.42, 1.62, 0.22, 0.22);   // front splitter, rear diffuser
    for (const sx of [-1, 1]) add(cube, wh, sx * 0.2, 0.83, -0.55, 0.12, 0.03, 1.5, 0);   // racing stripes, over the top and down the back
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(ballG, dk, sx * 0.76, 0.5, sz * 0.98, 0.2, 0.16, 0.46, 1.05);   // rounded fenders over the wheels
    for (const sx of [-1, 1]) { const m = new THREE.Mesh(new THREE.CircleGeometry(0.22, 20), num); m.position.set(sx * 0.69, 0.48, 0.05); m.rotation.y = sx * Math.PI / 2; g.add(m); }   // the number on the doors
    for (const sx of [-1, 1]) add(cube, red, sx * 0.55, 0.74, 0.25, 0.14, 0.26, 1.1);        // cockpit sides (the runner sits between them)
    add(cube, toon(0x7FD3FF, { transparent: true, opacity: 0.55 }), 0, 0.98, -0.42, 1.0, 0.26, 0.05, 0);   // small windscreen
    for (const sx of [-1, 1]) add(cube, blk, sx * 0.45, 0.95, 1.15, 0.07, 0.4, 0.12, 0);      // the wing: posts, plane, end plates
    add(cube, blk, 0, 1.18, 1.22, 1.8, 0.09, 0.4); for (const sx of [-1, 1]) add(cube, red, sx * 0.92, 1.1, 1.22, 0.06, 0.3, 0.46);
    for (const sx of [-1, 1]) { add(cube, new THREE.MeshBasicMaterial({ color: 0xFF2A2A }), sx * 0.42, 0.5, 1.36, 0.34, 0.12, 0.03, 0); add(cube, new THREE.MeshBasicMaterial({ color: 0xFFF2A8 }), sx * 0.55, 0.5, -1.62, 0.28, 0.1, 0.05, 0); }   // rear lights, headlights
    { const m = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.19), plate); m.position.set(0, 0.36, 1.54); g.add(m); }
    for (const sx of [-1, 1]) { const p = add(cyl, toon(0xB0B4BC), sx * 0.3, 0.24, 1.48, 0.08, 0.3, 0.08); p.rotation.x = Math.PI / 2;
      const f = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.3, 12), new THREE.MeshBasicMaterial({ color: 0xFF9A1F, transparent: true, opacity: 0.9 })); f.rotation.x = Math.PI / 2; f.position.set(sx * 0.3, 0.24, 1.78); f.userData.z0 = 1.58; g.add(f); flames.push(f); }
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) { const w = wheel(sx * 0.84, 0.36, sz * 0.98, 0.36, 0.34, sz < 0); const rimG = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.38, 14), gold); rimG.rotation.z = Math.PI / 2; w.add(rimG); }
    g.scale.setScalar(1.15);
    seat = 0.28; seatZ = 0.25; ride = 'car'; }
  else if (id === 'kart') {   // 🛞 (creator, 2026-12-07: «mejora los vehículos») a racing kart: low frame, side pods, bumpers, steering wheel, engine and a safety flag
    const gr = toon(0x3CC85A), dg = toon(0x23964A), blk = toon(0x22222A), yl = toon(0xFFD23F), gry = toon(0xB0B4BC);
    add(cube, blk, 0, 0.17, 0.05, 1.05, 0.06, 1.9);                                                       // the floor pan
    for (const sx of [-1, 1]) add(ballG, gr, sx * 0.62, 0.3, 0.12, 0.2, 0.15, 0.62, 1.06);                // side pods
    add(ballG, gr, 0, 0.32, -0.92, 0.55, 0.17, 0.36, 1.06); add(cube, yl, 0, 0.44, -0.98, 0.5, 0.04, 0.2, 0);   // nose fairing with a yellow stripe
    disc(numMat('5', '#FFD23F'), 0.17, 0, 0.47, -0.88, 0, -Math.PI / 2 + 0.35);                         // number on the nose
    bar(-0.62, 0.22, -1.28, 0.62, 0.22, -1.28, blk, 0.08); bar(-0.62, 0.22, -1.28, -0.5, 0.22, -1.0, blk, 0.08); bar(0.62, 0.22, -1.28, 0.5, 0.22, -1.0, blk, 0.08);   // front bumper
    bar(-0.78, 0.32, 1.12, 0.78, 0.32, 1.12, blk, 0.09);                                                  // rear bumper
    add(ballG, blk, 0, 0.3, 0.42, 0.3, 0.1, 0.28, 1.08); { const bk = add(ballG, blk, 0, 0.62, 0.62, 0.3, 0.34, 0.08, 1.08); bk.rotation.x = -0.25; }   // the bucket seat
    bar(0, 0.28, -0.62, 0, 0.66, -0.4, gry, 0.06);                                                        // steering column and wheel
    { const sw = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.035, 8, 20), blk); sw.position.set(0, 0.68, -0.38); sw.rotation.x = -1.0; outline(sw, 1.15); g.add(sw); extra.wheelSt = sw; }
    add(cube, gry, 0.5, 0.42, 0.78, 0.26, 0.3, 0.34); add(cube, blk, 0.5, 0.6, 0.78, 0.3, 0.06, 0.38, 0);     // engine
    bar(0.5, 0.42, 0.95, 0.5, 0.5, 1.25, gry, 0.08); flame(0.5, 0.5, 1.42, 0.07);
    bar(-0.5, 0.3, 0.95, -0.5, 1.55, 1.0, blk, 0.035, 0);                                                 // safety flag on a whip
    { const fl = new THREE.Group(); fl.position.set(-0.5, 1.5, 1.0); const fm = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.26), new THREE.MeshBasicMaterial({ color: 0xFF7A1A, side: THREE.DoubleSide })); fm.position.z = 0.2; fm.rotation.y = Math.PI / 2; fl.add(fm); g.add(fl); extra.flag = fl; }
    for (const sx of [-1, 1]) { wheel(sx * 0.72, 0.28, 0.78, 0.28, 0.36, false, yl); wheel(sx * 0.68, 0.24, -0.82, 0.24, 0.26, true, yl); }
    lamp(0xFF2A2A, 0, 0.36, 1.13, 0.3, 0.06, 0.03);
    seat = 0.04; seatZ = 0.38; lean = -0.05; ride = 'kart'; }
  else if (id === 'f1') {   // 🏁 a single-seater: long nose, front and rear wings, side pods, airbox and big open wheels
    const bl = toon(0x2F7BE0), dbl = toon(0x1F5BB0), wh = toon(0xffffff), yl = toon(0xFFD23F), blk = toon(0x22222A);
    add(ballG, bl, 0, 0.45, -0.05, 0.4, 0.28, 1.25, 1.05);                                                // monocoque
    add(ballG, bl, 0, 0.36, -1.35, 0.2, 0.14, 0.78, 1.05); add(cube, yl, 0, 0.5, -1.2, 0.08, 0.02, 0.9, 0);   // nose and a yellow stripe
    add(cube, blk, 0, 0.13, -2.02, 2.1, 0.05, 0.38); add(cube, wh, 0, 0.22, -1.92, 1.9, 0.04, 0.16, 0);   // front wing (two elements)
    for (const sx of [-1, 1]) add(cube, bl, sx * 1.06, 0.2, -1.98, 0.05, 0.24, 0.46);                     // its end plates
    for (const sx of [-1, 1]) add(ballG, bl, sx * 0.55, 0.4, 0.3, 0.3, 0.24, 0.78, 1.05);                  // side pods
    for (const sx of [-1, 1]) add(ballG, blk, sx * 0.62, 0.45, -0.32, 0.16, 0.14, 0.06, 0);               // their air intakes
    add(ballG, dbl, 0, 0.78, 0.62, 0.24, 0.36, 0.72, 1.05);                                               // the airbox behind the driver
    add(cube, blk, 0, 0.42, 1.32, 0.9, 0.18, 0.3);                                                        // diffuser
    add(cube, blk, 0, 0.95, 1.38, 0.08, 0.5, 0.2); add(cube, wh, 0, 1.2, 1.42, 1.55, 0.06, 0.36); add(cube, blk, 0, 1.08, 1.5, 1.5, 0.05, 0.22);   // rear wing
    for (const sx of [-1, 1]) add(cube, bl, sx * 0.79, 1.06, 1.44, 0.05, 0.52, 0.5);
    disc(numMat('8'), 0.2, 0, 0.58, -0.75, 0, -Math.PI / 2 + 0.22);                                       // number on the nose
    for (const sx of [-1, 1]) disc(numMat('8'), 0.16, sx * 0.86, 0.47, 0.32, sx * Math.PI / 2);
    for (const sx of [-1, 1]) { bar(sx * 0.3, 0.45, -0.95, sx * 0.9, 0.36, -1.15, blk, 0.05, 0); bar(sx * 0.3, 0.55, -0.85, sx * 0.9, 0.4, -1.15, blk, 0.05, 0);   // suspension arms
      bar(sx * 0.5, 0.45, 0.85, sx * 0.88, 0.42, 1.0, blk, 0.05, 0); }
    for (const sx of [-1, 1]) { wheel(sx * 0.95, 0.36, -1.15, 0.36, 0.36, true, yl); wheel(sx * 0.95, 0.42, 1.0, 0.42, 0.5, false, yl); }
    lamp(0xFF2A2A, 0, 0.5, 1.48, 0.16, 0.1, 0.03); extra.blink = g.children[g.children.length - 1];       // rain light
    flame(0, 0.62, 1.42, 0.08);
    seat = 0.12; seatZ = 0.12; lean = -0.12; ride = 'car'; }
  else if (id === 'moto') {   // 🏍️ a sport bike: fairing, tank, clip-on bars, fork, swingarm, engine and an exhaust with a flame
    const or = toon(0xFF7A1A), dor = toon(0xD9560A), blk = toon(0x22222A), wh = toon(0xffffff), chr = toon(0xD9DDE4), gry = toon(0x8A8F99);
    wheel(0, 0.4, -0.86, 0.4, 0.2, true, toon(0xFFD23F)); wheel(0, 0.42, 0.8, 0.42, 0.28, false, toon(0xFFD23F));
    for (const sx of [-1, 1]) bar(sx * 0.13, 0.4, -0.86, sx * 0.12, 1.32, -0.6, chr, 0.07, 1.1, steer[0]);   // fork (turns with the front wheel)
    // (the fork is a child of the steering pivot, so move it back into the pivot's space)
    steer[0].children.slice(-2).forEach((m) => m.position.sub(steer[0].position));
    for (const sx of [-1, 1]) bar(sx * 0.13, 0.42, 0.8, sx * 0.12, 0.6, 0.12, blk, 0.07);                  // swingarm
    add(cube, gry, 0, 0.56, 0.02, 0.34, 0.36, 0.5); for (let i = 0; i < 3; i++) add(cube, blk, 0, 0.47 + i * 0.1, -0.24, 0.38, 0.03, 0.1, 0);   // engine with fins
    add(ballG, or, 0, 0.66, -0.3, 0.3, 0.22, 0.48, 1.06);                                                 // lower fairing
    add(ballG, or, 0, 1.0, -0.22, 0.27, 0.2, 0.36, 1.06); add(cube, wh, 0, 1.19, -0.22, 0.07, 0.02, 0.5, 0);   // tank and a white stripe
    add(ballG, or, 0, 1.06, -0.66, 0.26, 0.24, 0.36, 1.06);                                               // the nose cowl
    { const ws = add(ballG, toon(0x7FD3FF, { transparent: true, opacity: 0.6 }), 0, 1.3, -0.62, 0.22, 0.14, 0.05, 0); ws.rotation.x = -0.6; }   // windscreen
    lamp(0xFFF2A8, 0, 1.06, -1.01, 0.22, 0.1, 0.02);                                                      // headlight
    for (const sx of [-1, 1]) disc(numMat('3', '#fff'), 0.17, sx * 0.29, 0.7, -0.32, sx * Math.PI / 2);   // number on the fairing
    add(ballG, blk, 0, 1.04, 0.16, 0.2, 0.07, 0.34, 1.08);                                                // seat
    { const tl = add(ballG, or, 0, 1.12, 0.55, 0.18, 0.12, 0.38, 1.06); tl.rotation.x = 0.25; }           // tail
    lamp(0xFF2A2A, 0, 1.12, 0.92, 0.14, 0.06, 0.03);
    add(cube, blk, 0, 1.38, -0.6, 0.82, 0.06, 0.06, 1.1); for (const sx of [-1, 1]) add(cube, blk, sx * 0.43, 1.38, -0.6, 0.1, 0.09, 0.09, 0);   // clip-on bars and grips
    for (const sx of [-1, 1]) add(cube, chr, sx * 0.22, 0.48, 0.25, 0.16, 0.03, 0.08, 0);                  // foot pegs
    bar(0.2, 0.45, 0.2, 0.22, 0.62, 0.86, chr, 0.1); flame(0.22, 0.64, 1.08, 0.07);                      // exhaust
    seat = 0.8; seatZ = 0.1; lean = 0.38; ride = 'moto'; }
  else if (id === 'bici') {   // 🚲 a bike: diamond frame, spoked wheels, saddle, bars, cranks that turn as you pedal, and a little flag
    const fr = toon(0x3CC8C8), blk = toon(0x22222A), chr = toon(0xD9DDE4);
    for (const z of [-0.74, 0.74]) { const q = new THREE.Group(); q.userData.r = 0.42; const t = new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.055, 8, 28), tyre); t.rotation.y = Math.PI / 2; outline(t, 1.08); q.add(t);
      const rr = new THREE.Mesh(new THREE.TorusGeometry(0.33, 0.02, 6, 24), chr); rr.rotation.y = Math.PI / 2; q.add(rr);
      for (let i = 0; i < 6; i++) { const sp = new THREE.Mesh(cube, chr); sp.scale.set(0.015, 0.66, 0.015); sp.rotation.x = i * Math.PI / 6; q.add(sp); }
      const hub = new THREE.Mesh(cylG, blk); hub.scale.set(0.05, 0.12, 0.05); hub.rotation.z = Math.PI / 2; q.add(hub);
      if (z < 0) { const pv = new THREE.Group(); pv.position.set(0, 0.45, z); pv.add(q); g.add(pv); steer.push(pv); } else { q.position.set(0, 0.45, z); g.add(q); } wheels.push(q); }
    const B = [0, 0.5, 0.02], S = [0, 1.0, 0.24], H = [0, 1.06, -0.5], Hb = [0, 0.86, -0.56], R = [0, 0.45, 0.74];
    bar(...B, ...S, fr); bar(...S, ...H, fr); bar(...Hb, ...B, fr, 0.08); for (const sx of [-1, 1]) { bar(sx * 0.07, B[1], B[2], sx * 0.07, R[1], R[2], fr, 0.05); bar(sx * 0.06, S[1], S[2], sx * 0.07, R[1], R[2], fr, 0.05); }
    bar(...Hb, ...H, fr, 0.09);
    for (const sx of [-1, 1]) { bar(sx * 0.07, 0, 0, sx * 0.05, 0.43, 0.08, fr, 0.05, 1.12, steer[0]); }       // fork (in the steering pivot's space: from the axle up)
    bar(0, 1.06, -0.5, 0, 1.24, -0.52, chr, 0.05); add(cube, blk, 0, 1.25, -0.55, 0.72, 0.05, 0.05, 1.1);  // stem and bars
    for (const sx of [-1, 1]) add(cube, blk, sx * 0.36, 1.25, -0.55, 0.1, 0.08, 0.08, 0);
    bar(0, 1.0, 0.24, 0, 1.08, 0.27, chr, 0.05); add(ballG, blk, 0, 1.11, 0.28, 0.12, 0.05, 0.24, 1.1);      // seat post and saddle
    { const cr = new THREE.Group(); cr.position.set(0, 0.5, 0.02); const ring = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.025, 6, 20), chr); ring.rotation.y = Math.PI / 2; ring.position.x = 0.1; cr.add(ring);
      for (const sd of [-1, 1]) { const arm = new THREE.Mesh(cube, chr); arm.scale.set(0.04, 0.3, 0.04); arm.position.set(sd * 0.13, sd * 0.13, 0); cr.add(arm);
        const pd = new THREE.Mesh(cube, blk); pd.scale.set(0.14, 0.04, 0.09); pd.position.set(sd * 0.2, sd * 0.27, 0); cr.add(pd); }
      g.add(cr); extra.crank = cr; }
    bar(0.1, 0.5, 0.02, 0.1, 0.45, 0.74, blk, 0.02, 0);                                                    // chain
    bar(-0.08, 0.45, 0.74, -0.1, 1.75, 0.82, blk, 0.03, 0);                                                // flag pole
    { const fl = new THREE.Group(); fl.position.set(-0.1, 1.68, 0.82); const fm = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.22), new THREE.MeshBasicMaterial({ color: 0xFFD23F, side: THREE.DoubleSide })); fm.position.z = 0.17; fm.rotation.y = Math.PI / 2; fl.add(fm); g.add(fl); extra.flag = fl; }
    lamp(0xFF2A2A, 0, 0.98, 0.42, 0.08, 0.06, 0.03); lamp(0xFFF2A8, 0, 1.08, -0.62, 0.1, 0.08, 0.03);
    seat = 0.86; seatZ = 0.24; lean = 0.22; ride = 'bike'; }
  else if (id === 'patin') {   // 🛹 a skateboard: deck with kicktails, grip tape, graphic, trucks and four wheels
    const pk = toon(0xB048C8), blk = toon(0x22222A), gry = toon(0xB0B4BC), yl = toon(0xFFD23F);
    add(cube, pk, 0, 0.2, 0, 0.62, 0.06, 1.3); add(cube, blk, 0, 0.234, 0, 0.58, 0.01, 1.26, 0);           // deck and grip tape
    for (const sz of [-1, 1]) { const t = add(cube, pk, 0, 0.25, sz * 0.78, 0.62, 0.06, 0.34); t.rotation.x = sz * -0.35; const tp = add(ballG, pk, 0, 0.3, sz * 0.94, 0.31, 0.03, 0.1, 0); tp.rotation.x = sz * -0.35; }
    add(cube, yl, 0, 0.168, 0, 0.5, 0.005, 0.5, 0);                                                         // graphic under the deck
    for (const sz of [-1, 1]) { add(cube, gry, 0, 0.13, sz * 0.5, 0.18, 0.08, 0.12); add(cube, gry, 0, 0.09, sz * 0.5, 0.5, 0.04, 0.06);
      for (const sx of [-1, 1]) wheel(sx * 0.27, 0.09, sz * 0.5, 0.09, 0.1, false, yl); }
    seat = 0.24; seatZ = 0; lean = 0.08; ride = 'stand'; }
  g.userData = { wheels, steer, seat, seatZ, lean, ride, flames, ...extra, rz: 0, ry: 0, rx: 0 };
  return g;
}
// 🚲 EN LA CARRERA PRINCIPAL cada corredor va en el vehículo de su velocidad (creator, 2026-12-07: «cuando van a 60 vaya en la bici,
// si va a 120 en el carro… que use todo lo nuevo según la velocidad»). Only the look: km and speeds don't change. Same models as CIRCUITOS.
function kmhAt(r, t = nowMin()) {                                  // the speed a runner really has at minute t
  if (!r || r.fant || r.noche) return 0;
  if (!r.segs) return WALK_KMH;
  const g = r.segs.find((q) => t >= q[0] && t < q[1]);
  if (!g) return WALK_KMH; if (g[2] === 0) return 0;               // 🧊 frozen
  const x = g[2] || 1, tb = TURBOS.some(([s, e]) => t >= s && t < e);
  return Math.round(RUN_KM * (tb ? Math.max(2, x) : x));           // ❤️ turbo x2: the higher speed wins (as in kmAbs)
}
const RIDE_BY_KMH = [[130, 'f1'], [110, 'carro'], [90, 'kart'], [70, 'moto'], [60, 'bici'], [45, 'patin']];   // below 45 km/h: on foot
const rideFor = (v) => (RIDE_BY_KMH.find(([k]) => v >= k) || [0, null])[1];
const RIDE_K = 1 / 0.78, RIDE_UP = new THREE.Vector3();                                           // (in CIRCUITOS the runner is 0.78 the size of the vehicles)
function rideSet(g, id) {
  const u = g.userData; if (u.rideId === id) return; u.rideId = id;
  if (u.ride) u.ride.visible = false; u.ride = null;
  if (!u.legs0) u.legs0 = u.legs.map((l) => l.position.clone());
  u.legs.forEach((l, i) => { l.position.copy(u.legs0[i]); l.visible = !u.imp; });
  if (!id) return;
  try { dressUp(g); } catch (e) {}                                 // arms, so the hands hold the bars
  const rides = u.rides || (u.rides = {});
  let R = rides[id];
  if (!R) { const V = t3Vehicle(id), U = V.userData; R = new THREE.Group(); R.add(V); R.rotation.y = Math.PI; R.scale.setScalar(RIDE_K);
    R.position.set(0, 0, U.seatZ * V.scale.z * RIDE_K);                              // the vehicle stands on the track…
    R.userData.lift = U.seat * V.scale.y * RIDE_K; R.position.y = -R.userData.lift; R.userData.y0 = R.position.y;   // …and the runner goes up onto its seat (rideTick)
    R.traverse((m) => (m.userData.runner = g)); g.add(R); rides[id] = R; }
  R.visible = !u.far; u.ride = R;
}
if (location.hash === '#ridedemo') { window.__sel = (u) => select(u); window.__spd = () => { const g = live && live.g, r = g && g.userData.r; return r && { kv: +street.kv.toFixed(2), dz: +(street.deco.position.z / M_U).toFixed(1), u: r.user, kmh: kmhAt(r, live.tSim), lag: nowMin() - live.tSim, m: [g.position.x / M_U, g.position.y / M_U, g.position.z / M_U], spf: SPF, sv: street.grp.visible, md: mode, fast: runners.filter((q) => kmhAt(q.userData.r) >= 110).map((q) => q.userData.r.user).slice(0, 3) }; }; }
if (location.hash === '#ridedemo') window.__ride = () => { const X = [0, 1, 1.25, 1.5, 2, 2.5, 3, 3.5]; let i = 0;   // (test: every speed on the runners near the camera)
  for (const g of runners) { const r = g.userData.r; if (!r.segs) continue; const t = nowMin(), x = X[i++ % X.length]; r.segs = r.segs.filter((q) => q[1] <= t - 240).concat(x ? [x === 1 ? [t - 240, t + 600] : [t - 240, t + 600, x]] : [[t - 243, t - 242]]); g.userData.rideN = 0; }
  try { PISTA.key = ''; } catch (e) {} return RIDE_BY_KMH; };
  window.__rideInfo = (u) => { const g = runners.find((x) => x.userData.r.user === u), d = g && g.userData; return d && { id: d.rideId, v: d.rideV, far: d.far, imp: d.imp, sc: g.scale.x, live: live && live.tSim, now: nowMin(), segs: d.r.segs.slice(-2), vis: d.ride && d.ride.visible, gvis: g.visible, lifted: d.lifted, dp0: d.p0 && g.position.distanceTo(d.p0) / g.scale.x, cam: camera.position.distanceTo(g.position) / g.scale.x, kids: g.children.filter((c) => c.visible).length }; };
// 💨 SENSACIÓN DE VELOCIDAD (creator: «que en el carro se sienta más veloz y que sí corra lo que prometemos»): they already move at their real
// speed (measured: a 120 km/h runner covers ~34 m/s), but a chase camera glued to them hides it. Watching someone fast up close:
// the lens opens a little (things rush past the edges), white speed streaks come in from the sides, and at sprint speed a light rumble.
const SPF = { k: 0, fov: 40, at: 0, kmh: 0 };
function speedFeel() {
  const g = mode === 'run' && live && live.g, r = g && g.userData.r, near = g && street.grp.visible;
  const now = performance.now(); if (r && now - SPF.at > 250) { SPF.at = now; SPF.kmh = kmhAt(r, live.tSim); }
  const want = near && r ? THREE.MathUtils.clamp((SPF.kmh - 45) / 75, 0, 1) : 0; SPF.k += (want - SPF.k) * 0.04;
  const fov = 40 + 16 * SPF.k; if (Math.abs(fov - camera.fov) > 0.05) { camera.fov = fov; camera.updateProjectionMatrix(); }
  let el = document.getElementById('speedFx'); if (!el) { el = document.createElement('div'); el.id = 'speedFx'; el.innerHTML = '<i></i><i></i>'; document.body.appendChild(el); }
  el.style.opacity = (SPF.k < 0.02 ? 0 : 0.25 + 0.75 * SPF.k).toFixed(2); el.classList.toggle('max', SPF.k > 0.75);
}
function rideTick(g, u, t) {
  if (u.rideN === undefined) u.rideN = Math.floor(u.phase * 5);
  if (++u.rideN % 20 === 1) {                                      // ~3 times a second is plenty: speeds change by the minute
    const tm = live && live.tSim ? live.tSim : replay && replay.tNow ? replay.tNow : nowMin(), v = kmhAt(u.r, tm);
    u.rideV = v; rideSet(g, u.frz || u.gfly ? null : rideFor(v)); }
  const R = u.ride, lift = R && !u.far ? R.userData.lift : 0;
  if (u.p0 && (lift || u.lifted)) { g.position.copy(u.p0); if (lift) g.position.addScaledVector(RIDE_UP.copy(u.p0).normalize(), lift * g.scale.x); u.lifted = !!lift;   // up onto the seat
    if (u.shadow === undefined) u.shadow = g.children.find((m) => m.geometry === SHADOW_GEO) || null;
    if (u.shadow) u.shadow.position.y = 0.02 - lift; }                                            // (the shadow stays on the track)
  if (!R) return;
  R.visible = !u.far; if (u.far) return;
  const V = R.children[0], U = V.userData, d = t * (u.rideV || 60) * 0.06;
  U.wheels.forEach((w) => (w.rotation.x = -d / (w.userData.r || 0.4)));
  if (U.crank) U.crank.rotation.x = -d * 1.3;
  if (U.flag) U.flag.rotation.y = Math.sin(t * 13 + u.phase) * 0.35;
  if (U.blink) U.blink.visible = Math.sin(t * 9) > 0;
  const hot = u.sprint || TURBO_ON;
  U.flames.forEach((f) => { const k = (hot ? 1.8 : 0.7) + Math.random() * 0.5; f.scale.set(1, k, 1); f.position.z = f.userData.z0 + 0.15 * k; f.material.color.setHex(hot ? 0x6FD0FF : 0xFF9A1F); });
  const ride = U.ride, two = ride === 'moto' || ride === 'bike' || ride === 'stand';
  R.rotation.z = two ? Math.sin(t * 0.7 + u.phase) * 0.05 : 0;      // two wheels sway a little
  R.position.y = R.userData.y0 + (ride === 'car' || ride === 'kart' ? Math.sin(d * 3.1) * 0.015 : 0);
  // the rider: sitting (or standing on the board), leaning in, hands on the bars
  const L = u.legs, A = u.arms, F0 = 0.05 + FEET;
  u.body.position.y = .75 + FEET; u.body.rotation.x = Math.max(0, U.lean) * 0.8 + (ride === 'moto' ? 0.25 : 0);
  L.forEach((l) => { l.visible = ride !== 'car' && !u.imp; l.position.set(l.position.x, F0, 0); });
  if (ride === 'moto') L.forEach((l) => { l.rotation.x = 0.75; l.position.set(l.position.x, F0 + 0.12, 0.05); });
  else if (ride === 'bike') L.forEach((l, i) => { const ph = d * 1.3 + i * Math.PI; l.rotation.x = -0.35 + Math.sin(ph) * 0.5; l.position.set(l.position.x, F0 + 0.04 + Math.cos(ph) * 0.07, 0.1 + Math.sin(ph) * 0.05); });
  else if (ride === 'kart') L.forEach((l) => { l.rotation.x = -1.5; l.position.set(l.position.x, F0 + 0.22, 0.38); });
  else if (ride === 'stand') { const push = Math.max(0, Math.sin(d * 0.32)) ** 2; L[0].rotation.x = -0.2; L[1].rotation.x = 0.2 + push * 0.9; L[1].position.y = F0 - push * 0.05; }
  if (A) A.forEach((a, i) => { const sd = i ? 1 : -1;
    if (ride === 'stand') a.rotation.set(-0.25 + Math.sin(t * 3 + i) * 0.08, 0, sd * 1.05);
    else a.rotation.set(ride === 'moto' ? -0.55 : ride === 'bike' ? -0.75 : ride === 'kart' ? -1.0 : -1.25, 0, sd * 0.12);
    if (a.children[0]) a.children[0].rotation.x = 0; });
  if (u.puffs) u.puffs.forEach((m) => (m.visible = false));        // (the vehicle has its own flames)
}
function gpCircDraw(cv, c, ok) { if (!cv) return; const C = lgvCircuit('gp_' + c.id, c), x = cv.getContext('2d'), W = cv.width, H = cv.height, sc = Math.min(W, H) - 22;
  x.clearRect(0, 0, W, H); x.lineJoin = x.lineCap = 'round'; x.beginPath(); C.pts.forEach((q, i) => { const X = W / 2 + q[0] * sc, Y = H / 2 - q[1] * sc; i ? x.lineTo(X, Y) : x.moveTo(X, Y); }); x.closePath();
  x.strokeStyle = '#1A0A10'; x.lineWidth = 10; x.stroke();
  x.strokeStyle = ok ? ({ parque: '#7CFF6A', bosque: '#3E9E4A', obras: '#FFB01F', playa: '#7FD3FF', desierto: '#F2B36B', hielo: '#CFF1FF', volcan: '#FF5A3A', autodromo: '#FF7A1A', medianoche: '#B48CE8', estrellas: '#FFD23F' }[c.id] || '#FF7A1A') : '#8A8A96';
  x.lineWidth = 5; x.stroke(); if (c.night) { x.fillStyle = '#FFE36B'; x.beginPath(); x.arc(W - 14, 13, 6, 0, 7); x.fill(); } }
function openGP() {
  let box = document.getElementById('gpP');
  if (!box) { box = document.createElement('div'); box.id = 'gpP'; box.className = 'pmodal';
    box.innerHTML = '<div class="box chip"><button class="px">✕</button><h2>🏎️ CIRCUITOS · GRAN PREMIO</h2><div class="gb"></div></div>'; document.body.appendChild(box);
    box.querySelector('.px').onclick = () => (box.style.display = 'none'); box.onclick = (e) => { if (e.target === box) box.style.display = 'none'; }; }
  const b = box.querySelector('.gb'); box.style.display = 'grid';
  let vSel = localStorage.getItem('lgv_gpv') || 'pie', cSel = localStorage.getItem('lgv_gpc') || 'parque';
  if (!gpOk((GP_VEH.find((v) => v.id === vSel) || {}).req)) vSel = 'pie'; if (!gpOk((GP_CIRCS.find((c) => c.id === cSel) || {}).req)) cSel = 'parque';
  const S = gpGet(), stars = (n) => '⭐'.repeat(n) + '☆'.repeat(3 - n);
  const render = () => {
    const c = GP_CIRCS.find((q) => q.id === cSel), v = GP_VEH.find((q) => q.id === vSel);
    b.innerHTML = `<p class="small">Corre en <b>10 circuitos</b> con sus propios obstáculos y su reto, a pie o en <b>bici, patineta, moto, kart, carro o Fórmula</b>. Cada circuito da hasta <b>3 ⭐</b> (terminar · cumplir el reto · cero choques). Se desbloquean con la <b>Carrera del Día</b> y con estrellas de otros circuitos. <i>(Es práctica: no cuenta para la tabla de hoy.)</i></p>
      <p class="gpTot">⭐ ${gpStars()} / ${GP_CIRCS.length * 3} estrellas</p>
      <div class="circSel"><b>🚦 TU VEHÍCULO</b><div class="circRow">${GP_VEH.map((q) => { const ok = gpOk(q.req);
        return `<button class="circC gpV${q.id === vSel ? ' on' : ''}${ok ? '' : ' lock'}" data-v="${q.id}"><span class="gpE">${q.e}</span><b>${q.n}</b><small>${ok ? q.d : '🔒 ' + gpReq(q.req)}</small></button>`; }).join('')}</div></div>
      <div class="circSel"><b>🗺️ TU CIRCUITO</b><div class="circRow">${GP_CIRCS.map((q) => { const ok = gpOk(q.req), s = (S[q.id] || {}).s || 0;
        return `<button class="circC${q.id === cSel ? ' on' : ''}${ok ? '' : ' lock'}" data-c="${q.id}"><canvas width="120" height="90"></canvas><b>${q.n}</b><small>${ok ? `${stars(s)}${S[q.id] && S[q.id].b ? `<br>récord ${fmt(Math.round(S[q.id].b))} m` : ''}` : '🔒 ' + gpReq(q.req)}</small></button>`; }).join('')}</div></div>
      <div class="gpInfo"><b>${c.n}</b> con ${v.e} ${v.n}<br><small>Obstáculos: ${[...new Set(c.obs)].map((o) => GP_OBS[o]).join(' · ')}${c.boss ? ' · 🐕‍🦺 jefe' : ''}</small><br><small>🎯 Reto: <b>${gpRetoTxt(c.reto, v.v)}</b></small></div>
      <button class="ebtn big" id="gpGo">🏁 ¡ARRANCAR!</button>`;
    b.querySelectorAll('[data-c]').forEach((x) => { const q = GP_CIRCS.find((k) => k.id === x.dataset.c), ok = gpOk(q.req); gpCircDraw(x.querySelector('canvas'), q, ok);
      x.onclick = () => { if (!ok) return toast(`🔒 ${q.n}: ${gpReq(q.req)}`, 4000); cSel = q.id; try { localStorage.setItem('lgv_gpc', cSel); } catch (e) {} render(); }; });
    b.querySelectorAll('[data-v]').forEach((x) => { const q = GP_VEH.find((k) => k.id === x.dataset.v);
      x.onclick = () => { if (!gpOk(q.req)) return toast(`🔒 ${q.e} ${q.n}: ${gpReq(q.req)}`, 4000); vSel = q.id; try { localStorage.setItem('lgv_gpv', vSel); } catch (e) {} render(); }; });
    b.querySelector('#gpGo').onclick = () => gpStart(cSel, vSel, box);
    const sel = b.querySelectorAll('.circC.on'); sel.forEach((x) => x.scrollIntoView({ block: 'nearest', inline: 'center' }));
  };
  render();
}
function gpStart(cid, vid, box) {
  const c = GP_CIRCS.find((q) => q.id === cid), v = GP_VEH.find((q) => q.id === vid);
  let r = me && RUN.find((x) => x.user === me);
  if (!r) { const any = RUN[RUN.length - 1]; if (!any) return toast('Cargando la carrera… inténtalo en unos segundos', 3000); r = Object.assign({}, any, { user: me || 'tú', look: null, pos: 999 }); }
  if (box) box.style.display = 'none';
  GPRUN = { c, v }; runTramo(r, 'gp', 0);
}
function gpEnd(r, G, close, REC) {
  const end = document.getElementById('tramoEnd'), gp = G.gp, c = gp.c, v = gp.v;
  const before = { v: GP_VEH.filter((q) => gpOk(q.req)).map((q) => q.id), c: GP_CIRCS.filter((q) => gpOk(q.req)).map((q) => q.id) };
  const reto = gpRetoOk(c.reto, G, v.v), clean = G.hits === 0, s = 1 + (reto ? 1 : 0) + (clean ? 1 : 0);
  const S = gpGet(), old = S[c.id] || {}, rec = G.dist > (old.b || 0);
  S[c.id] = { s: Math.max(old.s || 0, s), b: Math.max(old.b || 0, G.dist) }; try { localStorage.setItem('lgv_gp', JSON.stringify(S)); } catch (e) {}
  const nv = GP_VEH.filter((q) => gpOk(q.req) && !before.v.includes(q.id)), nc = GP_CIRCS.filter((q) => gpOk(q.req) && !before.c.includes(q.id));
  const idx = GP_CIRCS.indexOf(c), next = GP_CIRCS.slice(idx + 1).find((q) => gpOk(q.req));
  end.style.display = 'grid';
  end.innerHTML = `<div class="te"><div class="tt">🏁 ${c.n}</div><div class="gpStars">${'⭐'.repeat(s)}${'☆'.repeat(3 - s)}</div>
    <div class="tb">${fmt(Math.round(G.dist))} m</div><p>${v.e} ${v.n}${rec ? ' · <b>🏆 ¡nuevo récord!</b>' : old.b ? ` · récord ${fmt(Math.round(old.b))} m` : ''}</p>
    <p class="ts">✅ terminaste · ${reto ? '✅' : '❌'} ${gpRetoTxt(c.reto, v.v)} · ${clean ? '✅ cero choques' : `❌ chocaste ${G.hits} ${G.hits === 1 ? 'vez' : 'veces'}`}</p>
    ${nv.map((q) => `<p class="gpNew">🔓 ¡Nuevo vehículo! ${q.e} <b>${q.n}</b></p>`).join('')}${nc.map((q) => `<p class="gpNew">🔓 ¡Nuevo circuito! <b>${q.n}</b></p>`).join('')}
    <div style="display:flex;gap:6px;justify-content:center;flex-wrap:wrap">${REC ? '<button id="gVid" class="ebtn" disabled>🎬 VIDEO…</button>' : ''}<button id="gAgain" class="ebtn">🔁 OTRA VEZ</button></div>
    ${next && next !== c ? `<button id="gNext" class="ebtn big">➡️ SIGUIENTE: ${next.n}</button>` : ''}
    <button id="gMenu" class="ebtn">🏎️ CIRCUITOS</button><button id="gBack" class="ebtn">VOLVER A LA CARRERA</button></div>`;
  SND.cheer();
  if (nv.length || nc.length) setTimeout(() => toast(`🔓 ¡Desbloqueaste ${[...nv.map((q) => q.e + ' ' + q.n), ...nc.map((q) => q.n)].join(' y ')}!`, 5000), 600);
  const q = (id) => document.getElementById(id);
  q('gAgain').onclick = () => { close(); gpStart(c.id, v.id); };
  if (q('gNext')) q('gNext').onclick = () => { close(); try { localStorage.setItem('lgv_gpc', next.id); } catch (e) {} gpStart(next.id, v.id); };
  q('gMenu').onclick = () => { close(); openGP(); };
  q('gBack').onclick = () => { close(); };
  const vb = q('gVid'); if (vb) { const ok = () => { vb.disabled = false; vb.textContent = '🎬 VIDEO'; vb.onclick = () => shareFile(REC.blob, 'gran-premio.' + REC.ext, `🏁 ${c.n} en ${v.e} ${v.n}: ${fmt(Math.round(G.dist))} m y ${s} ⭐ en La Gran Vuelta. ¿Me ganas? https://lagranvuelta.com @lagranvuelta_`); };
    if (REC.blob) ok(); else REC.ready = ok; }
}
window.openGP = openGP;
{ const gb = document.createElement('button'); gb.id = 'gpTop'; gb.textContent = '🏎️ CIRCUITOS'; gb.onclick = () => openGP(); document.body.appendChild(gb); }
window.__more = [['gp', '🏎️', 'Circuitos', 'Carros, motos, bicis y 10 circuitos con retos'], ...(window.__more || [])];
{ const prev = window.__hubGo; window.__hubGo = (id) => (id === 'gp' ? openGP() : prev && prev(id)); }
if (location.hash === '#gpdemo') setTimeout(() => { window.__gp = { GP_VEH, GP_CIRCS, gpStart, openGP, TR }; openGP(); }, 2500);

// ================================================================ 🗺️ ESPACIO = a flat map (creator, 2026-12-07: «mejorar el mundo para no usar tanto y ver todo» → option 2)
// The whole race on one cartoon map: route, stops and every runner. The 3D globe stops drawing while it is on (much less battery);
// «🌍 VER EN 3D» brings the sphere back (remembered), «🗺️ VER MAPA» returns to the map.
const FLAT = { on: false, d3: (() => { try { return localStorage.getItem('lgv_flat3d') === '1'; } catch (e) { return false; } })(), cx: 0, cy: LAT, ppd: 3, ptrs: new Map(), t: 0, dirty: true, hits: [], fit: false, runT: 0 };
const flatCv = document.createElement('canvas'); flatCv.id = 'flat'; document.body.appendChild(flatCv);
const flatUI = document.createElement('div'); flatUI.id = 'flatUI';
flatUI.innerHTML = '<button data-f="in" title="Acercar">➕</button><button data-f="out" title="Alejar">➖</button><button data-f="me" title="Ir a mi corredor">🎯</button><button data-f="all" title="Todo el mundo">🌎</button><button data-f="3d" class="f3d">🌍 VER EN 3D</button>';
document.body.appendChild(flatUI);
const flatBack = document.createElement('button'); flatBack.id = 'flatBack'; flatBack.textContent = '🗺️ VER MAPA'; document.body.appendChild(flatBack);
document.body.classList.toggle('flat3d', FLAT.d3);
const flatBand = () => { const H = innerHeight; return { top: PHONE ? 118 : 104, bot: H - (PHONE ? 168 : 150) }; };
function flatWanted() { return mode === 'space' && !FLAT.d3 && !document.body.classList.contains('intro') && !document.documentElement.classList.contains('faroV') && !document.documentElement.classList.contains('spotV') && !document.body.classList.contains('directo'); }
function flatShow(on) {
  if (on === FLAT.on) return; FLAT.on = on; document.body.classList.toggle('flatOn', on);
  labels.domElement.style.visibility = on ? 'hidden' : '';
  if (on) { flatSize(); if (!FLAT.fit) { FLAT.fit = true; flatFit(true); } FLAT.dirty = true;
    try { if (!localStorage.getItem('lgv_flatHint')) { localStorage.setItem('lgv_flatHint', '1'); setTimeout(() => toast('🗺️ El mundo en un mapa: arrastra para moverte, pellizca para acercar y toca a un corredor · 🌍 VER EN 3D para la esfera', 7000), 600); } } catch (e) {} }
}
function flatSize() { const dpr = Math.min(devicePixelRatio || 1, 2); FLAT.dpr = dpr; flatCv.width = Math.round(innerWidth * dpr); flatCv.height = Math.round(innerHeight * dpr); FLAT.dirty = true; }
addEventListener('resize', () => { if (FLAT.on) { flatSize(); flatClamp(); } });
const flatLead = () => RUN.reduce((a, r) => (!a || r.pos < a.pos ? r : a), null);
const flatRY = () => { const b = flatBand(); return (b.top + b.bot) / 2; };                                 // where the route sits on screen
// 🗺️ the map always fills the whole screen (creator, 2026-12-07: «que no se vea como que ya no hay nada después»): never smaller than the screen's height, never past the poles
const flatMinP = () => Math.max(innerWidth / 360, innerHeight / 140);   // (a little more than the whole height, so the route can sit mid-screen)
function flatFit(pack) {
  const W = innerWidth, b = flatBand(), avail = b.bot - b.top;
  FLAT.ppd = Math.max(flatMinP(), pack ? Math.min(avail / 150, W / 110) : 0);
  const L = flatLead(); FLAT.cx = L ? lonOf(kmNow(L) % LAP) - (W * 0.12) / FLAT.ppd : 0;                  // (the leader a little right of centre: they run east)
  FLAT.cy = LAT + (flatRY() - innerHeight / 2) / FLAT.ppd; flatClamp(); FLAT.dirty = true;
}
function flatClamp() { FLAT.ppd = THREE.MathUtils.clamp(FLAT.ppd, flatMinP(), 70); FLAT.cx = ((FLAT.cx + 180) % 360 + 360) % 360 - 180;
  const hh = innerHeight / 2 / FLAT.ppd; FLAT.cy = THREE.MathUtils.clamp(FLAT.cy, -90 + hh, Math.max(-90 + hh, 90 - hh)); }
function flatZoom(k, sx, sy) { const W = innerWidth, H = innerHeight, p = FLAT.ppd, lon = FLAT.cx + (sx - W / 2) / p, lat = FLAT.cy - (sy - H / 2) / p;
  FLAT.ppd = THREE.MathUtils.clamp(p * k, flatMinP(), 70); FLAT.cx = lon - (sx - W / 2) / FLAT.ppd; FLAT.cy = lat + (sy - H / 2) / FLAT.ppd; flatClamp(); FLAT.dirty = true; }
function flatTick() { const now = performance.now(); if (!FLAT.dirty && now - FLAT.t < 90) return; FLAT.t = now; FLAT.dirty = false; flatDraw(now / 1000); }   // ~11 fps when nothing moves
const FLAT_STARS = Array.from({ length: 90 }, (_, i) => [hash('fs' + i, 1), hash('fs' + i, 2), 0.6 + hash('fs' + i, 3) * 1.4]);

// 🗺️ the adventure map (creator, 2026-12-11: «me gustaría un mapa así» + two illustrated game maps as reference): our own
// cartoon overworld — islands with a cliff edge and a beach, light water by the coast, little trees and peaks, waves.
// Built once (it is the slow part); the route, the flags, the landmarks, clouds, boats and gulls are drawn live on top.
function flatArtBuild() { if (FLAT_ART || !WORLD_PATH || !WORLD_CANVAS) return FLAT_ART;
  const W = WORLD_CANVAS.width, H = W / 2, sc = W / 4096, c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d');
  const P = (lon, lat) => [(lon + 180) / 360 * W, (90 - lat) / 180 * H], path = WORLD_PATH;
  const sea = x.createLinearGradient(0, 0, 0, H); sea.addColorStop(0, '#1B5FB8'); sea.addColorStop(.5, '#2C8BE0'); sea.addColorStop(1, '#1B5FB8'); x.fillStyle = sea; x.fillRect(0, 0, W, H);
  x.save(); x.lineJoin = 'round'; x.filter = `blur(${Math.round(10 * sc)}px)`; x.strokeStyle = '#58C8F2'; x.lineWidth = 70 * sc; x.stroke(path); x.strokeStyle = '#8FE3FF'; x.lineWidth = 30 * sc; x.stroke(path); x.restore();   // shallow water by every coast
  x.strokeStyle = 'rgba(255,255,255,.35)'; x.lineWidth = 3.5 * sc; x.lineCap = 'round';
  for (let i = 0; i < 900; i++) { const px = hash('aw' + i) * W, py = hash('ah' + i) * H, r = (9 + hash('ar' + i) * 8) * sc; x.beginPath(); x.arc(px, py, r, Math.PI * 1.15, Math.PI * 1.85); x.arc(px + r * 1.6, py, r, Math.PI * 1.15, Math.PI * 1.85); x.stroke(); }   // little ~ waves
  x.save(); x.translate(0, 9 * sc); x.fillStyle = '#5B4A3A'; x.fill(path); x.translate(0, -4 * sc); x.fillStyle = '#8A6A4A'; x.fill(path); x.restore();   // cliff under the land (2.5D)
  x.lineJoin = 'round'; x.strokeStyle = '#F6DE97'; x.lineWidth = 9 * sc; x.stroke(path);                    // beach
  x.fillStyle = '#7CC86A'; x.fill(path); paintLand(x, P, W / 360, [-180, 180, -90, 90], path);
  x.save(); x.clip(path); const sh = x.createLinearGradient(0, 0, 0, H); sh.addColorStop(0, 'rgba(255,255,255,.08)'); sh.addColorStop(.5, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(0,0,0,.08)'); x.fillStyle = sh; x.fillRect(0, 0, W, H);
  // 🌳 trees: little round crowns with an ink edge, only on green land (read back from the painted map)
  const img = x.getImageData(0, 0, W, H).data, green = (px, py) => { const k = ((py | 0) * W + (px | 0)) * 4, r = img[k], g = img[k + 1], b = img[k + 2]; return g > 150 && r < 160 && b < 140; };
  const tr = 7 * sc; let n = 0;
  for (let i = 0; i < 26000 && n < 1100; i++) { const px = hash('tx' + i) * W, py = (0.12 + hash('ty' + i) * 0.76) * H; if (!green(px, py) || !green(px + tr * 2, py) || !green(px, py + tr * 2)) continue; n++;
    const r = tr * (0.8 + hash('ts' + i) * 0.5), dark = hash('tc' + i) > 0.5;
    x.fillStyle = 'rgba(30,60,20,.35)'; x.beginPath(); x.ellipse(px + r * .3, py + r * .9, r, r * .45, 0, 0, 7); x.fill();
    x.fillStyle = '#6B4A2A'; x.fillRect(px - r * .15, py, r * .3, r * .8);
    x.fillStyle = dark ? '#3E9B47' : '#55B556'; x.strokeStyle = '#1F4A22'; x.lineWidth = 1.6 * sc; x.beginPath(); x.arc(px, py - r * .2, r, 0, 7); x.fill(); x.stroke();
    x.fillStyle = 'rgba(255,255,255,.25)'; x.beginPath(); x.arc(px - r * .35, py - r * .55, r * .35, 0, 7); x.fill(); }
  x.restore();
  x.strokeStyle = '#1A2E55'; x.lineWidth = 3 * sc; x.stroke(path);                                         // ink coast
  ctryBake(c); FLAT_ART = c; FLAT.dirty = true; return c; }
// moving things at sea: boats and a whale, on fixed sea spots near the route (checked against the land mask once)
let FLAT_SEA = null;
function flatSeaSpots() { if (FLAT_SEA || !WORLD_MASK) return FLAT_SEA || []; const mx = WORLD_MASK.getContext('2d'), MW = WORLD_MASK.width, MH = WORLD_MASK.height, d = mx.getImageData(0, 0, MW, MH).data;
  const sea = (lon, lat) => { const px = Math.floor(((lon + 180) % 360 + 360) % 360 / 360 * MW), py = Math.floor((90 - lat) / 180 * MH), k = (py * MW + px) * 4; return d[k] > 128 && d[k + 1] < 40; };
  const L = []; for (let i = 0; i < 400 && L.length < 46; i++) { const lon = -180 + hash('sx' + i) * 360, lat = LAT + (hash('sy' + i) - 0.5) * 70; if (Math.abs(lat - LAT) < 4) continue;
    if (sea(lon, lat) && sea(lon + 3, lat) && sea(lon - 3, lat) && sea(lon, lat + 2) && sea(lon, lat - 2)) L.push([lon, lat, hash('sk' + i)]); }
  return (FLAT_SEA = L); }
const FLAT_CLOUDS = Array.from({ length: 16 }, (_, i) => [hash('cx' + i) * 360 - 180, (hash('cy' + i) > 0.5 ? 1 : -1) * (18 + hash('cz' + i) * 30), 0.7 + hash('cs' + i) * 0.9, 0.3 + hash('cv' + i) * 0.6]);
function flatCloud(x, cx, cy, s) { x.fillStyle = 'rgba(255,255,255,.93)'; x.strokeStyle = 'rgba(120,150,190,.55)'; x.lineWidth = 2;
  x.beginPath(); for (const [dx, dy, r] of [[-1.1, .2, .7], [-.4, -.25, .9], [.45, -.1, .85], [1.15, .25, .6], [0, .35, .8]]) { x.moveTo(cx + dx * s + r * s, cy + dy * s); x.arc(cx + dx * s, cy + dy * s, r * s, 0, 7); } x.fill(); x.stroke(); }
function flatShield(x, px, py, s, done) {   // a flag badge on a stop: ✔ green when passed, ? grey ahead
  x.save(); x.translate(px, py); x.fillStyle = 'rgba(0,0,0,.25)'; x.beginPath(); x.ellipse(0, s * 1.15, s * .7, s * .22, 0, 0, 7); x.fill();
  x.strokeStyle = '#1A0A10'; x.lineWidth = 2; x.beginPath(); x.moveTo(0, s * 1.1); x.lineTo(0, -s * .1); x.stroke();
  x.beginPath(); x.moveTo(-s * .62, -s * .95); x.lineTo(s * .62, -s * .95); x.lineTo(s * .62, -s * .2); x.quadraticCurveTo(s * .62, s * .35, 0, s * .6); x.quadraticCurveTo(-s * .62, s * .35, -s * .62, -s * .2); x.closePath();
  x.fillStyle = done ? '#3DDC84' : '#A8B0BC'; x.fill(); x.lineWidth = 2.5; x.stroke();
  x.fillStyle = done ? '#fff' : '#1A0A10'; x.font = `900 ${Math.round(s * .95)}px "Arial Black", sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(done ? '✓' : '?', 0, -s * .22); x.restore(); }

// 🏝️ ARCHIPIÉLAGO DE EVENTOS (creator, 2026-12-11: «que cada isla sea cada evento para que así sepan y sea más visible»):
// every event is its own little island with a sign; the activity islands repeat in every ocean next to the route, so
// wherever the race is there is one in sight. Tap an island = open that event.
const ISL_EV = {
  race: ['🏁', 'CARRERA DEL DÍA', '#7CFF6A', () => '¡juega hoy!', () => openRace()],
  gp: ['🏎️', 'CIRCUITOS', '#7FD3FF', () => '10 circuitos', () => openGP()],
  ideas: ['💡', 'IDEAS', '#B8FF6A', () => 'vota y propón', () => openComm('ideas')],
  comm: ['🤝', 'COMUNIDAD', '#FFB36B', () => (typeof TORNEO !== 'undefined' && TORNEO && tPhase() !== 'fin' ? '🏆 torneo' : 'metas y equipos'), () => openComm(typeof TORNEO !== 'undefined' && TORNEO && tPhase() !== 'fin' ? 'torneo' : 'hito')],
  barco: ['🚤', 'BARQUITOS', '#7FD3FF', () => { const B = typeof BARCO !== 'undefined' && BARCO; return B ? (B.started ? '¡ya arrancó!' : `${B.me_in ? '✅ ' : ''}${B.n}/${B.goal} inscritos`) : 'inscríbete'; }, () => openBarco()],
  faro: ['🗼', 'EL FARO', '#FFE36B', () => 'construido entre todos', () => goSpot('faro')],
  puente: ['🌉', 'EL PUENTE', '#FFE36B', () => { const pw = MONU.puente && puenteWinner(hitos().find((q) => q.id === 'puente')); return pw && pw.name ? 'de ' + pw.name : 'el gran puente'; }, () => (MONU.puente ? goSpot('puente') : toast('🌉 El Gran Puente se construye a los 2,500,000 km', 4000))],
  arco: ['🏛️', 'EL ARCO', '#D8DDE5', () => '🚧 a los 5,000,000 km', () => toast('🏛️ El Arco de los Corredores se construye cuando sumemos 5,000,000 km entre todos', 5000)] };
const ISL_SLOTS = []; const ISL_SLOTS_OLD = [[-60, 31], [-48, 7], [-36, 32], [-24, 6], [17, 34], [2, 1], [62, 12], [87, 11], [128, 29], [150, 9], [172, 31], [-170, 8], [-150, 30], [-132, 8], [-122, 30]];
let ISL = null;
function islList() { if (ISL || !WORLD_MASK) return ISL || [];
  const mx = WORLD_MASK.getContext('2d'), MW = WORLD_MASK.width, MH = WORLD_MASK.height, d = mx.getImageData(0, 0, MW, MH).data;
  const sea = (lon, lat) => { for (const [a, b] of [[0, 0], [2.5, 0], [-2.5, 0], [0, 2], [0, -2]]) { const lo = lon + a, la = lat + b, px = Math.floor(((lo + 180) % 360 + 360) % 360 / 360 * MW), py = Math.floor((90 - la) / 180 * MH), k = (py * MW + px) * 4; if (!(d[k] > 128 && d[k + 1] < 40)) return false; } return true; };
  const L = [], roomy = (lo, la) => L.every(([, a, b]) => Math.abs(((lo - a + 540) % 360) - 180) > 15 || Math.sign(la - LAT) !== Math.sign(b - LAT));   // one island per side every 15°
  const fit = (lon, lat) => { for (let r = 0; r < 16; r++) for (const [a, b] of [[0, 0], [-1, 0], [1, 0], [0, 1], [0, -1]]) { const lo = lon + a * r, la = lat + b * r * 0.6; if (Math.abs(la - LAT) > 5 && sea(lo, la) && roomy(lo, la)) return [lo, la]; } return null; };
  const kinds = ['race', 'gp', 'comm', 'ideas'];
  L.push(['barco', -91.5, 25]);
  for (const [id, km, dl] of [['faro', 5600, 8], ['puente', 7300, -8], ['arco', 8750, 9]]) { const q = fit(lonOf(km), LAT + dl); if (q) L.push([id, q[0], q[1]]); }
  ISL_SLOTS.forEach(([lo, la], i) => { const q = fit(lo, la); if (q) L.push([kinds[i % kinds.length], q[0], q[1]]); });
  return (ISL = L); }
function flatIslands(x, X, Y, p, t, ry, sp, signs, pill) {
  const s = THREE.MathUtils.clamp(p * 3, 40, 80);
  for (const [id, lon, lat] of islList()) { const E = ISL_EV[id]; if (!E) continue; let px = X(lon), py = Y(lat); if (px < -s * 2 || px > W_() + s * 2) continue;
    if (id === 'barco') py = Math.min(py, ry - sp - s - 30);
    if (lat > LAT) py = Math.min(py, ry - sp - s * 1.05 - 26); else py = Math.max(py, ry + sp + s * 0.9 + 44);   // never on the route or its flags
    const H = (id === 'faro' || id === 'puente' || id === 'arco') && hitos().find((q) => q.id === id), built = !H || H.done;
    if (signs) { if (pill(E[1], px, py + s * 0.78 + 4, E[2], '#1A0A10', s > 44 ? 13 : 11, true)) pill(E[3](), px, py + s * 0.78 + (s > 44 ? 25 : 22), 'rgba(26,10,16,.82)', '#fff', s > 44 ? 11 : 9); continue; }
    const seed = id + lon.toFixed(0), blob = (k, dy = 0) => { x.beginPath(); for (let i = 0; i <= 14; i++) { const a = i / 14 * Math.PI * 2, r = s * k * (0.86 + 0.18 * hash(seed + (i % 14), 3)); const qx = px + Math.cos(a) * r * 1.25, qy = py + dy + Math.sin(a) * r * 0.78; i ? x.lineTo(qx, qy) : x.moveTo(qx, qy); } x.closePath(); };
    const pul = (t * 0.8 + hash(seed, 9)) % 1;
    x.strokeStyle = `rgba(255,255,255,${0.7 * (1 - pul)})`; x.lineWidth = 3; blob(1.15 + pul * 0.45, s * 0.08); x.stroke();     // ripple: «tap me»
    x.fillStyle = 'rgba(143,227,255,.75)'; blob(1.22, s * 0.1); x.fill();                                                     // shallow water
    x.fillStyle = '#6B513A'; blob(0.98, s * 0.2); x.fill(); x.strokeStyle = '#1A0A10'; x.lineWidth = 2.5; x.stroke();           // cliff
    x.fillStyle = '#F6DE97'; blob(0.98); x.fill(); x.stroke();                                                                 // beach
    x.fillStyle = built ? '#6CC25C' : '#A9B39E'; blob(0.8, -s * 0.04); x.fill();                                               // grass
    for (let i = 0; i < 3; i++) { const a = hash(seed + 't' + i, 1) * Math.PI * 2, tx = px + Math.cos(a) * s * 0.75, ty = py - s * 0.05 + Math.sin(a) * s * 0.4, r = s * 0.14;   // palms / trees
      x.fillStyle = '#6B4A2A'; x.fillRect(tx - r * 0.18, ty, r * 0.36, r * 1.1); x.fillStyle = i % 2 ? '#3E9B47' : '#55B556'; x.strokeStyle = '#1F4A22'; x.lineWidth = 1.5; x.beginPath(); x.arc(tx, ty, r, 0, 7); x.fill(); x.stroke(); }
    x.font = `${Math.round(s * 0.95)}px sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.globalAlpha = built ? 1 : 0.6;
    x.fillText(E[0], px, py - s * 0.32 + Math.sin(t * 2 + hash(seed, 5) * 6) * 2); x.globalAlpha = 1;
    if (!built) { x.font = `${Math.round(s * 0.45)}px sans-serif`; x.fillText('🚧', px + s * 0.55, py); }
    FLAT.hits.push([px, py, s * 1.1, '__isl:' + id, 2]); } }
const W_ = () => innerWidth;

// 🎮 each stop on the map is a level (creator, 2026-12-11: «que cada país sea un evento… que se pueda ir a él y ver el evento ahí»)
function stopEv(km) { const z = biome(km % LAP), sea = liftAt(lonOf(km)) > 0.5;
  if (sea || z === 'mar') return ['🌉', 'Cruce sobre el mar', 'Aquí la pista se vuelve un puente sobre el agua: barcos y olas debajo de los corredores.'];
  return ({ mexico: ['🌵', 'Pista mexicana', 'Pista roja entre cactus, pueblos y montañas.'], caribe: ['🏖️', 'Playa del Caribe', 'Pista de madera junto a la arena, con palmeras y mar turquesa.'],
    desierto: ['🌪️', 'Tormenta de arena', 'Cruzas el desierto: dunas, camellos y ¡la tormenta de arena!'], asia: ['🏯', 'Ciudades de Asia', 'Pista entre ciudades, templos y arrozales.'],
    pacifico: ['🌴', 'Islas del Pacífico', 'Pista de madera de isla en isla, con playa a los lados.'] })[z] || ['📍', 'Parada', 'Una parada de la vuelta al mundo.']; }
function stopCard(km) { const i = PLACES.findIndex((q) => q[0] === km); if (i < 0) return; const name = PLACES[i][1], nk = (PLACES[i + 1] || [LAP])[0], ev = stopEv(km);
  const here = RUN.filter((r) => { const k = kmNow(r) % LAP; return !r.fant && k >= km && k < nk; }).sort((a, b) => kmNow(b) - kmNow(a));
  const mine = me && RUN.find((r) => r.user === me), mk = mine ? kmNow(mine) : 0, passed = mine && (mk >= LAP || mk % LAP >= km);
  const H = hitos().find((h) => Math.abs(h.km - km) < 900);
  const b = commPanel('📍 ' + escH(name), `<div class="stopEv"><i>${ev[0]}</i><b>${escH(ev[1])}</b><p class="small">${escH(ev[2])}</p></div>
    ${H ? `<p class="small">${H.done ? '✅' : '🚧'} Cerca está <b>${escH(H.name)}</b>${H.done ? '' : ` (se construye a los ${fmt(H.goal)} km entre todos)`}</p>` : ''}
    <p class="p6big">${here.length ? `🏃 Ahora hay <b>${fmt(here.length)}</b> corriendo aquí` : '😴 Nadie corre aquí ahora mismo'}</p>
    ${here.length ? `<p class="small">Va primero en este tramo: <b>@${escH(here[0].user)}</b> · ${fmt(Math.floor(kmNow(here[0])))} km</p>` : ''}
    ${mine ? `<p class="small">${passed ? '✅ Tú ya pasaste por aquí' : `Te faltan <b>${fmt(Math.ceil(km - mk % LAP))} km</b> para llegar`}</p>` : ''}
    <div class="brow">${here.length ? '<button class="ebtn big" id="stGo">🏃 VER EL EVENTO AHÍ</button>' : ''}<button class="ebtn" id="stUp">🌍 VER DESDE ARRIBA</button></div>`);
  const go = b.querySelector('#stGo'); if (go) go.onclick = () => { document.getElementById('p6').style.display = 'none'; try { select(here[0].user); } catch (e) {} setTimeout(() => { try { setMode('run'); } catch (e) {} }, 150); };
  b.querySelector('#stUp').onclick = () => { document.getElementById('p6').style.display = 'none'; stopFly(km, name, ev); }; }
function stopFly(km, name, ev) { const lon = lonOf(km), p = toVec(LAT, lon, R); if (document.body.classList.contains('pista') && typeof PISTA !== 'undefined') { PISTA.off = true; setTimeout(() => stopFly(km, name, ev), 1300); return; }
  try { stopTour(); } catch (e) {} try { stopLive(); } catch (e) {}
  const up = p.clone().normalize(), north = Y.clone().addScaledVector(up, -up.y).normalize(), east = Y.clone().cross(up).normalize(), k = innerWidth < innerHeight ? 1.6 : 1;
  const to = p.clone().addScaledVector(north, -1.1 * k).addScaledVector(east, -0.5 * k).addScaledVector(up, 0.55 * k);
  flight = { from: camera.position.clone(), to, tFrom: controls.target.clone(), tTo: p.clone(), t: 0, dur: 1.8, upFrom: camera.up.clone(), upTo: up };
  controls.autoRotate = false; focused = true; controls.enablePan = true; controls.minDistance = 0.02; controls.maxPolarAngle = Math.PI * 0.47;
  spotBar(`📍 ${name} · ${ev[0]} ${ev[1]}`, to); }

// 👑 TERRITORIOS (creator, 2026-12-11: «ese mapa… usarlo como los eventos, cada uno dividido como imperios por evento»):
// the map is split along the route into six realms, each one an event with its colour, a wavy border and a banner to tap.
const TERR = [
  { a: -118, b: -86, c: '#3DDC84', e: '🏁', n: 'TIERRA DE LA CARRERA DEL DÍA', z: 'México', go: () => openRace() },
  { a: -86, b: -60, c: '#1FA2FF', e: '🚤', n: 'MAR DE LOS BARQUITOS', z: 'Caribe', go: () => openBarco() },
  { a: -60, b: -18, c: '#FFD23F', e: '🏗️', n: 'REINO DE LAS OBRAS', z: 'Atlántico · Faro, Puente y Arco', go: () => openComm('hito') },
  { a: -18, b: 60, c: '#FF7A3D', e: '🏆', n: 'IMPERIO DEL TORNEO', z: 'África y Arabia · Comunidad', go: () => openComm(typeof TORNEO !== 'undefined' && TORNEO && tPhase() !== 'fin' ? 'torneo' : 'crew') },
  { a: 60, b: 125, c: '#B266FF', e: '🏎️', n: 'IMPERIO DE LOS CIRCUITOS', z: 'Asia', go: () => openGP() },
  { a: 125, b: 242, c: '#FF5FA8', e: '💡', n: 'ISLAS DE LAS IDEAS', z: 'Pacífico', go: () => openComm('ideas') } ];   // (242 = -118 after the date line)
function flatTerr(x, X, p, t, H, y0, labels, pill) { const W = innerWidth, mw = 360 * p, top = PHONE ? 150 : 185;
  TERR.forEach((T, i) => { const wdt = (T.b - T.a) * p;
    for (const k of [-1, 0, 1]) { const xa = X(T.a) + k * mw, xb = xa + wdt; if (xb < 0 || xa > W) continue;
      if (!labels) { x.save(); x.globalAlpha = 0.22; x.fillStyle = T.c; x.fillRect(xa, y0, wdt, 180 * p); x.restore();
        x.save(); x.setLineDash([16, 10]); x.lineCap = 'round';                                                         // wavy border
        for (const [lw, col, dx] of [[7, 'rgba(26,10,16,.45)', 2], [4, '#FFFFFF', 0]]) { x.lineWidth = lw; x.strokeStyle = col; x.beginPath();
          for (let yy = Math.max(y0, 0); yy <= Math.min(y0 + 180 * p, H); yy += 8) { const xx = xa + dx + Math.sin(yy * 0.035 + i) * 5; yy === Math.max(y0, 0) ? x.moveTo(xx, yy) : x.lineTo(xx, yy); } x.stroke(); }
        x.restore(); continue; }
      const vis0 = Math.max(xa, 0), vis1 = Math.min(xb, W); if (vis1 - vis0 < 70) continue;
      const cx = THREE.MathUtils.clamp((xa + xb) / 2, vis0 + 60, vis1 - 60), cy = top + 8 + Math.sin(t * 1.4 + i) * 2;   // the banner stays in sight while any of the realm shows
      x.font = '900 13px "Arial Black", sans-serif'; const tw = Math.min(x.measureText(T.n).width, vis1 - vis0 - 50), bw = tw + 52, bh = 38, bx = cx - bw / 2;
      x.fillStyle = 'rgba(0,0,0,.25)'; x.beginPath(); x.roundRect(bx + 3, cy + 4, bw, bh, 10); x.fill();
      x.fillStyle = T.c; x.strokeStyle = '#1A0A10'; x.lineWidth = 3; x.beginPath(); x.roundRect(bx, cy, bw, bh, 10); x.fill(); x.stroke();
      x.beginPath(); x.moveTo(bx + 8, cy + bh); x.lineTo(bx + 4, cy + bh + 12); x.lineTo(bx + 18, cy + bh); x.moveTo(bx + bw - 8, cy + bh); x.lineTo(bx + bw - 4, cy + bh + 12); x.lineTo(bx + bw - 18, cy + bh); x.fill(); x.stroke();   // ribbon tails
      x.textAlign = 'left'; x.textBaseline = 'middle'; x.font = '20px sans-serif'; x.fillText(T.e, bx + 8, cy + bh / 2 + 1);
      x.fillStyle = '#1A0A10'; x.font = '900 13px "Arial Black", sans-serif'; x.fillText(T.n, bx + 36, cy + 14, tw);
      x.font = '700 10px Arial, sans-serif'; x.fillText(T.z + ' · toca para entrar', bx + 36, cy + 28, tw);
      FLAT.hits.push([cx, cy + bh / 2, bw / 2, '__ter:' + i, 3]); } }); }

// 🗺️ PAÍSES TOCABLES (creator, 2026-12-11: «quiero cada cosa en el mapa clickable para el evento… el país de Arabia, todo lo que es Arabia es un evento»):
// the real borders (world-atlas 110m) are drawn on the map; tap anywhere inside a country = its card: what happens there on the
// route (and go see it), and its runners and place among the countries.
const NUM_CC = {242:'FJ',834:'TZ',732:'EH',124:'CA',840:'US',398:'KZ',860:'UZ',598:'PG',360:'ID',32:'AR',152:'CL',180:'CD',706:'SO',404:'KE',729:'SD',148:'TD',332:'HT',214:'DO',643:'RU',44:'BS',238:'FK',578:'NO',304:'GL',260:'TF',626:'TL',710:'ZA',426:'LS',484:'MX',858:'UY',76:'BR',68:'BO',604:'PE',170:'CO',591:'PA',188:'CR',558:'NI',340:'HN',222:'SV',320:'GT',84:'BZ',862:'VE',328:'GY',740:'SR',250:'FR',218:'EC',630:'PR',388:'JM',192:'CU',716:'ZW',72:'BW',516:'NA',686:'SN',466:'ML',478:'MR',204:'BJ',562:'NE',566:'NG',120:'CM',768:'TG',288:'GH',384:'CI',324:'GN',624:'GW',430:'LR',694:'SL',854:'BF',140:'CF',178:'CG',266:'GA',226:'GQ',894:'ZM',454:'MW',508:'MZ',748:'SZ',24:'AO',108:'BI',376:'IL',422:'LB',450:'MG',275:'PS',270:'GM',788:'TN',12:'DZ',400:'JO',784:'AE',634:'QA',414:'KW',368:'IQ',512:'OM',548:'VU',116:'KH',764:'TH',418:'LA',104:'MM',704:'VN',408:'KP',410:'KR',496:'MN',356:'IN',50:'BD',64:'BT',524:'NP',586:'PK',4:'AF',762:'TJ',417:'KG',795:'TM',364:'IR',760:'SY',51:'AM',752:'SE',112:'BY',804:'UA',616:'PL',40:'AT',348:'HU',498:'MD',642:'RO',440:'LT',428:'LV',233:'EE',276:'DE',100:'BG',300:'GR',792:'TR',8:'AL',191:'HR',756:'CH',442:'LU',56:'BE',528:'NL',620:'PT',724:'ES',372:'IE',540:'NC',90:'SB',554:'NZ',36:'AU',144:'LK',156:'CN',158:'TW',380:'IT',208:'DK',826:'GB',352:'IS',31:'AZ',268:'GE',608:'PH',458:'MY',96:'BN',705:'SI',246:'FI',703:'SK',203:'CZ',232:'ER',392:'JP',600:'PY',887:'YE',682:'SA',10:'AQ',196:'CY',504:'MA',818:'EG',434:'LY',231:'ET',262:'DJ',800:'UG',646:'RW',70:'BA',807:'MK',688:'RS',499:'ME',780:'TT',728:'SS'};
let CTRY = null, CTRY_LOAD = false, CTRY_SEL = null; const CTRY_HC = document.createElement('canvas').getContext('2d');
function inC(C, lon, lat) { const y = -lat; for (const sh of [0, -360, 360]) { const x = lon + sh; if (x < C.box[0] || x > C.box[1] || y < C.box[2] || y > C.box[3]) continue; if (CTRY_HC.isPointInPath(C.path, x, y)) return true; } return false; }
async function ctryLoad() { if (CTRY_LOAD) return; CTRY_LOAD = true;
  try { const topo = await (await fetch('https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json')).json(), fc = topojson.feature(topo, topo.objects.countries), L = [];
    for (const f of fc.features) { const cc = NUM_CC[+f.id] || ({ Kosovo: 'XK', Somaliland: 'SO', 'N. Cyprus': 'CY' })[f.properties && f.properties.name]; if (!cc || !f.geometry) continue;
      const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates, path = new Path2D(); let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
      for (const poly of polys) for (const ring of poly) { let prev = null, off = 0; ring.forEach(([lo, la], i) => { if (prev !== null) { const d = lo - prev; if (d > 180) off -= 360; else if (d < -180) off += 360; } prev = lo;
        const X = lo + off; i ? path.lineTo(X, -la) : path.moveTo(X, -la); x0 = Math.min(x0, X); x1 = Math.max(x1, X); y0 = Math.min(y0, -la); y1 = Math.max(y1, -la); }); path.closePath(); }
      L.push({ cc, path, box: [x0, x1, y0, y1] }); }
    for (const C of L) { let k0 = null; for (let lon = -180; lon < 180; lon += 0.25) if (inC(C, lon, LAT)) { const k = kmOfLon(lon); if (k0 === null || k < k0) k0 = k; } if (k0 !== null) C.route = k0; }
    CTRY = L; if (FLAT_ART) ctryBake(FLAT_ART); FLAT.dirty = true; } catch (e) { console.warn('países', e); } }
function ctryBake(cv) { if (!CTRY || cv.__ctry) return; cv.__ctry = 1; const x = cv.getContext('2d'), W = cv.width, H = cv.height;
  x.save(); x.setLineDash([6 / (W / 360), 4 / (W / 360)]); x.lineWidth = 1.6 / (W / 360); x.strokeStyle = 'rgba(26,10,16,.5)'; x.lineJoin = 'round';
  for (const sh of [-360, 0, 360]) { x.setTransform(W / 360, 0, 0, H / 180, W / 2 + sh * W / 360, H / 2); for (const C of CTRY) x.stroke(C.path); } x.restore(); }
function ctryName(cc) { const n = ccName(cc); if (n && n !== cc) return n; try { return new Intl.DisplayNames(['es'], { type: 'region' }).of(cc); } catch (e) { return cc; } }
function ctryAt(lon, lat) { if (!CTRY) return null; lon = ((lon + 180) % 360 + 360) % 360 - 180; return CTRY.find((C) => inC(C, lon, lat)) || null; }
function countryCard(C) { CTRY_SEL = C; FLAT.dirty = true; const name = ctryName(C.cc), fl = flagOf(C.cc) || '🏳️';
  const onRoute = C.route != null, ev = onRoute ? stopEv(C.route) : null;
  const here = onRoute ? RUN.filter((r) => !r.fant && inC(C, lonOf(kmNow(r) % LAP), LAT)).sort((a, b) => kmNow(b) - kmNow(a)) : [];
  const fans = RUN.filter((r) => !r.fant && ccOf(r.user) === C.cc).sort((a, b) => kmNow(b) - kmNow(a));
  const tot = {}; for (const r of RUN) { if (r.fant) continue; const c = ccOf(r.user); if (c) tot[c] = (tot[c] || 0) + kmNow(r); }
  const rank = Object.entries(tot).sort((a, b) => b[1] - a[1]).findIndex((q) => q[0] === C.cc) + 1, mine = me && ccOf(me) === C.cc;
  const b = commPanel(`${fl} ${escH(name.toUpperCase())}`, `${onRoute ? `<div class="stopEv"><i>${ev[0]}</i><b>${escH(ev[1])}</b><p class="small">${escH(ev[2])}</p><p class="small"><b>🏁 La carrera pasa por ${escH(name)}</b></p></div>
      <p class="p6big">${here.length ? `🏃 Ahora hay <b>${fmt(here.length)}</b> corriendo aquí` : '😴 Nadie corre aquí ahora mismo'}</p>
      ${here.length ? `<p class="small">Va primero aquí: <b>@${escH(here[0].user)}</b> · ${fmt(Math.floor(kmNow(here[0])))} km</p>` : ''}
      <div class="brow">${here.length ? '<button class="ebtn big" id="stGo">🏃 VER EL EVENTO AHÍ</button>' : ''}<button class="ebtn" id="stUp">🌍 VER DESDE ARRIBA</button></div>`
    : `<p class="small" style="text-align:center">🗺️ La carrera no pasa por ${escH(name)}, pero su gente sí corre.</p>`}
    <div class="ctryTeam"><b>${fl} Equipo ${escH(name)}</b>${mine ? ' <span class="small">· 💪 ¡es tu país!</span>' : ''}
      ${fans.length ? `<p class="small"><b>${fmt(fans.length)}</b> corredor${fans.length > 1 ? 'es' : ''} · <b>${fmt(Math.round(tot[C.cc] || 0))} km</b> entre todos${rank ? ` · <b>#${rank}</b> de los países` : ''}</p>
        <p class="small">${fans.slice(0, 3).map((r, i) => `${['🥇', '🥈', '🥉'][i]} <a href="#" data-u="${escH(r.user)}">@${escH(r.user)}</a> ${fmt(Math.floor(kmNow(r)))} km`).join('<br>')}</p>`
      : `<p class="small">Nadie de ${escH(name)} corre todavía. ¡Invita a tus amigos y ponlo en el mapa!</p>`}</div>`);
  b.querySelectorAll('[data-u]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); document.getElementById('p6').style.display = 'none'; select(a.dataset.u); }));
  const go = b.querySelector('#stGo'); if (go) go.onclick = () => { document.getElementById('p6').style.display = 'none'; try { select(here[0].user); } catch (e) {} setTimeout(() => { try { setMode('run'); } catch (e) {} }, 150); };
  const up = b.querySelector('#stUp'); if (up) up.onclick = () => { document.getElementById('p6').style.display = 'none'; stopFly(C.route, name, ev); }; }
function flatDraw(t) {
  const x = flatCv.getContext('2d'), W = innerWidth, H = innerHeight, p = FLAT.ppd, dpr = FLAT.dpr || 1;
  x.setTransform(dpr, 0, 0, dpr, 0, 0); x.fillStyle = '#140C3A'; x.fillRect(0, 0, W, H);
  x.fillStyle = 'rgba(255,255,255,.7)'; for (const [a, b, r] of FLAT_STARS) { x.beginPath(); x.arc(a * W, b * H, r, 0, 7); x.fill(); }
  const mw = 360 * p, Y = (lat) => H / 2 + (FLAT.cy - lat) * p, y0 = Y(90);
  const X = (lon) => { const px = W / 2 + (lon - FLAT.cx) * p; return ((px - W / 2 + mw / 2) % mw + mw) % mw + W / 2 - mw / 2; };   // the copy nearest the centre
  if (!FLAT_ART && WORLD_PATH && !FLAT.artT) FLAT.artT = setTimeout(flatArtBuild, 60);
  if (!CTRY_LOAD) ctryLoad();
  const ART = FLAT_ART || WORLD_CANVAS;
  if (ART) { let x0 = W / 2 + (-180 - FLAT.cx) * p; x0 = ((x0 % mw) + mw) % mw - mw; x.imageSmoothingQuality = 'high'; for (let ox = x0; ox < W; ox += mw) x.drawImage(ART, ox, y0, mw, 180 * p); }
  else { x.fillStyle = '#2F78D0'; x.fillRect(0, y0, W, 180 * p); }
  FLAT.hits = [];
  if (CTRY_SEL) { x.save(); for (const k of [-1, 0, 1]) { const ox = X(0) + k * mw; if (ox + 200 * p < 0 || ox - 200 * p > W) continue;
      x.setTransform(dpr * p, 0, 0, dpr * p, dpr * ox, dpr * Y(0)); x.fillStyle = 'rgba(255,227,107,.45)'; x.fill(CTRY_SEL.path); x.lineWidth = 4 / p; x.strokeStyle = '#FFFFFF'; x.stroke(CTRY_SEL.path); x.lineWidth = 1.5 / p; x.strokeStyle = '#1A0A10'; x.stroke(CTRY_SEL.path); }
    x.restore(); x.setTransform(dpr, 0, 0, dpr, 0, 0); }
  x.lineWidth = 4; x.strokeStyle = '#1A0A10'; x.beginPath(); x.moveTo(0, y0); x.lineTo(W, y0); x.moveTo(0, y0 + 180 * p); x.lineTo(W, y0 + 180 * p); x.stroke();
  const ry = Y(LAT), sp = THREE.MathUtils.clamp(p * 1.6, 9, 60);                                        // the route, crisp at any zoom, and how wide the runners spread around it
  // ⛵🐋 life at sea, under everything else
  for (const [lon, lat, k] of flatSeaSpots()) { const dl = Math.sin(t * 0.15 + k * 9) * 1.2, px = X(lon + dl), py = Y(lat) + Math.sin(t * 1.6 + k * 7) * 1.5; if (px < -30 || px > W + 30) continue;
    const s = THREE.MathUtils.clamp(p * 2.2, 17, 32); x.font = `${Math.round(s)}px sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillStyle = 'rgba(255,255,255,.5)'; x.beginPath(); x.ellipse(px - s * .7 * Math.sign(Math.cos(t * 0.15 + k * 9) || 1), py + s * .35, s * .5, s * .12, 0, 0, 7); x.fill();
    x.fillText(k < 0.12 ? '🐋' : k < 0.2 ? '🐬' : k < 0.6 ? '⛵' : k < 0.8 ? '🚢' : '🛥️', px, py); }
  x.strokeStyle = '#1A0A10'; x.lineWidth = 1.6; x.lineCap = 'round';   // gulls
  for (let i = 0; i < 7; i++) { const lon = ((hash('gl' + i) * 360 + t * (2 + i % 3)) % 360) - 180, px = X(lon), py = Y(LAT + 12 + hash('gy' + i) * 20) + Math.sin(t * 2 + i) * 6, w = 6 + (i % 3) * 2, f = Math.sin(t * 8 + i) * 2;
    if (px < -20 || px > W + 20) continue; x.beginPath(); x.moveTo(px - w, py - f); x.quadraticCurveTo(px - w / 2, py - w / 2 - f, px, py); x.quadraticCurveTo(px + w / 2, py - w / 2 - f, px + w, py - f); x.stroke(); }
  // the route: a sandy trail where the runners go, with white dashes like an adventure map
  x.save(); x.globalAlpha = 0.5; x.fillStyle = '#F6DE97'; x.fillRect(0, ry - sp - 4, W, (sp + 4) * 2); x.restore();
  x.strokeStyle = 'rgba(26,10,16,.35)'; x.lineWidth = 2; x.beginPath(); x.moveTo(0, ry - sp - 4); x.lineTo(W, ry - sp - 4); x.moveTo(0, ry + sp + 4); x.lineTo(W, ry + sp + 4); x.stroke();
  x.lineCap = 'round'; x.setLineDash([14, 14]); x.lineDashOffset = -t * 30; x.lineWidth = 8; x.strokeStyle = 'rgba(26,10,16,.45)'; x.beginPath(); x.moveTo(0, ry + 2); x.lineTo(W, ry + 2); x.stroke();
  x.lineWidth = 6; x.strokeStyle = '#FFFFFF'; x.beginPath(); x.moveTo(0, ry); x.lineTo(W, ry); x.stroke(); x.setLineDash([]); x.lineCap = 'butt';
  flatIslands(x, X, Y, p, t, ry, sp, false);
  const boxes = [], free = (bx, by, bw, bh) => { for (const q of boxes) if (bx < q[0] + q[2] && bx + bw > q[0] && by < q[1] + q[3] && by + bh > q[1]) return false; boxes.push([bx, by, bw, bh]); return true; };
  const pill = (txt, px, py, bg, fg, size = 11, force = false) => { x.font = `900 ${size}px "Arial Black", sans-serif`; const w = x.measureText(txt).width + 12, h = size + 9, bx = px - w / 2; let by = py - h / 2;
    if (bx > W || bx + w < 0) return false;
    if (force) { let by2 = by; for (let k = 0; k < 4 && !free(bx - 2, by2 - 2, w + 4, h + 4); k++) by2 -= h + 3; if (by2 !== by) { boxes.push([bx - 2, by2 - 2, w + 4, h + 4]); py += by2 - by; } by = by2; }   // (important names stack up instead of covering each other)
    else if (!free(bx - 2, by - 2, w + 4, h + 4)) return false;
    x.fillStyle = bg; x.strokeStyle = '#1A0A10'; x.lineWidth = 3; x.beginPath(); x.roundRect(bx, by, w, h, h / 2); x.fill(); x.stroke();
    x.fillStyle = fg; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(txt, px, py + 1); return true; };
  // 🏁 start line in CDMX
  { const sx = X(START_LON); x.fillStyle = '#fff'; x.fillRect(sx - 4, ry - sp - 6, 8, (sp + 6) * 2); x.fillStyle = '#1A0A10'; for (let yy = ry - sp - 6, i = 0; yy < ry + sp + 6; yy += 6, i++) x.fillRect(sx - 4 + (i % 2) * 4, yy, 4, 6); }
  // runners: dots on the road around the route; the first ten, you and the one you look at with a face and a name
  if (t - FLAT.runT > 2) { FLAT.runT = t; for (const g of runners) g.userData.flatRun = isRunning(g.userData.r); }
  const sel = selected && selected.userData.r.user, star = [];
  const dotR = THREE.MathUtils.clamp(p * 0.55, 2.2, 7);
  for (const g of runners) { const u = g.userData, r = u.r; if (!r || !r.user) continue;
    const px = X(lonOf(kmNow(r) % LAP)); if (px < -20 || px > W + 20) continue;
    const py = ry + (hash(r.user, 77) - 0.5) * 2 * sp - (u.flatRun ? Math.abs(Math.sin(t * 9 + u.phase)) * Math.min(4, dotR) : 0);
    if (!u.flatCol) u.flatCol = '#' + new THREE.Color(u.shirt != null ? u.shirt : 0xFF7A1A).getHexString();
    if (r.pos <= 10 || r.user === me || r.user === sel) { star.push([g, px, py]); continue; }
    x.beginPath(); x.arc(px, py, dotR, 0, 7); x.fillStyle = u.flatCol; x.fill(); x.lineWidth = dotR > 3 ? 1.6 : 1; x.strokeStyle = '#1A0A10'; x.stroke();
    FLAT.hits.push([px, py, Math.max(dotR, 6), r.user, 0]); }
  star.sort((a, b) => (b[0].userData.r.pos - a[0].userData.r.pos));                                       // (#1 drawn last, on top)
  const big = (r) => THREE.MathUtils.clamp(p * 1.1, 7, 15) * (r.pos === 1 ? 1.25 : 1);
  for (const [g, px, py] of star) { const u = g.userData, r = u.r, R = big(r);
    const skin = '#' + new THREE.Color(u.skin != null ? u.skin : 0xF1C9A5).getHexString();
    x.fillStyle = u.flatCol; x.strokeStyle = '#1A0A10'; x.lineWidth = 2.5; x.beginPath(); x.ellipse(px, py + R * 0.95, R * 0.8, R * 0.55, 0, 0, 7); x.fill(); x.stroke();   // shirt
    x.fillStyle = skin; x.beginPath(); x.arc(px, py, R, 0, 7); x.fill(); x.stroke();                     // head
    x.fillStyle = '#2A1A14'; x.beginPath(); x.arc(px, py, R, Math.PI * 1.05, Math.PI * 1.95); x.closePath(); x.fill();   // hair
    x.fillStyle = '#1A0A10'; x.beginPath(); x.arc(px - R * 0.32, py + R * 0.12, R * 0.12, 0, 7); x.arc(px + R * 0.32, py + R * 0.12, R * 0.12, 0, 7); x.fill();   // eyes
    if (r.pos === 1) { x.font = `${Math.round(R * 1.3)}px sans-serif`; x.textAlign = 'center'; x.textBaseline = 'alphabetic'; x.fillText('👑', px, py - R * 0.75); }
    FLAT.hits.push([px, py, R + 4, r.user, 1]); }
  // names: you, the one you look at and the top 3 always; the rest of the top 10 and others when they fit
  const order = [...star].sort((a, b) => { const k = (q) => (q[0].userData.r.user === me ? -2 : q[0].userData.r.user === sel ? -1 : q[0].userData.r.pos); return k(a) - k(b); });
  for (const [g, px, py] of order) { const r = g.userData.r, R = big(r), mine = r.user === me, isSel = r.user === sel;
    pill(`${r.pos}° @${r.user}`, px, py - R - (r.pos === 1 ? R * 0.9 : 0) - 14, mine ? '#7CFF6A' : isSel ? '#FFE36B' : r.pos <= 3 ? '#FFD23F' : '#fff', '#1A0A10', p > 8 ? 12 : 11, mine || isSel || r.pos <= 3); }
  if (p > 14) for (const h of FLAT.hits) if (!h[4]) pill('@' + h[3], h[0], h[1] - 14, 'rgba(255,255,255,.92)', '#1A0A10', 10);
  // stops along the route
  const refR = (me && RUN.find((q) => q.user === me)) || flatLead(), refK = refR ? kmNow(refR) : 0, lapDone = refK >= LAP, refKm = refK % LAP, fs = THREE.MathUtils.clamp(p * 0.9, 9, 17);
  for (const [km, name] of PLACES) { const px = X(lonOf(km)); if (px < -60 || px > W + 60) continue; const done = lapDone || km <= refKm;
    const ev = stopEv(km), nr = THREE.MathUtils.clamp(p * 2.2, 17, 30), bob = Math.sin(t * 2 + km) * 1.2;   // 🎮 a level node: the zone's event, tap = open it
    x.fillStyle = 'rgba(0,0,0,.25)'; x.beginPath(); x.ellipse(px, ry + nr * 0.55, nr * 1.05, nr * 0.35, 0, 0, 7); x.fill();
    x.fillStyle = done ? '#FFE36B' : '#FFFFFF'; x.strokeStyle = '#1A0A10'; x.lineWidth = 3; x.beginPath(); x.arc(px, ry + bob, nr, 0, 7); x.fill(); x.stroke();
    x.font = `${Math.round(nr * 1.15)}px sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(ev[0], px, ry + bob + 1);
    flatShield(x, px + nr * 0.95, ry - nr * 0.7 + bob, fs * 0.75, done);
    FLAT.hits.push([px, ry, nr + 6, '__stop:' + km, 3]);
    pill(name, px, ry + nr + 14, done ? '#1A0A10' : 'rgba(26,10,16,.75)', '#fff', 10); }
  // ☁️ clouds drift over the far north and south (never over the route)
  for (const [lon, dlat, s, v] of FLAT_CLOUDS) { const px = X(lon + t * v), py = Y(LAT + dlat), cs = THREE.MathUtils.clamp(p * 2.2 * s, 14, 70); if (px < -cs * 2 || px > W + cs * 2) continue; flatCloud(x, px, py, cs); }
  flatIslands(x, X, Y, p, t, ry, sp, true, pill);
  FLAT.hits.sort((a, b) => b[4] - a[4]);
}
function flatPick(sx, sy) { let best = null, bd = 1e9; for (const [px, py, rr, user, big] of FLAT.hits) { const d = Math.hypot(px - sx, py - sy) - (big === 3 ? 18 : big ? 6 : 0); if (d < rr + 8 && d < bd) { bd = d; best = user; } } return best; }
flatCv.addEventListener('pointerdown', (e) => { flatCv.setPointerCapture(e.pointerId); FLAT.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (FLAT.ptrs.size === 1) FLAT.tap = { x: e.clientX, y: e.clientY, t: performance.now(), moved: false }; else FLAT.tap = null; FLAT.pd = 0; });
flatCv.addEventListener('pointermove', (e) => { const q = FLAT.ptrs.get(e.pointerId); if (!q) return; const dx = e.clientX - q.x, dy = e.clientY - q.y;
  if (FLAT.ptrs.size === 1) { FLAT.cx -= dx / FLAT.ppd; FLAT.cy += dy / FLAT.ppd; if (FLAT.tap && Math.hypot(e.clientX - FLAT.tap.x, e.clientY - FLAT.tap.y) > 8) FLAT.tap.moved = true; }
  q.x = e.clientX; q.y = e.clientY;
  if (FLAT.ptrs.size === 2) { const [a, b] = [...FLAT.ptrs.values()], dist = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    if (FLAT.pd) { flatZoom(dist / FLAT.pd, mx, my); FLAT.cx -= (mx - FLAT.pm[0]) / FLAT.ppd; FLAT.cy += (my - FLAT.pm[1]) / FLAT.ppd; } FLAT.pd = dist; FLAT.pm = [mx, my]; }
  flatClamp(); FLAT.dirty = true; });
const flatUp = (e) => { FLAT.ptrs.delete(e.pointerId); FLAT.pd = 0; const tp = FLAT.tap; FLAT.tap = null;
  if (!tp || tp.moved || performance.now() - tp.t > 400 || FLAT.ptrs.size) return;
  const now = performance.now(), dbl = FLAT.lastTap && now - FLAT.lastTap.t < 320 && Math.hypot(e.clientX - FLAT.lastTap.x, e.clientY - FLAT.lastTap.y) < 30;
  FLAT.lastTap = { t: now, x: e.clientX, y: e.clientY };
  const who = flatPick(e.clientX, e.clientY);
  if (!who) { const W = innerWidth, H = innerHeight, lon = FLAT.cx + (e.clientX - W / 2) / FLAT.ppd, lat = FLAT.cy - (e.clientY - H / 2) / FLAT.ppd, C = ctryAt(lon, lat);
    if (C) { countryCard(C); return; } if (CTRY_SEL) { CTRY_SEL = null; FLAT.dirty = true; } }
  if (who === '__barco') { openBarco(); return; }
  if (String(who).startsWith('__ter:')) { const T = TERR[+who.slice(6)]; if (T) T.go(); return; }
  if (String(who).startsWith('__stop:')) { stopCard(+who.slice(7)); return; }
  if (String(who).startsWith('__isl:')) { const E = ISL_EV[who.slice(6)]; if (E) E[4](); return; }
  if (String(who).startsWith('__spot:')) { const k = who.slice(7); if (MONU[k]) goSpot(k); else { const H = hitos().find((q) => q.id === k); if (H) toast(`${H.name}: se construye cuando sumemos ${fmt(H.goal)} km entre todos`, 5000); } return; }
  if (who) { try { select(who); } catch (er) {} FLAT.dirty = true; return; }
  if (dbl) flatZoom(2, e.clientX, e.clientY); };
flatCv.addEventListener('pointerup', flatUp); flatCv.addEventListener('pointercancel', (e) => { FLAT.ptrs.delete(e.pointerId); FLAT.pd = 0; FLAT.tap = null; });
flatCv.addEventListener('wheel', (e) => { e.preventDefault(); flatZoom(e.deltaY < 0 ? 1.18 : 1 / 1.18, e.clientX, e.clientY); }, { passive: false });
flatUI.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; const f = b.dataset.f, W = innerWidth;
  if (f === 'in') flatZoom(1.6, W / 2, flatRY()); else if (f === 'out') flatZoom(1 / 1.6, W / 2, flatRY());
  else if (f === 'all') flatFit(false);
  else if (f === 'me') { const r = (me && RUN.find((q) => q.user === me)) || flatLead(); if (r) { FLAT.ppd = Math.max(FLAT.ppd, 16); FLAT.cx = lonOf(kmNow(r) % LAP); FLAT.cy = LAT + (flatRY() - innerHeight / 2) / FLAT.ppd; flatClamp(); try { select(r.user); } catch (er) {} } }
  else if (f === '3d') { FLAT.d3 = true; try { localStorage.setItem('lgv_flat3d', '1'); } catch (er) {} document.body.classList.add('flat3d'); flatShow(false); try { flyHome(); } catch (er) {} }
  FLAT.dirty = true; });
flatBack.onclick = () => { FLAT.d3 = false; try { localStorage.setItem('lgv_flat3d', '0'); } catch (e) {} document.body.classList.remove('flat3d'); if (mode !== 'space') setMode('space'); FLAT.dirty = true; };
if (location.hash === '#flatdemo') window.__flat = { FLAT, flatFit, flatZoom, flatDraw };

// ---------------------------------------------------------------- 📊 USO ANÓNIMO + 🔒 AVISO DE PRIVACIDAD (creator, 2026-12-07: «lo mejor para
// estar y no meternos en problema y poder saber qué usan los jugadores»). Every 5 s (only while the page is in front) we note which screen
// is open; once a minute the totals go to lgv_track with a random code of its OWN (not the @, not the visit counter's code), the device
// type and nothing else. «No contar mi uso» in the privacy page turns it off. Your panel: lagranvuelta.com/#uso (key: paquete17_uso.sql).
const USO = { off: false, q: {}, last: '', uid: '' };
try { USO.off = localStorage.getItem('lgv_notrack') === '1'; USO.uid = localStorage.getItem('lgv_uid') || '';
  if (!USO.uid) { USO.uid = (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36)).toLowerCase(); localStorage.setItem('lgv_uid', USO.uid); } } catch (e) {}
const usoShown = (id) => { const e = document.getElementById(id); return !!e && getComputedStyle(e).display !== 'none'; };
function usoScreen() {
  if (usoShown('tramo')) return (document.getElementById('tramo').dataset.k || 'tramo');
  if (usoShown('mini')) return 'sprint';
  const pm = [...document.querySelectorAll('.pmodal')].find((e) => getComputedStyle(e).display !== 'none'); if (pm) return 'panel:' + (pm.id || 'otro').toLowerCase();
  if (usoShown('flat')) return 'mapa_plano';
  if (document.documentElement.classList.contains('faroV')) return 'faro';
  if (usoShown('pista')) return 'pista';
  return { space: 'espacio', route: 'ruta', run: 'correr' }[mode] || 'inicio'; }
function usoEv(k) { if (USO.off || !k) return; k = String(k).toLowerCase().replace(/[^a-z0-9_:.-]/g, '').slice(0, 40); if (!k) return; const q = USO.q[k] || (USO.q[k] = { s: 0, n: 0 }); q.n++; }
function usoFlush() { if (USO.off || !USO.uid) return; const items = Object.entries(USO.q).map(([e, v]) => ({ e, s: v.s, n: v.n })); USO.q = {}; if (!items.length) return;
  const ua = navigator.userAgent, dev = /ipad|tablet/i.test(ua) ? 'tablet' : /mobi|android|iphone/i.test(ua) ? 'celular' : 'computadora';
  try { fetch(`${CFG.supabaseUrl}/rest/v1/rpc/lgv_track`, { method: 'POST', keepalive: true, body: JSON.stringify({ p_uid: USO.uid, p_dev: dev, p_items: items }),
    headers: { apikey: CFG.supabaseKey, Authorization: 'Bearer ' + CFG.supabaseKey, 'Content-Type': 'application/json' } }).catch(() => {}); } catch (e) {} }
setInterval(() => { if (USO.off || document.hidden) return; let k = 'inicio'; try { k = usoScreen(); } catch (e) {}
  const q = USO.q[k] || (USO.q[k] = { s: 0, n: 0 }); q.s += 5; if (k !== USO.last) { q.n++; USO.last = k; } }, 5000);
setInterval(usoFlush, 60000);
document.addEventListener('visibilitychange', () => { if (document.hidden) usoFlush(); });
addEventListener('pagehide', usoFlush);

const PRIV_TXT = `<h2>🔒 Aviso de privacidad</h2><div class="privT">
  <p><b>Quién:</b> La Gran Vuelta (lagranvuelta.com). Contacto: mensaje directo a <b>@lagranvuelta_</b> en Instagram.</p>
  <p><b>Qué guardamos:</b></p>
  <ul><li><b>Si verificas tu @:</b> tu usuario público de Instagram, tus comentarios contados y lo que haces en el juego con él (carreras, energía, retos, equipo, mensajes). Es para que corras y salgas en la tabla.</li>
  <li><b>Visitas:</b> un código al azar de tu navegador, de dónde llegaste (Instagram u otro sitio), si es celular o computadora, a quién buscaste, y tu @ si te verificaste.</li>
  <li><b>Uso anónimo:</b> otro código al azar, <b>sin tu @</b>: qué pantallas del juego abres, cuánto tiempo y el tipo de aparato. Se borra a los 90 días.</li>
  <li><b>En tu teléfono:</b> el juego guarda tu progreso (récords, circuitos, ajustes) en el propio navegador.</li></ul>
  <p><b>Lo que NO guardamos:</b> tu nombre real, correo, teléfono, ubicación ni contraseñas. No usamos Google Analytics ni cookies de publicidad.</p>
  <p><b>Para qué:</b> que el juego funcione y saber qué partes gustan, para mejorarlas.</p>
  <p><b>Con quién:</b> con nadie. No vendemos ni compartimos tus datos. Se guardan en nuestra base de datos (Supabase).</p>
  <p><b>Tus opciones:</b> apagar el conteo anónimo aquí abajo, o pedir que borremos tus datos con un mensaje a @lagranvuelta_.</p>
  <p><b>Si eres menor de edad,</b> lee esto con un adulto.</p>
  <p class="small">Actualizado: 7 de diciembre de 2026.</p></div>`;
function openPriv() {
  let box = document.getElementById('priv');
  if (!box) { box = document.createElement('div'); box.id = 'priv'; box.className = 'pmodal'; box.innerHTML = '<div class="box chip"><button class="px">✕</button><div class="pb"></div></div>'; document.body.appendChild(box);
    box.querySelector('.px').onclick = () => (box.style.display = 'none'); box.onclick = (e) => { if (e.target === box) box.style.display = 'none'; }; }
  const draw = () => { box.querySelector('.pb').innerHTML = PRIV_TXT + `<button class="ebtn big" id="privTog">${USO.off ? '📊 Contar mi uso: NO · activar' : '📊 Contar mi uso: SÍ · apagar'}</button>`;
    box.querySelector('#privTog').onclick = () => { USO.off = !USO.off; USO.q = {}; try { localStorage.setItem('lgv_notrack', USO.off ? '1' : '0'); } catch (e) {} toast(USO.off ? '📊 Listo: ya no contamos tu uso' : '📊 Gracias: contamos tu uso de forma anónima', 3500); draw(); }; };
  draw(); box.style.display = 'grid'; }
// the one-time notice: small, at the bottom, never over the game
setTimeout(() => { try { if (localStorage.getItem('lgv_privok') === '1' || location.hash === '#uso') return; } catch (e) { return; }
  const n = document.createElement('div'); n.id = 'privNote'; n.innerHTML = '<span>📊 Contamos qué partes del juego se usan, <b>de forma anónima</b>, para mejorarlo.</span><button class="ebtn" id="privSee">Ver aviso</button><button class="ebtn" id="privOk">Entendido</button>';
  document.body.appendChild(n); const ok = () => { try { localStorage.setItem('lgv_privok', '1'); } catch (e) {} n.remove(); };
  n.querySelector('#privOk').onclick = ok; n.querySelector('#privSee').onclick = () => { ok(); openPriv(); }; }, 9000);

// 📊 your panel: lagranvuelta.com/#uso (asks for the key once; it stays on this phone)
const USO_N = { espacio: '🌍 Espacio', ruta: '🗺️ Ruta', correr: '🏃 Correr (verlo correr)', inicio: '🏠 Inicio', pista: '🏟️ Pista de inicio', mapa_plano: '🗺️ Mapa plano', faro: '🗼 Faro',
  carrera: '🏁 Carrera del día (jugando)', circuitos: '🏎️ Circuitos (jugando)', tramo: '⚡ Tramo turbo (jugando)', sprint: '🏃 Sprint final (minijuego)',
  'panel:racep': '🏁 Panel de la Carrera', 'panel:gpp': '🏎️ Panel de Circuitos', 'panel:career': '👤 Ficha', 'panel:look': '🎨 Personaliza', 'panel:hub': '🎉 Más (hub)',
  'panel:hall': '🏛️ Salón de la fama', 'panel:resumen': '📋 Resumen del día', 'panel:flash': '⚡ Carrera relámpago', 'panel:country': '🌎 País', 'panel:noche': '👻 Noche del Fantasma',
  'panel:photo': '📸 Foto', 'panel:p6': '🗳️ Votación', 'panel:priv': '🔒 Aviso de privacidad' };
async function openUso() {
  let box = document.getElementById('usoP');
  if (!box) { box = document.createElement('div'); box.id = 'usoP'; box.className = 'pmodal'; box.innerHTML = '<div class="box chip"><button class="px">✕</button><h2>📊 Uso del juego</h2><div class="ub"></div></div>'; document.body.appendChild(box);
    box.querySelector('.px').onclick = () => (box.style.display = 'none'); }
  box.style.display = 'grid'; const b = box.querySelector('.ub'); let key = ''; try { key = localStorage.getItem('lgv_usokey') || ''; } catch (e) {}
  const ask = (msg) => { b.innerHTML = `<p class="small">${msg || 'Pega tu clave (en Supabase: <code>select value from private.config where key = \'usage_key\';</code>). Se queda guardada en este teléfono.'}</p>
    <input id="usoK" placeholder="clave" style="width:90%;font-size:16px;padding:8px"><button class="ebtn big" id="usoGo">VER</button>`;
    b.querySelector('#usoGo').onclick = () => { try { localStorage.setItem('lgv_usokey', b.querySelector('#usoK').value.trim()); } catch (e) {} openUso(); }; };
  if (!key) return ask();
  const show = async (days) => { b.innerHTML = '<p class="small">Cargando…</p>'; let j;
    try { j = await rpc('lgv_usage_report', { p_key: key, p_days: days }, true); } catch (e) { b.innerHTML = '<p>⚠️ No se pudo cargar. ¿Ya corriste <b>paquete17_uso.sql</b> en Supabase?</p>'; return; }
    if (!j || j.error) { try { localStorage.removeItem('lgv_usokey'); } catch (e) {} return ask('⚠️ Clave incorrecta. Pégala otra vez.'); }
    const S = j.sections || [], mx = Math.max(1, ...S.map((s) => s.min || 0)), D = j.days || [], md = Math.max(1, ...D.map((d) => d.users || 0));
    b.innerHTML = `<div class="usoTabs">${[1, 7, 30].map((d) => `<button class="ebtn${d === days ? ' on' : ''}" data-d="${d}">${d === 1 ? 'Hoy' : d + ' días'}</button>`).join('')}</div>
      <p><b>${fmt(j.players || 0)}</b> jugadores · <b>${j.back == null ? '—' : j.back + '%'}</b> volvieron otro día · ${Object.entries(j.devices || {}).map(([k, v]) => `${k === 'celular' ? '📱' : k === 'tablet' ? '📟' : k === 'computadora' ? '💻' : '❔'} ${fmt(v)}`).join(' · ')}</p>
      <p class="small">Ordenado por tiempo total. «Por jugador» = minutos promedio de quienes lo abrieron.</p>
      <table class="usoT"><tr><th>Sección</th><th>Jugad.</th><th>Veces</th><th>Min</th><th>Por jug.</th></tr>
      ${S.map((s) => `<tr><td>${escH(USO_N[s.ev] || (s.ev.startsWith('menu:') ? '☰ ' + s.ev.slice(5) : s.ev))}<i style="width:${Math.round(100 * (s.min || 0) / mx)}%"></i></td><td>${fmt(s.users)}</td><td>${fmt(s.opens)}</td><td>${fmt(s.min)}</td><td>${s.per}</td></tr>`).join('') || '<tr><td colspan="5">Aún no hay datos</td></tr>'}</table>
      ${D.length > 1 ? `<p><b>Jugadores por día</b></p><div class="usoD">${D.map((d) => `<span title="${d.day}"><i style="height:${Math.round(100 * d.users / md)}%"></i><small>${String(d.day).slice(8)}</small></span>`).join('')}</div>` : ''}`;
    b.querySelectorAll('[data-d]').forEach((x) => (x.onclick = () => show(+x.dataset.d))); };
  show(7); }
if (location.hash === '#uso') setTimeout(openUso, 1500);
