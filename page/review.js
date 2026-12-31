// Third step: the albums of each artist, to listen to each song next to the one on
// Spotify, and to decide if it can be deleted

import { byId, count, create, formatLength, request } from "./dom.js";
import {
  artists,
  countDecided,
  createCover,
  createDecision,
  decide,
  describeSize,
  getAlbumName,
  getAlbums,
  getChoices,
  onChange,
} from "./library.js";
import { getLastPlayed, getPlaying, isPlaying, pause, toggle } from "./players.js";
import { go } from "./steps.js";

let current = null; // The artist that is open
let position = -1; // Place of the last album that was opened, among all of them
let rows = new Map(); // The songs that are open, by the id of each one
let selected = null; // The song that the keys act on

// Change something that the user was waiting for. If it does not need the same place as
// before, what is below moves, and the user can be about to click on something there. So
// for a moment nothing takes a click, because it would be on something else.
let timer;
function changeLater(element, change) {
  const { offsetHeight } = element;
  change();
  if (element.offsetHeight === offsetHeight) return;
  byId("review").classList.add("moved");
  clearTimeout(timer);
  timer = setTimeout(() => byId("review").classList.remove("moved"), 500);
}

// Songs

// Button to play one of the two versions of a song
function createVersion(song, version, { title, details, seconds, difference }) {
  const length = formatLength(seconds);
  const player = version === "local" ? "your file" : "on Spotify";
  const button = create(
    "button",
    {
      type: "button",
      className: `version ${version}`,
      ariaLabel: `Play ${player}: ${title}, ${details}, ${length}`,
      ariaPressed: String(isPlaying(song.id, version)),
      onclick() {
        select(song.id);
        toggle(song, version);
      },
    },
    create(
      "span",
      {},
      create("b", { textContent: title }),
      create("small", { textContent: details })
    ),
    create(
      "span",
      { className: "length" },
      length,
      difference && create("small", { textContent: difference })
    )
  );
  Object.assign(button.dataset, { song: song.id, version });
  return button;
}

function describeDifference(seconds) {
  if (!(Math.abs(seconds) >= 1)) return "";
  return `${Math.abs(seconds).toFixed(1)} s ${seconds > 0 ? "longer" : "shorter"}`;
}

// What goes in the place of the version on Spotify if there is none
function createNote(textContent) {
  return create("div", { className: "version missing" }, create("span", { textContent }));
}

function createVersions(song) {
  const { name, artist, seconds, track } = song;
  const yours = createVersion(song, "local", {
    title: name,
    details: artist ?? "The file does not say its artist",
    seconds,
  });
  if (!track) return [yours, createNote("Not found on Spotify")];

  const album = track.year ? `${track.album} (${track.year})` : track.album;
  const theirs = createVersion(song, "spotify", {
    title: track.title,
    details: `${track.artist} · ${album}`,
    seconds: track.seconds,
    difference: describeDifference(track.seconds - seconds),
  });
  return [yours, create("div", { className: "match" }, theirs, ...createSave(song))];
}

// Button to add a song to the library of the user on Spotify, or to take it out
function createSave({ id, track }) {
  const error = create("p", { className: "error", role: "alert" });
  const button = create("button", { type: "button", onclick: save });

  async function save() {
    const isSaved = !track.isSaved;
    error.textContent = "";
    button.ariaBusy = "true";
    try {
      const body = { isSaved };
      const { login } = await request(`/songs/${id}`, { method: "PUT", body });
      // The first time the user has to give permission there, and then it comes back
      if (login) location.assign(login);
      else track.isSaved = isSaved;
    } catch ({ message }) {
      changeLater(button.closest(".song"), () => {
        error.textContent = `Not saved. ${message}`;
      });
    }
    update();
  }

  function update() {
    const { isSaved, title } = track;
    button.className = isSaved ? "save saved" : "save";
    button.textContent = isSaved ? "In your library" : "Add to library";
    button.ariaLabel = `${button.textContent}: ${title}`;
    button.title = `${isSaved ? "Take it out of" : "Add it to"} your library on Spotify`;
    button.ariaBusy = "false";
  }

  update();
  return [button, error];
}

// Row of a song. The user decides about it if Spotify lacks others of its album.
function createSong(song, album) {
  const choice = album.isComplete
    ? album
    : album.songs.find(({ id }) => id === song.id);
  const row = create(
    "div",
    { className: "song" },
    ...createVersions(song),
    !album.isComplete && createDecision(song.name, choice)
  );
  row.dataset.song = song.id;
  rows.set(song.id, { row, song, choice });
  // The user closed the album, and opened it again
  if (song.id === selected?.song.id) select(song.id);
  return row;
}

// The same row until Spotify answers. It has the same size, unless a name is very long,
// so that the buttons below do not move when the user is about to click on one.
function createLoading(song, album) {
  const { name } = song;
  return create(
    "div",
    { className: "song", inert: true },
    create("div", { className: "version local" }, create("b", { textContent: name })),
    createNote("Looking on Spotify…"),
    !album.isComplete && createDecision(name, song)
  );
}

function showRows(section, songs, { missing }) {
  section.replaceChildren(
    create(
      "div",
      { className: "columns" },
      create("span", { textContent: "Your file" }),
      create("span", { textContent: "On Spotify" })
    ),
    ...songs
  );
  if (missing.length > 0) {
    const names = missing.join(", ");
    const textContent = `The check did not find these on Spotify, so they stay: ${names}`;
    section.append(create("p", { className: "message", textContent }));
  }
}

async function showSongs(album, section) {
  const { id, songs } = album;
  const showFound = () =>
    showRows(section, album.found.map((song) => createSong(song, album)), album);
  if (album.found) {
    showFound();
    return;
  }

  showRows(section, songs.map((song) => createLoading(song, album)), album);
  try {
    const found = await request(`/albums/${id}`);
    album.found = found.map((song) => ({ ...song, album }));
  } catch (error) {
    const retry = create("button", {
      type: "button",
      textContent: "Try again",
      onclick: () => showSongs(album, section),
    });
    const message = create("p", { className: "message" }, error.message, retry);
    changeLater(section, () => section.replaceChildren(message));
    return;
  }
  changeLater(section, showFound);
}

// Albums

function createAlbum(album, isOpen) {
  const { id, isComplete, songs, missing } = album;
  const name = getAlbumName(album);
  const section = create("div", { className: "songs", hidden: true });
  const size = count(songs.length + missing.length, "song");
  const details = isComplete
    ? [size, describeSize([album])]
    : [`${songs.length} of ${size} on Spotify`];
  const title = create(
    "button",
    { type: "button", ariaExpanded: "false", onclick: toggleSongs },
    createCover(album),
    create(
      "span",
      {},
      name,
      create("small", { textContent: details.join(" · ") })
    )
  );
  // How many of its songs the user has not decided about
  album.status = create("span", { className: "status" });

  function toggleSongs() {
    section.hidden = !section.hidden;
    title.ariaExpanded = String(!section.hidden);
    if (section.hidden) return;
    position = getAlbums().indexOf(album);
    showSongs(album, section);
  }
  if (isOpen) toggleSongs();

  return create(
    "section",
    { className: isComplete ? "album" : "album partial", id: `album-${id}` },
    create(
      "header",
      {},
      create("h3", {}, title),
      !isComplete && album.status,
      (isComplete || songs.length > 1) && createDecision(name, ...getChoices([album]))
    ),
    section
  );
}

// The address of an artist, and maybe of one of its albums. The names are encoded, so none
// of them is like the one of a step.
export function getAddress(artist, album) {
  const parts = [encodeURIComponent(artist.name), album?.id];
  return `#${parts.filter(Boolean).join("/")}`;
}

function showArtist(artist, album) {
  current = artist;
  rows = new Map();
  selected = null;

  // Looking for the songs takes a while, so do not open many albums at once
  const found = getFound(artist);
  const open = album || found.length > 3 ? [album] : found;
  position = getAlbums().indexOf(artist.albums[0]) - 1;

  byId("review").replaceChildren(
    create("h2", { textContent: artist.name }),
    ...artist.albums.map((album) => createAlbum(album, open.includes(album)))
  );
  byId("review").scrollTop = 0;
  const first = album ?? open[0];
  if (artist.albums.indexOf(first) > 0) byId(`album-${first.id}`).scrollIntoView();
  updateArtists();
  artist.button.scrollIntoView({ block: "nearest" });
}

// Get the next album with something to decide: after the last one that was opened to the
// end, and then from the start
function getNext() {
  const albums = getAlbums();
  const all = [...albums.slice(position + 1), ...albums.slice(0, position + 1)];
  const album = all.find((album) => countDecided([album], null) > 0);
  const artist = artists.find(({ albums }) => albums.includes(album));
  return album && { artist, album };
}

function showNext() {
  const next = getNext();
  if (!next) return;
  byId("search").value = "";
  if (getFilter() !== "undecided") byId("filter").querySelector("input").click();
  go(getAddress(next.artist, next.album));
}

export function showReview(hash) {
  const [name, id] = hash.startsWith("#/") ? [] : hash.slice(1).split("/");
  let artist = artists.find((artist) => encodeURIComponent(artist.name) === name);
  if (!artist) {
    artist = artists.find((artist) => artist.name === current?.name);
    artist ??= getNext()?.artist ?? artists[0];
    history.replaceState(null, "", getAddress(artist));
  }
  showArtist(artist, artist.albums.find((album) => album.id === id));
}

// List of artists

// Without case or accents
function simplify(text) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

const getFilter = () => byId("filter").querySelector(":checked").value;

// Get the albums of an artist that have what the user looks for
function getFound({ name, albums }) {
  const search = simplify(byId("search").value.trim());
  const filter = getFilter();
  const has = (text) => simplify(text).includes(search);
  const isFound = ({ name: album, songs }) =>
    has(name) || has(album ?? "") || songs.some(({ name }) => has(name));
  const isShown = (album) =>
    filter === "all" ||
    getChoices([album]).some(({ decision }) => (decision ?? "undecided") === filter);
  return albums.filter((album) => isShown(album) && isFound(album));
}

function describeStatus(albums) {
  const left = countDecided(albums, null);
  if (left > 0) return `${left} left`;
  if (countDecided(albums, "keep") === 0) return "Delete";
  return countDecided(albums, "delete") === 0 ? "Keep" : "Decided";
}

function createArtist(artist) {
  artist.status = create("span", { className: "status" });
  artist.button = create(
    "a",
    { href: getAddress(artist) },
    create("span", { textContent: artist.name }),
    artist.status
  );
  return create("li", {}, artist.button);
}

// Update the list of artists, and how much is left
export function updateArtists() {
  if (artists[0]?.button?.parentElement !== byId("artists").firstElementChild) {
    byId("artists").replaceChildren(...artists.map(createArtist));
  }
  const isOpen = document.body.dataset.step === "review";
  for (const artist of artists) {
    const isCurrent = isOpen && artist === current;
    // It does not disappear when the user decides about its last album
    artist.button.parentElement.hidden = !isCurrent && getFound(artist).length === 0;
    artist.button.ariaCurrent = isCurrent ? "true" : null;
    artist.status.textContent = describeStatus(artist.albums);
  }
  for (const album of current?.albums ?? []) {
    album.status.textContent = describeStatus([album]);
  }
  byId("nothing").hidden =
    artists.length === 0 || artists.some((artist) => getFound(artist).length > 0);

  const albums = getAlbums();
  const total = getChoices(albums).length;
  const left = countDecided(albums, null);
  Object.assign(byId("decided"), { max: total || 1, value: total - left });
  byId("progress").textContent = [
    left > 0 ? `${left} to decide` : "All decided",
    `${countDecided(albums, "delete")} to delete`,
    `${countDecided(albums, "keep")} to keep`,
  ].join(" · ");
  byId("next").disabled = left === 0;
}

onChange(updateArtists);
byId("next").addEventListener("click", showNext);

// Keys

function select(id) {
  selected = rows.get(id);
  for (const { row } of rows.values()) row.ariaCurrent = null;
  selected.row.ariaCurrent = "true";
}

// Go to the next song of the ones that are open, or to the last one. If a song sounds, the
// new one does too.
function move(step) {
  const open = ".songs:not([hidden]) .song:not([inert])";
  const songs = [...byId("review").querySelectorAll(open)];
  const place = songs.indexOf(selected?.row);
  const row = selected ? songs[place + step] : songs[0];
  if (!row) return;
  select(row.dataset.song);
  row.scrollIntoView({ block: "nearest" });

  const version = getPlaying();
  if (version === "spotify" && !selected.song.track) pause();
  else if (version) toggle(selected.song, version);
}

function play(version) {
  if (!selected) move(1);
  if (!selected) return;
  const { song } = selected;
  version ??= getLastPlayed(song.id) ?? "local";
  if (version === "local" || song.track) toggle(song, version);
}

// Only about a song that the user can see
function decideSelected(decision) {
  if (!selected || selected.row.closest("[hidden]")) return;
  selected.row.scrollIntoView({ block: "nearest" });
  decide([selected.choice], decision);
}

const KEYS = {
  " ": () => play(),
  1: () => play("local"),
  2: () => play("spotify"),
  ArrowUp: () => move(-1),
  ArrowDown: () => move(1),
  k: () => decideSelected("keep"),
  d: () => decideSelected("delete"),
  n: showNext,
  "?": () => byId("keys").showModal(),
};

document.addEventListener("keydown", (event) => {
  const { key, target } = event;
  const action = KEYS[key.length === 1 ? key.toLowerCase() : key];
  if (!action || event.metaKey || event.ctrlKey || event.altKey) return;
  if (document.body.dataset.step !== "review" || target.closest("dialog")) return;
  // The user is writing, or uses the keys of a button or a player
  if (target.matches('input:not([type="radio"])')) return;
  if (key === " " && target.closest("a, button, input, audio")) return;
  if (key.startsWith("Arrow") && target.closest("input, audio")) return;
  event.preventDefault();
  action();
});

// After a click the space bar would press the same button again, and undo a decision
document.addEventListener("click", ({ detail, target }) => {
  if (detail > 0) target.closest("button, a")?.blur();
});

byId("show-keys").addEventListener("click", KEYS["?"]);
