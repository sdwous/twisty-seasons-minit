/* Twisty Seasons — a one-thumb PlayCanvas runner for Twist and Change.
   Drag to steer, tap to twist-hop, tap at each season gate to transform:
   sprout -> sun -> leaf -> snowflake -> butterfly. One fixed challenge
   for every player, a clear ending either way, score out of ~1000. */
import {
    initializeSDK, getConfigValue, reportResult, loadingDone,
} from '@minit-games/sdk';
import {
    createHeaderBar, showPositiveFeedback, showNeutralFeedback, preloadFeedbackFont,
    spawnRewards, shouldShowTutorial, createTutorialOverlay,
} from '@minit-games/sdk/ui';
import {
    AppBase, AppOptions, createGraphicsDevice, Entity, Color, StandardMaterial, RenderComponentSystem, CameraComponentSystem, LightComponentSystem,
    FILLMODE_FILL_WINDOW, RESOLUTION_AUTO, FOG_LINEAR, BLEND_NORMAL,
} from 'playcanvas';

window.addEventListener('error', (e) => { const t = document.getElementById('tw-tutorial'); if (t) { t.textContent = 'ERR ' + (e.message || e.error); t.style.opacity = '1'; } }); window.addEventListener('unhandledrejection', (e) => { const t = document.getElementById('tw-tutorial'); if (t) { t.textContent = 'ERR ' + ((e.reason && e.reason.message) || e.reason); t.style.opacity = '1'; } }); initializeSDK();
initializeSDK(); preloadFeedbackFont();

const SOUND_ON = getConfigValue('sound', 'true') === 'true';
const MUSIC_ON = getConfigValue('music', 'true') === 'true';
const COVER = new URLSearchParams(location.search).has('cover');
const TOTAL = 620;
const GATE_D = [155, 310, 465, TOTAL];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const hex = (h) => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

const SEASONS = [
    { name: 'Spring', icon: '🌸', sky: '#8fd8ff', ground: '#79c94f', path: '#ffe3ec', pathAlt: '#ffd3e2', foliage: '#ffb7d5', foliage2: '#ff8fb8', trunk: '#8a5a3b', accent: '#ff6fa5', particle: '#ffc7dd', player: '#ff8fb8', scarf: '#3ecf8e', sun: '#fff3b0' },
    { name: 'Summer', icon: '☀️', sky: '#63c7ff', ground: '#4fb35e', path: '#ffe8a3', pathAlt: '#ffdc7d', foliage: '#2e9e5b', foliage2: '#57c46a', trunk: '#7c4f2e', accent: '#ffd23f', particle: '#fff3a0', player: '#ffb703', scarf: '#219ebc', sun: '#ffdf6b' },
    { name: 'Autumn', icon: '🍂', sky: '#ffb26b', ground: '#b57a3e', path: '#f2d5a0', pathAlt: '#eac184', foliage: '#e86a2a', foliage2: '#d64541', trunk: '#6e4525', accent: '#f4842c', particle: '#ffab5e', player: '#f4842c', scarf: '#9d4edd', sun: '#ffd29d' },
    { name: 'Winter', icon: '❄️', sky: '#a8c8ec', ground: '#eef6ff', path: '#cfe8ff', pathAlt: '#b9dcff', foliage: '#4f8571', foliage2: '#ffffff', trunk: '#5d4037', accent: '#7fd4ff', particle: '#ffffff', player: '#7fd4ff', scarf: '#ef476f', sun: '#eaf6ff' },
];
const PAL_KEYS = ['sky', 'ground', 'path', 'pathAlt', 'foliage', 'foliage2', 'trunk', 'accent', 'particle', 'player', 'scarf', 'sun'];

/* ---------------- audio: tiny synth, no assets ---------------- */
const AudioBox = {
    ctx: null, master: null, musicTimer: 0, step: 0,
    ensure() {
        if (this.ctx || (!SOUND_ON && !MUSIC_ON)) return;
        try {
            this.ctx = new (window.AudioContext || window.webkitAudioContext)();
            this.master = this.ctx.createGain();
            this.master.gain.value = 0.5;
            this.master.connect(this.ctx.destination);
        } catch (e) { /* silent is fine */ }
        if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
    },
    note(freq, delay = 0, dur = 0.18, type = 'triangle', vol = 0.22, slideTo = 0) {
        if (!this.ctx) return;
        const t = this.ctx.currentTime + delay;
        const o = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        o.type = type; o.frequency.setValueAtTime(freq, t);
        if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(vol, t + 0.015);
        g.gain.exponentialRampToValueAtTime(0.001, t + dur);
        o.connect(g); g.connect(this.master);
        o.start(t); o.stop(t + dur + 0.05);
    },
    collect(combo) { if (SOUND_ON) this.note([523, 587, 659, 784, 880, 1046, 1175, 1319][Math.min(combo, 7)], 0, 0.22, 'sine', 0.25); },
    twist() { if (SOUND_ON) { this.note(320, 0, 0.28, 'sine', 0.2, 980); this.note(640, 0.05, 0.24, 'triangle', 0.12, 1400); } },
    bonk() { if (SOUND_ON) this.note(180, 0, 0.3, 'square', 0.14, 70); },
    gate() { if (SOUND_ON) [523, 659, 784, 1046].forEach((f, i) => this.note(f, i * 0.07, 0.4, 'triangle', 0.2)); },
    heart() { if (SOUND_ON) [659, 880].forEach((f, i) => this.note(f, i * 0.09, 0.3, 'sine', 0.22)); },
    fanfare() { if (SOUND_ON) [523, 659, 784, 1046, 784, 1046, 1319].forEach((f, i) => this.note(f, i * 0.13, 0.45, 'triangle', 0.24)); },
    music(dt, season) {
        if (!MUSIC_ON || !this.ctx) return;
        this.musicTimer -= dt;
        if (this.musicTimer > 0) return;
        this.musicTimer = 0.42;
        const roots = [262, 294, 247, 220];
        const scale = [1, 1.125, 1.25, 1.5, 1.667, 2];
        const pat = [0, 2, 4, 3, 5, 4, 2, 1];
        const i = this.step++;
        this.note(roots[season] * scale[pat[i % 8]], 0, 0.38, 'triangle', 0.055);
        if (i % 4 === 0) this.note(roots[season] / 2, 0, 1.4, 'sine', 0.07);
        if (i % 8 === 4) this.note(roots[season] * 1.5, 0, 1.2, 'sine', 0.04);
    },
};

/* ---------------- DOM HUD ---------------- */
const style = document.createElement('style');
style.textContent = `
  #tw-hud{position:fixed;inset:0;pointer-events:none;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;z-index:5;overflow:hidden}
  #tw-vignette{position:absolute;inset:0;background:radial-gradient(ellipse at 50% 42%,transparent 58%,rgba(30,20,80,.20) 100%)}
  #tw-progress{position:absolute;top:122px;left:6%;right:6%;height:10px;border-radius:99px;background:rgba(255,255,255,.45);box-shadow:inset 0 1px 3px rgba(0,0,0,.25)}
  #tw-fill{height:100%;width:0%;border-radius:99px;background:linear-gradient(90deg,#ff8fb8,#ffd23f,#f4842c,#7fd4ff);transition:width .2s linear}
  .tw-mark{position:absolute;top:-13px;transform:translateX(-50%);font-size:17px;filter:drop-shadow(0 1px 2px rgba(0,0,0,.35))}
  #tw-title{position:absolute;top:11%;left:0;right:0;text-align:center;color:#fff;font-weight:900;font-size:min(11vw,54px);letter-spacing:.5px;text-shadow:0 3px 0 rgba(120,60,160,.55),0 8px 26px rgba(0,0,0,.35);animation:tw-title 3.2s ease forwards}
  #tw-title small{display:block;font-size:min(4.6vw,21px);font-weight:800;margin-top:4px;text-shadow:0 2px 10px rgba(0,0,0,.45)}
  @keyframes tw-title{0%{opacity:0;transform:translateY(16px) scale(.92)}14%{opacity:1;transform:none}78%{opacity:1}100%{opacity:0;transform:translateY(-12px)}}
  #tw-title.cover{animation:none;opacity:1;top:15%}
  #tw-prompt{position:absolute;top:24%;left:0;right:0;text-align:center;color:#fff;font-weight:900;font-size:min(9vw,42px);text-shadow:0 3px 0 rgba(120,60,160,.6),0 8px 24px rgba(0,0,0,.4);opacity:0;transform:scale(.8);transition:opacity .15s,transform .15s}
  #tw-prompt.show{opacity:1;transform:scale(1);animation:tw-pulse .45s ease-in-out infinite alternate}
  @keyframes tw-pulse{from{transform:scale(1)}to{transform:scale(1.09) rotate(-1.2deg)}}
  #tw-toast{position:absolute;top:36%;left:0;right:0;text-align:center;color:#fff;font-weight:900;font-size:min(6.4vw,30px);text-shadow:0 2px 12px rgba(0,0,0,.5);opacity:0;transition:opacity .2s}
  #tw-toast.show{opacity:1}
  #tw-tutorial{position:absolute;bottom:4.5%;left:50%;transform:translateX(-50%);white-space:nowrap;background:rgba(35,25,80,.55);color:#fff;font-weight:800;font-size:min(4.8vw,20px);padding:10px 18px;border-radius:99px;backdrop-filter:blur(4px);transition:opacity .6s}
  #tw-end{position:absolute;inset:0;display:none;align-items:center;justify-content:center;background:rgba(35,20,80,.28)}
  #tw-end.show{display:flex}
  #tw-card{background:rgba(255,255,255,.94);border-radius:26px;padding:26px 30px;text-align:center;color:#35245e;box-shadow:0 18px 50px rgba(0,0,0,.35);max-width:84vw;animation:tw-pop .45s cubic-bezier(.2,1.6,.4,1)}
  @keyframes tw-pop{from{transform:scale(.7) translateY(30px);opacity:0}}
  #tw-card h1{margin:0 0 4px;font-size:min(9vw,40px)}
  #tw-card .score{font-size:min(15vw,64px);font-weight:900;line-height:1.05;background:linear-gradient(90deg,#ff6fa5,#f4842c,#219ebc);-webkit-background-clip:text;background-clip:text;color:transparent}
  #tw-card p{margin:6px 0;font-weight:700;font-size:min(4.6vw,18px)}
`;
document.head.appendChild(style);
const hud = document.createElement('div');
hud.id = 'tw-hud';
hud.innerHTML = `
  <div id="tw-vignette"></div>
  <div id="tw-progress"><div id="tw-fill"></div>
    <span class="tw-mark" style="left:2%">🌸</span><span class="tw-mark" style="left:35%">☀️</span>
    <span class="tw-mark" style="left:68%">🍂</span><span class="tw-mark" style="left:97%">🦋</span></div>
  <div id="tw-title">🌀 TWISTY SEASONS<small>Twist through the whole year!</small></div>
  <div id="tw-prompt"></div><div id="tw-toast"></div>
  <div id="tw-tutorial">◀ Drag to steer &nbsp;•&nbsp; Tap to TWIST! 🌀</div>
  <div id="tw-end"><div id="tw-card"></div></div>`;
document.body.appendChild(hud);
const el = (id) => document.getElementById(id);
const promptEl = el('tw-prompt'), toastEl = el('tw-toast'), fillEl = el('tw-fill'), tutorialEl = el('tw-tutorial');
let toastTimer = 0;
function toast(text, secs = 1.4) { toastEl.textContent = text; toastEl.classList.add('show'); toastTimer = secs; }

const header = createHeaderBar({ y: 20, padding: 18 }); const heartsPanel = header.addPanel({ label: 'Hearts', value: '♥♥♥', align: 'left' }); const seasonPanel = header.addPanel({ label: 'Season', value: '🌸 Spring', align: 'center' }); const scorePanel = header.addPanel({ label: 'Score', value: 0, align: 'right' }); if (false) createHeaderBar({
    container: document.body,
    panels: [
        { label: 'Hearts', value: '♥♥♥' },
        { label: 'Score', value: 0 },
        { label: 'Season', value: '🌸 Spring' },
    ],
});


/* ---------------- PlayCanvas app ---------------- */
const canvas = document.getElementById('application-canvas');
canvas.style.touchAction = 'none';
async function boot() { const device = await createGraphicsDevice(canvas, { deviceTypes: ['webgl2'] }); const app = new AppBase(canvas); const appOptions = new AppOptions(); appOptions.graphicsDevice = device; appOptions.componentSystems = [RenderComponentSystem, CameraComponentSystem, LightComponentSystem]; appOptions.resourceHandlers = []; app.init(appOptions);
app.setCanvasFillMode(FILLMODE_FILL_WINDOW);
app.setCanvasResolution(RESOLUTION_AUTO);
app.graphicsDevice.maxPixelRatio = Math.min(window.devicePixelRatio || 1, 2);
app.scene.ambientLight = new Color(0.62, 0.64, 0.72);
app.scene.fog.type = FOG_LINEAR;
app.scene.fog.start = 38;
app.scene.fog.end = 105;

const camera = new Entity('camera');
camera.addComponent('camera', { clearColor: new Color(0.56, 0.85, 1), fov: 64, nearClip: 0.1, farClip: 220 });
camera.setPosition(0, 6.4, 10.2);
app.root.addChild(camera);
function fitCamera() {
    const aspect = innerWidth / Math.max(1, innerHeight);
    camera.camera.fov = aspect < 0.55 ? 72 : aspect < 0.85 ? 66 : 56;
}
fitCamera();
addEventListener('resize', fitCamera);

const sunLight = new Entity('sun');
sunLight.addComponent('light', {
    type: 'directional', color: new Color(1, 0.96, 0.88), intensity: 1.25,
    castShadows: true, shadowDistance: 60, shadowResolution: 1024,
});
sunLight.setEulerAngles(52, 28, 0);
app.root.addChild(sunLight);
const fill = new Entity('fill');
fill.addComponent('light', { type: 'directional', color: new Color(0.75, 0.85, 1), intensity: 0.35 });
fill.setEulerAngles(-30, 140, 0);
app.root.addChild(fill);

function mat(color, opts = {}) {
    const m = new StandardMaterial();
    m.diffuse = new Color(...hex(color));
    m.gloss = opts.gloss !== undefined ? opts.gloss : 0.35;
    m.metalness = opts.metalness || 0;
    if (opts.emissive) { m.emissive = new Color(...hex(opts.emissive)); m.emissiveIntensity = opts.emissiveIntensity || 0.7; }
    if (opts.opacity !== undefined) { m.opacity = opts.opacity; m.blendType = BLEND_NORMAL; m.depthWrite = false; }
    m.update();
    return m;
}
const M = {
    ground: mat('#79c94f'), path: mat('#ffe3ec'), pathAlt: mat('#ffd3e2'),
    foliage: mat('#ffb7d5'), foliage2: mat('#ff8fb8'), trunk: mat('#8a5a3b'),
    accent: mat('#ff6fa5', { emissive: '#ff6fa5', emissiveIntensity: 0.25 }),
    particle: mat('#ffc7dd', { emissive: '#ffc7dd', emissiveIntensity: 0.5 }),
    player: mat('#ff8fb8', { gloss: 0.65 }), scarf: mat('#3ecf8e', { gloss: 0.5 }),
    sunBall: mat('#fff3b0', { emissive: '#ffdf6b', emissiveIntensity: 1.2 }),
    white: mat('#ffffff', { gloss: 0.5 }), black: mat('#2b2440', { gloss: 0.6 }),
    gold: mat('#ffd23f', { emissive: '#ffb703', emissiveIntensity: 0.85, gloss: 0.8 }),
    red: mat('#ef476f', { emissive: '#ef476f', emissiveIntensity: 0.3, gloss: 0.6 }),
    rock: mat('#9aa3b2', { gloss: 0.15 }), water: mat('#4cc9f0', { gloss: 0.9, opacity: 0.85 }),
    orange: mat('#f4842c', { gloss: 0.55 }), green: mat('#2e9e5b'), purple: mat('#9d4edd', { gloss: 0.55 }),
    blue: mat('#219ebc', { gloss: 0.55 }), pink: mat('#ff6fa5', { gloss: 0.55 }),
    cloud: mat('#ffffff', { opacity: 0.92, gloss: 0.1 }),
    mountain: mat('#7d8fc4', { gloss: 0.1 }), snow: mat('#ffffff', { gloss: 0.3 }),
    wingL: mat('#ff9ed2', { opacity: 0.75, emissive: '#ff9ed2', emissiveIntensity: 0.4 }),
    wingR: mat('#8be0ff', { opacity: 0.75, emissive: '#8be0ff', emissiveIntensity: 0.4 }),
};
const PAL_MATS = { ground: M.ground, path: M.path, pathAlt: M.pathAlt, foliage: M.foliage, foliage2: M.foliage2, trunk: M.trunk, accent: M.accent, particle: M.particle, player: M.player, scarf: M.scarf, sun: M.sunBall };

function prim(parent, type, material, x, y, z, sx, sy, sz, rx = 0, ry = 0, rz = 0, shadow = true) {
    const e = new Entity();
    e.addComponent('render', { type, material, castShadows: shadow, receiveShadows: true });
    e.setLocalPosition(x, y, z);
    e.setLocalScale(sx, sy, sz);
    e.setLocalEulerAngles(rx, ry, rz);
    parent.addChild(e);
    return e;
}
function group(parent, x = 0, y = 0, z = 0) {
    const e = new Entity();
    e.setLocalPosition(x, y, z);
    parent.addChild(e);
    return e;
}

/* ground + backdrop */
const ground = prim(app.root, 'plane', M.ground, 0, -0.06, -70, 160, 1, 190, 0, 0, 0, false);
ground.render.receiveShadows = true;
const sunBall = prim(app.root, 'sphere', M.sunBall, -13, 14, -72, 7, 7, 7, 0, 0, 0, false);
prim(app.root, 'sphere', M.sunBall, -13, 14, -73, 10.5, 10.5, 1, 0, 0, 0, false).render.material = M.cloud;
for (let i = 0; i < 9; i++) {
    const r = rng(100 + i);
    const x = -46 + i * 11 + r() * 5, h = 13 + r() * 12;
    prim(app.root, 'cone', M.mountain, x, h / 2 - 1, -82 - r() * 14, 17 + r() * 9, h, 17, 0, r() * 40, 0, false);
    prim(app.root, 'cone', M.snow, x, h - 2.4, -82 - r() * 14, 6.5, 5.5, 6.5, 0, 0, 0, false);
}
const clouds = [];
for (let i = 0; i < 10; i++) {
    const r = rng(300 + i);
    const c = group(app.root, -34 + r() * 68, 11 + r() * 8, -34 - r() * 46);
    prim(c, 'sphere', M.cloud, 0, 0, 0, 5.5, 2.1, 3, 0, 0, 0, false);
    prim(c, 'sphere', M.cloud, -2.2, -0.3, 0.4, 3.6, 1.7, 2.6, 0, 0, 0, false);
    prim(c, 'sphere', M.cloud, 2.3, -0.25, -0.3, 4, 1.8, 2.8, 0, 0, 0, false);
    clouds.push({ e: c, speed: 0.25 + r() * 0.5 });
}

/* track segments: path, trees, flowers, stones — recycled */
const SEG_LEN = 9, SEG_COUNT = 15;
const segments = [];
function buildSegment(k) {
    const r = rng(7000 + k * 131);
    const g = group(app.root);
    prim(g, 'box', k % 2 ? M.path : M.pathAlt, 0, 0.02, -SEG_LEN / 2, 8.2, 0.14, SEG_LEN - 0.25);
    for (const side of [-1, 1]) {
        prim(g, 'sphere', M.white, side * 4.35, 0.16, -1.2 - r() * 6, 0.55, 0.34, 0.55);
        prim(g, 'sphere', M.accent, side * 4.35, 0.14, -4.6 - r() * 3.6, 0.45, 0.3, 0.45);
        const tx = side * (6.4 + r() * 3.2), tz = -1 - r() * 7, s = 0.85 + r() * 0.75;
        prim(g, 'cylinder', M.trunk, tx, 1.1 * s, tz, 0.55 * s, 2.2 * s, 0.55 * s);
        prim(g, 'sphere', r() > 0.45 ? M.foliage : M.foliage2, tx, (2.2 + 1.15) * s, tz, 3.1 * s, 2.9 * s, 3.1 * s);
        prim(g, 'sphere', M.foliage2, tx + side * 0.9 * s, 2.75 * s, tz + 0.5, 1.9 * s, 1.7 * s, 1.9 * s);
        if (r() > 0.35) {
            const px = side * (10.5 + r() * 3), pz = -r() * 8, ps = 0.7 + r() * 0.6;
            prim(g, 'cylinder', M.trunk, px, 0.9 * ps, pz, 0.45 * ps, 1.8 * ps, 0.45 * ps);
            prim(g, 'cone', M.foliage, px, 3.1 * ps, pz, 2.6 * ps, 3.6 * ps, 2.6 * ps);
        }
        for (let f = 0; f < 3; f++) {
            const fx = side * (4.9 + r() * 1.6), fz = -r() * 8.6;
            prim(g, 'sphere', f % 2 ? M.accent : M.gold, fx, 0.3, fz, 0.42, 0.42, 0.42);
            prim(g, 'cylinder', M.green, fx, 0.13, fz, 0.09, 0.28, 0.09);
        }
        prim(g, 'cone', M.foliage2, side * (5.2 + r()), 0.32, -r() * 8.6, 0.55, 0.65, 0.55);
    }
    return { e: g, k };
}
for (let i = 0; i < SEG_COUNT; i++) segments.push(buildSegment(i));

/* gates */
function buildGate(index) {
    const g = group(app.root);
    const mats = [M.pink, M.gold, M.orange, M.blue];
    for (const side of [-1, 1]) {
        prim(g, 'cylinder', M.white, side * 4.5, 2.6, 0, 0.85, 5.2, 0.85);
        prim(g, 'sphere', mats[index], side * 4.5, 5.55, 0, 1.25, 1.25, 1.25);
        prim(g, 'sphere', M.accent, side * 4.5, 1.1, 0.45, 0.5, 0.5, 0.5);
    }
    prim(g, 'box', mats[index], 0, 5.35, 0, 10, 0.95, 0.95);
    for (let i = -3; i <= 3; i++) prim(g, 'sphere', i % 2 ? M.white : M.accent, i * 1.35, 4.72, 0.35, 0.42, 0.42, 0.42);
    if (index === 0) { // flower
        prim(g, 'sphere', M.gold, 0, 6.7, 0, 0.9, 0.9, 0.5);
        for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; prim(g, 'sphere', M.pink, Math.cos(a) * 0.95, 6.7 + Math.sin(a) * 0.95, 0, 0.85, 0.85, 0.4); }
    } else if (index === 1) { // sun
        prim(g, 'sphere', M.gold, 0, 6.8, 0, 1.7, 1.7, 0.7);
        for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2; prim(g, 'cone', M.orange, Math.cos(a) * 1.55, 6.8 + Math.sin(a) * 1.55, 0, 0.55, 1.15, 0.4, 0, 0, a * 180 / Math.PI - 90); }
    } else if (index === 2) { // leaf
        prim(g, 'cone', M.orange, 0, 6.9, 0, 1.9, 2.7, 0.45, 0, 0, 24);
        prim(g, 'cylinder', M.trunk, -0.55, 5.95, 0, 0.16, 1.1, 0.16, 0, 0, 24);
    } else { // rainbow finish
        const cols = [M.red, M.orange, M.gold, M.green, M.blue, M.purple];
        cols.forEach((m, ci) => {
            for (let i = 0; i <= 10; i++) {
                const a = Math.PI * i / 10, rad = 5.6 - ci * 0.42;
                prim(g, 'box', m, Math.cos(a) * rad, Math.sin(a) * rad + 0.4, -0.8, 1.15, 0.42, 0.42, 0, 0, a * 180 / Math.PI + 90);
            }
        });
        prim(g, 'sphere', M.gold, 0, 7.1, 0, 1.15, 1.15, 0.55);
    }
    return g;
}
const gates = GATE_D.map((d, i) => ({ e: buildGate(i), d, index: i }));

/* collectibles + obstacles: one fixed challenge for everyone */
const items = [];
function makeStar(x, d) {
    const g = group(app.root);
    prim(g, 'box', M.gold, 0, 0, 0, 0.34, 1.05, 0.34);
    prim(g, 'box', M.gold, 0, 0, 0, 1.05, 0.34, 0.34);
    prim(g, 'sphere', M.white, 0, 0, 0.1, 0.4, 0.4, 0.4);
    items.push({ e: g, kind: 'star', x, d, y: 1.05, taken: false, spin: Math.random() * 6 });
}
function makeHeart(x, d) {
    const g = group(app.root);
    prim(g, 'sphere', M.red, -0.27, 0.22, 0, 0.62, 0.62, 0.5);
    prim(g, 'sphere', M.red, 0.27, 0.22, 0, 0.62, 0.62, 0.5);
    prim(g, 'cone', M.red, 0, -0.32, 0, 0.95, 0.95, 0.5, 0, 0, 180);
    items.push({ e: g, kind: 'heart', x, d, y: 1.15, taken: false, spin: 0 });
}
function makeObstacle(x, d, season) {
    const g = group(app.root);
    if (season === 3) { // snowman
        prim(g, 'sphere', M.snow, 0, 0.55, 0, 1.25, 1.1, 1.25);
        prim(g, 'sphere', M.snow, 0, 1.45, 0, 0.85, 0.8, 0.85);
        prim(g, 'cone', M.orange, 0, 1.45, 0.62, 0.28, 0.75, 0.28, 90, 0, 0);
        prim(g, 'sphere', M.black, -0.18, 1.62, 0.38, 0.13, 0.13, 0.13);
        prim(g, 'sphere', M.black, 0.18, 1.62, 0.38, 0.13, 0.13, 0.13);
    } else if (season === 2) { // pumpkin
        prim(g, 'sphere', M.orange, 0, 0.62, 0, 1.45, 1.2, 1.45);
        prim(g, 'cylinder', M.green, 0, 1.32, 0, 0.22, 0.45, 0.22, 0, 0, 14);
        prim(g, 'sphere', M.black, -0.28, 0.78, 0.66, 0.17, 0.22, 0.1);
        prim(g, 'sphere', M.black, 0.28, 0.78, 0.66, 0.17, 0.22, 0.1);
    } else if (season === 1) { // beach ball
        prim(g, 'sphere', M.red, 0, 0.72, 0, 1.45, 1.45, 1.45);
        prim(g, 'sphere', M.white, 0, 1.05, 0.35, 0.85, 0.85, 0.85);
        prim(g, 'sphere', M.blue, 0.42, 0.45, 0.5, 0.7, 0.7, 0.7);
    } else { // puddle with a duck-ish blob
        prim(g, 'cylinder', M.water, 0, 0.1, 0, 2.1, 0.16, 1.7);
        prim(g, 'sphere', M.gold, 0.25, 0.42, 0.1, 0.62, 0.5, 0.72);
        prim(g, 'sphere', M.gold, 0.25, 0.78, 0.38, 0.42, 0.42, 0.42);
        prim(g, 'cone', M.orange, 0.25, 0.74, 0.72, 0.3, 0.42, 0.3, 90, 0, 0);
    }
    items.push({ e: g, kind: 'obstacle', x, d, y: 0, taken: false, spin: 0 });
}
const LANES = [-2.3, 0, 2.3];
let starTotal = 0;
for (let d = 18, i = 0; d < TOTAL - 12; d += 22, i++) {
    if (GATE_D.some((g) => Math.abs(g - d) < 9)) continue;
    const lane = LANES[[1, 0, 2, 1, 2, 0][i % 6]];
    for (let s = 0; s < 3; s++) { makeStar(lane + Math.sin(s / 2 * Math.PI) * 0.55, d + s * 3.2); starTotal++; }
}
makeHeart(-2.3, 205); makeHeart(2.3, 382); makeHeart(0, 540);
for (let d = 58, i = 0; d < TOTAL - 16; d += 27, i++) {
    if (GATE_D.some((g) => Math.abs(g - d) < 13)) continue;
    makeObstacle(LANES[[0, 2, 1, 2, 0, 1][i % 6]], d, Math.min(3, Math.floor(d / 155)));
}

/* ---------------- Twisty the spinning top ---------------- */
const player = group(app.root, 0, 0.95, 0);
const bodySpin = group(player);
prim(bodySpin, 'cone', M.purple, 0, -0.52, 0, 1.05, 1.05, 1.05, 180, 0, 0);
prim(bodySpin, 'sphere', M.player, 0, 0.12, 0, 1.72, 1.5, 1.72);
prim(bodySpin, 'sphere', M.white, 0, -0.28, 0, 1.62, 0.5, 1.62);
prim(bodySpin, 'sphere', M.gold, 0, 0.52, 0, 1.42, 0.42, 1.42);
for (let i = 0; i < 6; i++) {
    const a = i / 6 * Math.PI * 2;
    prim(bodySpin, 'sphere', i % 2 ? M.white : M.accent, Math.cos(a) * 0.82, 0.08, Math.sin(a) * 0.82, 0.3, 0.3, 0.3);
}
prim(player, 'sphere', M.scarf, 0, 0.78, 0, 1.05, 0.42, 1.05);
prim(player, 'box', M.scarf, 0.52, 0.45, -0.55, 0.34, 0.85, 0.14, 18, 0, -12);
const face = group(player, 0, 0.18, 0.8);
for (const side of [-1, 1]) {
    prim(face, 'sphere', M.white, side * 0.34, 0.16, 0, 0.42, 0.5, 0.24);
    prim(face, 'sphere', M.black, side * 0.34, 0.14, 0.13, 0.2, 0.26, 0.14);
    prim(face, 'sphere', M.white, side * 0.28, 0.24, 0.2, 0.09, 0.11, 0.06);
    prim(face, 'sphere', M.pink, side * 0.62, -0.14, -0.02, 0.34, 0.24, 0.14);
}
prim(face, 'sphere', M.black, 0, -0.16, 0.08, 0.3, 0.17, 0.14);
prim(face, 'sphere', M.white, 0, -0.1, 0.13, 0.34, 0.16, 0.1);
const forms = [];
{ // sprout
    const g = group(player, 0, 0.95, 0);
    prim(g, 'cylinder', M.green, 0, 0.22, 0, 0.13, 0.5, 0.13);
    prim(g, 'sphere', M.green, -0.34, 0.52, 0, 0.72, 0.3, 0.42, 0, 0, 28);
    prim(g, 'sphere', M.green, 0.34, 0.58, 0, 0.72, 0.3, 0.42, 0, 0, -28);
    forms.push(g);
}
{ // sun
    const g = group(player, 0, 1.05, 0);
    prim(g, 'sphere', M.gold, 0, 0.18, 0, 0.72, 0.72, 0.45);
    for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2; prim(g, 'cone', M.orange, Math.cos(a) * 0.62, 0.18 + Math.sin(a) * 0.62, 0, 0.3, 0.62, 0.3, 0, 0, a * 180 / Math.PI - 90); }
    forms.push(g);
}
{ // leaf
    const g = group(player, 0, 0.95, 0);
    prim(g, 'cone', M.orange, 0.12, 0.42, 0, 1.05, 1.5, 0.3, 0, 0, -26);
    prim(g, 'cylinder', M.trunk, -0.22, -0.05, 0, 0.11, 0.55, 0.11, 0, 0, -26);
    forms.push(g);
}
{ // snowflake cap
    const g = group(player, 0, 0.92, 0);
    prim(g, 'sphere', M.snow, 0, 0.16, 0, 1.05, 0.62, 1.05);
    prim(g, 'sphere', M.blue, 0, 0.58, 0, 0.42, 0.42, 0.42);
    prim(g, 'box', M.white, 0, 0.95, 0, 0.14, 0.72, 0.14);
    prim(g, 'box', M.white, 0, 0.95, 0, 0.62, 0.14, 0.14);
    forms.push(g);
}
const wings = group(player, 0, 0.35, -0.55);
prim(wings, 'sphere', M.wingL, -1.15, 0.35, 0, 1.9, 1.25, 0.16, 0, 24, 32, false);
prim(wings, 'sphere', M.wingR, 1.15, 0.35, 0, 1.9, 1.25, 0.16, 0, -24, -32, false);
prim(wings, 'sphere', M.wingR, -0.95, -0.5, 0, 1.35, 0.95, 0.16, 0, 24, -24, false);
prim(wings, 'sphere', M.wingL, 0.95, -0.5, 0, 1.35, 0.95, 0.16, 0, -24, 24, false);
wings.enabled = false;
forms.forEach((f, i) => { f.enabled = i === 0; });

/* falling petals / pollen / leaves / snow */
const flakes = [];
for (let i = 0; i < 85; i++) {
    const r = rng(900 + i);
    const e = prim(app.root, 'sphere', M.particle, -10 + r() * 20, r() * 11, 4 - r() * 52, 0.2, 0.12, 0.2, 0, 0, 0, false);
    flakes.push({ e, speed: 0.7 + r() * 1.1, sway: r() * 6.28 });
}
/* confetti pool */
const confetti = [];
const confettiMats = [M.pink, M.gold, M.green, M.blue, M.purple, M.orange];
for (let i = 0; i < 150; i++) {
    const e = prim(app.root, 'box', confettiMats[i % 6], 0, -10, 0, 0.22, 0.32, 0.05, 0, 0, 0, false);
    e.enabled = false;
    confetti.push({ e, life: 0, vx: 0, vy: 0, vz: 0, rx: 0, rz: 0 });
}
let confettiCursor = 0;
function burst(x, y, z, count, power = 1) {
    for (let i = 0; i < count; i++) {
        const c = confetti[confettiCursor++ % confetti.length];
        const a = Math.random() * Math.PI * 2, up = 3.4 + Math.random() * 4.2;
        c.e.enabled = true;
        c.e.setLocalPosition(x, y, z);
        c.vx = Math.cos(a) * (1 + Math.random() * 2.6) * power;
        c.vz = Math.sin(a) * (1 + Math.random() * 2.2) * power;
        c.vy = up * power;
        c.life = 1.15 + Math.random() * 0.7;
        c.rx = Math.random() * 540 - 270; c.rz = Math.random() * 540 - 270;
    }
}

/* ---------------- palette transitions ---------------- */
let paletteFrom = {}, paletteTo = {}, paletteT = 1;
for (const k of PAL_KEYS) { paletteFrom[k] = hex(SEASONS[0][k]); paletteTo[k] = hex(SEASONS[0][k]); }
function setPalette(season, instant = false) {
    for (const k of PAL_KEYS) {
        paletteFrom[k] = currentPalette[k].slice();
        paletteTo[k] = hex(SEASONS[season][k]);
    }
    paletteT = instant ? 1 : 0;
    applyPalette(instant ? 1 : 0);
}
const currentPalette = {};
for (const k of PAL_KEYS) currentPalette[k] = hex(SEASONS[0][k]);
function applyPalette(t) {
    const e = t * t * (3 - 2 * t);
    for (const k of PAL_KEYS) {
        const c = [0, 1, 2].map((i) => lerp(paletteFrom[k][i], paletteTo[k][i], e));
        currentPalette[k] = c;
        if (k === 'sky') {
            camera.camera.clearColor = new Color(c[0], c[1], c[2]);
            app.scene.fog.color = new Color(c[0], c[1], c[2]);
        } else if (PAL_MATS[k]) {
            PAL_MATS[k].diffuse = new Color(c[0], c[1], c[2]);
            if (k === 'accent' || k === 'particle' || k === 'sun') PAL_MATS[k].emissive = new Color(c[0], c[1], c[2]);
            PAL_MATS[k].update();
        }
    }
}
applyPalette(1);

/* ---------------- game state ---------------- */
const S = {
    mode: COVER ? 'cover' : 'playing',
    distance: COVER ? 238 : 0, playerX: 0, targetX: 0, playerY: 0, vy: 0,
    spin: 0, spinBoost: 0, season: 0, form: 0, score: 0, hearts: 3,
    stars: 0, combo: 0, comboTimer: 0, gatesHit: 0, gateQueued: false,
    slowTimer: 0, invuln: 0, dizzy: 0, time: 0, reported: false, interacted: false,
    endTimer: 0, won: false,
};
if (COVER) {
    S.season = 1; S.form = 1;
    forms.forEach((f, i) => { f.enabled = i === 1; });
    setPalette(1, true);
    el('tw-title').classList.add('cover'); el('tw-progress').style.display = 'none';
    tutorialEl.textContent = 'Drag • Tap • TWIST through the year! 🌀';
    seasonPanel.setValue('☀️ Summer');
}
function addScore(n) { S.score += n; scorePanel.setValue(S.score); }
function setHearts() { heartsPanel.setValue('♥'.repeat(Math.max(0, S.hearts)) + '♡'.repeat(Math.max(0, 3 - S.hearts))); }

function transformTo(season, perfect) {
    S.season = season;
    S.form = season;
    forms.forEach((f, i) => { f.enabled = i === season; });
    setPalette(season);
    seasonPanel.setValue(SEASONS[season].icon + ' ' + SEASONS[season].name);
    S.spinBoost = 900;
    burst(S.playerX, 2.2, 0, perfect ? 46 : 22, 1.1);
}
function endGame(won) {
    if (S.mode === 'ended') return;
    S.mode = 'ended'; S.won = won; S.endTimer = 0;
    if (won) {
        addScore(100 + S.hearts * 50);
        wings.enabled = true;
        forms.forEach((f) => { f.enabled = false; });
        burst(S.playerX, 2.6, 0, 90, 1.5);
        spawnRewards(100, { start: { x: innerWidth / 2, y: innerHeight * 0.34 }, target: scorePanel.getPosition() });
        AudioBox.fanfare();
        showPositiveFeedback('You bloomed! 🦋');
    } else {
        S.dizzy = 2.2;
        AudioBox.bonk();
        showNeutralFeedback('So dizzy… 💫');
    }
    const flavor = won
        ? (S.score >= 820 ? 'A whole year, beautifully twisted! 🌈' : S.score >= 600 ? 'You bloomed through every season! 🌸' : 'Twisty saw the whole year! 🌀')
        : 'Dizzy, but every season was lovely. 💫';
    el('tw-card').innerHTML =
        '<h1>' + (won ? '🦋 Twisty bloomed!' : '💫 Dizzy top!') + '</h1>' +
        '<div class="score">' + S.score + '</div>' +
        '<p>⭐ ' + S.stars + '/' + starTotal + ' stars &nbsp;•&nbsp; 🌀 ' + S.gatesHit + '/4 perfect twists</p>' +
        '<p>' + flavor + '</p>';
    setTimeout(() => el('tw-end').classList.add('show'), won ? 900 : 650);
    if (!S.reported) {
        S.reported = true;
        reportResult(S.score, { flavorText: flavor, userData: 'played' });
    }
}

/* ---------------- input: drag steer, tap twist ---------------- */
let pointer = null;
function firstInteract() {
    AudioBox.ensure();
    if (!S.interacted) {
        S.interacted = true;
        tutorialEl.style.opacity = '0';
        if (tutorial) { tutorial.destroy(); tutorial = null; tutorialFinger = null; }
    }
}
function tapTwist() {
    if (S.mode !== 'playing') return;
    firstInteract();
    const nextGate = GATE_D.findIndex((d) => d > S.distance + 0.5);
    const gateDist = nextGate >= 0 ? GATE_D[nextGate] - S.distance : 999;
    if (gateDist < 36 && !S.gateQueued) {
        S.gateQueued = true;
        toast('Perfect twist queued! 🌀✨', 1.1);
    }
    if (S.playerY <= 0.01) { S.vy = 7.6; }
    S.spinBoost = Math.max(S.spinBoost, 720);
    AudioBox.twist();
    burst(S.playerX, 0.7, 0, 10, 0.55);
}
addEventListener('pointerdown', (e) => { pointer = { x: e.clientX, y: e.clientY, t: performance.now(), moved: 0 }; firstInteract(); });
addEventListener('pointermove', (e) => {
    if (!pointer || S.mode !== 'playing') return;
    const dx = e.clientX - pointer.x;
    pointer.moved += Math.abs(dx) + Math.abs(e.clientY - pointer.y);
    S.targetX = clamp(S.targetX + dx * (8.4 / Math.max(320, innerWidth)), -3.25, 3.25);
    pointer.x = e.clientX; pointer.y = e.clientY;
});
addEventListener('pointerup', (e) => {
    if (!pointer) return;
    const quick = performance.now() - pointer.t < 300;
    if (quick && pointer.moved < 26) tapTwist();
    pointer = null;
});
addEventListener('pointercancel', () => { pointer = null; });
const keys = {};
addEventListener('keydown', (e) => {
    keys[e.code] = true;
    if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') { e.preventDefault(); if (!e.repeat) tapTwist(); }
    firstInteract();
});
addEventListener('keyup', (e) => { keys[e.code] = false; });
addEventListener('contextmenu', (e) => e.preventDefault());

let tutorial = null, tutorialFinger = null;
if (!COVER && shouldShowTutorial()) {
    tutorial = createTutorialOverlay({ container: document.body });
    tutorialFinger = tutorial.showFinger({ x: innerWidth / 2, y: innerHeight * 0.74 });
}

/* ---------------- main loop ---------------- */
let ready = false;
app.on('update', (rawDt) => {
    const dt = Math.min(rawDt, 1 / 30);
    S.time += dt;
    if (toastTimer > 0) { toastTimer -= dt; if (toastTimer <= 0) toastEl.classList.remove('show'); }
    if (paletteT < 1) { paletteT = Math.min(1, paletteT + dt / 1.7); applyPalette(paletteT); }

    if (S.mode === 'playing') {
        if (keys.ArrowLeft || keys.KeyA) S.targetX = clamp(S.targetX - dt * 7.5, -3.25, 3.25);
        if (keys.ArrowRight || keys.KeyD) S.targetX = clamp(S.targetX + dt * 7.5, -3.25, 3.25);
        const progress = S.distance / TOTAL;
        let speed = 10.6 + progress * 4.6;
        if (S.distance < 26) speed *= 0.72;
        if (S.slowTimer > 0) { S.slowTimer -= dt; speed *= 0.42; }
        const prevDistance = S.distance;
        S.distance += speed * dt;
        AudioBox.music(dt, S.season);
        if (S.comboTimer > 0) { S.comboTimer -= dt; if (S.comboTimer <= 0) S.combo = 0; }
        if (S.invuln > 0) S.invuln -= dt;

        /* gate prompt + crossing */
        const gi = GATE_D.findIndex((d) => d > S.distance);
        if (gi >= 0) {
            const remain = GATE_D[gi] - S.distance;
            if (remain < 36 && !S.gateQueued) {
                const next = gi === 3 ? '🦋' : SEASONS[gi + 1].icon;
                promptEl.textContent = 'TAP TO TWIST! ' + SEASONS[S.season].icon + '→' + next;
                promptEl.classList.add('show');
            } else promptEl.classList.remove('show');
        } else promptEl.classList.remove('show');
        for (let i = 0; i < GATE_D.length; i++) {
            if (prevDistance < GATE_D[i] && S.distance >= GATE_D[i]) {
                const perfect = S.gateQueued;
                S.gateQueued = false;
                promptEl.classList.remove('show');
                if (perfect) {
                    S.gatesHit++;
                    addScore(80);
                    AudioBox.gate();
                    showPositiveFeedback(i === 3 ? 'Bloom twist! 🦋' : 'Perfect twist! +80 🌀');
                    spawnRewards(80, { start: { x: innerWidth / 2, y: innerHeight * 0.4 }, target: scorePanel.getPosition() });
                } else {
                    S.slowTimer = 1.15;
                    S.dizzy = Math.max(S.dizzy, 0.8);
                    AudioBox.bonk();
                    toast('Bonk! The season changed anyway 😵‍💫', 1.6);
                    showNeutralFeedback('Bonk! 😵‍💫');
                }
                if (i === 3) endGame(true);
                else transformTo(i + 1, perfect);
            }
        }
    }

    if (S.mode === 'ended') {
        S.endTimer += dt;
        if (S.won && S.endTimer < 2.6 && Math.random() < dt * 7) burst(S.playerX + (Math.random() * 6 - 3), 3.4, -2 - Math.random() * 4, 22, 1.1);
        S.playerY = Math.max(0, S.playerY);
    }

    /* player motion */
    S.playerX = lerp(S.playerX, S.targetX, 1 - Math.pow(0.0001, dt));
    if (S.playerY > 0 || S.vy > 0) {
        S.vy -= 21 * dt;
        S.playerY += S.vy * dt;
        if (S.playerY <= 0) { S.playerY = 0; S.vy = 0; burst(S.playerX, 0.35, 0, 7, 0.4); }
    }
    const bob = S.mode === 'cover' ? Math.sin(S.time * 2.2) * 0.16 + 0.55 : Math.abs(Math.sin(S.time * 7)) * 0.07;
    player.setLocalPosition(S.playerX, 0.95 + S.playerY + bob, 0);
    S.spin += dt * (300 + S.spinBoost);
    S.spinBoost = Math.max(0, S.spinBoost - dt * 620);
    bodySpin.setLocalEulerAngles(0, S.spin, 0);
    const lean = clamp((S.targetX - S.playerX) * -7, -20, 20);
    let wobble = Math.sin(S.time * 5.2) * 3;
    if (S.dizzy > 0) { S.dizzy -= dt; wobble += Math.sin(S.time * 26) * 15; }
    player.setLocalEulerAngles(S.playerY > 0 ? Math.sin(S.time * 9) * 7 : 0, 0, lean + wobble);
    const squash = S.playerY > 0 ? 1.05 : 1 + Math.sin(S.time * 7) * 0.03;
    player.setLocalScale(2 - squash > 0 ? 1 : 1, squash, 1);
    if (wings.enabled) wings.setLocalEulerAngles(0, Math.sin(S.time * 10) * 9, 0);
    face.setLocalPosition(0, 0.18 + Math.sin(S.time * 3.1) * 0.03, 0.8);
    player.enabled = !(S.invuln > 0 && Math.floor(S.time * 14) % 2 === 0 && S.mode === 'playing');

    /* world scroll */
    for (const seg of segments) {
        let start = seg.k * SEG_LEN;
        if (start + SEG_LEN < S.distance - 12) { seg.k += SEG_COUNT; start = seg.k * SEG_LEN; }
        seg.e.setLocalPosition(0, 0, -(start - S.distance));
        seg.e.enabled = start - S.distance < 118;
    }
    for (const gate of gates) {
        const z = -(gate.d - S.distance);
        gate.e.setLocalPosition(0, 0, z);
        gate.e.enabled = z > -112 && z < 9;
    }
    for (const item of items) {
        const dz = item.d - S.distance;
        const visible = !item.taken && dz > -7 && dz < 96;
        item.e.enabled = visible;
        if (!visible) continue;
        const bobY = item.kind === 'obstacle' ? 0 : item.y + Math.sin(S.time * 3.4 + item.d) * 0.13;
        item.e.setLocalPosition(item.x, bobY, -dz);
        if (item.kind !== 'obstacle') item.e.setLocalEulerAngles(0, S.time * 160 + item.spin * 57, 0);
        if (S.mode === 'playing' && Math.abs(dz) < 1.05 && Math.abs(item.x - S.playerX) < 1.12) {
            if (item.kind === 'star' && S.playerY < 2.3) {
                item.taken = true; item.e.enabled = false;
                S.stars++; S.combo++; S.comboTimer = 2.4;
                addScore(5);
                AudioBox.collect(S.combo);
                burst(item.x, 1.25, 0, 9, 0.55);
                if (S.combo === 6) { addScore(25); showPositiveFeedback('Star streak! +25 ⭐'); }
            } else if (item.kind === 'heart' && S.playerY < 2.3) {
                item.taken = true; item.e.enabled = false;
                if (S.hearts < 3) { S.hearts++; setHearts(); toast('Heart restored! ♥', 1.3); }
                else { addScore(40); toast('Full hearts! +40 ♥', 1.3); }
                AudioBox.heart();
                burst(item.x, 1.4, 0, 16, 0.8);
            } else if (item.kind === 'obstacle' && S.playerY < 0.85 && S.invuln <= 0) {
                S.hearts--; setHearts();
                S.invuln = 1.6; S.slowTimer = 1.1; S.dizzy = 1.1; S.combo = 0;
                AudioBox.bonk();
                burst(S.playerX, 1.2, 0, 14, 0.8);
                if (navigator.vibrate) navigator.vibrate(60);
                if (S.hearts <= 0) endGame(false);
                else { toast('Ouch! ' + S.hearts + (S.hearts === 1 ? ' heart' : ' hearts') + ' left 💫', 1.4); showNeutralFeedback('Ouch! 💫'); }
            }
        }
    }

    /* ambience */
    for (const c of clouds) {
        const p = c.e.getLocalPosition();
        let x = p.x + c.speed * dt;
        if (x > 42) x = -42;
        c.e.setLocalPosition(x, p.y, p.z);
    }
    for (const f of flakes) {
        const p = f.e.getLocalPosition();
        let y = p.y - f.speed * dt;
        let z = p.z + (S.mode === 'playing' ? dt * 3.2 : dt * 0.4);
        if (y < 0.1 || z > 6) { y = 9 + Math.random() * 3; z = -46 + Math.random() * 8; }
        f.e.setLocalPosition(p.x + Math.sin(S.time * 1.7 + f.sway) * dt * 0.7, y, z);
        f.e.setLocalEulerAngles(S.time * 70 + f.sway * 40, 0, S.time * 50);
    }
    for (const c of confetti) {
        if (c.life <= 0) continue;
        c.life -= dt;
        if (c.life <= 0) { c.e.enabled = false; continue; }
        const p = c.e.getLocalPosition();
        c.vy -= 8.5 * dt;
        c.e.setLocalPosition(p.x + c.vx * dt, Math.max(0.12, p.y + c.vy * dt), p.z + c.vz * dt);
        const r = c.e.getLocalEulerAngles();
        c.e.setLocalEulerAngles(r.x + c.rx * dt, 0, r.z + c.rz * dt);
    }
    if (S.mode === 'cover' && Math.random() < dt * 1.6) burst(Math.random() * 7 - 3.5, 3 + Math.random() * 2, -3, 18, 0.9);
    if (S.mode === 'playing' && S.playerY > 0.25 && Math.random() < dt * 22) burst(S.playerX, 0.5 + S.playerY, 0.4, 1, 0.25);

    /* camera + HUD */
    const camX = S.playerX * 0.42;
    camera.setPosition(camX, 6.4 + S.playerY * 0.22, 10.2);
    camera.lookAt(S.playerX * 0.72, 1.35, -9);
    fillEl.style.width = clamp(S.distance / TOTAL * 100, 0, 100) + '%';
    if (tutorialFinger) tutorialFinger.setPosition(innerWidth / 2 + Math.sin(S.time * 2.4) * innerWidth * 0.16, innerHeight * 0.74);

    if (!ready) { ready = true; loadingDone(); }
});

setHearts();
scorePanel.setValue(0);
app.start(); } boot();
