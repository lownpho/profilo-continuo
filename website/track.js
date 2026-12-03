// The one analytics call: track(name, props). Funnel events: photo_picked, line_warning {warnings},
// line_edited {count} (at Checkout), colour_picked {colour}, checkout_started, checkout_full, paid.
// Props are short strings or numbers only: never photo data, outline/points, order id or personal data.
// No cookies, no localStorage.
export function track(name, props) {
  console.log("[track]", name, props ?? "");
  // Umami Cloud script tag is in every page <head>; it defines globalThis.umami.
  globalThis.umami?.track(name, props);
}
