// The maker's admin: GET /admin (paid orders, newest first, today's highlighted) and
// GET /admin/stl?order=PC-... (the STL, built on demand from the stored outline) and
// GET /admin/outbox (local dev: the emails mail.js stored).
// Holds customer personal data, so every response is no-store and noindex, and it fails closed:
//   localhost (npm run dev)  open
//   anywhere else            only with a valid Cloudflare Access login: the Cf-Access-Jwt-Assertion
//                            header, checked against ACCESS_TEAM (<team>.cloudflareaccess.com) and
//                            ACCESS_AUD (the Access application's audience tag). Unset: always refused.
import { S } from "../website/strings.js";
import { outlineToSTL } from "../website/geometry.js";
import { getOrder, day, ID } from "./orders.js";
import { outboxKey } from "./mail.js";
import { COUNTRIES, FILL, silhouette, esc, isLocal } from "./payment.js";

const PRIVATE = { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" };
const refuse = () => new Response("Not found", { status: 404, headers: PRIVATE });
const NAMES = Object.fromEntries(S.colours);

const b64url = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

// Cloudflare Access's signed login (RS256 JWT), verified against the team's published keys.
export async function accessOk(request, env) {
  const jwt = request.headers.get("cf-access-jwt-assertion");
  if (!env.ACCESS_TEAM || !env.ACCESS_AUD || !jwt) return false;
  try {
    const [h, p, sig] = jwt.split("."), json = (s) => JSON.parse(new TextDecoder().decode(b64url(s)));
    const head = json(h), claims = json(p), iss = `https://${env.ACCESS_TEAM}.cloudflareaccess.com`;
    if (head.alg !== "RS256" || claims.iss !== iss || ![].concat(claims.aud).includes(env.ACCESS_AUD)
      || !(claims.exp * 1000 > Date.now())) return false;
    const { keys } = await (await fetch(`${iss}/cdn-cgi/access/certs`)).json();
    const jwk = keys.find((k) => k.kid === head.kid);
    if (!jwk) return false;
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    return await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64url(sig), new TextEncoder().encode(`${h}.${p}`));
  } catch {
    return false;
  }
}

// ponytail: reads every paid order on each page load; fine while R2 keeps 90 days at a few a day.
export async function paidOrders(env) {
  const ids = [];
  let cursor;
  do {
    const page = await env.ORDERS.list({ prefix: "orders/", include: ["customMetadata"], cursor });
    for (const { key, customMetadata: m } of page.objects) if (m?.status === "paid") ids.push(key.slice(7, -5));
    cursor = page.truncated ? page.cursor : null;
  } while (cursor);
  const orders = (await Promise.all(ids.map((id) => getOrder(env, id)))).filter(Boolean).map((g) => g.order);
  return orders.sort((a, b) => b.paidAt.localeCompare(a.paidAt));
}

function row(o, today) {
  const sh = o.payment?.shipping ?? {}, a = sh.address ?? {}, c = o.payment?.customer ?? {};
  const when = new Date(o.paidAt).toLocaleString("en-IE", { timeZone: "Europe/Dublin", dateStyle: "medium", timeStyle: "short" });
  const addr = [sh.name, a.line1, a.line2, [a.postal_code, a.city].filter(Boolean).join(" "), COUNTRIES[a.country] ?? a.country]
    .filter(Boolean).map(esc).join("<br>");
  return `<article class="${day(o.paidAt) === today ? "today" : ""}">
<div class="sil">${silhouette(o)}</div>
<div><p class="colour"><span style="background:${FILL[o.colour]}"></span>${esc(NAMES[o.colour] ?? o.colour)}</p>
<p><b>${esc(o.orderId)}</b> &middot; paid ${esc(when)}${day(o.paidAt) === today ? " &middot; <b>today</b>" : ""}</p>
<p class="ship"><b>${esc(a.country ?? "")}</b><br>${addr}</p>
<p>${esc(c.email ?? "")}${c.phone ? ` &middot; ${esc(c.phone)}` : ""}</p>
<p><a class="b" href="/admin/stl?order=${esc(o.orderId)}" download>Download STL</a></p></div>
</article>`;
}

async function page(_request, env) {
  const today = day(Date.now()), orders = await paidOrders(env);
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow">
<title>Orders | Profilo Continuo admin</title>
<style>body{font:16px system-ui;max-width:760px;margin:1.5em auto;padding:0 16px;background:#fff;color:#222}
article{display:flex;gap:1em;border:1px solid #ccc;border-radius:6px;padding:.8em;margin:1em 0}article.today{border:3px solid #222;background:#fff6c2}
.sil svg{width:90px;height:auto}p{margin:.3em 0}.colour{font-size:1.6em;font-weight:bold}
.colour span{display:inline-block;width:1em;height:1em;border:1px solid #999;border-radius:50%;vertical-align:-.12em;margin-right:.35em}
.ship{font-size:1.05em}a.b{display:inline-block;padding:.5em 1em;background:#222;color:#fff;text-decoration:none;border-radius:4px}</style></head><body>
<h1>Paid orders</h1>
<p>${orders.length} paid, newest first. Today (Dublin): ${orders.filter((o) => day(o.paidAt) === today).length}.</p>
${orders.map((o) => row(o, today)).join("\n") || "<p>No paid orders yet.</p>"}
</body></html>`, { headers: { "content-type": "text/html; charset=utf-8", ...PRIVATE } });
}

async function stl(request, env) {
  const got = await getOrder(env, new URL(request.url).searchParams.get("order") || "");
  if (!got || got.order.status !== "paid") return refuse();
  return new Response(outlineToSTL(got.order.outline), { headers: {
    "content-type": "model/stl", "content-disposition": `attachment; filename="${got.order.orderId}.stl"`, ...PRIVATE } });
}

// Local dev only: the emails mail.js stored (MAIL=outbox). /admin/outbox lists them, ?order=PC-... serves one as .eml.
async function outbox(request, env) {
  const id = new URL(request.url).searchParams.get("order");
  if (id === null) {
    const { objects } = await env.ORDERS.list({ prefix: "outbox/" });
    const li = objects.map(({ key }) => `<li><a href="/admin/outbox?order=${esc(key.slice(7, -4))}">${esc(key.slice(7))}</a></li>`);
    return new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>Outbox</title>
<style>body{font:16px system-ui;max-width:760px;margin:1.5em auto;padding:0 16px;background:#fff;color:#222}li{margin:.5em 0;overflow-wrap:anywhere}</style><h1>Outbox</h1><ul>${li.join("") || "<li>empty</li>"}</ul>`,
      { headers: { "content-type": "text/html; charset=utf-8", ...PRIVATE } });
  }
  const obj = ID.test(id) && (await env.ORDERS.get(outboxKey(id)));
  return obj ? new Response(await obj.text(), { headers: { "content-type": "message/rfc822",
    "content-disposition": `attachment; filename="${id}.eml"`, ...PRIVATE } }) : refuse();
}

const guard = (handler) => async (request, env) =>
  (isLocal(request) || (await accessOk(request, env)) ? handler(request, env) : refuse());

export const adminRoutes = { "GET /admin": guard(page), "GET /admin/stl": guard(stl), "GET /admin/outbox": guard(outbox) };
