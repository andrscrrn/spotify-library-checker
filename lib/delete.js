// Moves to the trash, from the terminal, what the user marked in the page, or else each
// folder of the list that they confirm

import fs from "fs";
import path from "path";
import { isDeepStrictEqual } from "util";
import { shorten } from "./folders.js";
import { getChoices, readLibrary } from "./library.js";
import { readDecisions, readMatches, readSongUrls } from "./lists.js";
import { deleteFile, getItems, moveItems } from "./marked.js";
import { isYes } from "./prompt.js";
import { listSongs } from "./songs.js";

// Say why a folder of the list has to stay, or return null if it can be moved
async function getProblem(folder, urls) {
  if (!fs.existsSync(folder)) return "this folder no longer exists";
  const songs = await listSongs(folder).catch(() => null);
  if (!songs) return "this folder cannot be read";

  // The user can have added some after the check
  const others = urls ? songs.filter(({ file }) => !urls.has(file)) : [];
  if (others.length === 0) return null;
  const names = others.map(({ name }) => name).join(", ");
  return `the check did not find these on Spotify: ${names}`;
}

// Without a review, ask about each folder of the list
async function deleteOneByOne(prompt, matches) {
  // The version that wrote the list may not have written this one
  const urls = await readSongUrls().catch(() => null);
  const total = matches.length;
  console.log(`Found ${total} folder${total === 1 ? "" : "s"} to process.`);

  for (const [i, { folder, name, url, similarity }] of matches.entries()) {
    console.log(`\n${i + 1} of ${total}: ${shorten(folder)}`);
    const problem = await getProblem(folder, urls);
    if (problem) {
      console.log(`Skipped, because ${problem}`);
      continue;
    }

    console.log(`Spotify match: ${name}, Similarity: ${similarity}\n${url}`);
    const answer = await prompt.ask(
      `Move "${path.basename(folder)}" to the trash? (q to stop) [y/N] `
    );
    if (answer.trim().toLowerCase() === "q") {
      console.log("\nStopped. The folders that are left stay where they are.");
      return;
    }
    if (!isYes(answer)) continue;
    // The folder can change while the question waits
    const change = await getProblem(folder, urls);
    if (change) console.log(`Skipped, because ${change}`);
    else if (await deleteFile(folder)) process.exitCode = 1;
  }
  console.log("\nDeletion process complete!");
}

// Say how many there are of each kind, such as "1 folder and 3 songs"
function describeSize(sizes) {
  return Object.entries(sizes)
    .filter(([, size]) => size > 0)
    .map(([name, size]) => `${size} ${name}${size === 1 ? "" : "s"}`)
    .join(" and ");
}

// Get what the user marked to delete, among all the albums and the decisions
async function readMarked() {
  const library = await readLibrary();
  const decisions = await readDecisions();
  const isMarked = (file) => decisions?.get(file) === "delete";
  return { library, decisions, items: await getItems(library, isMarked) };
}

// After a review, move only what the user marked there
async function deleteReviewed(prompt) {
  const { library, decisions, items } = await readMarked();
  const countUndecided = (isComplete) =>
    library
      .filter((album) => album.isComplete === isComplete)
      .flatMap(getChoices)
      .filter((file) => !decisions.has(file)).length;
  const undecided = describeSize({
    album: countUndecided(true),
    song: countUndecided(false),
  });

  if (items.length === 0) {
    console.log("You marked nothing to delete in your review.");
  } else {
    console.log("In your review you marked these to delete:\n");
    for (const { file, choices: { length } } of items) {
      console.log(`  ${file}${length > 1 ? ` (${length} albums)` : ""}`);
    }
  }
  if (undecided) console.log(`\nYou have not decided yet: ${undecided}`);
  if (items.length === 0) return;

  const count = (type) => items.filter((item) => item.type === type).length;
  const size = describeSize({ folder: count("folder"), song: count("song") });
  console.log();
  if (!(await prompt.confirm(`Move ${size} to the trash?`))) {
    console.log("Nothing was moved.");
    return;
  }

  // The page can be open too, and the folders can change while the question waits
  if (!isDeepStrictEqual((await readMarked()).items, items)) {
    console.error(
      "Nothing was moved, because what you marked has changed. Try again to see it."
    );
    process.exitCode = 1;
    return;
  }

  const failed = await moveItems(items);
  if (failed.length > 0) process.exitCode = 1;
  console.log("\nDeletion process complete!");
}

export async function deleteMatches(prompt) {
  const matches = await readMatches();
  if (await readDecisions()) await deleteReviewed(prompt);
  else await deleteOneByOne(prompt, matches);
}
