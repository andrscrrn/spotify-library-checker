#!/usr/bin/env node

import { promises as fs } from "fs";
import path from "path";
import { createPrompt } from "./prompt.js";
import { moveToTrash } from "./trash.js";

async function confirmDeletion(prompt, folderPath, artistName, similarity) {
  const answer = await prompt.ask(
    `Move "${path.basename(
      folderPath
    )}" to the trash (Spotify match: ${artistName}, Similarity: ${similarity})? [y/N] `
  );
  return answer.toLowerCase() === "y";
}

async function main() {
  const prompt = createPrompt();

  try {
    // Read the matches file
    const matchesContent = await fs.readFile("spotify_matches.txt", "utf-8");
    const matches = matchesContent.split("\n").filter(Boolean);

    console.log(`Found ${matches.length} folders to process.\n`);

    // Process each match
    for (const match of matches) {
      const [folderPath, artistName, , similarity] = match.split("\t");

      // Verify the folder still exists
      try {
        await fs.access(folderPath);
      } catch {
        console.log(`Skipping "${folderPath}" - folder no longer exists`);
        continue;
      }

      // Ask for confirmation before deleting
      const shouldDelete = await confirmDeletion(
        prompt,
        folderPath,
        artistName,
        similarity
      );

      if (shouldDelete) {
        try {
          await moveToTrash(folderPath);
          console.log(`✓ Moved to the trash: ${folderPath}`);
        } catch (error) {
          console.error(`✗ Error moving ${folderPath}:`, error.message);
          process.exitCode = 1;
        }
      } else {
        console.log(`Skipped: ${folderPath}`);
      }
    }

    console.log("\nDeletion process complete!");
  } catch (error) {
    process.exitCode = 1;
    if (error.code === "ENOENT") {
      console.error(
        "Error: spotify_matches.txt not found. Please run the matching script first."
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
