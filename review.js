#!/usr/bin/env node

// Opens a page in the browser to listen to each song next to the one that Spotify has,
// to add it to the library of the user there, and to decide which albums can be
// deleted, or which songs if Spotify lacks others of the same album. It writes the
// decisions in a file, and the music stays where it is until the user looks at all that
// they marked and confirms that it goes to the trash.

import childProcess from "child_process";
import { once } from "events";
import fs from "fs";
import http from "http";
import path from "path";
import { json } from "stream/consumers";
import { pipeline } from "stream/promises";
import { createAccount } from "./account.js";
import { getConfig } from "./config.js";
import { getChoices, getId, readLibrary } from "./library.js";
import { getItems, moveItems } from "./marked.js";
import { DECISIONS, readDecisions, saveDecision } from "./matches.js";
import { readSong } from "./songs.js";
import { createSpotifyClient } from "./spotify.js";

// Always the same one, so that the page still works after running the command again
const PORT = 8731;

// Where Spotify sends the user after asking for permission. The settings of the app on
// Spotify need the same address, but there the port does not matter.
const CALLBACK = "/callback";

const PAGE_FOLDER = path.join(import.meta.dirname, "review");
const PAGE_FILES = {
  "/": ["page.html", "text/html; charset=utf-8"],
  "/page.css": ["page.css", "text/css; charset=utf-8"],
  "/page.js": ["page.js", "text/javascript; charset=utf-8"],
};

// The player of Spotify is a script that needs `eval`, and a frame
const SPOTIFY_SCRIPTS = "https://open.spotify.com https://*.spotifycdn.com";
const HEADERS = {
  "Content-Security-Policy": [
    "default-src 'self'",
    `script-src 'self' 'unsafe-eval' ${SPOTIFY_SCRIPTS}`,
    "frame-src https://open.spotify.com",
    "img-src 'self' data:",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; "),
  // Other websites cannot use the songs
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cache-Control": "no-store",
};

const AUDIO_TYPES = {
  ".aac": "audio/aac",
  ".aif": "audio/aiff",
  ".aiff": "audio/aiff",
  ".flac": "audio/flac",
  ".m4a": "audio/mp4",
  ".mp3": "audio/mpeg",
  ".mp4": "audio/mp4",
  ".oga": "audio/ogg",
  ".ogg": "audio/ogg",
  ".opus": "audio/ogg",
  ".wav": "audio/wav",
};

// Error that the page shows to the user
class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// What the page needs to know about a song on Spotify
function describeTrack({ id, name, artists, album, duration_ms }) {
  return {
    uri: `spotify:track:${id}`,
    title: name,
    artist: artists.map(({ name }) => name).join(", "),
    album: album.name,
    year: album.release_date?.slice(0, 4),
    seconds: duration_ms / 1000,
  };
}

// Run tasks one at a time, in the order in which they come
function createQueue() {
  let last = Promise.resolve();
  return (task) => {
    last = last.then(task, task);
    return last;
  };
}

// Get what the page can ask for. It asks for the albums and the songs by their id, so it
// cannot get any other file.
function createReview(library, spotify, account) {
  // Spotify limits the requests, and two decisions cannot be written at once
  const askInTurn = createQueue();
  const saveInTurn = createQueue();

  const albums = new Map(library.map((album) => [getId(album.folder), album]));
  const songs = new Map(
    library.flatMap((album) =>
      album.songs.map(({ file }) => [getId(file), { file, album }])
    )
  );
  const choices = new Map(
    library.flatMap(getChoices).map((file) => [getId(file), file])
  );

  function find(items, id) {
    if (items.has(id)) return items.get(id);
    throw new RequestError(404, "This is not in the list. Reload this page.");
  }

  async function findSongs(album) {
    const songs = await Array.fromAsync(album.songs, readSong);
    // The last part of the address of a song on Spotify is its id
    const ids = songs.map(({ url }) => url.split("/").at(-1));
    const tracks = await spotify.getTracks(ids);
    return songs.map(({ name, file, artist, seconds }, i) => ({
      id: getId(file),
      name,
      artist,
      seconds,
      track: tracks[i] && describeTrack(tracks[i]),
    }));
  }

  // Get the songs of an album, each one with the one that the check found on Spotify
  async function getSongs(album) {
    album.found ??= askInTurn(() => findSongs(album)).catch((error) => {
      // So that the user can try again
      delete album.found;
      throw new RequestError(502, error.message);
    });
    return album.found;
  }

  // Get the song that Spotify has for one of the user
  async function getTrack(id) {
    const found = await getSongs(find(songs, id).album);
    const { track } = found.find((song) => song.id === id);
    if (!track) throw new RequestError(404, "Spotify does not have this song");
    return track;
  }

  // Find out which of these the user has in their library on Spotify
  async function getSaved(tracks) {
    try {
      if (!(await account.isAllowed())) return [];
      return await account.areSaved(tracks.map(({ uri }) => uri));
    } catch {
      // The user can listen to the songs without this
      return [];
    }
  }

  // Move to the trash what the user saw in the page. Returns what could not be moved.
  async function moveMarked(files) {
    const decisions = await readDecisions();
    if (files.some((file) => decisions?.get(file) !== "delete")) {
      throw new RequestError(
        409,
        "Nothing was moved, because what you marked has changed. Reload this page to see it."
      );
    }

    // The folders can change while the page is open, so look at them again. An album
    // that has other songs now is not what the user decided about.
    const isMarked = (file) => files.includes(file);
    const items = await getItems(await readLibrary(), isMarked);
    const failed = await moveItems(items);
    const found = new Set(items.flatMap(({ choices }) => choices));
    const error = "It changed after you opened the review. Run the command again.";
    return [
      ...failed,
      ...files.filter((file) => !found.has(file)).map((file) => ({ file, error })),
    ];
  }

  return {
    getFile: (id) => find(songs, id).file,

    // All the artists with their albums, without what takes time to get
    async getArtists() {
      const decisions = await readDecisions();
      const describe = (file, name) => ({
        id: getId(file),
        // An artist can have only songs, without an album
        name,
        decision: decisions?.get(file) ?? null,
      });

      // The user can delete some while the page is open
      const exists = (file) => fs.existsSync(file);
      const existing = library
        .filter((album) => getChoices(album).some(exists))
        .map(({ folder, artist, album, isComplete, songs, missing }) => ({
          ...describe(folder, album),
          artist,
          isComplete,
          songs: songs
            .filter(({ file }) => exists(file))
            .map(({ file, name }) => describe(file, name)),
          missing,
        }));
      return [...Map.groupBy(existing, ({ artist }) => artist)]
        .map(([name, albums]) => ({ name, albums }))
        .sort((a, b) => a.name.localeCompare(b.name));
    },

    async getSongs(id) {
      const found = await getSongs(find(albums, id));
      const tracks = found.flatMap(({ track }) => track ?? []);
      const saved = await getSaved(tracks);
      tracks.forEach((track, i) => {
        track.isSaved = saved[i] ?? false;
      });
      return found;
    },

    // Add a song to the library of the user on Spotify, or take it out. If the user has
    // to give permission first, returns the address to do it.
    async save(id, isSaved, callbackUrl) {
      if (typeof isSaved !== "boolean") {
        throw new RequestError(400, "Say if the song has to be saved");
      }
      const { uri } = await getTrack(id);
      if (!(await account.isAllowed())) {
        return { login: account.startLogin(callbackUrl, { id, uri, isSaved }) };
      }
      await account.setSaved(uri, isSaved);
      return {};
    },

    // Do what needed the permission, unless the user did not give it. Returns the place
    // of the page to go back to.
    async finishLogin(state, code) {
      const details = await account.finishLogin(state, code);
      if (!details) return "/";
      const { id, uri, isSaved } = details;
      if (code) await account.setSaved(uri, isSaved);
      return `/#${encodeURIComponent(find(songs, id).album.artist)}`;
    },

    async decide(id, decision) {
      const file = find(choices, id);
      if (decision !== null && !DECISIONS.includes(decision)) {
        throw new RequestError(400, "Unknown decision");
      }
      await saveInTurn(() => saveDecision(file, decision));
    },

    // Returns the ones that stay because they could not be moved, with the reason
    async moveToTrash(ids) {
      if (!Array.isArray(ids) || ids.length === 0) {
        throw new RequestError(400, "Say what has to be moved");
      }
      const files = ids.map((id) => find(choices, id));
      const failed = await saveInTurn(() => moveMarked(files));
      return failed.map(({ file, error }) => ({ id: getId(file), error }));
    },
  };
}

// Get the part of a file that the browser asks for, to jump to any moment of a song
function getRange(header, size) {
  const [, first, last] = header?.match(/^bytes=(\d*)-(\d*)$/) ?? [];
  if (!first && !last) return null;

  // "-500" are the last 500 bytes
  const start = first ? Number(first) : Math.max(size - Number(last), 0);
  const end = first && last ? Math.min(Number(last), size - 1) : size - 1;
  if (start > end) throw new RequestError(416, "The song ends before that");
  return { start, end };
}

async function sendSong({ headers }, response, file) {
  const { size } = await fs.promises.stat(file).catch(() => {
    throw new RequestError(404, "This file does not exist anymore");
  });
  const range = getRange(headers.range, size);
  const { start, end } = range ?? { start: 0, end: size - 1 };

  response.writeHead(range ? 206 : 200, {
    ...HEADERS,
    "Content-Type":
      AUDIO_TYPES[path.extname(file).toLowerCase()] ??
      "application/octet-stream",
    "Content-Length": end - start + 1,
    "Accept-Ranges": "bytes",
    ...(range && { "Content-Range": `bytes ${start}-${end}/${size}` }),
  });
  // The browser closes the connection when it has enough, and that is fine
  await pipeline(fs.createReadStream(file, { start, end }), response).catch(
    () => {}
  );
}

function sendJson(response, status, body) {
  response.writeHead(status, { ...HEADERS, "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
}

async function answer(request, response, review, origin) {
  const { method, headers } = request;
  // Another website can send its visitors here, but with its own address
  if (
    `http://${headers.host}` !== origin ||
    (headers.origin && headers.origin !== origin)
  ) {
    throw new RequestError(403, `Open ${origin} instead`);
  }

  const { pathname, searchParams } = new URL(request.url, origin);
  const [, type, id] =
    pathname.match(/^\/(albums|songs|decisions)\/(\w+)$/) ?? [];

  if (method === "GET" && PAGE_FILES[pathname]) {
    const [name, contentType] = PAGE_FILES[pathname];
    const content = await fs.promises.readFile(path.join(PAGE_FOLDER, name));
    response.writeHead(200, { ...HEADERS, "Content-Type": contentType });
    response.end(content);
  } else if (method === "GET" && pathname === "/artists") {
    sendJson(response, 200, await review.getArtists());
  } else if (method === "GET" && type === "albums") {
    sendJson(response, 200, await review.getSongs(id));
  } else if (method === "PUT" && type === "decisions") {
    const body = await json(request).catch(() => null);
    await review.decide(id, body?.decision);
    sendJson(response, 200, {});
  } else if (method === "POST" && pathname === "/trash") {
    const body = await json(request).catch(() => null);
    const failed = await review.moveToTrash(body?.ids);
    sendJson(response, 200, { failed, artists: await review.getArtists() });
  } else if (method === "GET" && type === "songs") {
    await sendSong(request, response, review.getFile(id));
  } else if (method === "PUT" && type === "songs") {
    const body = await json(request).catch(() => null);
    const callbackUrl = origin + CALLBACK;
    sendJson(response, 200, await review.save(id, body?.isSaved, callbackUrl));
  } else if (method === "GET" && pathname === CALLBACK) {
    const [state, code] = ["state", "code"].map((name) => searchParams.get(name));
    const location = await review.finishLogin(state, code);
    response.writeHead(303, { ...HEADERS, Location: location });
    response.end();
  } else {
    throw new RequestError(404, "Not found");
  }
}

async function startServer(review) {
  let origin;
  const server = http.createServer(async (request, response) => {
    try {
      await answer(request, response, review, origin);
    } catch (error) {
      if (response.headersSent) response.destroy();
      else sendJson(response, error.status ?? 500, { error: error.message });
    }
  });

  // Only this computer can reach it
  server.listen(PORT, "127.0.0.1");
  try {
    await once(server, "listening");
  } catch (error) {
    if (error.code !== "EADDRINUSE") throw error;
    // Another one that is free
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
  }

  origin = `http://127.0.0.1:${server.address().port}`;
  return origin;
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

async function main() {
  const config = await getConfig();
  if (!config) {
    throw new Error(
      "Configuration not found. Please run 'spotify-library-checker-configure' first."
    );
  }

  const library = await readLibrary().catch((error) => {
    if (error.code !== "ENOENT") throw error;
    throw new Error(
      `${error.path} not found. Please run 'spotify-library-checker' first.`
    );
  });
  if (library.length === 0) {
    console.log("There are no albums to review.");
    return;
  }

  const review = createReview(
    library,
    createSpotifyClient(config),
    createAccount(config)
  );
  const url = await startServer(review);
  console.log(`Review your ${library.length} albums at ${url}`);
  console.log("Press Ctrl+C here when you finish.");
  openInBrowser(url);
}

main().catch((error) => {
  console.error("Error:", error.message);
  process.exitCode = 1;
});
