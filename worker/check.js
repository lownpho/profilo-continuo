// npm test: order validation and the paid handler, against an in-memory R2.
import assert from "node:assert/strict";
console.warn = () => {}; // mail.js warns when MAIL is unset
import { process as run, controlPoints, splineCurve, outlineFromCurve, SETTINGS } from "../website/geometry.js";
import { validate, createOrder, markPaid, getOrder, slotsFull } from "./orders.js";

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
  async get(k) { const v = store.get(k); return v && { etag: v.etag, json: async () => JSON.parse(v.body), text: async () => v.body }; },
  async put(k, body, opt = {}) {
    if (opt.onlyIf && store.get(k)?.etag !== opt.onlyIf.etagMatches) return null;
    store.set(k, { body, etag: String(++n), meta: opt.customMetadata }); return {};
  },
  async list({ prefix, cursor }) { // 2 per page, to exercise pagination
    const all = [...store].filter(([k]) => k.startsWith(prefix)).map(([key, v]) => ({ key, customMetadata: v.meta }));
    const i = Number(cursor || 0);
    return { objects: all.slice(i, i + 2), truncated: i + 2 < all.length, cursor: String(i + 2) };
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

// daily cap: paid today and pending inside 30 min count; abandoned pending and yesterday's don't
const capEnv = (DAILY_CAP) => ({ DAILY_CAP, ORDERS: { list: async (o) => env.ORDERS.list(o) } });
store.clear();
const at = (iso) => Date.parse(iso), NOW = at("2026-06-10T12:00:00Z"); // 13:00 in Dublin (summer time)
const put = (id, m) => store.set(`orders/${id}.json`, { meta: m });
assert.equal(await slotsFull(capEnv("2"), NOW), false, "empty shop is open");
put("a", { status: "paid", createdAt: "2026-06-10T09:00:00Z", paidAt: "2026-06-10T09:05:00Z" });
put("b", { status: "pending", createdAt: "2026-06-10T11:40:00Z" }); // 20 min old: holds a slot
assert.equal(await slotsFull(capEnv("2"), NOW), true, "paid + pending inside window = 2");
assert.equal(await slotsFull(capEnv("3"), NOW), false);
assert.equal(await slotsFull(capEnv("2"), NOW + 11 * 60_000), false, "pending frees its slot after 30 min");
put("c", { status: "paid", createdAt: "2026-06-09T20:00:00Z", paidAt: "2026-06-09T20:05:00Z" }); // yesterday
assert.equal(await slotsFull(capEnv("3"), NOW), false, "yesterday's paid order doesn't count");
put("d", { status: "paid", createdAt: "2026-06-09T22:50:00Z", paidAt: "2026-06-09T23:10:00Z" }); // 00:10 Dublin: today
assert.equal(await slotsFull(capEnv("3"), NOW), true, "the day is Dublin's, not UTC's");
assert.equal(await slotsFull(capEnv("3"), at("2026-06-10T23:30:00Z")), false, "new day in Dublin (00:30 on the 11th): a (paid today, UTC) no longer counts");
assert.equal(await slotsFull(capEnv(undefined), NOW), true, "default cap is 2");
assert.equal(await slotsFull(capEnv("0"), NOW), true);
assert.equal(await slotsFull(capEnv("abc"), NOW), true, "bad cap fails closed");
console.log("ok: daily cap");

// admin: paid orders only, newest first; STL = outlineToSTL(stored outline); refused off localhost
const { adminRoutes, paidOrders, accessOk } = await import("./admin.js");
const { outlineToSTL } = await import("../website/geometry.js");
store.clear();
const o1 = await createOrder(env, ok), o2 = await createOrder(env, ok);
await createOrder(env, ok); // stays pending: hidden
await markPaid(env, o1.orderId, { ...pay, shipping: { name: "A", address: { country: "IE" } } });
await new Promise((r) => setTimeout(r, 5));
await markPaid(env, o2.orderId, { ...pay, shipping: { name: "B <i>", address: { country: "DE" } } });
assert.deepEqual((await paidOrders(env)).map((o) => o.orderId), [o2.orderId, o1.orderId]);
const get = (path, host = "localhost", headers = {}) => adminRoutes[`GET ${path.split("?")[0]}`](new Request(`http://${host}${path}`, { headers }), env);
const pg = await get("/admin");
assert.equal(pg.headers.get("cache-control"), "no-store");
const html = await pg.text();
assert.ok(html.includes(o1.orderId) && html.includes("B &#60;i&#62;") && !html.includes("B <i>"), "listed, escaped");
const file = new Uint8Array(await (await get(`/admin/stl?order=${o1.orderId}`)).arrayBuffer());
assert.deepEqual(file, new Uint8Array(outlineToSTL(ok.outline)), "STL from the stored outline");
for (const host of ["profilicontinui.example", "localhost.evil.example"]) {
  for (const path of ["/admin", `/admin/stl?order=${o1.orderId}`]) {
    const r = await get(path, host, { "cf-access-jwt-assertion": "x.y.z" });
    assert.equal(r.status, 404, `${host}${path} refused`);
    assert.equal(r.headers.get("cache-control"), "no-store");
  }
}
// Cloudflare Access login: a JWT signed with our own key, served as the team's certs
const kp = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
const jwk = { ...(await crypto.subtle.exportKey("jwk", kp.publicKey)), kid: "k1" };
const b64 = (b) => Buffer.from(b).toString("base64url");
const sign = async (claims, kid = "k1") => {
  const hp = `${b64(JSON.stringify({ alg: "RS256", kid }))}.${b64(JSON.stringify(claims))}`;
  return `${hp}.${b64(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", kp.privateKey, new TextEncoder().encode(hp)))}`;
};
globalThis.fetch = async (url) => { assert.equal(url, "https://team.cloudflareaccess.com/cdn-cgi/access/certs"); return Response.json({ keys: [jwk] }); };
const aEnv = { ACCESS_TEAM: "team", ACCESS_AUD: "aud1" }, good_ = { iss: "https://team.cloudflareaccess.com", aud: ["aud1"], exp: Date.now() / 1000 + 60 };
const req = (jwt) => new Request("https://shop.example/admin", { headers: jwt ? { "cf-access-jwt-assertion": jwt } : {} });
assert.equal(await accessOk(req(await sign(good_)), aEnv), true);
assert.equal(await accessOk(req(await sign(good_)), {}), false, "Access not configured: refused");
assert.equal(await accessOk(req(), aEnv), false);
assert.equal(await accessOk(req(await sign({ ...good_, aud: ["other"] })), aEnv), false);
assert.equal(await accessOk(req(await sign({ ...good_, iss: "https://evil.cloudflareaccess.com" })), aEnv), false);
assert.equal(await accessOk(req(await sign({ ...good_, exp: Date.now() / 1000 - 1 })), aEnv), false);
assert.equal(await accessOk(req(await sign(good_, "k2")), aEnv), false);
const forged = (await sign(good_)).replace(/\.[^.]+\./, `.${b64(JSON.stringify({ ...good_, email: "x" }))}.`);
assert.equal(await accessOk(req(forged), aEnv), false, "tampered claims");
console.log("ok: admin");

// paid email: exactly one per order, however often the paid handler runs; minimal content
store.clear();
const mEnv = { ...env, MAIL: "outbox", SITE_URL: "https://shop.example/" };
const mo = await createOrder(mEnv, { ...ok, colour: "red" });
const outboxKeys = () => [...store.keys()].filter((k) => k.startsWith("outbox/"));
await markPaid(mEnv, mo.orderId, { ...pay, shipping: { name: "Secret Name", address: { line1: "Secret St", country: "DE" } }, customer: { email: "secret@example.com" } });
await Promise.all([markPaid(mEnv, mo.orderId, pay), markPaid(mEnv, mo.orderId, pay)]);
await markPaid(mEnv, mo.orderId, pay);
assert.deepEqual(outboxKeys(), [`outbox/${mo.orderId}.eml`], "one email");
const eml = store.get(outboxKeys()[0]).body;
assert.ok(eml.includes(mo.orderId) && /Colour: Futurist red/.test(eml) && /Country: DE/.test(eml) && eml.includes("Admin: https://shop.example/admin\r\n"), eml);
assert.ok(!/Secret|secret@|photo/i.test(eml), "no personal data");
const ao = await adminRoutes["GET /admin/outbox"](new Request(`http://localhost/admin/outbox?order=${mo.orderId}`), mEnv);
assert.equal(await ao.text(), eml);
await markPaid(env, (await createOrder(env, ok)).orderId, pay); // MAIL unset: nothing sent, still paid
assert.equal(outboxKeys().length, 1);
console.log("ok: paid email");
