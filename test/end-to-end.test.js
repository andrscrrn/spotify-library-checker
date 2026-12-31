import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import {
  credentials,
  found,
  foundAlbums,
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
  assert.match(output, /Move "Muse" .*\(Spotify match: Muse - Absolution, /);
  assert.match(output, /Move "Kid A" .*\(Spotify match: Radiohead - Kid A, /);
  assert.deepEqual(fs.readdirSync(sandbox.music), ["Radiohead", "Unknown Band"]);
  assert.deepEqual(fs.readdirSync(path.join(sandbox.music, "Radiohead")), [
    "My Mixtape",
  ]);
  assert.equal(fs.readdirSync(sandbox.trash).length, 3);
});
