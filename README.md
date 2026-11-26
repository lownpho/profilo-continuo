# Profili continui

Static shop in `website/` plus a Cloudflare Worker API in `worker/index.js` (R2 bucket binding `ORDERS`).

## Run locally

```
npm install            # once
cp .dev.vars.example .dev.vars   # once, then edit
npm run dev            # http://localhost:8788  (site + /api/*)
```

Needs Node only: no Cloudflare account or login. Wrangler emulates R2 and keeps its state in `.wrangler/state/` (git-ignored, outside `website/`). Check: `curl localhost:8788/api/health`.
