// Maple Chase lidar viewer. Ground: a coarse 2 m model of the whole property, swapped tile by tile
// for the full 35 cm lidar (heights and shading) near the camera. Tree tops float above it.
{
const $ = id => document.getElementById(id);
// installing as an app: keep Chrome's install window for the button in the info card; the service worker keeps the map usable without signal
window.installAsk = null; addEventListener("beforeinstallprompt", e => { window.installAsk = e; }); addEventListener("appinstalled", () => { window.installAsk = null; });
if ("serviceWorker" in navigator && location.hostname.endsWith("github.io")) navigator.serviceWorker.register("sw.js").catch(() => {});
// the page itself never zooms: Safari ignores the page's own zoom limit, so its pinch events are stopped here, on the buttons and cards as well as the map.
// If the page is zoomed anyway (an old visit restored that way), rewriting the limit brings it back to normal size.
for (const ev of ["gesturestart", "gesturechange", "gestureend"]) document.addEventListener(ev, e => e.preventDefault(), { passive: false });
document.addEventListener("touchmove", e => { if (e.touches.length > 1 && e.cancelable) e.preventDefault(); }, { passive: false });
document.addEventListener("dblclick", e => e.preventDefault());
{ const vv = window.visualViewport, vp = document.querySelector("meta[name=viewport]"), full = vp.content; let t = 0;
  const unzoom = () => { clearTimeout(t); t = setTimeout(() => { if (vv.scale < 1.02) return; vp.content = full.replace("initial-scale=1,", "initial-scale=1,minimum-scale=1,"); setTimeout(() => { vp.content = full; scrollTo(0, 0); }, 60); }, 250); };
  if (vv) { vv.addEventListener("resize", unzoom); unzoom(); } }
const REQUEST_URL = "https://script.google.com/macros/s/AKfycbxGYSQWiOKLNfcAJwu_4UWcBZuxQH77hIMkjDcryzkegN8lJ3Q68OldT7rR26ulaWS8QQ/exec";  // where requests are saved: the web app address of requests/Code.gs. While it is empty the request button is left out
const TEX_W = 2240, TEX_H = 4096, CELL = 0.35;
const PLACES = [];
// settings: a first visit starts from these defaults (summer photo, every trail, the property line, no place names, hills
// at their true height, trees off, weather off). Every change after that is saved in this browser and comes back on the next visit.
const DEFAULTS = { ground: "u", exag: 1, treeOp: 0, trailOff: {},
  layers: { trails: true, possible: true, walls: false, streams: false, property: true, contours: false, pins: false, mine: true, buildings: true } };
let saved = {}; try { saved = JSON.parse(localStorage.getItem("mc-settings") || "{}") || {}; } catch (e) {}
try { for (const k of ["mc-layers", "mc-trails", "mc-open", "mc-ground"]) localStorage.removeItem(k); } catch (e) {}
const trailOff = { ...DEFAULTS.trailOff, ...(saved.trailOff || {}) };
const state = { exag: 1, treeOp: typeof saved.treeOp === "number" ? saved.treeOp : DEFAULTS.treeOp, scrubOp: typeof saved.scrubOp === "number" ? saved.scrubOp : saved.treeOp > 0 ? 1 : 0,
  layers: { ...DEFAULTS.layers, mask: true } };
for (const k in DEFAULTS.layers) if (saved.layers && typeof saved.layers[k] === "boolean") state.layers[k] = saved.layers[k];
const wantExag = typeof saved.exag === "number" && (saved.v >= 2 || saved.exag !== 1.5) ? saved.exag : DEFAULTS.exag;  // 1.5 was the default before v 2
// the weather is drawn only once someone turns it on under Map; a ?weather= sample link always draws it, without changing the saved choice
const sampleLink = /[?&]weather=/.test(location.search), settings = { ground: saved.ground || DEFAULTS.ground, weather: saved.showWeather === true || sampleLink };
function saveSettings() { try { localStorage.setItem("mc-settings", JSON.stringify({ v: 2, ground: settings.ground, showWeather: sampleLink ? saved.showWeather === true : settings.weather, exag: state.exag, treeOp: state.treeOp, scrubOp: state.scrubOp,
  trailOff, layers: Object.fromEntries(Object.keys(DEFAULTS.layers).map(k => [k, state.layers[k]])) })); } catch (e) {} }

// uncompressed sizes of the first files, so the loading bar can count them; the weights below are each file's share of the total
const FILE_BYTES = { "map.json": 137423, "height_2m.png": 787902, "lidar.jpg": 2190242, "layers.json": 998925, "tiles.json": 7098, "buildings.json": 582571 };
async function fetchProgress(url, weight, done) {
  const r = await fetch(url, { cache: "no-cache" }); if (!r.ok) throw new Error(url + " " + r.status);
  // the server may send a file compressed, so its content-length can be far below the bytes received: count against the file's own size instead
  const size = FILE_BYTES[url] || +r.headers.get("content-length") || 1, rd = r.body.getReader(), parts = []; let got = 0;
  for (;;) { const { value, done: d } = await rd.read(); if (d) break; parts.push(value); got += value.length; done(url, Math.min(1, got / size), weight); }
  done(url, 1, weight); return new Blob(parts);
}
const prog = {}; function onProg(u, f, w) { prog[u] = f * w; const s = Math.min(1, Object.values(prog).reduce((a, b) => a + b, 0)); $("bar").firstChild.style.width = Math.round(s * 100) + "%"; $("lt").textContent = Math.round(s * 100) + "% received"; }
// lossless PNG: red and green hold a 16-bit value (heights in cm), blue a byte
async function pixels(blob) {
  const bm = await createImageBitmap(blob, { colorSpaceConversion: "none", premultiplyAlpha: "none" });
  const c = document.createElement("canvas"); c.width = bm.width; c.height = bm.height;
  const x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(bm, 0, 0);
  return { w: bm.width, h: bm.height, d: x.getImageData(0, 0, bm.width, bm.height).data };
}
const get = async u => (await fetch(u)).blob();

async function main() {
  const [mapBlob, hBlob, imgBlob, layBlob, tilesBlob, bldBlob] = await Promise.all([fetchProgress("map.json", 0.03, onProg), fetchProgress("height_2m.png", 0.17, onProg),
    fetchProgress("lidar.jpg", 0.47, onProg), fetchProgress("layers.json", 0.21, onProg), fetchProgress("tiles.json", 0.0, onProg), fetchProgress("buildings.json", 0.12, onProg)]);
  const map = JSON.parse(await mapBlob.text()), extra = JSON.parse(await layBlob.text()), TL = JSON.parse(await tilesBlob.text()), buildings = JSON.parse(await bldBlob.text());
  const img = await createImageBitmap(imgBlob);
  const glb = f => fetch(f, { cache: "no-cache" }).then(r => r.ok ? r.arrayBuffer() : null).catch(() => null);
  const houseGlb = glb("house.glb?v=4"), yardGlb = glb("yard.glb"), barnGlb = glb("barn.glb"), cabinGlb = glb("cabin.glb?v=2");
  // ground picture: the lidar shading, the NAIP summer photo (10 August 2025, 30 cm), the NAIP fall photo (6 November 2021, 60 cm)
  // or the 2024 leaf-off photo (30 cm, flown in early spring before the leaves), all cut to the same 35 cm tiles
  const GROUND = { lidar: ["lidar.jpg", "t"], w: ["photo_w.jpg", "w"], s: ["photo_s.jpg", "s"], u: ["photo_u.jpg", "u"] }, whole = { lidar: img };
  let ground = settings.ground in GROUND ? settings.ground : "lidar";
  async function wholeFor(g) { if (!whole[g]) whole[g] = await createImageBitmap(await get(GROUND[g][0])); return whole[g]; }
  if (ground !== "lidar") { try { await wholeFor(ground); } catch (e) { ground = "lidar"; } }
  const W = map.width_m, Hm = map.height_m, [nx, ny] = map.grid, st = map.step_m, TM = TL.tile_m, TP = TL.tile_px;
  const hp = await pixels(hBlob), H16 = new Uint16Array(nx * ny);
  for (let k = 0; k < nx * ny; k++) H16[k] = hp.d[k * 4] * 256 + hp.d[k * 4 + 1];
  // bare-earth height in metres at (x east, n south of the north edge), bilinear on the 2 m grid
  function gAt(x, n) {
    const fi = Math.min(nx - 1.001, Math.max(0, x / st)), fj = Math.min(ny - 1.001, Math.max(0, n / st)), i = fi | 0, j = fj | 0, a = fi - i, b = fj - j, k = j * nx + i;
    return ((H16[k] * (1 - a) + H16[k + 1] * a) * (1 - b) + (H16[k + nx] * (1 - a) + H16[k + nx + 1] * a) * b) / 100;
  }

  const renderer = new THREE.WebGLRenderer({ canvas: $("c"), antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.outputEncoding = THREE.sRGBEncoding;
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x101314);
  const camera = new THREE.PerspectiveCamera(45, 1, 0.5, 20000);
  const hemi = new THREE.HemisphereLight(0xffffff, 0x404040, 0.75); scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, 0.5); sun.position.set(-1, 1.2, -1); scene.add(sun);
  // ---- weather (weather.js has the readings; wxApply below turns them into these) ----
  // snowUp: metres of snow lying on the ground picture, 0 when there is none, the weather is switched off or the lidar picture is chosen
  let snowUp = 0; const wxU = { uTime: { value: 0 }, uShade: { value: 0 }, uDull: { value: 0 }, uTint: { value: new THREE.Color(1, 1, 1) }, uFresh: { value: 0 }, uBare: { value: 0 }, uFog: { value: 0 }, uFogC: { value: new THREE.Color(0.8, 0.84, 0.87) } };
  scene.fog = new THREE.FogExp2(0xd0d6da, 0);  // always there, so switching fog on never rebuilds the materials
  const NOISE = `float wxH(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
    float wxN(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(wxH(i), wxH(i + vec2(1.0, 0.0)), f.x), mix(wxH(i + vec2(0.0, 1.0)), wxH(i + vec2(1.0, 1.0)), f.x), f.y); }
    float wxF(vec2 p) { return 0.5 * wxN(p) + 0.25 * wxN(p * 2.03 + 17.0) + 0.125 * wxN(p * 4.1 + 5.0) + 0.0625 * wxN(p * 8.3 + 9.0); }
    float wxCloud(vec2 p, float t) { return smoothstep(0.44, 0.58, wxF(p / 330.0 + t * vec2(0.012, 0.005))); }
`;
  // cloud shadows sliding over the land on a partly cloudy day
  function weathered(mat) { mat.onBeforeCompile = sh => { sh.uniforms.uTime = wxU.uTime; sh.uniforms.uShade = wxU.uShade; sh.uniforms.uDull = wxU.uDull;
      sh.vertexShader = "varying vec2 vWx;\n" + sh.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\n vWx = position.xz;");
      sh.fragmentShader = "uniform float uTime, uShade, uDull; varying vec2 vWx;\n" + NOISE + sh.fragmentShader.replace("#include <map_fragment>", "#include <map_fragment>\n if (uShade > 0.0) diffuseColor.rgb *= 1.0 - uShade * wxCloud(vWx, uTime);\n diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1))), uDull);"); }; return mat; }
  const aniso = renderer.capabilities.getMaxAnisotropy();
  const P = (x, n, z) => [x - W / 2, z, n - Hm / 2];  // map metres to scene: x east, y up, z south

  let dirty = true;  // something changed, so draw a frame
  const roofSnow = { value: 0 };  // new snow on the roofs, 0 to 1
  const stake = new THREE.Group(); scene.add(stake); stake.visible = false; const STAKE = { x: 323, y: 748 }; let stakeTop = 0;
  // ---- map drawing, shared by the whole-property texture and each 35 cm tile ----
  const col = name => map.colours[name] || (/driveway/i.test(name) ? "#3c3c3c" : "#e6007e");
  const L = map.lines, isPossible = t => t.name === "possible trail", MM = 6;  // canvas pixels per print millimetre on the whole-property texture (the print widths, scaled up to read on a screen)
  let slim = 1;  // trails are drawn a third as wide while you walk one, so the ground shows
  function paint(g, w, h, ox, on, sx, sy, base, k, snow) {
    const X = x => (x - ox) * sx, Y = y => (Hm - y - on) * sy;
    g.setLineDash([]); g.drawImage(base, 0, 0, w, h);
    if (snow) {  // the green goes out of the picture first, then the snow lies over it; trails and lines are drawn on top as always
      g.globalCompositeOperation = "color"; g.globalAlpha = Math.min(0.85, snowUp * 8); g.fillStyle = "#8b8781"; g.fillRect(0, 0, w, h); g.globalAlpha = 1; g.globalCompositeOperation = "source-over";
      g.imageSmoothingEnabled = true; g.imageSmoothingQuality = "high"; g.drawImage(snow, 0.5, 0.5, snow.width - 1, snow.height - 1, 0, 0, w, h); }
    const lay = state.layers;
    if (lay.contours) for (const idx of [false, true]) {  // 5 ft lines, then 20 ft index lines, in the print map's brown
      g.strokeStyle = idx ? "rgba(110,70,35,.6)" : "rgba(110,70,35,.36)"; g.lineWidth = (idx ? 0.32 : 0.15) * MM * k; g.lineJoin = "round"; g.beginPath();
      for (const c of extra.contours) if (c.i === idx) { const p = c.p; g.moveTo(X(p[0]), Y(p[1])); for (let q = 2; q < p.length; q += 2) g.lineTo(X(p[q]), Y(p[q + 1])); }
      g.stroke();
    }
    if (lay.mask) {  // shade everything but the land owned now (layers.json; the red lines in map.json are the full outline and the border across it): neutral charcoal at 32 %
      g.beginPath(); g.rect(0, 0, w, h);
      for (const poly of extra.property) for (const ring of poly) ring.forEach(([x, y], q) => q ? g.lineTo(X(x), Y(y)) : g.moveTo(X(x), Y(y)));
      g.fillStyle = "rgba(22,22,24,.32)"; g.fill("evenodd");
    }
    // line styles from the final print map (16 Dec), widths and dashes in millimetres (MM pixels each at k = 1)
    const line = (list, colour, mm, dash, cap = "round", off = 0) => { if (!list.length) return;
      g.lineWidth = mm * MM * k; g.setLineDash((dash || []).map(d => d * MM * k)); g.lineDashOffset = off * MM * k; g.lineJoin = "round"; g.lineCap = cap; g.strokeStyle = colour;
      g.beginPath(); for (const it of list) it.pts.forEach(([x, y], q) => q ? g.lineTo(X(x), Y(y)) : g.moveTo(X(x), Y(y))); g.stroke(); g.lineDashOffset = 0; };
    // bottom to top as printed: property band, streams, stone walls, driveway, possible trails, trails
    if (lay.property) { line(L.property_line, "rgba(150,30,30,.59)", 1.5, null, "butt"); line(L.property_line, "rgb(120,20,20)", 0.22, null, "butt"); }
    if (lay.streams) line(L.streams, "rgb(30,95,185)", 0.58, null, "round");
    // stone walls: short pale dashes with open gaps and a faint dark edge, so the wall's own relief and the photo show between and around them
    if (lay.walls && snow) { line(L.stone_walls, "rgba(250,250,250,.7)", 0.62, [1.4, 1.6], "butt"); line(L.stone_walls, "rgb(74,68,62)", 0.36, [1.4, 1.6], "butt"); }  // dark on snow
    else if (lay.walls) { line(L.stone_walls, "rgba(20,18,16,.32)", 0.5, [1.4, 1.6], "butt"); line(L.stone_walls, "rgba(240,236,226,.85)", 0.3, [1.4, 1.6], "butt"); }
    const drive = t => /driveway/i.test(t.name);
    if (lay.trails) line(L.trails.filter(drive), "rgba(60,60,60,.7)", 0.45, [1.6, 0.8], "butt");
    if (lay.possible) { const pt = L.trails.filter(isPossible);  // faint lilac dots, each with a thin dark ring
      line(pt, "rgba(38,26,52,.67)", 0.82, [0.01, 1.15], "round"); line(pt, "rgb(214,182,255)", 0.52, [0.01, 1.15], "round"); }
    if (lay.trails) { const on = L.trails.filter(t => !isPossible(t) && !drive(t) && !trailOff[t.name] && !(t.name.includes("+") && trailOff[t.name.split(" + ")[1]]));
      // every edge first, then every colour, so nothing stacks where trails meet: a hairline dark edge on each blaze-colour dash
      for (const t of on) line([t], "rgb(58,50,40)", 0.98 * slim, t.name.includes("+") ? null : [3, 1.2], "butt");
      for (const t of on) { if (t.name.includes("+")) { const [a, b2] = t.name.split(" + ");  // shared stretch: the two trails' colours take turns
          line([t], col(a), 0.78 * slim, [3, 3], "butt"); line([t], col(b2), 0.78 * slim, [3, 3], "butt", 3); }
        else line([t], col(t.name), 0.78 * slim, [3, 1.2], "butt"); } }
  }

  // ---- coarse ground, one mesh per tile, sharing one whole-property texture ----
  const cv = document.createElement("canvas"); cv.width = TEX_W; cv.height = TEX_H; const cg = cv.getContext("2d");
  const ctex = new THREE.CanvasTexture(cv); ctex.anisotropy = aniso; ctex.encoding = THREE.sRGBEncoding;
  const cmat = weathered(new THREE.MeshLambertMaterial({ map: ctex }));
  const groundGroup = new THREE.Group(); scene.add(groundGroup);
  const tiles = TL.tiles.map(t => {
    const x0 = t.c * TM, n0 = t.r * TM, i0 = Math.floor(x0 / st), i1 = Math.min(nx - 1, Math.ceil(Math.min(W, x0 + TM) / st));
    const j0 = Math.floor(n0 / st), j1 = Math.min(ny - 1, Math.ceil(Math.min(Hm, n0 + TM) / st)), w = i1 - i0 + 1, h = j1 - j0 + 1;
    const pos = new Float32Array(w * h * 3), uv = new Float32Array(w * h * 2), ids = new Uint32Array(w * h), idx = [];
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const q = j * w + i, x = (i0 + i) * st, n = (j0 + j) * st, p = P(x, n, 0);
      pos[q * 3] = p[0]; pos[q * 3 + 2] = p[2]; uv[q * 2] = x / W; uv[q * 2 + 1] = 1 - n / Hm; ids[q] = (j0 + j) * nx + i0 + i; }
    for (let j = 0; j < h - 1; j++) for (let i = 0; i < w - 1; i++) { const a = j * w + i, b = a + 1, c = a + w, d = c + 1; idx.push(a, c, b, b, c, d); }
    const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(pos, 3)); geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2)); geo.setIndex(idx);
    const mesh = new THREE.Mesh(geo, cmat); groundGroup.add(mesh);
    return { ...t, x0, n0, coarse: mesh, ids, fine: null, loading: false };
  });
  function coarseHeights() { for (const t of tiles) { const p = t.coarse.geometry.attributes.position; for (let q = 0; q < t.ids.length; q++) p.array[q * 3 + 1] = H16[t.ids[q]] / 100 * state.exag + snowUp;
    p.needsUpdate = true; t.coarse.geometry.computeVertexNormals(); t.coarse.geometry.computeBoundingSphere(); } }

  // ---- snow on the ground ----
  // The land is raised by the real depth, and small hollows fill in, so low walls and ruts go under as it deepens. The picture of the
  // snow is made here from the ground's own shape: patchy under 3 inches, thinner over woods (treecover.png), with a soft fixed shading
  // so the relief still shows on white. Depth is one figure for the whole map; the patches are for looks.
  let woods = null, woodsAsk = null; const loadWoods = () => woodsAsk = woodsAsk || get("treecover.png").then(createImageBitmap).then(bm => { const c = document.createElement("canvas"); c.width = nx; c.height = ny; const g = c.getContext("2d", { willReadFrequently: true });
    g.imageSmoothingQuality = "high"; g.drawImage(bm, 0, 0, nx, ny); const d = g.getImageData(0, 0, nx, ny).data, o = new Float32Array(nx * ny); for (let q = 0; q < o.length; q++) o[q] = Math.min(1, d[q * 4 + 3] / 100); woods = o; }).catch(() => {});
  const hash2 = (i, j) => { let h = Math.imul(i, 374761393) + Math.imul(j, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
  const noise2 = (x, y) => { const i = Math.floor(x), j = Math.floor(y); let a = x - i, b = y - j; a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b); return (hash2(i, j) * (1 - a) + hash2(i + 1, j) * a) * (1 - b) + (hash2(i, j + 1) * (1 - a) + hash2(i + 1, j + 1) * a) * b; };
  function snowSurface(hz, w, h, cell) {  // the top of the snow above bare earth, before the depth itself is added
    const R = Math.min(5, Math.round(snowUp * 2 / cell)); if (R < 1) return hz; const mix = snowUp / (snowUp + 0.35), a = new Float32Array(w * h), o = new Float32Array(w * h);
    for (let j = 0; j < h; j++) { const J = j * w; for (let i = 0; i < w; i++) { let s = 0, n = 0; for (let k = -R; k <= R; k++) { const q = i + k; if (q >= 0 && q < w) { s += hz[J + q]; n++; } } a[J + i] = s / n; } }
    for (let i = 0; i < w; i++) for (let j = 0; j < h; j++) { let s = 0, n = 0; for (let k = -R; k <= R; k++) { const q = j + k; if (q >= 0 && q < h) { s += a[q * w + i]; n++; } } const z = hz[j * w + i]; o[j * w + i] = Math.max(z - snowUp * 0.75, z + (s / n - z) * mix); }
    return o; }
  function snowPicture(c, sz, w, h, cell, x0, n0) {
    c.width = w; c.height = h; const g = c.getContext("2d"), id = g.createImageData(w, h), d = id.data, inch = snowUp * 39.37, thin = Math.min(1, inch / 3), S = 1.15 / (2 * cell);
    for (let j = 0; j < h; j++) { const u = Math.max(0, j - 1) * w, v = Math.min(h - 1, j + 1) * w; for (let i = 0; i < w; i++) { const q = j * w + i, l = Math.max(0, i - 1), m = Math.min(w - 1, i + 1), dx = (sz[j * w + m] - sz[j * w + l]) * S, dn = (sz[v + i] - sz[u + i]) * S;
      const lit = (dx * 0.54 + dn * 0.54 + 0.65) / Math.sqrt(1 + dx * dx + dn * dn), f = Math.max(0, Math.min(1, (lit - 0.05) / 0.72));  // light from the north-west, like the lidar picture
      const x = x0 + i * cell, n = n0 + j * cell; let a = 0.95;
      if (thin < 1) { const p = 0.6 * noise2(x / 7, n / 7) + 0.4 * noise2(x / 1.9, n / 1.9), t = Math.max(0, Math.min(1, (thin * 1.25 - p + 0.16) / 0.32)); a *= t * t * (3 - 2 * t); }
      if (woods) a *= 1 - 0.24 * woods[Math.min(ny - 1, Math.round(n / st)) * nx + Math.min(nx - 1, Math.round(x / st))];
      const k = q * 4; d[k] = 146 + 108 * f; d[k + 1] = 164 + 91 * f; d[k + 2] = 194 + 61 * f; d[k + 3] = 255 * a; } }
    g.putImageData(id, 0, 0); return c; }
  const wholeSnow = document.createElement("canvas");
  function snowWhole() { const hz = new Float32Array(nx * ny); for (let q = 0; q < hz.length; q++) hz[q] = H16[q] / 100; snowPicture(wholeSnow, hz, nx, ny, st, 0, 0); }

  // ---- 35 cm tiles near the camera ----
  const sharedIndex = {};
  function gridIndex(w, h) { const key = w + "x" + h; if (sharedIndex[key]) return sharedIndex[key];
    const idx = new Uint32Array((w - 1) * (h - 1) * 6); let m = 0;
    for (let j = 0; j < h - 1; j++) for (let i = 0; i < w - 1; i++) { const a = j * w + i, b = a + 1, c = a + w, d = c + 1; idx[m++] = a; idx[m++] = c; idx[m++] = b; idx[m++] = b; idx[m++] = c; idx[m++] = d; }
    return (sharedIndex[key] = new THREE.BufferAttribute(idx, 1)); }
  async function loadFine(t) {
    t.loading = true; const mode = ground;
    const [hb, tb] = await Promise.all([get(`tiles/h_${t.c}_${t.r}.png`), get(`tiles/${GROUND[mode][1]}_${t.c}_${t.r}.jpg${mode === "lidar" ? "?v=2" : ""}`)]);
    const px = await pixels(hb), base = await createImageBitmap(tb), [w, h] = t.n;
    const hz = new Float32Array(w * h); for (let q = 0; q < w * h; q++) hz[q] = (px.d[q * 4] * 256 + px.d[q * 4 + 1]) / 100;
    // skirt: one extra ring of vertices hanging 2 m down hides cracks against the coarse tiles beside it
    const border = []; for (let i = 0; i < w; i++) border.push(i); for (let j = 1; j < h; j++) border.push(j * w + w - 1);
    for (let i = w - 2; i >= 0; i--) border.push((h - 1) * w + i); for (let j = h - 2; j > 0; j--) border.push(j * w);
    const nv = w * h + border.length, pos = new Float32Array(nv * 3), uv = new Float32Array(nv * 2);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const q = j * w + i, x = t.gx[0] + i * CELL, n = t.gy[0] + j * CELL, p = P(x, n, 0);
      pos[q * 3] = p[0]; pos[q * 3 + 2] = p[2]; uv[q * 2] = (x - t.x0) / TM; uv[q * 2 + 1] = 1 - (n - t.n0) / TM; }
    border.forEach((q, s) => { const v = w * h + s; pos.set(pos.subarray(q * 3, q * 3 + 3), v * 3); uv.set(uv.subarray(q * 2, q * 2 + 2), v * 2); });
    const main = gridIndex(w, h).array, sk = [];
    for (let s = 0; s < border.length; s++) { const a = border[s], b = border[(s + 1) % border.length], c = w * h + s, d = w * h + (s + 1) % border.length; sk.push(a, b, c, b, d, c); }
    const idx = new Uint32Array(main.length + sk.length); idx.set(main); idx.set(sk, main.length);
    const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(pos, 3)); geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2)); geo.setIndex(new THREE.BufferAttribute(idx, 1));
    const c = document.createElement("canvas"); c.width = c.height = TP;
    const tex = new THREE.CanvasTexture(c); tex.anisotropy = aniso; tex.encoding = THREE.sRGBEncoding;
    const mat = weathered(new THREE.MeshLambertMaterial({ map: tex, side: THREE.DoubleSide }));
    t.fine = { mesh: new THREE.Mesh(geo, mat), hz, border, w, h, c, tex, base, mode };
    fineHeights(t); paintTile(t);
    groundGroup.add(t.fine.mesh); t.coarse.visible = false; t.loading = false;
  }
  function fineHeights(t) { const f = t.fine, p = f.mesh.geometry.attributes.position.array, e = state.exag;
    if (f.up !== snowUp) { f.up = snowUp; f.sz = snowUp ? snowSurface(f.hz, f.w, f.h, CELL) : f.hz; f.snow = snowUp ? snowPicture(f.snow || document.createElement("canvas"), f.sz, f.w, f.h, CELL, t.gx[0], t.gy[0]) : null; }
    for (let q = 0; q < f.w * f.h; q++) p[q * 3 + 1] = f.sz[q] * e + snowUp;
    f.border.forEach((q, s) => p[(f.w * f.h + s) * 3 + 1] = f.sz[q] * e + snowUp - 2);
    const geo = f.mesh.geometry; geo.attributes.position.needsUpdate = true;
    // normals straight from the height grid (much quicker than walking every triangle)
    let na = geo.attributes.normal; if (!na) { na = new THREE.BufferAttribute(new Float32Array(p.length), 3); geo.setAttribute("normal", na); }
    const nn = na.array, w = f.w, h = f.h, hz = f.sz;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const q = j * w + i;
      const dx = (hz[j * w + Math.min(w - 1, i + 1)] - hz[j * w + Math.max(0, i - 1)]) * e, dz = (hz[Math.min(h - 1, j + 1) * w + i] - hz[Math.max(0, j - 1) * w + i]) * e;
      const sx = (Math.min(w - 1, i + 1) - Math.max(0, i - 1)) * CELL, sz = (Math.min(h - 1, j + 1) - Math.max(0, j - 1)) * CELL;
      let nx = -dx / sx, ny = 1, nz = -dz / sz; const L = Math.hypot(nx, ny, nz); nn[q * 3] = nx / L; nn[q * 3 + 1] = ny / L; nn[q * 3 + 2] = nz / L; }
    f.border.forEach((q, s) => nn.set(nn.subarray(q * 3, q * 3 + 3), (w * h + s) * 3));
    na.needsUpdate = true; geo.computeBoundingSphere(); }
  function paintTile(t) { const f = t.fine, s = TP / TM; paint(f.c.getContext("2d"), TP, TP, t.x0, t.n0, s, s, f.base, 1.4, f.snow); f.tex.needsUpdate = true; }
  function dropFine(t) { const f = t.fine; groundGroup.remove(f.mesh); f.mesh.geometry.dispose(); f.mesh.material.dispose(); f.tex.dispose(); t.fine = null; t.coarse.visible = true; }
  // a tile drawn for another ground picture fetches the one now chosen
  async function refreshTile(t) { const f = t.fine, mode = ground; f.refreshing = true;
    try { const bm = await createImageBitmap(await get(`tiles/${GROUND[mode][1]}_${t.c}_${t.r}.jpg${mode === "lidar" ? "?v=2" : ""}`)); if (t.fine === f) { f.base = bm; f.mode = mode; paintTile(t); } }
    finally { f.refreshing = false; } }
  const NEAR = 230, FAR = 320, MAXFINE = 6;
  function updateLOD() {
    const cp = camera.position, d = t => { const cx = t.x0 + TM / 2 - W / 2, cz = t.n0 + TM / 2 - Hm / 2, dx = Math.max(0, Math.abs(cp.x - cx) - TM / 2), dz = Math.max(0, Math.abs(cp.z - cz) - TM / 2);
      return Math.hypot(dx, dz, cp.y - gAt(t.x0 + TM / 2, t.n0 + TM / 2) * state.exag); };
    const ranked = tiles.map(t => [d(t), t]).sort((a, b) => a[0] - b[0]);
    ranked.forEach(([dist, t], i) => { if (t.fine && (dist > FAR || i >= MAXFINE + 2)) dropFine(t); });
    const want = ranked.filter(([dist], i) => dist < NEAR && i < MAXFINE).map(r => r[1]);
    for (const t of tiles) if (t.fine && t.fine.mode !== ground && !t.fine.refreshing) refreshTile(t).catch(() => {});
    const next = want.find(t => !t.fine && !t.loading); if (next) loadFine(next).catch(() => { next.loading = false; });
    const fine = tiles.filter(t => t.fine).length; trunkLook();
  }

  function repaint() {
    paint(cg, TEX_W, TEX_H, 0, 0, TEX_W / W, TEX_H / Hm, whole[ground] || img, 1, snowUp ? wholeSnow : null); ctex.needsUpdate = true;
    for (const t of tiles) if (t.fine) paintTile(t);
  }

  // ---- tree tops: a see-through surface above the ground (2023 first-return lidar, 1 m) ----
  // One load only: on a slow phone every slider step used to start its own load, each adding a tree layer the slider could no longer reach.
  const skyU = { uZen: { value: new THREE.Color(0.40, 0.60, 0.82) }, uHor: { value: new THREE.Color(0.83, 0.88, 0.90) }, uCloudC: { value: new THREE.Color(1, 1, 1) }, uSunD: { value: new THREE.Vector3(0, 1, 0) }, uSunA: { value: 0 }, uCover: { value: 0 }, uNight: { value: 0 }, uBelow: { value: 0 } };
  // a daylight sky when you are down near the ground, fading to the dark table the model sits on as you rise (full below 30 m, gone by 110 m)
  { const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    const u = { uInv: { value: new THREE.Matrix4() }, uT: { value: 0 }, uTime: wxU.uTime, ...skyU }, sky = new THREE.Mesh(geo, new THREE.ShaderMaterial({ uniforms: u, depthTest: false, depthWrite: false,
      vertexShader: `uniform mat4 uInv; varying vec3 vDir; void main() { gl_Position = vec4(position.xy, 0.5, 1.0); vDir = (uInv * vec4(position.xy, 1.0, 1.0)).xyz; }`,
      fragmentShader: `uniform float uT, uTime, uCover, uNight, uSunA, uBelow; uniform vec3 uZen, uHor, uCloudC, uSunD; varying vec3 vDir;
        ${NOISE}
        void main() { vec3 d = normalize(vDir); float h = d.y; vec3 c = mix(uHor, uZen, pow(clamp(h * 1.15, 0.0, 1.0), 0.6)); c *= 1.0 - uBelow * 0.5 * smoothstep(0.0, -0.75, h);
          if (uT > 0.0) {
            float a = max(0.0, dot(d, uSunD)); c += vec3(1.0, 0.86, 0.62) * uSunA * (0.9 * smoothstep(0.99955, 0.9998, a) + 0.35 * pow(a, 90.0) + 0.12 * pow(a, 8.0));
            if (h > 0.0) { vec2 q = d.xz / (h + 0.16);
              if (uNight > 0.0) { vec2 g = d.xz / (1.0 + h) * 90.0, i = floor(g), o = fract(g) - 0.5; float r = wxH(i); c += uNight * (1.0 - uCover) * step(0.93, r) * (0.35 + 9.0 * (r - 0.93)) * smoothstep(0.16, 0.02, length(o - 0.6 * (vec2(wxH(i + 7.0), wxH(i + 13.0)) - 0.5))) * smoothstep(0.02, 0.25, h); }
              float f = wxF(q * 1.4 + uTime * vec2(0.010, 0.004)) / 0.9375, k = smoothstep(0.72 - uCover * 0.62, 0.92 - uCover * 0.5, f) * smoothstep(0.0, 0.12, h) * min(1.0, uCover * 3.0);
              c = mix(c, uCloudC * (0.84 + 0.32 * wxF(q * 3.1 + 40.0)), k * 0.93); } }
          gl_FragColor = vec4(mix(vec3(0.0627, 0.0745, 0.0784), c, uT), 1.0); }` }));
    sky.frustumCulled = false; sky.renderOrder = -1000; const rot = new THREE.Matrix4();
    sky.onBeforeRender = (r, sc, cam) => { const q = cam.position, x = Math.min(W, Math.max(0, q.x + W / 2)), n = Math.min(Hm, Math.max(0, q.z + Hm / 2)), t = Math.min(1, Math.max(0, (110 - (q.y - gAt(x, n) * state.exag)) / 80));
      u.uT.value = Math.max(t * t * (3 - 2 * t), skyU.uBelow.value);  // with the weather on, its sky is behind the map at every height
      rot.extractRotation(cam.matrixWorld); u.uInv.value.multiplyMatrices(rot, cam.projectionMatrixInverse); sky.material.uniformsNeedUpdate = true; };
    scene.add(sky); }
  // ---- trees: stacked leafy disks ----
  // trees.bin (trees.py): 48 bytes a tree, cut out of the 2023 canopy height model (35 cm). Each tree is three disks (a hardwood), four
  // (an evergreen) or one (a bush), and each disk's outline is the crown's own outline at that height, in 9 directions. The highest
  // disk ends at the measured treetop. Hardwood disks are drawn as rounded domes and evergreen ones as drooping skirts; that
  // curve, the leafy edge and the trunks are for looks, since the lidar only gives the top of the canopy.
  // In the 179 m squares near the camera the disks carry the summer photo shaded by the canopy's relief (tiles/v_c_r.jpg).
  // Squares further off use one simpler shape a tree, with the same texture at 1 m (trees_1m.jpg).
  let veg = false, vegLoading = null, treeData = null, scrubData = null, nearMat = null, farMat = null, nearScrub = null, farScrub = null; const TREE_NEAR = 110, TREE_HIGH = 260, SIDES = 9;
  const treeU = { uE: { value: 1 }, uOp: { value: 1 }, leaf: { value: null }, twig: { value: null } }, scrubU = { uE: treeU.uE, uOp: { value: 1 }, leaf: treeU.leaf, twig: treeU.twig }, squares = new Map();
  function loadVeg() { if (!vegLoading) vegLoading = buildVeg().catch(err => { vegLoading = null; throw err; }); return vegLoading; }
  function leafTile() {  // a repeating picture of leaves with gaps between them
    const c = document.createElement("canvas"); c.width = c.height = 512; const x = c.getContext("2d"), r = rng(9);
    for (let q = 0; q < 1700; q++) { const s = 105 + r() * 150 | 0, px = r() * 512, py = r() * 512, a = r() * 6.3, L = 9 + r() * 10; x.fillStyle = `rgba(${s},${s},${s},${0.55 + 0.45 * r()})`;
      for (const ox of [-512, 0, 512]) for (const oy of [-512, 0, 512]) { if (px + ox < -30 || px + ox > 542 || py + oy < -30 || py + oy > 542) continue; x.beginPath(); x.ellipse(px + ox, py + oy, L, L * 0.5, a, 0, 7); x.fill(); } }
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; return t; }
  function twigTile() {  // a repeating picture of bare branches, growing upward, for the hardwoods and shrubs between November and early May
    const c = document.createElement("canvas"); c.width = c.height = 512; const x = c.getContext("2d"), r = rng(17); x.lineCap = "round";
    const limb = (px, py, a, L, w) => { const ex = px + Math.cos(a) * L, ey = py - Math.sin(a) * L; for (const ox of [-512, 0, 512]) for (const oy of [-512, 0, 512]) { x.beginPath(); x.moveTo(px + ox, py + oy); x.lineTo(ex + ox, ey + oy); x.lineWidth = w; x.stroke(); }
      if (w > 1.1) for (let q = 0; q < 3; q++) limb(px + (ex - px) * (0.45 + 0.27 * q), py + (ey - py) * (0.45 + 0.27 * q), a + (q === 2 ? 0.2 : 1) * (r() - 0.5) * 1.7, L * (0.5 + 0.25 * r()), w * 0.6); };
    for (let q = 0; q < 26; q++) { const v = 150 + r() * 105 | 0; x.strokeStyle = `rgb(${v},${v},${v})`; limb(r() * 512, r() * 512, Math.PI / 2 + (r() - 0.5) * 1.5, 70 + r() * 60, 5); }
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; return t; }
  function treeMat(near, U = treeU) {
    return new THREE.ShaderMaterial({ side: THREE.DoubleSide, uniforms: { ...U, ...wxU, tex: { value: null }, o0: { value: new THREE.Vector2() } },
      vertexShader: `attribute float gy; attribute vec4 info; attribute vec3 tint; uniform float uE; varying vec3 vP, vN, vC; varying vec4 vI;
        void main() { vP = position; vN = normal; vI = info; vC = pow(tint, vec3(2.2)); gl_Position = projectionMatrix * viewMatrix * vec4(position.x, position.y + gy * uE, position.z, 1.0); }`,
      fragmentShader: `uniform sampler2D tex, leaf, twig; uniform vec2 o0; uniform float uOp, uTime, uShade, uFresh, uBare, uFog; uniform vec3 uTint, uFogC; varying vec3 vP, vN, vC; varying vec4 vI;
        ${NOISE}
        void main() {
          // weather: vI.z is 0 for a hardwood, 0.5 for an evergreen, 1 for a shrub. uBare thins the leaves out of hardwoods and shrubs; uFresh lays new snow on what faces up
          float ever = vI.z > 0.25 && vI.z < 0.75 ? 1.0 : 0.0, bare = uBare * (1.0 - ever);
          if (gl_FragCoord.w > 0.7) discard;  // within 1.4 m of the eye
          vec3 n = normalize(gl_FrontFacing ? vN : -vN); float sun = max(0.0, dot(n, vec3(-0.46, 0.79, 0.40)));
          if (vI.w > 0.5) { float b = 0.75 + 0.25 * sin(atan(vN.z, vN.x) * 9.0 + sin(vP.y * 1.7) * 1.5) * sin(vP.y * 3.1 + vP.x); gl_FragColor = vec4(vC * b * (0.45 + 0.8 * sun), uOp); }
          else {
            vec4 tw = vec4(0.0);
            if (bare > 0.5) {  // branches thin out toward the edge of the crown. The fine screen pattern lets far-off crowns read as a haze of twigs you can see through
              vec3 ab = abs(vN); vec2 b = ab.y > 0.8 ? vP.xz : ab.x > ab.z ? vec2(vP.z, vP.y) : vec2(vP.x, vP.y); tw = texture2D(twig, b * 0.2 * (1.0 + step(0.75, vI.z)) + vI.y * vec2(0.37, 0.71));
              if (tw.a * (${near ? "1.35 - 0.55 * vI.x" : "2.1 - 0.7 * vI.x"}) < 0.12 + 0.8 * fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))))) discard; }
            ${near ? `vec3 an = abs(vN); vec2 q = an.y > 0.55 ? vP.xz : an.x > an.z ? vP.zy : vP.xy; vec4 l = texture2D(leaf, q * (0.4 + 0.7 * step(0.75, vI.z)) + vI.y * vec2(0.37, 0.71));
            if (l.a < 0.3 + 0.5 * smoothstep(0.45, 1.0, vI.x)  && bare < 0.5) discard; vec3 c = mix(pow(texture2D(tex, (vP.xz - o0) / ${TM.toFixed(1)}).rgb, vec3(2.2)), vC, 0.15) * (0.5 + 0.85 * l.r);` : `vec3 c = mix(pow(texture2D(tex, (vP.xz - o0) / vec2(1264.2, 2308.95)).rgb, vec3(2.2)), vC, 0.15) * 1.05;`}
            float s = (gl_FrontFacing ? 0.5 + 0.75 * sun : 0.42) * ${near ? "mix(0.58, 1.12, vI.y) * mix(0.82, 1.1, vI.x)" : "mix(1.15, 0.6, vI.x * vI.x)"}; 
            if (bare > 0.5) { c = vec3(0.235, 0.205, 0.18) * (0.35 + 0.9 * tw.r / max(tw.a, 0.2)); s = 0.75 + 0.35 * sun; }
            float white = uFresh * mix(0.45, 1.0, ever) * smoothstep(0.15, 0.75, n.y + 0.5 * (wxN(vP.xz * 2.3 + vP.y * 1.1) - 0.5)); c = mix(c, vec3(0.86, 0.90, 0.97), white * 0.9); gl_FragColor = vec4(c * s, uOp); }
          gl_FragColor.rgb *= uTint; if (uShade > 0.0) gl_FragColor.rgb *= 1.0 - uShade * wxCloud(vP.xz, uTime);
          if (uFog > 0.0) { float z = uFog / gl_FragCoord.w; gl_FragColor.rgb = mix(uFogC, gl_FragColor.rgb, exp(-z * z)); }
          #include <encodings_fragment>
        }` }); }
  // See-through trees: first every tree is drawn into the depth buffer only, then in colour with the slider's opacity. Each spot on
  // the screen is tinted once, by the nearest leaf, so the ground shows through evenly and nothing needs sorting.
  const ghosts = new Set();
  function ghost(mesh, op = "treeOp") { mesh.userData.op = op; const m = mesh.material.clone(); Object.assign(m.uniforms, mesh.material.uniforms); m.colorWrite = false; m.transparent = true; const d = new THREE.Mesh(mesh.geometry, m); d.renderOrder = 1; mesh.renderOrder = 2; mesh.add(d); mesh.userData.depth = d; ghosts.add(mesh); ghostLook(mesh); return mesh; }
  function ghostLook(mesh) { const g = state[mesh.userData.op] < 0.99; mesh.userData.depth.visible = g; if (mesh.material.transparent !== g) { mesh.material.transparent = g; mesh.material.needsUpdate = true; } }
  function treeMesh(list, near, x0, n0, scrub = false) {  // the trees at the given offsets in trees.bin, as one mesh
    const dv = treeData, P = [], G = [], I = [], C = [], X = [], bend = q => { const v = Math.sin(q * 127.1) * 43758.5453; return v - Math.floor(v); };
    let evg = 0; const v3_ = (x, y, z, g, a, b, w, c) => { P.push(x, y, z); G.push(g); I.push(a * 255, b * 255, evg, w * 255); C.push(c[0], c[1], c[2]); };
    const S = near ? SIDES : 5, HARD = near ? [[0.58, 0.68], [1, 0.02]] : [[0.6, 0.72], [1, 0.05]], EVER = near ? [[0.5, 0.5], [1, -0.04]] : [[1, 0]];
    // scrub: one small ragged dome a bush, where the raw lidar points stopped in brush (scrub.bin, scrub.py; 6 bytes: x, y x 25, height, radius x 50); a plain mound further off
    if (scrub) for (const o of list) { const x = scrubData.getUint16(o, true) / 25, n = Hm - scrubData.getUint16(o + 2, true) / 25, h = scrubData.getUint8(o + 4) / 50, r = scrubData.getUint8(o + 5) / 50, g = gAt(x, n), v0 = P.length / 3, X0 = x - W / 2, Z0 = n - Hm / 2, c = [96, 112, 62], m = near ? 6 : 5, RG = near ? [[0.6, 0.74], [1.05, 0.04]] : [[1.1, 0.4]];
      v3_(X0, h, Z0, g, 0, 0.95, 0, c); for (const [f, up] of RG) for (let s = 0; s < m; s++) { const a = s / m * 2 * Math.PI + bend(o), j = 1 + (bend(o + s * 3 + f * 9) - 0.5) * 0.5; v3_(X0 + Math.cos(a) * r * f * j, h * (up + (bend(o + s * 5 + f * 7) - 0.5) * 0.3), Z0 + Math.sin(a) * r * f * j, g, f * (near ? 0.95 : 0.6), 0.95, 0, c); }
      for (let s = 0; s < m; s++) { const t = (s + 1) % m, p = v0 + 1, q = p + m; X.push(v0, p + t, p + s); if (near) X.push(p + s, p + t, q + t, p + s, q + t, q + s); } }
    else for (const o of list) { const x = dv.getUint16(o, true) / 25, n = Hm - dv.getUint16(o + 2, true) / 25, h = dv.getUint16(o + 4, true) / 100, b = dv.getUint16(o + 6, true) / 100, kk = dv.getUint8(o + 8), ev = evg = ((kk >> 4) & 1) * 128, K = kk & 15, c = [dv.getUint8(o + 9), dv.getUint8(o + 10), dv.getUint8(o + 11)], g = gAt(x, n), X0 = x - W / 2, Z0 = n - Hm / 2, KN = near ? K : 1, D = (h - b) / KN, rings = ev ? EVER : HARD;
      for (let k = 0; k < KN; k++) { const v0 = P.length / 3, lv = (k + 1) / KN, z = b + D * k; v3_(X0, z + D * (k === KN - 1 ? 1 : 1.12), Z0, g, 0, lv, 0, c);
        for (const [f, up] of rings) for (let s = 0; s < S; s++) { const a = s / S * 2 * Math.PI, sr = s / S * SIDES, i0 = Math.floor(sr), w = sr - i0, rr = (dv.getUint8(o + 12 + k * SIDES + i0 % SIDES) * (1 - w) + dv.getUint8(o + 12 + k * SIDES + (i0 + 1) % SIDES) * w) / 20, j = 1 + (bend(o + s * 3 + k * 31) - 0.5) * (near ? 0.34 : 0.2);
          v3_(X0 + Math.cos(a) * rr * f * j * 1.05, z + D * (up + (bend(o + s * 7 + k * 17 + f * 5) - 0.5) * 0.22), Z0 + Math.sin(a) * rr * f * j * 1.05, g, f, lv, 0, c); }
        for (let s = 0; s < S; s++) { const t = (s + 1) % S; X.push(v0, v0 + 1 + t, v0 + 1 + s); for (let r = 1; r < rings.length; r++) { const p = v0 + 1 + (r - 1) * S, q = p + S; X.push(p + s, p + t, q + t, p + s, q + t, q + s); } } }
      if (near && h > 4 && !(kk & 32)) { const v0 = P.length / 3, r = Math.min(0.32, 0.06 + 0.01 * h), bk = ev ? [92, 74, 58] : [122, 114, 104], topY = b + (h - b) * 0.6; for (const [y, w] of [[-0.6, 1.25], [1.2, 1], [topY, 0.45]]) for (let s = 0; s < 6; s++) v3_(X0 + Math.cos(s * 1.0472) * r * w, y, Z0 + Math.sin(s * 1.0472) * r * w, g, 0, 0.5, 1, bk);
        for (const r_ of [0, 6]) for (let s = 0; s < 6; s++) { const p = v0 + r_ + s, q = v0 + r_ + (s + 1) % 6; X.push(p, p + 6, q, q, p + 6, q + 6); } } }
    const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); geo.setIndex(X); geo.computeVertexNormals();
    geo.setAttribute("gy", new THREE.Float32BufferAttribute(G, 1)); geo.setAttribute("info", new THREE.Uint8BufferAttribute(I, 4, true)); geo.setAttribute("tint", new THREE.Uint8BufferAttribute(C, 3, true));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(x0 + TM / 2 - W / 2, 200, n0 + TM / 2 - Hm / 2), 420); if (scrub) for (let v = 0; v < I.length / 4; v++) geo.attributes.info.setZ(v, 1);  // smaller leaves
    return new THREE.Mesh(geo, scrub ? (near ? nearScrub : farScrub) : near ? nearMat : farMat); }
  async function buildVeg() {
    if (veg) return; treeData = new DataView(await (await get("trees.bin")).arrayBuffer()); treeU.leaf.value = leafTile(); treeU.twig.value = twigTile();
    const whole = await createImageBitmap(await get("trees_1m.jpg")), wc = document.createElement("canvas"); wc.width = whole.width; wc.height = whole.height; wc.getContext("2d").drawImage(whole, 0, 0); const wt = new THREE.CanvasTexture(wc); wt.flipY = false; wt.generateMipmaps = true; nearMat = treeMat(true); farMat = treeMat(false); farMat.uniforms.tex.value = wt; farMat.uniforms.o0.value.set(-W / 2, -Hm / 2); nearScrub = treeMat(true, scrubU); farScrub = treeMat(false, scrubU); farScrub.uniforms.tex.value = wt; farScrub.uniforms.o0.value.set(-W / 2, -Hm / 2);
    for (let o = 0; o < treeData.byteLength; o += 48) { const c = (treeData.getUint16(o, true) / 25 / TM) | 0, r = ((Hm - treeData.getUint16(o + 2, true) / 25) / TM) | 0, key = c + "_" + r; if (!squares.has(key)) squares.set(key, { c, r, list: [], scrub: [], far: null, near: null, busy: false }); squares.get(key).list.push(o); }
    try { const r = await fetch("scrub.bin"); if (r.ok) { scrubData = new DataView(await r.arrayBuffer()); for (let o = 0; o < scrubData.byteLength; o += 6) { const q = squares.get(((scrubData.getUint16(o, true) / 25 / TM) | 0) + "_" + (((Hm - scrubData.getUint16(o + 2, true) / 25) / TM) | 0)); if (q) q.scrub.push(o); } } } catch (err) { scrubData = null; }
    for (const q of squares.values()) { q.far = ghost(treeMesh(q.list, false, q.c * TM, q.r * TM)); scene.add(q.far); if (q.scrub.length) { q.sfar = ghost(treeMesh(q.scrub, false, q.c * TM, q.r * TM, true), "scrubOp"); scene.add(q.sfar); } }
    veg = true; vegHeights(); vegLook();
  }
  async function nearSquare(q) { q.busy = true;
    try { const bm = await createImageBitmap(await get(`tiles/v_${q.c}_${q.r}.jpg`)), cv = document.createElement("canvas"); cv.width = cv.height = TP; cv.getContext("2d").drawImage(bm, 0, 0); const t = new THREE.CanvasTexture(cv); t.flipY = false; t.anisotropy = 4;
      q.near = treeMesh(q.list, true, q.c * TM, q.r * TM); q.near.material = nearMat.clone(); Object.assign(q.near.material.uniforms, treeU, wxU); q.near.material.uniforms.tex = { value: t }; q.near.material.uniforms.o0 = { value: new THREE.Vector2(q.c * TM - W / 2, q.r * TM - Hm / 2) }; ghost(q.near); q.near.visible = false; scene.add(q.near);
      if (q.scrub.length) { q.snear = treeMesh(q.scrub, true, q.c * TM, q.r * TM, true); const u = q.near.material.uniforms; q.snear.material = nearScrub.clone(); Object.assign(q.snear.material.uniforms, scrubU, wxU, { tex: u.tex, o0: u.o0 }); ghost(q.snear, "scrubOp"); q.snear.visible = false; scene.add(q.snear); } dirty = true; trunkLook(); }
    catch (err) { q.failed = performance.now(); } finally { q.busy = false; } }
  function trunkLook() {  // called with the level-of-detail check, four times a second: which squares get their full trees and scrub
    if (!veg) return; const trees = state.treeOp > 0, brush = state.scrubOp > 0, cp = camera.position, x = cp.x + W / 2, n = cp.z + Hm / 2, low = cp.y - gAt(Math.min(W, Math.max(0, x)), Math.min(Hm, Math.max(0, n))) * state.exag < TREE_HIGH; let started = false;
    const set = (m, v) => { if (m && m.visible !== v) { m.visible = v; dirty = true; } };
    for (const q of squares.values()) { const d = Math.hypot(Math.max(0, Math.abs(x - (q.c + 0.5) * TM) - TM / 2), Math.max(0, Math.abs(n - (q.r + 0.5) * TM) - TM / 2)), want = (trees || brush) && low && d < TREE_NEAR;
      if (want && !q.near && !q.busy && !started && !(q.failed && performance.now() - q.failed < 10000)) { started = true; nearSquare(q); }  // one square at a time, so moving stays smooth
      if (q.near && d > TREE_NEAR * 3) { q.near.material.uniforms.tex.value.dispose(); for (const m of [q.near, q.snear]) if (m) { scene.remove(m); ghosts.delete(m); m.userData.depth.material.dispose(); m.geometry.dispose(); m.material.dispose(); } q.near = q.snear = null; }
      const nv = !!q.near && want; set(q.near, trees && nv); set(q.far, trees && !nv); set(q.snear, brush && nv); set(q.sfar, brush && !nv); } }
  function vegHeights() { treeU.uE.value = state.exag; }
  function vegLook() { treeU.uOp.value = state.treeOp; scrubU.uOp.value = state.scrubOp; for (const m of ghosts) ghostLook(m); trunkLook(); }

  // ---- buildings (house, cabin, barn, long building): roofs from the 2023 lidar surface at 35 cm, resampled on a 25 cm grid turned to line up with
  // each building's walls. Roof colour is the median of the 2024 leaf-off photo over the roof. Each footprint cell is one roof square. A corner averages the cells around it that sit within 0.5 m of this cell,
  // so roof planes stay smooth and a step between roof levels stays a step. Walls drop from the roof edge to the bare earth.
  // The house and barn are painted from family photos and the cabin from a description (below); the long building keeps plain light grey walls.
  const bldGroup = new THREE.Group(); bldGroup.visible = state.layers.buildings; scene.add(bldGroup);
  const BL = new THREE.Vector3(-0.6, 0.5, 0.5).normalize();  // the buildings' own light, from the south-west, so each face shows
  // painted walls and metal roofs for the house and barn, from the family's photos. The real window positions are not in
  // the data, so house windows repeat every 4 m along each wall; corner boards go on the ends of each wall run. The barn's
  // gable ends get its plank doors, transom and loft window; its long sides get small windows every 4 m.
  // A wall texture covers 16 m of height (1 m below the ground to 15 m above) at 64 px a metre.
  function rng(seed) { let x = seed; return () => (x = (x * 16807) % 2147483647) / 2147483647; }
  function wallTex(kind) {
    const fit = kind === "barnEnd", tw = fit ? 14 : 4, corner = kind === "house", c = document.createElement("canvas");
    c.width = tw * 64 * (corner ? 2 : 1); c.height = 1024;
    const g = c.getContext("2d"), Y = hgt => (15 - hgt) * 64, X = m => m * 64, r = rng(kind.length * 977 + 13), WW = tw * 64;
    const rect = (col, x, y, w_, h_) => { g.fillStyle = col; g.fillRect(x, y, w_, h_); };
    const panes = (x0, y0, w_, h_, cols, rows, bar, col) => { for (let q = 1; q < cols; q++) rect(col, x0 + w_ * q / cols - bar / 2, y0, bar, h_);
      for (let q = 1; q < rows; q++) rect(col, x0, y0 + h_ * q / rows - bar / 2, w_, bar); };
    const lap = (exp, rgb, jit, shadow) => { for (let hh = -1; hh < 15; hh += exp) { const j = (r() - 0.5) * jit;
      rect(`rgb(${rgb.map(v => Math.round(v + j)).join(",")})`, 0, Y(hh + exp), WW, exp * 64 + 1); rect(shadow, 0, Y(hh) - 2, WW, 2);
      if (kind !== "house") for (let q = 0; q < 3; q++) rect("rgba(70,50,30,.10)", r() * WW, Y(hh + exp), 20 + r() * 120, exp * 64); } };
    if (kind === "house") {  // pale yellow narrow clapboard, white-trimmed 6-over-6 windows with a cap over each
      lap(0.11, [242, 230, 160], 3, "rgba(150,130,70,.4)");
      const win = (cx, sill, ww, wh) => { const x0 = X(cx - ww / 2), y0 = Y(sill + wh), W_ = X(ww), H_ = X(wh), f = 7;
        rect("rgba(100,85,40,.35)", x0 - f - 2, y0 - f - 2, W_ + 2 * f + 5, H_ + 2 * f + 5);
        rect("#f7f7f3", x0 - f, y0 - f, W_ + 2 * f, H_ + 2 * f + 3); rect("#f7f7f3", x0 - f - 3, y0 - f - 9, W_ + 2 * f + 6, 9); rect("#3a3d3f", x0 - f - 4, y0 - f - 11, W_ + 2 * f + 8, 2);
        rect("#2a3238", x0, y0, W_, H_); rect("rgba(150,180,205,.32)", x0, y0, W_ * 0.55, H_ * 0.5);
        panes(x0, y0, W_, H_ / 2, 3, 2, 3, "#f7f7f3"); panes(x0, y0 + H_ / 2, W_, H_ / 2, 3, 2, 3, "#f7f7f3"); rect("#f7f7f3", x0, y0 + H_ / 2 - 3, W_, 6); };
      win(2, 0.9, 0.95, 1.6); win(2, 3.7, 0.95, 1.5);
      rect("#8e8d88", 0, Y(0.3), WW, c.height);  // concrete foundation
      rect("#f7f7f3", WW, 0, WW, c.height);  // white corner board, used at the ends of each wall
    } else {  // barn: natural horizontal lap boards, tan on the gable ends and weathered grey-brown on the long sides.
      // The cabin has no photo; it is described as dark wood in the barn's style, so it gets the barn's long-side pattern in a darker brown.
      const end = kind === "barnEnd";
      lap(0.2, end ? [200, 158, 112] : kind === "cabin" ? [76, 60, 48] : [108, 92, 76], end ? 16 : 22, end ? "rgba(90,60,30,.55)" : "rgba(30,22,16,.6)");
      for (let q = 0; q < (end ? 40 : 30); q++) rect(end ? "rgba(110,80,50,.12)" : "rgba(160,150,140,.10)", r() * WW, Y(1 + r() * 9), 2 + r() * 4, 40 + r() * 200);
      const frame = "#6b3a2a", glass = "#22282c";
      if (end) {
        const dx = X(0.58 * tw), dw = X(3), dh = X(3.2), d0 = dx - dw / 2;  // double plank doors with a transom over them
        rect("#a88c66", d0 - 8, Y(3.2) - 8, dw + 16, dh + 8);
        for (let x = 0; x < dw; x += 13) rect(`rgb(${206 + (r() - .5) * 18},${182 + (r() - .5) * 18},${140 + (r() - .5) * 18})`, d0 + x, Y(3.2), 12, dh);
        rect("rgba(70,50,30,.6)", dx - 1.5, Y(3.2), 3, dh);
        for (const hh of [0.4, 1.6, 2.8]) { rect("#3b3b3b", d0 + 2, Y(hh), 34, 4); rect("#3b3b3b", d0 + dw - 36, Y(hh), 34, 4); }
        const tx = dx - X(1.3); rect(frame, tx - 5, Y(3.85) - 5, X(2.6) + 10, X(0.45) + 10); rect(glass, tx, Y(3.85), X(2.6), X(0.45)); panes(tx, Y(3.85), X(2.6), X(0.45), 4, 1, 4, frame);
        const lw = X(0.75), lh = X(1.25), lx = X(0.5 * tw) - lw / 2, ly = Y(8.2); rect(frame, lx - 6, ly - 6, lw + 12, lh + 12); rect(glass, lx, ly, lw, lh); panes(lx, ly, lw, lh, 3, 4, 4, frame);
        const sx = X(0.88 * tw); for (let x = 0; x < X(1.1); x += 13) rect(`rgb(${196 + (r() - .5) * 18},${170 + (r() - .5) * 18},${128 + (r() - .5) * 18})`, sx + x, Y(2.2), 12, X(2.2));
      } else { const lx = X(2) - 16, ly = Y(2.1); rect(frame, lx - 5, ly - 5, 42, 48); rect(glass, lx, ly, 32, 38); panes(lx, ly, 32, 38, 2, 2, 3, frame); }
      for (let x = 0; x < WW; x += 12) for (let y = Math.round(Y(0.3)); y < c.height; y += 8) { const v = 120 + (r() - 0.5) * 50; rect(`rgb(${v},${v - 2},${v - 6})`, x + ((y / 8) % 2) * 6 - 6, y, 11, 7); }
    }
    const t = new THREE.CanvasTexture(c); t.anisotropy = aniso; t.encoding = THREE.sRGBEncoding; return { t, tw, corner, fit };
  }
  function seamTex() { const c = document.createElement("canvas"); c.width = c.height = 32; const g = c.getContext("2d");
    g.fillStyle = "#fff"; g.fillRect(0, 0, 32, 32); g.fillStyle = "#8d8d8d"; g.fillRect(0, 0, 3, 32); g.fillStyle = "#d4d4d4"; g.fillRect(3, 0, 2, 32);
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso; return t; }
  // roof colours from the photos, in linear light: dark grey on the house, light silver on the barn, the lidar photo's mid grey on the cabin
  const LOOK = { House: { side: "house", end: "house", roof: [0.07, 0.08, 0.09] }, Barn: { side: "barnSide", end: "barnEnd", roof: [0.5, 0.52, 0.53] },
    Cabin: { side: "cabin", end: "cabin", roof: [0.16, 0.17, 0.18] } };
  const wallTexs = {}, seams = seamTex(), wtex = k => wallTexs[k] = wallTexs[k] || wallTex(k);
  for (const b of buildings) {
    const look = LOOK[b.name];
    const { w, h, cell } = b, inM = (i, j) => i >= 0 && j >= 0 && i < w && j < h && b.mask[j * w + i] === "1", R = (i, j) => b.roof[j * w + i] / 100;
    const pos = [], col = [], base = [], idx = [], uvs = [], first = new Int32Array(w * h).fill(-1);
    // a tightened building (barn, cabin) carries its roof as straight planes: each region has a profile of knots along one
    // grid axis, and a box (the cabin chimney) is flat on top. Its corners come straight from those planes, so ridges stay sharp.
    const T = b.tight, inR = (r, i, j) => i >= r.i0 && i < r.i1 && j >= r.j0 && j < r.j1;
    const prof = (ks, p) => { let q = 1; while (q < ks.length - 1 && p > ks[q][0]) q++; const [p0, z0] = ks[q - 1], [p1, z1] = ks[q];
      return (z0 + (z1 - z0) * Math.min(1, Math.max(0, (p - p0) / (p1 - p0)))) / 100; };
    const tightZ = (i, j, ci, cj) => { for (const x of T.boxes) if (inR(x, i, j)) return x.z / 100;
      for (const r of T.regions) if (inR(r, i, j)) return prof(r.knots, r.axis === "j" ? cj : ci); return R(i, j); };
    const corner = (i, j, ci, cj) => { if (T) return tightZ(i, j, ci, cj); const hc = R(i, j); let s = 0, c = 0;
      for (const [a, d] of [[ci - 1, cj - 1], [ci, cj - 1], [ci - 1, cj], [ci, cj]]) if (inM(a, d) && Math.abs(R(a, d) - hc) < 0.5) { s += R(a, d); c++; }
      return s / c; };
    const ct = Math.cos(b.angle * Math.PI / 180), sn = Math.sin(b.angle * Math.PI / 180);
    const vert = (ci, cj, g, up, rgb, u = 0, v = 0) => { const x = b.ox + (ci * ct + cj * sn) * cell, y = b.oy + (ci * sn - cj * ct) * cell;
      pos.push(x - W / 2, 0, Hm - y - Hm / 2); base.push(g, up); col.push(...rgb); uvs.push(u, v); return pos.length / 3 - 1; };
    const wv = (ci, cj, g, up, rgb, u) => vert(ci, cj, g, up, rgb, u, (up + 1) / 16);  // v is height above the ground
    const ROOF = look ? look.roof : b.roof_rgb.map(v => Math.min(1, 2.2 * Math.pow(v / 255, 2.2)));  // the photo roof colour, lifted so the faces show
    const quad = (v0, v1, v2, v3) => idx.push(v0, v2, v1, v1, v2, v3);
    const CN = [[0, 0], [1, 0], [0, 1], [1, 1]], top = [], fixed = []; let sdi = 0, sdj = 0;
    // the four sides of a cell: [neighbour offset, my two corners on that side, the neighbour's matching corners]
    const SIDES = [[0, -1, 0, 1, 2, 3], [1, 0, 1, 3, 0, 2], [0, 1, 3, 2, 1, 0], [-1, 0, 2, 0, 3, 1]];
    // walls line up with the grid, so each side's outward direction is known: shade it once from the building light
    const WALLS = [[-sn, ct], [ct, sn], [sn, -ct], [-ct, -sn]].map(([e, nn]) => { const k = 0.5 + 0.6 * Math.max(0, e * BL.x - nn * BL.z); return [0.5 * k, 0.49 * k, 0.46 * k]; });
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { if (!inM(i, j)) continue; const k = j * w + i, g = b.ground[k] / 100;
      const rgb = ROOF, hs = CN.map(([a, d]) => corner(i, j, i + a, j + d));
      // standing seams run down the slope, 45 cm apart
      const di = hs[1] + hs[3] - hs[0] - hs[2], dj = hs[2] + hs[3] - hs[0] - hs[1], alongJ = Math.abs(di) > Math.abs(dj); sdi += Math.abs(di); sdj += Math.abs(dj);
      first[k] = pos.length / 3; top[k] = hs; CN.forEach(([a, d], q) => vert(i + a, j + d, g, hs[q] - g, rgb, ((alongJ ? j + d : i + a) * cell) / 0.45, ((alongJ ? i + a : j + d) * cell) / 4));
      quad(first[k], first[k] + 1, first[k] + 2, first[k] + 3);
    }
    const roofCount = idx.length;
    // the roof slopes along i or j; the walls across the ridge are the gable ends. Extent of the footprint along each axis, in cells
    const slopeI = sdi > sdj, ext = [[w, 0], [h, 0]];
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (inM(i, j)) { ext[0][0] = Math.min(ext[0][0], i); ext[0][1] = Math.max(ext[0][1], i + 1); ext[1][0] = Math.min(ext[1][0], j); ext[1][1] = Math.max(ext[1][1], j + 1); }
    const wallMats = [];  // one material per wall texture this building uses
    function wallU(sd, a0, a1, isEnd) {  // texture u for both ends of one wall square, and which wall texture it uses
      if (!look) return [0, 0, -1];
      const key = (sd % 2 === 0) === slopeI ? look.end : look.side, t = wtex(key); let m = wallMats.indexOf(key); if (m < 0) { wallMats.push(key); m = wallMats.length - 1; }
      if (t.fit) { const [lo, hi] = ext[sd % 2]; return [(a0 - lo) / (hi - lo), (a1 - lo) / (hi - lo), m]; }
      if (t.corner && isEnd) return [0.72, 0.78, m];
      const m0 = a0 * cell, m1 = a1 * cell, base = Math.floor(Math.min(m0, m1) / t.tw + 1e-6) * t.tw, s_ = t.tw * (t.corner ? 2 : 1);
      return [(m0 - base) / s_, (m1 - base) / s_, m];
    }
    const wallIdx = [];  // wall triangles, per wall texture
    let wq = -1;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { if (!inM(i, j)) continue; const k = j * w + i, g = b.ground[k] / 100, hs = top[k];
      SIDES.forEach(([ni, nj, c0, c1, n0, n1], sd) => { ni += i; nj += j;
        const [x0, y0] = CN[c0], [x1, y1] = CN[c1], WALL = look ? WALLS[sd].map(v => Math.min(1, 0.5 + v * 0.95)) : WALLS[sd], v0 = pos.length / 3;
        const a0 = sd % 2 ? j + y0 : i + x0, a1 = sd % 2 ? j + y1 : i + x1;  // distance along the wall, in cells
        const dI = sd % 2 ? 0 : 1, dJ = sd % 2 ? 1 : 0, oI = ni - i, oJ = nj - j;
        // a corner board goes on the last cell of a straight run of outside wall at least 2 m long; short steps in the outline get none
        const open = (p, q) => inM(p, q) && !inM(p + oI, q + oJ), run = s_ => { let n = 0; while (open(i + (n + 1) * s_ * dI, j + (n + 1) * s_ * dJ)) n++; return n; };
        const rA = run(-1), rB = run(1), runEnd = (rA === 0 || rB === 0) && rA + rB + 1 >= 8;
        const i0 = idx.length;
        if (!inM(ni, nj)) {  // outside wall down to the ground
          const [u0, u1, mt] = wallU(sd, a0, a1, runEnd); wq = mt;
          quad(wv(i + x0, j + y0, g, hs[c0] - g, WALL, u0), wv(i + x1, j + y1, g, hs[c1] - g, WALL, u1), wv(i + x0, j + y0, g, -0.4, WALL, u0), wv(i + x1, j + y1, g, -0.4, WALL, u1));
        } else if (ni > i || nj > j) {  // a step between two roof levels, once per pair
          const nh = top[nj * w + ni]; if (Math.abs(nh[n0] - hs[c0]) < 0.05 && Math.abs(nh[n1] - hs[c1]) < 0.05) return;
          const [u0, u1, mt] = wallU(sd, a0, a1, false); wq = mt;
          quad(wv(i + x0, j + y0, g, hs[c0] - g, WALL, u0), wv(i + x1, j + y1, g, hs[c1] - g, WALL, u1), wv(i + x0, j + y0, g, nh[n0] - g, WALL, u0), wv(i + x1, j + y1, g, nh[n1] - g, WALL, u1));
        }
        if (look && idx.length > i0) { const t_ = idx.splice(i0); (wallIdx[wq] = wallIdx[wq] || []).push(...t_); }
        for (let q = v0; q < pos.length / 3; q++) fixed[q] = 1;
      });
    }
    const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pos), 3));
    // roof triangles first, then the walls grouped by texture (untextured buildings keep one plain group)
    const groups = [[0, roofCount, 0]]; wallIdx.forEach((list, m) => { if (list) { groups.push([idx.length, list.length, m + 1]); idx.push(...list); } });
    geo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(col), 3)); geo.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(uvs), 2)); geo.setIndex(idx);
    const mat = o => new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, ...o });
    let mats = mat();
    if (look) { for (const [st_, n, m] of groups) geo.addGroup(st_, n, m); mats = [mat({ map: seams }), ...wallMats.map(k => mat({ map: wtex(k).t }))]; }
    const mesh = new THREE.Mesh(geo, mats);
    mesh.userData = { base: Float32Array.from(base), rgb: Float32Array.from(col), fixed: Uint8Array.from(fixed) }; mesh.name = b.name; bldGroup.add(mesh);
  }
  // ---- the house, modelled in Blender from the family's photos (build_house.py); it replaces the lidar house when it loads ----
  // house.glb is in the house's own frame: x along the main walls, y up, z across; turned and placed on the lidar footprint.
  // yard textures, 2 m to a repeat: bluestone flags with dark joints, dry-stacked courses, corrugated tin
  const yardTex = (() => { const mk = (w, h, draw) => { const c = document.createElement("canvas"); c.width = w; c.height = h; draw(c.getContext("2d"), w, h);
      const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(0.5, 0.5); t.anisotropy = aniso; return t; };
    let sd = 11; const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
    const flag = mk(160, 160, (g, w, h) => { g.fillStyle = "#6a6e70"; g.fillRect(0, 0, w, h);
      const pts = []; for (let k = 0; k < 22; k++) pts.push([rnd() * w, rnd() * h]);
      const id = g.getImageData(0, 0, w, h), d = id.data, tone = pts.map(() => 0.86 + rnd() * 0.26);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let b1 = 1e9, b2 = 1e9, bi = 0;
        for (let k = 0; k < pts.length; k++) for (const ox of [-w, 0, w]) for (const oy of [-h, 0, h]) {
          const dd = (x - pts[k][0] - ox) ** 2 + (y - pts[k][1] - oy) ** 2; if (dd < b1) { b2 = b1; b1 = dd; bi = k; } else if (dd < b2) b2 = dd; }
        const j = (y * w + x) * 4, edge = Math.sqrt(b2) - Math.sqrt(b1) < 2.2, t = tone[bi] * (0.97 + rnd() * 0.06);
        d[j] = edge ? 120 : 255 * t; d[j + 1] = edge ? 122 : 255 * t; d[j + 2] = edge ? 120 : 255 * t; d[j + 3] = 255; }
      g.putImageData(id, 0, 0); });
    const wall = mk(256, 256, (g, w, h) => { g.fillStyle = "#555"; g.fillRect(0, 0, w, h);
      for (let y = 0; y < h;) { const ch = 9 + rnd() * 14; for (let x = -rnd() * 40; x < w;) { const cw = 24 + rnd() * 50, v = 175 + rnd() * 80;
          g.fillStyle = `rgb(${v},${v * (0.95 + rnd() * 0.06)},${v * (0.86 + rnd() * 0.1)})`; g.fillRect(x + 1.5, y + 1.5, cw - 3, ch - 3); x += cw; } y += ch; } });
    const tin = mk(64, 64, (g, w, h) => { for (let x = 0; x < w; x++) { const v = 205 + 50 * Math.sin(x / w * Math.PI * 8); g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(x, 0, 1, h); } });
    // river-stone gravel: small pale and grey pebbles; the flower bed: leafy green with daylily orange and a little yellow
    const gravel = mk(128, 128, (g, w, h) => { g.fillStyle = "#b9b4aa"; g.fillRect(0, 0, w, h);
      for (let k = 0; k < 900; k++) { const v = 120 + rnd() * 135, r = 1 + rnd() * 2.2; g.fillStyle = `rgb(${v},${v * (0.96 + rnd() * 0.05)},${v * (0.88 + rnd() * 0.1)})`;
        g.beginPath(); g.ellipse(rnd() * w, rnd() * h, r, r * (0.6 + rnd() * 0.4), rnd() * 3, 0, 7); g.fill(); } });
    const bed = mk(128, 128, (g, w, h) => { g.fillStyle = "#4d6a2a"; g.fillRect(0, 0, w, h);
      for (let k = 0; k < 500; k++) { const v = rnd(); g.fillStyle = v < 0.5 ? "#3b5a22" : v < 0.8 ? "#6e8f3a" : v < 0.95 ? "#e8731c" : "#e8c832";
        g.beginPath(); g.ellipse(rnd() * w, rnd() * h, 1.5 + rnd() * 3, 1 + rnd() * 2, rnd() * 3, 0, 7); g.fill(); } });
    return { flag, wall, tin, gravel, bed }; })();
  function roofed(mat) { mat.onBeforeCompile = sh => { sh.uniforms.uRoof = roofSnow; sh.vertexShader = "varying float vUp;\n" + sh.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\n vUp = normalize(mat3(modelMatrix) * objectNormal).y;");
    sh.fragmentShader = "uniform float uRoof; varying float vUp;\n" + sh.fragmentShader.replace("#include <map_fragment>", "#include <map_fragment>\n diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.88, 0.91, 0.96), uRoof * 0.92 * smoothstep(0.35, 0.6, abs(vUp)));"); }; }
  function parseGLB(ab) {
    const dv = new DataView(ab), jl = dv.getUint32(12, true), js = JSON.parse(new TextDecoder().decode(new Uint8Array(ab, 20, jl))), bin = 20 + jl + 8;
    const acc = i => { const a = js.accessors[i], bv = js.bufferViews[a.bufferView], n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type];
      const T = { 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array, 5121: Uint8Array }[a.componentType], off = bin + (bv.byteOffset || 0) + (a.byteOffset || 0);
      return new T(ab.slice(off, off + a.count * n * T.BYTES_PER_ELEMENT)); };
    const lap = (() => { const c = document.createElement("canvas"); c.width = 64; c.height = 128; const g = c.getContext("2d");  // 1 m of clapboard, 8 boards
      for (let q = 0; q < 8; q++) { const y = q * 16, gr = g.createLinearGradient(0, y, 0, y + 16); gr.addColorStop(0, "#f4f4f4"); gr.addColorStop(1, "#ffffff");
        g.fillStyle = gr; g.fillRect(0, y, 64, 16); g.fillStyle = "#a8a8a8"; g.fillRect(0, y + 14, 64, 2); }
      const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso; return t; })();
    const seamM = seams.clone(); seamM.repeat.set(1 / 0.45, 1); seamM.needsUpdate = true;
    const plain = (w, h, rx, ry, draw) => { const c = document.createElement("canvas"); c.width = w; c.height = h; draw(c.getContext("2d"), rng(21)); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry); t.encoding = THREE.sRGBEncoding; t.anisotropy = 4; return t; };
    // upright weathered boards, 8 to 1.6 m, and cedar shingles in 14 cm courses
    const boards = plain(256, 256, 1 / 1.6, 1 / 2.4, (g, r) => { for (let k = 0; k < 8; k++) { const s = 175 + r() * 80 | 0; g.fillStyle = `rgb(${s},${s},${s})`; g.fillRect(k * 32, 0, 32, 256); for (let q = 0; q < 26; q++) { const d = s - 45 + r() * 60 | 0; g.fillStyle = `rgba(${d},${d},${d},.5)`; g.fillRect(k * 32 + r() * 30, r() * 256, 1 + r() * 2, 30 + r() * 120); } g.fillStyle = "rgb(70,70,70)"; g.fillRect(k * 32, 0, 2, 256); } });
    const shingle = plain(256, 256, 1 / 1.12, 1 / 1.12, (g, r) => { for (let j = 0; j < 8; j++) { let x = -r() * 30; while (x < 256) { const w = 18 + r() * 26, s = 165 + r() * 90 | 0; g.fillStyle = `rgb(${s},${s - 4},${s - 10})`; g.fillRect(x, j * 32, w, 32); g.fillStyle = "rgb(95,92,88)"; g.fillRect(x, j * 32, 1.5, 32); x += w; } g.fillStyle = "rgba(45,42,40,.75)"; g.fillRect(0, j * 32 + 28, 256, 4); } });
    const MAPS = { VBoards: boards, Fresh: boards, Shingles: shingle, Siding: lap, Boards: lap, Roof: seamM, Flagstone: yardTex.flag, Fieldstone: yardTex.wall, Cap: yardTex.flag, Tin: yardTex.tin, Gravel: yardTex.gravel, Bed: yardTex.bed };
    const WHITE = new Set(["Gravel", "Bed"]);  // textures that carry their own colour
    const grp = new THREE.Group();
    for (const me of js.meshes) for (const pr of me.primitives) {
      const zg = +(me.name || "").split("@")[1] || 0;  // yard parts carry their own ground height in the mesh name
      const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(acc(pr.attributes.POSITION), 3));
      if (pr.attributes.NORMAL !== undefined) geo.setAttribute("normal", new THREE.BufferAttribute(acc(pr.attributes.NORMAL), 3));
      if (pr.attributes.TEXCOORD_0 !== undefined) geo.setAttribute("uv", new THREE.BufferAttribute(acc(pr.attributes.TEXCOORD_0), 2));
      if (pr.indices !== undefined) geo.setIndex(new THREE.BufferAttribute(acc(pr.indices), 1));
      const md = js.materials[pr.material] || {}, cf = (md.pbrMetallicRoughness || {}).baseColorFactor || [0.8, 0.8, 0.8, 1];
      const col_ = new THREE.Color(cf[0], cf[1], cf[2]), mat = new THREE.MeshLambertMaterial({ color: col_, emissive: col_.clone().multiplyScalar(0.3), side: THREE.DoubleSide });
      if (MAPS[md.name]) mat.map = MAPS[md.name];
      if (WHITE.has(md.name)) { mat.color.setRGB(1, 1, 1); mat.emissive.setRGB(0.25, 0.25, 0.25); }
      roofed(mat); if (md.name === "Lamp") mat.emissive = col_.clone();
      if (md.name === "Screen") { mat.transparent = true; mat.opacity = 0.8; }
      const mesh = new THREE.Mesh(geo, mat); mesh.userData.zg = zg; grp.add(mesh);
    }
    return grp;
  }
  try { const ab = await houseGlb, hb = buildings.find(b => b.name === "House");
    if (ab && hb) { const grp = parseGLB(ab); grp.name = "House model"; grp.rotation.y = hb.angle * Math.PI / 180;
      grp.userData = { glb: true, gz: 27.5, ox: hb.ox, oy: hb.oy }; bldGroup.remove(bldGroup.getObjectByName("House")); bldGroup.add(grp); } }
  catch (err) { console.warn("house model not loaded", err); }
  // barn and cabin (build_barn_cabin.py), each in its own lidar grid frame, on its own ground height
  for (const [name, abP, gz] of [["Barn", barnGlb, 27.85], ["Cabin", cabinGlb, 34.57]]) {
    try { const ab = await abP, bb = buildings.find(b => b.name === name);
      if (ab && bb) { const grp = parseGLB(ab); grp.name = name + " model"; grp.rotation.y = bb.angle * Math.PI / 180;
        grp.userData = { glb: true, gz, ox: bb.ox, oy: bb.oy }; const old = bldGroup.getObjectByName(name); if (old) bldGroup.remove(old); bldGroup.add(grp); } }
    catch (err) { console.warn(name + " model not loaded", err); } }
  try { const ab = await yardGlb, hb = buildings.find(b => b.name === "House");  // back yard (build_yard.py), in the house's frame
    if (ab && hb) { const grp = parseGLB(ab); grp.name = "Yard model"; grp.rotation.y = hb.angle * Math.PI / 180;
      grp.userData = { glb: true, gz: 27.5, ox: hb.ox, oy: hb.oy }; bldGroup.add(grp); } }
  catch (err) { console.warn("yard model not loaded", err); }
  function bldHeights() { const e = state.exag;
    for (const m of bldGroup.children) {
      if (m.userData.glb) { const d = m.userData, p = P(d.ox, Hm - d.oy, d.gz * e); m.position.set(p[0], p[1], p[2]);
        for (const c of m.children) c.position.y = (c.userData.zg ? c.userData.zg - d.gz : 0) * (e - 1); continue; }
      const g = m.geometry, p = g.attributes.position.array, { base: bs, rgb, fixed } = m.userData;
      for (let q = 0; q < bs.length / 2; q++) p[q * 3 + 1] = bs[q * 2] * e + bs[q * 2 + 1];
      g.attributes.position.needsUpdate = true; g.computeVertexNormals(); g.computeBoundingSphere();
      const nrm = g.attributes.normal.array, c = g.attributes.color.array;
      for (let q = 0; q < nrm.length / 3; q++) { if (fixed[q]) continue;  // walls keep the shade set when they were built
        const f = nrm[q * 3 + 1] < 0 ? -1 : 1, k = 0.3 + 0.85 * Math.max(0, f * (nrm[q * 3] * BL.x + nrm[q * 3 + 1] * BL.y + nrm[q * 3 + 2] * BL.z));
        c[q * 3] = rgb[q * 3] * k; c[q * 3 + 1] = rgb[q * 3 + 1] * k; c[q * 3 + 2] = rgb[q * 3 + 2] * k; }
      g.attributes.color.needsUpdate = true; } }
  bldGroup.visible = state.layers.buildings;

  let me = null, meWatch = null, meFirst = false, meAt = null;  // the GPS dot, below
  function setExag(e) { state.exag = e; coarseHeights(); for (const t of tiles) if (t.fine) fineHeights(t); vegHeights(); bldHeights(); placeMe(); placeStake(); }
  repaint(); setExag(1);

  // ---- look-around camera: dragging turns the camera's own view in place; it stays where it is ----
  // one finger or left mouse: look around. Two fingers: slide across the land, pinch to move forward or back.
  // mouse wheel: forward and back. Right mouse or shift-drag: slide. Keys: WASD or arrows, Q and E for down and up.
  camera.rotation.order = "YXZ";
  const look = { yaw: 0, pitch: -0.5 }, EYE = 1.7;
  // looking around by moving the phone (the section further down). live: the phone's own attitude q drives the camera; roll and fov ease back when it stops
  const phone = { on: false, live: false, q: new THREE.Quaternion(), roll: 0, trim: 0, trimmed: false, follow: null, fly: null };
  const w3 = (x, y, up = 0) => { const p = P(x, Hm - y, gAt(x, Hm - y) * state.exag + snowUp + up); return new THREE.Vector3(p[0], p[1], p[2]); };
  const groundY = v => gAt(v.x + W / 2, v.z + Hm / 2) * state.exag + snowUp;
  const aboveGround = () => Math.max(2, camera.position.y - groundY(camera.position));
  function aim(target) { const d = target.clone().sub(camera.position); look.yaw = Math.atan2(-d.x, -d.z); look.pitch = Math.atan2(d.y, Math.hypot(d.x, d.z)); }
  const lookAt = (from, to) => { const d = to.clone().sub(from); return { yaw: Math.atan2(-d.x, -d.z), pitch: Math.atan2(d.y, Math.hypot(d.x, d.z)) }; };
  function applyLook() {
    look.pitch = Math.max(-Math.PI / 2 + 0.01, Math.min(1.2, look.pitch));
    const p = camera.position; p.x = Math.max(-W, Math.min(W, p.x)); p.z = Math.max(-Hm, Math.min(Hm, p.z));
    p.y = Math.min(8000, Math.max(groundY(p) + EYE, p.y));
    if (phone.live) camera.quaternion.copy(phone.q); else camera.rotation.set(look.pitch, look.yaw, phone.roll);
  }
  const ray = new THREE.Raycaster(), m = new THREE.Vector2();
  function hitAt(nx, ny) { camera.updateMatrixWorld(); m.set(nx, ny); ray.setFromCamera(m, camera);
    return ray.intersectObjects([...groundGroup.children.filter(o => o.visible), ...(bldGroup.visible ? bldGroup.children : [])])[0]; }
  // the spot on the land at the middle of the screen, or a point ahead when looking at the sky
  function focus() { const h = hitAt(0, 0); if (h) return h.point.clone();
    const f = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion); f.y = 0; f.setLength(300); const p = camera.position.clone().add(f); p.y = groundY(p); return p; }
  let anim = null;
  function fly(toPos, toTarget, ms = 1200) {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) ms = 0;
    const p0 = camera.position.clone(), a0 = { ...look }, a1 = lookAt(toPos, toTarget), s = performance.now();
    let dy = a1.yaw - a0.yaw; dy -= Math.round(dy / (2 * Math.PI)) * 2 * Math.PI;
    anim = now => { const f = ms ? Math.min(1, (now - s) / ms) : 1, e = f < .5 ? 2 * f * f : 1 - (-2 * f + 2) ** 2 / 2;
      camera.position.lerpVectors(p0, toPos, e); look.yaw = a0.yaw + dy * e; look.pitch = a0.pitch + (a1.pitch - a0.pitch) * e; if (f >= 1) anim = null; };
  }
  const home = buildings.filter(b => ["House", "Cabin", "Barn"].includes(b.name));
  const homeC = home.length ? home.reduce((a, b) => [a[0] + b.ox / home.length, a[1] + b.oy / home.length], [0, 0]) : [W / 2, Hm / 2];
  // ---- places: jump links and pins with names ----
  const bc = b => { const t = b.angle * Math.PI / 180, c = Math.cos(t), sn = Math.sin(t);
    return [b.ox + (b.w / 2 * c + b.h / 2 * sn) * b.cell, b.oy + (b.w / 2 * sn - b.h / 2 * c) * b.cell]; };
  PLACES.push(
    { name: "Old foundation", x: 698, y: 1108, dist: 30, up: 15, ring: 9 },
    ...buildings.filter(b => b.pin).map(b => { const [x, y] = bc(b); return { name: b.name, x, y, dist: 45, up: 18 }; }));
  function goPlace(pl) {
    const t = w3(pl.x, pl.y, pl.name.includes("foundation") ? 0.5 : 2), d = camera.position.clone().sub(t); d.y = 0;
    if (d.length() < 1) d.set(1, 0, 1); d.setLength(pl.dist); const to = t.clone().add(d); to.y = t.y + pl.up; fly(to, t, 1000);
  }
  const pinGroup = new THREE.Group(), mineGroup = new THREE.Group(); scene.add(pinGroup, mineGroup); mineGroup.visible = state.layers.mine;  // the map's own place names, and the pins people drop
  for (const pl of PLACES) {
    const c = document.createElement("canvas"), g = c.getContext("2d"), f = 30; g.font = `600 ${f}px Figtree, system-ui, sans-serif`;
    const tw = Math.ceil(g.measureText(pl.name).width) + 28; c.width = tw; c.height = 84;
    g.font = `600 ${f}px Figtree, system-ui, sans-serif`; g.fillStyle = "rgba(16,19,20,.85)"; g.beginPath(); g.roundRect ? g.roundRect(0, 0, tw, 46, 12) : g.rect(0, 0, tw, 46); g.fill();
    g.fillStyle = "#ffb400"; g.beginPath(); g.moveTo(tw / 2 - 9, 46); g.lineTo(tw / 2 + 9, 46); g.lineTo(tw / 2, 62); g.fill();
    g.fillStyle = "#eef0ee"; g.fillText(pl.name, 14, 33);
    const tex = new THREE.CanvasTexture(c); tex.encoding = THREE.sRGBEncoding;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ fog: false, map: tex, depthTest: false, sizeAttenuation: false, transparent: true }));
    sp.center.set(0.5, 22 / 84); sp.userData = { pl, w: tw, h: 84 }; sp.renderOrder = 10; pinGroup.add(sp);
  }
  const fovK = () => Math.tan(camera.fov * Math.PI / 360) / Math.tan(Math.PI / 8);  // labels keep their size when the view widens
  function pinLayout() { const k = 0.42 / Math.max(500, el.clientHeight) * fovK();
    for (const sp of pinGroup.children) { const { pl, w, h } = sp.userData; sp.position.copy(w3(pl.x, pl.y, pl.ring ? 2 : 4)); sp.scale.set(w * k, h * k, 1); }
    for (const sp of mineGroup.children) { const { pin, w, h } = sp.userData; sp.position.copy(w3(pin.x, pin.y, 0.3)); sp.scale.set(w * k, h * k, 1); } }
  pinGroup.visible = state.layers.pins; repaint();

  // ---- touch, mouse and keys ----
  // one finger or left mouse drag: look around from where you are. The view follows the finger.
  // two fingers or right mouse drag: grab the land and slide it; pinch or wheel: move toward the spot under your fingers.
  const el = renderer.domElement, ptrs = new Map(); let lastTap = 0, tapStart = null, pinch = null, grab = null;
  const ndc = (cx, cy) => { const r = el.getBoundingClientRect(); return [(cx - r.left) / r.width * 2 - 1, -(cy - r.top) / r.height * 2 + 1]; };
  // double-tap or double-click: fly toward that spot, ending a short way off and facing it
  function flyTo(cx, cy) { const hit = hitAt(...ndc(cx, cy)); if (!hit) return;
    if (phone.on) { standBy(hit); return; }
    const d = camera.position.clone().sub(hit.point); d.setLength(Math.min(d.length() * 0.45, 120)); d.y = Math.max(d.y, 3);
    fly(hit.point.clone().add(d), hit.point.clone(), 800); }
  function move(fw, rt, up) { const f = new THREE.Vector3(-Math.sin(look.yaw), 0, -Math.cos(look.yaw)), r = new THREE.Vector3(Math.cos(look.yaw), 0, -Math.sin(look.yaw));
    camera.position.addScaledVector(f, fw).addScaledVector(r, rt); camera.position.y += up; }
  const perPx = () => 2 * Math.tan(camera.fov * Math.PI / 360) / el.clientHeight;  // radians of view per screen pixel
  // the point on a level plane at height y under screen position (cx, cy), or null if that ray points above it
  function onPlane(cx, cy, y) { camera.updateMatrixWorld(); m.set(...ndc(cx, cy)); ray.setFromCamera(m, camera); const o = ray.ray.origin, d = ray.ray.direction;
    if (Math.abs(d.y) < 1e-4) return null; const t = (y - o.y) / d.y; if (t <= 0 || t > 20000) return null; return o.clone().addScaledVector(d, t); }
  // a grab starts on the land under the fingers; if that is sky, on a plane a little below the camera
  function startGrab(cx, cy) { const h = hitAt(...ndc(cx, cy)); const y = h ? h.point.y : camera.position.y - Math.max(20, aboveGround());
    const p = h ? h.point : onPlane(cx, cy, y); grab = p ? { y, p } : null; }
  function slideTo(cx, cy) { if (!grab) return; const q = onPlane(cx, cy, grab.y); if (!q) return;
    const dv = grab.p.clone().sub(q); dv.y = 0; const lim = Math.max(50, aboveGround() * 3); if (dv.length() > lim) dv.setLength(lim);
    camera.position.add(dv); const now = performance.now(), dt = Math.max(8, now - (vel.t || now)); vel.slide.copy(dv).divideScalar(dt); vel.t = now; }
  function zoomToward(target, f) {  // f < 1 moves closer
    const d = camera.position.clone().sub(target), L = d.length(); let nl = L * f; if (nl < 3) nl = 3; camera.position.copy(target).addScaledVector(d, nl / L); }
  const vel = { yaw: 0, pitch: 0, slide: new THREE.Vector3(), t: 0 }; let busyUntil = 0;
  const mid = () => { const v = [...ptrs.values()]; return [(v[0].x + v[1].x) / 2, (v[0].y + v[1].y) / 2, Math.hypot(v[0].x - v[1].x, v[0].y - v[1].y)]; };
  function busy() { busyUntil = performance.now() + 350; lowRes(true); }
  el.addEventListener("contextmenu", e => e.preventDefault());
  el.addEventListener("pointerdown", e => { el.setPointerCapture(e.pointerId); anim = null; closeHelp(); mapTouched(); closeAll(); clearTimeout(tapTimer); vel.yaw = vel.pitch = 0; vel.slide.set(0, 0, 0); vel.t = 0;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY, slide: e.button === 2 || e.shiftKey }); tapStart = ptrs.size === 1 ? { x: e.clientX, y: e.clientY, t: performance.now() } : null;
    if (ptrs.size === 1 && (e.button === 2 || e.shiftKey)) startGrab(e.clientX, e.clientY);
    if (ptrs.size === 2) { pinch = mid(); startGrab(pinch[0], pinch[1]); } busy(); });
  el.addEventListener("pointermove", e => { const p = ptrs.get(e.pointerId); if (!p) return; const dx = e.clientX - p.x, dy = e.clientY - p.y; busy();
    if (ptrs.size === 1) {
      if (p.slide) slideTo(e.clientX, e.clientY);
      else { const k = perPx(), now = performance.now(), dt = Math.max(8, now - (vel.t || now));
        if (phone.live) { phone.trim += dx * k; phone.trimmed = true; p.x = e.clientX; p.y = e.clientY; return; }  // lines the view up with what is really there
        look.yaw += dx * k; look.pitch += dy * k; const cl = v => Math.max(-0.002, Math.min(0.002, v)); vel.yaw = cl(dx * k / dt); vel.pitch = cl(dy * k / dt); vel.t = now; }
      p.x = e.clientX; p.y = e.clientY;
    } else if (ptrs.size === 2) { if (phone.follow) { phone.follow = null; phoneBar(); } p.x = e.clientX; p.y = e.clientY; const [mx, my, d] = mid();
      if (pinch[2] > 20 && d > 20 && grab) zoomToward(grab.p, pinch[2] / d);
      slideTo(mx, my); pinch = [mx, my, d]; } });
  const up = e => { if (!ptrs.delete(e.pointerId)) return;
    if (ptrs.size === 1) { const [q] = ptrs.values(); grab = null; if (q.slide) startGrab(q.x, q.y); }
    pinch = ptrs.size === 2 ? mid() : null; if (ptrs.size) tapStart = null;
    if (!ptrs.size) { grab = null; if (performance.now() - vel.t > 60) { vel.yaw = vel.pitch = 0; vel.slide.set(0, 0, 0); } }
    if (tapStart && Math.hypot(e.clientX - tapStart.x, e.clientY - tapStart.y) < 12 && performance.now() - tapStart.t < 300) {
      const now = performance.now(), cx = e.clientX, cy = e.clientY; clearTimeout(tapTimer);
      if (e.pointerType !== "mouse" && now - lastTap < 350) { flyTo(cx, cy); lastTap = 0; }
      else { lastTap = now; tapTimer = setTimeout(() => tapped(cx, cy), 360); } }
    tapStart = null; };
  el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
  el.addEventListener("dblclick", e => { clearTimeout(tapTimer); flyTo(e.clientX, e.clientY); });
  // a single tap on a trail shows its name for a moment
  let tapTimer = 0, toastTimer = 0;
  function tapped(cx, cy) { if (placing) { const h = hitAt(...ndc(cx, cy)); if (h) placeAt(h.point.x + W / 2, Hm - (h.point.z + Hm / 2)); return; }
    const p = pinUnder(cx, cy); if (p) readPin(p); else trailName(cx, cy); }
  function trailName(cx, cy) { const h = hitAt(...ndc(cx, cy)); if (!h) return;
    const x = h.point.x + W / 2, y = Hm - (h.point.z + Hm / 2), tol = Math.max(4, h.point.distanceTo(camera.position) * 0.04);
    let best = null, bd = tol;
    for (const t of L.trails) { if (/driveway/i.test(t.name) || !state.layers.trails) continue;
      if (isPossible(t) ? !state.layers.possible : (trailOff[t.name] || (t.name.includes("+") && t.name.split(" + ").every(n => trailOff[n])))) continue;
      const p = t.pts; for (let q = 1; q < p.length; q++) { const [ax, ay] = p[q - 1], [bx, by] = p[q], dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
        const f = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)), d = Math.hypot(ax + f * dx - x, ay + f * dy - y); if (d < bd) { bd = d; best = t.name; } } }
    if (!best) return; const tt = $("toast"); tt.textContent = best === "possible trail" ? "Possible trail" : best.split(" + ").map((n, q) => names[n] || (q ? nameOf(n).toLowerCase() : nameOf(n))).join(" and ") + (best.split(" + ").some(n => names[n]) ? "" : ", not named yet"); tt.style.width = "";
    tt.style.left = cx + "px"; tt.style.top = cy + "px"; tt.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { tt.hidden = true; }, 2200); }
  el.addEventListener("wheel", e => { e.preventDefault(); anim = null; busy();
    const h = hitAt(...ndc(e.clientX, e.clientY)), t = h ? h.point : onPlane(e.clientX, e.clientY, camera.position.y - Math.max(20, aboveGround()));
    const dy = e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY; if (t) zoomToward(t, Math.exp(Math.max(-0.5, Math.min(0.5, dy * 0.0015)))); }, { passive: false });
  const keys = new Set();
  addEventListener("keydown", e => { if (e.target.closest && e.target.closest("input, textarea")) return; keys.add(e.key.toLowerCase()); });
  addEventListener("keyup", e => keys.delete(e.key.toLowerCase())); addEventListener("blur", () => keys.clear());
  function keyMove(dt) { if (!keys.size) return; anim = null; busy(); const s = Math.max(8, aboveGround()) * 1.2 * dt, h = k => keys.has(k) ? 1 : 0;
    move((h("w") + h("arrowup") - h("s") - h("arrowdown")) * s, (h("d") + h("arrowright") - h("a") - h("arrowleft")) * s, (h("e") - h("q")) * s); }
  // after a flick, the look and the slide carry on and slow down over about a third of a second
  function coast(dt) { if (ptrs.size) return; const k = Math.exp(-dt / 0.25);
    if (Math.abs(vel.yaw) + Math.abs(vel.pitch) > 1e-5) { look.yaw += vel.yaw * dt * 1000; look.pitch += vel.pitch * dt * 1000; vel.yaw *= k; vel.pitch *= k; busy(); }
    if (vel.slide.lengthSq() > 1e-8) { const cap = Math.max(15, aboveGround()) / 1000; if (vel.slide.length() > cap) vel.slide.setLength(cap);  // metres per ms
      camera.position.addScaledVector(vel.slide, dt * 1000); vel.slide.multiplyScalar(k); busy(); } }
  // draw fewer pixels while the view is moving, full sharpness once it stops
  const fullDPR = Math.min(devicePixelRatio, 2), moveDPR = Math.min(fullDPR, 1.25); let lowNow = false;
  function lowRes(on) { if (on === lowNow || fullDPR <= moveDPR) return; lowNow = on; renderer.setPixelRatio(on ? moveDPR : fullDPR); }

  function resize() { const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); pinLayout(); }
  addEventListener("resize", resize); resize();
  if (wantExag !== 1) setExag(wantExag);
  camera.position.copy(w3(W / 2 - 700, -900, 1500)); aim(w3(W / 2, Hm / 2));
  // ---- controls along the edges: three round buttons at the bottom (Map, Features, Places). Each opens one tray, one tap deep:
  // the four map pictures above the buttons, feature icons up the right edge, a row of place names above the buttons.
  // One tray is open at a time, and a touch on the map closes it.
  const strips = { ground: $("ground"), map: $("map"), places: $("places") };
  function show(name, on) {
    for (const k in strips) { strips[k].hidden = !(on && k === name); document.querySelector(`#dock [data-open=${k}]`).setAttribute("aria-expanded", !strips[k].hidden); }
    tray(on && name === "map" ? "trails" : null); $("orbit").style.visibility = on ? "hidden" : "";  // out of the way of an open tray
  }
  function closeAll() { show(null, false); }
  $("dock").addEventListener("click", e => { const b = e.target.closest("button"); if (b) { show(b.dataset.open, strips[b.dataset.open].hidden); closeHelp(); stopPlacing(); } });

  const TRAILS = [...new Set(L.trails.map(t => t.name))].filter(n => !/driveway|\+/i.test(n) && n !== "possible trail");
  // the trails start without names, like the blank lines on the printed key; until one is written in, a trail goes by its colour
  let names = {}; try { const o = JSON.parse(localStorage.getItem("mc-names") || "{}"); for (const n of TRAILS) if (typeof o[n] === "string" && o[n]) names[n] = o[n]; } catch (err) {}
  const COLOUR = { "Longloop": "pink", "Deepwoods Fork": "yellow", "Old Highway": "purple", "South Loop": "orange", "Middle Trail": "blue", "Woodhill Moguls": "green" };
  // a trail's length along its drawn lines, shared stretches included; flat distance, so steep ground adds a little
  const miles = n => (L.trails.filter(t => t.name.split(" + ").includes(n)).reduce((d, t) => d + t.pts.reduce((a, v, q) => q ? a + Math.hypot(v[0] - t.pts[q - 1][0], v[1] - t.pts[q - 1][1]) : 0, 0), 0) / 1609.344).toFixed(2) + " mi";
  const nameOf = n => names[n] || (COLOUR[n] ? COLOUR[n][0].toUpperCase() + COLOUR[n].slice(1) + " trail" : "Trail");
  const dashSw = (c, on, off) => `repeating-linear-gradient(90deg,${c} 0 ${on}px,transparent ${on}px ${on + off}px)`;

  // Map: the ground picture. Features: five icons. Trees and shrubs share one, with a slider each. Trails opens the
  // legend, where a tap turns a trail on or off and the button beside it walks the camera along it; lines opens seven toggles.
  const GNAMES = [["lidar", "Lidar", "g_lidar.jpg"], ["u", "Summer", "g_u.jpg"], ["s", "Fall", "g_s.jpg"], ["w", "Winter", "g_w.jpg"]];
  const LINES = [["property", "Property line", "rgba(150,30,30,.6)"], ["walls", "Stone walls", dashSw("rgba(240,236,226,.85)", 4, 4)], ["streams", "Streams", "rgb(30,95,185)"],
    ["contours", "Contours", "#6e4623"], ["pins", "Place names", "#eef0ee"], ["mine", "My pins", "#ffb400"], ["buildings", "Building models", "#f1dd8f"]];
  const ICON = { veg: '<path d="M9 3 4 11h2.5l-3.5 5.5h12L11.5 11H14z"/><path d="M9 16.5V21"/><path d="M15 21c-.5-3 1-4.5 2.800-4.5S21.5 18 21 21z"/><path d="M3 21h18"/>', trails: '<path d="M4 20c3-4 1-8 5-10s7 0 11-6"/><circle cx="4" cy="20" r="1.5"/>', lines: '<path d="M3 17l5-5 4 3 9-9"/><path d="M3 21h18"/>',
    hills: '<path d="M2 19l6-9 4 5 3-4 7 8z"/>', height: '<path d="M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4"/>' };
  const LABEL = { trails: "Trails", lines: "Lines, names and buildings", veg: "Trees and shrubs", hills: "Hills, flat to stretched", height: "Height above ground" };
  const slider = (id, label, min, max, step) => `<label class="sl"><span>${label}</span><input type="range" id="${id}" min="${min}" max="${max}" step="${step}" aria-label="${label}"><b id="${id}V"></b></label>`;
  const TRAY = {
    trails: `<div class="stack">` + TRAILS.map(n => `<div class="row"><button class="tog" data-t="${n}" aria-pressed="${!trailOff[n]}"><i class="sw" style="background:${col(n)}"></i><span class="nm"></span><span class="mi">${miles(n)}</span></button><button class="goo" data-name="${n}"><svg viewBox="0 0 24 24"><path d="M4 20l1-4.5L16 4.5l3.5 3.5L8.5 19z"/><path d="M13.5 7l3.5 3.5"/></svg></button><button class="goo" data-walk="${n}"><svg viewBox="0 0 24 24"><circle cx="13" cy="4" r="1.8"/><path d="M12.5 8l-1 6 3 3 1 5M11.5 14l-2 4-3 3M12.5 8l-4 2-1 3.5M12.5 8l2.5 3.5 3.5 1"/></svg></button></div>`).join("") +
      `<button class="tog" data-k="possible" aria-pressed="${state.layers.possible}"><i class="sw" style="background:${dashSw("rgb(214,182,255)", 3, 4)}"></i>Possible trail<span class="mi">${miles("possible trail")}</span></button></div>`,
    lines: `<div class="stack">` + LINES.map(([k, t, c]) => `<button class="tog" data-k="${k}" aria-pressed="${state.layers[k]}"><i class="sw" style="background:${c}"></i>${t}</button>`).join("") + `</div>`,
    veg: slider("tr", "Trees", 0, 100, 5) + slider("sc", "Shrubs", 0, 100, 5), hills: slider("ex", "Hills", 0, 3, 0.25), height: slider("alt", "Height", 0.3, 3.5, 0.01) };
  $("ground").innerHTML = `<div class="bubbles">` + GNAMES.map(([k, t, im]) => `<button data-gr="${k}" aria-pressed="${k === ground}"><img src="${im}" alt="">${t}</button>`).join("") + `</div><button class="switch" id="wxSet" role="switch" aria-checked="${settings.weather}"><span>Show weather on map</span><i></i></button>`;
  $("map").innerHTML = Object.keys(ICON).map(k => `<div class="slot"><button class="ico" data-tray="${k}" aria-label="${LABEL[k]}" aria-expanded="false"><svg viewBox="0 0 24 24">${ICON[k]}</svg></button><div class="tray" data-of="${k}" hidden>${TRAY[k]}</div></div>`).join("");
  function tray(k) { for (const t of $("map").querySelectorAll(".tray")) { t.hidden = t.dataset.of !== k; t.previousSibling.setAttribute("aria-expanded", t.dataset.of === k); }
    if (k === "height") syncSliders(); }
  const iconLit = () => { $("map").querySelector("[data-tray=veg]").classList.toggle("lit", state.treeOp > 0 || state.scrubOp > 0);
    $("map").querySelector("[data-tray=hills]").classList.toggle("lit", state.exag !== 1); };
  $("map").addEventListener("click", async e => { const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.tray) { tray(b.getAttribute("aria-expanded") === "true" ? null : b.dataset.tray); return; }
    if (b.dataset.k) { const k = b.dataset.k; state.layers[k] = !state.layers[k]; b.setAttribute("aria-pressed", state.layers[k]);
      if (k === "pins") pinGroup.visible = state.layers.pins; else if (k === "mine") mineGroup.visible = state.layers.mine; else if (k === "buildings") bldGroup.visible = state.layers.buildings; else repaint(); saveSettings(); return; }
    if (b.dataset.name) { openName(b.dataset.name); return; }
    if (b.dataset.walk) { closeAll(); startWalk(b.dataset.walk); return; }
    if (b.dataset.t) { trailOff[b.dataset.t] = !trailOff[b.dataset.t]; b.setAttribute("aria-pressed", !trailOff[b.dataset.t]); saveSettings(); repaint(); } });
  $("ground").addEventListener("click", async e => { const b = e.target.closest("button"); if (!b) return;
    if (b.id === "wxSet") { settings.weather = !settings.weather; saveSettings(); wxApply(); return; }
    { closeAll(); const g = b.dataset.gr; if (g === ground) return;
      for (const x of $("ground").querySelectorAll("[data-gr]")) x.setAttribute("aria-pressed", x === b);
      $("res").textContent = "Loading the " + b.textContent.toLowerCase() + " picture…";
      try { await wholeFor(g); } catch (err) { b.setAttribute("aria-pressed", false); $("res").textContent = "That picture did not load"; return; }
      if (b.getAttribute("aria-pressed") !== "true") return;  // another choice was made while this one loaded
      ground = settings.ground = g; saveSettings(); $("res").textContent = RES; wxSnow(); repaint(); updateLOD(); } });
  const RES = "Windham · Vermont";
  // trees: how solid the tree tops are, 0 (off) to 100%. They load the first time they are needed.
  const setTr = v => { $("trV").textContent = v ? v + "%" : "off"; };
  $("tr").value = Math.round(state.treeOp * 100); setTr(+$("tr").value);
  $("tr").addEventListener("input", async e => { const v = +e.target.value; state.treeOp = v / 100; setTr(v); iconLit(); saveSettings();
    if (v && !veg) { $("trV").textContent = "loading…"; try { await loadVeg(); } catch (err) { $("trV").textContent = "did not load"; return; } setTr(+$("tr").value); }
    vegLook(); dirty = true; });
  // scrub and brush: its own slider, the same way
  const setSc = v => { $("scV").textContent = v ? v + "%" : "off"; };
  $("sc").value = Math.round(state.scrubOp * 100); setSc(+$("sc").value);
  $("sc").addEventListener("input", async e => { const v = +e.target.value; state.scrubOp = v / 100; setSc(v); iconLit(); saveSettings();
    if (v && !veg) { $("scV").textContent = "loading…"; try { await loadVeg(); } catch (err) { $("scV").textContent = "did not load"; return; } setSc(+$("sc").value); }
    vegLook(); dirty = true; });
  if (state.treeOp > 0 || state.scrubOp > 0) loadVeg().catch(() => {});
  // height above the ground (2 m to 3 km, spaced so low heights get most of the travel); it follows the camera while its tray is open
  const fmtAlt = a => a < 1000 ? Math.round(a) + " m" : (a / 1000).toFixed(1) + " km";
  function syncSliders() { const a = aboveGround(); $("alt").value = Math.log10(a); $("altV").textContent = fmtAlt(a); }
  $("alt").addEventListener("input", e => { anim = null; mapTouched(); const a = 10 ** +e.target.value; camera.position.y = groundY(camera.position) + a; $("altV").textContent = fmtAlt(a); busy(); });
  // hills: 0 is a flat map, 1× the true shape, up to 3× stretched
  const fmtEx = e => e ? e + "×" : "flat";
  $("ex").value = state.exag; $("exV").textContent = fmtEx(state.exag);
  let exPending = 0, exWant = state.exag;
  $("ex").addEventListener("input", e => { exWant = +e.target.value; $("exV").textContent = fmtEx(exWant); if (exPending) return;
    exPending = requestAnimationFrame(() => { exPending = 0; if (exWant === state.exag) return; const up = camera.position.y - groundY(camera.position);
      setExag(exWant); camera.position.y = groundY(camera.position) + up; pinLayout(); iconLit(); saveSettings(); dirty = true; busy(); }); });
  iconLit();

  // Places: viewpoints to stand at, and buildings to fly to. After each one a button offers to circle the building
  // or turn all the way round where you stand.
  const hb = buildings.find(b => b.name === "House");
  const hf = (u, v) => { const t = hb.angle * Math.PI / 180, c = Math.cos(t), s = Math.sin(t); return [hb.ox + u * c + v * s, hb.oy + u * s - v * c]; };
  function downhill(x, y) {  // the bearing where the land falls away most within 60 m, so a standpoint looks out over the view
    let best = 0, lo = Infinity; for (let a = 0; a < 24; a++) { const t = a / 24 * 2 * Math.PI; let s = 0; for (const r of [20, 40, 60]) s += gAt(x + Math.sin(t) * r, Hm - (y + Math.cos(t) * r));
      if (s < lo) { lo = s; best = t; } } return best; }
  // stand a few metres uphill of a spot (a patio's middle), a little above eye height, and look out over it
  function stand(x, y, back, eye, t = downhill(x, y)) { const sx = Math.sin(t), sy = Math.cos(t), p = w3(x - sx * back, y - sy * back, eye),
      to = w3(x + sx * 30, y + sy * 30, 0); fly(p, to, 1400); return { stand: p }; }
  const cab = buildings.find(b => b.name === "Cabin"), canTilt = "DeviceOrientationEvent" in window && matchMedia("(pointer: coarse)").matches;
  const VIEWS = [
    { name: "Whole property", go: () => { fly(w3(W / 2 - 700, -900, 1500), w3(W / 2, Hm / 2, 0)); return { around: w3(W / 2, Hm / 2, 0), what: "the property" }; } },
    { name: "House, cabin and barn", go: () => { const k = Math.min(2, Math.max(1, 0.9 / camera.aspect)); fly(w3(homeC[0] + 65 * k, homeC[1] - 120 * k, 65 * k), w3(homeC[0], homeC[1] - 12, 0));
      return { around: w3(homeC[0], homeC[1] - 12, 0), what: "the buildings" }; } },
    hb && { name: "From the fire pit patio", go: () => stand(...hf(-7.8, 8.5), 3.0, 2.4) },
    hb && { name: "From the side patio", go: () => { const [x, y] = hf(14, 21.6), [hx, hy] = bc(hb); return stand(x, y, 0, 1.7, Math.atan2(x - hx, y - hy)); } },
    cab && { name: "From the cabin", go: () => { const [x, y] = bc(cab), [hx, hy] = bc(hb), t = Math.atan2(hx - x, hy - y);  // from the cabin's door side, looking to the house
      const p = w3(x + Math.sin(t) * 10, y + Math.cos(t) * 10, EYE), to = w3(hx, hy, 3); fly(p, to, 1400); return { stand: p }; } },
    { name: "Straight down", go: () => { const t = focus(); fly(new THREE.Vector3(t.x, t.y + 900, t.z + 0.5), t); return null; } },
  ].filter(Boolean);
  const RANK = n => { const i = ["House", "Barn", "Cabin", "Old foundation"].indexOf(n); return i < 0 ? 9 : i; };
  const OBJ = PLACES.slice().sort((a, b) => RANK(a.name) - RANK(b.name));
  $("places").innerHTML = `<button class="card add">＋ Drop a pin</button>` + (canTilt ? `<button class="card" data-phone>Look around with your phone</button>` : "") + VIEWS.map((v, i) => `<button class="card" data-v="${i}">${v.name.replace(/^From the (.)/, (m, c) => c.toUpperCase())}</button>`).join("") + `<button class="card" data-stake hidden>Snow stake</button>` +
    OBJ.map((p, i) => `<button class="card" data-o="${i}">${p.name}</button>`).join("");
  $("places").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; closeAll(); stopOrbit();
    if (b.classList.contains("add")) { startPlacing(null); return; }
    if ("phone" in b.dataset) { if (!phone.on) startPhone(); return; }
    if ("stake" in b.dataset) { offerOrbit(null); goStake(); return; }
    if (b.dataset.pin) { const p = mine.find(q => q.id === b.dataset.pin); goPin(p); return; }
    let o; if (b.dataset.v) o = VIEWS[+b.dataset.v].go(); else { const pl = OBJ[+b.dataset.o]; goPlace(pl); o = { around: w3(pl.x, pl.y, pl.ring ? 0.5 : 3), what: pl.name.replace(/^Old/, "the old").replace(/^(House|Barn|Cabin)$/, s => "the " + s.toLowerCase()) }; }
    offerOrbit(o); });

  // circling: the camera keeps its height and distance and goes once round the spot in about 40 seconds.
  // Turning round: the camera stays put and turns a full circle in about 30 seconds. Any touch on the map stops either.
  let orbitOffer = null, orbiting = false;
  function offerOrbit(o) { if (phone.on) o = null; orbitOffer = o; orbiting = false; $("orbit").hidden = !o; if (o) $("orbit").textContent = o.stand ? "⟳ Look all the way round" : `⟳ Circle ${o.what}`; }
  function stopOrbit() { if (orbiting) { orbiting = false; anim = null; } if (orbitOffer) offerOrbit(orbitOffer); }
  function mapTouched() { if (orbiting) stopOrbit(); else offerOrbit(null); }
  $("orbit").addEventListener("click", () => {
    if (orbiting) { stopOrbit(); return; }
    const o = orbitOffer; if (!o) return; orbiting = true; $("orbit").textContent = "■ Stop";
    if (o.stand) { const s = performance.now(), y0 = look.yaw;
      anim = now => { look.yaw = y0 + (now - s) / 30000 * 2 * Math.PI; if (now - s > 30000) { anim = null; orbiting = false; offerOrbit(o); } };
      return; }
    const c = o.around, d = camera.position.clone().sub(c), r = Math.max(15, Math.hypot(d.x, d.z)), hgt = d.y, a0 = Math.atan2(d.x, d.z), s = performance.now(), dur = 40000;
    anim = now => { const a = a0 + (now - s) / dur * 2 * Math.PI; camera.position.set(c.x + Math.sin(a) * r, c.y + hgt, c.z + Math.cos(a) * r); aim(c);
      if (now - s > dur) { anim = null; orbiting = false; offerOrbit(o); } };
  });

  // ---- names for the trails, and pins with a note and a photo. Both are kept on this device only (names in local storage,
  // pins in the browser's database, which has room for photos). "Reset to defaults" leaves them alone.
  const iOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1), android = /Android/.test(navigator.userAgent);
  const installed = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const esc = t => String(t).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  function nameRows() { for (const b of $("map").querySelectorAll("[data-t]")) { const n = b.dataset.t, s = b.querySelector(".nm"), row = b.parentNode; s.textContent = names[n] || ""; s.classList.toggle("blank", !names[n]);
    b.setAttribute("aria-label", nameOf(n)); row.querySelector("[data-name]").setAttribute("aria-label", `Name the ${COLOUR[n] || ""} trail`); row.querySelector("[data-walk]").setAttribute("aria-label", "Walk " + nameOf(n)); } }
  nameRows();
  // iPhones clear what a page saved after a week without a visit, unless it's on the home screen
  const keepNote = () => iOS && !installed() ? `<p class="lab">On an iPhone, save this map to the home screen first (under ?) and write there. Safari can clear what's saved here if you don't visit for a week.</p>` : "";
  const kept = () => { try { navigator.storage.persist().catch(() => {}); } catch (err) {} };
  let editing = null, draft = null;
  function openEdit(html, save, cancel, yes) { if (editing) editing.cancel(); closeAll(); closeHelp(); offerOrbit(null); $("edit").innerHTML = html + (yes ? "" : keepNote()) + `<div class="acts"><button type="button" data-e="no">Cancel</button><button class="yes">${yes || "Save"}</button></div>`; $("edit").hidden = false; editing = { save, cancel: cancel || (() => {}) }; }
  function closeEdit() { if (document.activeElement) document.activeElement.blur(); $("edit").hidden = true; $("edit").innerHTML = ""; editing = null; scrollTo(0, 0); }
  $("edit").addEventListener("submit", async e => { e.preventDefault(); const w = editing; if (!w || w.busy) return; w.busy = true; let ok = false; try { ok = await w.save(); } catch (err) { say("This browser wouldn't save that. Private browsing or a full phone can cause it."); } w.busy = false; if (ok && editing === w) closeEdit(); });
  $("edit").addEventListener("click", e => { const b = e.target.closest("[data-e]"); if (!b || !editing) return; if (b.dataset.e === "no") { const w = editing; closeEdit(); w.cancel(); } });
  function openName(n) { openEdit(`<h2><i class="sw" style="background:${col(n)}"></i>Name this trail</h2><input type="text" id="nameIn" maxlength="32" enterkeyhint="done" placeholder="Write a name" aria-label="Trail name" value="${esc(names[n] || "")}">`, () => {
      const v = $("nameIn").value.trim(), was = names[n]; if (v) names[n] = v; else delete names[n];
      try { localStorage.setItem("mc-names", JSON.stringify(names)); } catch (err) { if (was) names[n] = was; else delete names[n]; throw err; }
      nameRows(); kept(); show("map", true); return true; }, () => show("map", true)); $("nameIn").focus(); }

  // ---- a request for a change to this map, saved as a ticket in the owner's Google Sheet by requests/Code.gs. The words stay in this browser
  // until the sheet has answered, so a lost signal or a closed page doesn't lose them. The id lets the sheet drop a second copy of the same request.
  let asked = {}; try { asked = JSON.parse(localStorage.getItem("mc-request") || "{}") || {}; } catch (err) {}
  function keepAsked() { try { localStorage.setItem("mc-request", JSON.stringify(asked)); } catch (err) {} }
  function openRequest() { openEdit(`<h2>Request a change or addition</h2><textarea id="askT" rows="5" maxlength="1000" placeholder="What should the map do differently?" aria-label="Your request">${esc(asked.text || "")}</textarea><input type="text" id="askN" maxlength="40" autocomplete="name" placeholder="Your name (optional)" aria-label="Your name, optional" value="${esc(asked.from || "")}"><p class="lab" id="askS" role="status">Sent with your screen size.</p>`, sendRequest, null, "Send");
    $("edit").oninput = () => { if (!$("askT")) return; const text = $("askT").value, from = $("askN").value; if (text !== asked.text) asked.id = ""; asked = { ...asked, text, from }; keepAsked(); }; $("askT").focus(); }
  async function sendRequest() { const note = t => { if ($("askS")) $("askS").textContent = t; }, yes = $("edit").querySelector(".yes"), text = $("askT").value.trim(), from = $("askN").value.trim();
    if (text.length < 3) { note("Write your request first."); $("askT").focus(); return false; }
    asked = { text, from, id: asked.id || Date.now().toString(36) + Math.random().toString(36).slice(2, 10).padEnd(8, "0") }; keepAsked(); const id = asked.id;
    const stop = new AbortController(), late = setTimeout(() => stop.abort(), 25000); const hold = on => { for (const f of [$("askT"), $("askN")]) if (f) f.readOnly = on; yes.disabled = on; yes.textContent = on ? "Sending…" : "Send"; }; hold(true); let a = null;
    // sent as plain text because the script can't answer the permission check browsers make before sending JSON to another site
    try { const r = await fetch(REQUEST_URL, { method: "POST", headers: { "Content-Type": "text/plain" }, body: JSON.stringify({ id, text, from, screen: `${innerWidth} x ${innerHeight}, ${touch ? "touch" : "mouse"}` }), signal: stop.signal }); a = await r.json(); } catch (err) {} finally { clearTimeout(late); }
    if (a && a.ok) { if (asked.id === id) { asked = { from }; keepAsked(); } if ($("askT")) say(`Request ${a.ticket} saved. Thank you.`); return true; }
    if (yes.isConnected) { hold(false); note(a && a.why === "full" ? "Too many requests today. Yours is kept here to send tomorrow." : "That didn't send. Your words are kept here, so try again when you have a signal."); } return false; }

  const pinDB = new Promise((yes, no) => { const r = indexedDB.open("maple-chase", 1); r.onupgradeneeded = () => r.result.createObjectStore("pins", { keyPath: "id" }); r.onsuccess = () => yes(r.result); r.onerror = () => no(r.error); }); pinDB.catch(() => {});
  const pinStore = async (mode, f) => { const db = await pinDB; return new Promise((yes, no) => { const t = db.transaction("pins", mode), r = f(t.objectStore("pins")); t.oncomplete = () => yes(r.result); t.onerror = t.onabort = () => no(t.error); }); };
  let mine = []; const v3 = new THREE.Vector3();
  function mineSprite(c, pin, cy) { const tex = new THREE.CanvasTexture(c); tex.encoding = THREE.sRGBEncoding; tex.minFilter = THREE.LinearFilter; const sp = new THREE.Sprite(new THREE.SpriteMaterial({ fog: false, map: tex, depthTest: false, sizeAttenuation: false, transparent: true }));
    sp.center.set(0.5, cy); sp.userData = { pin, w: c.width, h: c.height, label: cy < 0 }; sp.renderOrder = cy < 0 ? 14 : 13; mineGroup.add(sp); }
  function drawMine() { for (const sp of mineGroup.children.slice()) { mineGroup.remove(sp); sp.material.map.dispose(); sp.material.dispose(); }
    for (const pin of draft && !mine.includes(draft) ? [...mine, draft] : mine) {
      const c = document.createElement("canvas"), g = c.getContext("2d"); c.width = 52; c.height = 68; g.beginPath(); g.moveTo(26, 65); g.bezierCurveTo(20, 52, 4, 42, 4, 25); g.arc(26, 25, 22, Math.PI, 0); g.bezierCurveTo(48, 42, 32, 52, 26, 65); g.closePath(); g.fillStyle = "#ffb400"; g.fill(); g.lineWidth = 3; g.strokeStyle = "rgba(16,19,20,.9)"; g.stroke(); g.beginPath(); g.arc(26, 25, 8, 0, 7); g.fillStyle = "#101314"; g.fill(); mineSprite(c, pin, 3 / 68);
      if (!pin.title) continue; const t = pin.title.length > 22 ? pin.title.slice(0, 21).trim() + "…" : pin.title, l = document.createElement("canvas"), k = l.getContext("2d"), font = "600 30px Figtree, system-ui, sans-serif"; k.font = font; l.width = Math.ceil(k.measureText(t).width) + 28; l.height = 46; k.font = font; k.fillStyle = "rgba(16,19,20,.85)"; k.beginPath(); k.roundRect ? k.roundRect(0, 0, l.width, 46, 12) : k.rect(0, 0, l.width, 46); k.fill(); k.fillStyle = "#eef0ee"; k.fillText(t, 14, 33); mineSprite(l, pin, -70 / 46); }
    pinLayout();
    $("places").querySelectorAll("[data-pin]").forEach(b => b.remove()); $("places").querySelector(".add").insertAdjacentHTML("afterend", mine.map(p => `<button class="card" data-pin="${p.id}"><i></i>${esc(p.title || "Pin")}</button>`).join("")); }
  // the pin under a tap, if any: markers are drawn over everything, so the nearest one on screen wins
  function pinUnder(cx, cy) { if (!mineGroup.visible) return null; const r = el.getBoundingClientRect(), s = pinScale(); let best = null, bd = 26; camera.updateMatrixWorld();
    for (const sp of mineGroup.children) { if (sp.userData.label || sp.userData.pin === draft) continue; v3.copy(sp.position).project(camera); if (v3.z >= 1) continue; const d = Math.hypot((v3.x + 1) / 2 * r.width + r.left - cx, (1 - v3.y) / 2 * r.height + r.top - 38 * s - cy); if (d < bd) { bd = d; best = sp.userData.pin; } } return best; }
  let placing = null, pinAtFix = false;
  function startPlacing(pin) { closeAll(); closeHelp(); endWalk(); stopOrbit(); offerOrbit(null); placing = { pin }; $("placing").innerHTML = `Tap the map where the pin goes<div class="acts"><button data-p="here">Where I'm standing</button><button data-p="no">Cancel</button></div>`; $("placing").hidden = false; }
  function stopPlacing() { placing = null; pinAtFix = false; $("placing").hidden = true; }
  $("placing").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; if (b.dataset.p === "no") { stopPlacing(); return; }
    if (meAt) { placeAt(meAt[0], meAt[1]); return; } pinAtFix = true; if (meWatch === null) $("here").click(); else say("Still looking for GPS."); });
  async function placeAt(x, y) { if (!placing) return; const old = placing.pin; stopPlacing(); if (x < 0 || x > W || y < 0 || y > Hm) return; x = +x.toFixed(1); y = +y.toFixed(1);
    if (!old) { draft = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), x, y, title: "", note: "", photo: null, at: Date.now() }; drawMine(); writePin(draft); return; }
    const was = [old.x, old.y]; old.x = x; old.y = y; try { await pinStore("readwrite", s => s.put(old)); } catch (err) { [old.x, old.y] = was; say("The new spot couldn't be saved."); } drawMine(); readPin(old); }
  // a photo is shrunk to 1600 pixels before it's saved, which also drops the location data inside it
  async function shrink(file) { const url = URL.createObjectURL(file); try { const im = new Image(); im.src = url; await im.decode(); const k = Math.min(1, 1600 / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement("canvas"); c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k); c.getContext("2d").drawImage(im, 0, 0, c.width, c.height); return c.toDataURL("image/jpeg", 0.82); } finally { URL.revokeObjectURL(url); } }
  function writePin(pin) { let photo = pin.photo, work = null; const fresh = pin === draft, form = $("edit");
    openEdit(`<h2>${fresh ? "New pin" : "Edit pin"}</h2><input type="text" id="pinT" maxlength="40" placeholder="What's here?" aria-label="Title" value="${esc(pin.title)}"><textarea id="pinN" rows="3" maxlength="2000" placeholder="Add a note" aria-label="Note">${esc(pin.note)}</textarea><div class="snap"></div>`,
      async () => { if (work) await work; const p2 = { ...pin, title: $("pinT").value.trim(), note: $("pinN").value.trim(), photo }; await pinStore("readwrite", s => s.put(p2)); Object.assign(pin, p2);
        if (fresh) { mine.push(pin); draft = null; } if (!state.layers.mine) { state.layers.mine = mineGroup.visible = true; $("map").querySelector("[data-k=mine]").setAttribute("aria-pressed", true); saveSettings(); } drawMine(); kept(); if (!fresh) readPin(pin); return true; },
      () => { if (fresh) { draft = null; drawMine(); } else readPin(pin); });
    const snap = () => { const s = form.querySelector(".snap"); if (!s) return; s.innerHTML = (photo ? `<img src="${photo}" alt="The photo on this pin">` : "") + `<label class="photo">${photo ? "Change photo" : "Add a photo"}<input type="file" accept="image/*"></label>` + (photo ? `<button type="button" class="drop">Remove</button>` : "");
      s.querySelector("input").onchange = e => { const f = e.target.files[0]; if (!f) return; s.querySelector(".photo").firstChild.textContent = "Getting it ready…"; work = shrink(f).then(u => { photo = u; }, () => say("That photo couldn't be opened. Try another one.")).then(() => { work = null; snap(); }); };
      if (photo) s.querySelector(".drop").onclick = () => { photo = null; snap(); }; }; snap(); }
  let reading = null;
  function goPin(pin) {  // fly there and open it, with the pin in the upper part of the screen, clear of its card
    const t = w3(pin.x, pin.y, 0.5), d = camera.position.clone().sub(t); d.y = 0; if (d.length() < 1) d.set(1, 0, 1); d.setLength(70); const to = t.clone().add(d); to.y = Math.max(t.y, groundY(to)) + 40;
    const a = lookAt(to, t), q = a.pitch - camera.fov * Math.PI / 180 * 0.27, c = Math.cos(q) * 50; fly(to, to.clone().add(new THREE.Vector3(-Math.sin(a.yaw) * c, Math.sin(q) * 50, -Math.cos(a.yaw) * c)), 1000); readPin(pin); }
  function closePin() { reading = null; $("pin").hidden = true; $("pin").innerHTML = ""; }
  function readPin(pin) { closeAll(); closeHelp(); offerOrbit(null); endWalk(); reading = pin; $("pin").innerHTML = `<button class="x" data-r="x" aria-label="Close">✕</button><h2>${esc(pin.title || "Pin")}</h2><div class="lab">${new Date(pin.at).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" })}</div>` +
      (pin.note ? `<div class="note">${esc(pin.note)}</div>` : "") + (pin.photo ? `<img src="${pin.photo}" alt="Photo of ${esc(pin.title || "this spot")}">` : "") + `<div class="acts"><button data-r="edit">Edit</button><button data-r="move">Move</button><button data-r="del">Delete</button></div>`; $("pin").hidden = false; }
  $("pin").addEventListener("click", async e => { const pin = reading; if (!pin) return; if (e.target.tagName === "IMG") { $("big").innerHTML = `<img src="${pin.photo}" alt="">`; $("big").hidden = false; return; }
    const b = e.target.closest("button"); if (!b) return; const r = b.dataset.r; if (r === "x") closePin(); else if (r === "edit") { closePin(); writePin(pin); } else if (r === "move") { closePin(); startPlacing(pin); }
    else if (!b.classList.contains("sure")) { b.classList.add("sure"); b.textContent = "Tap to delete"; setTimeout(() => { if (b.isConnected) { b.classList.remove("sure"); b.textContent = "Delete"; } }, 4000); }
    else { try { await pinStore("readwrite", s => s.delete(pin.id)); } catch (err) { say("That pin couldn't be deleted."); return; } mine = mine.filter(p => p !== pin); closePin(); drawMine(); } });
  $("big").addEventListener("click", () => { $("big").hidden = true; $("big").innerHTML = ""; });
  pinStore("readonly", s => s.getAll()).then(a => { mine = a.sort((p, q) => p.at - q.at); drawMine(); }, () => {});

  // ---- walk a trail: the camera goes along it at eye height, looking where the trail leads. Dragging looks around without
  // stopping; the view swings back ahead a moment after you let go. The bar at the bottom pauses, changes speed or ends it.
  let walk = null;
  function trailPath(name) {  // one line through all of a trail's pieces: the order and directions that leave the shortest gaps, as points 2 m apart
    const all = L.trails.filter(t => t.name.split(" + ").includes(name)).map(t => t.pts);
    const D = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), size = p => p.reduce((d, v, q) => q ? d + D(v, p[q - 1]) : 0, 0), ends = p => [p[0], p[p.length - 1]]; let best = null;
    const S = all.filter(p => { const d = size(p); return d > 5 && (d > 40 || all.some(o => o !== p && ends(o).some(a => ends(p).some(b => D(a, b) < 12)))); });  // short side spurs left out
    for (let f = 0; f < S.length; f++) for (const rev of [0, 1]) { const left = S.slice(), run = [rev ? S[f].slice().reverse() : S[f]]; left.splice(f, 1); let gap = 0;
      while (left.length) { const end = run[run.length - 1][run[run.length - 1].length - 1]; let k = 0, r = 0, m = Infinity; left.forEach((p, q) => { const a = D(end, p[0]), b = D(end, p[p.length - 1]); if (a < m) { m = a; k = q; r = 0; } if (b < m) { m = b; k = q; r = 1; } }); gap += m; run.push(r ? left[k].slice().reverse() : left[k]); left.splice(k, 1); }
      if (!best || gap < best.gap) best = { gap, run }; }
    const raw = []; best.run.forEach((p, q) => p.forEach((v, r) => raw.push([v[0], v[1], q && !r ? D(raw[raw.length - 1], v) : 0])));  // third value: a gap jumped to reach this point
    const P_ = []; for (let q = 1; q < raw.length; q++) { const a = raw[q - 1], b = raw[q], d = D(a, b), n = Math.max(1, Math.round(d / 2)); for (let k = 0; k < n; k++) { const f = k / n; P_.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, b[2] > 20 ? Math.min(14, b[2] * 0.25) * Math.sin(f * Math.PI) : 0]); } }  // over a gap the camera lifts and settles again
    const last = raw[raw.length - 1]; P_.push([last[0], last[1], 0]); const at_ = q => P_[Math.max(0, Math.min(P_.length - 1, q))], out = [];
    for (let q = 0; q < P_.length; q++) { const o = [0, 0, 0]; let w = 0; for (let k = -4; k <= 4; k++) { const v = at_(q + k), g = Math.exp(-k * k / 8); w += g; for (let c = 0; c < 3; c++) o[c] += v[c] * g; } out.push(o.map(v => v / w)); }  // corners rounded off
    let s = 0; out.forEach((v, q) => { if (q) s += D(v, out[q - 1]); v[3] = s; v[4] = gAt(v[0], Hm - v[1]); }); return out; }
  function pathAt(P_, s) { let lo = 0, hi = P_.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (P_[m][3] <= s) lo = m; else hi = m; } const a = P_[lo], b = P_[hi], f = Math.min(1, Math.max(0, (s - a[3]) / Math.max(1e-6, b[3] - a[3]))); return a.map((v, k) => v + (b[k] - v) * f); }
  const walkEye = s => { let z = 0; for (let k = -3; k <= 3; k++) z += pathAt(walk.path, s + k * 1.5)[4]; const p = pathAt(walk.path, s); return w3(p[0], p[1]).setY(Math.max(z / 7, p[4] - 0.4) * state.exag + snowUp + EYE + 0.1 + p[2]); };
  function walkAim(s) { const a = walkEye(s), b = walkEye(Math.min(walk.len, s + 9)), c = walkEye(Math.min(walk.len, s + 16)), t = b.clone().lerp(c, 0.5); if (t.distanceTo(a) < 1) return null; const o = lookAt(a, t); o.pitch = o.pitch * 0.7 - 0.06; return o; }
  function startWalk(name) { stopPlacing(); closePin(); stopOrbit(); offerOrbit(null); const path = trailPath(name); slim = 0.33; walk = { name, path, len: path[path.length - 1][3], s: 0, speed: walk ? walk.speed : 1, play: true, ready: false, off: 0, offP: 0 };
    if (trailOff[name]) { trailOff[name] = false; $("map").querySelector(`[data-t="${name}"]`).setAttribute("aria-pressed", true); saveSettings(); } repaint();
    const p = walkEye(0), a = walkAim(0), t = p.clone().add(new THREE.Vector3(-Math.sin(a.yaw) * 20, Math.tan(a.pitch) * 20, -Math.cos(a.yaw) * 20)); walk.yaw = a.yaw; walk.pitch = a.pitch; fly(p, t, 1800); walk.fly = anim; walkBar(); }
  function endWalk(done) { if (!walk) return; const w = walk; walk = null; slim = 1; repaint(); $("walk").hidden = true; if (done) { say(`That's the end of ${names[w.name] || "the " + nameOf(w.name).toLowerCase()}.`); offerOrbit({ stand: camera.position.clone() }); } }
  function walkBar() { $("walk").hidden = !walk; if (!walk) return; $("walk").querySelector("b").textContent = nameOf(walk.name); const b = $("walk").querySelectorAll("button"); b[0].textContent = walk.play ? "❚❚" : "▶"; b[0].setAttribute("aria-label", walk.play ? "Pause" : "Go on"); b[1].textContent = walk.speed + "×"; }
  $("walk").addEventListener("click", e => { const b = e.target.closest("button"); if (!b || !walk) return; if (b.dataset.w === "stop") { endWalk(); return; } if (b.dataset.w === "play") walk.play = !walk.play; else walk.speed = walk.speed >= 4 ? 1 : walk.speed * 2; walkBar(); });
  function walkStep(dt) { if (!walk) return;
    if (!walk.ready) { if (anim === walk.fly) return; if (anim) { endWalk(); return; } walk.ready = true; }  // still flying to the start
    if (anim || keys.size) { endWalk(); return; }  // another move was chosen
    const held = ptrs.size > 0; if (walk.play) walk.s = Math.min(walk.len, walk.s + dt * 4 * walk.speed);  // 4 m a second at 1x, about a run
    const a = walkAim(walk.s); if (a) { let d = a.yaw - walk.yaw; d -= Math.round(d / (2 * Math.PI)) * 2 * Math.PI; const k = 1 - Math.exp(-dt * 1.6 * Math.sqrt(walk.speed)); walk.yaw += d * k; walk.pitch += (a.pitch - walk.pitch) * k; }
    if (held || !walk.play) { walk.off = look.yaw - walk.yaw; walk.offP = look.pitch - walk.pitch; } else { const k = Math.exp(-dt * 1.2); walk.off -= Math.round(walk.off / (2 * Math.PI)) * 2 * Math.PI; walk.off *= k; walk.offP *= k; look.yaw = walk.yaw + walk.off; look.pitch = walk.pitch + walk.offP; }
    camera.position.copy(walkEye(walk.s)); if (walk.play) busy(); if (walk.s >= walk.len) endWalk(true); }

  // ---- where am I: a blue dot from the phone's own GPS, with a ring as wide as the phone's stated error. The position stays in
  // this page; nothing is sent anywhere. Latitude and longitude go to map metres with the Vermont state plane projection.
  function toMap(lat, lon) { const D = Math.PI / 180, a = 6378137, f = 1 / 298.257222101, e2 = f * (2 - f), ep = e2 / (1 - e2), k0 = 0.999964286, p = lat * D;
    const M = t => a * ((1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256) * t - (3 * e2 / 8 + 3 * e2 ** 2 / 32 + 45 * e2 ** 3 / 1024) * Math.sin(2 * t) + (15 * e2 ** 2 / 256 + 45 * e2 ** 3 / 1024) * Math.sin(4 * t) - 35 * e2 ** 3 / 3072 * Math.sin(6 * t));
    const N = a / Math.sqrt(1 - e2 * Math.sin(p) ** 2), T = Math.tan(p) ** 2, C = ep * Math.cos(p) ** 2, A = (lon + 72.5) * D * Math.cos(p);
    const E = 500000 + k0 * N * (A + (1 - T + C) * A ** 3 / 6 + (5 - 18 * T + T * T + 72 * C - 58 * ep) * A ** 5 / 120), Nn = k0 * (M(p) - M(42.5 * D) + N * Math.tan(p) * (A * A / 2 + (5 - T + 9 * C + 4 * C * C) * A ** 4 / 24 + (61 - 58 * T + T * T + 600 * C - 330 * ep) * A ** 6 / 720));
    return [E - 483136, Nn - 69211]; }
  function say(msg) { const t = $("toast"); t.textContent = msg; t.style.left = "50%"; t.style.top = "45%"; t.style.width = "min(300px, 80vw)"; t.style.textAlign = "center"; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; t.style.width = ""; }, 5000); }
  function placeMe() { if (!me || !meAt) return; const [x, y, r] = meAt, n = Hm - y, p = P(x, n, gAt(x, n) * state.exag + snowUp); me.dot.position.set(p[0], p[1] + 1, p[2]);
    const q = me.ring.geometry.attributes.position; q.setXYZ(0, p[0], p[1] + 0.5, p[2]); for (let k = 0; k <= 48; k++) { const a = k / 48 * 2 * Math.PI, X = Math.min(W, Math.max(0, x + Math.cos(a) * r)), N_ = Math.min(Hm, Math.max(0, n + Math.sin(a) * r)), v = P(X, N_, gAt(X, N_) * state.exag + snowUp); q.setXYZ(k + 1, v[0], v[1] + 0.5, v[2]); } q.needsUpdate = true; dirty = true; }
  function hereOff() { pinAtFix = false; phone.follow = null; phoneBar(); if (meWatch !== null) navigator.geolocation.clearWatch(meWatch); meWatch = null; meAt = null; if (me) { me.dot.visible = me.ring.visible = false; } $("here").classList.remove("wait"); $("here").setAttribute("aria-pressed", "false"); dirty = true; }
  function hereFix(g) { const [x, y] = toMap(g.coords.latitude, g.coords.longitude); $("here").classList.remove("wait");
    if (x < 0 || x > W || y < 0 || y > Hm) { const d = Math.hypot(x - Math.min(W, Math.max(0, x)), y - Math.min(Hm, Math.max(0, y))) / 1609.34; hereOff(); say(`You're ${d < 10 ? d.toFixed(1) : Math.round(d)} miles off this map. Your dot shows up once you're on it.`); return; }
    if (!me) { const c = document.createElement("canvas"); c.width = c.height = 64; const k = c.getContext("2d"); k.beginPath(); k.arc(32, 32, 26, 0, 7); k.fillStyle = "#fff"; k.fill(); k.beginPath(); k.arc(32, 32, 19, 0, 7); k.fillStyle = "#1a7cff"; k.fill();
      const dot = new THREE.Sprite(new THREE.SpriteMaterial({ fog: false, map: new THREE.CanvasTexture(c), depthTest: false, sizeAttenuation: false, transparent: true })); dot.scale.set(0.035, 0.035, 1); dot.renderOrder = 12;
      const rg = new THREE.BufferGeometry(); rg.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(150), 3)); const ix = []; for (let q = 0; q < 48; q++) ix.push(0, q + 2, q + 1); rg.setIndex(ix);
      const ring = new THREE.Mesh(rg, new THREE.MeshBasicMaterial({ fog: false, color: 0x1a7cff, transparent: true, opacity: 0.28, depthTest: false, side: THREE.DoubleSide })); ring.renderOrder = 11; ring.frustumCulled = false; scene.add(ring, dot); me = { dot, ring }; }
    meAt = [x, y, Math.min(200, Math.max(2, g.coords.accuracy || 10))]; me.dot.visible = me.ring.visible = true; placeMe();
    if (phone.on && (meFirst || phone.follow)) { if (meFirst) say(`You're here, give or take ${Math.round(meAt[2] * 3.281)} ft.`); meFirst = false; standAtMe(); }
    if (meFirst) { meFirst = false; const t = w3(x, y), q = t.clone().add(new THREE.Vector3(0, 70, 55)); fly(q, t, 1500); say(`You're here, give or take ${Math.round(meAt[2] * 3.281)} ft.`); }
    if (pinAtFix) placeAt(x, y); }
  $("here").addEventListener("click", () => { if (meWatch !== null) { hereOff(); return; }
    if (!navigator.geolocation) { say("This browser can't share your location."); return; } mapTouched(); meFirst = true; $("here").classList.add("wait"); $("here").setAttribute("aria-pressed", "true");
    meWatch = navigator.geolocation.watchPosition(hereFix, err => { if (err.code === 1) { hereOff(); say("Location is turned off for this page. Allow it in your browser's settings for this site, then tap again."); } else if (!meAt) say("Still looking for GPS. It works best under open sky."); }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 }); });
  // ---- look around with the phone: the view turns and tilts as the phone does, like holding up a window onto the map.
  // Two readings are combined. The motion sensors give a smooth attitude whose north is arbitrary; the compass gives a rough, jumpy
  // north. phone.off, the turn from the first to the second, follows the compass slowly, so the view stays steady. A sideways drag
  // adds phone.trim on top. Everything stays in this page. iPhones ask permission, and only from inside a tap.
  // Both kinds of phone measure from magnetic north, which here is 13.4 degrees west of true north (World Magnetic Model 2025, for
  // 2027; it shrinks by 0.07 a year). The map's grid takes 0.1 off that.
  const MOTION_OFF = "This device isn't sharing its motion with the page. In your browser's settings for this site, allow motion sensors, then try again.";
  const RAD = Math.PI / 180, MAG = 13.3 * RAD, UP = new THREE.Vector3(0, 1, 0), BACK = new THREE.Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2);
  const wrap = a => a - Math.round(a / (2 * Math.PI)) * 2 * Math.PI, yawOf = q => new THREE.Euler().setFromQuaternion(q, "YXZ").y;
  // the browser's three angles as the attitude of a camera looking out of the phone's back, held upright (x east, y up, z south)
  const attitude = e => new THREE.Quaternion().setFromEuler(new THREE.Euler(e.beta * RAD, (e.alpha || 0) * RAD, -(e.gamma || 0) * RAD, "YXZ")).multiply(BACK);
  const screenTurn = () => (screen.orientation && typeof screen.orientation.angle === "number" ? screen.orientation.angle : window.orientation || 0) * RAD;
  function northIs(off) {  // one compass reading: the turn it asks for. Quick to settle at first, then slow; slower still once the view was lined up by hand
    const now = performance.now(), dt = Math.min(0.5, (now - phone.offAt) / 1000); phone.offAt = now;
    if (phone.off === null) { phone.off = off; phone.since = now; return; }
    phone.off += wrap(off - phone.off) * (1 - Math.exp(-dt / (phone.trimmed ? 40 : now - phone.since < 1500 ? 0.3 : 4))); }
  function onTilt(e) { if (e.beta === null || e.beta === undefined) return;
    const h = e.webkitCompassHeading; if (e.absolute && typeof h !== "number") { onTiltNorth(e); return; }
    if (!phone.motion) phone.off = null; phone.motion = true; phone.at = attitude(e);  // from here on the smooth reading is used
    if (typeof h !== "number" || h < 0 || !(e.webkitCompassAccuracy >= 0)) return;
    // an iPhone's heading is for the phone's top edge. It is used only while the top edge and the back camera point the same way over the ground
    const t = new THREE.Vector3(0, 1, 0).applyQuaternion(phone.at), b = new THREE.Vector3(0, 0, -1).applyQuaternion(phone.at), T = Math.hypot(t.x, t.z), B = Math.hypot(b.x, b.z);
    if (T > 0.2 && B > 0.2 && (t.x * b.x + t.z * b.z) / (T * B) > 0.9) northIs(Math.atan2(t.x, -t.z) - h * RAD + MAG); }
  function onTiltNorth(e) { if (e.beta === null || e.beta === undefined || e.alpha === null) return; const q = attitude(e);  // Android: a second attitude, measured from north
    if (!phone.motion) { phone.at = q; phone.off = MAG; return; }
    const d = q.multiply(phone.at.clone().invert()); northIs(2 * Math.atan2(d.y, d.w) + MAG); }
  function phoneBar() { $("lookBar").hidden = !phone.on; $("tilt").setAttribute("aria-pressed", phone.on); $("lookBar").querySelector("[data-p=me]").setAttribute("aria-pressed", !!phone.follow);
    if (me && meAt) me.dot.visible = me.ring.visible = !phone.follow; }  // standing on the dot, its ring would only tint the ground
  async function stayAwake() { try { const l = await navigator.wakeLock.request("screen"); if (phone.on) phone.lock = l; else l.release(); } catch (err) {} }  // nobody touches the screen in this mode, so it would go dark
  function standAt(x, y) { const p = w3(Math.max(1, Math.min(W - 1, x)), Math.max(1, Math.min(Hm - 1, y)), EYE + 0.1); fly(p, p.clone().add(new THREE.Vector3(-Math.sin(look.yaw), 0, -Math.cos(look.yaw))), 1200); phone.fly = anim; }
  function standBy(hit) { let o = hit.object; while (o && o !== bldGroup) o = o.parent; const p = hit.point.clone();  // at a tapped spot, or 8 m in front of a tapped building
    if (o) { const d = camera.position.clone().sub(p); d.y = 0; if (d.lengthSq() > 0.01) p.add(d.setLength(8)); } phone.follow = null; phoneBar(); standAt(p.x + W / 2, Hm - (p.z + Hm / 2)); }
  function standAtMe() { const [x, y] = meAt, d = Math.hypot(camera.position.x + W / 2 - x, Hm / 2 - camera.position.z - y); phone.follow = [x, y]; phoneBar(); if (d > 40 || aboveGround() > 6) standAt(x, y); }
  async function startPhone() { const ask = DeviceOrientationEvent.requestPermission; phone.on = true; phone.at = null; phone.t0 = 0; let ok = true;
    if (typeof ask === "function") try { ok = await ask.call(DeviceOrientationEvent, true) === "granted"; } catch (err) { ok = false; }
    if (!phone.on) return; if (!ok) { phone.on = false; phoneBar(); say(iOS ? "Motion is turned off for this page. Close the map completely, open it again, tap the phone button, then tap Allow." : MOTION_OFF); return; }
    Object.assign(phone, { live: false, motion: false, at: null, off: null, offAt: 0, turn: null, trim: 0, trimmed: false, follow: null, fly: null, t0: performance.now(), drawn: new THREE.Quaternion() });
    addEventListener("deviceorientation", onTilt); addEventListener("deviceorientationabsolute", onTiltNorth);
    closeAll(); closeHelp(); stopPlacing(); stopOrbit(); offerOrbit(null); phoneBar(); stayAwake(); }
  function firstSpot() { if (walk) return;  // where to stand: here if the dot is on; the patio from high over the whole property; else the spot in the middle of the screen
    if (meAt) { standAtMe(); return; } const a = aboveGround(); if (a < 6) return;
    if (a > 400 && hb) { VIEWS.find(v => v.name === "From the fire pit patio").go(); phone.fly = anim; return; }
    const h = hitAt(0, 0); if (h) standBy(h); else standAt(camera.position.x + W / 2, Hm / 2 - camera.position.z); }
  function stopPhone() { if (!phone.on) return; phone.on = false; phone.follow = null; removeEventListener("deviceorientation", onTilt); removeEventListener("deviceorientationabsolute", onTiltNorth);
    if (phone.live) phone.roll = new THREE.Euler().setFromQuaternion(phone.q, "YXZ").z; phone.live = false; if (phone.lock) { phone.lock.release().catch(() => {}); phone.lock = null; } roofsBack(); phoneBar(); busy(); }
  // a building's model is left out while you stand inside it, so the view from indoors is of the land
  const roofs = () => bldGroup.children.filter(o => /^(House|Barn|Cabin)/.test(o.name)), roofsBack = () => { for (const o of roofs()) o.visible = true; };
  function roofsOff() { const p = camera.position, down = new THREE.Raycaster(new THREE.Vector3(p.x, p.y + 60, p.z), new THREE.Vector3(0, -1, 0), 0, 59.5);
    for (const o of roofs()) { o.visible = true; o.updateMatrixWorld(); const v = !down.intersectObject(o, true).length; if (o.visible !== v) o.visible = v; } }
  function phoneStep(now, dt) {
    const want = !phone.live ? 45 : camera.aspect < 1 ? 65 : 50;  // wider than the map's own view, nearer to what the eye takes in
    if (Math.abs(camera.fov - want) > 0.01) { const f = camera.fov + (want - camera.fov) * (1 - Math.exp(-dt / 0.25)); camera.fov = Math.abs(f - want) < 0.05 ? want : f; camera.updateProjectionMatrix(); pinLayout(); busy(); }
    if (!phone.on) { if (phone.roll) { phone.roll = Math.abs(phone.roll) < 0.002 ? 0 : phone.roll * Math.exp(-dt / 0.15); busy(); } return; }
    if (!phone.at) { if (phone.t0 && now - phone.t0 > 3000) { stopPhone(); say(MOTION_OFF); } return; }
    if (!phone.live) { phone.live = true; phone.q.copy(camera.quaternion); phone.t1 = now; phone.turn = wrap(look.yaw - yawOf(phone.at)); firstSpot(); say("Hold your phone up and turn around. Double-tap a spot to stand there. If the direction is off, drag sideways to line it up."); }
    if (phone.off !== null) phone.turn += wrap(phone.off - phone.turn) * (1 - Math.exp(-dt / 0.3));
    const q = new THREE.Quaternion().setFromAxisAngle(UP, phone.turn + phone.trim).multiply(phone.at).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -screenTurn()));
    phone.q.slerp(q, 1 - Math.exp(-dt / (now - phone.t1 < 1000 ? 0.2 : 0.045)));  // takes the shake of a hand out
    const e = new THREE.Euler().setFromQuaternion(phone.q, "YXZ"); look.pitch = e.x; if (Math.cos(e.x) > 0.1) look.yaw = e.y;
    if (phone.q.angleTo(phone.drawn) > 0.003) { phone.drawn.copy(phone.q); busy(); }
    if (anim && anim !== phone.fly || walk) { if (phone.follow) { phone.follow = null; phoneBar(); } }
    else if (phone.follow && !anim) { const t = w3(phone.follow[0], phone.follow[1], EYE + 0.1), p = camera.position; if (p.distanceTo(t) > 0.05) { p.lerp(t, 1 - Math.exp(-dt / 0.8)); busy(); } }  // walks along with the dot
    if (now - (phone.roofAt || 0) > 250) { phone.roofAt = now; roofsOff(); } }
  $("tilt").hidden = !canTilt; $("tilt").addEventListener("click", () => { if (phone.on) stopPhone(); else startPhone(); });
  $("lookBar").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; if (b.dataset.p === "stop") { stopPhone(); return; }
    if (meAt) standAtMe(); else if (meWatch === null) $("here").click(); });
  document.addEventListener("visibilitychange", () => { if (!phone.on || document.hidden) return; phone.off = null; stayAwake(); });  // the smooth reading may have started over, so north is found again
  // compass: the needle points north on the screen; a tap turns the view to face north
  $("compass").addEventListener("click", () => { mapTouched(); if (phone.on) { phone.trim = 0; phone.trimmed = false; say("Back to the direction your phone's compass gives."); return; } const p = camera.position.clone(); fly(p, p.clone().add(new THREE.Vector3(0, Math.tan(look.pitch) * 100, -100)), 700); });
  // place names that would cover a more important one fade out (House first, then Barn, Cabin and the foundation)
  const pinOrder = () => pinGroup.children.slice().sort((a, b) => RANK(a.userData.pl.name) - RANK(b.userData.pl.name));
  const pinScale = () => { const H = el.clientHeight; return 0.42 * H / (Math.max(500, H) * 2 * Math.tan(Math.PI / 8)); };  // screen pixels per pixel of a label's picture
  function pinFade() { const H = el.clientHeight, Wd = el.clientWidth, s = pinScale(), taken = []; camera.updateMatrixWorld();
    const run = (sp, lo, hi) => { v3.copy(sp.position).project(camera); const x = (v3.x + 1) / 2 * Wd, y = (1 - v3.y) / 2 * H, w = sp.userData.w * s;
      const r = [x - w / 2, y - hi * s, x + w / 2, y - lo * s], hit = taken.some(q => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1]);
      sp.visible = v3.z < 1 && !hit; if (sp.visible) taken.push(r); };
    if (mineGroup.visible) for (const sp of mineGroup.children) if (sp.userData.label) run(sp, 70, 116);  // people's own pins come first; their markers never fade
    if (pinGroup.visible) for (const sp of pinOrder()) run(sp, 16, 62); }

  // help: shown at the start of every visit, and again from the ? in the title
  const touch = matchMedia("(pointer: coarse)").matches;
  const HELP = touch ? [["Drag", "look around"], ["Two fingers", "slide the land"], ["Pinch", "move closer or back"], ["Double-tap", "fly to that spot"]]
    : [["Drag", "look around"], ["Right-drag", "slide the land"], ["Scroll wheel", "move closer or back"], ["Double-click", "fly to that spot"], ["W A S D", "walk; Q and E go down and up"]];
  // Installing: Android Chrome hands the page its own install window (installAsk); iPhones never do, so there the button shows the steps.
  const STEPS = iOS ? ["Open this page in Safari.", "Tap Share, the square with an arrow pointing up. On newer iPhones it's under the ••• button.", "Scroll down and tap Add to Home Screen, then Add."]
    : android ? ["Tap the ⋮ menu at the top right. If this page opened inside another app, choose Open in Chrome first.", "Tap Add to Home screen or Install app.", "Tap Install."] : ["Look for the install icon at the right end of the address bar, or open the browser's menu.", "Choose Install Maple Chase."];
  function helpMain() { $("help").innerHTML = `<b>Moving around</b><ul>${HELP.map(([a, b]) => `<li>${a}<span>${b}</span></li>`).join("")}</ul>
    <div class="lab" style="margin-bottom:10px">Name the trails with the pencil under Features. Drop pins with notes and photos under Places.${canTilt ? " Tap the phone at the upper right to look around by moving your phone." : ""}</div>
    <div class="two">${installed() ? "" : `<button data-h="install">Save to home screen</button>`}<button data-h="reset">Reset to defaults</button></div><button class="ok">Got it</button>`; }
  function helpSteps() { $("help").innerHTML = `<b>Save to home screen</b><ol id="steps">${STEPS.map(t => `<li>${t}</li>`).join("")}</ol><button class="ok">Got it</button>`; }
  helpMain();
  function closeHelp() { $("help").hidden = true; $("facts").hidden = $("wxCard").hidden = true; closePin(); }
  // the property in figures, from property.json (sections of [label, value, indented?] and source notes). Without that file the i button stays hidden.
  fetch("property.json", { cache: "no-cache" }).then(r => r.ok ? r.json() : null).then(F => { if (!F) return;
    $("facts").innerHTML = `<button class="x" aria-label="Close">✕</button><h2>${esc(F.title)}</h2><div class="in">${F.sections.map(([h, r]) => `<h3>${esc(h)}</h3><dl>${r.map(([a, b, sub]) => `<div><dt${sub ? ' class="sub"' : ""}>${esc(a)}</dt><dd>${esc(b)}</dd></div>`).join("")}</dl>`).join("")}${F.notes.map(t => `<p>${esc(t)}</p>`).join("")}</div>${REQUEST_URL ? `<div class="ask"><button class="wide">Request a change or addition</button></div>` : ""}`;
    if (REQUEST_URL) $("facts").querySelector(".ask button").addEventListener("click", openRequest);
    $("facts").querySelector(".x").addEventListener("click", closeHelp); $("factBtn").hidden = false; }).catch(() => {});
  $("factBtn").addEventListener("click", () => { const open = $("facts").hidden; closeHelp(); if (!open) return; closeAll(); stopPlacing(); endWalk(); offerOrbit(null); $("facts").hidden = false; $("facts").querySelector(".in").scrollTop = 0; });
  $("help").addEventListener("click", async e => { const b = e.target.closest("button"); if (!b) return; if (b.classList.contains("ok")) { closeHelp(); return; }
    if (b.dataset.h === "reset") { try { localStorage.removeItem("mc-settings"); } catch (err) {} location.reload(); return; }
    const ask = window.installAsk; if (!ask) { helpSteps(); return; } window.installAsk = null; closeHelp(); try { await ask.prompt(); } catch (err) { $("help").hidden = false; helpSteps(); } });
  $("helpBtn").addEventListener("click", () => { helpMain(); $("help").hidden = !$("help").hidden; if (!$("help").hidden) { $("facts").hidden = $("wxCard").hidden = true; closeAll(); closePin(); stopPlacing(); endWalk(); offerOrbit(null); } });
  $("help").hidden = false;
  // ---- weather on the map ----
  // One reading for the whole property. It sets the sun or cloud light, the sky, cloud shadows, fog, falling rain or snow and the snow on
  // the ground. The lidar picture stays bare earth: no snow is laid on it.
  let wx = null, wxAsked = 0; const wxFall = { value: 0 }, flakes = new THREE.Group(); scene.add(flakes); flakes.visible = false;
  const fallU = { uTime: { value: 0 }, uAmt: wxFall, uWind: { value: new THREE.Vector2() }, uPx: { value: 0.001 }, uCol: { value: new THREE.Color(1, 1, 1) } };
  // rain and snow fall inside a box (40 m for snow, 26 m for rain) that travels with the camera, so they show at any height; what leaves one side comes back at the other
  function fallMesh(count, rain) { const B = rain ? 26 : 40, r = rng(rain ? 5 : 3), a = new Float32Array(count * 16), e = new Float32Array(count * 8), ix = [];
    for (let q = 0; q < count; q++) { const v = [r() * B, r() * B, r() * B, r()]; for (let k = 0; k < 4; k++) { a.set(v, (q * 4 + k) * 4); e[(q * 4 + k) * 2] = k & 1 ? 1 : -1; e[(q * 4 + k) * 2 + 1] = k & 2 ? 1 : -1; } ix.push(q * 4, q * 4 + 1, q * 4 + 2, q * 4 + 2, q * 4 + 1, q * 4 + 3); }
    const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 12), 3)); geo.setAttribute("drop", new THREE.BufferAttribute(a, 4)); geo.setAttribute("side", new THREE.BufferAttribute(e, 2)); geo.setIndex(ix);
    const m = new THREE.Mesh(geo, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: fallU,
      vertexShader: `attribute vec4 drop; attribute vec2 side; uniform float uTime, uAmt, uPx; uniform vec2 uWind; varying vec2 vS; varying float vA;
        void main() { vec3 vel = ${rain ? "vec3(uWind.x, -9.0 - 2.0 * drop.w, uWind.y)" : "vec3(uWind.x, -1.0 - 0.7 * drop.w, uWind.y)"}, p = drop.xyz + vel * uTime;
          ${rain ? "" : "p.xz += 0.5 * vec2(sin(uTime * (0.7 + drop.w) + drop.x * 9.0), cos(uTime * (0.6 + drop.w) + drop.z * 7.0));"}
          vec3 o = mod(p - cameraPosition, ${B}.0) - ${B / 2}.0; vec4 c = viewMatrix * vec4(cameraPosition + o, 1.0); float z = max(0.1, -c.z);
          ${rain ? "vec3 t = normalize((viewMatrix * vec4(vel, 0.0)).xyz); vec2 n = normalize(vec2(-t.y, t.x) + 1e-4); float w = max(0.007, z * uPx * 1.1); c.xyz += t * side.y * 0.30; c.xy += n * side.x * w;"
            : "c.xy += side * max(0.022 + 0.03 * drop.w, z * uPx * 1.3);"}
          vS = side; vA = smoothstep(${B / 2}.0, ${B / 3 | 0}.0, length(o)) * smoothstep(0.8, 2.5, z) * step(fract(drop.w * 7.0 + drop.x), uAmt); gl_Position = vA > 0.0 ? projectionMatrix * c : vec4(2.0, 2.0, 2.0, 1.0); }`,
      fragmentShader: `uniform vec3 uCol; varying vec2 vS; varying float vA; void main() { float a = ${rain ? "(1.0 - abs(vS.y)) * 0.9" : "smoothstep(1.0, 0.35, length(vS)) * 0.95"}; gl_FragColor = vec4(uCol, a * vA); }` }));
    m.frustumCulled = false; m.renderOrder = 5; flakes.add(m); return m; }
  let rainMesh = null, snowMesh = null;
  const lum = (r, g, b) => new THREE.Color(r, g, b), mix3 = (a, b, t) => a.clone().lerp(b, Math.min(1, Math.max(0, t))), step3 = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
  const wxOn = () => settings.weather && !!wx;
  function wxLight() {  // the light and the sky, from the sun's real place; checked again every few minutes
    const on = wxOn(), base = { hemi: 0.75, sun: 0.5, dir: [-1, 1.2, -1], sc: lum(1, 1, 1), hc: lum(1, 1, 1), gc: new THREE.Color(0x404040), zen: lum(0.40, 0.60, 0.82), hor: lum(0.83, 0.88, 0.90) }; let L_ = base, cover = 0, night = 0, sunA = 0, shade = 0, fog = 0, sd = new THREE.Vector3(0, 1, 0), tint = lum(1, 1, 1), dullness = 0, cc = lum(1, 1, 1);
    if (on) { const s = Weather.sunAt(wx.sample ? wx.at : Date.now()), deg = s.up * 57.3, day = step3(-7, 6, deg), low = 1 - step3(4, 22, deg), dull = wx.kind === "sun" ? 0 : wx.kind === "partly" ? 0.18 : 0.6 + 0.4 * wx.strength;
      dullness = dull; night = 1 - day; cover = wx.kind === "sun" ? Math.min(0.2, wx.cloud) : wx.kind === "partly" ? 0.5 : 1; const el = Math.max(night > 0.5 ? 0.7 : 0.42, s.up), b = night > 0.5 ? -2.3 : s.bearing;  // after dark a dim moonlight comes from the north-west, kept bright enough to read the trails by
      sd.set(Math.sin(s.bearing) * Math.cos(s.up), Math.sin(s.up), -Math.cos(s.bearing) * Math.cos(s.up)); sunA = day * (1 - step3(0.1, 0.9, dull));
      const warm = mix3(lum(1, 0.97, 0.90), lum(1, 0.72, 0.45), low * day), snowDim = snowUp ? 0.86 : 1;
      L_ = { dir: [Math.sin(b) * Math.cos(el), Math.sin(el), -Math.cos(b) * Math.cos(el)], sun: (0.62 * (1 - 0.8 * dull) * day + 0.24 * night) * snowDim, sc: mix3(warm, lum(0.62, 0.74, 1), night),
        hemi: (0.78 * (1 - 0.06 * dull) * day + 0.68 * night) * snowDim, hc: mix3(mix3(lum(0.93, 0.97, 1), lum(0.90, 0.93, 0.97), dull), lum(0.66, 0.74, 0.96), night), gc: mix3(lum(0.27, 0.26, 0.24), lum(0.12, 0.15, 0.25), night),
        zen: mix3(mix3(lum(0.24, 0.47, 0.79), lum(0.60, 0.65, 0.70), dull), lum(0.035, 0.055, 0.12), night), hor: mix3(mix3(mix3(lum(0.76, 0.86, 0.93), lum(0.97, 0.76, 0.55), low * (1 - dull)), lum(0.76, 0.79, 0.81), dull), lum(0.10, 0.14, 0.24), night) };
      cc = mix3(mix3(lum(1, 1, 1), lum(0.66, 0.69, 0.73), dull), lum(0.13, 0.16, 0.24), night); if (wx.kind === "storm") { cc.multiplyScalar(0.62); L_.zen.multiplyScalar(0.62); L_.hor.multiplyScalar(0.8); L_.hemi *= 0.8; }
      shade = wx.kind === "partly" ? 0.34 * day : 0; tint = mix3(mix3(lum(1.04, 1.01, 0.96), lum(0.78, 0.82, 0.86), dull), lum(0.46, 0.53, 0.72), night);
      if (wx.kind === "storm") tint.multiplyScalar(0.8);
      fog = wx.kind === "fog" ? 0.95 : wx.kind === "rain" || wx.kind === "storm" ? 0.30 * wx.strength : wx.kind === "snow" ? 0.45 * wx.strength : 0; }
    hemi.intensity = L_.hemi; hemi.color.copy(L_.hc); hemi.groundColor.copy(L_.gc); sun.intensity = L_.sun; sun.color.copy(L_.sc); sun.position.set(...L_.dir);
    skyU.uZen.value.copy(L_.zen); skyU.uHor.value.copy(L_.hor); skyU.uCloudC.value.copy(cc); skyU.uSunD.value.copy(sd); skyU.uSunA.value = sunA; skyU.uCover.value = cover; skyU.uNight.value = night; skyU.uBelow.value = on ? 1 : 0; wxU.uDull.value = on ? 0.2 * dullness * (1 - night) : 0;
    wxU.uShade.value = shade; wxU.uTint.value.copy(tint); wxFogAmt = fog; fogDay.copy(L_.hor); for (const m of bldGroup.children) if (!m.userData.glb) for (const q of [].concat(m.material)) q.color.copy(tint);
    fallU.uCol.value.copy(mix3(wx && wx.kind === "snow" ? lum(1, 1, 1) : lum(0.80, 0.86, 0.92), lum(0.55, 0.63, 0.82), night)); dirty = true; }
  let wxFogAmt = 0; const fogDay = lum(0.8, 0.84, 0.87);
  function wxFog() {  // thicker near the ground; from high up it is a thin veil over the model instead of a white-out
    if (!wxFogAmt) { scene.fog.density = wxU.uFog.value = 0; return; } const a = aboveGround(), near = Math.min(1, Math.max(0, (110 - a) / 80)), d = wxFogAmt * (0.0055 * near + (1 - near) * 0.55 / Math.max(260, a * 1.6));
    scene.fog.density = wxU.uFog.value = d; scene.fog.color.copy(fogDay); wxU.uFogC.value.copy(scene.fog.color); }
  function wxSnow() {  // lays the snow, or takes it off; only when the depth on the map really changes
    const up = wxOn() && ground !== "lidar" && wx.depth >= 0.1 ? Math.round(wx.depth * 10) / 393.7 : 0, leafOff = (d => d < 505 || d > 1031)((t => (t.getMonth() + 1) * 100 + t.getDate())(new Date(wx ? wx.at : Date.now())));
    wxU.uBare.value = wxOn() && leafOff ? 1 : 0; wxU.uFresh.value = up && wx.temp <= 36 ? Math.min(1, wx.new48 / 3) * (wx.temp <= 32 ? 1 : 0.5) : 0; roofSnow.value = wxU.uFresh.value;
    if (up === snowUp) return; const lift = up - snowUp; snowUp = up; if (up) snowWhole(); camera.position.y += lift; coarseHeights(); for (const t of tiles) if (t.fine) fineHeights(t); placeMe(); pinLayout(); placeStake(); repaint();
    if (up && !woods) loadWoods().then(() => { if (!snowUp || !woods) return; snowWhole(); for (const t of tiles) if (t.fine) { t.fine.up = -1; fineHeights(t); } repaint(); dirty = true; }); }
  let wxKind = "";
  function wxApply() {
    const on = wxOn(), kind = on ? wx.kind : ""; wxSnow(); wxLight();
    const wet = kind === "rain" || kind === "storm", snowing = kind === "snow"; if (wet && !rainMesh) rainMesh = fallMesh(9000, true); if (snowing && !snowMesh) snowMesh = fallMesh(4200, false);
    if (rainMesh) rainMesh.visible = wet; if (snowMesh) snowMesh.visible = snowing; flakes.visible = wet || snowing; if (kind !== wxKind) { wxKind = kind; wxFall.value = 0; }
    if (on && wx.from !== null) { const a = wx.from * Math.PI / 180, v = Math.min(snowing ? 2.2 : 4, (wx.wind || 0) * 0.447 * (snowing ? 0.35 : 0.45)); fallU.uWind.value.set(-Math.sin(a) * v, Math.cos(a) * v); }
    wxTell(); dirty = true; }
  // moving weather keeps the picture redrawing: 30 frames a second, and 15 once nobody has touched the map for a minute, to spare the battery
  let wxTouched = 0, wxDrawn = 0, wxWas = 0; for (const ev of ["pointerdown", "pointermove", "wheel", "keydown"]) document.addEventListener(ev, () => { wxTouched = performance.now(); }, { capture: true, passive: true });
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  function wxStep(now) { const dt = Math.min(0.25, (now - (wxWas || now)) / 1000); wxWas = now; wxFog(); if (!wxOn()) return; const falling = flakes.visible, moving = falling || wxU.uShade.value > 0 || (skyU.uCover.value > 0.1 && aboveGround() < 110); if (!moving) return;
    const full = 0.35 + 0.65 * wx.strength, idle = now - wxTouched > 60000;  // even a light drizzle has to be seen
    fallU.uPx.value = perPx(); if (still.matches) { wxFall.value = full * 0.6; return; }
    const want = full, was = wxFall.value; if (falling) wxFall.value += Math.max(-dt * 0.5, Math.min(dt * 0.5, want - was)); wxU.uTime.value += dt; fallU.uTime.value += dt; if (now - wxDrawn > (idle ? 65 : 32)) { wxDrawn = now; dirty = true; } }

  // the snow stake: a measuring board in the yard, marked in inches from the ground up, so the snow line on it is the depth. Only there when there is snow.
  function placeStake() { const inch = snowUp * 39.37; stake.visible = inch >= 0.1; const b = $("places").querySelector("[data-stake]"); if (b) b.hidden = !stake.visible; if (!stake.visible) return;
    const top = Math.max(48, Math.ceil((inch + 12) / 12) * 12); if (top !== stakeTop) { stakeTop = top; for (const m of stake.children.slice()) { stake.remove(m); m.geometry.dispose(); m.material.map.dispose(); m.material.dispose(); }
      const c = document.createElement("canvas"), g = c.getContext("2d"), k = 1920 / top; c.width = 256; c.height = 1920; g.fillStyle = "#f6b21b"; g.fillRect(0, 0, 256, 1920); g.fillStyle = "#17191a"; g.textAlign = "right"; g.textBaseline = "middle"; g.font = `700 ${Math.round(k * 3.1)}px Figtree, system-ui, sans-serif`;
      for (let q = 1; q < top; q++) { const y = 1920 - q * k, big = q % 6 === 0; g.fillRect(0, y - (big ? 5 : 2), big ? 92 : q % 3 ? 34 : 56, big ? 10 : 4); if (big) g.fillText(q, 240, y); }
      const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; t.anisotropy = aniso; const m = new THREE.Mesh(new THREE.BoxGeometry(0.17, top * 0.0254, 0.03), new THREE.MeshBasicMaterial({ map: t })); m.position.y = top * 0.0127; stake.add(m); }
    const p = P(STAKE.x, Hm - STAKE.y, gAt(STAKE.x, Hm - STAKE.y) * state.exag); stake.position.set(p[0], p[1], p[2]); }
  function goStake() { const a = 0.12, t = w3(STAKE.x, STAKE.y, 0.45); fly(w3(STAKE.x - Math.sin(a) * 4.2, STAKE.y - Math.cos(a) * 4.2, 1.5), t, 1400); }  // from the lawn, with the barn behind it

  // the button under the title and its card
  const WICON = { sun: '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.500v2.500M12 19v2.500M2.500 12H5M19 12h2.500M5.300 5.300 7 7M17 17l1.700 1.700M5.300 18.700 7 17M17 7l1.700-1.700"/>', moon: '<path d="M19.500 14.500A8 8 0 0 1 9.500 4.500a8 8 0 1 0 10 10z"/>', partly: '<path d="M8 6.500a4 4 0 0 1 7 1.500M10.500 1.800v1.700M4.600 4.200l1.200 1.200M2.200 10h1.700M16.400 4.200l-1.200 1.200"/><path d="M8 20h9a3.700 3.700 0 0 0 .4-7.400A5.200 5.200 0 0 0 7.300 13 3.500 3.500 0 0 0 8 20z"/>',
    cloud: '<path d="M7 18.500h10a4.200 4.200 0 0 0 .4-8.400A6 6 0 0 0 6 11a3.800 3.800 0 0 0 1 7.500z"/>', rain: '<path d="M7 14.500h10a3.800 3.800 0 0 0 .4-7.600A5.500 5.500 0 0 0 6.800 7.700 3.400 3.400 0 0 0 7 14.500z"/><path d="M8.500 17.500 7.500 21M12.500 17.500l-1 3.500M16.500 17.500l-1 3.500"/>', snow: '<path d="M7 14.500h10a3.800 3.800 0 0 0 .4-7.600A5.500 5.500 0 0 0 6.800 7.700 3.400 3.400 0 0 0 7 14.500z"/><path d="M8 18h.01M12 18h.01M16 18h.01M10 21h.01M14 21h.01" stroke-width="2.600"/>',
    fog: '<path d="M4 8h16M6 12h12M3 16h18M8 20h8"/>', storm: '<path d="M7 14.500h10a3.800 3.800 0 0 0 .4-7.600A5.500 5.500 0 0 0 6.800 7.700 3.400 3.400 0 0 0 7 14.500z"/><path d="m13 12-3 5h4l-2.500 5"/>' };
  const inches = v => v === null ? "Not available" : v < 0.1 ? "None" : v < 1 ? "Under 1 in" : `${Math.round(v)} in`, deg = v => Math.round(v) + "°", BEAR = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];
  const snowy = () => hasSnow() || wx.new48 >= 0.1 || wx.temp < 40 || [9, 10, 11, 0, 1, 2, 3].includes(new Date(wx.at).getMonth());  // October to April the card always says how much snow there is, even none
  const hasSnow = () => wx.depth !== null && wx.depth >= 0.1, darkOut = () => Weather.sunAt(wx.sample ? wx.at : Date.now()).up < -0.014;
  const clock = t => new Date(t).toLocaleString("en-US", { timeZone: "America/New_York", weekday: Date.now() - t > 20 * 3600e3 ? "short" : undefined, hour: "numeric", minute: "2-digit" });
  let wxFailed = false; const wxRow = (a, v) => v ? `<div><dt>${a}</dt><dd>${v}</dd></div>` : "";
  function wxTell() { const b = $("wx"), svg = k => `<svg viewBox="0 0 24 24" aria-hidden="true">${WICON[k]}</svg>`; b.hidden = !wx && !wxFailed; if (!wx) { b.innerHTML = svg("cloud") + "<span>No weather right now</span>"; b.setAttribute("aria-label", "Weather is not available"); }
    else { const icon = wx.kind === "sun" && darkOut() ? "moon" : wx.kind; b.innerHTML = svg(icon) + `<span>${wx.sample ? "Sample · " : ""}${deg(wx.temp)} ${esc(wx.words)}${hasSnow() ? ` · ${inches(wx.depth).replace("Under", "under")} snow` : ""}</span>`; b.setAttribute("aria-label", "Weather details"); }
    const sw = settings.weather ? "" : `<p style="margin-top:0">To see this on the map, turn on Show weather on map under Map.</p>`; $("wxSet").setAttribute("aria-checked", settings.weather);
    $("wxCard").innerHTML = `<button class="x" aria-label="Close">✕</button><h2>${wx ? (wx.sample ? "Sample weather" : "Weather now") : "Weather"}</h2><div class="in">` + (!wx ? `<p style="margin-top:0">The weather didn't load. It needs an internet connection, and the map tries again every few minutes.</p>` :
      sw + (hasSnow() ? wxSnowRows() + wxNow() : wxNow() + wxSnowRows()) +
      (settings.weather && ground === "lidar" && hasSnow() ? `<p>Snow isn't drawn on the lidar picture, which shows bare earth. Choose a photo under Map to see it.</p>` : "") +
      (wx.sample ? `<p>These figures are made up, to show how this weather looks.</p>` : `<p>Checked at ${clock(wx.at)}. ${wx.feed === "nws" ? "Conditions are the National Weather Service's hourly forecast for this spot." : `Conditions and new snow are weather-model estimates for the property's own height, from <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a>.`}</p>` +
        (wx.source === "noaa" && snowy() ? `<p>Snow on the ground is NOAA's estimate for the square kilometer around the house${wx.noaa.at ? `, dated ${clock(wx.noaa.at)}` : ""}. ${wx.noaa.added >= 0.1 ? "Snow that fell since then is added on. " : ""}It combines satellite, aircraft and ground reports, so the yard itself may differ by a few inches.</p>` : wx.source === "model" && hasSnow() ? `<p>NOAA's snow analysis didn't answer, so the snow on the ground is a rougher weather-model estimate.</p>` : ""))) + `</div>`;
    placeStake(); }
  function wxNow() { return `<h3>Conditions</h3><dl>${wxRow("Sky", esc(wx.words))}${wxRow("Temperature", deg(wx.temp) + "F")}${wx.feels !== null && Math.abs(wx.feels - wx.temp) >= 2 ? wxRow("Feels like", deg(wx.feels) + "F") : ""}${wx.wind !== null ? wxRow("Wind", wx.wind < 1 ? "Calm" : `${Math.round(wx.wind)} mph${wx.from !== null ? " from the " + BEAR[Math.round(wx.from / 45) % 8] : ""}`) : ""}${wx.gust !== null && wx.gust > wx.wind + 5 ? wxRow("Gusts", Math.round(wx.gust) + " mph") : ""}${wx.humid !== null ? wxRow("Humidity", Math.round(wx.humid) + "%") : ""}</dl>`; }
  function wxSnowRows() { return (snowy() ? `<h3>Snow</h3><dl>${wxRow("On the ground", inches(wx.depth))}${wx.new24 === null ? "" : wxRow("New in 24 hours", inches(wx.new24)) + wxRow("New in 48 hours", inches(wx.new48))}</dl>` : "") + (snowUp ? `<button class="wide" data-w="stake">See the depth on the snow stake</button>` : ""); }
  $("wx").addEventListener("click", () => { const open = $("wxCard").hidden; closeHelp(); if (!open) return; closeAll(); stopPlacing(); endWalk(); offerOrbit(null); wxTell(); $("wxCard").hidden = false; });
  $("wxCard").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; if (b.classList.contains("x")) closeHelp(); else if (b.dataset.w === "stake") { closeHelp(); goStake(); } });
  async function wxLoad() { wxAsked = Date.now(); const s = Weather.sample(), put = r => { wx = r; wxFailed = false; wxShow(); }; if (!s && !wx) { const l = Weather.last(); if (l) put(l); else { $("wx").hidden = false; $("wx").textContent = "Checking the weather…"; } }
    const r = s || await Weather.load(put).catch(() => null); if (r) { wx = r; wxFailed = false; } else if (!wx || Date.now() - wx.at > Weather.STALE) { wx = null; wxFailed = true; }
    wxShow(); }
  function wxShow() { if ($("wxCard").hidden) wxApply(); else { const y = $("wxCard").querySelector(".in").scrollTop; wxApply(); $("wxCard").querySelector(".in").scrollTop = y; } }
  // again every 15 minutes while the page is open, and on coming back to it; every 3 after a miss. The sun moves on its own between readings.
  setInterval(() => { if (document.hidden) return; if (Date.now() - wxAsked > (wxFailed ? 3 : 15) * 60e3) wxLoad(); else if (wxOn() && !wx.sample) wxLight(); }, 60e3);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() - wxAsked > 15 * 60e3) wxLoad(); });

  // draw only while something moves or changes (taps, layer switches); a slow 2.5 per second redraw picks up tiles as they arrive.
  // A still view then costs the phone almost nothing.
  let lastLOD = 0, lastT = 0, lastDraw = 0; const redraw = () => { dirty = true; };
  for (const ev of ["click", "input", "change", "pointerdown"]) document.addEventListener(ev, redraw, true);
  addEventListener("resize", redraw);
  renderer.setAnimationLoop(now => { const dt = Math.min(0.1, (now - (lastT || now)) / 1000); lastT = now;
    if (anim) { anim(now); busy(); } keyMove(dt); coast(dt); walkStep(dt); phoneStep(now, dt); applyLook(); wxStep(now); if (lowNow && now > busyUntil) { lowRes(false); dirty = true; }
    if (now - lastLOD > 250) { lastLOD = now; updateLOD(); }
    if (dirty || now < busyUntil || now - lastDraw > 400) { pinFade(); if (!strips.map.hidden && !$("map").querySelector("[data-of=height]").hidden && document.activeElement !== $("alt")) syncSliders(); if (stake.visible) stake.rotation.y = Math.atan2(camera.position.x - stake.position.x, camera.position.z - stake.position.z); $("needle").setAttribute("transform", `rotate(${look.yaw * 180 / Math.PI})`); renderer.render(scene, camera); lastDraw = now; dirty = false; } });
  $("load").remove(); wxLoad();
}
main().catch(err => { $("lt").textContent = "The model did not load: " + err.message; console.error(err); });
}
