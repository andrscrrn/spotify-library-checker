import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import { createSandbox } from "./helpers/sandbox.js";

const COMMAND = "spotify-checker-delete.js";

// Create a sandbox whose report lists these folders
function setUp(t, reported) {
  const sandbox = createSandbox(t);
  sandbox.saveReports(reported, ["Someone Else"]);
  return sandbox;
}

// The same with these albums, and what the user decided about them in a review. The
// check found everything in the reported folders, and also these songs.
function setUpReview(t, reported, albums, decisions, songs) {
  const sandbox = createSandbox(t);
  sandbox.addFolders(...albums);
  sandbox.saveReports(reported, ["Someone Else"], songs);
  const lines = Object.entries(decisions).map(
    ([file, decision]) => `${path.join(sandbox.music, file)}\t${decision}\n`
  );
  fs.writeFileSync(path.join(sandbox.cwd, "review.txt"), lines.join(""));

  return {
    ...sandbox,
    // Get the albums that are still in the music folder, or in the trash
    listAlbums(folder = sandbox.music) {
      return fs
        .readdirSync(folder, { recursive: true })
        .filter((name) => name.endsWith("song.mp3"))
        .map((name) => path.dirname(name).replaceAll(path.sep, "/"))
        .sort();
    },
    // Get the ones that have a decision
    readDecided() {
      return sandbox
        .readReport("review.txt")
        .split("\n")
        .filter(Boolean)
        .map((line) => line.replace(sandbox.music + path.sep, ""))
        .map((line) => line.replaceAll(path.sep, "/"));
    },
  };
}

test("moves to the trash only the folders that the user confirms", async (t) => {
  const sandbox = setUp(t, ["Yes", "No", "Enter", "Uppercase", "Word"]);
  sandbox.addFolders("Enter", "Uppercase", "Word", "Unreported");
  sandbox.addFiles("No/song.mp3", "Yes/song.mp3");

  const { code, output } = await sandbox.run(COMMAND, {
    answers: ["y", "n", "", "Y", "yes please"],
  });

  assert.equal(code, 0);
  assert.match(output, /Found 5 folders to process/);
  assert.match(
    output,
    /Move "Yes" to the trash \(Spotify match: Yes, Similarity: 100\.0%\)\? \[y\/N\]/
  );
  assert.match(output, /✓ Moved to the trash: .*Yes\n/);
  assert.deepEqual(fs.readdirSync(sandbox.music).sort(), [
    "Enter",
    "No",
    "Unreported",
    "Word",
  ]);
  assert.deepEqual(fs.readdirSync(sandbox.trash).sort(), ["Uppercase", "Yes"]);
  // With everything that they had
  assert.ok(fs.existsSync(path.join(sandbox.music, "No", "song.mp3")));
  assert.ok(fs.existsSync(path.join(sandbox.trash, "Yes", "song.mp3")));
});

test("uses every answer when another program sends them all at once", async (t) => {
  const sandbox = setUp(t, ["A", "B", "C"]);
  sandbox.addFolders("A", "B", "C");

  const { code, output } = await sandbox.run(COMMAND, { input: "y\nn\ny\n" });
  assert.deepEqual(fs.readdirSync(sandbox.music), ["B"]);
  assert.match(output, /Deletion process complete!/);
  assert.equal(code, 0);
});

test("stops without moving more if the input ends", async (t) => {
  const sandbox = setUp(t, ["A", "B", "C"]);
  sandbox.addFolders("A", "B", "C");

  const { code, output } = await sandbox.run(COMMAND, { answers: ["y"] });
  assert.deepEqual(fs.readdirSync(sandbox.music), ["B", "C"]);
  assert.match(output, /The input ended without an answer/);
  assert.match(output, /Move "B"/);
  assert.doesNotMatch(output, /Move "C"/);
  assert.equal(code, 1);
});

test("shows the answers in a terminal", async (t) => {
  const sandbox = setUp(t, ["Radiohead"]);
  sandbox.addFolders("Radiohead");

  const { code, output } = await sandbox.run(COMMAND, {
    answers: ["y"],
    terminal: true,
  });
  assert.match(output, /Move "Radiohead" .*\[y\/N\] y\r\n/);
  assert.deepEqual(fs.readdirSync(sandbox.music), []);
  assert.equal(code, 0);
});

test(
  "stops at once with Ctrl+C",
  { skip: process.platform === "win32" && "Windows has no such signal" },
  async (t) => {
    const sandbox = setUp(t, ["A", "B", "C"]);
    sandbox.addFolders("A", "B", "C");

    const { signal, output } = await sandbox.run(COMMAND, {
      answers: ["y", "\x03"],
      terminal: true,
    });
    assert.equal(signal, "SIGINT");
    assert.deepEqual(fs.readdirSync(sandbox.music), ["B", "C"]);
    assert.match(output, /Move "B"/);
    assert.doesNotMatch(output, /Move "C"/);
  }
);

test("skips folders that no longer exist and goes on", async (t) => {
  const sandbox = setUp(t, ["Gone", "Radiohead"]);
  sandbox.addFolders("Radiohead");

  const { output } = await sandbox.run(COMMAND, { answers: ["y"] });
  assert.match(output, /Skipping ".*Gone" - folder no longer exists/);
  assert.doesNotMatch(output, /Move "Gone"/);
  assert.deepEqual(fs.readdirSync(sandbox.music), []);
});

test(
  "goes on if a folder cannot be moved, and ends with an error",
  {
    skip:
      (process.platform === "win32" || process.getuid() === 0) &&
      "Permissions do not stop this user",
  },
  async (t) => {
    const sandbox = setUp(t, ["Protected", "Radiohead"]);
    sandbox.addFolders("Radiohead");
    sandbox.addFiles("Protected/song.mp3");
    const folder = path.join(sandbox.music, "Protected");

    fs.chmodSync(folder, 0o500);
    const { code, output } = await sandbox.run(COMMAND, {
      answers: ["y", "y"],
    });
    fs.chmodSync(folder, 0o700);

    assert.match(output, /Error moving .*Protected: EACCES/);
    assert.deepEqual(fs.readdirSync(sandbox.music), ["Protected"]);
    assert.deepEqual(fs.readdirSync(folder), ["song.mp3"]);
    assert.equal(code, 1);
  }
);

test("has nothing to delete when no artist matched", async (t) => {
  const { output } = await setUp(t, []).run(COMMAND);
  assert.match(output, /Found 0 folders to process/);
  assert.doesNotMatch(output, /Skipping/);
});

test("after a review only moves the albums that the user marked", async (t) => {
  const run = setUpReview(
    t,
    ["Adele", "Muse", "Radiohead", "Blur/13", "Blur/Parklife", "Oasis/Hits"],
    [
      "Adele/19",
      "Adele/21",
      "Muse/Absolution",
      "Radiohead/Amnesiac",
      "Radiohead/Kid A",
      "Radiohead/Pablo Honey",
      "Blur/13",
      "Blur/Parklife",
      "Blur/My Mixtape",
      "Oasis/Hits",
    ],
    {
      "Adele/19": "delete",
      "Adele/21": "delete",
      "Muse/Absolution": "keep",
      "Radiohead/Amnesiac": "keep",
      "Radiohead/Kid A": "delete",
      "Blur/13": "delete",
    }
  );
  const { code, output } = await run.run(COMMAND, { answers: ["y"] });

  assert.deepEqual(run.listAlbums(run.trash), [
    "13",
    "Adele/19",
    "Adele/21",
    "Kid A",
  ]);
  assert.deepEqual(run.listAlbums(), [
    "Blur/My Mixtape",
    "Blur/Parklife",
    "Muse/Absolution",
    "Oasis/Hits",
    "Radiohead/Amnesiac",
    "Radiohead/Pablo Honey",
  ]);
  // It does not leave the folder of the artist empty
  assert.equal(fs.existsSync(path.join(run.music, "Adele")), false);

  // It asks only once, after it says everything
  const folder = (name) => `  ${path.join(run.music, name)}`;
  const question = "Move 3 folders to the trash? [y/N] ";
  assert.equal(
    output.slice(0, output.indexOf(question)),
    [
      "In your review you marked these to delete:",
      "",
      `${folder("Adele")} (2 albums)`,
      folder("Blur/13"),
      folder("Radiohead/Kid A"),
      "",
      "You have not decided yet: 3 albums",
      "",
      "",
    ].join("\n")
  );
  assert.equal(output.match(/\[y\/N\]/g).length, 1);
  assert.match(output, /✓ Moved to the trash: .*Adele\n/);
  assert.match(output, /Deletion process complete!/);
  assert.equal(code, 0);

  // If the user recovers one, it is not marked anymore
  assert.deepEqual(run.readDecided(), [
    "Muse/Absolution\tkeep",
    "Radiohead/Amnesiac\tkeep",
  ]);
});

test("after a review only moves the songs that the user marked", async (t) => {
  const songs = ["a", "b", "c"].map((name) => `Muse/Absolution/${name}.mp3`);
  const [a, b, c] = songs;
  const run = setUpReview(
    t,
    ["Blur"],
    ["Blur/13"],
    {
      "Blur/13": "delete",
      [a]: "delete",
      [b]: "keep",
      // From when Spotify had them
      "Muse/Absolution": "delete",
      "Muse/Absolution/Demo.mp3": "delete",
    },
    songs
  );
  run.addFiles(...songs, "Muse/Absolution/Demo.mp3");
  const { code, output } = await run.run(COMMAND, { answers: ["y"] });

  const question = "Move 1 folder and 1 song to the trash? [y/N] ";
  assert.equal(
    output.slice(0, output.indexOf(question)),
    [
      "In your review you marked these to delete:",
      "",
      `  ${path.join(run.music, "Blur")}`,
      `  ${path.join(run.music, a)}`,
      "",
      "You have not decided yet: 1 song",
      "",
      "",
    ].join("\n")
  );
  assert.equal(output.match(/\[y\/N\]/g).length, 1);
  assert.match(output, /✓ Moved to the trash: .*a\.mp3\n/);
  assert.equal(code, 0);
  assert.deepEqual(fs.readdirSync(run.trash).sort(), ["Blur", "a.mp3"]);
  assert.deepEqual(fs.readdirSync(run.music), ["Muse"]);
  assert.deepEqual(
    fs.readdirSync(path.join(run.music, "Muse", "Absolution")).sort(),
    ["Demo.mp3", "b.mp3", "c.mp3"]
  );
  assert.deepEqual(run.readDecided(), [
    `${b}\tkeep`,
    "Muse/Absolution\tdelete",
    "Muse/Absolution/Demo.mp3\tdelete",
  ]);

  // Only songs, and the user has decided about all of them
  fs.appendFileSync(
    path.join(run.cwd, "review.txt"),
    `${path.join(run.music, c)}\tdelete\n`
  );
  const last = await run.run(COMMAND, { answers: ["n"] });
  assert.match(last.output, /^Move 1 song to the trash\? \[y\/N\]/m);
  assert.doesNotMatch(last.output, /not decided/);
  assert.match(last.output, /Nothing was moved/);
  assert.ok(fs.existsSync(path.join(run.music, c)));
});

test("after a review does not move an album with a song that was not compared", async (t) => {
  const decisions = { "Muse/Absolution": "delete" };
  const run = setUpReview(t, ["Muse"], ["Muse/Absolution"], decisions);
  run.addFiles("Muse/Absolution/New.mp3");

  const { code, output } = await run.run(COMMAND);
  assert.match(output, /You marked nothing to delete in your review/);
  assert.match(output, /You have not decided yet: 1 song\n/);
  assert.doesNotMatch(output, /\[y\/N\]/);
  assert.deepEqual(fs.readdirSync(run.trash), []);
  assert.equal(code, 0);
});

test("does not move an artist folder with anything that was not marked", async (t) => {
  const run = setUpReview(
    t,
    ["Adele", "Muse", "Oasis/Hits", "Radiohead"],
    ["Adele/19", "Muse/Absolution", "Oasis/Hits", "Radiohead/Kid A"],
    {
      Adele: "delete",
      "Adele/19": "delete",
      "Muse/Absolution": "delete",
      "Oasis/Hits": "delete",
      // From when there was no album inside
      Radiohead: "delete",
    }
  );
  run.addFiles("Adele/loose.mp3", "Oasis/.Demos/song.mp3");
  run.addFiles({ name: "Muse/.DS_Store", content: "" });

  const { output } = await run.run(COMMAND, { answers: ["y"] });
  assert.match(output, /Move 3 folders/);
  assert.deepEqual(fs.readdirSync(run.trash).sort(), ["19", "Hits", "Muse"]);
  assert.deepEqual(fs.readdirSync(path.join(run.music, "Adele")), ["loose.mp3"]);
  assert.deepEqual(run.listAlbums(), ["Oasis/.Demos", "Radiohead/Kid A"]);
});

test("never moves the music folder, even if the user marks everything", async (t) => {
  // Artists without albums
  const decisions = { Adele: "delete", Muse: "delete" };
  const run = setUpReview(t, ["Adele", "Muse"], [], decisions);
  run.addFiles("Adele/song.mp3", "Muse/song.mp3");
  run.saveReports(["Adele", "Muse"]);

  const { output } = await run.run(COMMAND, { answers: ["y"] });
  assert.match(output, /Move 2 folders to the trash/);
  assert.deepEqual(fs.readdirSync(run.music), []);
  assert.deepEqual(fs.readdirSync(run.trash).sort(), ["Adele", "Muse"]);
});

test("after a review moves nothing without a yes", async (t) => {
  const decisions = { "Muse/Absolution": "delete" };
  const run = setUpReview(t, ["Muse"], ["Muse/Absolution"], decisions);
  for (const answer of ["", "n", "yes"]) {
    const { code, output } = await run.run(COMMAND, { answers: [answer] });
    assert.match(output, /Move 1 folder to the trash\? \[y\/N\]/);
    assert.match(output, /Nothing was moved/);
    assert.doesNotMatch(output, /complete/);
    assert.equal(code, 0);
  }

  const ended = await run.run(COMMAND);
  assert.match(ended.output, /The input ended without an answer/);
  assert.equal(ended.code, 1);
  assert.deepEqual(run.listAlbums(), ["Muse/Absolution"]);
  assert.deepEqual(run.readDecided(), ["Muse/Absolution\tdelete"]);
});

test("after a review moves nothing if the user marked nothing", async (t) => {
  for (const decisions of [
    {},
    { "Muse/Absolution": "keep" },
    // Only the exact word counts
    { "Muse/Absolution": "Delete" },
    // Spotify does not have it anymore, or the user recovered another one
    { "Muse/Showbiz": "delete", "Adele/19": "delete" },
  ]) {
    const run = setUpReview(
      t,
      ["Muse/Absolution"],
      ["Muse/Absolution", "Muse/Showbiz"],
      decisions
    );
    const { code, output } = await run.run(COMMAND);
    assert.match(output, /You marked nothing to delete in your review/);
    assert.doesNotMatch(output, /\[y\/N\]/);
    assert.deepEqual(run.listAlbums(), ["Muse/Absolution", "Muse/Showbiz"]);
    assert.equal(code, 0);
  }
});

test(
  "after a review what cannot be moved is still marked",
  {
    skip:
      (process.platform === "win32" || process.getuid() === 0) &&
      "Permissions do not stop this user",
  },
  async (t) => {
    const songs = ["Adele/19/song.mp3", "Blur/13/song.mp3"];
    const albums = ["Muse/Absolution", "Radiohead/Kid A"];
    const run = setUpReview(
      t,
      albums,
      [...albums, "Muse/My Mixtape", "Adele/19", "Blur/13"],
      Object.fromEntries([...albums, ...songs].map((file) => [file, "delete"])),
      songs
    );
    run.addFiles("Adele/19/Demo.mp3", "Blur/13/Demo.mp3");
    const folders = ["Muse/Absolution", "Adele/19"].map((folder) =>
      path.join(run.music, folder)
    );

    for (const folder of folders) fs.chmodSync(folder, 0o500);
    const { code, output } = await run.run(COMMAND, { answers: ["y"] });
    for (const folder of folders) fs.chmodSync(folder, 0o700);

    assert.match(output, /Error moving .*Absolution: EACCES/);
    assert.match(output, /Error moving .*19\/song\.mp3: EACCES/);
    assert.equal(code, 1);
    assert.deepEqual(run.listAlbums(), [
      "Adele/19",
      "Muse/Absolution",
      "Muse/My Mixtape",
    ]);
    assert.deepEqual(run.readDecided(), [
      "Muse/Absolution\tdelete",
      "Adele/19/song.mp3\tdelete",
    ]);
  }
);

test("asks to check the library first if there is no report", async (t) => {
  const { code, output } = await createSandbox(t).run(COMMAND);
  assert.match(output, /spotify_matches\.txt not found/);
  assert.equal(code, 1);

  const run = setUpReview(t, ["Muse"], ["Muse/Absolution"], {});
  fs.rmSync(path.join(run.cwd, "song_matches.txt"));
  const withoutSongs = await run.run(COMMAND);
  assert.match(withoutSongs.output, /song_matches\.txt not found/);
  assert.equal(withoutSongs.code, 1);
});
