// The page: start -> edit -> order. Each screen has its module (edit.js, preview.js, order.js);
// this file only fills in the text and moves between them. Geometry: geometry.js, text: strings.js.
import { S } from "./strings.js";
import { loadPhoto, startEditing, design, restore, edits } from "./edit.js";
import { setColour } from "./preview.js";
import { openOrder, takeDraft } from "./order.js";
import { track } from "./track.js";

const $ = (id) => document.getElementById(id);

for (const el of document.querySelectorAll("[data-s]")) el.textContent = el.dataset.s.split(".").reduce((o, k) => o[k], S);
const h = (tag, text, ...kids) => { const e = document.createElement(tag); e.textContent = text; e.append(...kids); return e; };
$("colours").append(...S.colours.map(([id, name], i) => { // native radios: arrow keys and screen readers for free
  const r = h("input", ""), sw = h("i", "");
  Object.assign(r, { type: "radio", name: "colour", value: id, checked: !i });
  sw.dataset.c = id;
  return h("label", "", r, sw, h("span", name));
}));
$("colours").onchange = (e) => { setColour(e.target.value); $("marbleNote").hidden = e.target.value !== "marble"; };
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
    track("photo_picked");
    show("edit");
    startEditing();
  } catch (err) {
    console.error(err);
    status(S.noHead, true);
  }
});

for (const b of document.querySelectorAll("[data-change]")) b.onclick = () => { show("start"); $("file").click(); };
$("next").onclick = () => {
  if (edits) track("line_edited", { count: edits }); // once, on leaving the edit screen (flip and reset are not counted)
  openOrder(design());
  show("order");
};
$("back").onclick = () => show("edit");

// Cancel on the payment page lands on ?cancelled: back to the order screen with the same design
takeDraft().then(async (draft) => {
  if (!draft || !new URLSearchParams(location.search).has("cancelled")) return;
  history.replaceState(null, "", location.pathname);
  try {
    show("edit");
    await restore(draft.photo, draft);
    const tick = (el) => { if (el) { el.checked = true; el.dispatchEvent(new Event("change", { bubbles: true })); } };
    tick(document.querySelector(`input[name="colour"][value="${draft.colour}"]`));
    tick($("rights")); // they confirmed it before paying
    $("next").onclick();
  } catch (err) {
    console.error(err);
    show("start");
  }
});
