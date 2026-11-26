// API Worker. Add a route = add an entry to `routes`, keyed "METHOD /path" (/api/* and /admin*,
// the paths wrangler.toml sends to the Worker).
// Bindings: env.ORDERS (R2 bucket). Local secrets/config: .dev.vars (see .dev.vars.example).
// Orders: orders.js (validation, storage, the paid handler). Payment provider: payment.js.
import { MAX_BYTES, validate, createOrder, slotsFull } from "./orders.js";
import { checkoutUrl, paymentRoutes } from "./payment.js";
import { adminRoutes } from "./admin.js";

// Checkout: validate -> store as pending -> the payment page's URL (the browser goes there).
async function startCheckout(request, env) {
  const big = Number(request.headers.get("content-length")) > MAX_BYTES;
  const fields = big ? "too_large" : validate(await request.arrayBuffer());
  if (typeof fields === "string") return Response.json({ error: fields }, { status: fields === "too_large" ? 413 : 400 });
  if (await slotsFull(env)) return Response.json({ error: "full" }, { status: 409 });
  const order = await createOrder(env, fields);
  const url = await checkoutUrl(order, request, env);
  if (!url) return Response.json({ error: "no_payment" }, { status: 503 });
  return Response.json({ orderId: order.orderId, url });
}

const routes = {
  "GET /api/health": () => Response.json({ ok: true }),
  "GET /api/slots": async (request, env) => Response.json({ full: await slotsFull(env) }),
  "POST /api/order": startCheckout,
  ...paymentRoutes,
  ...adminRoutes,
};

export default {
  async fetch(request, env) {
    const handler = routes[`${request.method} ${new URL(request.url).pathname}`];
    return handler ? handler(request, env) : new Response("Not found", { status: 404 });
  },
};
