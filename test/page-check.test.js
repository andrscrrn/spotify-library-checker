// The first two steps of the page: connecting to Spotify, and checking the music

import test from "node:test";
import assert from "node:assert/strict";
import { once } from "events";
import fs from "fs";
import http from "http";
import path from "path";
import timers from "timers/promises";
import {
  credentials,
  failed,
  foundAlbums,
  foundSongs,
  startFakeSpotify,
} from "./helpers/fake-spotify.js";
import { createSandbox } from "./helpers/sandbox.js";
import { getId } from "../lib/library.js";

// Start the page of someone who has these albums, and has already connected to Spotify
async function setUp(t, albums, answers, options) {
  const sandbox = createSandbox(t, { areListsInHome: true });
  sandbox.saveConfig(JSON.stringify(credentials));
  sandbox.addFolders(...albums);
  const spotify = await startFakeSpotify(t, answers);
  const { request } = await sandbox.startPage({ spotify, ...options });

  const getProgress = async (query = "") => (await request(`/check${query}`)).body;
  return {
    ...sandbox,
    spotify,
    request,
    getState: async () => (await request("/state")).body,
    getProgress,
    check: (body) =>
      request("/check", {
        method: "POST",
        body: { folder: sandbox.music, ...body },
      }),
    stop: () => request("/check", { method: "DELETE" }),

    // Wait until the check does something, or until it ends
    async waitFor(isDone = ({ isRunning }) => !isRunning) {
      for (;;) {
        const progress = await getProgress();
        if (isDone(progress)) return progress;
        assert.ok(progress.isRunning, "The check ended before");
        await timers.setTimeout(10);
      }
    },
  };
}

// A search that waits for its answer
function createAnswer() {
  const { promise, resolve } = Promise.withResolvers();
  return { search: promise, answer: resolve };
}

const names = (artists) =>
  artists.map(({ name, albums }) => [name, ...albums.map(({ name }) => name)]);

test("opens in the same place each time, or in another one if it is taken", async (t) => {
  const { startPage } = createSandbox(t);
  const server = http.createServer().listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const { port } = server.address();
  const urls = [];
  for (const end of [() => server.close(), (page) => page.stop(), (page) => page.stop()]) {
    const page = await startPage({ port });
    assert.equal((await page.request("/state")).status, 200);
    urls.push(page.url);
    await end(page);
  }
  const usual = `http://127.0.0.1:${port}`;
  assert.notEqual(urls[0], usual);
  assert.deepEqual(urls.slice(1), [usual, usual]);
});

test("connects to Spotify with the credentials that the user writes", async (t) => {
  const sandbox = createSandbox(t, { areListsInHome: true });
  const spotify = await startFakeSpotify(t);
  const { request } = await sandbox.startPage({ spotify });
  assert.deepEqual((await request("/state")).body, {
    isConnected: false,
    dashboardUrl: "https://developer.spotify.com/dashboard",
    redirectUri: "http://127.0.0.1:8731/callback",
    isChecking: false,
    lastCheck: null,
  });

  const connect = (body) => request("/credentials", { method: "PUT", body });
  const { clientId, clientSecret } = credentials;
  for (const [body, message] of [
    [undefined, /^Write the Client ID/],
    [{ clientId }, /^Write the Client ID/],
    [{ clientId: " ", clientSecret }, /^Write the Client ID/],
    [{ clientId: [clientId], clientSecret }, /^Write the Client ID/],
    [{ clientId, clientSecret: "wrong" }, /does not accept these codes/],
  ]) {
    const answer = await connect(body);
    assert.equal(answer.status, 400);
    assert.match(answer.body.error, message);
  }
  assert.equal(fs.existsSync(sandbox.configFile), false);

  // A copy can bring spaces along
  const copied = { clientId: ` ${clientId}\n`, clientSecret: `${clientSecret} ` };
  assert.equal((await connect(copied)).status, 200);
  const saved = JSON.parse(fs.readFileSync(sandbox.configFile, "utf-8"));
  assert.deepEqual(saved, credentials);
  assert.equal((await request("/state")).body.isConnected, true);

  // The user can use another app, but the last one stays until the new one works
  assert.equal((await connect({ clientId: "other", clientSecret })).status, 400);
  assert.equal((await request("/state")).body.isConnected, true);
});

test("does not save credentials that it could not try", async (t) => {
  const sandbox = createSandbox(t, { areListsInHome: true });
  const spotify = await startFakeSpotify(t);
  const { request } = await sandbox.startPage({ spotify });
  spotify.shutDown();
  const { status, body } = await request("/credentials", {
    method: "PUT",
    body: credentials,
  });
  assert.equal(status, 400);
  assert.match(body.error, /Something went wrong/);
  assert.equal(fs.existsSync(sandbox.configFile), false);
});

test("uses the new credentials at once", async (t) => {
  const { music, request, addFiles, saveReports, saveConfig } = await setUp(t, []);
  addFiles("Muse/Absolution/Hysteria.mp3");
  saveReports(["Muse"]);
  saveConfig(JSON.stringify({ ...credentials, clientSecret: "old" }));
  const album = `/albums/${getId(path.join(music, "Muse", "Absolution"))}`;
  await request("/artists");
  assert.match((await request(album)).body.error, /Spotify answered 400/);

  await request("/credentials", { method: "PUT", body: credentials });
  assert.equal((await request(album)).status, 200);
});

test("disconnects from Spotify, and keeps the rest", async (t) => {
  const sandbox = await setUp(t, ["Adele/19", "Muse/Absolution"], {
    "19 Adele": [foundAlbums("Adele - 19")],
  });
  const { configFile, music, request, getState, check, waitFor } = sandbox;
  const folder = path.dirname(configFile);
  const sessionFile = path.join(folder, "session.json");
  const disconnect = () => request("/credentials", { method: "DELETE" });
  await check();
  await waitFor();
  const ids = [getId(path.join(music, "Adele", "19"))];
  const body = { ids, decision: "keep" };
  assert.equal((await request("/decisions", { method: "PUT", body })).status, 200);
  const { lastCheck } = await getState();
  const readLists = () =>
    ["spotify_matches.txt", "song_matches.txt", "no_matches.txt", "review.txt"].map(
      sandbox.readReport
    );
  const lists = readLists();

  // It has to forget everything, or nothing
  fs.mkdirSync(sessionFile);
  const refused = await disconnect();
  assert.equal(refused.status, 500);
  assert.match(refused.body.error, /^You are still connected\. /);
  assert.equal((await getState()).isConnected, true);
  assert.equal((await request("/artists")).status, 200);
  fs.rmdirSync(sessionFile);

  fs.writeFileSync(sessionFile, "{}");
  assert.equal((await disconnect()).status, 200);
  assert.equal(fs.existsSync(configFile), false);
  assert.equal(fs.existsSync(sessionFile), false);
  assert.deepEqual(readLists(), lists);
  const state = await getState();
  assert.equal(state.isConnected, false);
  assert.deepEqual(state.lastCheck, lastCheck);
  for (const [target, options] of [
    ["/artists"],
    ["/check", { method: "POST", body: { folder: music } }],
  ]) {
    assert.equal((await request(target, options)).status, 409, target);
  }
  // Another tab can still have the button
  assert.equal((await disconnect()).status, 200);

  // The command of the terminal can connect it too, with another app
  const album = `/albums/${ids[0]}`;
  sandbox.saveConfig(JSON.stringify({ ...credentials, clientSecret: "old" }));
  assert.match((await request(album)).body.error, /Spotify answered 400/);
  await disconnect();
  sandbox.saveConfig(JSON.stringify(credentials));
  await request("/artists");
  assert.equal((await request(album)).status, 200);
});

test("stops the check if the user disconnects", async (t) => {
  const { search } = createAnswer();
  const { request, check, waitFor, getState, getProgress } = await setUp(
    t,
    ["Adele/19", "Muse/Absolution"],
    {
      "19 Adele": [foundAlbums("Adele - 19")],
      "Absolution Muse": [search, foundAlbums("Muse - Absolution")],
    }
  );
  await check();
  await waitFor(({ next }) => next === 3);
  await request("/credentials", { method: "DELETE" });
  const { isRunning, result } = await getProgress();
  assert.equal(isRunning, false);
  const stopped = { left: 1, isStopped: true, isSaved: true, error: null };
  assert.partialDeepStrictEqual(result, stopped);
  assert.partialDeepStrictEqual(await getState(), {
    isConnected: false,
    isChecking: false,
    lastCheck: { left: 1, hasAlbums: true },
  });

  await request("/credentials", { method: "PUT", body: credentials });
  await check({ isContinuing: true });
  assert.equal((await waitFor()).result.left, 0);
});

test("asks for what each step needs", async (t) => {
  const sandbox = createSandbox(t, { areListsInHome: true });
  sandbox.addFolders("Muse/Absolution");
  const { request } = await sandbox.startPage();
  const check = { method: "POST", body: { folder: sandbox.music } };

  const isRefused = async (message, ...args) => {
    const { status, body } = await request(...args);
    assert.equal(status, 409);
    assert.match(body.error, message);
  };
  for (const args of [["/check", check], ["/artists"], ["/albums/0"], ["/covers/0"]]) {
    await isRefused(/^Connect to Spotify first/, ...args);
  }

  sandbox.saveConfig(JSON.stringify(credentials));
  await isRefused(/^Check your music first/, "/artists");
  // The check of version 1 did not write the list of the songs
  sandbox.saveReports(["Muse"]);
  fs.rmSync(path.join(sandbox.lists, "song_matches.txt"));
  await isRefused(/^Check your music first/, "/artists");
  assert.equal((await request("/state")).body.lastCheck, null);

  sandbox.saveReports(["Muse"]);
  assert.deepEqual(names((await request("/artists")).body), [["Muse", "Absolution"]]);
});

test("suggests where the music is, and looks inside other folders", async (t) => {
  const { home, music, request, addFolders, saveReports } = await setUp(t, [
    "Muse/Absolution",
    "Adele/19",
  ]);
  assert.deepEqual((await request("/folders")).body, []);

  const usual = path.join(home, "Music", "Music", "Media.localized", "Music");
  fs.mkdirSync(path.dirname(usual), { recursive: true });
  fs.renameSync(music, usual);
  const content = {
    folder: usual,
    name: usual.replace(home, "~"),
    artists: 2,
    albums: 2,
    names: ["Adele", "Muse"],
    hasSongs: true,
  };
  assert.deepEqual((await request("/folders")).body, [content]);

  const look = (path) => request("/folder", { method: "POST", body: { path } });
  assert.deepEqual((await look(`"${usual}"`)).body, { ...content, suggestion: null });

  // The one of the last check goes before, wherever it is
  fs.mkdirSync(music);
  addFolders("Blur/13");
  saveReports(["Blur"], ["Someone Else"]);
  assert.deepEqual(
    (await request("/folders")).body.map(({ folder, names }) => [folder, names]),
    [
      [music, ["Blur"]],
      [usual, ["Adele", "Muse"]],
    ]
  );
  fs.rmSync(music, { recursive: true });
  // One that has the folder of the music somewhere inside
  assert.deepEqual((await look("~/Music")).body, {
    folder: path.join(home, "Music"),
    name: path.join("~", "Music"),
    artists: 1,
    albums: 1,
    names: ["Music"],
    hasSongs: false,
    suggestion: content,
  });

  for (const [path, message] of [
    [undefined, /^Write the path/],
    [music, /does not exist/],
    [`${usual}/Muse/Absolution/song.mp3`, /is not a directory/],
  ]) {
    const { status, body } = await look(path);
    assert.equal(status, 400);
    assert.match(body.error, message);
  }
});

test("opens the window of the system to choose a folder", async (t) => {
  const sandbox = createSandbox(t, { areListsInHome: true });
  sandbox.addFolders("Muse/Absolution");
  const { request } = await sandbox.startPage({ choice: sandbox.music });
  const { status, body } = await request("/dialog", { method: "POST" });
  assert.equal(status, 200);
  assert.partialDeepStrictEqual(body, {
    folder: sandbox.music,
    names: ["Muse"],
    suggestion: null,
  });

  // The user closes it
  const closed = await createSandbox(t, { areListsInHome: true }).startPage();
  assert.equal((await closed.request("/dialog", { method: "POST" })).body, null);
});

test("shows what the check finds while it runs", async (t) => {
  const { search, answer } = createAnswer();
  const { music, request, check, getProgress, getState, waitFor, ...sandbox } =
    await setUp(t, ["Adele/19", "Muse/Absolution", "Muse/Showbiz"], {
      "19 Adele": [foundAlbums("Adele - 19")],
      "Absolution Muse": [search],
    });
  assert.equal(await getProgress(), null);

  const { status, body } = await check();
  assert.equal(status, 200);
  assert.partialDeepStrictEqual(body, { folder: music, isRunning: true, result: null });
  const half = await waitFor(({ next }) => next === 3);
  assert.deepEqual(half.events, [
    { type: "artist", name: "Adele", number: 1, total: 2 },
    { type: "found", name: "19" },
    { type: "artist", name: "Muse", number: 2, total: 2 },
  ]);
  // The page only asks for what it does not have
  assert.deepEqual((await getProgress("?after=2")).events, half.events.slice(2));
  assert.equal((await getState()).isChecking, true);
  const another = await check();
  assert.equal(another.status, 409);
  assert.match(another.body.error, /There is a check running already/);

  answer(foundAlbums("Muse - Absolution"));
  const end = await waitFor();
  assert.deepEqual(end.events.slice(3), [
    { type: "found", name: "Absolution" },
    { type: "missing", name: "Showbiz" },
  ]);
  const result = { total: 2, left: 0, isStopped: false, isSaved: true, error: null };
  assert.deepEqual(end.result, result);

  const { isChecking, lastCheck } = await getState();
  assert.equal(isChecking, false);
  const { date, ...rest } = lastCheck;
  assert.ok(Math.abs(Date.now() - Date.parse(date)) < 60_000, date);
  assert.deepEqual(rest, {
    folder: music,
    name: music,
    summary: "Spotify has all the songs of 2 albums.",
    hasAlbums: true,
    undecided: 2,
    left: 0,
    isMissing: false,
  });
  assert.equal(
    sandbox.readReport("spotify_matches.txt"),
    sandbox.matchLine("Adele", "Adele - 19") +
      sandbox.matchLine("Muse/Absolution", "Muse - Absolution")
  );
  assert.deepEqual(names((await request("/artists")).body), [
    ["Adele", "19"],
    ["Muse", "Absolution"],
  ]);

  // What the user decides counts, and the albums that are not there anymore do not
  const ids = [getId(path.join(music, "Adele", "19"))];
  const decision = { method: "PUT", body: { ids, decision: "keep" } };
  assert.equal((await request("/decisions", decision)).status, 200);
  assert.equal((await getState()).lastCheck.undecided, 1);
  fs.rmSync(path.join(music, "Muse"), { recursive: true });
  assert.partialDeepStrictEqual((await getState()).lastCheck, {
    summary: "Spotify has all the songs of 1 album.",
    undecided: 0,
  });
});

test("stops the check, and goes on with it later", async (t) => {
  const { search } = createAnswer();
  const albums = ["Adele/19", "Muse/Absolution", "Radiohead/Kid A"];
  const { check, stop, getState, waitFor, request, ...sandbox } = await setUp(
    t,
    albums,
    {
      "19 Adele": [foundAlbums("Adele - 19")],
      "Absolution Muse": [search, foundAlbums("Muse - Absolution")],
      "Kid A Radiohead": [foundAlbums("Radiohead - Kid A")],
    }
  );
  // The page can ask for it when nothing runs
  assert.equal((await stop()).status, 200);
  await check();
  await waitFor(({ next }) => next === 3);
  assert.equal((await stop()).status, 200);

  const { events, result } = await waitFor();
  // Without an error because of what it was doing
  assert.equal(events.length, 3);
  assert.deepEqual(result, {
    total: 3,
    left: 2,
    isStopped: true,
    isSaved: true,
    error: null,
  });
  assert.equal((await getState()).lastCheck.left, 2);
  assert.deepEqual(names((await request("/artists")).body), [["Adele", "19"]]);

  await check({ isContinuing: true });
  const end = await waitFor();
  assert.deepEqual(end.events, [
    { type: "artist", name: "Muse", number: 2, total: 3 },
    { type: "found", name: "Absolution" },
    { type: "artist", name: "Radiohead", number: 3, total: 3 },
    { type: "found", name: "Kid A" },
  ]);
  assert.equal(end.result.left, 0);
  assert.equal((await getState()).lastCheck.left, 0);
  assert.equal(
    sandbox.readReport("spotify_matches.txt"),
    ["Adele - 19", "Muse - Absolution", "Radiohead - Kid A"]
      .map((name) => sandbox.matchLine(name.split(" - ")[0], name))
      .join("")
  );

  // Another one starts again
  await check();
  const { events: all } = await waitFor();
  assert.deepEqual(
    all.filter(({ type }) => type === "artist").map(({ name }) => name),
    ["Adele", "Muse", "Radiohead"]
  );
});

test("goes on with lists that have the path written in another way", async (t) => {
  const { check, waitFor, getState, saveReports, root, lists, music, request } = await setUp(
    t,
    ["Adele/19", "Blur/13", "Muse/Absolution"],
    { "Absolution Muse": [foundAlbums("Muse - Absolution")] }
  );
  const refused = await check({ isContinuing: true });
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /There is no check to go on with/);

  const link = path.join(root, "link");
  fs.symlinkSync(music, link, "junction");
  saveReports(["Adele", "Blur"]);
  for (const name of ["spotify_matches.txt", "song_matches.txt"]) {
    const file = path.join(lists, name);
    fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replaceAll(music, link));
  }
  const { folder, left } = (await getState()).lastCheck;
  assert.equal(folder, link);
  assert.equal(left, 1);

  await check({ isContinuing: true });
  const { events } = await waitFor();
  assert.deepEqual(events, [
    { type: "artist", name: "Muse", number: 3, total: 3 },
    { type: "found", name: "Absolution" },
  ]);
  assert.deepEqual(names((await request("/artists")).body), [
    ["Adele", "19"],
    ["Blur", "13"],
    ["Muse", "Absolution"],
  ]);
  assert.equal((await getState()).lastCheck.left, 0);

  // The drive is not connected
  fs.renameSync(music, `${music} 2`);
  await check({ isContinuing: true });
  assert.match((await waitFor()).result.error, /^This folder is not there now\./);
});

test("says why it could not check everything", async (t) => {
  const quotaExceeded = failed(429, "Too many requests", { reason: "QUOTA_EXCEEDED" });
  const { music, check, getState, waitFor, ...sandbox } = await setUp(
    t,
    ["Adele/19", "Muse/Absolution"],
    { "19 Adele": [foundAlbums("Adele - 19")], "Absolution Muse": [quotaExceeded] }
  );
  for (const [folder, message] of [
    [null, /^Write the path/],
    [`${music}/Gone`, /does not exist/],
  ]) {
    const { status, body } = await check({ folder });
    assert.equal(status, 400);
    assert.match(body.error, message);
  }

  await check();
  const { result } = await waitFor();
  assert.partialDeepStrictEqual(result, { left: 1, isStopped: false, isSaved: true });
  assert.match(result.error, /quota/i);
  assert.equal((await getState()).lastCheck.left, 1);

  // Spotify does not accept the credentials anymore
  const lists = sandbox.readReport("spotify_matches.txt");
  sandbox.saveConfig(JSON.stringify({ ...credentials, clientSecret: "changed" }));
  await check();
  const rejected = await waitFor();
  assert.deepEqual(rejected.events, []);
  assert.partialDeepStrictEqual(rejected.result, { isStopped: false, isSaved: false });
  assert.match(rejected.result.error, /Spotify answered 400/);
  assert.equal(sandbox.readReport("spotify_matches.txt"), lists);
});

test("shows the songs that Spotify does not have", async (t) => {
  const { music, request, addFiles, saveReports } = await setUp(t, ["Radiohead/Kid A"]);
  // There is nothing to say about an empty one
  fs.mkdirSync(path.join(music, "Blur", "Empty"), { recursive: true });
  addFiles(
    "Muse/Absolution/01 Hysteria.mp3",
    "Muse/Absolution/02 Demo.mp3",
    "Muse/Absolution/10 Outro.mp3",
    { name: "Muse/Absolution/cover.jpg", content: "" },
    "Adele/Hello.mp3",
    "Blur/13/a.mp3",
    "Blur/Parklife/CD 1/b.mp3",
    // The check does not look for the ones next to the albums or to the artists, but they
    // stay too
    "Blur/Song 2.mp3",
    "Coffee & TV.mp3",
    { name: "playlist.m3u", content: "" },
    { name: "iTunes Library.itl", content: "" },
    "Radiohead/...Live.mp3",
    { name: "Radiohead/photo.jpg", content: "" }
  );
  const hysteria = "Muse/Absolution/01 Hysteria.mp3";
  const lacking = ["Muse/Absolution", "Adele", "Blur", "Gone"];
  saveReports(["Radiohead/Kid A"], lacking, [hysteria]);

  const loose = { name: null, size: 1, isSkipped: true };
  assert.deepEqual((await request("/missing")).body, [
    { artist: null, ...loose, missing: ["Coffee & TV.mp3"] },
    { artist: "Adele", name: null, size: 1, missing: ["Hello.mp3"] },
    { artist: "Blur", name: "13", size: 1, missing: ["a.mp3"] },
    { artist: "Blur", name: "Parklife", size: 1, missing: ["b.mp3"] },
    { artist: "Blur", ...loose, missing: ["Song 2.mp3"] },
    {
      artist: "Muse",
      name: "Absolution",
      size: 3,
      missing: ["02 Demo.mp3", "10 Outro.mp3"],
    },
    { artist: "Radiohead", ...loose, missing: ["...Live.mp3"] },
  ]);
});

test("shows the cover of each album", async (t) => {
  const { music, request, addFiles, saveReports } = await setUp(t, []);
  const picture = (type) => ({ type, content: "picture" });
  addFiles(
    { name: "Adele/19/1.mp3", picture: picture("image/jpeg") },
    { name: "Adele/19/cover.png", content: "another one" },
    { name: "Adele/21/1.mp3", picture: picture("PNG") },
    "Adele/25/1.mp3",
    { name: "Adele/25/Folder.JPG", content: "a file" },
    // It could have code
    { name: "Adele/29/1.mp3", picture: picture("image/svg+xml") },
    { name: "Adele/29/cover.svg", content: "<svg>" },
    "Adele/30/1.mp3"
  );
  saveReports(["Adele"]);

  const covers = [];
  for (const album of ["19", "21", "25", "29", "30", "Gone"]) {
    const id = getId(path.join(music, "Adele", album));
    const { status, headers, body } = await request(`/covers/${id}`);
    const type = headers["content-type"];
    covers.push(status === 200 ? `${type}: ${body}` : status);
  }
  assert.deepEqual(covers, [
    "image/jpeg: picture",
    "image/png: picture",
    "image/jpeg: a file",
    404,
    404,
    404,
  ]);
});

test("sees the lists of another check that runs in the terminal", async (t) => {
  const { request, getState, music, lists, addFolders, saveReports } = await setUp(t, [
    "Muse/Absolution",
  ]);
  saveReports(["Muse"]);
  const getNames = async () => names((await request("/artists")).body);
  assert.deepEqual(await getNames(), [["Muse", "Absolution"]]);

  addFolders("Adele/19");
  saveReports(["Adele", "Muse"]);
  assert.deepEqual(await getNames(), [
    ["Adele", "19"],
    ["Muse", "Absolution"],
  ]);
  const album = `/albums/${getId(path.join(music, "Adele", "19"))}`;
  assert.equal((await request(album)).body[0].track.title, "song");

  // Or that the user deletes
  fs.rmSync(path.join(lists, "spotify_matches.txt"));
  assert.equal((await getState()).lastCheck, null);
  assert.equal((await request("/artists")).status, 409);
});

test("asks for the songs of an album again if another check found others", async (t) => {
  const { request, music, lists, saveReports, songLine, addFiles } = await setUp(t, []);
  const file = "Muse/Absolution/Hysteria.mp3";
  addFiles(file);
  saveReports(["Muse"]);
  const getTitle = async () => {
    const id = getId(path.join(music, "Muse", "Absolution"));
    return (await request(`/albums/${id}`)).body[0].track.title;
  };
  assert.equal(await getTitle(), "Hysteria");

  const line = songLine(file, "Muse - Hysteria (Live)");
  fs.writeFileSync(path.join(lists, "song_matches.txt"), line);
  await request("/artists");
  assert.equal(await getTitle(), "Hysteria (Live)");
});

test("says if the folder of the last check is not there", async (t) => {
  const { request, music, check, getState, waitFor } = await setUp(
    t,
    ["Adele/19", "Muse/Absolution"],
    {
      "19 Adele": [foundAlbums("Adele - 19")],
      "Adele - 19": [foundSongs("Adele - song")],
    }
  );
  await check();
  await waitFor();
  fs.renameSync(music, `${music} 2`);
  assert.partialDeepStrictEqual((await getState()).lastCheck, {
    folder: music,
    summary:
      "This folder is not there now. If it is in another drive, connect it and try again.",
    hasAlbums: false,
    undecided: 0,
    left: 0,
    isMissing: true,
  });
  assert.deepEqual((await request("/artists")).body, []);

  fs.renameSync(`${music} 2`, music);
  assert.partialDeepStrictEqual((await getState()).lastCheck, {
    hasAlbums: true,
    isMissing: false,
  });
});

test("does not let other websites use the first steps", async (t) => {
  const { request, music, configFile, spotify, getProgress } = await setUp(
    t,
    ["Muse/Absolution"],
    {},
    { choice: "/" }
  );
  const saved = fs.readFileSync(configFile, "utf-8");
  for (const [target, method, body] of [
    ["/state", "GET"],
    ["/folders", "GET"],
    ["/missing", "GET"],
    ["/folder", "POST", { path: music }],
    ["/dialog", "POST"],
    ["/check", "POST", { folder: music }],
    ["/check", "DELETE"],
    ["/credentials", "PUT", credentials],
    ["/credentials", "DELETE"],
  ]) {
    for (const headers of [{ Host: "example.com" }, { Origin: "https://example.com" }]) {
      const { status } = await request(target, { method, headers, body });
      assert.equal(status, 403, `${method} ${target}`);
    }
  }
  assert.equal(await getProgress(), null);
  assert.deepEqual(spotify.searches, []);
  assert.equal(fs.readFileSync(configFile, "utf-8"), saved);
});
