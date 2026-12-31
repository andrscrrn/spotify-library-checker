// The lists that the check and the review write. They have a path in each line, and their
// columns are separated by tabs.

import { promises as fs } from "fs";
import path from "path";
import { CONFIG_DIR } from "./config.js";
import { isInside } from "./folders.js";

// The check writes the first three: the folders that Spotify has, the ones that it does
// not have, and each song that it has. The review writes the last one, with what the user
// decides.
const MATCHES_FILE = "spotify_matches.txt";
const NO_MATCHES_FILE = "no_matches.txt";
const SONGS_FILE = "song_matches.txt";
const DECISIONS_FILE = "review.txt";

export const DECISIONS = ["delete", "keep"];

// Where the lists are, which is the current folder until `findLists` chooses
const HERE = ".";
let listsFolder = HERE;
const getFile = (name) => path.join(listsFolder, name);

export const getListsFolder = () => path.resolve(listsFolder);
// The next command has to run here too, unless it is the folder of the program, which any
// other one can use
export const areListsHere = () => listsFolder === HERE;

// Use the lists that a check wrote in the current folder. If there are none, use the ones
// in the folder of the program, so that the user can go on another day from any folder.
export async function findLists() {
  await fs.access(getFile(MATCHES_FILE)).catch(() => {
    listsFolder = CONFIG_DIR;
  });
}

async function readLines(file) {
  const content = await fs.readFile(getFile(file), "utf-8").catch((error) => {
    if (error.code !== "ENOENT") throw error;
    const message = `${file} not found. Please run 'spotify-library-checker' first.`;
    throw Object.assign(new Error(message), { code: error.code });
  });
  return content.split("\n").filter(Boolean);
}

// Replace a list in one step, so that it is never left half written
async function writeLines(file, lines) {
  const newFile = getFile(`${file}.new`);
  await fs.writeFile(newFile, lines.map((line) => `${line}\n`).join(""));
  await fs.rename(newFile, getFile(file));
}

const getColumns = (line) => line.split("\t");

export async function readMatches() {
  const lines = await readLines(MATCHES_FILE);
  return lines.map(getColumns).map(([folder, name, url, similarity]) => ({
    folder,
    name,
    url,
    similarity,
  }));
}

// Get the folders that Spotify does not have
export async function readNoMatches() {
  // Nothing needs this one, and the user can delete it
  return readLines(NO_MATCHES_FILE).catch(() => []);
}

// Get the address on Spotify of each song that the check found
export async function readSongUrls() {
  const lines = await readLines(SONGS_FILE);
  return new Map(lines.map(getColumns).map(([file, , url]) => [file, url]));
}

// Get when the check wrote the lists, or null if it did not
export async function getListsDate() {
  try {
    await fs.access(getFile(MATCHES_FILE));
    return (await fs.stat(getFile(SONGS_FILE))).mtime;
  } catch {
    return null;
  }
}

// The lines that the check writes, for a folder or a song and what Spotify has for it
export function formatMatch(file, { name, url, similarity }) {
  // A name with a line break would add a line with another path
  const label = name.replace(/\s+/g, " ");
  return `${file}\t${label}\t${url}\t${(similarity * 100).toFixed(1)}%`;
}

// Get all the lines of the check, each one with its list and its path
export async function readCheck() {
  const lists = { matches: MATCHES_FILE, noMatches: NO_MATCHES_FILE, songs: SONGS_FILE };
  const lines = await Promise.all(
    Object.entries(lists).map(async ([list, name]) =>
      (await readLines(name).catch(() => [])).map((line) => ({
        list,
        file: getColumns(line)[0],
        line,
      }))
    )
  );
  return lines.flat();
}

export async function saveCheck({ matches, noMatches, songs }) {
  await writeLines(SONGS_FILE, songs);
  await writeLines(NO_MATCHES_FILE, noMatches);
  await writeLines(MATCHES_FILE, matches);
}

// Get the decision about each folder and each song, or null if there was no review
export async function readDecisions() {
  try {
    const columns = (await readLines(DECISIONS_FILE)).map(getColumns);
    return new Map(
      columns.filter(([, decision]) => DECISIONS.includes(decision))
    );
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

// Save the same decision about some folders or songs, or forget the one that they have if
// there is none
export async function saveDecisions(files, decision) {
  const decisions = (await readDecisions()) ?? new Map();
  for (const file of files) {
    // One check can ask about a whole album, and the next one about its songs. What the
    // user decided before about the other one must not come back later.
    for (const other of decisions.keys()) {
      if (isInside(other, file) || isInside(file, other)) decisions.delete(other);
    }
    if (decision) decisions.set(file, decision);
    else decisions.delete(file);
  }
  await writeLines(
    DECISIONS_FILE,
    [...decisions].map((columns) => columns.join("\t"))
  );
}
