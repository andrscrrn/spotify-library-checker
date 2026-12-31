#!/usr/bin/env node

import { runCommand } from "./lib/command.js";
import { deleteMatches } from "./lib/delete.js";
import { findLists } from "./lib/lists.js";
import { createPrompt } from "./lib/prompt.js";

const HELP = `Moves to the trash the folders that Spotify has, from the lists of your last check.

If you decided in the page of spotify-library-checker, it only moves what you marked
there, and asks once. Otherwise it asks about each folder.

Usage:
  spotify-library-checker-delete

Options:
  -h, --help      Show this help
  -v, --version   Show the version

If the current folder has the lists of a check, it uses those. Otherwise it uses the ones
in ~/.spotify-library-checker.`;

runCommand("spotify-library-checker-delete", { help: HELP }, async () => {
  await findLists();
  const prompt = createPrompt();
  try {
    await deleteMatches(prompt);
  } finally {
    prompt.close();
  }
});
