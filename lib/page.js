// The page that does everything in the browser: connecting to Spotify, choosing the music
// folder and checking it, listening and deciding, and moving to the trash. This is what it
// can ask for.

import childProcess from "child_process";
import { createAccount } from "./account.js";
import { checkMusic, getUnchecked } from "./check.js";
import { getConfig, removeConfig, setConfig } from "./config.js";
import {
  CALLBACK,
  checkCredentials,
  DASHBOARD_URL,
  REDIRECT_URI,
} from "./credentials.js";
import {
  chooseFolder,
  findFolder,
  getMusicFolders,
  lookInside,
  shorten,
} from "./folders.js";
import {
  describeLibrary,
  getChoices,
  readLibrary,
  readMissing,
  readMusicFolder,
} from "./library.js";
import { getListsDate, readDecisions } from "./lists.js";
import { createReview } from "./review.js";
import {
  redirect,
  RequestError,
  sendContent,
  sendSong,
  startServer,
} from "./server.js";
import { createSpotifyClient } from "./spotify.js";

async function requireConnection() {
  const config = await getConfig();
  if (!config) throw new RequestError(409, "Connect to Spotify first.");
  return config;
}

// What the page shows about a folder before checking it
function describeFolder({ suggestion, ...content }) {
  return { ...content, name: shorten(content.folder) };
}

// The same for one that the user chose, with the one that has the artists if it is another
async function describeChosen(folder) {
  const content = await lookInside(folder);
  const { suggestion } = content;
  return {
    ...describeFolder(content),
    suggestion: suggestion && describeFolder(await lookInside(suggestion)),
  };
}

async function findWritten(path) {
  return findFolder(String(path ?? "")).catch(({ message }) => {
    throw new RequestError(400, message);
  });
}

// Get the folder of the lists to go on with their check. It has to be written as they do, so
// that what they have counts.
async function findListed() {
  const folder = await readMusicFolder();
  if (folder) return folder;
  throw new RequestError(409, "There is no check to go on with. Start another one.");
}

// The check that runs while the page shows what it finds. There is only one at a time.
function createCheckRunner() {
  let check = null;

  return {
    isRunning: () => Boolean(check?.isRunning),

    start(config, folder, isContinuing) {
      if (check?.isRunning) {
        throw new RequestError(409, "There is a check running already.");
      }
      const controller = new AbortController();
      const { signal } = controller;
      const events = [];
      const current = {
        folder,
        events,
        start: Date.now(),
        isRunning: true,
        result: null,
      };
      const finish = (result) => {
        Object.assign(current, { isRunning: false, result });
      };
      current.end = checkMusic(folder, {
        spotify: createSpotifyClient(config, signal),
        tell: (event) => events.push(event),
        signal,
        isContinuing,
      }).then(finish, ({ message }) =>
        // It could not even start
        finish({ isStopped: signal.aborted, isSaved: false, error: message })
      );
      current.stop = () => {
        controller.abort();
        return current.end;
      };
      check = current;
    },

    async stop() {
      await check?.stop();
    },

    // Get what it has found after some of its events, which the page already has
    getProgress(after) {
      if (!check) return null;
      const { folder, events, start, isRunning, result } = check;
      return {
        folder: shorten(folder),
        seconds: (Date.now() - start) / 1000,
        events: events.slice(after),
        next: events.length,
        isRunning,
        result,
      };
    },
  };
}

function createRoutes() {
  const check = createCheckRunner();
  let review = null;

  async function getReview() {
    const config = await requireConnection();
    review ??= createReview(createSpotifyClient(config), createAccount(config));
    return review;
  }

  // Get what the lists in the current folder say, or null if there are none
  async function describeLastCheck() {
    const date = await getListsDate();
    if (!date) return null;
    const folder = await readMusicFolder();
    const library = await readLibrary();
    const decisions = await readDecisions();
    // The folder can be in a drive that is not connected now
    const left = folder ? await getUnchecked(folder).catch(() => null) : [];
    return {
      folder,
      name: folder && shorten(folder),
      date,
      summary: await describeLibrary(library),
      hasAlbums: library.length > 0,
      undecided: library
        .flatMap(getChoices)
        .filter((file) => !decisions?.has(file)).length,
      left: left?.length ?? 0,
      isMissing: left === null,
    };
  }

  return {
    "GET /state": async () => ({
      isConnected: Boolean(await getConfig()),
      dashboardUrl: DASHBOARD_URL,
      redirectUri: REDIRECT_URI,
      listsFolder: shorten(process.cwd()),
      isChecking: check.isRunning(),
      lastCheck: await describeLastCheck(),
    }),

    "PUT /credentials": async ({ body }) => {
      const [clientId, clientSecret] = [body.clientId, body.clientSecret].map(
        (value) => (typeof value === "string" ? value.trim() : "")
      );
      if (!clientId || !clientSecret) {
        throw new RequestError(400, "Write the Client ID and the Client secret.");
      }
      const config = { clientId, clientSecret };
      await checkCredentials(config).catch(({ message }) => {
        throw new RequestError(400, message);
      });
      await setConfig(config);
      review = null;
    },

    // Forget the app of the user, and stop what is using it
    "DELETE /credentials": async () => {
      await removeConfig().catch(({ message }) => {
        throw new RequestError(500, `You are still connected. ${message}`);
      });
      review = null;
      await check.stop();
    },

    "GET /folders": async () =>
      (await getMusicFolders(await readMusicFolder())).map(describeFolder),

    "POST /folder": async ({ body }) =>
      describeChosen(await findWritten(body.path)),

    // The window of the system, because a page cannot know where a folder is
    "POST /dialog": async () => {
      const folder = await chooseFolder().catch(({ message }) => {
        throw new RequestError(501, message);
      });
      return folder && describeChosen(folder);
    },

    "POST /check": async ({ body }) => {
      const config = await requireConnection();
      const isContinuing = body.isContinuing === true;
      const folder = isContinuing ? await findListed() : await findWritten(body.folder);
      check.start(config, folder, isContinuing);
      return check.getProgress(0);
    },
    "GET /check": ({ query }) => check.getProgress(Number(query.after) || 0),
    "DELETE /check": () => check.stop(),
    "GET /missing": () => readMissing(),

    "GET /artists": async () => (await getReview()).getArtists(),
    "GET /albums/:id": async ({ id }) => (await getReview()).getSongs(id),
    "GET /covers/:id": async ({ id }) => {
      const { type, data } = await (await getReview()).getCover(id);
      return sendContent(type, data, { "Cache-Control": "private, max-age=3600" });
    },
    "GET /songs/:id": async ({ id }) =>
      sendSong(await (await getReview()).getFile(id)),
    "PUT /songs/:id": async ({ id, body, origin }) =>
      (await getReview()).save(id, body.isSaved, origin + CALLBACK),
    "PUT /decisions": async ({ body }) =>
      (await getReview()).decide(body.ids, body.decision),
    "POST /trash": async ({ body }) => {
      const current = await getReview();
      const failed = await current.moveToTrash(body.ids);
      return { failed, artists: await current.getArtists() };
    },
    [`GET ${CALLBACK}`]: async ({ query }) =>
      redirect(await (await getReview()).finishLogin(query.state, query.code)),
  };
}

function openInBrowser(url) {
  const commands = {
    darwin: ["open", url],
    win32: ["cmd", "/c", "start", "", url],
  };
  const [command, ...args] = commands[process.platform] ?? ["xdg-open", url];
  // If it does not open, the user can still go to the address
  childProcess.execFile(command, args, {}, () => {});
}

export async function startPage() {
  const url = await startServer(createRoutes());
  console.log(`Your page is open at ${url}`);
  console.log(`It saves what it finds, and what you decide, in ${shorten(process.cwd())}`);
  console.log("Press Ctrl+C here when you finish.");
  openInBrowser(url);
}
