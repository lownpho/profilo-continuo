// The page: start -> edit -> order. Each screen has its module (edit.js, preview.js, order.js);
// this file only fills in the text and moves between them. Geometry: geometry.js, text: strings.js.
import { S } from "./strings.js";
import { loadPhoto, startEditing, design } from "./edit.js";
import { openOrder } from "./order.js";

const $ = (id) => document.getElementById(id);

for (const el of document.querySelectorAll("[data-s]")) el.textContent = el.dataset.s.split(".").reduce((o, k) => o[k], S);
const h = (tag, text, ...kids) => { const e = document.createElement(tag); e.textContent = text; e.append(...kids); return e; };
$("how").append(...S.how.map((t) => h("li", t)));
$("prints").append(...S.prints.map((t) => h("figure", "", h("div", S.printsPlaceholder), h("figcaption", t))));
$("faq").append(...S.faq.map(([q, a]) => h("details", "", h("summary", q), h("p", a))));

function show(name) { // the 3D stage moves between the edit and order screens
  for (const s of ["start", "edit", "order"]) $(s).hidden = s !== name;
  $("stage").hidden = name === "start";
  if (name !== "start") $(name + "Stage").append($("stage"));
  scrollTo(0, 0);
}

const status = (text, err = false) => { $("status").textContent = text; $("status").className = "status" + (err ? " err" : ""); };
const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

$("file").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = ""; // the same file can be picked again after "Change photo"
  if (!file) return;
  status(S.working);
  await frame();
  try {
    await loadPhoto(file);
    status("");
    show("edit");
    startEditing();
  } catch (err) {
    console.error(err);
    status(S.noHead, true);
  }
});

for (const b of document.querySelectorAll("[data-change]")) b.onclick = () => { show("start"); $("file").click(); };
$("next").onclick = () => { openOrder(design()); show("order"); };
$("back").onclick = () => show("edit");
