// Orders: validate what the browser sends, store it in R2, mark it paid.
// One R2 object per order, orders/<orderId>.json: the order fields below plus
//   status "pending" (checkout started) | "paid", createdAt, paidAt, payment (see markPaid).
// status/createdAt/paidAt are also the object's customMetadata, so a list() can count or filter
// orders without reading each one.
import { S } from "../website/strings.js";
import { SETTINGS } from "../website/geometry.js";
import { notifyPaid } from "./mail.js";

export const MAX_BYTES = 100_000;
const MAX_DOTS = 400, MAX_CURVE = 10_000, MAX_OUTLINE = 2_000;
// The printer volume in mm: radius = half the bed's short side, height = max print height.
// Calibrate to the real printer; today's heads are about 65 mm in radius and 172.5 mm tall.
const PRINT_R = 110, PRINT_Z = 220;
const COLOURS = S.colours.map(([id]) => id);
const FIELDS = ["colour", "points", "curve", "outline", "settings", "rightsConfirmedAt"];
export const ID = /^PC-[A-HJ-NP-Z2-9]{8}$/;

const num = Number.isFinite;
const pairs = (a, max) => Array.isArray(a) && a.length >= 2 && a.length <= max
  && a.every((p) => Array.isArray(p) && p.length === 2 && num(p[0]) && num(p[1]));

// bytes: the request body. Returns the clean order fields (rebuilt, so nothing extra is ever
// stored), or a reason string. Never trusts the page: it may be old, edited or not ours.
export function validate(bytes) {
  if (bytes.byteLength > MAX_BYTES) return "too_large";
  let o;
  try { o = JSON.parse(new TextDecoder().decode(bytes)); } catch { return "bad_json"; }
  if (!o || typeof o !== "object" || Array.isArray(o)) return "bad_json";
  if (Object.keys(o).some((k) => !FIELDS.includes(k))) return "unknown_field"; // e.g. a photo
  const t = typeof o.rightsConfirmedAt === "string" ? Date.parse(o.rightsConfirmedAt) : NaN;
  if (!num(t) || t > Date.now() + 5 * 60_000) return "no_rights";
  if (!COLOURS.includes(o.colour)) return "bad_colour";
  const { points, curve, outline, settings } = o;
  if (!Array.isArray(points) || points.length < 2 || points.length > MAX_DOTS
    || !points.every((p) => p && num(p.x) && num(p.y))) return "bad_points";
  if (!pairs(curve, MAX_CURVE)) return "bad_curve";
  if (!pairs(outline, MAX_OUTLINE) || outline[0][0] !== 0 || outline.at(-1)[0] !== 0
    || outline.some(([r, z]) => r < 0 || z < 0)) return "bad_outline";
  if (outline.some(([r, z]) => r > PRINT_R || z > PRINT_Z)) return "too_big";
  const keys = Object.keys(SETTINGS);
  if (!settings || typeof settings !== "object" || Object.keys(settings).length !== keys.length
    || !keys.every((k) => num(settings[k]))) return "bad_settings";
  return {
    colour: o.colour,
    points: points.map(({ x, y }) => ({ x, y })),
    curve,
    outline,
    settings: Object.fromEntries(keys.map((k) => [k, settings[k]])),
    rightsConfirmedAt: new Date(t).toISOString(),
  };
}

export function newId() {
  const a = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789", r = crypto.getRandomValues(new Uint8Array(8));
  return "PC-" + Array.from(r, (v) => a[v % a.length]).join("");
}

const key = (id) => `orders/${id}.json`;
const meta = (o) => ({ status: o.status, createdAt: o.createdAt, ...(o.paidAt && { paidAt: o.paidAt }) });

export async function createOrder(env, fields) {
  const order = { orderId: newId(), status: "pending", createdAt: new Date().toISOString(), ...fields };
  await env.ORDERS.put(key(order.orderId), JSON.stringify(order), { customMetadata: meta(order) });
  return order;
}

// Daily sales cap. "Today" is the calendar day in Ireland (Europe/Dublin), the shop's own clock.
// Counted from R2 metadata: orders paid today, plus pending ones still inside the 30-minute
// payment window (an abandoned checkout frees its slot after that). Same with fake or real payment.
// DAILY_CAP: env var, default 2; an invalid value counts as full (fails closed).
// ponytail: a race lets two simultaneous checkouts both pass (+1 at most); a D1 counter if it matters.
export const PENDING_MS = 30 * 60_000;
export const day = (t) => new Date(t).toLocaleDateString("en-CA", { timeZone: "Europe/Dublin" });

export async function slotsFull(env, now = Date.now()) {
  const cap = env.DAILY_CAP === undefined ? 2 : Number(env.DAILY_CAP), today = day(now);
  let n = 0, cursor;
  do {
    const page = await env.ORDERS.list({ prefix: "orders/", include: ["customMetadata"], cursor });
    for (const { customMetadata: m } of page.objects) {
      if (!m) continue;
      if (m.status === "paid" ? m.paidAt && day(m.paidAt) === today : now - Date.parse(m.createdAt) < PENDING_MS) n++;
    }
    cursor = page.truncated ? page.cursor : null;
  } while (cursor);
  return !(n < cap);
}

export async function getOrder(env, id) {
  const obj = ID.test(id) && (await env.ORDERS.get(key(id)));
  return obj ? { order: await obj.json(), etag: obj.etag } : null;
}

// THE paid handler: the fake checkout calls it now, the Stripe webhook later. Safe to run any
// number of times: only the first run changes the order (a conditional write, so two runs at
// once can't both win). payment: {provider, ref, amountTotal, shippingCost (cents), currency,
// customer: {email, name, phone}, shipping: {name, address: {line1, line2, city, postal_code, country}}}.
// The maker's email (mail.js) goes out from here, on the first run only, so every provider shares it.
// Returns {order, first} (first: this run marked it paid), or null for an unknown order.
export async function markPaid(env, id, payment) {
  const got = await getOrder(env, id);
  if (!got) return null;
  const { order, etag } = got;
  if (order.status === "paid") return { order, first: false };
  Object.assign(order, { status: "paid", paidAt: new Date().toISOString(), payment });
  const ok = await env.ORDERS.put(key(id), JSON.stringify(order), { customMetadata: meta(order), onlyIf: { etagMatches: etag } });
  if (!ok) return markPaid(env, id, payment); // another run got there first: re-read
  await notifyPaid(env, order);
  return { order, first: true };
}
