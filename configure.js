#!/usr/bin/env node

import { runCommand } from "./lib/command.js";
import { askCredentials } from "./lib/credentials.js";
import { createPrompt } from "./lib/prompt.js";

const HELP = `Connects spotify-library-checker to Spotify, or to another account.

It asks for the Client ID and the Client secret of an app that you create at
https://developer.spotify.com/dashboard, and tells you how. They stay on this computer, in
~/.spotify-library-checker/config.json.

Usage:
  spotify-library-checker-configure

Options:
  -h, --help      Show this help
  -v, --version   Show the version`;

runCommand("spotify-library-checker-configure", { help: HELP }, async () => {
  const prompt = createPrompt();
  try {
    console.log("\nSpotify Library Checker - Configuration\n");
    await askCredentials(prompt);
    console.log(
      "Configuration file created at: ~/.spotify-library-checker/config.json"
    );
  } finally {
    prompt.close();
  }
});
