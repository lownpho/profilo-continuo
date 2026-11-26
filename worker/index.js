// API Worker. Add a route = add an entry to `routes`, keyed "METHOD /api/path".
// Bindings: env.ORDERS (R2 bucket). Local secrets/config: .dev.vars (see .dev.vars.example).
const routes = {
  "GET /api/health": () => Response.json({ ok: true }),
};

export default {
  async fetch(request, env) {
    const handler = routes[`${request.method} ${new URL(request.url).pathname}`];
    return handler ? handler(request, env) : new Response("Not found", { status: 404 });
  },
};
