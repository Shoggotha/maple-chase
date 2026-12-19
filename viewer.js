// Maple Chase lidar viewer. Ground: a coarse 2 m model of the whole property, swapped tile by tile
// for the full 35 cm lidar (heights and shading) near the camera. Tree tops float above it.
{
const $ = id => document.getElementById(id);
const TEX_W = 2240, TEX_H = 4096, CELL = 0.35;
const PLACES = [];
// settings: a first visit starts from these defaults (summer photo, every trail, the property line and place names, hills
// stretched 1.5×, trees off). Every change after that is saved in this browser and comes back on the next visit.
const DEFAULTS = { ground: "u", exag: 1.5, treeOp: 0, trailOff: {},
  layers: { trails: true, possible: true, walls: false, streams: false, property: true, contours: false, pins: true } };
let saved = {}; try { saved = JSON.parse(localStorage.getItem("mc-settings") || "{}") || {}; } catch (e) {}
try { for (const k of ["mc-layers", "mc-trails", "mc-open", "mc-ground"]) localStorage.removeItem(k); } catch (e) {}
const trailOff = { ...DEFAULTS.trailOff, ...(saved.trailOff || {}) };
const state = { exag: 1, treeOp: typeof saved.treeOp === "number" ? saved.treeOp : DEFAULTS.treeOp,
  layers: { ...DEFAULTS.layers, mask: true, buildings: true } };
for (const k in DEFAULTS.layers) if (saved.layers && typeof saved.layers[k] === "boolean") state.layers[k] = saved.layers[k];
const wantExag = typeof saved.exag === "number" ? saved.exag : DEFAULTS.exag;
const settings = { ground: saved.ground || DEFAULTS.ground };
function saveSettings() { try { localStorage.setItem("mc-settings", JSON.stringify({ ground: settings.ground, exag: state.exag, treeOp: state.treeOp,
  trailOff, layers: Object.fromEntries(Object.keys(DEFAULTS.layers).map(k => [k, state.layers[k]])) })); } catch (e) {} }

// uncompressed sizes of the first files, so the loading bar can count them; the weights below are each file's share of the total
const FILE_BYTES = { "map.json": 137040, "height_2m.png": 787902, "lidar.jpg": 2190242, "layers.json": 999645, "tiles.json": 7098, "buildings.json": 582571 };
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
  const houseGlb = glb("house.glb"), yardGlb = glb("yard.glb"), barnGlb = glb("barn.glb"), cabinGlb = glb("cabin.glb");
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
  scene.add(new THREE.HemisphereLight(0xffffff, 0x404040, 0.75));
  const sun = new THREE.DirectionalLight(0xffffff, 0.5); sun.position.set(-1, 1.2, -1); scene.add(sun);
  const aniso = renderer.capabilities.getMaxAnisotropy();
  const P = (x, n, z) => [x - W / 2, z, n - Hm / 2];  // map metres to scene: x east, y up, z south

  // ---- map drawing, shared by the whole-property texture and each 35 cm tile ----
  const col = name => map.colours[name] || (/driveway/i.test(name) ? "#3c3c3c" : "#e6007e");
  const L = map.lines, isPossible = t => t.name === "possible trail", MM = 6;  // canvas pixels per print millimetre on the whole-property texture (the print widths, scaled up to read on a screen)
  function paint(g, w, h, ox, on, sx, sy, base, k) {
    const X = x => (x - ox) * sx, Y = y => (Hm - y - on) * sy;
    g.setLineDash([]); g.drawImage(base, 0, 0, w, h);
    const lay = state.layers;
    if (lay.contours) for (const idx of [false, true]) {  // 5 ft lines, then 20 ft index lines, in the print map's brown
      g.strokeStyle = idx ? "rgba(110,70,35,.6)" : "rgba(110,70,35,.36)"; g.lineWidth = (idx ? 0.32 : 0.15) * MM * k; g.lineJoin = "round"; g.beginPath();
      for (const c of extra.contours) if (c.i === idx) { const p = c.p; g.moveTo(X(p[0]), Y(p[1])); for (let q = 2; q < p.length; q += 2) g.lineTo(X(p[q]), Y(p[q + 1])); }
      g.stroke();
    }
    if (lay.mask) {  // shade outside the property: the final print map's neutral charcoal at 32 %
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
    if (lay.walls) { line(L.stone_walls, "rgba(20,18,16,.32)", 0.5, [1.4, 1.6], "butt"); line(L.stone_walls, "rgba(240,236,226,.85)", 0.3, [1.4, 1.6], "butt"); }
    const drive = t => /driveway/i.test(t.name);
    if (lay.trails) line(L.trails.filter(drive), "rgba(60,60,60,.7)", 0.45, [1.6, 0.8], "butt");
    if (lay.possible) { const pt = L.trails.filter(isPossible);  // faint lilac dots, each with a thin dark ring
      line(pt, "rgba(38,26,52,.67)", 0.82, [0.01, 1.15], "round"); line(pt, "rgb(214,182,255)", 0.52, [0.01, 1.15], "round"); }
    if (lay.trails) { const on = L.trails.filter(t => !isPossible(t) && !drive(t) && !trailOff[t.name] && !(t.name.includes("+") && trailOff[t.name.split(" + ")[1]]));
      // every edge first, then every colour, so nothing stacks where trails meet: a hairline dark edge on each blaze-colour dash
      for (const t of on) line([t], "rgb(58,50,40)", 0.98, t.name.includes("+") ? null : [3, 1.2], "butt");
      for (const t of on) { if (t.name.includes("+")) { const [a, b2] = t.name.split(" + ");  // shared stretch: the two trails' colours take turns
          line([t], col(a), 0.78, [3, 3], "butt"); line([t], col(b2), 0.78, [3, 3], "butt", 3); }
        else line([t], col(t.name), 0.78, [3, 1.2], "butt"); } }
  }

  // ---- coarse ground, one mesh per tile, sharing one whole-property texture ----
  const cv = document.createElement("canvas"); cv.width = TEX_W; cv.height = TEX_H; const cg = cv.getContext("2d");
  const ctex = new THREE.CanvasTexture(cv); ctex.anisotropy = aniso; ctex.encoding = THREE.sRGBEncoding;
  const cmat = new THREE.MeshLambertMaterial({ map: ctex });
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
  function coarseHeights() { for (const t of tiles) { const p = t.coarse.geometry.attributes.position; for (let q = 0; q < t.ids.length; q++) p.array[q * 3 + 1] = H16[t.ids[q]] / 100 * state.exag;
    p.needsUpdate = true; t.coarse.geometry.computeVertexNormals(); t.coarse.geometry.computeBoundingSphere(); } }

  // ---- 35 cm tiles near the camera ----
  const sharedIndex = {};
  function gridIndex(w, h) { const key = w + "x" + h; if (sharedIndex[key]) return sharedIndex[key];
    const idx = new Uint32Array((w - 1) * (h - 1) * 6); let m = 0;
    for (let j = 0; j < h - 1; j++) for (let i = 0; i < w - 1; i++) { const a = j * w + i, b = a + 1, c = a + w, d = c + 1; idx[m++] = a; idx[m++] = c; idx[m++] = b; idx[m++] = b; idx[m++] = c; idx[m++] = d; }
    return (sharedIndex[key] = new THREE.BufferAttribute(idx, 1)); }
  async function loadFine(t) {
    t.loading = true; const mode = ground;
    const [hb, tb] = await Promise.all([get(`tiles/h_${t.c}_${t.r}.png`), get(`tiles/${GROUND[mode][1]}_${t.c}_${t.r}.jpg`)]);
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
    const mat = new THREE.MeshLambertMaterial({ map: tex, side: THREE.DoubleSide });
    t.fine = { mesh: new THREE.Mesh(geo, mat), hz, border, w, h, c, tex, base, mode };
    fineHeights(t); paintTile(t);
    groundGroup.add(t.fine.mesh); t.coarse.visible = false; t.loading = false;
  }
  function fineHeights(t) { const f = t.fine, p = f.mesh.geometry.attributes.position.array, e = state.exag;
    for (let q = 0; q < f.w * f.h; q++) p[q * 3 + 1] = f.hz[q] * e;
    f.border.forEach((q, s) => p[(f.w * f.h + s) * 3 + 1] = f.hz[q] * e - 2);
    const geo = f.mesh.geometry; geo.attributes.position.needsUpdate = true;
    // normals straight from the height grid (much quicker than walking every triangle)
    let na = geo.attributes.normal; if (!na) { na = new THREE.BufferAttribute(new Float32Array(p.length), 3); geo.setAttribute("normal", na); }
    const nn = na.array, w = f.w, h = f.h, hz = f.hz;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const q = j * w + i;
      const dx = (hz[j * w + Math.min(w - 1, i + 1)] - hz[j * w + Math.max(0, i - 1)]) * e, dz = (hz[Math.min(h - 1, j + 1) * w + i] - hz[Math.max(0, j - 1) * w + i]) * e;
      const sx = (Math.min(w - 1, i + 1) - Math.max(0, i - 1)) * CELL, sz = (Math.min(h - 1, j + 1) - Math.max(0, j - 1)) * CELL;
      let nx = -dx / sx, ny = 1, nz = -dz / sz; const L = Math.hypot(nx, ny, nz); nn[q * 3] = nx / L; nn[q * 3 + 1] = ny / L; nn[q * 3 + 2] = nz / L; }
    f.border.forEach((q, s) => nn.set(nn.subarray(q * 3, q * 3 + 3), (w * h + s) * 3));
    na.needsUpdate = true; geo.computeBoundingSphere(); }
  function paintTile(t) { const f = t.fine, s = TP / TM; paint(f.c.getContext("2d"), TP, TP, t.x0, t.n0, s, s, f.base, 1.4); f.tex.needsUpdate = true; }
  function dropFine(t) { const f = t.fine; groundGroup.remove(f.mesh); f.mesh.geometry.dispose(); f.mesh.material.dispose(); f.tex.dispose(); t.fine = null; t.coarse.visible = true; }
  // a tile drawn for another ground picture fetches the one now chosen
  async function refreshTile(t) { const f = t.fine, mode = ground; f.refreshing = true;
    try { const bm = await createImageBitmap(await get(`tiles/${GROUND[mode][1]}_${t.c}_${t.r}.jpg`)); if (t.fine === f) { f.base = bm; f.mode = mode; paintTile(t); } }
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
    paint(cg, TEX_W, TEX_H, 0, 0, TEX_W / W, TEX_H / Hm, whole[ground] || img, 1); ctex.needsUpdate = true;
    for (const t of tiles) if (t.fine) paintTile(t);
  }

  // ---- tree tops: a see-through surface above the ground (2023 first-return lidar, 1 m) ----
  // One load only: on a slow phone every slider step used to start its own load, each adding a tree layer the slider could no longer reach.
  // a daylight sky when you are down near the ground, fading to the dark table the model sits on as you rise (full below 30 m, gone by 110 m)
  { const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    const u = { uInv: { value: new THREE.Matrix4() }, uT: { value: 0 } }, sky = new THREE.Mesh(geo, new THREE.ShaderMaterial({ uniforms: u, depthTest: false, depthWrite: false,
      vertexShader: `uniform mat4 uInv; varying vec3 vDir; void main() { gl_Position = vec4(position.xy, 0.5, 1.0); vDir = (uInv * vec4(position.xy, 1.0, 1.0)).xyz; }`,
      fragmentShader: `uniform float uT; varying vec3 vDir; void main() { float h = normalize(vDir).y; vec3 c = mix(vec3(0.83, 0.88, 0.90), vec3(0.40, 0.60, 0.82), pow(clamp(h * 1.15, 0.0, 1.0), 0.6)); gl_FragColor = vec4(mix(vec3(0.0627, 0.0745, 0.0784), c, uT), 1.0); }` }));
    sky.frustumCulled = false; sky.renderOrder = -1000; const rot = new THREE.Matrix4();
    sky.onBeforeRender = (r, sc, cam) => { const q = cam.position, x = Math.min(W, Math.max(0, q.x + W / 2)), n = Math.min(Hm, Math.max(0, q.z + Hm / 2)), t = Math.min(1, Math.max(0, (110 - (q.y - gAt(x, n) * state.exag)) / 80));
      u.uT.value = t * t * (3 - 2 * t); rot.extractRotation(cam.matrixWorld); u.uInv.value.multiplyMatrices(rot, cam.projectionMatrixInverse); sky.material.uniformsNeedUpdate = true; };
    scene.add(sky); }
  let veg = null, canopy = null, vegLoading = null;
  function loadVeg() {
    if (!vegLoading) vegLoading = buildVeg().catch(err => { vegLoading = null; throw err; });
    return vegLoading;
  }
  async function buildVeg() {
    if (veg) return;
    const [cp, colBm] = await Promise.all([get("canopy_1m.png").then(pixels), get("canopy_colour_1m.jpg").then(b => createImageBitmap(b))]);
    const cc = document.createElement("canvas"); cc.width = colBm.width; cc.height = colBm.height; const cx = cc.getContext("2d"); cx.drawImage(colBm, 0, 0);
    const cd = cx.getImageData(0, 0, cc.width, cc.height).data, w = cp.w, h = cp.h, B = 3 * CELL; vegCol = { cd, w, h, B };
    const vid = new Int32Array(w * h).fill(-1), top = [], gnd = [], xs = [], ns = [], colr = []; let nv = 0;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const k = j * w + i, v = cp.d[k * 4] * 256 + cp.d[k * 4 + 1]; if (!v) continue;
      const x = (i + .5) * B, n = (j + .5) * B; vid[k] = nv++; xs.push(x); ns.push(n); top.push(v / 100); gnd.push(gAt(x, n));
      colr.push(cd[k * 4] / 255, cd[k * 4 + 1] / 255, cd[k * 4 + 2] / 255); }
    const H_ = new Float32Array(w * h); for (let k = 0; k < w * h; k++) if (vid[k] >= 0) H_[k] = Math.max(0.1, top[vid[k]] - gnd[vid[k]]);
    const soft = [0, 1, 2].map(c => { const A = new Float32Array(w * h); for (let k = 0; k < w * h; k++) A[k] = cd[k * 4 + c]; return soften(A, w, h, 2); }), o3 = [0, 0, 0];  // half the photo's own colour at the spot, half the colour round it
    const sh = tuftShade(H_, w, h, B, 2), pos = new Float32Array(nv * 3), cols = new Uint8Array(nv * 4);
    for (let k = 0; k < w * h; k++) { const q = vid[k]; if (q < 0) continue; pos[q * 3] = xs[q] - W / 2; pos[q * 3 + 2] = ns[q] - Hm / 2;
      for (let c = 0; c < 3; c++) o3[c] = (cd[k * 4 + c] + soft[c][k]) / 2; lift(o3, 0); for (let c = 0; c < 3; c++) cols[q * 4 + c] = Math.min(255, o3[c] * sh[k]); cols[q * 4 + 3] = 115; }  // tufts 2.3 m across on a 1.05 m grid
    const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(pos, 3)); geo.setAttribute("tint", new THREE.BufferAttribute(cols, 4, true));
    canopy = new THREE.Points(geo, tuftMat(true)); canopy.userData = { top: Float32Array.from(top), gnd: Float32Array.from(gnd) };
    scene.add(canopy); veg = true; vegHeights(); vegLook(); loadTrunks().catch(() => {});
  }
  function vegHeights() {
    if (!veg) return; const e = state.exag;
    { const p = canopy.geometry.attributes.position.array, { top, gnd } = canopy.userData; for (let q = 0; q < top.length; q++) p[q * 3 + 1] = top[q] + gnd[q] * (e - 1);
      canopy.geometry.attributes.position.needsUpdate = true; canopy.geometry.computeBoundingSphere(); }
  }
  // ---- the canopy, drawn straight from the 2023 canopy height model (35 cm) ----
  // Each canopy cell is one tuft of leaves standing at that cell's measured height. There are no tree shapes: a crown looks the
  // way it does because its cells are at the heights the lidar measured. Where a cell stands above its lowest neighbour, more
  // tufts run down the crown's side to that neighbour's height, or to the crown's underside if that is higher; the lidar sees
  // only the top, so those side tufts and the underside (30 % of the tree's height for an evergreen, 50 % for a deciduous tree)
  // are filled in, not measured. Trunks are filled in too, one under each crown's highest cell.
  // crowns.py writes tiles/k_c_r.png on the 35 cm tile grid: red is the canopy height in 0.2 m steps, green and the low 4 bits of
  // blue number the crown within the tile, blue + 128 marks an evergreen (VCGI 2022 tree canopy layer). The colour is the summer
  // photo over the cell. Within TREE_FULL of the camera every cell is drawn; out to TREE_NEAR, the highest of each 2 x 2 cells;
  // beyond that, the highest of each 3 x 3 (canopy_1m.png).
  let crownTiles = null, vegCol = null; const TREE_NEAR = 200, TREE_FULL = 80, cutU = { cam: { value: new THREE.Vector2() }, r: { value: 0 } };
  let crownMat = null, trunkGeo = null, barks = null, crownBusy = false, lastBuild = null, leafTex = null, cardMat = null, limbMat = null; const TREE_LEAF = 90, LEAF_FINE = 30, tuftU = { px: { value: 600 }, op: { value: 1 } };
  // Within TREE_LEAF of the camera the tufts give way to leafy twigs (flat cards fixed in the world, not turning to face you), and
  // limbs join them to their trunk, so you can stand under a tree. The tree slider thins the leaves; what is left stays solid.
  function leaves() {  // the tuft picture for trees further off: twigs of uneven length spread round a middle, so the outline is ragged
    if (leafTex) return leafTex; const src = twigs().image, c = document.createElement("canvas"); c.width = c.height = 256; const x = c.getContext("2d"), len = [118, 84, 124, 96, 72, 120, 90, 110, 78];
    len.forEach((L, q) => { x.save(); x.translate(128, 128); x.rotate(q * 0.7 + (q % 3) * 0.14); x.drawImage(src, 0, 0, 512, 512, -L * 0.42, -L, L * 0.84, L); x.restore(); });
    leafTex = new THREE.CanvasTexture(c); return leafTex; }
  let twigTex = null;
  function twigs() {  if (twigTex) return twigTex;  // two twig pictures side by side, growing upward: broad leaves on the left, needles on the right
    const c = document.createElement("canvas"); c.width = 1024; c.height = 512; const x = c.getContext("2d"), rnd = rng(77);
    const twig = (x0, y0, x1, y1, w) => { x.strokeStyle = "rgb(92,80,66)"; x.lineWidth = w; x.lineCap = "round"; x.beginPath(); x.moveTo(x0, y0); x.lineTo(x1, y1); x.stroke(); };
    const leaf = (px, py, a, len) => { const s = 135 + rnd() * 120 | 0; x.save(); x.translate(px, py); x.rotate(a); x.fillStyle = `rgb(${s},${s},${s})`; x.beginPath(); x.moveTo(0, 0);
      x.bezierCurveTo(len * 0.25, -len * 0.42, len * 0.7, -len * 0.34, len, 0); x.bezierCurveTo(len * 0.7, len * 0.34, len * 0.25, len * 0.42, 0, 0); x.fill();
      x.strokeStyle = `rgb(${s - 45},${s - 45},${s - 45})`; x.lineWidth = 1.2; x.beginPath(); x.moveTo(0, 0); x.lineTo(len * 0.9, 0); x.stroke(); x.restore(); };
    const needles = (x0, y0, x1, y1) => { const L = Math.hypot(x1 - x0, y1 - y0), a = Math.atan2(y1 - y0, x1 - x0); twig(x0, y0, x1, y1, 3);
      for (let t = 0; t < L; t += 2.2) for (const sd of [-1, 1]) { const s = 120 + rnd() * 125 | 0, b = a + sd * (0.75 + rnd() * 0.35), n = 17 + rnd() * 9, px = x0 + (x1 - x0) * t / L, py = y0 + (y1 - y0) * t / L; x.strokeStyle = `rgb(${s},${s},${s})`; x.lineWidth = 2.6; x.beginPath(); x.moveTo(px, py); x.lineTo(px + Math.cos(b) * n, py + Math.sin(b) * n); x.stroke(); } };
    for (const nd of [0, 1]) { const cx = 256 + nd * 512; twig(cx, 510, cx, 60, 7);
      for (let k = 0; k < 19; k++) { const t = k / 19, y = 480 - t * 420, sd = k % 2 ? 1 : -1, len = (nd ? 225 : 190) * Math.sqrt(1 - t * 0.85) * (0.8 + rnd() * 0.25), a = -Math.PI / 2 + sd * (1.15 - t * 0.5 + rnd() * 0.15), ex = cx + Math.cos(a) * len, ey = y + Math.sin(a) * len;
        if (nd) needles(cx, y, ex, ey); else { twig(cx, y, ex, ey, 3); for (let m = 0; m < 12; m++) { const f = 0.12 + m * 0.08; leaf(cx + (ex - cx) * f, y + (ey - y) * f, a + (m % 2 ? 1 : -1) * (0.5 + rnd() * 0.6), 27 + rnd() * 12); } leaf(ex, ey, a, 34); } }
      if (nd) needles(cx, 120, cx, 25); else for (const b of [-0.6, 0, 0.6]) leaf(cx, 66, -Math.PI / 2 + b, 48); }
    twigTex = new THREE.CanvasTexture(c); twigTex.anisotropy = 4; return twigTex; }
  function barkTex() { const c = document.createElement("canvas"); c.width = 128; c.height = 512; const x = c.getContext("2d"), rnd = rng(5); x.fillStyle = "#c9c9c9"; x.fillRect(0, 0, 128, 512);
    for (let q = 0; q < 900; q++) { const s = 90 + rnd() * 165 | 0; x.fillStyle = `rgba(${s},${s},${s},.5)`; x.fillRect(rnd() * 128, rnd() * 512, 1.5 + rnd() * 4, 14 + rnd() * 50); }
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(2, 5); t.encoding = THREE.sRGBEncoding; return t; }
  function tuftMat(far) {
    return new THREE.ShaderMaterial({ uniforms: { tex: { value: leaves() }, uPx: tuftU.px, uOp: tuftU.op, uCam: cutU.cam, uR: cutU.r },
      vertexShader: `attribute vec4 tint; uniform float uPx; uniform float uOp; uniform vec2 uCam; uniform float uR; varying vec3 vC; varying vec2 vRot;
        void main() { vC = pow(tint.rgb, vec3(2.2)); float f = fract(dot(position.xz, vec2(0.731, 1.117)) + position.y * 0.377), a = f * 6.2832; vRot = vec2(cos(a), sin(a));
          vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv;
          gl_PointSize = max(1.5, tint.a * 5.1 * projectionMatrix[1][1] * uPx * 0.5 / (projectionMatrix[3][3] == 1.0 ? 1.0 : max(0.5, -mv.z)));
          if (fract(f * 37.0) > uOp) gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
          ${far ? "if (distance(position.xz, uCam) < uR) gl_Position = vec4(0.0, 0.0, 2.0, 1.0);" : ""} }`,
      fragmentShader: `uniform sampler2D tex; varying vec3 vC; varying vec2 vRot;
        void main() { vec2 p = gl_PointCoord - 0.5; vec4 t = texture2D(tex, vec2(p.x * vRot.x - p.y * vRot.y, p.x * vRot.y + p.y * vRot.x) + 0.5); if (t.a < 0.45) discard;
          gl_FragColor = vec4(vC * t.r * 1.4, 1.0);
          #include <encodings_fragment>
        }` }); }
  function twigMat() {
    return new THREE.ShaderMaterial({ side: THREE.DoubleSide, uniforms: { tex: { value: twigs() }, uOp: tuftU.op },
      vertexShader: `attribute vec4 tint; varying vec3 vC; varying vec2 vUv; varying float vH, vD;
        void main() { vC = pow(tint.rgb, vec3(2.2)); vH = tint.a; vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); vD = -mv.z; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform sampler2D tex; uniform float uOp; varying vec3 vC; varying vec2 vUv; varying float vH, vD;
        void main() { if (vH > uOp || vD < 1.0) discard; vec4 t = texture2D(tex, vUv); vec2 d = fwidth(vUv) * vec2(1024.0, 512.0); if (t.a * (1.0 + 0.3 * max(0.0, log2(max(d.x, d.y)))) < 0.5) discard;
          gl_FragColor = vec4(vC * min(1.0, t.r / max(t.a, 0.4)) * 1.4, 1.0);
          #include <encodings_fragment>
        }`, extensions: { derivatives: true } }); }
  function soften(A, w, h, r) {  // box average
    const S1 = new Float32Array(w * h), S = new Float32Array(w * h), n = 2 * r + 1, cl = (v, m) => v < 0 ? 0 : v > m ? m : v;
    for (let j = 0; j < h; j++) { let s = 0; for (let k = -r; k <= r; k++) s += A[j * w + cl(k, w - 1)]; for (let i = 0; i < w; i++) { S1[j * w + i] = s / n; s += A[j * w + cl(i + r + 1, w - 1)] - A[j * w + cl(i - r, w - 1)]; } }
    for (let i = 0; i < w; i++) { let s = 0; for (let k = -r; k <= r; k++) s += S1[cl(k, h - 1) * w + i]; for (let j = 0; j < h; j++) { S[j * w + i] = s / n; s += S1[cl(j + r + 1, h - 1) * w + i] - S1[cl(j - r, h - 1) * w + i]; } }
    return S; }
  function lift(o, q) {  // the photo's blue cast in shade taken out of the leaves, and its black tree shadows brought up to a dark leaf green
    o[q + 2] = Math.min(o[q + 2], o[q + 1] * 0.78); o[q] = Math.max(o[q], o[q + 1] * 0.68); const l = 0.3 * o[q] + 0.59 * o[q + 1] + 0.11 * o[q + 2]; if (l >= 75) return; const t = (75 - l) / 75 * 0.7; o[q] += (60 - o[q]) * t; o[q + 1] += (80 - o[q + 1]) * t; o[q + 2] += (45 - o[q + 2]) * t; }
  function tuftShade(H, w, h, cell, r) {  // light on each cell from the slope of the canopy round it, darker where it sits below its neighbours
    const S = soften(H, w, h, r), out = new Float32Array(w * h), cl = (v, m) => v < 0 ? 0 : v > m ? m : v;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const q = j * w + i; if (!H[q]) continue;
      const gx = (S[j * w + cl(i + 1, w - 1)] - S[j * w + cl(i - 1, w - 1)]) / (2 * cell), gz = (S[cl(j + 1, h - 1) * w + i] - S[cl(j - 1, h - 1) * w + i]) / (2 * cell);
      const l = Math.max(0, (0.54 * gx + 0.65 + 0.54 * gz) / Math.sqrt(1 + gx * gx + gz * gz)); out[q] = (0.72 + 0.5 * l) * (1 + Math.max(-0.45, Math.min(0.12, (H[q] - S[q]) * 0.07))); }
    return out; }
  function filled(H, N, r) {  // the canopy's outer surface: gaps narrower than 2r+1 cells closed (highest, then lowest, in a square window). Only used to find crown sides
    const pass = (A, f, sx, sy) => { const O = new Float32Array(N * N); for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { let v = A[j * N + i]; for (let k = -r; k <= r; k++) { const a = i + k * sx, b = j + k * sy; if (a >= 0 && b >= 0 && a < N && b < N) v = f(v, A[b * N + a]); } O[j * N + i] = v; } return O; };
    const hi = (a, b) => a > b ? a : b, lo = (a, b) => a < b ? a : b; return pass(pass(pass(pass(H, hi, 1, 0), hi, 0, 1), lo, 1, 0), lo, 0, 1); }
  async function loadTrunks() {
    if (crownTiles) return; crownTiles = new Map(); crownMat = tuftMat(false); cardMat = twigMat(); limbMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    trunkGeo = new THREE.CylinderGeometry(0.4, 1, 1, 8, 1, true); trunkGeo.translate(0, 0.5, 0);
    const lin = h => new THREE.Color(h).convertSRGBToLinear();
    const bt = barkTex(); barks = [new THREE.MeshLambertMaterial({ color: lin(0x8a8176), map: bt }), new THREE.MeshLambertMaterial({ color: lin(0x66523f), map: bt })];  // deciduous grey bark, evergreen brown bark
    trunkLook();
  }
  async function crownTile(c, r) {  // one tile's canopy: heights, crown numbers, shade, colours, and each crown's highest cell and type
    const key = c + "_" + r; if (crownTiles.has(key)) return crownTiles.get(key);
    const p = (async () => {
      const [kb, ub] = await Promise.all([get(`tiles/k_${c}_${r}.png`), get(`tiles/u_${c}_${r}.jpg`)]);
      const k = await pixels(kb), u = await pixels(ub), N = TP, n = N * N, H = new Float32Array(n), ID = new Uint16Array(n);
      let most = 0; for (let q = 0; q < n; q++) { const R_ = k.d[q * 4]; if (!R_) continue; H[q] = R_ * 0.2; ID[q] = k.d[q * 4 + 1] | ((k.d[q * 4 + 2] & 15) << 8); if (ID[q] > most) most = ID[q]; }
      const hmax = new Float32Array(most + 1), top = new Int32Array(most + 1).fill(-1), ev = new Uint8Array(most + 1);
      for (let q = 0; q < n; q++) { const id = ID[q]; if (!id) continue; if (H[q] > hmax[id]) { hmax[id] = H[q]; top[id] = q; } ev[id] = k.d[q * 4 + 2] >> 7; }
      // a crown's leaves take 60 % of the crown's own average colour (its lit cells count most) and 40 % of the photo at the cell
      const sum = new Float64Array((most + 1) * 4), col = new Float32Array(n * 4);
      for (let q = 0; q < n; q++) { const id = ID[q]; if (!id) continue; const a = u.d[q * 4], b = u.d[q * 4 + 1], d = u.d[q * 4 + 2], w = (a + b + d) ** 2; sum[id * 4] += a * w; sum[id * 4 + 1] += b * w; sum[id * 4 + 2] += d * w; sum[id * 4 + 3] += w; }
      for (let q = 0; q < n; q++) { const id = ID[q]; if (!id) continue; for (let c = 0; c < 3; c++) col[q * 4 + c] = 0.6 * sum[id * 4 + c] / Math.max(1, sum[id * 4 + 3]) + 0.4 * u.d[q * 4 + c]; lift(col, q * 4); }
      return { c, r, N, H, F: filled(H, N, 2), ID, col, sh: tuftShade(H, N, N, CELL, 4), hmax, top, ev, most, parts: null };
    })();
    crownTiles.set(key, p); p.catch(() => crownTiles.delete(key)); return p;
  }
  function buildCrowns(T, cx, cn, R, LR) {  // the canopy of tile T within R of (cx, cn) in map metres, as leafy twigs within LR
    const { N, H, F, ID, col, sh, hmax, ev, top } = T, x0 = T.c * TM, n0 = T.r * TM, e = state.exag, base = id => hmax[id] * (ev[id] ? 0.3 : 0.5);
    let pos = new Float32Array(3e5), tint = new Uint8Array(4e5), nv = 0;
    const put = (q, i, j, y, k, size) => { if ((nv + 1) * 3 > pos.length) { const a = new Float32Array(pos.length * 2); a.set(pos); pos = a; const b = new Uint8Array(tint.length * 2); b.set(tint); tint = b; }
      pos[nv * 3] = x0 + (i + 0.5) * CELL - W / 2; pos[nv * 3 + 1] = y; pos[nv * 3 + 2] = n0 + (j + 0.5) * CELL - Hm / 2;
      for (let c = 0; c < 3; c++) tint[nv * 4 + c] = Math.min(255, col[q * 4 + c] * k); tint[nv * 4 + 3] = size * 50; nv++; };
    // leafy twigs: base, direction and spread of each card
    let cp = new Float32Array(12 * 4096), ct = new Uint8Array(16 * 4096), cu = new Float32Array(8 * 4096), nc = 0; const spots = new Map(), bush = [];
    const grow = () => { const g2 = (A, C_) => { const a = new C_(A.length * 2); a.set(A); return a; }; cp = g2(cp, Float32Array); ct = g2(ct, Uint8Array); cu = g2(cu, Float32Array); };
    const card = (q, i, j, y, k, size, s, fold) => {  // fold: creased along the twig, so it never shows as a flat sliver
      const r1 = s * 0.6180340 % 1, r2 = s * 0.7548777 % 1, r3 = s * 0.5698403 % 1, r4 = s * 0.3819660 % 1, id = ID[q], t = top[id], yaw = Math.atan2(j - ((t / N) | 0), i - t % N) + (r1 - 0.5) * 2.4, dip = (ev[id] ? -0.35 : -0.15) + (r2 - 0.5) * 0.9, roll = (r3 - 0.5) * 2.2;
      const ax = Math.cos(yaw) * Math.cos(dip), ay = Math.sin(dip), az = Math.sin(yaw) * Math.cos(dip), hx = -Math.sin(yaw), hz = Math.cos(yaw), ux = -Math.cos(yaw) * Math.sin(dip), uy = Math.cos(dip), uz = -Math.sin(yaw) * Math.sin(dip);
      const cr = Math.cos(roll), sr = Math.sin(roll), bx = hx * cr + ux * sr, by = uy * sr, bz = hz * cr + uz * sr, nx = ux * cr - hx * sr, ny = uy * cr, nz = uz * cr - hz * sr, X = x0 + (i + 0.5) * CELL - W / 2, Z = n0 + (j + 0.5) * CELL - Hm / 2, hs = size / 2, kk = k * (0.85 + 0.3 * r4);
      for (const [l, r] of fold ? [[-1, 0], [0, 1]] : [[-1, 1]]) { if ((nc + 1) * 12 > cp.length) grow();
        for (let v = 0; v < 4; v++) { const a = v & 2 ? hs : -hs, u_ = v & 1 ? r : l, b = u_ * hs * (fold ? 0.85 : 1), f = fold ? Math.abs(u_) * hs * -0.55 : 0, o = nc * 4 + v; cp[o * 3] = X + ax * a + bx * b + nx * f; cp[o * 3 + 1] = y + ay * a + by * b + ny * f; cp[o * 3 + 2] = Z + az * a + bz * b + nz * f;
          for (let c = 0; c < 3; c++) ct[o * 4 + c] = Math.min(255, col[q * 4 + c] * kk); ct[o * 4 + 3] = r4 * 254; cu[o * 2] = (ev[id] ? 0.502 : 0.002) + (u_ + 1) * 0.248; cu[o * 2 + 1] = v & 2 ? 0.998 : 0.002; }
        nc++; } };
    for (let J = 0; J < N; J += 2) for (let I = 0; I < N; I += 2) {
      const dd = Math.hypot(x0 + (I + 1) * CELL - cx, n0 + (J + 1) * CELL - cn); if (dd > R) continue;
      const leafy = dd < LR, full = dd < (LR ? LEAF_FINE : TREE_FULL), st = full ? 1 : 2; let hq = -1;
      if (!full) { for (const q of [J * N + I, J * N + I + 1, J * N + N + I, J * N + N + I + 1]) if (H[q] && (hq < 0 || H[q] > H[hq])) hq = q; if (hq < 0) continue; }
      for (let s = 0; s < (full ? 4 : 1); s++) { const q = full ? (J + (s >> 1)) * N + I + (s & 1) : hq; if (!H[q]) continue;
        const i = q % N, j = (q / N) | 0, id = ID[q], h = H[q], g = gAt(x0 + (i + 0.5) * CELL, n0 + (j + 0.5) * CELL) * e, size = full ? 1.0 : 1.7, step = full ? 0.5 : 0.9;
        const k = (h <= 5 ? Math.max(0.85, sh[q]) : sh[q]) * (ev[id] ? 0.93 : 1), bs = base(id);
        // a return from inside a crown, through a gap in its leaves: too low for the crown, too high for a bush
        if (h > 5 && h < bs && F[q] - h > 2.5) continue;
        const add = leafy ? (a, b_, y, kk, m) => card(q, a, b_, y, kk, full ? (ev[id] ? 1.0 : 0.85) : 1.75, q * 3 + m * 101, full) : (a, b_, y, kk) => put(q, a, b_, y, kk, size * 1.1);
        if (leafy) { add(i, j, g + h - 0.15, k, 0); if (h <= 5) { if (full) bush.push(q); } else if (dd < 60) { const sk = id * 65536 + (j >> 3) * 256 + (i >> 3), o = spots.get(sk); if (!o) spots.set(sk, [q, q]); else { if (H[q] > H[o[0]]) o[0] = q; if (h < H[o[1]]) o[1] = q; } } } else put(q, i, j, g + h, k, size);
        if (h <= 5) { let m = 0; for (let y = h - step; y > 0.4; y -= step) { m++; const a1 = (q * 7 + m * 13) % 17 / 17 - 0.5, a2 = (q * 11 + m * 5) % 19 / 19 - 0.5; if (full && (q + m) % 2) continue; add(i + a1 * 2 * st, j + a2 * 2 * st, g + y, k * Math.max(0.75, 1 - 0.06 * (h - y)), m); } continue; }  // bushes and saplings: leaves down to the ground
        let low = F[q]; if (i >= st) low = Math.min(low, F[q - st]); if (i < N - st) low = Math.min(low, F[q + st]); if (j >= st) low = Math.min(low, F[q - st * N]); if (j < N - st) low = Math.min(low, F[q + st * N]);
        const b = base(id), t = top[id], ti = t % N, tj = (t / N) | 0; low = Math.max(low, b); let m = 0;
        for (let y = h - step; y > low; y -= step) { m++; const f = (h - y) / Math.max(1, h - b), w = 0.5 * f * f, a1 = (q * 7 + m * 13) % 17 / 17 - 0.5, a2 = (q * 11 + m * 5) % 19 / 19 - 0.5;  // the side leans in toward the crown's middle as it goes down
          add(i + (ti - i) * w + a1 * 2 * st, j + (tj - j) * w + a2 * 2 * st, g + y, k * Math.max(0.6, 1 - 0.035 * (h - y)) * (1 + 0.25 * a1), m); } } }
    if (!nv && !nc) return null;
    const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(pos.slice(0, nv * 3), 3)); geo.setAttribute("tint", new THREE.BufferAttribute(tint.slice(0, nv * 4), 4, true)); geo.computeBoundingSphere();
    const parts = [], M = new THREE.Matrix4(), tr = [[], []];
    if (nv) parts.push(new THREE.Points(geo, crownMat));
    if (nc) { const cg = new THREE.BufferGeometry(), ix = new Uint32Array(nc * 6); for (let c = 0; c < nc; c++) ix.set([c * 4, c * 4 + 1, c * 4 + 2, c * 4 + 2, c * 4 + 1, c * 4 + 3], c * 6);
      cg.setAttribute("position", new THREE.BufferAttribute(cp.slice(0, nc * 12), 3)); cg.setAttribute("tint", new THREE.BufferAttribute(ct.slice(0, nc * 16), 4, true)); cg.setAttribute("uv", new THREE.BufferAttribute(cu.slice(0, nc * 8), 2)); cg.setIndex(new THREE.BufferAttribute(ix, 1)); cg.computeBoundingSphere(); parts.push(new THREE.Mesh(cg, cardMat));
      // limbs: one to the highest twig in each 2.8 m square of a crown, and one to its lowest where that hangs 3 m or more below
      const lp = [], lc = [], li = [], tint2 = [[0.095, 0.083, 0.07], [0.05, 0.033, 0.022]];
      const limb = (a, b, ra, rb, c) => { const o = lp.length / 3, L = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1, w_ = ((o * 7) % 11 / 11 - 0.5) * 0.35 * Math.min(L, 3), mid = [a[0] + (b[0] - a[0]) * 0.5 - (b[2] - a[2]) / L * w_, a[1] + (b[1] - a[1]) * (0.35 + (o * 5) % 7 * 0.05), a[2] + (b[2] - a[2]) * 0.5 + (b[0] - a[0]) / L * w_], sx = -(b[2] - a[2]) / L, sz = (b[0] - a[0]) / L;
        for (const [p, r] of [[a, ra], [mid, (ra + rb) * 0.45], [b, rb]]) for (const [f, u_] of [[-0.87, -0.5], [0.87, -0.5], [0, 1]]) { lp.push(p[0] + sx * f * r, p[1] + u_ * r, p[2] + sz * f * r); lc.push(...c); }
        for (const s of [0, 3]) for (let m = 0; m < 3; m++) { const u0 = o + s + m, u1 = o + s + (m + 1) % 3; li.push(u0, u1, u0 + 3, u1, u1 + 3, u0 + 3); } };
      for (const two of spots.values()) for (const q of H[two[0]] - H[two[1]] > 3 ? two : [two[0]]) { const id = ID[q], t = top[id], i = q % N, j = (q / N) | 0, at = (i_, j_) => [x0 + (i_ + 0.5) * CELL, n0 + (j_ + 0.5) * CELL], [x, n] = at(i, j), [tx, tn] = at(t % N, (t / N) | 0), h = H[q], end = [x - W / 2, gAt(x, n) * e + h - 0.2, n - Hm / 2];
        if (hmax[id] <= 4) continue; const d = Math.hypot(x - tx, n - tn); if (d < 0.5) continue; const hs = Math.max(Math.min(base(id) * 0.85, h - 0.5), Math.min(h - 0.5 - d * (ev[id] ? 0.1 : 0.9), hmax[id] * 0.75));
        limb([tx - W / 2, gAt(tx, tn) * e + hs, tn - Hm / 2], end, Math.min(0.09, 0.025 + d * 0.014), 0.012, tint2[ev[id]]); }
      for (const q of bush) { const i = q % N, j = (q / N) | 0, x = x0 + (i + 0.5) * CELL, n = n0 + (j + 0.5) * CELL, bx = x0 + ((i >> 2) * 4 + 2) * CELL, bn = n0 + ((j >> 2) * 4 + 2) * CELL;  // a bush: stems from one spot on the ground in each 1.4 m square, one to each of its cells
        limb([bx - W / 2, gAt(bx, bn) * e - 0.1, bn - Hm / 2], [x - W / 2, gAt(x, n) * e + H[q] - 0.15, n - Hm / 2], 0.012 + H[q] * 0.005, 0.006, tint2[ev[ID[q]]]); }
      if (li.length) { const lg = new THREE.BufferGeometry(); lg.setAttribute("position", new THREE.Float32BufferAttribute(lp, 3)); lg.setAttribute("color", new THREE.Float32BufferAttribute(lc, 3)); lg.setIndex(li); lg.computeVertexNormals(); lg.computeBoundingSphere(); parts.push(new THREE.Mesh(lg, limbMat)); } }
    for (let id = 1; id <= T.most; id++) { const t = top[id]; if (t >= 0 && hmax[id] > (4) && Math.hypot(x0 + (t % N + 0.5) * CELL - cx, n0 + (((t / N) | 0) + 0.5) * CELL - cn) < R) tr[ev[id]].push(id); }
    tr.forEach((L, k_) => { if (!L.length) return; const m = new THREE.InstancedMesh(trunkGeo, barks[k_], L.length);
      L.forEach((id, q) => { const t = top[id], x = x0 + (t % N + 0.5) * CELL, nn = n0 + (((t / N) | 0) + 0.5) * CELL, h = hmax[id], b = base(id), rr = Math.min(0.35, 0.07 + 0.011 * h);
        M.makeScale(rr, b + (h - b) * 0.6 + 0.5, rr); M.setPosition(x - W / 2, gAt(x, nn) * e - 0.5, nn - Hm / 2);  // half a metre in the ground, for slopes
        m.setMatrixAt(q, M); });
      m.instanceMatrix.needsUpdate = true; m.frustumCulled = false; parts.push(m); });
    return parts;
  }
  function dropCrowns(T) { if (!T.parts) return; for (const p of T.parts) { scene.remove(p); if (p.isInstancedMesh) p.dispose(); else p.geometry.dispose(); } T.parts = null; }
  function trunkHeights() { lastBuild = null; trunkLook(); }  // hills stretched: rebuild on the new ground
  async function rebuildCrowns(cx, cn, R, LR = 0) {
    crownBusy = true;
    try {
      const need = []; for (const t of TL.tiles) { const dx = Math.max(0, Math.abs(cx - (t.c + 0.5) * TM) - TM / 2), dz = Math.max(0, Math.abs(cn - (t.r + 0.5) * TM) - TM / 2); if (Math.hypot(dx, dz) < R + 15) need.push(t); }
      const tiles_ = (await Promise.all(need.map(t => crownTile(t.c, t.r).catch(() => null)))).filter(Boolean);
      for (const [, p] of crownTiles) { const T = await p.catch(() => null); if (T && !tiles_.includes(T)) dropCrowns(T); }
      for (const T of tiles_) { const parts = buildCrowns(T, cx, cn, R, LR); dropCrowns(T); T.parts = parts; if (parts) for (const p_ of parts) scene.add(p_); }
      if (crownTiles.size > 12) for (const [k_, p] of crownTiles) { const T = await p.catch(() => null); if (!T || !T.parts) crownTiles.delete(k_); if (crownTiles.size <= 9) break; }
      lastBuild = { cx, cn, R, LR, e: state.exag }; cutU.r.value = R; cutU.cam.value.set(cx - W / 2, cn - Hm / 2); dirty = true;
    } finally { crownBusy = false; }
  }
  function trunkLook() {  // called with the level-of-detail check, four times a second
    const cp = camera.position, on = veg && state.treeOp > 0, alt = cp.y - gAt(cp.x + W / 2, cp.z + Hm / 2) * state.exag;
    const R = on && crownTiles && alt < TREE_NEAR ? Math.sqrt(TREE_NEAR * TREE_NEAR - alt * alt) : 0;  // the circle on the ground within TREE_NEAR of the camera
    tuftU.op.value = state.treeOp; tuftU.px.value = renderer.domElement.height;
    if (!crownTiles) return;
    if (R < 20) { if (lastBuild || cutU.r.value) { for (const [, p] of crownTiles) p.then(dropCrowns, () => {}); lastBuild = null; cutU.r.value = 0; dirty = true; } return; }
    const cx = cp.x + W / 2, cn = cp.z + Hm / 2, LR = alt < TREE_LEAF ? Math.sqrt(TREE_LEAF * TREE_LEAF - Math.max(0, alt) ** 2) : 0, far = LR ? 12 : 25;  // leafy twigs near you when you are low enough to see them
    if (!crownBusy && (!lastBuild || Math.hypot(cx - lastBuild.cx, cn - lastBuild.cn) > far || Math.abs(LR - lastBuild.LR) > 8 || Math.abs(R - lastBuild.R) > 25 || lastBuild.e !== state.exag)) rebuildCrowns(cx, cn, R, LR);
  }
  function vegLook() {
    trunkLook();
    if (!veg) return;
    canopy.visible = state.treeOp > 0;
  }

  // ---- buildings (house, cabin, barn, long building): roofs from the 2023 lidar surface at 35 cm, resampled on a 25 cm grid turned to line up with
  // each building's walls. Roof colour is the median of the 2024 leaf-off photo over the roof. Each footprint cell is one roof square. A corner averages the cells around it that sit within 0.5 m of this cell,
  // so roof planes stay smooth and a step between roof levels stays a step. Walls drop from the roof edge to the bare earth.
  // The house and barn are painted from family photos and the cabin from a description (below); the long building keeps plain light grey walls.
  const bldGroup = new THREE.Group(); scene.add(bldGroup);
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
    const MAPS = { Siding: lap, Boards: lap, Roof: seamM, Flagstone: yardTex.flag, Fieldstone: yardTex.wall, Cap: yardTex.flag, Tin: yardTex.tin, Gravel: yardTex.gravel, Bed: yardTex.bed };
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

  function setExag(e) { state.exag = e; coarseHeights(); for (const t of tiles) if (t.fine) fineHeights(t); vegHeights(); trunkHeights(); bldHeights(); }
  repaint(); setExag(1);

  // ---- look-around camera: dragging turns the camera's own view in place; it stays where it is ----
  // one finger or left mouse: look around. Two fingers: slide across the land, pinch to move forward or back.
  // mouse wheel: forward and back. Right mouse or shift-drag: slide. Keys: WASD or arrows, Q and E for down and up.
  camera.rotation.order = "YXZ";
  const look = { yaw: 0, pitch: -0.5 }, EYE = 1.7;
  const w3 = (x, y, up = 0) => { const p = P(x, Hm - y, gAt(x, Hm - y) * state.exag + up); return new THREE.Vector3(p[0], p[1], p[2]); };
  const groundY = v => gAt(v.x + W / 2, v.z + Hm / 2) * state.exag;
  const aboveGround = () => Math.max(2, camera.position.y - groundY(camera.position));
  function aim(target) { const d = target.clone().sub(camera.position); look.yaw = Math.atan2(-d.x, -d.z); look.pitch = Math.atan2(d.y, Math.hypot(d.x, d.z)); }
  const lookAt = (from, to) => { const d = to.clone().sub(from); return { yaw: Math.atan2(-d.x, -d.z), pitch: Math.atan2(d.y, Math.hypot(d.x, d.z)) }; };
  function applyLook() {
    look.pitch = Math.max(-Math.PI / 2 + 0.01, Math.min(1.2, look.pitch));
    const p = camera.position; p.x = Math.max(-W, Math.min(W, p.x)); p.z = Math.max(-Hm, Math.min(Hm, p.z));
    p.y = Math.min(8000, Math.max(groundY(p) + EYE, p.y));
    camera.rotation.set(look.pitch, look.yaw, 0);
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
  const pinGroup = new THREE.Group(); scene.add(pinGroup);
  for (const pl of PLACES) {
    const c = document.createElement("canvas"), g = c.getContext("2d"), f = 30; g.font = `600 ${f}px Figtree, system-ui, sans-serif`;
    const tw = Math.ceil(g.measureText(pl.name).width) + 28; c.width = tw; c.height = 84;
    g.font = `600 ${f}px Figtree, system-ui, sans-serif`; g.fillStyle = "rgba(16,19,20,.85)"; g.beginPath(); g.roundRect ? g.roundRect(0, 0, tw, 46, 12) : g.rect(0, 0, tw, 46); g.fill();
    g.fillStyle = "#ffb400"; g.beginPath(); g.moveTo(tw / 2 - 9, 46); g.lineTo(tw / 2 + 9, 46); g.lineTo(tw / 2, 62); g.fill();
    g.fillStyle = "#eef0ee"; g.fillText(pl.name, 14, 33);
    const tex = new THREE.CanvasTexture(c); tex.encoding = THREE.sRGBEncoding;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, sizeAttenuation: false, transparent: true }));
    sp.center.set(0.5, 22 / 84); sp.userData = { pl, w: tw, h: 84 }; sp.renderOrder = 10; pinGroup.add(sp);
  }
  function pinLayout() { const k = 0.42 / Math.max(500, el.clientHeight);
    for (const sp of pinGroup.children) { const { pl, w, h } = sp.userData; sp.position.copy(w3(pl.x, pl.y, pl.ring ? 2 : 4)); sp.scale.set(w * k, h * k, 1); } }
  pinGroup.visible = state.layers.pins; repaint();

  // ---- touch, mouse and keys ----
  // one finger or left mouse drag: look around from where you are. The view follows the finger.
  // two fingers or right mouse drag: grab the land and slide it; pinch or wheel: move toward the spot under your fingers.
  const el = renderer.domElement, ptrs = new Map(); let lastTap = 0, tapStart = null, pinch = null, grab = null;
  const ndc = (cx, cy) => { const r = el.getBoundingClientRect(); return [(cx - r.left) / r.width * 2 - 1, -(cy - r.top) / r.height * 2 + 1]; };
  // double-tap or double-click: fly toward that spot, ending a short way off and facing it
  function flyTo(cx, cy) { const hit = hitAt(...ndc(cx, cy)); if (!hit) return;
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
        look.yaw += dx * k; look.pitch += dy * k; const cl = v => Math.max(-0.002, Math.min(0.002, v)); vel.yaw = cl(dx * k / dt); vel.pitch = cl(dy * k / dt); vel.t = now; }
      p.x = e.clientX; p.y = e.clientY;
    } else if (ptrs.size === 2) { p.x = e.clientX; p.y = e.clientY; const [mx, my, d] = mid();
      if (pinch[2] > 20 && d > 20 && grab) zoomToward(grab.p, pinch[2] / d);
      slideTo(mx, my); pinch = [mx, my, d]; } });
  const up = e => { if (!ptrs.delete(e.pointerId)) return;
    if (ptrs.size === 1) { const [q] = ptrs.values(); grab = null; if (q.slide) startGrab(q.x, q.y); }
    pinch = ptrs.size === 2 ? mid() : null; if (ptrs.size) tapStart = null;
    if (!ptrs.size) { grab = null; if (performance.now() - vel.t > 60) { vel.yaw = vel.pitch = 0; vel.slide.set(0, 0, 0); } }
    if (tapStart && Math.hypot(e.clientX - tapStart.x, e.clientY - tapStart.y) < 12 && performance.now() - tapStart.t < 300) {
      const now = performance.now(), cx = e.clientX, cy = e.clientY; clearTimeout(tapTimer);
      if (e.pointerType !== "mouse" && now - lastTap < 350) { flyTo(cx, cy); lastTap = 0; }
      else { lastTap = now; tapTimer = setTimeout(() => trailName(cx, cy), 360); } }
    tapStart = null; };
  el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
  el.addEventListener("dblclick", e => { clearTimeout(tapTimer); flyTo(e.clientX, e.clientY); });
  // a single tap on a trail shows its name for a moment
  let tapTimer = 0, toastTimer = 0;
  function trailName(cx, cy) { const h = hitAt(...ndc(cx, cy)); if (!h) return;
    const x = h.point.x + W / 2, y = Hm - (h.point.z + Hm / 2), tol = Math.max(4, h.point.distanceTo(camera.position) * 0.04);
    let best = null, bd = tol;
    for (const t of L.trails) { if (/driveway/i.test(t.name) || !state.layers.trails) continue;
      if (isPossible(t) ? !state.layers.possible : (trailOff[t.name] || (t.name.includes("+") && t.name.split(" + ").every(n => trailOff[n])))) continue;
      const p = t.pts; for (let q = 1; q < p.length; q++) { const [ax, ay] = p[q - 1], [bx, by] = p[q], dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
        const f = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)), d = Math.hypot(ax + f * dx - x, ay + f * dy - y); if (d < bd) { bd = d; best = t.name; } } }
    if (!best) return; const tt = $("toast"); tt.textContent = best === "possible trail" ? "Possible trail" : best.replace(" + ", " and ");
    tt.style.left = cx + "px"; tt.style.top = cy + "px"; tt.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { tt.hidden = true; }, 2200); }
  el.addEventListener("wheel", e => { e.preventDefault(); anim = null; busy();
    const h = hitAt(...ndc(e.clientX, e.clientY)), t = h ? h.point : onPlane(e.clientX, e.clientY, camera.position.y - Math.max(20, aboveGround()));
    const dy = e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY; if (t) zoomToward(t, Math.exp(Math.max(-0.5, Math.min(0.5, dy * 0.0015)))); }, { passive: false });
  const keys = new Set();
  addEventListener("keydown", e => { if (e.target.closest && e.target.closest("input")) return; keys.add(e.key.toLowerCase()); });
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
  function lowRes(on) { if (on === lowNow || fullDPR <= moveDPR) return; lowNow = on; renderer.setPixelRatio(on ? moveDPR : fullDPR); tuftU.px.value = renderer.domElement.height; }

  function resize() { const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); pinLayout(); }
  addEventListener("resize", resize); resize();
  if (wantExag !== 1) setExag(wantExag);
  camera.position.copy(w3(W / 2 - 700, -900, 1500)); aim(w3(W / 2, Hm / 2));
  // ---- controls along the edges: three round buttons at the bottom (Trails, Map, Places). Each opens one tray, one tap deep:
  // trail dots down the left edge, five map icons up the right edge, a row of place names above the buttons.
  // One tray is open at a time, and a touch on the map closes it.
  const strips = { trails: $("trails"), map: $("map"), places: $("places") };
  function show(name, on) {
    for (const k in strips) { strips[k].hidden = !(on && k === name); document.querySelector(`#dock [data-open=${k}]`).setAttribute("aria-expanded", !strips[k].hidden); }
    if (on && name === "trails") nameDots();
    if (on && name === "map") tray("ground"); else tray(null);
  }
  function closeAll() { show(null, false); }
  $("dock").addEventListener("click", e => { const b = e.target.closest("button"); if (b) { show(b.dataset.open, strips[b.dataset.open].hidden); closeHelp(); } });

  // Trails: one coloured dot per trail. The names show beside the dots for a few seconds when the column opens, then fold away.
  const TRAILS = [...new Set(L.trails.map(t => t.name))].filter(n => !/driveway|\+/i.test(n) && n !== "possible trail");
  const dashSw = (c, on, off) => `repeating-linear-gradient(90deg,${c} 0 ${on}px,transparent ${on}px ${on + off}px)`;
  function dots() {
    $("trails").innerHTML = TRAILS.map(n => `<button class="dot" data-t="${n}" aria-pressed="${!trailOff[n]}" aria-label="${n}"><i style="background:${col(n)}"></i><span class="tag">${n}</span></button>`).join("") +
      `<button class="dot" data-k="possible" aria-pressed="${state.layers.possible}" aria-label="Possible trail"><i style="background:${dashSw("rgb(214,182,255)", 3, 4)}"></i><span class="tag">Possible trail</span></button>`;
  }
  let nameTimer = 0;
  function nameDots(only) { clearTimeout(nameTimer);
    for (const b of $("trails").children) b.classList.toggle("named", !only || b === only);
    nameTimer = setTimeout(() => { for (const b of $("trails").children) b.classList.remove("named"); }, only ? 1800 : 3500); }
  $("trails").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.t) trailOff[b.dataset.t] = !trailOff[b.dataset.t]; else state.layers.possible = !state.layers.possible;
    b.setAttribute("aria-pressed", b.dataset.t ? !trailOff[b.dataset.t] : state.layers.possible); nameDots(b); saveSettings(); repaint(); });
  dots();

  // Map: five icons. Ground opens four picture bubbles; lines opens five toggles; trees, hills and height each open a slider.
  const GNAMES = [["lidar", "Lidar", "g_lidar.jpg"], ["u", "Summer", "g_u.jpg"], ["s", "Fall", "g_s.jpg"], ["w", "Winter", "g_w.jpg"]];
  const LINES = [["property", "Property line", "rgba(150,30,30,.6)"], ["walls", "Stone walls", dashSw("rgba(240,236,226,.85)", 4, 4)], ["streams", "Streams", "rgb(30,95,185)"],
    ["contours", "Contours", "#6e4623"], ["pins", "Place names", "#ffb400"]];
  const ICON = { ground: '<path d="M12 3 2 8l10 5 10-5z"/><path d="m2 12 10 5 10-5"/><path d="m2 16 10 5 10-5"/>', lines: '<path d="M3 17l5-5 4 3 9-9"/><path d="M3 21h18"/>',
    trees: '<path d="M12 3 6 12h3l-4 6h14l-4-6h3z"/><path d="M12 18v3"/>', hills: '<path d="M2 19l6-9 4 5 3-4 7 8z"/>', height: '<path d="M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4"/>' };
  const LABEL = { ground: "Ground picture", lines: "Lines and names", trees: "Trees", hills: "Hills stretched", height: "Height above ground" };
  const slider = (id, label, min, max, step) => `<label class="sl"><span>${label}</span><input type="range" id="${id}" min="${min}" max="${max}" step="${step}" aria-label="${label}"><b id="${id}V"></b></label>`;
  const TRAY = {
    ground: `<div class="bubbles">` + GNAMES.map(([k, t, im]) => `<button data-gr="${k}" aria-pressed="${k === ground}"><img src="${im}" alt="">${t}</button>`).join("") + `</div>`,
    lines: `<div class="stack">` + LINES.map(([k, t, c]) => `<button class="tog" data-k="${k}" aria-pressed="${state.layers[k]}"><i class="sw" style="background:${c}"></i>${t}</button>`).join("") + `</div>`,
    trees: slider("tr", "Trees", 0, 100, 5), hills: slider("ex", "Hills", 1, 3, 0.25), height: slider("alt", "Height", 0.3, 3.5, 0.01) };
  $("map").innerHTML = Object.keys(ICON).map(k => `<div class="slot"><button class="ico" data-tray="${k}" aria-label="${LABEL[k]}" aria-expanded="false"><svg viewBox="0 0 24 24">${ICON[k]}</svg></button><div class="tray" data-of="${k}" hidden>${TRAY[k]}</div></div>`).join("");
  function tray(k) { for (const t of $("map").querySelectorAll(".tray")) { t.hidden = t.dataset.of !== k; t.previousSibling.setAttribute("aria-expanded", t.dataset.of === k); }
    if (k === "height") syncSliders(); }
  const iconLit = () => { $("map").querySelector("[data-tray=trees]").classList.toggle("lit", state.treeOp > 0);
    $("map").querySelector("[data-tray=hills]").classList.toggle("lit", state.exag !== 1); };
  $("map").addEventListener("click", async e => { const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.tray) { tray(b.getAttribute("aria-expanded") === "true" ? null : b.dataset.tray); return; }
    if (b.dataset.k) { const k = b.dataset.k; state.layers[k] = !state.layers[k]; b.setAttribute("aria-pressed", state.layers[k]);
      if (k === "pins") pinGroup.visible = state.layers.pins; else repaint(); saveSettings(); return; }
    if (b.dataset.gr) { closeAll(); const g = b.dataset.gr; if (g === ground) return;
      for (const x of $("map").querySelectorAll("[data-gr]")) x.setAttribute("aria-pressed", x === b);
      $("res").textContent = "Loading the " + b.textContent.toLowerCase() + " picture…";
      try { await wholeFor(g); } catch (err) { b.setAttribute("aria-pressed", false); $("res").textContent = "That picture did not load"; return; }
      if (b.getAttribute("aria-pressed") !== "true") return;  // another choice was made while this one loaded
      ground = settings.ground = g; saveSettings(); $("res").textContent = RES; repaint(); updateLOD(); } });
  const RES = "Windham · Vermont";
  // trees: how solid the tree tops are, 0 (off) to 100%. They load the first time they are needed.
  const setTr = v => { $("trV").textContent = v ? v + "%" : "off"; };
  $("tr").value = Math.round(state.treeOp * 100); setTr(+$("tr").value);
  $("tr").addEventListener("input", async e => { const v = +e.target.value; state.treeOp = v / 100; setTr(v); iconLit(); saveSettings();
    if (v && !veg) { $("trV").textContent = "loading…"; try { await loadVeg(); } catch (err) { $("trV").textContent = "did not load"; return; } setTr(+$("tr").value); }
    vegLook(); dirty = true; });
  if (state.treeOp > 0) loadVeg().catch(() => {});
  // height above the ground (2 m to 3 km, spaced so low heights get most of the travel); it follows the camera while its tray is open
  const fmtAlt = a => a < 1000 ? Math.round(a) + " m" : (a / 1000).toFixed(1) + " km";
  function syncSliders() { const a = aboveGround(); $("alt").value = Math.log10(a); $("altV").textContent = fmtAlt(a); }
  $("alt").addEventListener("input", e => { anim = null; mapTouched(); const a = 10 ** +e.target.value; camera.position.y = groundY(camera.position) + a; $("altV").textContent = fmtAlt(a); busy(); });
  // hills stretched upward, 1× to 3×
  $("ex").value = state.exag; $("exV").textContent = state.exag + "×";
  let exPending = 0, exWant = state.exag;
  $("ex").addEventListener("input", e => { exWant = +e.target.value; $("exV").textContent = exWant + "×"; if (exPending) return;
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
  const cab = buildings.find(b => b.name === "Cabin");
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
  $("places").innerHTML = VIEWS.map((v, i) => `<button class="card" data-v="${i}">${v.name.replace(/^From the (.)/, (m, c) => c.toUpperCase())}</button>`).join("") +
    OBJ.map((p, i) => `<button class="card" data-o="${i}">${p.name}</button>`).join("");
  $("places").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; closeAll(); stopOrbit();
    let o; if (b.dataset.v) o = VIEWS[+b.dataset.v].go(); else { const pl = OBJ[+b.dataset.o]; goPlace(pl); o = { around: w3(pl.x, pl.y, pl.ring ? 0.5 : 3), what: pl.name.replace(/^Old/, "the old").replace(/^(House|Barn|Cabin)$/, s => "the " + s.toLowerCase()) }; }
    offerOrbit(o); });

  // circling: the camera keeps its height and distance and goes once round the spot in about 40 seconds.
  // Turning round: the camera stays put and turns a full circle in about 30 seconds. Any touch on the map stops either.
  let orbitOffer = null, orbiting = false;
  function offerOrbit(o) { orbitOffer = o; orbiting = false; $("orbit").hidden = !o; if (o) $("orbit").textContent = o.stand ? "⟳ Look all the way round" : `⟳ Circle ${o.what}`; }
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

  // compass: the needle points north on the screen; a tap turns the view to face north
  $("compass").addEventListener("click", () => { mapTouched(); const p = camera.position.clone(); fly(p, p.clone().add(new THREE.Vector3(0, Math.tan(look.pitch) * 100, -100)), 700); });
  // place names that would cover a more important one fade out (House first, then Barn, Cabin and the foundation)
  const pinOrder = () => pinGroup.children.slice().sort((a, b) => RANK(a.userData.pl.name) - RANK(b.userData.pl.name));
  const v3 = new THREE.Vector3();
  function pinFade() { if (!pinGroup.visible) return; const H = el.clientHeight, Wd = el.clientWidth, s = 0.42 * H / (Math.max(500, H) * 2 * Math.tan(camera.fov * Math.PI / 360)), kept = [];
    camera.updateMatrixWorld();
    for (const sp of pinOrder()) { v3.copy(sp.position).project(camera); const x = (v3.x + 1) / 2 * Wd, y = (1 - v3.y) / 2 * H, w = sp.userData.w * s;
      const r = [x - w / 2, y - 62 * s, x + w / 2, y - 16 * s], hit = kept.some(q => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1]);
      sp.visible = v3.z < 1 && !hit; if (sp.visible) kept.push(r); } }

  // help: shown at the start of every visit, and again from the ? in the title
  const touch = matchMedia("(pointer: coarse)").matches;
  const HELP = touch ? [["Drag", "look around"], ["Two fingers", "slide the land"], ["Pinch", "move closer or back"], ["Double-tap", "fly to that spot"]]
    : [["Drag", "look around"], ["Right-drag", "slide the land"], ["Scroll wheel", "move closer or back"], ["Double-click", "fly to that spot"], ["W A S D", "walk; Q and E go down and up"]];
  $("help").innerHTML = `<b>Moving around</b><ul>${HELP.map(([a, b]) => `<li>${a}<span>${b}</span></li>`).join("")}</ul>
    <div class="lab" style="margin-bottom:10px">Trails, Map and Places sit along the bottom. Tap a trail to see its name.</div><button class="ok">Got it</button>`;
  function closeHelp() { $("help").hidden = true; }
  $("help").addEventListener("click", e => { if (e.target.closest(".ok")) closeHelp(); });
  $("helpBtn").addEventListener("click", () => { $("help").hidden = !$("help").hidden; });
  $("help").hidden = false;
  // draw only while something moves or changes (taps, layer switches); a slow 2.5 per second redraw picks up tiles as they arrive.
  // A still view then costs the phone almost nothing.
  let lastLOD = 0, lastT = 0, lastDraw = 0, dirty = true; const redraw = () => { dirty = true; };
  for (const ev of ["click", "input", "change", "pointerdown"]) document.addEventListener(ev, redraw, true);
  addEventListener("resize", redraw);
  renderer.setAnimationLoop(now => { const dt = Math.min(0.1, (now - (lastT || now)) / 1000); lastT = now;
    if (anim) { anim(now); busy(); } keyMove(dt); coast(dt); applyLook(); if (lowNow && now > busyUntil) { lowRes(false); dirty = true; }
    if (now - lastLOD > 250) { lastLOD = now; updateLOD(); }
    if (dirty || now < busyUntil || now - lastDraw > 400) { pinFade(); if (!strips.map.hidden && !$("map").querySelector("[data-of=height]").hidden && document.activeElement !== $("alt")) syncSliders(); $("needle").setAttribute("transform", `rotate(${look.yaw * 180 / Math.PI})`); renderer.render(scene, camera); lastDraw = now; dirty = false; } });
  $("load").remove();
}
main().catch(err => { $("lt").textContent = "The model did not load: " + err.message; console.error(err); });
}
