// npm test: order validation and the paid handler, against an in-memory R2.
import assert from "node:assert/strict";
import { process as run, controlPoints, splineCurve, outlineFromCurve, SETTINGS } from "../website/geometry.js";
import { validate, createOrder, markPaid, getOrder } from "./orders.js";

// a real order: a synthetic head (ellipse, nose, neck) through the same pipeline as the page
const w = 400, h = 600, data = new Uint8ClampedArray(w * h * 4);
for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
  const head = ((x - 200) / 110) ** 2 + ((y - 230) / 150) ** 2 < 1;
  const nose = y > 230 && y < 290 && x > 250 && x < 310 + (y - 230) * 0.6;
  if (head || nose || (y >= 300 && x > 130 && x < 270)) data.fill(255, (y * w + x) * 4, (y * w + x) * 4 + 4);
}
const auto = run({ width: w, height: h, data });
const points = controlPoints(auto, 2, 30), { curve } = splineCurve(points);
const good = { colour: "marble", points, curve, outline: outlineFromCurve(auto, curve), settings: SETTINGS, rightsConfirmedAt: new Date().toISOString() };

const enc = (o) => new TextEncoder().encode(typeof o === "string" ? o : JSON.stringify(o));
const check = (o) => validate(enc(o));
const ok = check(good);
assert.equal(typeof ok, "object", `real order rejected: ${ok}`);
assert.deepEqual(Object.keys(ok).sort(), Object.keys(good).sort());

const bad = (reason, change) => assert.equal(check(typeof change === "function" ? change(structuredClone(good)) : change), reason, reason);
bad("too_large", JSON.stringify({ ...good, pad: "x".repeat(100_000) }));
bad("bad_json", "{not json");
bad("bad_json", "[]");
bad("unknown_field", (o) => ({ ...o, photo: "data:image/png;base64,AAAA" }));
bad("no_rights", (o) => { delete o.rightsConfirmedAt; return o; });
bad("no_rights", (o) => ({ ...o, rightsConfirmedAt: "yesterday-ish" }));
bad("no_rights", (o) => ({ ...o, rightsConfirmedAt: new Date(Date.now() + 3600e3).toISOString() }));
bad("bad_colour", (o) => ({ ...o, colour: "gold" }));
bad("bad_points", (o) => { o.points[3].x = "12"; return o; });
bad("bad_points", (o) => ({ ...o, points: Array(401).fill({ x: 1, y: 1 }) }));
bad("bad_curve", (o) => { o.curve[5] = [1, 2, 3]; return o; });
bad("bad_curve", (o) => ({ ...o, curve: Array(10_001).fill([1, 1]) }));
bad("bad_outline", (o) => { o.outline.pop(); return o; }); // no longer closes on the axis
bad("bad_outline", (o) => { o.outline[10][0] = -1; return o; });
bad("too_big", (o) => { o.outline[300][0] = 150; return o; });
bad("too_big", (o) => { o.outline[300][1] = 400; return o; });
bad("bad_settings", (o) => { delete o.settings.K; return o; });
bad("bad_settings", (o) => ({ ...o, settings: { ...o.settings, K: null } }));
for (const v of ["1e999", "-1e999"]) // non-finite: JSON can't say NaN, but 1e999 parses to Infinity
  assert.notEqual(typeof check(JSON.stringify(good).replace(/"K":[^,]+/, `"K":${v}`)), "object", "Infinity accepted");
assert.notEqual(typeof check(JSON.stringify(good).replace(/\[0,0\]/, "[1e999,0]")), "object", "Infinity accepted");
// nested extras are dropped, never stored
assert.deepEqual(check({ ...good, points: good.points.map((p) => ({ ...p, img: "x" })) }).points[0], { x: points[0].x, y: points[0].y });

// R2 stand-in: get/put with etags and onlyIf.etagMatches, like the binding
const store = new Map();
let n = 0;
const env = { ORDERS: {
  async get(k) { const v = store.get(k); return v && { etag: v.etag, json: async () => JSON.parse(v.body) }; },
  async put(k, body, opt = {}) {
    if (opt.onlyIf && store.get(k)?.etag !== opt.onlyIf.etagMatches) return null;
    store.set(k, { body, etag: String(++n), meta: opt.customMetadata }); return {};
  },
} };

const order = await createOrder(env, ok);
assert.match(order.orderId, /^PC-[A-Z2-9]{8}$/);
assert.equal(store.get(`orders/${order.orderId}.json`).meta.status, "pending");
const pay = { provider: "test", ref: "x", amountTotal: 9900, shippingCost: 1000, currency: "eur" };
const [a, b] = await Promise.all([markPaid(env, order.orderId, pay), markPaid(env, order.orderId, pay)]);
assert.deepEqual([a.first, b.first].sort(), [false, true], "exactly one run marks it paid");
const again = await markPaid(env, order.orderId, { ...pay, ref: "other" });
assert.equal(again.first, false);
const { order: saved } = await getOrder(env, order.orderId);
assert.equal(saved.status, "paid");
assert.equal(saved.payment.ref, "x");
assert.ok(saved.createdAt <= saved.paidAt);
assert.equal(store.get(`orders/${order.orderId}.json`).meta.status, "paid");
assert.equal(await markPaid(env, "PC-NOTTHERE", pay), null);
assert.equal(await markPaid(env, "../../etc", pay), null);
console.log("ok: validation and paid handler");
