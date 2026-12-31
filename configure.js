#!/usr/bin/env node

import { setConfig } from "./config.js";
import { createPrompt } from "./prompt.js";

async function main() {
  const prompt = createPrompt({ hidden: true });

  console.log("\nSpotify Library Checker - Configuration\n");
  console.log("Please enter your Spotify API credentials.");
  console.log(
    "You can get these from https://developer.spotify.com/dashboard\n"
  );

  try {
    // Copied credentials can bring spaces along
    const clientId = (await prompt.ask("Client ID: ")).trim();
    const clientSecret = (await prompt.ask("Client Secret: ")).trim();

    if (!clientId || !clientSecret) {
      console.error("\nError: Both Client ID and Client Secret are required.");
      process.exit(1);
    }

    const success = await setConfig(clientId, clientSecret);

    if (success) {
      console.log("\nConfiguration saved successfully!");
      console.log(
        `Configuration file created at: ~/.spotify-library-checker/config.json`
      );
    } else {
      console.error("\nFailed to save configuration.");
      process.exit(1);
    }
  } catch (error) {
    console.error("\nAn error occurred:", error.message);
    process.exit(1);
  } finally {
    prompt.close();
  }
}

main();
