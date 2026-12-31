import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import { createSandbox } from "./helpers/sandbox.js";

const COMMAND = "spotify-checker-delete.js";

// Create a sandbox whose report lists these artists
function setUp(t, reported) {
  const sandbox = createSandbox(t);
  fs.writeFileSync(
    path.join(sandbox.cwd, "spotify_matches.txt"),
    reported.map((name) => sandbox.matchLine(name)).join("")
  );
  return sandbox;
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

test("asks to check the library first if there is no report", async (t) => {
  const { code, output } = await createSandbox(t).run(COMMAND);
  assert.match(output, /spotify_matches\.txt not found/);
  assert.equal(code, 1);
});
