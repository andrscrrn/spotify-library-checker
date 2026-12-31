// Everything in the terminal, step by step: the credentials, the music folder, the check,
// and what to do with what it finds

import fs from "fs";
import { getUnchecked } from "./check.js";
import { getConfig } from "./config.js";
import { askCredentials } from "./credentials.js";
import { deleteMatches } from "./delete.js";
import {
  findFolder,
  getMusicFolders,
  lookInside,
  NO_ARTISTS,
  shorten,
} from "./folders.js";
import { describeLibrary, readLibrary, readMusicFolder } from "./library.js";
import {
  areListsHere,
  getListsDate,
  getListsFolder,
  readDecisions,
  readMatches,
} from "./lists.js";
import { startPage } from "./page.js";
import { createPrompt } from "./prompt.js";
import { checkInTerminal } from "./terminal.js";

const count = (size, name) => `${size} ${name}${size === 1 ? "" : "s"}`;

function describeContent({ artists, albums, names }) {
  const more = artists > names.length ? ", …" : "";
  const size = `${count(artists, "artist")} and ${count(albums, "album")}`;
  return names.length > 0 ? `${size}: ${names.join(", ")}${more}` : size;
}

// Ask for one of these, which have the names that the user sees. Enter is the first one.
async function choose(prompt, question, options) {
  console.log(`\n${question}\n`);
  options.forEach(({ name }, i) => console.log(`  ${i + 1}. ${name}`));
  console.log();
  for (;;) {
    const answer = (await prompt.ask("Choose a number [1]: ")).trim() || "1";
    const option = options[Number(answer) - 1];
    if (option) return option;
    console.log(`Write a number from 1 to ${options.length}.`);
  }
}

// Show what is inside a folder, and ask if it is the one to check. Returns null if it is not.
async function confirmFolder(prompt, content) {
  const { folder, artists, hasSongs, suggestion } = content;
  if (suggestion) {
    console.log(`The artists seem to be in ${shorten(suggestion)}`);
    const inside = await confirmFolder(prompt, await lookInside(suggestion));
    // This one can also be right if it has some songs in their place
    if (inside || !hasSongs) return inside;
  }
  if (artists === 0) {
    console.log(NO_ARTISTS);
    return null;
  }

  console.log(`\n${shorten(folder)}\n${describeContent(content)}`);
  if (!hasSongs) console.log("There are no songs in its artist folders.");
  if (await getListsDate()) {
    console.log("It replaces the last check. What you decided in the page stays.");
  }
  console.log();
  return (await prompt.confirm("Check this folder?", hasSongs)) ? folder : null;
}

// Ask for the folder of the music until there is one that the user wants to check
async function askFolder(prompt, lastFolder) {
  const known = await getMusicFolders(lastFolder);
  console.log("\nWhere is your music? It has a folder for each artist.\n");
  known.forEach(({ folder, artists }, i) =>
    console.log(`  ${i + 1}. ${shorten(folder)} (${count(artists, "artist")})`)
  );
  if (known.length > 0) console.log();

  for (;;) {
    const answer = await prompt.ask(
      known.length > 0
        ? "Choose a number, or write or drag a folder here [1]: "
        : "Write or drag a folder here: "
    );
    const number = answer.trim() || (known.length > 0 ? "1" : "");
    let content = known[Number(number) - 1];
    try {
      content ??= await lookInside(await findFolder(answer));
    } catch ({ message }) {
      console.error(message);
      continue;
    }

    const folder = await confirmFolder(prompt, content);
    if (folder) return folder;
  }
}

// What the user can do when there are lists
async function getActions(prompt, musicFolder) {
  const left = musicFolder
    ? await getUnchecked(musicFolder).catch(() => [])
    : [];
  const check = (folder, options) =>
    prompt.wait(() => checkInTerminal(folder, options));

  const isReviewed = Boolean(await readDecisions());
  const hasAlbums = (await readLibrary()).length > 0;
  const hasMatches = (await readMatches()).some(({ folder }) => fs.existsSync(folder));
  return [
    left.length > 0 && {
      name: `Go on with the check: ${count(left.length, "artist")} left`,
      run: () => check(musicFolder, { isContinuing: true }),
    },
    (isReviewed ? hasAlbums : hasMatches) && {
      name: isReviewed
        ? "Move to the trash what you marked in the page"
        : "Decide here, folder by folder, what goes to the trash",
      run: () => deleteMatches(prompt),
    },
    hasAlbums && {
      name: "Listen to them in your browser, next to the ones on Spotify, and decide",
      async run() {
        prompt.close();
        await startPage();
        return true;
      },
    },
    {
      name: "Check everything again, or another folder",
      run: async () => check(await askFolder(prompt, musicFolder)),
    },
    {
      name: "Finish",
      run() {
        const place = ` in this folder: ${shorten(getListsFolder())}`;
        console.log(
          `\nTo go on another day, run this again${areListsHere() ? place : ""}`
        );
        return true;
      },
    },
  ].filter(Boolean);
}

// Start with the folder that the user wrote, if any
export async function runGuide(folder) {
  const prompt = createPrompt();
  try {
    console.log("\nSpotify Library Checker\n");
    while (!(await getConfig())) {
      await askCredentials(prompt).catch((error) => {
        if (!error.isFinal) throw error;
        console.error(`\n${error.message}\n`);
      });
    }

    const lastFolder = await readMusicFolder();
    const isLast = !folder || folder === lastFolder;
    if (isLast && (await getListsDate())) {
      if (lastFolder) console.log(`Last check: ${shorten(lastFolder)}`);
      console.log(await describeLibrary(await readLibrary()));
    } else {
      const musicFolder =
        (folder && (await confirmFolder(prompt, await lookInside(folder)))) ||
        (await askFolder(prompt, lastFolder));
      await prompt.wait(() => checkInTerminal(musicFolder));
    }

    let isFinished = false;
    while (!isFinished && (await getListsDate())) {
      const actions = await getActions(prompt, await readMusicFolder());
      const { run } = await choose(prompt, "What do you want to do?", actions);
      isFinished = (await run()) === true;
    }
  } finally {
    prompt.close();
  }
}
