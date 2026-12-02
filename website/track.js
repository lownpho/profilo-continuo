// The one analytics call: track(name, props). Funnel events: photo_picked, line_warning {warnings},
// line_edited {count} (at Checkout), colour_picked {colour}, checkout_started, checkout_full, paid.
// Props are short strings or numbers only: never photo data, outline/points, order id or personal data.
// No cookies, no localStorage.
export function track(name, props) {
  console.log("[track]", name, props ?? "");
  // GO-LIVE (Umami): add `<script defer src="https://cloud.umami.is/script.js" data-website-id="..."></script>`
  // before the module scripts in index.html and success.html, and allow it in the _headers CSP
  // (script-src https://cloud.umami.is; connect-src https://api-gateway.umami.dev). Until then this branch is dead.
  globalThis.umami?.track(name, props);
}
