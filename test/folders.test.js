import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import childProcess from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

// folders.js looks for the home folder when it loads, so point it to a temporary one first
const root = fs.mkdtempSync(
  path.join(fs.realpathSync(os.tmpdir()), "spotify-library-checker-")
);
const home = path.join(root, "home");
process.env.HOME = home;
process.env.USERPROFILE = home;
assert.equal(os.homedir(), home);
const {
  chooseFolder,
  findFolder,
  getArtistFolders,
  getMusicFolders,
  isInside,
  lookInside,
  shorten,
} = await import("../lib/folders.js");

const music = path.join(root, "music");

beforeEach(() => {
  for (const folder of [home, music]) {
    fs.rmSync(folder, { recursive: true, force: true });
    fs.mkdirSync(folder);
  }
});
after(() => fs.rmSync(root, { recursive: true, force: true }));

// Create files, each one with its folders
function addFiles(folder, ...files) {
  for (const file of files) {
    fs.mkdirSync(path.join(folder, path.dirname(file)), { recursive: true });
    fs.writeFileSync(path.join(folder, file), "");
  }
}

test("says what is inside a music folder", async () => {
  addFiles(
    music,
    "Radiohead/Kid A/1.mp3",
    "Radiohead/OK Computer/CD 1/1.flac",
    "Adele/Hello.M4A",
    "loose song.mp3"
  );
  fs.mkdirSync(path.join(music, "Sigur Rós".normalize("NFD"), "()"), {
    recursive: true,
  });
  assert.deepEqual(await lookInside(music), {
    folder: music,
    artists: 3,
    albums: 3,
    names: ["Adele", "Radiohead", "Sigur Rós"],
    hasSongs: true,
    suggestion: null,
  });

  addFiles(music, ...["B", "C", "D"].map((name) => `${name}/x/1.mp3`));
  const { artists, names } = await lookInside(music);
  assert.equal(artists, 6);
  assert.deepEqual(names, ["Adele", "B", "C", "D", "Radiohead"]);
});

test("knows which files are songs, also if their name starts with a dot", async () => {
  // macOS writes the first ones in other drives
  addFiles(music, "Muse/Absolution/._1.mp3", "Muse/Absolution/.DS_Store", "Muse/cover.jpg");
  assert.equal((await lookInside(music)).hasSongs, false);
  addFiles(music, "Muse/Absolution/...1.mp3");
  assert.equal((await lookInside(music)).hasSongs, true);
  // The song can have no title
  addFiles(music, "Other/Artist/Album/.flac");
  assert.equal((await lookInside(path.join(music, "Other"))).hasSongs, true);
});

test("finds the artists if the user chooses a folder above them", async () => {
  const songs = ["Radiohead/Kid A/1.mp3", "Radiohead/Amnesiac/1.mp3", "Muse/B/1.mp3"];
  addFiles(path.join(music, "Media.localized", "Music"), ...songs, "Adele/1.mp3");
  addFiles(path.join(music, "Media.localized", "Podcasts"), "Show/1.mp3");

  const suggestion = path.join(music, "Media.localized", "Music");
  assert.partialDeepStrictEqual(await lookInside(music), {
    artists: 1,
    names: ["Media.localized"],
    hasSongs: false,
    suggestion,
  });
  // The artist without albums seems to be an album here
  assert.partialDeepStrictEqual(
    await lookInside(path.join(music, "Media.localized")),
    { hasSongs: true, suggestion }
  );
  assert.equal((await lookInside(suggestion)).suggestion, null);
});

test("does not take the folder of an artist for the one of the music", async () => {
  // All of its albums have several discs
  addFiles(
    music,
    "Bach/Cantatas/CD 1/1.mp3",
    "Bach/Cantatas/CD 2/1.mp3",
    "Bach/Cantatas/CD 3/1.mp3"
  );
  assert.partialDeepStrictEqual(await lookInside(music), {
    names: ["Bach"],
    hasSongs: false,
    suggestion: null,
  });
});

test("says that a folder has no music", async () => {
  const empty = { artists: 0, albums: 0, names: [], hasSongs: false };
  assert.partialDeepStrictEqual(await lookInside(music), empty);

  addFiles(music, "Photos/2026/1.jpg", "Texts/1.txt", "song.mp3");
  assert.partialDeepStrictEqual(await lookInside(music), {
    artists: 2,
    hasSongs: false,
    suggestion: null,
  });
});

test("does not look inside the folder with all the files of the user", async (t) => {
  const library = path.join(home, "Music", "iTunes", "iTunes Media", "Music");
  addFiles(library, "Muse/Absolution/1.mp3");
  addFiles(home, "Documents/Muse/Absolution/1.mp3");
  const { mock } = t.mock.method(fs.promises, "readdir");
  for (const folder of [home, root, path.parse(root).root]) {
    assert.partialDeepStrictEqual(await lookInside(folder), {
      folder,
      artists: 0,
      hasSongs: false,
      suggestion: library,
    });
  }
  const read = mock.calls.map(({ arguments: [folder] }) => folder);
  assert.deepEqual(
    read.filter((folder) => !isInside(folder, home) || /Documents/.test(folder)),
    []
  );
});

test("finds the usual folders of the music, only once", async () => {
  assert.deepEqual(await getMusicFolders(), []);
  addFiles(home, "Music/notes.txt", "Music/Demos/readme.txt");
  assert.deepEqual(await getMusicFolders(), []);

  const itunes = path.join(home, "Music/iTunes/iTunes Media/Music");
  const app = path.join(home, "Music/Music/Media.localized/Music");
  addFiles(itunes, "Muse/Absolution/1.mp3");
  // In a folder that is not one of the usual ones
  addFiles(home, "Music/Other/Muse/Showbiz/1.mp3", "Music/Other/Adele/19/1.mp3");
  addFiles(app, "Muse/Absolution/1.mp3", "Adele/19/1.mp3", "Adele/21/1.mp3");
  addFiles(app, "Adele/25/1.mp3", "Adele/30/1.mp3");
  assert.deepEqual(
    (await getMusicFolders()).map(({ folder, artists }) => [folder, artists]),
    [
      [app, 2],
      [itunes, 1],
    ]
  );
});

test("finds the music in another folder inside the usual one", async () => {
  const folder = path.join(home, "Music", "My Songs");
  addFiles(folder, "Muse/Absolution/1.mp3", "Adele/19/1.mp3");
  assert.deepEqual(
    (await getMusicFolders()).map(({ folder, artists }) => [folder, artists]),
    [[folder, 2]]
  );
});

test("finds the folder of the last check before the usual ones, as it is", async () => {
  const usual = path.join(home, "Music");
  addFiles(usual, "Muse/Absolution/1.mp3", "Adele/19/1.mp3");
  // Another one inside looks like the one of the music
  addFiles(music, "Blur/13/1.mp3", "Mine/Queen/Jazz/1.mp3", "Mine/Abba/Arrival/1.mp3");
  assert.equal((await lookInside(music)).suggestion, path.join(music, "Mine"));
  const getFolders = async (last) =>
    (await getMusicFolders(last)).map(({ folder }) => folder);
  assert.deepEqual(await getFolders(music), [music, usual]);
  assert.deepEqual(await getFolders(usual), [usual]);
  assert.deepEqual(await getFolders(path.join(root, "gone")), [usual]);
  assert.deepEqual(await getFolders(null), [usual]);
});

test("finds the usual folder if it is a link to another drive", async () => {
  addFiles(music, "Muse/Absolution/1.mp3");
  fs.symlinkSync(music, path.join(home, "Music"), "junction");
  assert.deepEqual(
    (await getMusicFolders(music)).map(({ folder }) => folder),
    [music]
  );
});

test(
  "says if it has no permission to read a folder, and does not suggest it",
  {
    skip:
      (process.platform === "win32" || process.getuid() === 0) &&
      "Permissions do not stop this user",
  },
  async () => {
    const [locked, itunes] = ["Music/Music/Media/Music", "Music/iTunes/iTunes Media/Music"];
    addFiles(home, `${locked}/Adele/19/1.mp3`, `${itunes}/Muse/Absolution/1.mp3`);
    const folder = path.join(home, locked);
    fs.chmodSync(folder, 0o000);
    try {
      await assert.rejects(lookInside(folder), /has no permission to read this folder/);
      assert.deepEqual(
        (await getMusicFolders()).map(({ folder }) => folder),
        [path.join(home, itunes)]
      );
    } finally {
      fs.chmodSync(folder, 0o700);
    }
  }
);

test("leaves out the folders that a drive has for the system", async () => {
  addFiles(
    music,
    ".Trashes/501/1.mp3",
    ".Spotlight-V100/x/1",
    "$RECYCLE.BIN/x/1.mp3",
    "System Volume Information/x/1",
    ".38 Special/Tour de Force/1.mp3",
    "...And You Will Know Us/Madonna/1.mp3"
  );
  assert.deepEqual(
    (await getArtistFolders(music)).map((folder) => path.basename(folder)).sort(),
    ["...And You Will Know Us", ".38 Special"]
  );
});

test("knows if a folder is inside another one", () => {
  assert.equal(isInside(path.join(music, "a"), music), true);
  assert.equal(isInside(path.join(music, "...And", "a"), music), true);
  assert.equal(isInside(music, path.parse(music).root), true);
  assert.equal(isInside(music, music), false);
  assert.equal(isInside(`${music} 2`, music), false);
  assert.equal(isInside(root, music), false);
});

test("understands a path however the user writes it", async () => {
  const folder = path.join(music, "My Music (old)");
  const quoted = path.join(music, "It's");
  addFiles(folder, "a.txt");
  addFiles(quoted, "a.txt");
  addFiles(home, "Songs/a.txt");

  for (const text of [
    folder,
    `  ${folder}/ `,
    `"${folder}"`,
    `'${folder}'`,
    // As a terminal writes what the user drags to it
    `${folder.replace(/[ ()]/g, "\\$&")} `,
  ]) {
    assert.equal(await findFolder(text), folder, text);
  }
  assert.equal(await findFolder(quoted.replace("'", "\\'")), quoted);
  assert.equal(await findFolder("~"), home);
  assert.equal(await findFolder("~/Songs"), path.join(home, "Songs"));
  assert.equal(await findFolder("test"), path.resolve("test"));

  // Always as the system has it
  const link = path.join(home, "link");
  fs.symlinkSync(folder, link, "junction");
  assert.equal(await findFolder(link), folder);
  const [upper, decomposed] = [folder.toUpperCase(), folder.normalize("NFD")];
  for (const other of [upper, decomposed]) {
    // Some systems have another folder there, or none
    if (fs.existsSync(other)) assert.equal(await findFolder(other), folder);
  }
});

test("says what is wrong with a path", async () => {
  addFiles(music, "song.mp3");
  for (const [text, message] of [
    ["", /Write the path/],
    [' "" ', /Write the path/],
    [path.join(music, "song.mp3"), /is not a directory/],
    [path.join(music, "song.mp3", "x"), /does not exist/],
    ["~someone", /does not exist/],
  ]) {
    await assert.rejects(findFolder(text), message, text);
  }
});

test("writes the paths of the user as they know them", () => {
  assert.equal(shorten(home), "~");
  assert.equal(shorten(path.join(home, "Music", "a")), path.join("~", "Music", "a"));
  assert.equal(shorten(music), music);
  assert.equal(shorten(`${home}2`), `${home}2`);
});

// Answer like the window of the system, and return the programs that were run
function setUpDialog(t, ...answers) {
  const calls = [];
  t.mock.method(childProcess, "execFile", (command, args, options, done) => {
    calls.push([command, ...args]);
    const { code, output = "" } = answers.shift();
    const error = code && Object.assign(new Error("Command failed"), { code });
    done(error || null, output, "");
  });
  return calls;
}

test("opens the window of each system to choose a folder", async (t) => {
  for (const [platform, command, options] of [
    ["darwin", "/usr/bin/osascript", /^-e activate -e POSIX path of \(choose folder /],
    ["win32", "powershell", /^-NoProfile -STA -Command .*FolderBrowserDialog/],
    ["linux", "zenity", /^--file-selection --directory /],
    ["freebsd", "zenity", /^--file-selection --directory /],
  ]) {
    const calls = setUpDialog(t, { output: `${music}/\n` });
    assert.equal(await chooseFolder(platform), music);
    const [[program, ...args]] = calls;
    assert.equal(calls.length, 1);
    assert.equal(program, command);
    assert.match(args.join(" "), options);
    t.mock.restoreAll();
  }
});

test("gets the folder that the window says, and not a link to it", async (t) => {
  // Its name can end with a space
  const folder = path.join(root, "Music ");
  fs.mkdirSync(folder);
  setUpDialog(t, { output: `${folder}\n` }, { output: `${folder}\r\n` });
  assert.equal(await chooseFolder("linux"), folder);
  assert.equal(await chooseFolder("win32"), folder);

  const link = path.join(home, "Link");
  fs.symlinkSync(music, link, "junction");
  setUpDialog(t, { output: `${link}/\n` });
  assert.equal(await chooseFolder("darwin"), music);
});

test("the user can close the window without choosing", async (t) => {
  setUpDialog(t, { code: 1 }, { output: "\n" });
  assert.equal(await chooseFolder("darwin"), null);
  assert.equal(await chooseFolder("win32"), null);
});

test("looks for another window, and says if there is none", async (t) => {
  const missing = { code: "ENOENT" };
  const calls = setUpDialog(t, missing, { output: music }, missing, missing);
  assert.equal(await chooseFolder("linux"), music);
  assert.deepEqual(calls.map(([command]) => command), ["zenity", "kdialog"]);
  await assert.rejects(chooseFolder("linux"), /Write its path instead/);
});
