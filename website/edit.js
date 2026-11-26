// The photo editor: the line on the photo, its dots, zoom and pan, snapping, background pick.
import { S } from "./strings.js";
import { SETTINGS, process, controlPoints, splineCurve, outlineFromCurve } from "./geometry.js";
import { build3D } from "./preview.js";
import { track } from "./track.js";

const $ = (id) => document.getElementById(id);

// ---------- state ----------
let img = null;        // {width, height, data}: the downscaled photo the geometry runs on
let photo = null;      // canvas holding the same pixels, drawn in the edit view
let flip = false, undo = [];
export let edits = 0; // dot and background edits on this photo, undone ones included (live binding for app.js)

// ---------- load a photo ----------
export async function loadPhoto(file) {
  const url = URL.createObjectURL(file), im = new Image();
  im.src = url;
  await im.decode(); // drawImage of an <img> applies EXIF orientation
  URL.revokeObjectURL(url);
  const k = Math.min(1, SETTINGS.MAX_SIDE / Math.max(im.naturalWidth, im.naturalHeight));
  photo = document.createElement("canvas");
  photo.width = Math.round(im.naturalWidth * k);
  photo.height = Math.round(im.naturalHeight * k);
  const ctx = photo.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(im, 0, 0, photo.width, photo.height);
  const d = ctx.getImageData(0, 0, photo.width, photo.height);
  img = { width: d.width, height: d.height, data: d.data };
  flip = false; pick = null; grad = null; undo = []; auto = null; edits = 0;
  setMode(null);
}

// once the edit screen is visible (the canvas needs its size): the automatic line for the new photo
export function startEditing() {
  fresh();
  const w = auto ? auto.warnings : ["no_line"]; // the warnings the first automatic line shows, once per photo
  if (w.length) track("line_warning", { warnings: w.join(",") });
}

// what the customer approved, for the order
export const design = () => ({ photo, auto, flip, pick, points, cur });

// back from a cancelled payment (app.js): a saved photo with its flip, background pick and dots
export async function restore(file, saved) {
  await loadPhoto(file);
  ({ flip, pick, points } = saved);
  solve(false);
  fitTo(crop);
  update();
}

const pushUndo = (u) => { undo.push(u); edits++; };

// ---------- edit ----------
// auto = the automatic result (null when no head was found); points = the customer's control
// dots, fitted so the curve through them is the automatic line; cur = that curve and its outline
// (previewed and ordered).
// pick = background colours the customer tapped; view = what the photo canvas shows.
let auto = null, points = null, cur = null, crop = null, press = null, pick = null, view = null, atHead = true;
let mode = null, snapOn = true, grad = null;
const DOT_GAP = 26, HIT = 24, TAP = 6;   // CSS px: spacing between dots, finger reach, tap tolerance
const ASPECT = 0.85, SNAP = 14, SNAP_MIN = 60, MAX_S = 6; // canvas w/h; snap reach (CSS px); weakest edge; max zoom (CSS px per image px)
const photoEl = $("photo");

// The automatic line for the current photo, flip and pick. keepSide: a background pick never
// turns the face around, the customer has already seen which way it looks.
function solve(keepSide) {
  const was = auto && auto.mirrored;
  auto = process(img, flip, pick);
  if (keepSide && was !== null && auto && auto.mirrored !== was) { flip = !flip; auto = process(img, flip, pick); }
  crop = auto && cropBox();
}

function fresh(keepView = false, keepSide = false) { // a new automatic line: photo, flip, reset or a background pick
  solve(keepSide);
  points = auto && controlPoints(auto, 1.2 / headScale(), DOT_GAP / headScale());
  if (!keepView || !view) fitTo(crop);
  update();
}

function update() { // after any change to the points: curve, warning, photo, 3D
  if (auto) {
    const e = splineCurve(points);
    cur = { ...e, outline: outlineFromCurve(auto, e.curve) };
  }
  const w = auto ? auto.warnings.map((k) => S.warn[k]) : [S.noLine];
  $("warn").hidden = !w.length;
  $("warnList").replaceChildren(...w.map((t) => Object.assign(document.createElement("p"), { textContent: t })));
  $("undo").disabled = !undo.length;
  $("next").disabled = $("flip").disabled = !auto;
  $("tolRow").hidden = !pick;
  if (pick) $("tol").value = pick.t;
  $("stage").hidden = !auto;
  draw();
  if (auto) build3D(cur.outline);
}

// the whole head, crown to neck, with some air in front of the face
function cropBox() {
  const xs = auto.curve.map((p) => p[0]), ys = auto.curve.map((p) => p[1]);
  const yTop = Math.min(...ys), yNeck = auto.curve[0][1], pad = 0.06 * (yNeck - yTop);
  const y0 = yTop - pad, ch = yNeck - yTop + 2 * pad, cw = ch * ASPECT;
  const x0 = auto.mirrored ? Math.min(...xs) - 0.15 * cw : Math.max(...xs) + 0.15 * cw - cw;
  return { x0, y0, cw, ch };
}

// ---------- view: zoom and pan ----------
const size = () => { const W = photoEl.clientWidth; return [W, W / ASPECT]; };
const whole = () => ({ x0: 0, y0: 0, cw: img.width, ch: img.height });
const headScale = () => size()[0] / (crop || whole()).cw; // dot spacing is set at the head view
function fitTo(box) { // box in image px -> centred in the canvas; null = the whole photo
  const [W, H] = size(), b = box || whole(), s = Math.min(W / b.cw, H / b.ch);
  view = { s, x0: b.x0 + b.cw / 2 - W / 2 / s, y0: b.y0 + b.ch / 2 - H / 2 / s };
  atHead = Boolean(box);
  fitLabel();
}
const fitLabel = () => { $("fit").textContent = crop && !atHead ? S.fitHead : S.fitAll; };
function clampView() { // keep at least a quarter of the photo in sight
  const [W, H] = size(), sMin = 0.8 * Math.min(W / img.width, H / img.height);
  view.s = Math.min(MAX_S, Math.max(sMin, view.s));
  view.x0 = Math.min(img.width - W / 4 / view.s, Math.max(-W * 0.75 / view.s, view.x0));
  view.y0 = Math.min(img.height - H / 4 / view.s, Math.max(-H * 0.75 / view.s, view.y0));
}
function zoomAt(s, [cx, cy], [ix, iy]) { // scale s, with image point (ix, iy) under canvas point (cx, cy)
  view.s = s; view.x0 = ix - cx / s; view.y0 = iy - cy / s;
  atHead = false; fitLabel();
  draw();
}
const toCanvas = ([x, y], v = view) => [(x - v.x0) * v.s, (y - v.y0) * v.s];
const fromCanvas = (cx, cy) => [view.x0 + cx / view.s, view.y0 + cy / view.s];

$("fit").onclick = () => { fitTo(atHead || !crop ? null : crop); draw(); };

// ---------- drawing ----------
function draw() {
  const c = photoEl, [W, Hc] = size(), dpr = devicePixelRatio || 1;
  clampView();
  c.style.height = Hc + "px";
  c.width = Math.round(W * dpr); c.height = Math.round(Hc * dpr);
  const ctx = c.getContext("2d");
  ctx.scale(dpr, dpr);
  paint(ctx, view, W, Hc);
  if (press && press.k >= 0 && press.moved) loupe(ctx, W, Hc);
}

function paint(ctx, v, W, Hc) {
  ctx.fillStyle = "#e7e1d4"; ctx.fillRect(0, 0, W, Hc);
  ctx.drawImage(photo, -v.x0 * v.s, -v.y0 * v.s, photo.width * v.s, photo.height * v.s);
  if (!auto) return;
  const T = (p) => toCanvas(p, v), ax = T([auto.axisX, 0])[0]; // the axis the line turns around
  ctx.setLineDash([4, 6]); ctx.strokeStyle = "rgb(243 238 227 / .7)"; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(ax, 0); ctx.lineTo(ax, Hc); ctx.stroke(); ctx.setLineDash([]);

  ctx.lineJoin = ctx.lineCap = "round";
  for (const [color, width] of [["#f3eee3", 5], ["#d7261e", 2.5]]) {
    ctx.beginPath();
    cur.curve.forEach((p, i) => ctx[i ? "lineTo" : "moveTo"](...T(p)));
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
  }
  points.forEach((p, k) => {
    const [x, y] = T([p.x, p.y]), active = press && press.k === k && press.moved;
    ctx.beginPath(); ctx.arc(x, y, active ? 11 : 6, 0, 7);
    ctx.fillStyle = active ? "rgb(243 238 227 / .4)" : "#f3eee3"; ctx.fill();
    ctx.strokeStyle = active ? "#17150f" : "#d7261e"; ctx.lineWidth = active ? 2 : 2.5; ctx.stroke();
  });
}

// Magnifier: the spot under the finger, enlarged, above the finger (beside it near the top).
function loupe(ctx, W, Hc) {
  const p = points[press.k], [x, y] = toCanvas([p.x, p.y]), R = 58, Z = 3, gap = 48;
  let cx = x, cy = y - R - gap;
  if (cy < R + 4) { cy = y; cx = x > W / 2 ? x - R - gap : x + R + gap; }
  cx = Math.min(W - R - 4, Math.max(R + 4, cx)); cy = Math.min(Hc - R - 4, Math.max(R + 4, cy));
  const s = view.s * Z;
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.clip();
  paint(ctx, { s, x0: p.x - cx / s, y0: p.y - cy / s }, W, Hc);
  ctx.restore();
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7);
  ctx.strokeStyle = "#17150f"; ctx.lineWidth = 3; ctx.stroke();
}

// ---------- snapping: a dragged dot slides along the line's normal to the strongest edge nearby ----------
function gradient() { // colour edge strength per pixel: Sobel, strongest channel
  const { width: w, height: h, data: d } = img, g = new Float32Array(w * h), a = (i, c) => d[i * 4 + c];
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    let best = 0;
    for (let c = 0; c < 3; c++) {
      const gx = a(i - w + 1, c) + 2 * a(i + 1, c) + a(i + w + 1, c) - a(i - w - 1, c) - 2 * a(i - 1, c) - a(i + w - 1, c);
      const gy = a(i + w - 1, c) + 2 * a(i + w, c) + a(i + w + 1, c) - a(i - w - 1, c) - 2 * a(i - w, c) - a(i - w + 1, c);
      best = Math.max(best, gx * gx + gy * gy);
    }
    g[i] = Math.sqrt(best);
  }
  return g;
}

function snap(k, x, y) {
  if (!snapOn) return [x, y];
  grad ||= gradient();
  const a = points[Math.max(0, k - 1)], b = points[Math.min(points.length - 1, k + 1)], top = k === points.length - 1;
  let nx = top ? 0 : a.y - b.y, ny = top ? 1 : b.x - a.x; // the top dot slides along the axis
  const L = Math.hypot(nx, ny), R = SNAP / view.s;
  if (!L) return [x, y];
  nx /= L; ny /= L;
  let best = SNAP_MIN, out = [x, y];
  for (let t = -R; t <= R; t += 0.5) {
    const px = Math.round(x + t * nx), py = Math.round(y + t * ny);
    if (px < 0 || py < 0 || px >= img.width || py >= img.height) continue;
    const v = grad[py * img.width + px] * (1 - 0.5 * (t / R) ** 2); // near the finger wins a tie
    if (v > best) { best = v; out = [x + t * nx, y + t * ny]; }
  }
  return out;
}

$("snap").onclick = () => { snapOn = !snapOn; $("snap").setAttribute("aria-pressed", snapOn); };

// ---------- background: tap the wall, the line is found against the tapped colours ----------
function setMode(m) {
  mode = m;
  $("bg").setAttribute("aria-pressed", m === "bg");
  $("hint").textContent = m === "bg" ? S.bgHint : S.editHint;
}
$("bg").onclick = () => setMode(mode === "bg" ? null : "bg");

function setPick(p) { pushUndo({ pick, points }); pick = p; fresh(true, true); }

function pickAt(cx, cy) { // median colour of a 7x7 patch under the tap
  const [x, y] = fromCanvas(cx, cy).map(Math.round), ch = [[], [], []];
  for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
    const u = x + dx, v = y + dy;
    if (u >= 0 && v >= 0 && u < img.width && v < img.height) for (let c = 0; c < 3; c++) ch[c].push(img.data[(v * img.width + u) * 4 + c]);
  }
  setMode(null);
  if (!ch[0].length) return draw();
  const color = ch.map((a) => a.slice().sort((p, q) => p - q)[a.length >> 1]);
  // first tolerance as the automatic method sets it: from the grain of the tapped patch
  const n = ch[0].length, noise = ch[0].reduce((s, _, i) => s + Math.hypot(...ch.map((a, c) => a[i] - color[c])), 0) / n;
  const t = pick ? pick.t : Math.round(Math.min(SETTINGS.BG_MAX, SETTINGS.BG_MIN + 3 * noise));
  setPick({ colors: [...(pick ? pick.colors : []), color], t });
}
$("tol").onchange = (e) => setPick({ ...pick, t: +e.target.value });

// ---------- touch: drag a dot, tap to add/remove, one finger pans, two fingers zoom ----------
// Drag a dot: it follows the finger (relative, so grabbing beside it is fine) and snaps to the
// edge. The top dot slides along the axis. Tap a dot to remove it; tap elsewhere to add one.
const ptrs = new Map();
let pinch = null;
const pos = (e) => { const r = photoEl.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
const nearestPoint = (cx, cy) => {
  let best = -1, bd = HIT;
  points.forEach((p, k) => { const [x, y] = toCanvas([p.x, p.y]), d = Math.hypot(x - cx, y - cy); if (d < bd) { bd = d; best = k; } });
  return best;
};
const span = () => { const [a, b] = [...ptrs.values()]; return [Math.hypot(a[0] - b[0], a[1] - b[1]), [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]]; };

function dropPress() { // a second finger or a cancel: undo whatever the first finger was doing
  if (press && press.k >= 0 && press.moved) { points = press.before; press = null; update(); }
  press = null;
}

photoEl.addEventListener("pointerdown", (e) => {
  photoEl.setPointerCapture(e.pointerId);
  ptrs.set(e.pointerId, pos(e));
  if (ptrs.size === 2) {
    dropPress();
    const [d, mid] = span();
    pinch = { d, s: view.s, at: fromCanvas(...mid) };
    return draw();
  }
  if (ptrs.size > 2 || pinch) return;
  const [ox, oy] = pos(e), k = auto && mode !== "bg" ? nearestPoint(ox, oy) : -1;
  press = { k, ox, oy, moved: false, before: points && points.map((p) => ({ ...p })), v: { ...view } };
  if (k >= 0) { press.x = points[k].x; press.y = points[k].y; }
});

photoEl.addEventListener("pointermove", (e) => {
  if (!ptrs.has(e.pointerId)) return;
  ptrs.set(e.pointerId, pos(e));
  if (pinch) {
    if (ptrs.size === 2) { const [d, mid] = span(); zoomAt(pinch.s * d / pinch.d, mid, pinch.at); }
    return;
  }
  if (!press) return;
  const [x, y] = pos(e), dx = x - press.ox, dy = y - press.oy;
  if (!press.moved && Math.hypot(dx, dy) < TAP) return;
  press.moved = true;
  if (press.k < 0) { // pan
    view.x0 = press.v.x0 - dx / view.s; view.y0 = press.v.y0 - dy / view.s;
    atHead = false; fitLabel();
    return draw();
  }
  const k = press.k, top = k === points.length - 1, p = points[k];
  const [sx, sy] = snap(k, top ? auto.axisX : press.x + dx / view.s, press.y + dy / view.s);
  p.x = top ? auto.axisX : sx; p.y = sy;
  cur = { ...cur, ...splineCurve(points) };
  draw();
});

photoEl.addEventListener("pointerup", (e) => {
  ptrs.delete(e.pointerId);
  if (pinch) { if (!ptrs.size) pinch = null; return; }
  if (!press) return;
  const { k, moved, before, ox, oy } = press;
  press = null;
  if (mode === "bg") return moved ? draw() : pickAt(ox, oy);
  if (!auto || (k < 0 && moved)) return draw();
  if (k >= 0 && moved) { pushUndo({ pick, points: before }); return update(); }
  if (k > 0 && k < points.length - 1) { pushUndo({ pick, points: before }); points.splice(k, 1); return update(); } // tap on a dot
  if (k >= 0) return draw();                                                                                    // ends stay
  // tap on the photo: a new dot on the line if the tap is on it, else where the finger was, snapped
  let best = 0, bd = Infinity;
  cur.curve.forEach((q, i) => { const [x, y] = toCanvas(q), d = Math.hypot(x - ox, y - oy); if (d < bd) { bd = d; best = i; } });
  const on = bd <= HIT, j = cur.seg[best] + 1, [x, y] = on ? cur.curve[best] : fromCanvas(ox, oy);
  pushUndo({ pick, points: before });
  points.splice(j, 0, { x, y });
  if (!on) [points[j].x, points[j].y] = snap(j, x, y);
  update();
});

photoEl.addEventListener("pointercancel", (e) => {
  ptrs.delete(e.pointerId);
  if (!ptrs.size) pinch = null;
  dropPress();
  draw();
});

// trackpad pinch (and ctrl + wheel) zooms; a plain wheel scrolls the page
photoEl.addEventListener("wheel", (e) => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  const p = pos(e);
  zoomAt(view.s * Math.exp(-e.deltaY * 0.01), p, fromCanvas(...p));
}, { passive: false });

$("undo").onclick = () => {
  const u = undo.pop();
  if (!u) return;
  if (u.pick !== pick) { pick = u.pick; solve(true); }
  points = u.points;
  update();
};
$("reset").onclick = () => { pick = null; flip = false; undo = []; setMode(null); fresh(true); };
$("flip").onclick = () => { flip = !flip; undo = []; fresh(true); };
addEventListener("resize", () => { if (img && !$("edit").hidden) { fitTo(crop); draw(); } });
