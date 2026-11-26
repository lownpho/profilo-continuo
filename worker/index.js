// API Worker. Add a route = add an entry to `routes`, keyed "METHOD /api/path".
// Bindings: env.ORDERS (R2 bucket). Local secrets/config: .dev.vars (see .dev.vars.example).
// Orders: orders.js (validation, storage, the paid handler). Payment provider: payment.js.
import { MAX_BYTES, validate, createOrder } from "./orders.js";
import { checkoutUrl, paymentRoutes } from "./payment.js";

// Checkout: validate -> store as pending -> the payment page's URL (the browser goes there).
async function startCheckout(request, env) {
  const big = Number(request.headers.get("content-length")) > MAX_BYTES;
  const fields = big ? "too_large" : validate(await request.arrayBuffer());
  if (typeof fields === "string") return Response.json({ error: fields }, { status: fields === "too_large" ? 413 : 400 });
  const order = await createOrder(env, fields);
  const url = await checkoutUrl(order, request, env);
  if (!url) return Response.json({ error: "no_payment" }, { status: 503 });
  return Response.json({ orderId: order.orderId, url });
}

const routes = {
  "GET /api/health": () => Response.json({ ok: true }),
  "POST /api/order": startCheckout,
  ...paymentRoutes,
};

export default {
  async fetch(request, env) {
    const handler = routes[`${request.method} ${new URL(request.url).pathname}`];
    return handler ? handler(request, env) : new Response("Not found", { status: 404 });
  },
};
