// The albums that the check found on Spotify, and what the user decides about them. The
// last two steps show it.

import { byId, count, create, formatSize, request } from "./dom.js";
import { setUndecided } from "./steps.js";

export let artists = [];
const listeners = [];

// Do something each time that the albums or the decisions change
export function onChange(listener) {
  listeners.push(listener);
}

function update() {
  setUndecided(countDecided(getAlbums(), null));
  for (const listener of listeners) listener();
}

export function setArtists(all) {
  artists = all;
  update();
}

export async function loadArtists() {
  setArtists(await request("/artists"));
}

export const getAlbums = () => artists.flatMap(({ albums }) => albums);

// An artist can have only songs
export const getAlbumName = ({ name }) => name ?? "Songs without an album";

// Get what the user decides about: a whole album, or each one of its songs if Spotify
// lacks others
export function getChoices(albums) {
  return albums.flatMap((album) => (album.isComplete ? album : album.songs));
}

export function countDecided(albums, decision) {
  const choices = getChoices(albums);
  return choices.filter((choice) => choice.decision === decision).length;
}

// Say how many there are of each kind, such as "1 album and 3 songs"
export function describeChoices(choices) {
  const albums = choices.filter(({ songs }) => songs).length;
  const songs = choices.length - albums;
  return [albums > 0 && count(albums, "album"), songs > 0 && count(songs, "song")]
    .filter(Boolean)
    .join(" and ");
}

// Get how much space some albums and songs take
export function describeSize(choices) {
  const sizes = choices.flatMap(({ songs, size }) =>
    songs ? songs.map(({ size }) => size) : size
  );
  return formatSize(sizes.reduce((total, size) => total + size, 0));
}

// The cover of an album, or a note if it has none
export function createCover({ id }) {
  const image = create("img", {
    loading: "lazy",
    alt: "",
    src: `/covers/${id}`,
    onerror: () => image.remove(),
  });
  return create("span", { className: "cover" }, image);
}

let lastDecision = Promise.resolve();

// Decide the same about some albums or songs. The same decision again undoes it. They are
// saved one at a time, so that the last one that the user takes is the one that stays.
export function decide(choices, decision) {
  const save = () => saveDecision(choices, decision);
  lastDecision = lastDecision.then(save, save);
  return lastDecision;
}

async function saveDecision(choices, decision) {
  const isUndone = choices.every((choice) => choice.decision === decision);
  const body = {
    ids: choices.map(({ id }) => id),
    decision: isUndone ? null : decision,
  };
  let error = "";
  try {
    await request("/decisions", { method: "PUT", body });
    for (const choice of choices) choice.decision = body.decision;
  } catch ({ message }) {
    error = `Not saved. ${message}`;
  }

  for (const element of document.querySelectorAll(".decision")) {
    if (element.choices.some((choice) => choices.includes(choice))) {
      element.update(error);
    }
  }
  update();
}

// Buttons to decide about an album or a song, or about all the songs of an album
export function createDecision(name, ...choices) {
  const labels =
    choices.length === 1
      ? { keep: "Keep", delete: "Can be deleted" }
      : { keep: "Keep all", delete: "All can be deleted" };
  const buttons = Object.entries(labels).map(([decision, textContent]) =>
    create("button", {
      type: "button",
      className: decision,
      textContent,
      onclick: () => decide(choices, decision),
    })
  );
  const problem = create("p", { className: "error", role: "alert" });
  const element = create(
    "div",
    { className: "decision" },
    problem,
    create("div", { role: "group", ariaLabel: `Decision about ${name}` }, ...buttons)
  );

  element.choices = choices;
  element.update = (error = "") => {
    problem.textContent = error;
    for (const button of buttons) {
      const isPressed = choices.every(({ decision }) => decision === button.className);
      button.ariaPressed = String(isPressed);
    }
  };
  element.update();
  return element;
}

byId("search").addEventListener("input", update);
byId("filter").addEventListener("change", update);
