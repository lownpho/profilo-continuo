// The order page: rights checkbox and checkout. Prototype checkout downloads the bundle.
import { S } from "./strings.js";
import { SETTINGS, outlineToSTL } from "./geometry.js";

const $ = (id) => document.getElementById(id);
let d = null; // the design being ordered: what edit.js's design() returned

export function openOrder(design) {
  d = design;
  $("done").textContent = "";
}

export const colour = () => document.querySelector('input[name="colour"]:checked').value; // an id from strings.js S.colours

$("rights").onchange = (e) => { $("checkout").disabled = !e.target.checked; };

function orderId() {
  const a = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789", r = crypto.getRandomValues(new Uint8Array(8));
  return "PC-" + Array.from(r, (v) => a[v % a.length]).join("");
}

function download(name, data, type) {
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([data], { type })), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

$("checkout").onclick = () => {
  if (!$("rights").checked) return;
  const { photo, auto, flip, pick, points, cur } = d;
  const id = orderId();
  const order = {
    orderId: id,
    colour: colour(),
    date: new Date().toISOString(),
    photo: photo.toDataURL("image/png"),          // lossless: re-running the pipeline gives the same line
    orientation: { mirrored: auto.mirrored, flippedByCustomer: flip },
    front: { top: auto.top, x: auto.front },       // raw front curve, image px, one x per row from `top`
    landmarks: { nose: auto.top + auto.nose, neck: auto.top + auto.neck },
    axisX: auto.axisX,                             // the axis, image px
    autoCurve: auto.curve,                         // automatic line incl. crown, image px, neck -> top
    pick,                                          // background colours the customer tapped, or null
    points,                                        // the customer's dots {x, y}, image px, neck -> top
    curve: cur.curve,                              // the curve through the dots: the line the customer approved
    settings: SETTINGS,
    outline: cur.outline,                          // [radius, height] mm, bottom -> crown: revolve = STL
    rightsConfirmed: true,
  };
  download(`${id}.json`, JSON.stringify(order), "application/json");
  download(`${id}.stl`, outlineToSTL(cur.outline), "model/stl");
  $("done").textContent = S.done(id);
};
