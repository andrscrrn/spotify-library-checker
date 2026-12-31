import test from "node:test";
import assert from "node:assert/strict";
import childProcess from "child_process";
import os from "os";
import path from "path";
import { moveToTrash } from "../lib/trash.js";

// Nothing in the name of a folder can be taken as an option or as code
const folder = `/music/-e "$(whoami)" 'Sigur Rós'; exit`;

// Answer like the command of the system, and return what it was run with
function setUp(t, { error = null, stderr = "" } = {}) {
  const calls = [];
  t.mock.method(childProcess, "execFile", (command, args, options, done) => {
    calls.push({ line: [command, ...args], env: options.env });
    done(error, "", stderr);
  });
  return calls;
}

const failed = (stderr) => ({
  error: Object.assign(new Error("Command failed"), { code: 1 }),
  stderr,
});

test("uses the trash of macOS, and not another program with that name", async (t) => {
  const calls = setUp(t);
  await moveToTrash(folder, "darwin");
  assert.deepEqual(
    calls.map(({ line }) => line),
    [["/usr/bin/trash", "-s", folder]]
  );
});

test("uses the trash of Linux", async (t) => {
  const calls = setUp(t);
  await moveToTrash(folder, "linux");
  assert.deepEqual(
    calls.map(({ line }) => line),
    [["gio", "trash", folder]]
  );
});

test("uses the trash of Windows, with the path outside the code", async (t) => {
  const calls = setUp(t);
  await moveToTrash(folder, "win32");

  const [{ line, env }] = calls;
  assert.equal(calls.length, 1);
  assert.equal(line[0], "powershell");
  // Without a trash Windows would delete the folder for good, so it must stop before.
  // A song needs another method.
  assert.match(
    line.at(-1),
    /^\$ErrorActionPreference = 'Stop'; \$drive = \[IO\.DriveInfo\]\$env:TRASH_PATH; .*DriveType -eq 'Fixed' .*if \(-not \$hasTrash\) \{ throw .*-LiteralPath \$env:TRASH_PATH -PathType Leaf; .*'DeleteFile'.*'DeleteDirectory'.*::\$method\(\$env:TRASH_PATH, 'AllDialogs', 'SendToRecycleBin'\)$/
  );
  assert.doesNotMatch(line.join(" "), /music/);
  assert.equal(env.TRASH_PATH, folder);
  assert.equal(env.PATH, process.env.PATH);
});

test("says in one line why a folder cannot be moved", async (t) => {
  for (const [answer, reason] of [
    [
      failed(
        `2026-12-30 18:47:12.446 trash[51667:1513936] # Error attempting to move /music/In to the trash folder, Error Domain=NSCocoaErrorDomain Code=513 "“In” couldn’t be moved to the trash because you don’t have permission to access it." UserInfo={NSUserStringVariant=Trash, NSUnderlyingError=0x7a4f048990 {Error Domain=NSOSStatusErrorDomain Code=-5000 "afpAccessDenied" UserInfo={}}}\nTerminating due to errors.\n`
      ),
      "“In” couldn’t be moved to the trash because you don’t have permission to access it.",
    ],
    [
      failed("gio: file:///music/In: Permission denied\n"),
      "gio: file:///music/In: Permission denied",
    ],
    [
      failed(
        `Exception calling "DeleteDirectory" with "3" argument(s): "The operation was canceled."\r\nAt line:1 char:55\r\n`
      ),
      `Exception calling "DeleteDirectory" with "3" argument(s): "The operation was canceled."`,
    ],
    [failed(""), "Command failed"],
    [
      {
        error: Object.assign(new Error("spawn gio ENOENT"), {
          code: "ENOENT",
          path: "gio",
        }),
      },
      "gio is not installed",
    ],
  ]) {
    setUp(t, answer);
    await assert.rejects(moveToTrash(folder), { message: reason });
    t.mock.restoreAll();
  }
});

// This runs the real command, but there is nothing to move
test("understands the command of this system", async () => {
  const missing = path.join(os.tmpdir(), "spotify-library-checker-missing");
  await assert.rejects(moveToTrash(missing), ({ message }) => {
    assert.match(message, /spotify-library-checker-missing|is not installed/);
    assert.doesNotMatch(message, /\n|UserInfo/);
    return true;
  });
});
