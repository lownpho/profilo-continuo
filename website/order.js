// Checkout, at the bottom of the edit screen (the tap confirms the rights line under it). It sends the design (never the photo) to
// POST /api/order and goes to the payment page it returns. The STL is built from the stored
// outline later, with geometry.js outlineToSTL, so nothing is built here.
import { S } from "./strings.js";
import { SETTINGS, outlineToSTL } from "./geometry.js";
import { track } from "./track.js";

const $ = (id) => document.getElementById(id);
let full = false; // today's slots are gone: Checkout stays disabled
export const isFull = () => full;
let getDesign = null, d = null; // edit.js design(); d = what it returned at the Checkout tap

export function openOrder(design) { // on entering the edit screen
  getDesign = design;
  full = false;
  $("checkout").disabled = !design().auto;
  $("done").textContent = "";
  // static-demo branch: no API, so no slots check
}

export const colour = () => document.querySelector('input[name="colour"]:checked').value; // an id from strings.js S.colours

$("colours").addEventListener("change", (e) => track("colour_picked", { colour: e.target.value }));

// What the API stores: the approved line and its outline, the colour, the rights timestamp.
function orderBody() {
  const { points, cur } = d, r1 = (v) => Math.round(v * 10) / 10;
  return JSON.stringify({
    colour: colour(),
    points: points.map(({ x, y }) => ({ x, y })),       // the customer's dots, image px, neck -> top
    curve: cur.curve.map(([x, y]) => [r1(x), r1(y)]),   // the line through them, to 0.1 px (size cap)
    outline: cur.outline,                               // [radius, height] mm, bottom -> crown: revolve = STL, kept exact
    settings: SETTINGS,
    rightsConfirmedAt: new Date().toISOString(),       // the Checkout tap, under the rights line
  });
}

// static-demo branch: no API or payment; Checkout downloads the STL, built here from the outline.
$("checkout").onclick = () => {
  d = getDesign();
  track("checkout_started");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([outlineToSTL(d.cur.outline)], { type: "model/stl" }));
  a.download = `profilo-continuo-${colour()}.stl`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000); // revoking right away can cancel the download
};

// ---------- the draft: Cancel on the payment page comes back to the same design ----------
// The photo and dots stay in this browser's Cache Storage, never sent anywhere. Read and
// deleted on the next page load, and deleted by the success page.
// ponytail: an abandoned payment tab leaves the draft on the device until the next visit.
const DRAFT = "draft";

async function saveDraft() {
  const { photo, flip, pick, points } = d;
  const png = await new Promise((r) => photo.toBlob(r)); // lossless: the same pixels give the same line
  const c = await caches.open(DRAFT);
  await c.put("draft-photo", new Response(png));
  await c.put("draft-state", new Response(JSON.stringify({ flip, pick, points, colour: colour() })));
}

export async function takeDraft() { // {photo: Blob, flip, pick, points, colour} or null; deletes it
  try {
    const c = await caches.open(DRAFT), [p, s] = await Promise.all([c.match("draft-photo"), c.match("draft-state")]);
    return p && s ? { photo: await p.blob(), ...(await s.json()) } : null;
  } catch { return null; } finally { globalThis.caches?.delete(DRAFT).catch(() => {}); }
}
