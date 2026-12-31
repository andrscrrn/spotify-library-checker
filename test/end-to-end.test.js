import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import {
  credentials,
  found,
  foundAlbums,
  foundSongs,
  foundTracks,
  startFakeSpotify,
} from "./helpers/fake-spotify.js";
import { createSandbox } from "./helpers/sandbox.js";

test("configures, checks the library and moves to the trash what the user confirms", async (t) => {
  const sandbox = createSandbox(t);
  // An accented name stored as macOS does must survive the whole trip
  const accented = "Sigur Rós".normalize("NFD");
  sandbox.addFolders(
    "Muse/Absolution",
    "Radiohead/Kid A",
    "Radiohead/My Mixtape",
    accented,
    "Unknown Band"
  );
  const spotify = await startFakeSpotify(t, {
    "Absolution Muse": [foundAlbums("Muse - Absolution")],
    "Kid A Radiohead": [foundAlbums("Radiohead - Kid A")],
    "Unknown Band": [found()],
  });

  await sandbox.run("configure.js", {
    answers: [credentials.clientId, credentials.clientSecret],
  });
  const check = await sandbox.run("index.js", {
    args: [sandbox.music],
    spotify,
  });
  assert.equal(check.code, 0, check.output);
  const { output } = await sandbox.run("spotify-checker-delete.js", {
    answers: ["y", "y", "y"],
  });

  assert.match(output, /Found 3 folders to process/);
  assert.match(output, /Spotify match: Muse - Absolution, .*\n.*\nMove "Muse" /);
  assert.match(output, /Spotify match: Radiohead - Kid A, .*\n.*\nMove "Kid A" /);
  assert.deepEqual(fs.readdirSync(sandbox.music), ["Radiohead", "Unknown Band"]);
  assert.deepEqual(fs.readdirSync(path.join(sandbox.music, "Radiohead")), [
    "My Mixtape",
  ]);
  assert.equal(fs.readdirSync(sandbox.trash).length, 3);
});

test("configures, checks, reviews and moves to the trash what the user marks", async (t) => {
  const sandbox = createSandbox(t);
  const accented = "Sigur Rós".normalize("NFD");
  sandbox.addFolders("Muse/Absolution", "Muse/Showbiz", "Unknown Band");
  sandbox.addFiles(
    `${accented}/song.mp3`,
    "Radiohead/Kid A/Idioteque.mp3",
    "Radiohead/Kid A/My Demo.mp3",
    "Radiohead/Kid A/Optimistic.mp3"
  );
  const answers = {
    "Absolution Muse": () => foundAlbums("Muse - Absolution"),
    "Showbiz Muse": () => foundAlbums("Muse - Showbiz"),
    "Kid A Radiohead": () => foundAlbums("Radiohead - Kid A"),
    "Radiohead - Kid A": () => foundSongs("Radiohead - Optimistic"),
    "Idioteque Radiohead": () => foundTracks("Radiohead - Idioteque"),
    "song Sigur Rós": () => foundTracks("Sigur Rós - song"),
    "Unknown Band": () => found(),
  };
  const spotify = await startFakeSpotify(
    t,
    Object.fromEntries(
      Object.entries(answers).map(([query, answer]) => [
        query,
        // The check runs twice
        [answer(), answer()],
      ])
    )
  );
  const check = () =>
    sandbox.run("index.js", { args: [sandbox.music], spotify });

  await sandbox.run("configure.js", {
    answers: [credentials.clientId, credentials.clientSecret],
  });
  await check();

  const { request, stop } = await sandbox.startPage({ spotify });
  const artists = (await request("/artists")).body;
  assert.deepEqual(
    artists.map(({ name }) => name),
    ["Muse", "Radiohead", "Sigur Rós"]
  );
  const [[absolution], [kidA], [sigurRos]] = artists.map(({ albums }) => albums);
  const titles = [];
  for (const { id } of [absolution, kidA, sigurRos]) {
    const songs = (await request(`/albums/${id}`)).body;
    titles.push(songs.map(({ track }) => track.title));
  }
  assert.deepEqual(titles, [["song"], ["Idioteque", "Optimistic"], ["song"]]);

  // Of the album that Spotify does not have complete, only a song
  assert.deepEqual(kidA.missing, ["My Demo.mp3"]);
  const ids = [absolution, kidA.songs[1], sigurRos].map(({ id }) => id);
  const body = { ids, decision: "delete" };
  assert.equal((await request("/decisions", { method: "PUT", body })).status, 200);
  await stop();

  // Another check does not forget what the user decided
  await check();
  const { code, output } = await sandbox.run("spotify-checker-delete.js", {
    answers: ["y"],
  });
  assert.match(output, /Move 2 folders and 1 song to the trash\?/);
  assert.match(output, /You have not decided yet: 1 album and 1 song/);
  assert.equal(code, 0);
  assert.deepEqual(fs.readdirSync(sandbox.music), [
    "Muse",
    "Radiohead",
    "Unknown Band",
  ]);
  assert.deepEqual(fs.readdirSync(path.join(sandbox.music, "Muse")), [
    "Showbiz",
  ]);
  assert.deepEqual(
    fs.readdirSync(path.join(sandbox.music, "Radiohead", "Kid A")),
    ["Idioteque.mp3", "My Demo.mp3"]
  );
  assert.equal(fs.readdirSync(sandbox.trash).length, 3);
});
