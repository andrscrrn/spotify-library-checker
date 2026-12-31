#!/usr/bin/env node

import { promises as fs } from "fs";
import path from "path";
import { getChoices, readLibrary } from "./library.js";
import { deleteFile, getItems, moveItems } from "./marked.js";
import { readDecisions, readMatches } from "./matches.js";
import { createPrompt } from "./prompt.js";

async function confirm(prompt, question) {
  const answer = await prompt.ask(`${question} [y/N] `);
  return answer.toLowerCase() === "y";
}

// Without a review, ask about each folder of the list
async function deleteOneByOne(prompt, matches) {
  console.log(`Found ${matches.length} folders to process.\n`);

  for (const { folder, name, similarity } of matches) {
    // Verify the folder still exists
    try {
      await fs.access(folder);
    } catch {
      console.log(`Skipping "${folder}" - folder no longer exists`);
      continue;
    }

    const shouldDelete = await confirm(
      prompt,
      `Move "${path.basename(
        folder
      )}" to the trash (Spotify match: ${name}, Similarity: ${similarity})?`
    );
    if (!shouldDelete) console.log(`Skipped: ${folder}`);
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

// After a review, move only what the user marked there
async function deleteReviewed(prompt, library, decisions) {
  const items = await getItems(
    library,
    (file) => decisions.get(file) === "delete"
  );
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
  if (!(await confirm(prompt, `Move ${size} to the trash?`))) {
    console.log("Nothing was moved.");
    return;
  }

  const failed = await moveItems(items);
  if (failed.length > 0) process.exitCode = 1;
  console.log("\nDeletion process complete!");
}

async function main() {
  const prompt = createPrompt();

  try {
    const matches = await readMatches();
    const decisions = await readDecisions();
    if (decisions) await deleteReviewed(prompt, await readLibrary(), decisions);
    else await deleteOneByOne(prompt, matches);
  } catch (error) {
    process.exitCode = 1;
    if (error.code === "ENOENT") {
      console.error(
        `Error: ${error.path} not found. Please run the matching script first.`
      );
    } else {
      console.error("\nAn error occurred:", error.message);
    }
  } finally {
    prompt.close();
  }
}

// Run the script
main();
