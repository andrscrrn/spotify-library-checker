// Where the lists are: in the folder of the program, so that the user can go on from any
// other one, or in the current folder if the check of a music folder wrote them there

import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import timers from "timers/promises";
import {
  credentials,
  failed,
  foundAlbums,
  startFakeSpotify,
} from "./helpers/fake-spotify.js";
import { createSandbox } from "./helpers/sandbox.js";
import { getId } from "../lib/library.js";

const LISTS = ["no_matches.txt", "song_matches.txt", "spotify_matches.txt"];
const hasPermissions = process.platform !== "win32" && process.getuid() !== 0;

// Create a sandbox with these albums, for someone who has already connected to Spotify, and
// with another folder to run the commands from
async function setUp(t, albums, answers) {
  const sandbox = createSandbox(t, { areListsInHome: true });
  sandbox.saveConfig(JSON.stringify(credentials));
  sandbox.addFolders(...albums);
  const spotify = await startFakeSpotify(t, answers);
  const other = path.join(sandbox.root, "other");
  fs.mkdirSync(other);

  const read = (folder, name) => fs.readFileSync(path.join(folder, name), "utf-8");
  return {
    ...sandbox,
    spotify,
    other,
    read,
    // Get everything that the lists of the program say
    readAll: () => LISTS.map((name) => read(sandbox.lists, name)),
    // Get the folders of the music that a list has
    readFolders: (folder, name = "spotify_matches.txt") =>
      read(folder, name)
        .split("\n")
        .filter(Boolean)
        .map((line) => path.relative(sandbox.music, line.split("\t")[0]))
        .sort(),
    // Check the music in the page
    async check({ request }) {
      const body = { folder: sandbox.music };
      await request("/check", { method: "POST", body });
      for (;;) {
        const { isRunning, result } = (await request("/check")).body;
        if (!isRunning) return result;
        await timers.setTimeout(10);
      }
    },
    async mark({ request }, artist, album) {
      const ids = [getId(path.join(sandbox.music, artist, album))];
      const body = { ids, decision: "delete" };
      assert.equal((await request("/decisions", { method: "PUT", body })).status, 200);
    },
  };
}

test("keeps the lists of the page in the folder of the program", async (t) => {
  const { cwd, other, lists, music, trash, spotify, startPage, run, ...sandbox } =
    // With a single artist, the lists do not say which one is the music folder
    await setUp(t, ["Muse/Absolution", "Muse/My Mixtape"], {
      "Absolution Muse": [foundAlbums("Muse - Absolution")],
    });
  // This one is not a list, but a file of the user with the same name
  fs.writeFileSync(path.join(cwd, "review.txt"), "It was a great concert\n");

  const page = await startPage({ spotify });
  assert.match(page.output, /^It saves .* in ~[\\/]\.spotify-library-checker$/m);
  assert.partialDeepStrictEqual(await sandbox.check(page), { isSaved: true, left: 0 });
  await sandbox.mark(page, "Muse", "Absolution");
  await page.stop();
  assert.deepEqual(fs.readdirSync(cwd), ["review.txt"]);
  assert.equal(sandbox.read(cwd, "review.txt"), "It was a great concert\n");
  assert.deepEqual(
    fs.readdirSync(lists).sort(),
    ["checks.json", "config.json", "review.txt", ...LISTS].sort()
  );

  // The user goes on from another folder, in the page or in the terminal
  const again = await startPage({ spotify, currentFolder: other });
  const { lastCheck } = (await again.request("/state")).body;
  assert.partialDeepStrictEqual(lastCheck, { folder: music, undecided: 0, left: 0 });
  const { output } = await run("spotify-checker-delete.js", {
    currentFolder: other,
    answers: ["y"],
  });
  assert.match(output, /Move 1 folder to the trash\? \[y\/N\] /);
  assert.deepEqual(fs.readdirSync(trash), ["Absolution"]);
  assert.deepEqual(fs.readdirSync(other), []);
});

test("writes the lists of a music folder in the current one", async (t) => {
  const { cwd, other, music, spotify, saveReports, run, readFolders, readAll } =
    await setUp(t, ["Adele/19", "Muse/Absolution"], {
      "19 Adele": [foundAlbums("Adele - 19"), foundAlbums("Adele - 19")],
      "Absolution Muse": [
        foundAlbums("Muse - Absolution"),
        foundAlbums("Muse - Absolution"),
      ],
    });
  saveReports(["Adele"]);
  const others = readAll();

  for (const [currentFolder, ...args] of [
    [cwd, music],
    // There is nothing there to go on with
    [other, "--continue", music],
  ]) {
    const { output } = await run("index.js", { args, spotify, currentFolder });
    assert.match(output, /^To go on, run one of these in this same folder:$/m);
    assert.deepEqual(readFolders(currentFolder), ["Adele", "Muse"]);
  }
  // The ones of the program stay as they were
  assert.deepEqual(readAll(), others);
});

test("uses the lists of the current folder if it has some", async (t) => {
  const { cwd, lists, trash, spotify, saveReports, startPage, run, ...sandbox } =
    await setUp(t, ["Adele/19", "Muse/Absolution"], {
      "19 Adele": [foundAlbums("Adele - 19")],
    });
  saveReports(["Muse"]);
  for (const name of LISTS) fs.renameSync(path.join(lists, name), path.join(cwd, name));
  saveReports(["Adele"]);
  const others = sandbox.readAll();

  const page = await startPage({ spotify });
  assert.ok(page.output.includes(`what you decide, in ${cwd}\n`), page.output);
  const artists = (await page.request("/artists")).body;
  assert.deepEqual(
    artists.map(({ name }) => name),
    ["Muse"]
  );
  await sandbox.mark(page, "Muse", "Absolution");
  const marked = path.join("Muse", "Absolution");
  assert.deepEqual(sandbox.readFolders(cwd, "review.txt"), [marked]);
  await page.stop();

  const guide = await run("index.js", { args: ["--cli"], spotify, answers: ["5"] });
  assert.ok(guide.output.endsWith(`run this again in this folder: ${cwd}\n`));
  const { output } = await run("index.js", { args: ["--continue"], spotify });
  assert.deepEqual(output.match(/(?<=Checking artist: )\w+/g), ["Adele"]);
  assert.match(output, /^To go on, run one of these in this same folder:$/m);
  assert.deepEqual(sandbox.readFolders(cwd), ["Adele", "Muse"]);

  await run("spotify-checker-delete.js", { answers: ["y"] });
  assert.deepEqual(fs.readdirSync(trash), ["Muse"]);
  assert.deepEqual(sandbox.readAll(), others);
  assert.equal(fs.existsSync(path.join(lists, "review.txt")), false);
});

test("goes on with the lists of the program from any folder", async (t) => {
  const { cwd, lists, spotify, saveReports, run, readFolders } = await setUp(
    t,
    ["Adele/19", "Muse/Absolution"],
    {
      "Absolution Muse": [
        failed(429, "Quota exceeded", { reason: "QUOTA_EXCEEDED" }),
        foundAlbums("Muse - Absolution"),
      ],
    }
  );
  saveReports(["Adele"]);
  const guide = await run("index.js", { args: ["--cli"], spotify, answers: ["5"] });
  assert.match(guide.output, /1\. Go on with the check: 1 artist left\n/);
  assert.ok(guide.output.endsWith("\nTo go on another day, run this again\n"));

  const goOn = () => run("index.js", { args: ["--continue"], spotify });
  const refused = await goOn();
  assert.match(refused.output, /, run this:\n  spotify-library-checker --continue$/m);
  const { output } = await goOn();
  assert.deepEqual(output.match(/(?<=Checking artist: )\w+/g), ["Muse"]);
  assert.match(output, /^To go on, run one of these:$/m);
  assert.deepEqual(readFolders(lists), ["Adele", "Muse"]);
  assert.deepEqual(fs.readdirSync(cwd), []);
});

test(
  "only needs to write in the folder of the program",
  { skip: !hasPermissions && "Permissions do not stop this user" },
  async (t) => {
    const { cwd, lists, spotify, startPage, check } = await setUp(t, ["Adele/19"], {
      "19 Adele": [foundAlbums("Adele - 19")],
    });
    const page = await startPage({ spotify });
    const checkWithout = async (folder) => {
      fs.chmodSync(folder, 0o500);
      const result = await check(page);
      fs.chmodSync(folder, 0o700);
      return result;
    };
    const error = `Cannot write the lists in ${lists}`;
    assert.partialDeepStrictEqual(await checkWithout(lists), { isSaved: false, error });
    assert.deepEqual(spotify.searches, []);
    const found = { isSaved: true, left: 0, error: null };
    assert.partialDeepStrictEqual(await checkWithout(cwd), found);
  }
);
