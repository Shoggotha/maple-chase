// Maple Chase lidar viewer. Ground: a coarse 2 m model of the whole property, swapped tile by tile
// for the full 35 cm lidar (heights and shading) near the camera. Canopy and low growth float above it.
{
const $ = id => document.getElementById(id);
const TEX_W = 2240, TEX_H = 4096, CELL = 0.35;
const PLACES = [];
let trailOff = {}; try { trailOff = JSON.parse(localStorage.getItem("mc-trails") || "{}") || {}; } catch (e) {}
const state = { exag: 1, canopyOp: 0.75, lowOp: 0.85,
  layers: { trails: true, possible: true, walls: false, streams: false, property: true, mask: true, contours: false, trees: false, grass: false, canopy: false, low: false, buildings: true, pins: true } };
try { const s = JSON.parse(localStorage.getItem("mc-layers") || "{}"); for (const k in state.layers) if (k in s) state.layers[k] = s[k]; } catch (e) {}

async function fetchProgress(url, weight, done) {
  const r = await fetch(url, { cache: "no-cache" }); if (!r.ok) throw new Error(url + " " + r.status);
  const total = +r.headers.get("content-length") || 0, rd = r.body.getReader(), parts = []; let got = 0;
  for (;;) { const { value, done: d } = await rd.read(); if (d) break; parts.push(value); got += value.length; done(url, total ? got / total : 0.5, weight); }
  return new Blob(parts);
}
const prog = {}; function onProg(u, f, w) { prog[u] = f * w; const s = Object.values(prog).reduce((a, b) => a + b, 0); $("bar").firstChild.style.width = Math.round(s * 100) + "%"; $("lt").textContent = Math.round(s * 100) + "% received"; }
// lossless PNG: red and green hold a 16-bit value (heights in cm), blue a byte
async function pixels(blob) {
  const bm = await createImageBitmap(blob, { colorSpaceConversion: "none", premultiplyAlpha: "none" });
  const c = document.createElement("canvas"); c.width = bm.width; c.height = bm.height;
  const x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(bm, 0, 0);
  return { w: bm.width, h: bm.height, d: x.getImageData(0, 0, bm.width, bm.height).data };
}
const get = async u => (await fetch(u)).blob();

async function main() {
  const [mapBlob, hBlob, imgBlob, layBlob, tilesBlob, bldBlob] = await Promise.all([fetchProgress("map.json", 0.04, onProg), fetchProgress("height_2m.png", 0.16, onProg),
    fetchProgress("lidar.jpg", 0.58, onProg), fetchProgress("layers.json", 0.2, onProg), fetchProgress("tiles.json", 0.02, onProg), fetchProgress("buildings.json", 0.02, onProg)]);
  const map = JSON.parse(await mapBlob.text()), extra = JSON.parse(await layBlob.text()), TL = JSON.parse(await tilesBlob.text()), buildings = JSON.parse(await bldBlob.text());
  const img = await createImageBitmap(imgBlob);
  const glb = f => fetch(f, { cache: "no-cache" }).then(r => r.ok ? r.arrayBuffer() : null).catch(() => null);
  const houseGlb = glb("house.glb"), yardGlb = glb("yard.glb");
  // ground picture: the lidar shading, the NAIP summer photo (10 August 2025, 30 cm), the NAIP fall photo (6 November 2021, 60 cm)
  // or the 2024 leaf-off photo (30 cm, flown in early spring before the leaves), all cut to the same 35 cm tiles
  const GROUND = { lidar: ["lidar.jpg", "t"], w: ["photo_w.jpg", "w"], s: ["photo_s.jpg", "s"], u: ["photo_u.jpg", "u"] }, whole = { lidar: img };
  let ground = "lidar"; try { const g = localStorage.getItem("mc-ground"); if (g in GROUND) ground = g; } catch (e) {}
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
  const OVER = { trees: "treecover.png", grass: "grassshrub.png" }, overImg = {};
  async function need(k) { if (!overImg[k]) overImg[k] = await createImageBitmap(await get(OVER[k])); }
  function paint(g, w, h, ox, on, sx, sy, base, k) {
    const X = x => (x - ox) * sx, Y = y => (Hm - y - on) * sy;
    g.setLineDash([]); g.drawImage(base, 0, 0, w, h);
    const lay = state.layers;
    if (lay.contours) for (const idx of [false, true]) {  // 5 ft lines, then 20 ft index lines, in the print map's brown
      g.strokeStyle = idx ? "rgba(110,70,35,.6)" : "rgba(110,70,35,.36)"; g.lineWidth = (idx ? 0.32 : 0.15) * MM * k; g.lineJoin = "round"; g.beginPath();
      for (const c of extra.contours) if (c.i === idx) { const p = c.p; g.moveTo(X(p[0]), Y(p[1])); for (let q = 2; q < p.length; q += 2) g.lineTo(X(p[q]), Y(p[q + 1])); }
      g.stroke();
    }
    for (const o of ["grass", "trees"]) if (lay[o] && overImg[o]) { const im = overImg[o], fx = im.width / W, fy = im.height / Hm;
      g.drawImage(im, ox * fx, on * fy, w / sx * fx, h / sy * fy, 0, 0, w, h); }
    if (lay.mask) {  // tint outside the property, the print map's brown a little stronger to read on grey
      g.beginPath(); g.rect(0, 0, w, h);
      for (const poly of extra.property) for (const ring of poly) ring.forEach(([x, y], q) => q ? g.lineTo(X(x), Y(y)) : g.moveTo(X(x), Y(y)));
      g.fillStyle = "rgba(70,55,40,.3)"; g.fill("evenodd");
    }
    // line styles from the QGIS print map, widths and dashes in millimetres (MM pixels each at k = 1)
    const line = (list, colour, mm, dash, cap = "round", off = 0) => { if (!list.length) return;
      g.lineWidth = mm * MM * k; g.setLineDash((dash || []).map(d => d * MM * k)); g.lineDashOffset = off * MM * k; g.lineJoin = "round"; g.lineCap = cap; g.strokeStyle = colour;
      g.beginPath(); for (const it of list) it.pts.forEach(([x, y], q) => q ? g.lineTo(X(x), Y(y)) : g.moveTo(X(x), Y(y))); g.stroke(); g.lineDashOffset = 0; };
    const rgba = (hex, a) => `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},${a})`;
    for (const pl of PLACES) if (pl.ring) {  // a dashed amber ring round a foundation, so it can be found on the ground
      const sc = Math.max(1, 0.35 * sx); g.setLineDash([5 * sc, 4 * sc]); g.lineWidth = Math.max(1.5, 0.35 * sx); g.strokeStyle = "rgba(255,180,0,.95)";
      g.beginPath(); g.arc(X(pl.x), Y(pl.y), pl.ring * sx, 0, 2 * Math.PI); g.stroke(); g.setLineDash([]); }
    if (lay.streams) line(L.streams, "rgb(40,110,190)", 0.3, null, "square");
    if (lay.walls) line(L.stone_walls, "rgba(55,48,40,.78)", 0.55, [2.2, 1], "butt");
    if (lay.property) line(L.property_line, "rgb(150,30,30)", 0.7);
    const drive = t => /driveway/i.test(t.name);
    if (lay.trails) line(L.trails.filter(drive), "rgba(60,60,60,.7)", 0.45, [1.6, 0.8], "butt");
    if (lay.possible) line(L.trails.filter(isPossible), "rgba(201,159,248,.7)", 0.46, [2.4, 1.2, 0.5, 1.2], "square");  // dash dot
    if (lay.trails) { const on = L.trails.filter(t => !isPossible(t) && !drive(t) && !trailOff[t.name] && !(t.name.includes("+") && trailOff[t.name.split(" + ")[1]]));
      line(on, "rgba(30,25,20,.52)", 1.05, null);  // dark casing under every trail
      for (const t of on) { if (t.name.includes("+")) { const [a, b2] = t.name.split(" + ");  // shared stretch: the two trails' colours take turns
          line([t], rgba(col(a), .7), 0.7, [3, 3], "butt"); line([t], rgba(col(b2), .7), 0.7, [3, 3], "butt", 3); }
        else line([t], rgba(col(t.name), .7), 0.7, [3, 1.2]); } }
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
    const fine = tiles.filter(t => t.fine).length;
    $("res").textContent = fine ? `Full 35 cm detail on ${fine} tile${fine > 1 ? "s" : ""} near you` : "2023 lidar · zoom in for full 35 cm detail";
  }

  function repaint() {
    paint(cg, TEX_W, TEX_H, 0, 0, TEX_W / W, TEX_H / Hm, whole[ground] || img, 1); ctex.needsUpdate = true;
    for (const t of tiles) if (t.fine) paintTile(t);
    try { localStorage.setItem("mc-layers", JSON.stringify(state.layers)); } catch (e) {}
  }

  // ---- canopy and low growth: their own see-through surfaces above the ground (2023 first-return lidar, 1 m) ----
  let veg = null, canopy = null, low = null;
  async function loadVeg() {
    if (veg) return;
    const [cp, colBm] = await Promise.all([get("canopy_1m.png").then(pixels), get("canopy_colour_1m.jpg").then(b => createImageBitmap(b))]);
    const cc = document.createElement("canvas"); cc.width = colBm.width; cc.height = colBm.height; const cx = cc.getContext("2d"); cx.drawImage(colBm, 0, 0);
    const cd = cx.getImageData(0, 0, cc.width, cc.height).data, w = cp.w, h = cp.h, B = 3 * CELL;
    const vid = new Int32Array(w * h).fill(-1), top = [], gnd = [], xs = [], ns = [], colr = []; let nv = 0;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const k = j * w + i, v = cp.d[k * 4] * 256 + cp.d[k * 4 + 1]; if (!v) continue;
      const x = (i + .5) * B, n = (j + .5) * B; vid[k] = nv++; xs.push(x); ns.push(n); top.push(v / 100); gnd.push(gAt(x, n));
      colr.push(cd[k * 4] / 255, cd[k * 4 + 1] / 255, cd[k * 4 + 2] / 255); }
    let nq = 0;
    for (let pass = 0; pass < 2; pass++) {
      if (pass) var idx = new Uint32Array(nq * 6); let m = 0;
      for (let j = 0; j < h - 1; j++) for (let i = 0; i < w - 1; i++) { const a = vid[j * w + i], b = vid[j * w + i + 1], c = vid[(j + 1) * w + i], d = vid[(j + 1) * w + i + 1];
        if (a < 0 || b < 0 || c < 0 || d < 0) continue; if (!pass) { nq++; continue; } idx[m++] = a; idx[m++] = c; idx[m++] = b; idx[m++] = b; idx[m++] = c; idx[m++] = d; }
    }
    const pos = new Float32Array(nv * 3); for (let q = 0; q < nv; q++) { pos[q * 3] = xs[q] - W / 2; pos[q * 3 + 2] = ns[q] - Hm / 2; }
    const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const cols = new Float32Array(colr); for (let q = 0; q < cols.length; q++) cols[q] = Math.pow(cols[q], 2.2);
    geo.setAttribute("color", new THREE.BufferAttribute(cols, 3)); geo.setIndex(new THREE.BufferAttribute(idx, 1));
    canopy = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, side: THREE.DoubleSide }));
    canopy.userData = { top: Float32Array.from(top), gnd: Float32Array.from(gnd) };
    // low growth: a surface like the canopy's, from the 1 m cells where the lidar found growth 0.5 to 3 m tall. Most of those cells
    // stand alone, so each one spreads to its neighbours with falling height and the result is smoothed once: single stems become
    // soft mounds and thickets become blotches. Cells just outside a patch sit 5 cm above the ground, so each patch rises from it.
    // Colour runs from pale green (low) to dark green (3 m).
    const H0 = new Float32Array(w * h), D = new Float32Array(w * h), S = new Float32Array(w * h);
    for (let k = 0; k < w * h; k++) H0[k] = cp.d[k * 4 + 2] * 0.02;
    { const hb = buildings.find(b => b.name === "House");  // the lidar reads the patio furniture as growth; the yard model stands there instead
      if (hb) { const t = hb.angle * Math.PI / 180, ct = Math.cos(t), sn = Math.sin(t);
        for (const [u, v, r] of [[-5.5, 5, 7], [14, 21.6, 3.4]]) { const x = hb.ox + u * ct + v * sn, n = Hm - (hb.oy + u * sn - v * ct);
          for (let j = Math.max(0, Math.floor((n - r) / B)); j <= Math.min(h - 1, Math.ceil((n + r) / B)); j++)
            for (let i = Math.max(0, Math.floor((x - r) / B)); i <= Math.min(w - 1, Math.ceil((x + r) / B)); i++)
              if (Math.hypot((i + .5) * B - x, (j + .5) * B - n) < r) H0[j * w + i] = 0; } } }
    const nb = (i, j, f) => { for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const a = i + di, c = j + dj; if (a >= 0 && c >= 0 && a < w && c < h) f(c * w + a, di, dj); } };
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { let mx = 0; nb(i, j, (k, di, dj) => { const wt = di && dj ? 0.45 : di || dj ? 0.65 : 1; mx = Math.max(mx, H0[k] * wt); }); D[j * w + i] = mx; }
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { let sum = 0, n = 0; nb(i, j, k => { sum += D[k]; n++; }); S[j * w + i] = D[j * w + i] ? Math.max(D[j * w + i] * 0.6, sum / n) : 0; }
    const lid = new Int32Array(w * h).fill(-1), lx = [], ln = [], lhh = [];
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const k = j * w + i; let hh = S[k];
      if (!hh) { let near = false; nb(i, j, q => { if (S[q]) near = true; }); if (!near) continue; hh = 0.05; }
      lid[k] = lx.length; lx.push((i + .5) * B); ln.push((j + .5) * B); lhh.push(hh); }
    const li = [];
    for (let j = 0; j < h - 1; j++) for (let i = 0; i < w - 1; i++) { const a = lid[j * w + i], b = lid[j * w + i + 1], c = lid[(j + 1) * w + i], d = lid[(j + 1) * w + i + 1];
      if (a < 0 || b < 0 || c < 0 || d < 0 || (lhh[a] + lhh[b] + lhh[c] + lhh[d]) < 0.25) continue; li.push(a, c, b, b, c, d); }
    const m = lx.length, lpos = new Float32Array(m * 3), lmeta = new Float32Array(m * 2), lcol = new Float32Array(m * 3);
    for (let q = 0; q < m; q++) { lpos[q * 3] = lx[q] - W / 2; lpos[q * 3 + 2] = ln[q] - Hm / 2; lmeta[q * 2] = lhh[q]; lmeta[q * 2 + 1] = gAt(lx[q], ln[q]);
      const t = Math.min(1, lhh[q] / 3); lcol[q * 3] = 0.52 - 0.44 * t; lcol[q * 3 + 1] = 0.72 - 0.47 * t; lcol[q * 3 + 2] = 0.16 - 0.1 * t; }
    const lgeo = new THREE.BufferGeometry(); lgeo.setAttribute("position", new THREE.BufferAttribute(lpos, 3)); lgeo.setAttribute("color", new THREE.BufferAttribute(lcol, 3));
    lgeo.setIndex(new THREE.BufferAttribute(new Uint32Array(li), 1));
    low = new THREE.Mesh(lgeo, new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, side: THREE.DoubleSide })); low.userData = { meta: lmeta };
    scene.add(canopy, low); veg = true; vegHeights(); vegLook();
  }
  function vegHeights() {
    if (!veg) return; const e = state.exag;
    { const p = canopy.geometry.attributes.position.array, { top, gnd } = canopy.userData; for (let q = 0; q < top.length; q++) p[q * 3 + 1] = top[q] + gnd[q] * (e - 1);
      canopy.geometry.attributes.position.needsUpdate = true; canopy.geometry.computeVertexNormals(); canopy.geometry.computeBoundingSphere(); }
    { const p = low.geometry.attributes.position.array, mt = low.userData.meta; for (let q = 0; q < mt.length / 2; q++) p[q * 3 + 1] = mt[q * 2 + 1] * e + mt[q * 2];
      low.geometry.attributes.position.needsUpdate = true; low.geometry.computeVertexNormals(); low.geometry.computeBoundingSphere(); }
  }
  function vegLook() {
    if (!veg) return;
    canopy.visible = state.layers.canopy; canopy.material.opacity = state.canopyOp; canopy.material.depthWrite = state.canopyOp > 0.97;
    low.visible = state.layers.low; low.material.opacity = state.lowOp; low.material.depthWrite = state.lowOp > 0.97;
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
    const corner = (i, j, ci, cj) => { const hc = R(i, j); let s = 0, c = 0;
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
    const MAPS = { Siding: lap, Roof: seamM, Flagstone: yardTex.flag, Fieldstone: yardTex.wall, Cap: yardTex.flag, Tin: yardTex.tin, Gravel: yardTex.gravel, Bed: yardTex.bed };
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

  function setExag(e) { state.exag = e; coarseHeights(); for (const t of tiles) if (t.fine) fineHeights(t); vegHeights(); bldHeights(); }
  for (const k in OVER) if (state.layers[k]) { try { await need(k); } catch (e) { state.layers[k] = false; } }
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
  // ---- places: jump links, pins with names, and a ring painted round the foundation ----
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
  el.addEventListener("pointerdown", e => { el.setPointerCapture(e.pointerId); anim = null; closeHelp(); mapTouched(); show("places", false); vel.yaw = vel.pitch = 0; vel.slide.set(0, 0, 0); vel.t = 0;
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
    if (e.pointerType !== "mouse" && tapStart && Math.hypot(e.clientX - tapStart.x, e.clientY - tapStart.y) < 12 && performance.now() - tapStart.t < 300) {
      const now = performance.now(); if (now - lastTap < 350) { flyTo(e.clientX, e.clientY); lastTap = 0; } else lastTap = now; }
    tapStart = null; };
  el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
  el.addEventListener("dblclick", e => flyTo(e.clientX, e.clientY));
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
  function lowRes(on) { if (on === lowNow || fullDPR <= moveDPR) return; lowNow = on; renderer.setPixelRatio(on ? moveDPR : fullDPR); }

  function resize() { const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); pinLayout(); }
  addEventListener("resize", resize); resize();
  camera.position.copy(w3(W / 2 - 700, -900, 1500)); aim(w3(W / 2, Hm / 2));
  // ---- controls along the edges: three icons at the bottom (Ground, Key, Places), each opening a slim strip at one side ----
  const save = () => { try { localStorage.setItem("mc-layers", JSON.stringify(state.layers)); localStorage.setItem("mc-trails", JSON.stringify(trailOff)); } catch (e) {} };
  let open = { key: true, sec: { trails: true, map: false, growth: false } };
  try { const o = JSON.parse(localStorage.getItem("mc-open") || "{}"); open = { ...open, ...o, sec: { ...open.sec, ...(o.sec || {}) } }; } catch (e) {}
  const saveOpen = () => { try { localStorage.setItem("mc-open", JSON.stringify(open)); } catch (e) {} };
  const strips = { ground: $("ground"), key: $("key"), places: $("places") };
  // the key on the left stays open until its icon is tapped again. Ground and Places share the right side, one at a time.
  // On a narrow phone the key steps aside while a right-hand strip is open, and comes back when that strip closes.
  function show(name, on) {
    const narrow = innerWidth < 600;
    if (name === "key") { open.key = on; saveOpen(); if (on && narrow) strips.ground.hidden = strips.places.hidden = true; }
    else { strips[name].hidden = !on; if (on) for (const o of ["ground", "places"]) if (o !== name) strips[o].hidden = true; }
    const right = !strips.ground.hidden || !strips.places.hidden;
    strips.key.hidden = !open.key || (right && narrow);
    for (const k in strips) document.querySelector(`#dock [data-open=${k}]`).setAttribute("aria-expanded", !strips[k].hidden);
  }
  $("dock").addEventListener("click", e => { const b = e.target.closest("button"); if (b) { show(b.dataset.open, strips[b.dataset.open].hidden); closeHelp(); } });

  // Ground: three picture bubbles. Picking one swaps the ground and closes the strip.
  const GNAMES = [["lidar", "Lidar", "g_lidar.jpg"], ["u", "Summer photo", "g_u.jpg"], ["s", "Fall photo", "g_s.jpg"], ["w", "Winter photo", "g_w.jpg"]];
  $("ground").innerHTML = `<div class="bubbles">` + GNAMES.map(([k, t, im]) => `<button data-gr="${k}" aria-pressed="${k === ground}"><img src="${im}" alt="">${t}</button>`).join("") + `</div>
    <label class="sl"><span>Height above ground <b id="altV"></b></span><input type="range" id="alt" min="0.3" max="3.5" step="0.01" aria-label="Height above ground"></label>
    <label class="sl"><span>Hills stretched <b id="exV"></b></span><input type="range" id="ex" min="1" max="3" step="0.25" aria-label="Hills stretched"></label>`;
  // the two sliders: the camera's height above the ground (2 m to 3 km, spaced so low heights get most of the travel)
  // and how much the hills are stretched upward (1× to 3×)
  const fmtAlt = a => a < 1000 ? Math.round(a) + " m" : (a / 1000).toFixed(1) + " km";
  // the height slider follows the camera while the strip is open; the hill slider only changes when it is moved
  function syncSliders() { const a = aboveGround(); $("alt").value = Math.log10(a); $("altV").textContent = fmtAlt(a); }
  $("ex").value = state.exag; $("exV").textContent = state.exag + "×";
  $("alt").addEventListener("input", e => { anim = null; mapTouched(); const a = 10 ** +e.target.value; camera.position.y = groundY(camera.position) + a; $("altV").textContent = fmtAlt(a); busy(); });
  let exPending = 0, exWant = state.exag;
  $("ex").addEventListener("input", e => { exWant = +e.target.value; $("exV").textContent = exWant + "×"; if (exPending) return;
    exPending = requestAnimationFrame(() => { exPending = 0; if (exWant === state.exag) return; const up = camera.position.y - groundY(camera.position);
      setExag(exWant); camera.position.y = groundY(camera.position) + up; pinLayout(); dirty = true; busy(); }); });
  $("ground").addEventListener("click", async e => { const b = e.target.closest("button[data-gr]"); if (!b) return; show("ground", false); const g = b.dataset.gr; if (g === ground) return;
    for (const x of $("ground").querySelectorAll("button")) x.setAttribute("aria-pressed", x === b);
    $("res").textContent = "Loading the " + b.textContent.toLowerCase() + "…";
    try { await wholeFor(g); } catch (err) { b.setAttribute("aria-pressed", false); $("res").textContent = "That picture did not load"; return; }
    if (b.getAttribute("aria-pressed") !== "true") return;  // another choice was made while this one loaded
    ground = g; try { localStorage.setItem("mc-ground", g); } catch (err) {} repaint(); updateLOD(); });

  // Key: the map's key, where each row turns its trail or feature on or off. Tree tops and low growth step through
  // off, see-through and solid.
  const TRAILS = [...new Set(L.trails.map(t => t.name))].filter(n => !/driveway|\+/i.test(n) && n !== "possible trail");
  const dashSw = (c, on, off) => `repeating-linear-gradient(90deg,${c} 0 ${on}px,transparent ${on}px ${on + off}px)`;
  const FEAT = { map: [["property", "Property line", "rgb(150,30,30)"], ["walls", "Stone walls", dashSw("rgba(55,48,40,.9)", 5, 2.5)], ["streams", "Streams", "rgb(40,110,190)"], ["contours", "Contours, 5 ft", "#6e4623"],
      ["mask", "Shade outside the line", "rgba(70,55,40,.9)"], ["pins", "Place names", "#ffb400"]],
    growth: [["buildings", "Buildings", "#9a9a96"], ["canopy", "Tree tops in 3D", "linear-gradient(90deg,#145a32 50%,#78aa3c 50%)"], ["low", "Low growth in 3D", "#b5dd6a"],
      ["trees", "Tree cover, flat", "#2f7a3c"], ["grass", "Grass and shrub", "#c4d65a"]] };
  const opWord = op => op > 0.97 ? "solid" : "see-through";
  function keyRow(k, t, c) { const on = state.layers[k], vg = k === "canopy" || k === "low";
    return `<button class="pill" data-k="${k}" aria-pressed="${on}"><i class="sw" style="background:${c}"></i>${t}${vg && on ? ` <small>${opWord(k === "canopy" ? state.canopyOp : state.lowOp)}</small>` : ""}</button>`; }
  function sec(id, title, rows) { return `<h3><button data-sec="${id}" aria-expanded="${open.sec[id]}">${title} ${open.sec[id] ? "▾" : "▸"}</button></h3>` + (open.sec[id] ? rows : ""); }
  function key() {
    $("key").innerHTML = sec("trails", "Trails", TRAILS.map(n => `<button class="pill" data-t="${n}" aria-pressed="${!trailOff[n]}"><i class="sw" style="background:${dashSw(col(n), 7, 3)};outline:1px solid rgba(30,25,20,.5)"></i>${n}</button>`).join("") +
        keyRow("possible", "Possible trail", dashSw("rgb(201,159,248)", 6, 3))) +
      sec("map", "On the map", FEAT.map.map(r => keyRow(...r)).join("")) +
      sec("growth", "Trees and buildings", FEAT.growth.map(r => keyRow(...r)).join(""));
  }
  $("key").addEventListener("click", async e => { const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.sec) { open.sec[b.dataset.sec] = !open.sec[b.dataset.sec]; saveOpen(); key(); return; }
    if (b.dataset.t) { trailOff[b.dataset.t] = !trailOff[b.dataset.t]; save(); repaint(); key(); return; }
    const k = b.dataset.k, L_ = state.layers;
    if (k === "canopy" || k === "low") {  // off, see-through, solid, off
      const op = k === "canopy" ? "canopyOp" : "lowOp";
      if (!L_[k]) { L_[k] = true; state[op] = k === "canopy" ? 0.75 : 0.85; } else if (state[op] < 0.97) state[op] = 1; else L_[k] = false;
      if (L_[k] && !veg) { b.style.opacity = .6; b.lastChild.textContent = " loading…";
        try { await loadVeg(); } catch (err) { L_[k] = false; } }
      vegLook(); save(); key(); return; }
    L_[k] = !L_[k];
    if (k === "pins") pinGroup.visible = L_.pins;
    else if (k === "buildings") bldGroup.visible = L_.buildings;
    else { if (L_[k] && OVER[k]) { b.style.opacity = .6; try { await need(k); } catch (err) { L_[k] = false; } } repaint(); }
    save(); key(); });
  if (state.layers.canopy || state.layers.low) loadVeg().catch(() => {});
  key(); show("key", open.key);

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
    hb && { name: "From the fire pit patio", go: () => stand(...hf(-6, 6.3), 3.0, 2.4) },
    hb && { name: "From the side patio", go: () => { const [x, y] = hf(14, 21.6), [hx, hy] = bc(hb); return stand(x, y, 0, 1.7, Math.atan2(x - hx, y - hy)); } },
    cab && { name: "From the cabin", go: () => { const [x, y] = bc(cab), [hx, hy] = bc(hb), t = Math.atan2(hx - x, hy - y);  // from the cabin's door side, looking to the house
      const p = w3(x + Math.sin(t) * 10, y + Math.cos(t) * 10, EYE), to = w3(hx, hy, 3); fly(p, to, 1400); return { stand: p }; } },
    { name: "Straight down", go: () => { const t = focus(); fly(new THREE.Vector3(t.x, t.y + 900, t.z + 0.5), t); return null; } },
  ].filter(Boolean);
  const RANK = n => { const i = ["House", "Barn", "Cabin", "Old foundation"].indexOf(n); return i < 0 ? 9 : i; };
  const OBJ = PLACES.slice().sort((a, b) => RANK(a.name) - RANK(b.name));
  $("places").innerHTML = `<h3><span>Viewpoints</span></h3>` + VIEWS.map((v, i) => `<button class="pill" data-v="${i}">${v.name}</button>`).join("") +
    `<h3><span>Fly to</span></h3>` + OBJ.map((p, i) => `<button class="pill" data-o="${i}">${p.name}</button>`).join("");
  $("places").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; show("places", false); stopOrbit();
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
    <div class="lab" style="margin-bottom:10px">Ground, Key and Places sit along the bottom.</div><button class="ok">Got it</button>`;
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
    if (dirty || now < busyUntil || now - lastDraw > 400) { pinFade(); if (!strips.ground.hidden && document.activeElement !== $("alt")) syncSliders(); $("needle").setAttribute("transform", `rotate(${look.yaw * 180 / Math.PI})`); renderer.render(scene, camera); lastDraw = now; dirty = false; } });
  $("load").remove();
}
main().catch(err => { $("lt").textContent = "The model did not load: " + err.message; console.error(err); });
}
