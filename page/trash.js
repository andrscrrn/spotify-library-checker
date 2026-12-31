// Last step: what the user marked, to move it to the trash

import { byId, count, create, request } from "./dom.js";
import {
  artists,
  createCover,
  createDecision,
  describeChoices,
  describeSize,
  getAlbumName,
  getAlbums,
  getChoices,
  onChange,
  setArtists,
} from "./library.js";
import { unload } from "./players.js";
import { getAddress, updateArtists } from "./review.js";
import { refresh } from "./steps.js";

// Get what the user marked to delete, each one with its artist and its album
function getMarked() {
  return artists.flatMap((artist) =>
    artist.albums.flatMap((album) =>
      getChoices([album])
        .filter(({ decision }) => decision === "delete")
        .map((choice) => ({ artist, album, choice }))
    )
  );
}

// An album or a song of the list, which can still change its decision
function createMarked({ artist, album, choice }, error) {
  const isAlbum = choice === album;
  const name = isAlbum ? getAlbumName(album) : choice.name;
  const details = isAlbum
    ? [count(album.songs.length, "song"), describeSize([album])]
    : ["Song", album.name, describeSize([choice])];
  const title = create(
    "a",
    { href: getAddress(artist, album), title: "Listen to it again" },
    createCover(album),
    create(
      "span",
      {},
      create("b", { textContent: name }),
      create("small", { textContent: details.filter(Boolean).join(" · ") })
    )
  );
  return create(
    "li",
    {},
    title,
    createDecision(name, choice),
    error && create("p", { className: "error", textContent: `Not moved. ${error}` })
  );
}

// Show all that the user marked, with what happened if they just moved it
export function showTrash(result = "", errors = new Map()) {
  byId("result").textContent = result;
  const marked = Map.groupBy(getMarked(), ({ artist }) => artist);
  byId("marked").replaceChildren(
    ...[...marked].map(([{ name }, marked]) =>
      create(
        "section",
        { className: "album" },
        create("h3", { textContent: name }),
        create(
          "ul",
          {},
          ...marked.map((item) => createMarked(item, errors.get(item.choice.id)))
        )
      )
    )
  );
  byId("trash").scrollTop = 0;
  update();
  updateArtists();
}

function update() {
  const marked = getMarked().map(({ choice }) => choice);
  const left = getChoices(getAlbums()).filter(({ decision }) => !decision);
  const isEmpty = marked.length === 0;
  byId("finish").disabled = isEmpty;
  byId("move").hidden = isEmpty;
  byId("move").textContent = `Move ${describeChoices(marked)} to the trash`;
  byId("question").textContent = `Move ${describeChoices(marked)} to the trash?`;
  byId("summary").textContent = [
    isEmpty
      ? 'Nothing is marked as "Can be deleted".'
      : `You marked these as "Can be deleted". They take ${describeSize(marked)}.`,
    left.length > 0 && `Not decided yet, so they stay: ${describeChoices(left)}.`,
  ]
    .filter(Boolean)
    .join(" ");
}

async function moveMarked() {
  const marked = getMarked().map(({ choice }) => choice);
  unload();
  const body = { ids: marked.map(({ id }) => id) };
  const answer = await request("/trash", { method: "POST", body });

  const errors = new Map(answer.failed.map(({ id, error }) => [id, error]));
  const moved = marked.filter(({ id }) => !errors.has(id));
  const others = marked.filter(({ id }) => errors.has(id));
  const result = [
    moved.length > 0 &&
      `Moved ${describeChoices(moved)} to the trash. Empty it to get ${describeSize(
        moved
      )} back.`,
    others.length > 0 && `Could not move ${describeChoices(others)}.`,
  ];
  await refresh();
  setArtists(answer.artists);
  showTrash(result.filter(Boolean).join(" "), errors);
}

onChange(update);
byId("finish").addEventListener("click", () => {
  location.hash = "#/trash";
});
byId("move").addEventListener("click", () => byId("confirmation").showModal());
byId("cancel").addEventListener("click", () => byId("confirmation").close());

// The question stays open while it moves them, because it is too late to cancel
byId("confirmation").addEventListener("cancel", (event) => {
  if (byId("cancel").disabled) event.preventDefault();
});
byId("confirm").addEventListener("click", async () => {
  const buttons = [byId("confirm"), byId("cancel")];
  for (const button of buttons) button.disabled = true;
  byId("confirm").textContent = "Moving…";
  try {
    await moveMarked();
  } catch ({ message }) {
    showTrash(message);
  }
  for (const button of buttons) button.disabled = false;
  byId("confirm").textContent = "Move to the trash";
  byId("confirmation").close();
});
