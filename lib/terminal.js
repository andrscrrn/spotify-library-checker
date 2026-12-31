// Shows the check in the terminal

import { styleText } from "util";
import { checkMusic } from "./check.js";
import { requireConfig } from "./config.js";
import { describeLibrary, readLibrary } from "./library.js";
import { createSpotifyClient } from "./spotify.js";

// What a program that Ctrl+C stops answers
export const STOPPED_CODE = 130;
const REPEAT_MS = 1000;

const NO_ALBUM = "Songs without an album";

function paint(color, text) {
  const hasColors = process.stdout.isTTY && !process.env.NO_COLOR;
  return hasColors ? styleText(color, text) : text;
}

function print({ type, name, number, total, details, message }) {
  const label = details ? `${name ?? NO_ALBUM} (${details})` : (name ?? NO_ALBUM);
  switch (type) {
    case "artist":
      console.log(`Checking artist: ${name} (${number} of ${total})`);
      break;
    case "found":
      console.log(`  ${paint("green", "✓")} ${label}`);
      break;
    case "missing":
      console.log(`  ${paint("red", "✗")} ${label}`);
      break;
    default:
      console.error(message);
  }
}

function describeProblem({ total, left, isStopped, isSaved, error }) {
  const lists = isSaved
    ? "The folders left out are in no list."
    : "The lists stay as they were.";
  if (isStopped) return `\nStopped: ${left} of ${total} artists are left. ${lists}`;
  if (left > 0) {
    return `\nIncomplete: ${left} of ${total} artists could not be checked completely${
      error ? `, because ${error}` : ""
    }. ${lists}`;
  }
  return null;
}

// Get a signal that stops the check with Ctrl+C, and a function to go back to ending the
// program with it
function listenToStop() {
  const controller = new AbortController();
  let stopDate = null;
  const stop = () => {
    // The user does not want to wait. If npx runs this, each Ctrl+C can come twice.
    if (stopDate && Date.now() - stopDate > REPEAT_MS) {
      // `process.exit` would wait too, for a drive that does not answer for example
      process.off("SIGINT", stop);
      process.kill(process.pid, "SIGINT");
    }
    stopDate ??= Date.now();
    controller.abort();
  };
  process.on("SIGINT", stop);
  return {
    signal: controller.signal,
    end() {
      setTimeout(() => process.off("SIGINT", stop), stopDate ? REPEAT_MS : 0).unref();
    },
  };
}

// Check a folder and say how it ends. Ctrl+C stops it, and keeps what it found until then.
export async function checkInTerminal(musicFolder, { isContinuing = false } = {}) {
  const { signal, end } = listenToStop();
  const spotify = createSpotifyClient(await requireConfig(), signal);
  let result;
  try {
    console.log("Scanning music directory for artists...");
    result = await checkMusic(musicFolder, {
      spotify,
      tell: print,
      signal,
      isContinuing,
    });
  } finally {
    end();
  }

  const problem = describeProblem(result);
  if (problem) console.error(problem);
  else console.log("\nProcessing complete!");
  if (result.isSaved) console.log(await describeLibrary(await readLibrary()));
  return result;
}
