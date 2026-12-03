// All customer-facing text. Translating the site = translating this object.
export const PRICE = 29; // EUR per head, shipping included: the one place the price is set (the Worker charges it too)
export const S = {
  title: "Profilo Continuo",
  heroTitle: "Your head, revolved.",
  heroLead: "Choose one side photo. Turn your profile once around an axis.",
  heroText: "We print it for you: a solid head on a flared base, your face from every side.",
  heroEnd: "Your continuous profile.",
  made: "15 cm of head on a flared base, 3D-printed in PLA.",
  guideTitle: "How to take the photo",
  guide: [
    "Side-on. Nose pointing at the edge of the frame.",
    "Plain wall or bright window behind you.",
    "Ask someone to take it for you, phone at your head height. Head and neck only.",
  ],
  pick: "Take or choose a photo",
  private: "Your photo never leaves your phone.",
  working: "Reading your profile…",
  noHead: "We couldn't open that photo. Try another one.",

  editTitle: "Trace your face.",
  editHint: "Looks right? Pick a colour and check out.",
  fixHint: "If not, fix the line:",
  gestures: [["Drag", "a dot onto the edge of your head."], ["Tap", "the line to add a dot, a dot to remove it."], ["Pinch", "to zoom. Drag the photo to move it."]], // [verb, rest]
  bgHint: "Tap the background right next to your face.",
  background: "Wall",
  fitAll: "Photo",
  fitHead: "Head",
  tolerance: "Background tolerance: slide right if the line sits outside your face, left if it cuts into it.",
  undo: "Undo",
  reset: "Reset",
  flip: "Flip",
  previewHint: "Drag to turn and tilt.",
  noWebgl: "This browser can't show the 3D preview. The red line you approved is still what gets printed. To see it in 3D, open this page in another browser or on another device.",
  changePhoto: "Change photo",
  warnTitle: "This photo looks unreliable.",
  noLine: "We couldn't find your profile. Tap Wall (the dropper), then tap the wall beside your face.",
  warn: {
    background: "The background behind your face isn't plain.",
    nose: "We couldn't find a clear nose.",
    jumps: "The outline has odd spikes.",
    frame: "Your head touches the edge of the photo, or your shoulders are in it.",
  },
  warnFix: "How to fix it",
  warnAdvice: "Tap Wall (the dropper), then the wall beside your face (tap again for any other colour behind you). Or retake it side-on against a plain wall or a bright window, phone at head height.",

  rights: "By downloading you confirm the photo is of you, or you have the permission of the person shown (their parent or guardian if they're under 18), and it isn't a public figure.",
  colourTitle: "Colour",
  colours: [["black", "Machine black"], ["white", "Electric white"], ["marble", "Simultaneous marble"], ["red", "Velocity red"]], // [id, name]: the id travels with the order
  marbleNote: "Real marble filament is random: every head is unique.",
  checkout: "Download STL",
  toPayment: "Taking you to the payment page…",
  full: "Today's slots are full, back tomorrow.",
  checkoutFailed: "We couldn't start the checkout. Please try again.",
  tooBig: "This head is too big for our printer. Bring the dots closer to your face.",

  printsTitle: "Printed heads",
  printsPlaceholder: "Photo to come",
};
