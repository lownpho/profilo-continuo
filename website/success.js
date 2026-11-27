import { track } from "./track.js";
// the order number from the payment page's redirect; the saved design (order.js) is no longer needed
document.getElementById("order").textContent = new URLSearchParams(location.search).get("order") || "";
globalThis.caches?.delete("draft").catch(() => {});
track("paid"); // no props: the order number stays out of analytics
