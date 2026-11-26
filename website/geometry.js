// Profilo continuo geometry: photo pixels -> curve -> outline (mm) -> STL, plus customer edits.
// Pure functions, no DOM. JS port of ../profile2stl.py, which stays the reference
// (check_port.py compares the two). Image convention inside: face looks RIGHT.

export const SETTINGS = {
  K: 1.3,           // caricature gain on face features
  AXIS: 0.42,       // axis distance behind nose tip, fraction of profile height
  HEIGHT_MM: 150,   // head height; the base is added below
  BASE_H: 0.15,     // flared base height, fraction of head height
  BASE_R: 0.8,      // base foot radius, fraction of the head's max radius
  FOOT_H: 0.02,     // vertical rim at the bottom of the base, fraction of head height
  NECK_R: 0.2,      // thinnest neck radius allowed, fraction of head height
  POINTS: 600,      // profile samples after resampling
  SECTIONS: 360,    // revolve sections
  MAX_SIDE: 2048,   // photos are downscaled to this long side (filters tuned for it)
  BG_MIN: 20, BG_MAX: 60, // RGB distance from the background that counts as the person
  BG_OFF: 30,       // strip pixels this far from the background count as clutter
  BUSY: 0.15,       // clutter share of the strip above which the background counts as busy (warning)
  BUSY_T: 80,       // busy background: RGB distance from the strip's median colour that counts as the person
};

// ---------- 1D filters, matching scipy.ndimage defaults ----------

const reflect = (k, n) => { // scipy mode "reflect": d c b a | a b c d | d c b a
  while (k < 0 || k >= n) k = k < 0 ? -k - 1 : 2 * n - k - 1;
  return k;
};
const nearest = (k, n) => (k < 0 ? 0 : k >= n ? n - 1 : k);

function gauss1d(f, sigma, mode = reflect) { // gaussian_filter1d, truncate 4.0 (mode reflect or nearest)
  const rad = Math.trunc(4 * sigma + 0.5), w = [];
  let sum = 0;
  for (let x = -rad; x <= rad; x++) { const v = Math.exp(-0.5 * x * x / (sigma * sigma)); w.push(v); sum += v; }
  const n = f.length, out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let x = -rad; x <= rad; x++) s += f[mode(i + x, n)] * w[x + rad] / sum;
    out[i] = s;
  }
  return out;
}

function median1d(f, size) { // median_filter, mode nearest
  const n = f.length, h = size >> 1, out = new Float64Array(n), win = new Float64Array(size);
  for (let i = 0; i < n; i++) {
    for (let x = -h; x <= h; x++) win[x + h] = f[nearest(i + x, n)];
    win.sort();
    out[i] = win[h];
  }
  return out;
}

function minmax1d(f, size, op) { // grey_erosion / grey_dilation, mode nearest
  const n = f.length, h = size >> 1, out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let v = f[nearest(i - h, n)];
    for (let x = -h + 1; x <= h; x++) v = op(v, f[nearest(i + x, n)]);
    out[i] = v;
  }
  return out;
}

function gradient(f) { // np.gradient: central differences, one-sided ends
  const n = f.length, g = new Float64Array(n);
  g[0] = f[1] - f[0]; g[n - 1] = f[n - 1] - f[n - 2];
  for (let i = 1; i < n - 1; i++) g[i] = (f[i + 1] - f[i - 1]) / 2;
  return g;
}

function interp(x, xp, fp) { // np.interp, xp increasing
  const out = new Float64Array(x.length);
  let k = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    if (v <= xp[0]) { out[i] = fp[0]; continue; }
    if (v >= xp[xp.length - 1]) { out[i] = fp[fp.length - 1]; continue; }
    while (k > 0 && xp[k] > v) k--;
    while (xp[k + 1] < v) k++;
    // match numpy: exact hit on xp[k+1] returns fp[k+1]
    out[i] = v === xp[k + 1] ? fp[k + 1] : fp[k] + (fp[k + 1] - fp[k]) * (v - xp[k]) / (xp[k + 1] - xp[k]);
  }
  return out;
}

const linspace = (a, b, n) => Float64Array.from({ length: n }, (_, i) => (n === 1 ? a : a + (b - a) * i / (n - 1)));

// ---------- 2D mask cleanup, matching scipy binary_* with the cross structure ----------

function erode(m, w, h) { // border_value 0: outside counts as background, so the border erodes
  const o = new Uint8Array(m.length);
  for (let y = 1; y < h - 1; y++) for (let i = y * w + 1, e = y * w + w - 1; i < e; i++) {
    o[i] = m[i] & m[i - 1] & m[i + 1] & m[i - w] & m[i + w];
  }
  return o;
}

function dilate(m, w, h) {
  const o = new Uint8Array(m.length), n = m.length;
  for (let y = 1; y < h - 1; y++) for (let i = y * w + 1, e = y * w + w - 1; i < e; i++) {
    o[i] = m[i] | m[i - 1] | m[i + 1] | m[i - w] | m[i + w];
  }
  const edge = (i, x) => { o[i] = m[i] | (x > 0 && m[i - 1]) | (x < w - 1 && m[i + 1]) | (i >= w && m[i - w]) | (i < n - w && m[i + w]); };
  for (let x = 0; x < w; x++) { edge(x, x); edge(n - w + x, x); }
  for (let y = 1; y < h - 1; y++) { edge(y * w, 0); edge(y * w + w - 1, w - 1); }
  return o;
}

const repeat = (m, n, op, w, h) => { for (let k = 0; k < n; k++) m = op(m, w, h); return m; };

// label (4-connected) + keep the biggest component. Works on horizontal runs: runs that
// overlap a run in the row above belong to the same component (union-find).
function largestComponent(m, w, h) {
  const runs = [], parent = [], rowStart = [];
  const find = (k) => { while (parent[k] !== k) k = parent[k] = parent[parent[k]]; return k; };
  for (let y = 0; y < h; y++) {
    rowStart.push(runs.length);
    for (let x = 0; x < w; x++) {
      if (!m[y * w + x]) continue;
      const x0 = x;
      while (x < w && m[y * w + x]) x++;
      parent.push(runs.length); runs.push([y, x0, x]); // [row, start, end)
    }
  }
  rowStart.push(runs.length);
  for (let y = 1; y < h; y++) {
    for (let k = rowStart[y]; k < rowStart[y + 1]; k++) for (let j = rowStart[y - 1]; j < rowStart[y]; j++) {
      if (runs[j][1] < runs[k][2] && runs[k][1] < runs[j][2]) parent[find(j)] = find(k);
    }
  }
  const size = new Map();
  runs.forEach((r, k) => { const root = find(k); size.set(root, (size.get(root) || 0) + r[2] - r[1]); });
  let best = -1, bestSize = 0;
  for (const [root, n] of size) if (n > bestSize) { best = root; bestSize = n; }
  const o = new Uint8Array(m.length);
  runs.forEach((r, k) => { if (find(k) === best) o.fill(1, r[0] * w + r[1], r[0] * w + r[2]); });
  return o;
}

function cleanMask(m, w, h) {
  m = repeat(repeat(m, 3, erode, w, h), 3, dilate, w, h);   // binary_opening, iterations=3
  m = repeat(repeat(m, 2, dilate, w, h), 2, erode, w, h);   // binary_closing, iterations=2
  return largestComponent(m, w, h);
}

// ---------- masks from pixels ----------

// Pixel accessor in the "face looks right" frame: mirrored reads the image flipped.
const px = (img, mirrored) => (x, y, c) => img.data[(y * img.width + (mirrored ? img.width - 1 - x : x)) * 4 + c];

function hasAlpha(img) {
  let n = 0;
  for (let i = 3; i < img.data.length; i += 4) if (img.data[i] <= 127) n++;
  return n > 0.01 * img.width * img.height;
}

function alphaMask(img, mirrored) {
  const { width: w, height: h } = img, get = px(img, mirrored), m = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) m[y * w + x] = get(x, y, 3) > 127 ? 1 : 0;
  return m;
}

const median = (a) => { const s = Float64Array.from(a).sort(); return s[s.length >> 1]; };
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// Plain background: sample the strip on the face side (right edge), scan each row from
// there inward until 3 pixels in a row differ from the background. Everything behind
// the hit is the person. Returns the mask plus how non-uniform the strip was.
function backgroundMask(img, mirrored) {
  const { width: w, height: h } = img, get = px(img, mirrored), m = new Uint8Array(w * h);
  const sw = Math.max(4, Math.round(0.04 * w)), { BG_MIN, BG_MAX, BG_OFF } = SETTINGS;
  const dpx = (x, y, c) => Math.hypot(get(x, y, 0) - c[0], get(x, y, 1) - c[1], get(x, y, 2) - c[2]);
  const rowBg = [];
  for (let y = 0; y < h; y++) rowBg.push([0, 1, 2].map((k) => median(Array.from({ length: sw }, (_, i) => get(w - 1 - i, y, k)))));
  const global = [0, 1, 2].map((k) => median(rowBg.map((c) => c[k])));
  // threshold follows the strip's noise (sensor grain, JPEG), so pale skin on a white wall still counts
  let noise = 0, off = 0, n = 0;
  for (let y = 0; y < h; y++) for (let i = 0; i < sw; i++) {
    noise += dpx(w - 1 - i, y, rowBg[y]); off += dpx(w - 1 - i, y, global) > BG_OFF; n++;
  }
  const bgNoise = off / n;
  if (bgNoise > SETTINGS.BUSY) {
    // Cluttered background: a row scan would stop at the first light behind the face.
    // Threshold the whole image instead; the largest-component cleanup then drops the
    // clutter that isn't joined to the person.
    // ponytail: one fixed threshold, tuned on a dark crowd; in-browser ML segmentation if busy photos matter
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) m[y * w + x] = dpx(x, y, global) > SETTINGS.BUSY_T ? 1 : 0;
    return { m, bgNoise };
  }
  const T = Math.min(BG_MAX, BG_MIN + 3 * noise / n);
  let bg = global;
  for (let y = 0; y < h; y++) {
    if (dist(rowBg[y], global) < 0.7 * T) bg = rowBg[y]; // else keep the last good row's colour
    let run = 0, hit = -1;
    for (let x = w - 1; x >= 0; x--) {
      run = dpx(x, y, bg) > T ? run + 1 : 0;
      if (run === 3) { hit = x + 2; break; }
    }
    for (let x = 0; x <= hit; x++) m[y * w + x] = 1;
  }
  return { m, bgNoise };
}

// Background colours the customer tapped: the same row scan from the face side, but a pixel is
// background when it is within `t` of any picked colour. pick: {colors: [[r, g, b]], t}.
function pickedMask(img, mirrored, { colors, t }) {
  const { width: w, height: h } = img, get = px(img, mirrored), m = new Uint8Array(w * h);
  const person = (x, y) => colors.every((c) => Math.hypot(get(x, y, 0) - c[0], get(x, y, 1) - c[1], get(x, y, 2) - c[2]) > t);
  for (let y = 0; y < h; y++) {
    let run = 0, hit = -1;
    for (let x = w - 1; x >= 0; x--) {
      run = person(x, y) ? run + 1 : 0;
      if (run === 3) { hit = x + 2; break; }
    }
    m.fill(1, y * w, y * w + hit + 1);
  }
  return m;
}

// ---------- the pipeline (profile2stl.py) ----------

// Drop the shoulders: everything from the first row 1.25x wider than the head. The head width is
// the widest row down to about a head's length below the top; the search starts there.
// Same as head_only() in profile2stl.py.
function headOnly(m, w, h) {
  const cnt = new Float64Array(h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) cnt[y] += m[y * w + x];
  let top = 0, bottom = h - 1;
  while (top < h && !cnt[top]) top++;
  while (bottom > top && !cnt[bottom]) bottom--;
  if (top >= h) return m;
  const ws = median1d(cnt.slice(top, bottom + 1), Math.trunc(0.02 * (bottom - top + 1)) | 1);
  for (let k = 1, head = ws[0]; k < ws.length; k++) {
    if (k <= 0.8 * head) head = Math.max(head, ws[k]);
    else if (ws[k] > 1.25 * head) { m.fill(0, (top + k) * w); break; }
  }
  return m;
}

function frontProfile(m, w, h) {
  let top = -1, bottom = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (m[y * w + x]) { if (top < 0) top = y; bottom = y; break; }
  if (top < 0) return null;
  const front = new Float64Array(bottom - top + 1);
  for (let y = top; y <= bottom; y++) {
    let x = w - 1;
    while (x > 0 && !m[y * w + x]) x--;
    front[y - top] = m[y * w + x] ? x : w - 1; // numpy argmax of an all-false row -> w-1
  }
  return { top, front: median1d(front, 9) };
}

function landmarks(front) {
  const H = front.length, a = Math.trunc(0.3 * H), b = Math.trunc(0.8 * H);
  let nose = a;
  for (let i = a; i < b; i++) if (front[i] > front[nose]) nose = i;
  let neck = nose;
  for (let i = nose; i < H; i++) if (front[i] < front[neck]) neck = i;
  return { nose, neck };
}

// A nose is a sharp peak: how far the tip stands out from the lowest points 0.08H above
// and below it, as a fraction of H. The back of a head is a gentle arc and scores low.
function noseScore(front, nose) {
  const H = front.length, d = Math.round(0.08 * H);
  let up = Infinity, down = Infinity;
  for (let i = Math.max(0, nose - d); i <= nose; i++) up = Math.min(up, front[i]);
  for (let i = nose; i <= Math.min(H - 1, nose + d); i++) down = Math.min(down, front[i]);
  return (front[nose] - (up + down) / 2) / H;
}

function finalLine(front, nose, neck) {
  const { K, AXIS } = SETTINGS;
  let f = front.slice(0, neck + 1);
  const H = f.length;
  const sig = (a, soft) => f.map((_, i) => 1 / (1 + Math.exp((i - a) / soft)));

  // eyelash spikes: runs an opening cuts into that contain an abrupt edge
  const opened = minmax1d(minmax1d(f, Math.trunc(0.045 * H) | 1, Math.min), Math.trunc(0.045 * H) | 1, Math.max);
  const grad = gradient(f), spike = new Uint8Array(H);
  for (let i = 0; i < H;) {
    const inRun = (k) => k > nose - 0.22 * H && k < nose - 0.04 * H && f[k] - opened[k] > 0.002 * H;
    if (!inRun(i)) { i++; continue; }
    let j = i, jump = false;
    while (j < H && inRun(j)) { jump ||= Math.abs(grad[j]) > 0.005 * H; j++; }
    if (jump) spike.fill(1, i, j);
    i = j;
  }
  if (spike.some(Boolean)) {
    const xs = [], ys = [], q = [];
    for (let i = 0; i < H; i++) (spike[i] ? q : xs).push(i);
    for (const i of xs) ys.push(f[i]);
    const v = interp(q, xs, ys);
    q.forEach((i, k) => { f[i] = v[k]; });
  }

  const s1 = sig(nose - 0.25 * H, 0.015 * H), s2 = sig(H - 0.08 * H, 0.01 * H);
  const face = f.map((_, i) => (1 - s1[i]) * s2[i]);
  const e1 = sig(nose - 0.06 * H, 0.01 * H), e2 = sig(nose - 0.21 * H, 0.01 * H);
  const g7 = gauss1d(f, 0.007 * H), g3 = gauss1d(f, 0.003 * H), g20 = gauss1d(f, 0.02 * H);
  f = f.map((_, i) => {
    const eb = e1[i] - e2[i], detail = eb * g7[i] + (1 - eb) * g3[i];
    return face[i] * detail + (1 - face[i]) * g20[i];
  });
  const g4 = gauss1d(f, 0.004 * H), g50 = gauss1d(f, 0.05 * H), s3 = sig(H - 0.12 * H, 0.01 * H);
  f = f.map((v, i) => v + (K - 1) * face[i] * s3[i] * (g4[i] - g50[i]));
  const xAxis = front[nose] - AXIS * (neck + 1);
  return { line: f, xAxis };
}

// Above the forehead, follow the real top of the head: the topmost mask pixel of each column
// from the hair line back to the axis (colTop). Same as crown() in profile2stl.py.
// Returns {rr, hh}: px, bottom -> top, h above the neck row, ending on the axis.
function crown(colTop, top, r, xAxis, nose) {
  const n = r.length, h = Float64Array.from(r, (_, i) => n - 1 - i), c0 = Math.floor(xAxis + 0.5);
  let L = 0;
  if (c0 >= 0) while (c0 + L < colTop.length && colTop[c0 + L] >= 0) L++;
  const u = r.map((v) => v + xAxis - c0);
  let i = Math.max(Math.trunc(nose - 0.3 * n), 0), ht = null;
  if (L >= 2) {
    ht = median1d(Float64Array.from({ length: L }, (_, k) => n - 1 - (colTop[c0 + k] - top)), Math.trunc(0.06 * n) | 1);
    const slope = gradient(r).map((v) => -v), tol = 0.005 * n, cols = Float64Array.from({ length: L }, (_, k) => k);
    // hand over where the line reaches the top contour past 45 deg, or rises above it (a strand)
    while (i > 0) {
      const d = interp([u[i]], cols, ht)[0] - h[i];
      if (d < -tol || (d <= tol && slope[i] <= -1)) break;
      i--;
    }
  }
  const uh = Math.min(Math.floor(u[i]), L - 1);
  const rr = [], hh = [];
  for (let k = n - 1; k >= i; k--) { rr.push(r[k]); hh.push(h[k]); }
  if (L < 2 || uh < 1) { // no head over the axis: close flat
    for (let k = i - 1; k >= 0; k--) { rr.push(r[k]); hh.push(h[k]); }
    rr.push(0); hh.push(h[0]);
    return { rr, hh };
  }
  const seg = ht.slice(0, uh + 1);
  for (let k = uh - 1; k >= 0; k--) seg[k] = Math.max(seg[k], seg[k + 1]); // never dips toward the axis
  const ext = [...Array.from(seg.slice(1)).reverse(), ...seg];                // mirrored at the axis
  const sm = gauss1d(ext, 0.03 * n, nearest).slice(uh), off = h[i] - sm[uh];
  for (let k = uh - 1; k >= 0; k--) { rr.push(k + c0 - xAxis); hh.push(sm[k] + off * (k / uh) ** 2); }
  rr[rr.length - 1] = 0;
  return { rr, hh };
}

// Round top, whatever the line did up there (crater, cone, flat cut): from where the line turns
// past 45 deg on its way up (searched above 60% of the head), a parabola to the axis, level there
// and as high as the highest point it replaces. Same as round_top() in profile2stl.py.
function roundTop(hr, hz) {
  const n = hr.length, d = (k) => [hr[Math.min(n - 1, k + 4)] - hr[Math.max(0, k - 4)], hz[Math.min(n - 1, k + 4)] - hz[Math.max(0, k - 4)]];
  const s = hz.findIndex((z) => z >= (SETTINGS.BASE_H + 0.6) * SETTINGS.HEIGHT_MM);
  let a = s;
  while (a < n - 2 && d(a)[1] > Math.abs(d(a)[0]) && hr[a] >= 0.6 * hr[s]) a++;
  const [dr, dz] = d(a), ra = hr[a], za = hz[a];
  const zt = Math.max(za + 0.12 * ra, ...hz.slice(a));
  const rc = dz > 0 ? Math.min(ra, Math.max(0, ra + dr / dz * (zt - za))) : ra;
  for (let k = a; k < n; k++) {
    const t = (k - a) / (n - 1 - a);
    hr[k] = (1 - t) ** 2 * ra + 2 * t * (1 - t) * rc;
    hz[k] = (1 - t) ** 2 * za + 2 * t * (1 - t) * zt + t ** 2 * zt;
  }
}

// Head curve (px) -> outline in mm with the flared base below. rFoot fixes the base.
function buildOutline(rr, hh, rFoot) {
  const { HEIGHT_MM, BASE_H, FOOT_H, POINTS } = SETTINGS;
  const s = HEIGHT_MM / hh[hh.length - 1];
  rr = rr.map((v) => v * s); hh = hh.map((v) => v * s);
  const arc = new Float64Array(rr.length);
  for (let i = 1; i < rr.length; i++) arc[i] = arc[i - 1] + Math.hypot(rr[i] - rr[i - 1], hh[i] - hh[i - 1]);
  const ai = linspace(0, arc[arc.length - 1], POINTS);
  const hr = interp(ai, arc, rr), hz = interp(ai, arc, hh).map((v) => v + BASE_H * HEIGHT_MM);
  hr[hr.length - 1] = 0; // crown closes on the axis
  // the neck never gets thinner than NECK_R: a smooth max below the widest point (the nose)
  const kMax = hr.indexOf(Math.max(...hr)), fl = SETTINGS.NECK_R * HEIGHT_MM;
  for (let k = 0; k < kMax; k++) hr[k] = (hr[k] + fl + Math.hypot(hr[k] - fl, 3)) / 2;
  roundTop(hr, hz);
  if (rFoot === undefined) rFoot = SETTINGS.BASE_R * Math.max(...hr);
  const rNeck = hr[0], foot = FOOT_H * HEIGHT_MM, top = BASE_H * HEIGHT_MM;
  const pts = [[0, 0], [rFoot, 0]];
  for (const t of linspace(0, 1, 60).slice(0, -1)) pts.push([rNeck + (rFoot - rNeck) * (1 - t) ** 3, foot + t * (top - foot)]);
  for (let i = 0; i < hr.length; i++) pts.push([hr[i], hz[i]]);
  return { outline: pts, rFoot };
}

function detect(img, mirrored, alpha, pick) {
  const { width: w, height: h } = img;
  let m, bgNoise = 0;
  if (pick) m = pickedMask(img, mirrored, pick);
  else if (alpha) m = alphaMask(img, mirrored);
  else ({ m, bgNoise } = backgroundMask(img, mirrored));
  m = cleanMask(m, w, h);
  if (alpha) m = headOnly(m, w, h); // colour masks are too rough (or run to the image edge) to measure widths
  const fp = frontProfile(m, w, h);
  if (!fp || fp.front.length < 50) return null;
  const colTop = new Int32Array(w).fill(-1); // topmost person pixel per column, for the crown
  for (let y = h - 1; y >= 0; y--) for (let x = 0; x < w; x++) if (m[y * w + x]) colTop[x] = y;
  const { nose, neck } = landmarks(fp.front);
  return { ...fp, colTop, nose, neck, bgNoise, score: noseScore(fp.front, nose) };
}

const cache = new WeakMap(); // img -> detections from both sides for the last pick; flips reuse them

/**
 * Main entry point: the automatic result.
 * img: {width, height, data: RGBA Uint8(Clamped)Array}; flip: force the other orientation;
 * pick: background colours the customer tapped, {colors: [[r, g, b]], t} (overrides alpha and the strip).
 * Returns null if no person is found, else:
 *   front    raw front curve, x per row in image coords (red line), rows top..top+len-1
 *   curve    the final line incl. crown, [[x, y]] image px, neck -> top of the head (on the axis)
 *   axisX    the axis in image px; top, nose, neck (rows, nose/neck relative to top)
 *   mirrored, warnings
 *   outline  [[r, z] mm] bottom -> crown, starting and ending on the axis
 */
export function process(img, flip = false, pick = null) {
  const key = JSON.stringify(pick);
  if (cache.get(img)?.key !== key) {
    const alpha = !pick && hasAlpha(img);
    cache.set(img, { key, alpha, a: detect(img, false, alpha, pick), b: detect(img, true, alpha, pick) });
  }
  const { alpha, a, b } = cache.get(img);
  let mirrored = !a || (b && b.score > a.score);
  if (flip) mirrored = !mirrored;
  const d = mirrored ? b : a;
  if (!d) return null;
  const { top, front, nose, neck } = d;
  const { line, xAxis } = finalLine(front, nose, neck);
  const { rr, hh } = crown(d.colTop, top, line.map((v) => Math.max(0, v - xAxis)), xAxis, nose);
  const { outline, rFoot } = buildOutline(rr, hh);

  const H = front.length, warnings = [];
  if (!alpha && d.bgNoise > SETTINGS.BUSY) warnings.push("background");
  if (d.score < 0.012) warnings.push("nose");
  // spikes in the detail zone: a wide median keeps real steps (under the chin, nostril)
  // and drops spikes. The eye band is skipped: lash removal handles spikes there.
  const med = median1d(front, Math.round(0.03 * H) | 1);
  let maxJump = 0;
  for (let i = Math.max(0, Math.round(nose - 0.25 * H)); i <= neck; i++) {
    if (i > nose - 0.22 * H && i < nose - 0.04 * H) continue;
    maxJump = Math.max(maxJump, Math.abs(front[i] - med[i]) / H);
  }
  if (maxJump > 0.012) warnings.push("jumps");
  // the person reaches the edge on the face side: shoulders in frame or face cut off
  if (front.slice(0, neck + 1).some((x) => x >= img.width - 2)) warnings.push("frame");

  const toImg = (x) => (mirrored ? img.width - 1 - x : x);
  return {
    front: Array.from(front, toImg),
    curve: rr.map((v, k) => [toImg(xAxis + v), top + neck - hh[k]]),
    axisX: toImg(xAxis),
    top, nose, neck, mirrored, warnings, rFoot,
    outline,
    debug: { score: d.score, bgNoise: d.bgNoise, maxJump, alpha },
  };
}

// ---------- customer edits: the line is always the curve through the dots ----------

// Dots for the automatic curve, so that the curve through them (splineCurve) is the automatic
// line within `tol` px. Start from the corners Douglas-Peucker keeps at `tol`, no two closer than
// `gap` px, then add automatic samples where the spline strays, down to gap/4 apart (image px).
// The first dot is the neck, the last the top of the head on the axis. Dots: {x, y}.
export function controlPoints(auto, tol, gap) {
  const c = auto.curve, last = c.length - 1, keep = new Set([0, last]), stack = [[0, last]];
  while (stack.length) {
    const [i, j] = stack.pop(), [x0, y0] = c[i], [x1, y1] = c[j], L = Math.hypot(x1 - x0, y1 - y0) || 1;
    let far = -1, dmax = tol;
    for (let k = i + 1; k < j; k++) {
      const dd = Math.abs((x1 - x0) * (y0 - c[k][1]) - (x0 - c[k][0]) * (y1 - y0)) / L;
      if (dd > dmax) { dmax = dd; far = k; }
    }
    if (far > 0) { keep.add(far); stack.push([i, far], [far, j]); }
  }
  const d = (p, q) => Math.hypot(c[p][0] - c[q][0], c[p][1] - c[q][1]);
  let out = [0];
  for (const k of [...keep].sort((p, q) => p - q).slice(1, -1)) if (d(k, out.at(-1)) >= gap) out.push(k);
  if (out.length > 1 && d(last, out.at(-1)) < gap) out.pop();
  out.push(last);
  const dots = (idx) => idx.map((i) => ({ x: c[i][0], y: c[i][1] }));
  for (let added = true; added;) {
    added = false;
    const { curve, seg } = splineCurve(dots(out)), spans = out.map(() => []), next = [0];
    curve.forEach((q, j) => spans[seg[j]].push(q));
    for (let k = 0; k < out.length - 1; k++) {
      const s = [...spans[k], c[out[k + 1]]];
      let worst = -1, wd = tol;
      for (let i = out[k] + 1; i < out[k + 1]; i++) {
        if (d(i, out[k]) < gap / 4 || d(i, out[k + 1]) < gap / 4) continue;
        let m = Infinity;
        for (const q of s) m = Math.min(m, Math.hypot(q[0] - c[i][0], q[1] - c[i][1]));
        if (m > wd) { wd = m; worst = i; }
      }
      if (worst >= 0) { next.push(worst); added = true; }
      next.push(out[k + 1]);
    }
    out = next;
  }
  return dots(out);
}

// Centripetal Catmull-Rom from p1 to p2 (no cusps or loops between close points).
function catmull(p0, p1, p2, p3, t) {
  const d = (a, b) => Math.max(1e-6, Math.hypot(b[0] - a[0], b[1] - a[1]) ** 0.5);
  const t1 = d(p0, p1), t2 = t1 + d(p1, p2), t3 = t2 + d(p2, p3), tt = t1 + t * (t2 - t1);
  const lerp = (a, b, ta, tb) => [0, 1].map((k) => ((tb - tt) * a[k] + (tt - ta) * b[k]) / (tb - ta));
  const a1 = lerp(p0, p1, 0, t1), a2 = lerp(p1, p2, t1, t2), a3 = lerp(p2, p3, t2, t3);
  return lerp(lerp(a1, a2, 0, t2), lerp(a2, a3, t1, t3), t1, t2);
}

// The curve through the dots, about 1 px per sample. Returns {curve, seg}: per sample, the dot
// interval it belongs to. Moving a dot changes the curve only up to two dots away.
export function splineCurve(points) {
  const curve = [], seg = [], P = points.map((p) => [p.x, p.y]), n = P.length;
  for (let k = 0; k < n - 1; k++) {
    const p1 = P[k], p2 = P[k + 1];
    const p0 = k > 0 ? P[k - 1] : [2 * p1[0] - p2[0], 2 * p1[1] - p2[1]];
    const p3 = k < n - 2 ? P[k + 2] : [2 * p2[0] - p1[0], 2 * p2[1] - p1[1]];
    const steps = Math.max(2, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1])));
    for (let s = 0; s < steps; s++) { curve.push(s ? catmull(p0, p1, p2, p3, s / steps) : p1); seg.push(k); }
  }
  curve.push(P[n - 1]); seg.push(n - 2);
  return { curve, seg };
}

// Edited curve (image px) -> outline (mm). Heights are measured from the first point (the
// neck); the base keeps the automatic foot. Nothing may cross the axis.
export function outlineFromCurve(auto, curve) {
  const sign = auto.mirrored ? -1 : 1, y0 = curve[0][1];
  const rr = curve.map(([x], k) => (k === curve.length - 1 ? 0 : Math.max(0.5, sign * (x - auto.axisX))));
  const hh = curve.map(([, y]) => y0 - y);
  return buildOutline(rr, hh, auto.rFoot).outline;
}

// Revolve the outline around the vertical axis into a binary STL (Z up, mm), the same
// faces as trimesh.creation.revolve(outline, sections=SECTIONS).
export function outlineToSTL(outline, sections = SETTINGS.SECTIONS) {
  const per = outline.length, tris = [];
  const v = (k, s) => {
    const t = (2 * Math.PI * (s % sections)) / sections, [r, z] = outline[k];
    return [r * Math.cos(t), r * Math.sin(t), z];
  };
  for (let s = 0; s < sections; s++) for (let k = 0; k < per - 1; k++) {
    // quad [0, per, 1], [1, per, per+1] in trimesh's indexing; skip zero-area triangles on the axis
    if (outline[k][0] > 0) tris.push([v(k, s), v(k, s + 1), v(k + 1, s)]);
    if (outline[k + 1][0] > 0) tris.push([v(k + 1, s), v(k, s + 1), v(k + 1, s + 1)]);
  }
  const buf = new ArrayBuffer(84 + 50 * tris.length), dv = new DataView(buf);
  dv.setUint32(80, tris.length, true);
  let o = 84;
  for (const [p, q, w] of tris) {
    const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], e = [w[0] - p[0], w[1] - p[1], w[2] - p[2]];
    const nrm = [u[1] * e[2] - u[2] * e[1], u[2] * e[0] - u[0] * e[2], u[0] * e[1] - u[1] * e[0]];
    const len = Math.hypot(...nrm) || 1;
    for (const c of [...nrm.map((x) => x / len), ...p, ...q, ...w]) { dv.setFloat32(o, c, true); o += 4; }
    o += 2;
  }
  return buf;
}
