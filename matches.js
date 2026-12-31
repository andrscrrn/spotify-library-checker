import { promises as fs } from "fs";

// The check writes the first two, with the folders that Spotify has and with each song
// that it found there. The review writes the last one, with what the user decides. They
// are in the current folder, with a path in each line and its columns separated by tabs.
const MATCHES_FILE = "spotify_matches.txt";
const SONGS_FILE = "song_matches.txt";
const DECISIONS_FILE = "review.txt";

export const DECISIONS = ["delete", "keep"];

async function readColumns(file) {
  const content = await fs.readFile(file, "utf-8");
  return content
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split("\t"));
}

export async function readMatches() {
  const lines = await readColumns(MATCHES_FILE);
  return lines.map(([folder, name, url, similarity]) => ({
    folder,
    name,
    url,
    similarity,
  }));
}

// Get the address on Spotify of each song that the check found
export async function readSongUrls() {
  const lines = await readColumns(SONGS_FILE);
  return new Map(lines.map(([file, , url]) => [file, url]));
}

// Get the decision about each folder and each song, or null if there was no review
export async function readDecisions() {
  try {
    const lines = await readColumns(DECISIONS_FILE);
    return new Map(lines.filter(([, decision]) => DECISIONS.includes(decision)));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

// Save the decision about a folder or a song, or forget it if there is none
export async function saveDecision(file, decision) {
  const decisions = (await readDecisions()) ?? new Map();
  if (decision) decisions.set(file, decision);
  else decisions.delete(file);

  const lines = [...decisions].map((columns) => `${columns.join("\t")}\n`);
  // Replace the file in one step, so that it is never left half written
  const newFile = `${DECISIONS_FILE}.new`;
  await fs.writeFile(newFile, lines.join(""));
  await fs.rename(newFile, DECISIONS_FILE);
}
