#!/usr/bin/env node

import { runCommand } from "./lib/command.js";
import { deleteMatches } from "./lib/delete.js";
import { createPrompt } from "./lib/prompt.js";

const HELP = `Moves to the trash the folders that Spotify has, from the lists in the current folder.

If you decided in the page of spotify-library-checker, it only moves what you marked
there, and asks once. Otherwise it asks about each folder.

Usage:
  spotify-library-checker-delete

Options:
  -h, --help      Show this help
  -v, --version   Show the version`;

runCommand("spotify-library-checker-delete", { help: HELP }, async () => {
  const prompt = createPrompt();
  try {
    await deleteMatches(prompt);
  } finally {
    prompt.close();
  }
});
