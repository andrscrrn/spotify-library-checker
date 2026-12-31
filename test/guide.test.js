// The mode that does everything in the terminal

import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import {
  credentials,
  foundAlbums,
  startFakeSpotify,
} from "./helpers/fake-spotify.js";
import { createSandbox } from "./helpers/sandbox.js";

const DECIDE = "Decide here, folder by folder, what goes to the trash";
const MOVE = "Move to the trash what you marked in the page";
const LISTEN = "Listen to them in your browser, next to the ones on Spotify, and decide";
const CHECK = "Check everything again, or another folder";
const FINISH = "Finish";
const NO_ARTISTS = "This is not a music folder. It needs a folder for each artist inside.\n";

const findAdele = () => ({ "19 Adele": [foundAlbums("Adele - 19")] });
const findMuse = () => ({ "Absolution Muse": [foundAlbums("Muse - Absolution")] });

// Create a sandbox with these albums, for someone who has already connected to Spotify
async function setUp(t, albums, answers) {
  const sandbox = createSandbox(t, { areListsInHome: true });
  sandbox.saveConfig(JSON.stringify(credentials));
  sandbox.addFolders(...albums);
  const spotify = await startFakeSpotify(t, answers);
  const run = ({ folder = [], ...options }) =>
    sandbox.run("index.js", { spotify, args: ["--cli", ...folder], ...options });
  return { ...sandbox, spotify, run };
}

// Get the actions that it offered the last time
function getActions(output) {
  const [, list] = output.split("What do you want to do?\n\n").slice(-2);
  const [lines] = list.split("\n\n");
  return lines.split("\n").map((line) => line.replace(/^ +\d\. /, ""));
}

const read = (folder) =>
  fs
    .readdirSync(folder, { recursive: true })
    .filter((name) => name.endsWith(".mp3"))
    .map((name) => path.dirname(name).replaceAll(path.sep, "/"))
    .sort();

test("does everything in the terminal, step by step", async (t) => {
  const { run, configFile, home, music, trash } = await setUp(
    t,
    ["Adele/19", "Muse/Absolution", "Muse/My Mixtape"],
    { ...findAdele(), ...findMuse() }
  );
  fs.rmSync(configFile);
  // Where the Music app of macOS keeps it
  const usual = path.join(home, "Music", "Music", "Media.localized", "Music");
  fs.mkdirSync(path.dirname(usual), { recursive: true });
  fs.renameSync(music, usual);

  const { clientId, clientSecret } = credentials;
  const { code, output } = await run({
    // The first folder, to check it, to decide here, about both of them, and to finish
    answers: [clientId, clientSecret, "", "", "1", "n", "y", "4"],
  });
  const [question, content] = output.match(/^.*Where is your music\?[^]*?\[1\]: |^\d+ artists.*$/gm);
  assert.match(question, /^  1\. ~.Music.Music.Media\.localized.Music \(2 artists\)$/m);
  assert.equal(content, "2 artists and 3 albums: Adele, Muse");
  assert.match(output, /Check this folder\? \[Y\/n\] /);
  assert.match(output, /Processing complete!\nSpotify has all the songs of 2 albums\.\n/);
  assert.deepEqual(getActions(output), [DECIDE, LISTEN, CHECK, FINISH]);
  assert.ok(output.endsWith("\nTo go on another day, run this again\n"), output);
  assert.equal(code, 0);
  assert.deepEqual(read(trash), ["Absolution"]);
  assert.deepEqual(read(usual), ["Adele/19", "Muse/My Mixtape"]);
});

test("asks for the credentials until they work", async (t) => {
  const { run, music, configFile } = await setUp(t, ["Adele/19"], findAdele());
  fs.rmSync(configFile);
  const { clientId, clientSecret } = credentials;
  const { output } = await run({
    folder: [music],
    answers: ["", "", clientId, "wrong", clientId, clientSecret, "", "4"],
  });
  assert.match(output, /Both the Client ID and the Client secret are required/);
  assert.match(output, /does not accept these codes/);
  assert.equal(output.match(/Client secret: /g).length, 3);
  // It only asks if the folder that the user wrote is the right one
  assert.doesNotMatch(output, /Where is your music/);
  assert.match(output, /Processing complete!/);
  assert.deepEqual(JSON.parse(fs.readFileSync(configFile, "utf-8")), credentials);

  // But it ends if nobody answers
  fs.rmSync(configFile);
  const ended = await run({ answers: [clientId] });
  assert.match(ended.output, /The input ended without an answer/);
  assert.equal(ended.code, 1);
});

test("asks for the folder until it is the right one", async (t) => {
  const { run, root, music } = await setUp(t, ["Adele/19", "Muse/Absolution"]);
  const above = path.join(root, "above");
  const [empty, others] = ["empty", "others"].map((name) => path.join(root, name));
  for (const folder of [above, empty, path.join(others, "Photos", "2026")]) {
    fs.mkdirSync(folder, { recursive: true });
  }
  fs.renameSync(music, path.join(above, "My Music"));

  const { output } = await run({
    answers: [
      "",
      // There is nothing to choose with a number
      "1",
      empty,
      // It has no songs, so Enter is a no
      others,
      "",
      // The music is inside this one
      above,
      "n",
      // As the terminal writes what the user drags
      `${above}/My\\ Music `,
      "",
      "2",
    ],
  });
  // The errors can come after the next question, because they use another output
  for (const text of [
    "Write the path of a folder.\n",
    "The provided directory does not exist.\n",
    NO_ARTISTS,
    "1 artist and 1 album: Photos\nThere are no songs in its artist folders.\n",
    `The artists seem to be in ${path.join(above, "My Music")}\n`,
  ]) {
    assert.ok(output.includes(text), text);
  }
  assert.deepEqual(output.match(/(?<=Check this folder\? ).*(?=] )/g), [
    "[y/N",
    "[Y/n",
    "[Y/n",
  ]);
  assert.deepEqual(output.match(/(?<=Checking artist: )\w+/g), ["Adele", "Muse"]);

  // There is nothing to move or to listen to
  assert.match(output, /Spotify has none of the songs in this folder/);
  assert.deepEqual(getActions(output), [CHECK, FINISH]);
});

test("looks inside the folder that the user wrote", async (t) => {
  const { run, root, home, music, spotify } = await setUp(
    t,
    ["Adele/19", "Muse/Absolution"],
    findAdele()
  );
  // What the user has at home is not music
  fs.mkdirSync(path.join(home, "Documents", "Taxes"), { recursive: true });
  const atHome = await run({ folder: [home] });
  assert.ok(atHome.output.includes(`${NO_ARTISTS}\nWhere is your music?`), atHome.output);
  assert.equal(atHome.code, 1);

  // The music is inside this one, next to something else that can be music too
  const above = path.join(root, "above");
  fs.mkdirSync(path.join(above, "Podcasts", "Show"), { recursive: true });
  fs.writeFileSync(path.join(above, "Podcasts", "Show", "1.mp3"), "");
  const inside = path.join(above, "My Music");
  fs.renameSync(music, inside);
  const both = await run({ folder: [above], answers: ["n", "n"] });
  const shown = (folder, content) => `\n${folder}\n${content}\n\nCheck this folder? [Y/n] `;
  assert.ok(
    both.output.includes(
      `The artists seem to be in ${inside}\n${shown(
        inside,
        "2 artists and 2 albums: Adele, Muse"
      )}${shown(above, "2 artists and 3 albums: My Music, Podcasts")}`
    ),
    both.output
  );
  assert.match(both.output, /Where is your music/);
  assert.deepEqual(spotify.searches, []);

  const { output } = await run({ folder: [above], answers: ["", "4"] });
  assert.deepEqual(output.match(/(?<=Checking artist: )\w+/g), ["Adele", "Muse"]);
});

test("does not check the same folder again until the user says it", async (t) => {
  const { run, root, music, saveReports, readReport } = await setUp(
    t,
    ["Adele/19", "Muse/Absolution"],
    findMuse()
  );
  saveReports(["Adele"]);
  const lists = readReport("spotify_matches.txt");
  const link = path.join(root, "link");
  fs.symlinkSync(music, link, "junction");
  for (const folder of [music, link]) {
    const { output } = await run({ folder: [folder], answers: ["5"] });
    assert.ok(output.includes(`Last check: ${music}\n`), output);
    assert.match(output, /1\. Go on with the check: 1 artist left\n/);
    assert.doesNotMatch(output, /Checking artist/);
  }

  // Another one replaces it
  const other = path.join(root, "other");
  fs.cpSync(path.join(music, "Muse"), path.join(other, "Muse"), { recursive: true });
  const { output } = await run({ folder: [other], answers: ["n"] });
  assert.match(
    output,
    /1 artist and 1 album: Muse\nIt replaces the last check\. What you decided .* stays\.\n/
  );
  assert.ok(output.includes(`  1. ${music} (2 artists)\n`), output);
  assert.equal(readReport("spotify_matches.txt"), lists);

  await run({ folder: [other], answers: ["", "4"] });
  const [line] = readReport("spotify_matches.txt").split("\t");
  assert.equal(line, path.join(other, "Muse"));
});

test("goes on with the last check only from its actions", async (t) => {
  const { run, saveReports, spotify } = await setUp(t, ["Adele/19", "Muse/Absolution"]);
  saveReports(["Adele"]);
  const { code, output } = await run({ folder: ["--continue"] });
  assert.match(output, /--cli offers to go on with the last check/);
  assert.equal(code, 1);
  assert.deepEqual(spotify.searches, []);
});

test("only takes the numbers of the actions", async (t) => {
  const { run, saveReports, trash } = await setUp(t, ["Adele/19"]);
  saveReports(["Adele"]);
  const { code, output } = await run({ answers: ["0", "5", "1.5", "y", " 4 "] });
  assert.equal(output.match(/Write a number from 1 to 4\./g).length, 4);
  assert.equal(code, 0);
  assert.deepEqual(read(trash), []);
});

test("starts where the user left it", async (t) => {
  const { run, music, saveReports, readReport } = await setUp(
    t,
    ["Adele/19", "Muse/Absolution"],
    findMuse()
  );
  saveReports(["Adele"]);
  const { output } = await run({ answers: ["1", "4"] });
  assert.ok(output.includes(`Last check: ${music}\nSpotify has all the songs of 1 album.\n`));
  assert.match(output, /1\. Go on with the check: 1 artist left\n/);
  assert.deepEqual(output.match(/Checking artist: .*/g), ["Checking artist: Muse (2 of 2)"]);
  assert.equal(readReport("spotify_matches.txt").split("\n").length, 3);
  assert.deepEqual(getActions(output), [DECIDE, LISTEN, CHECK, FINISH]);

  // All of them are in the trash
  const moved = await run({ answers: ["1", "y", "y", "2"] });
  assert.deepEqual(read(music), []);
  assert.deepEqual(getActions(moved.output), [CHECK, FINISH]);
  const again = await run({ answers: ["2"] });
  assert.match(again.output, /The songs that Spotify has are not there anymore/);

  // Or in a drive that is not connected
  fs.rmSync(music, { recursive: true });
  const missing = await run({ answers: ["2"] });
  assert.match(missing.output, /This folder is not there now/);
  assert.deepEqual(getActions(missing.output), [CHECK, FINISH]);
});

test("moves to the trash what the user marked in the page", async (t) => {
  const { run, lists, music, trash, saveReports, addFiles } = await setUp(t, [
    "Adele/19",
    "Muse/Absolution",
  ]);
  // Only songs, so there are no folders to decide about without the page
  const songs = ["Radiohead/Kid A/a.mp3", "Radiohead/Kid A/b.mp3"];
  addFiles(...songs, "Radiohead/Kid A/Demo.mp3");
  saveReports([], ["Adele", "Muse", "Radiohead"], songs);
  assert.deepEqual(getActions((await run({ answers: ["3"] })).output), [
    LISTEN,
    CHECK,
    FINISH,
  ]);

  saveReports(["Adele", "Muse"], ["Radiohead"], songs);
  const lines = ["Adele/19", songs[0]].map(
    (file) => `${path.join(music, file)}\tdelete\n`
  );
  fs.writeFileSync(path.join(lists, "review.txt"), lines.join(""));
  const { output } = await run({ answers: ["1", "y", "4"] });
  assert.ok(output.includes(`  1. ${MOVE}\n`));
  assert.match(output, /Move 1 folder and 1 song to the trash\? \[y\/N\] /);
  assert.deepEqual(fs.readdirSync(trash).sort(), ["Adele", "a.mp3"]);
});

test("opens the page to listen to the songs", async (t) => {
  const { startPage, spotify, saveReports } = await setUp(t, ["Adele/19"]);
  saveReports(["Adele"]);
  const { request } = await startPage({ spotify, args: ["--cli"], input: "2\n" });
  const [{ name }] = (await request("/artists")).body;
  assert.equal(name, "Adele");
});

test("forgets what the user types during the check", async (t) => {
  // Enough time to receive it
  const slowly = {
    then: (resolve) => setTimeout(resolve, 300, foundAlbums("Adele - 19")),
  };
  const { run, music, trash } = await setUp(t, ["Adele/19"], { "19 Adele": [slowly] });
  const { code, output } = await run({
    folder: [music],
    terminal: true,
    // It would move the folder
    typeAt: [/Checking artist/, "1\ny\ny"],
    answers: ["", "4"],
  });
  assert.doesNotMatch(output, /Move "/);
  assert.match(output, /Choose a number \[1\]: 4\r\n/);
  assert.deepEqual(read(trash), []);
  assert.equal(code, 0);
});

test("ends after the check if the user closes the input", async (t) => {
  const slowly = {
    then: (resolve) => setTimeout(resolve, 300, foundAlbums("Adele - 19")),
  };
  const { run, music, readReport, matchLine } = await setUp(t, ["Adele/19"], {
    "19 Adele": [slowly],
  });
  const { code, output } = await run({
    folder: [music],
    terminal: true,
    // Ctrl+D
    typeAt: [/Checking artist/, "\x04"],
    answers: ["", "4"],
  });
  assert.match(output, /Processing complete!/);
  assert.match(output, /The input ended without an answer/);
  assert.equal(code, 1);
  assert.equal(readReport("spotify_matches.txt"), matchLine("Adele", "Adele - 19"));
});

test("goes back to the actions when the user stops the check", async (t) => {
  const never = new Promise(() => {});
  const { run, music, readReport, matchLine } = await setUp(
    t,
    ["Adele/19", "Muse/Absolution"],
    { ...findAdele(), "Absolution Muse": [never] }
  );
  const { code, output } = await run({
    folder: [music],
    terminal: true,
    typeAt: [/artist: Muse/, "\x03"],
    answers: ["", "5"],
  });
  assert.match(output, /Stopped: 1 of 2 artists are left/);
  assert.match(output, /1\. Go on with the check: 1 artist left/);
  assert.equal(code, 0);
  assert.equal(readReport("spotify_matches.txt"), matchLine("Adele", "Adele - 19"));
});
