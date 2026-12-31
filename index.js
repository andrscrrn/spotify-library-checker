#!/usr/bin/env node

import { runCommand } from "./lib/command.js";
import { requireConfig } from "./lib/config.js";
import { findFolder, lookInside, NO_ARTISTS } from "./lib/folders.js";
import { runGuide } from "./lib/guide.js";
import { readMusicFolder } from "./lib/library.js";
import { areListsHere, findLists } from "./lib/lists.js";
import { startPage } from "./lib/page.js";
import { checkInTerminal, STOPPED_CODE } from "./lib/terminal.js";

const HELP = `Finds which albums of your music folder are on Spotify, to decide which ones you can
delete. Nothing is deleted until you choose it and confirm it, and then it goes to the trash.

Usage:
  spotify-library-checker            Do everything in a page of your browser
  spotify-library-checker --cli      Do everything in the terminal, step by step
  spotify-library-checker <folder>   Only check a music folder, and write the lists

Options:
  --continue      Only check what is not in the lists yet
  -h, --help      Show this help
  -v, --version   Show the version

The music folder has a folder for each artist, with a folder for each album inside.

What it finds is saved in ~/.spotify-library-checker, so you can go on from any folder.
With <folder> it writes the lists in the folder where you run it, and there the other
commands use those.

Other commands:
  spotify-library-checker-delete      Move the matches to the trash from the terminal
  spotify-library-checker-configure   Connect to Spotify, or to another account`;

const getPlace = () => (areListsHere() ? " in this same folder" : "");

const getNext = () => `
To go on, run one of these${getPlace()}:
  spotify-library-checker          Listen to them in your browser, and decide there
  spotify-library-checker-delete   Decide here, folder by folder`;

const getContinue = () => `
To check only the ones that are left, run this${getPlace()}:
  spotify-library-checker --continue`;

// Get the folder that the user wrote, or the one of the lists to go on with their check
async function getFolder(written) {
  if (!written) {
    const folder = await readMusicFolder();
    if (folder) return folder;
    throw new Error("There is no check to go on with.");
  }

  const folder = await findFolder(written);
  const { artists, hasSongs, suggestion } = await lookInside(folder);
  if (suggestion && !hasSongs) {
    throw new Error(
      `There are no artists with songs in this folder. Did you mean this one?\n\n  spotify-library-checker "${suggestion}"\n`
    );
  }
  if (artists === 0) throw new Error(NO_ARTISTS);
  return folder;
}

async function check(written, isContinuing) {
  const folder = await getFolder(written);
  await requireConfig();
  const { left, isStopped, isSaved } = await checkInTerminal(folder, { isContinuing });
  if (left > 0) {
    process.exitCode = isStopped ? STOPPED_CODE : 1;
    // Without the lists of this folder there is nothing to go on with
    const hasLists = isSaved || (isContinuing && (await readMusicFolder()) === folder);
    if (hasLists) console.log(getContinue());
  }
  if (isSaved) console.log(getNext());
}

const options = {
  cli: { type: "boolean" },
  continue: { type: "boolean" },
};

runCommand(
  "spotify-library-checker",
  { help: HELP, options, allowPositionals: true },
  async ({ cli, continue: isContinuing }, [folder, ...others]) => {
    if (others.length > 0) {
      throw new Error(
        `Write only one folder. If its path has spaces, put it in quotes: "${[
          folder,
          ...others,
        ].join(" ")}"`
      );
    }
    if (cli && isContinuing) {
      throw new Error("Write only one of them. --cli offers to go on with the last check.");
    }
    // The check of a folder always writes its lists in the current one
    if (cli || !folder) await findLists();
    if (cli) await runGuide(folder && (await findFolder(folder)));
    else if (folder || isContinuing) await check(folder, isContinuing);
    else await startPage();
  }
);
