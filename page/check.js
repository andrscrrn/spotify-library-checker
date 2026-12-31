// Second step: the music folder, and the check that looks for its music on Spotify

import { byId, count, create, request } from "./dom.js";
import { getAlbumName } from "./library.js";
import { refresh, state } from "./steps.js";

const NAME = document.title;

// The folder

let folders = null; // The ones that the user can choose, with what is inside
let chosen = null;

function createFolder(content) {
  const { folder, name, artists, albums, names, hasSongs } = content;
  const more = artists > names.length ? ", …" : "";
  const input = create("input", {
    type: "radio",
    name: "folder",
    checked: folder === chosen.folder,
    onchange() {
      chosen = content;
      updateStart();
    },
  });
  return create(
    "label",
    { className: "folder" },
    input,
    create("b", { textContent: name }),
    create("small", {
      textContent: `${count(artists, "artist")} and ${count(albums, "album")}`,
    }),
    names.length > 0 && create("small", { textContent: names.join(", ") + more }),
    !hasSongs &&
      create("small", {
        className: "error",
        textContent:
          artists > 0
            ? "There are no songs in its artist folders"
            : "It needs a folder for each artist",
      })
  );
}

function updateFolders() {
  byId("folders").replaceChildren(...folders.map(createFolder));
  updateStart();
}

// Without folders inside there is nothing to check
function updateStart() {
  byId("start").disabled = !chosen?.artists;
}

// Add a folder that the user chose, and also the one that has the artists if it is another
function addFolder({ suggestion, ...content }) {
  const added = [suggestion, content].filter(Boolean);
  const isNew = ({ folder }) => added.every((other) => other.folder !== folder);
  folders = [...added, ...(folders ?? []).filter(isNew)];
  [chosen] = added;
  byId("folder-note").textContent = suggestion
    ? `The artists seem to be in ${suggestion.name}`
    : "";
  updateFolders();
}

// Do something that can fail, with the button that starts it disabled
async function run(button, label, task) {
  const { textContent } = button;
  button.disabled = true;
  button.textContent = label;
  byId("choose-error").textContent = "";
  try {
    await task();
  } catch ({ message }) {
    byId("choose-error").textContent = message;
  }
  button.disabled = false;
  button.textContent = textContent;
}

byId("browse").addEventListener("click", ({ currentTarget }) =>
  run(currentTarget, "Choose it in the window…", async () => {
    const content = await request("/dialog", { method: "POST" });
    // The user can close the window without choosing
    if (content) addFolder(content);
  })
);

const look = () =>
  run(byId("look"), "Looking inside…", async () => {
    const body = { path: byId("path").value };
    addFolder(await request("/folder", { method: "POST", body }));
    byId("path").value = "";
  });
byId("look").addEventListener("click", look);
byId("path").addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  // It would start the check of another folder
  event.preventDefault();
  look();
});

async function showFolders() {
  const { lastCheck, listsFolder } = state;
  byId("lists-folder").textContent = listsFolder;
  byId("choose-title").textContent = lastCheck
    ? "Check again, or another folder"
    : "Choose your music folder";
  byId("start-note").textContent = lastCheck
    ? "It replaces the last check. What you decided stays."
    : "";

  if (!folders) byId("folder-note").textContent = "Looking for your music…";
  const found = await request("/folders");
  // The user can choose another one in the meantime
  if (!folders) {
    byId("folder-note").textContent =
      found.length > 0 ? "" : "It is not in any of the usual places.";
  }
  // What is inside can change too, for example if some of it went to the trash
  const byFolder = new Map(
    [...(folders ?? []), ...found].map((content) => [content.folder, content])
  );
  folders = [...byFolder.values()];
  chosen = byFolder.get(chosen?.folder) ?? folders[0];
  updateFolders();
}

// The last check

function describeDate({ name, date }) {
  const time = new Date(date).toLocaleString("en", {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return name ? `${name}, ${time}` : time;
}

// Show what the last check found, or how it ended if the user just saw it
function showLastCheck(result) {
  const { lastCheck } = state;
  byId("last-check").hidden = !lastCheck && !result;
  if (byId("last-check").hidden) return;

  const { hasAlbums = false, left = 0, isMissing, summary = "" } = lastCheck ?? {};
  byId("last-title").textContent = result
    ? describeResult(result)
    : describeDate(lastCheck);
  // If it found nothing, there is still what the one before found
  const isOlder = lastCheck && result && !result.isSaved;
  byId("last-summary").textContent = isOlder
    ? `You still have the last check: ${describeDate(lastCheck)}. ${summary}`
    : summary;
  byId("last-review").hidden = !hasAlbums;
  byId("continue").hidden = left === 0;
  byId("continue").textContent = `Go on with the ${count(left, "artist")} left`;

  byId("missing").hidden = !lastCheck || isMissing;
  byId("missing").open = false;
}

const createLine = (label, details) =>
  create("span", {}, label, details && create("small", { textContent: details }));

// What stays, because Spotify lacks some of the songs of each album, or all
async function showMissing() {
  byId("missing-log").replaceChildren();
  byId("missing-note").textContent = "Looking in your folder…";
  try {
    const albums = await request("/missing");
    byId("missing-note").textContent = describeNote(albums.length > 0);
    const artists = Map.groupBy(albums, ({ artist }) => artist);
    for (const [artist, albums] of artists) {
      byId("missing-log").append(
        create("li", { className: "artist" }, createLine(artist ?? "Next to the artists")),
        ...albums.map((album) => create("li", {}, createLine(...describeMissing(album))))
      );
    }
  } catch ({ message }) {
    byId("missing-note").textContent = message;
  }
}

function describeNote(hasMissing) {
  if (hasMissing) return "It did not find these songs there, so they always stay.";
  // The check can have stopped before the end
  return state.lastCheck.left > 0
    ? "It has all the songs that it looked for until now."
    : "It has all your songs.";
}

function describeMissing({ name, size, missing, isSkipped }) {
  const album = getAlbumName({ name });
  const names = missing.join(", ");
  if (isSkipped) return [album, `It only looks for the ones inside an album: ${names}`];
  if (missing.length === size) return [album, `All its songs (${size})`];
  return [album, `${missing.length} of ${count(size, "song")}: ${names}`];
}

byId("missing").addEventListener("toggle", () => {
  if (byId("missing").open) showMissing();
});

// The check that runs

let next = 0; // The first event that the page does not have yet
let first = null; // The first artist, which is not 1 if it goes on with another check
let current = null; // The last artist
let counts = null;
let isFollowing = false;

const ICONS = { found: "✓", missing: "✗", error: "!" };

function addEvent(event) {
  const { type, details, message } = event;
  if (type === "artist") {
    first ??= event.number;
    current = event;
  } else {
    counts[type]++;
  }
  byId("check-log").append(
    create(
      "li",
      { className: type },
      ICONS[type] && create("span", { textContent: ICONS[type] }),
      createLine(message ?? getAlbumName(event), details)
    )
  );
}

function describeTimeLeft(seconds) {
  const done = current.number - first;
  // With the first ones it is only a guess
  if (done < 3) return null;
  const minutes = ((seconds / done) * (current.total - current.number + 1)) / 60;
  if (minutes < 1) return "less than a minute left";
  if (minutes < 60) return `about ${count(Math.round(minutes), "minute")} left`;
  return `about ${(minutes / 60).toFixed(1)} hours left`;
}

function describeResult({ isStopped, isSaved, error }) {
  if (isStopped) {
    return isSaved
      ? "You stopped it. This is what it found until then."
      : "You stopped it before it found anything.";
  }
  if (!isSaved) return ["It could not check anything.", error].filter(Boolean).join(" ");
  if (error) return `It could not go on. ${error}`;
  if (counts.error > 0) return "It ended, but it could not check everything.";
  return "It is ready.";
}

function showProgress({ folder, seconds, events, isRunning, ...progress }) {
  const log = byId("check-log");
  if (next === 0) {
    log.replaceChildren();
    first = null;
    current = null;
    counts = { found: 0, missing: 0, error: 0 };
  }
  // Follow the last ones, unless the user is looking at the others
  const isAtEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  events.forEach(addEvent);
  next = progress.next;
  if (isAtEnd) log.scrollTop = log.scrollHeight;

  const { number = 1, total, name } = current ?? {};
  byId("check-title").textContent = `Checking ${folder}`;
  Object.assign(byId("check-progress"), { max: total ?? 1, value: number - 1 });
  byId("check-status").textContent = current
    ? [`${number} of ${count(total, "artist")}`, name, describeTimeLeft(seconds)]
        .filter(Boolean)
        .join(" · ")
    : "Looking for the artists…";
  byId("check-counts").textContent = [
    `✓ ${counts.found} complete on Spotify`,
    `✗ ${counts.missing} not complete`,
    counts.error > 0 && `! ${count(counts.error, "problem")}`,
  ]
    .filter(Boolean)
    .join("   ");
  document.title = isRunning && total ? `${number}/${total} · ${NAME}` : NAME;

  byId("check-details").hidden = !isRunning && next === 0;
}

function setRunning(isRunning) {
  byId("running").hidden = !isRunning;
  for (const id of ["last-check", "missing", "choose"]) byId(id).hidden = isRunning;
}

// Show the check until it ends, also after leaving this step
async function follow(progress) {
  if (isFollowing) return;
  isFollowing = true;
  setRunning(true);
  try {
    showProgress(progress);
    while (progress.isRunning) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      progress = await request(`/check?after=${next}`);
      showProgress(progress);
    }
    await refresh();
    // From here on the user can start another one, also while it looks in the folders
    isFollowing = false;
    setRunning(false);
    showLastCheck(progress.result);
    await showFolders();
  } catch ({ message }) {
    // The program stopped
    isFollowing = false;
    byId("check-status").textContent = message;
  }
}

async function start(body) {
  const progress = await request("/check", { method: "POST", body });
  next = 0;
  byId("check").scrollTop = 0;
  follow(progress);
}

byId("choose").addEventListener("submit", (event) => {
  event.preventDefault();
  run(byId("start"), "Starting…", () => start({ folder: chosen.folder }));
});
byId("continue").addEventListener("click", ({ currentTarget }) =>
  run(currentTarget, "Starting…", () => start({ isContinuing: true }))
);
byId("stop").addEventListener("click", async ({ currentTarget }) => {
  currentTarget.disabled = true;
  // What it was doing ends, and then `follow` gets the rest
  await request("/check", { method: "DELETE" }).catch(() => {});
  currentTarget.disabled = false;
});

export async function showCheck() {
  if (isFollowing) return;
  if (state.isChecking) {
    follow(await request("/check?after=0"));
    return;
  }
  showLastCheck();
  await showFolders();
}
