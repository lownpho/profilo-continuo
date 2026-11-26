# Profili continui

Static shop in `website/` plus a Cloudflare Worker API in `worker/index.js` (R2 bucket binding `ORDERS`).

## Run locally

```
npm install            # once
cp .dev.vars.example .dev.vars   # once, then edit
npm run dev            # http://localhost:8788  (site + /api/*)
```

Needs Node only: no Cloudflare account or login. Wrangler emulates R2 and keeps its state in `.wrangler/state/` (git-ignored, outside `website/`). Check: `curl localhost:8788/api/health`.

## Admin

`/admin` lists paid orders (newest first, today's highlighted) with colour, address and an STL download (`/admin/stl?order=PC-...`, built from the stored outline). Locally: http://localhost:8788/admin, open on localhost.

Anywhere else the Worker refuses it (404) unless the request carries a valid Cloudflare Access login. At go-live:

1. Cloudflare Zero Trust → Access → Applications → add a self-hosted application for `<domain>/admin` (covers `/admin/stl`), policy Allow, Emails = the maker's address only.
2. Copy the application's Audience (AUD) tag. Set two Worker variables: `ACCESS_TEAM` = the team name (from `<team>.cloudflareaccess.com`) and `ACCESS_AUD` = that tag. Unset, the admin stays refused everywhere.
3. Check: in a private window `/admin` shows the Access login, then the orders; `curl https://<domain>/admin` gets no order data.

The Worker verifies the Access token itself (signature, audience, issuer, expiry), so a route that skips Access (workers.dev, preview URLs) is still refused.
