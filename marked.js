// Moves to the trash what the user marked to delete in the review, for the last screen of
// its page and for the delete command.

import { promises as fs } from "fs";
import path from "path";
import { getChoices } from "./library.js";
import { saveDecision } from "./matches.js";
import { moveToTrash } from "./trash.js";

// Move a folder or a song to the trash. Returns the reason if it could not be moved.
export async function deleteFile(file) {
  try {
    await moveToTrash(file);
    console.log(`✓ Moved to the trash: ${file}`);
    return null;
  } catch ({ message }) {
    console.error(`✗ Error moving ${file}:`, message);
    return message;
  }
}

// Get the folders to move for some albums: the one of the artist if there is nothing else
// inside, so that it is not left empty, or else the one of each album
async function getFolders(albums) {
  const folders = [];
  const byArtist = Map.groupBy(albums, ({ folder, album }) =>
    // An artist can have only songs, without an album
    album === null ? folder : path.dirname(folder)
  );
  for (const [artistFolder, group] of byArtist) {
    const choices = group.map(({ folder }) => folder);
    const names = new Set(choices.map((folder) => path.basename(folder)));
    const items = await fs.readdir(artistFolder, { withFileTypes: true });
    const isAll = items.every(
      (item) =>
        names.has(item.name) ||
        // A file that the user does not see, such as ".DS_Store"
        (item.name.startsWith(".") && !item.isDirectory())
    );

    if (isAll) folders.push({ type: "folder", file: artistFolder, choices });
    else {
      for (const file of choices) {
        folders.push({ type: "folder", file, choices: [file] });
      }
    }
  }
  return folders;
}

// Get what has to move for what the user marked: whole albums, and songs of the ones that
// Spotify does not have complete. Each item has the choices that it covers.
export async function getItems(library, isMarked) {
  const isAlbum = ({ isComplete }) => isComplete;
  const albums = library
    .filter(isAlbum)
    .filter(({ folder }) => isMarked(folder));
  const songs = library
    .filter((album) => !isAlbum(album))
    .flatMap(getChoices)
    .filter(isMarked);
  return [
    ...(await getFolders(albums)),
    ...songs.map((file) => ({ type: "song", file, choices: [file] })),
  ];
}

// Move them to the trash. Returns the choices that could not be moved, with the reason.
export async function moveItems(items) {
  const failed = [];
  for (const { file, choices } of items) {
    const error = await deleteFile(file);
    for (const choice of choices) {
      if (error) failed.push({ file: choice, error });
      // If the user recovers it from the trash, it is not marked anymore
      else await saveDecision(choice, null);
    }
  }
  return failed;
}
