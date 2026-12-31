// The steps of the page: which ones are ready, and where the user is

import { byId, request } from "./dom.js";

// What the program knows: if it has credentials, and what the last check found
export let state = null;

export async function refresh() {
  state = await request("/state");
  update();
}

export function isReady(step) {
  const { isConnected, lastCheck } = state;
  const steps = {
    connect: true,
    check: isConnected,
    review: isConnected && Boolean(lastCheck?.hasAlbums),
    trash: isConnected && Boolean(lastCheck?.hasAlbums),
  };
  return steps[step] ?? false;
}

function isDone(step) {
  const { isConnected, lastCheck } = state;
  const steps = {
    connect: isConnected,
    check: isReady("review"),
    review: isReady("review") && lastCheck.undecided === 0,
  };
  return steps[step] ?? false;
}

// Get the step where the user has something to do
export function getNextStep() {
  if (!state.isConnected) return "connect";
  return state.isChecking || !isReady("review") ? "check" : "review";
}

function update() {
  for (const link of byId("steps").querySelectorAll("a")) {
    const { step } = link.dataset;
    if (isReady(step)) link.href = `#/${step}`;
    else link.removeAttribute("href");
    link.classList.toggle("done", isDone(step));
    link.ariaCurrent = document.body.dataset.step === step ? "step" : null;
  }
}

export function setStep(step) {
  document.body.dataset.step = step;
  for (const main of document.querySelectorAll("main")) {
    main.hidden = main.id !== step;
  }
  if (state) update();
}

export function setUndecided(size) {
  state.lastCheck.undecided = size;
  update();
}

// Go to a place of the page, also if it is there already
export function go(hash) {
  if (location.hash === hash) dispatchEvent(new Event("hashchange"));
  else location.hash = hash;
}
