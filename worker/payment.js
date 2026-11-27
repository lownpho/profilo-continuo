// Payment provider, picked by PAYMENT (.dev.vars locally, Worker vars in production):
//   "fake"   a local stand-in for Stripe Checkout (localhost only), for building without an account
//   unset    checkout refuses; real Stripe slots in here as a third value.
// The rest of the Worker only calls checkoutUrl() and mounts paymentRoutes; every provider
// ends in orders.js markPaid().
import { S, PRICE } from "../website/strings.js";
import { getOrder, markPaid, ID } from "./orders.js";

export const SHIPPING = { IE: 1000, EU: 2200 }; // cents: Ireland, rest of the EU
export const COUNTRIES = { // ship-to: the EU27, Ireland first
  IE: "Ireland", AT: "Austria", BE: "Belgium", BG: "Bulgaria", HR: "Croatia", CY: "Cyprus", CZ: "Czechia",
  DK: "Denmark", EE: "Estonia", FI: "Finland", FR: "France", DE: "Germany", GR: "Greece", HU: "Hungary",
  IT: "Italy", LV: "Latvia", LT: "Lithuania", LU: "Luxembourg", MT: "Malta", NL: "Netherlands",
  PL: "Poland", PT: "Portugal", RO: "Romania", SK: "Slovakia", SI: "Slovenia", ES: "Spain", SE: "Sweden",
};
export const shippingFor = (country) => (country === "IE" ? SHIPPING.IE : SHIPPING.EU);
export const successUrl = (origin, id) => `${origin}/success.html?order=${id}`;
export const cancelUrl = (origin) => `${origin}/?cancelled`;

// local dev (npm run dev). Production hosts are the real domain: Cloudflare routes by Host, so never localhost.
export const isLocal = (request) => ["localhost", "127.0.0.1"].includes(new URL(request.url).hostname);
// the fake never exists outside local dev, even if PAYMENT=fake leaks into production
const isFake = (request, env) => env.PAYMENT === "fake" && isLocal(request);

// Where the browser goes to pay for a stored, pending order. null: no payment provider configured.
export async function checkoutUrl(order, request, env) {
  const origin = new URL(request.url).origin;
  if (isFake(request, env)) return `${origin}/api/fake-checkout?order=${order.orderId}`;
  return null;
}

const notFound = () => new Response("Not found", { status: 404 });
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const eur = (cents) => `€ ${(cents / 100).toFixed(2).replace(".00", "")}`;
export const FILL = { black: "#262626", white: "#f4f2ec", marble: "#d9d6cf", red: "#d7261e" };

export function silhouette({ outline, colour }) { // the outline mirrored about the axis: the head seen from the side
  const zMax = Math.max(...outline.map(([, z]) => z)), rMax = Math.max(...outline.map(([r]) => r));
  const pt = ([r, z]) => `${r.toFixed(1)},${(zMax - z).toFixed(1)}`;
  const d = [...outline, ...outline.slice().reverse().map(([r, z]) => [-r, z])].map(pt).join(" ");
  return `<svg viewBox="${-rMax - 5} -5 ${2 * rMax + 10} ${zMax + 10}" width="160"><polygon points="${d}" fill="${FILL[colour]}" stroke="#999" stroke-width="0.6"/></svg>`;
}

function fakePage(order, request) {
  const head = PRICE * 100, name = Object.fromEntries(S.colours)[order.colour];
  const opts = Object.entries(COUNTRIES).map(([c, n]) => `<option value="${c}">${esc(n)}</option>`).join("");
  const field = (n, label, v) => `<label>${label}<input name="${n}" value="${esc(v)}" required></label>`;
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Fake checkout</title>
<style>body{font:16px system-ui;max-width:420px;margin:1.5em auto;padding:0 16px;background:#fff;color:#222}
.banner{background:#fe6;padding:.5em;font-weight:bold}label{display:block;margin:.5em 0}input,select{display:block;width:100%;padding:.4em;font:inherit;box-sizing:border-box}
table{width:100%;margin:1em 0}td,th{text-align:left}td:last-child,th:last-child{text-align:right}button,a.b{font:inherit;padding:.6em 1.2em;margin-right:.5em}</style></head><body>
<p class="banner">FAKE CHECKOUT: local development only. No money moves.</p>
<p>${silhouette(order)}</p>
<p>Profilo Continuo head, ${esc(name)}<br><small>Order ${order.orderId}</small></p>
<form method="post">
<input type="hidden" name="order" value="${order.orderId}">
${field("email", "Email", "test@example.com")}${field("name", "Name", "Test Customer")}
${field("line1", "Address", "1 Test Street")}${field("city", "City", "Dublin")}${field("postal_code", "Postcode", "D01 TEST")}
<label>Country<select name="country" id="country">${opts}</select></label>
${field("phone", "Phone", "+353 1 000 0000")}
<table><tr><td>Head</td><td>${eur(head)}</td></tr><tr><td>Shipping</td><td id="ship"></td></tr><tr><th>Total</th><th id="total"></th></tr></table>
<button>Pay</button><a class="b" href="${cancelUrl(new URL(request.url).origin)}">Cancel</a>
</form>
<script>
const s = ${JSON.stringify(SHIPPING)}, head = ${head}, eur = (c) => "€ " + (c / 100).toFixed(2).replace(".00", "");
const upd = () => { const c = document.getElementById("country").value === "IE" ? s.IE : s.EU;
  document.getElementById("ship").textContent = eur(c); document.getElementById("total").textContent = eur(head + c); };
document.getElementById("country").onchange = upd; upd();
</script></body></html>`, { headers: { "content-type": "text/html; charset=utf-8" } });
}

async function fakePay(request, env) { // what Stripe would report on payment, then its redirect
  const f = await request.formData(), v = (k) => String(f.get(k) || "").slice(0, 200);
  const id = v("order"), country = v("country");
  if (!ID.test(id) || !COUNTRIES[country]) return new Response("Bad request", { status: 400 });
  const shippingCost = shippingFor(country);
  const done = await markPaid(env, id, {
    provider: "fake", ref: `fake_${id}`, amountTotal: PRICE * 100 + shippingCost, shippingCost, currency: "eur",
    customer: { email: v("email"), name: v("name"), phone: v("phone") },
    shipping: { name: v("name"), address: { line1: v("line1"), line2: "", city: v("city"), postal_code: v("postal_code"), country } },
  });
  return done ? Response.redirect(successUrl(new URL(request.url).origin, id), 303) : notFound();
}

export const paymentRoutes = {
  "GET /api/fake-checkout": async (request, env) => {
    if (!isFake(request, env)) return notFound();
    const got = await getOrder(env, new URL(request.url).searchParams.get("order") || "");
    if (!got) return notFound();
    if (got.order.status === "paid") return Response.redirect(successUrl(new URL(request.url).origin, got.order.orderId), 303);
    return fakePage(got.order, request);
  },
  "POST /api/fake-checkout": (request, env) => (isFake(request, env) ? fakePay(request, env) : notFound()),
};
