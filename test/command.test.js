import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import { createSandbox, PROJECT_DIR } from "./helpers/sandbox.js";

const { bin, version } = JSON.parse(
  fs.readFileSync(path.join(PROJECT_DIR, "package.json"), "utf-8")
);

for (const [name, file] of Object.entries(bin)) {
  test(`${name} says how to use it, and its version`, async (t) => {
    const sandbox = createSandbox(t);
    for (const args of [["--help"], ["-h"], ["-h", "-v"]]) {
      const { code, output } = await sandbox.run(file, { args });
      assert.match(output, new RegExp(`^Usage:\n  ${name}\\b`, "m"));
      assert.equal(code, 0);
    }
    for (const args of [["--version"], ["-v"]]) {
      const { code, output } = await sandbox.run(file, { args });
      assert.equal(output, `${version}\n`);
      assert.equal(code, 0);
    }
  });

  test(`${name} rejects an option that does not exist`, async (t) => {
    const args = ["--delete-all"];
    const { code, output } = await createSandbox(t).run(file, { args });
    assert.match(output, /Unknown option '--delete-all'/);
    assert.match(output, new RegExp(`Run '${name} --help'`));
    assert.equal(code, 1);
  });
}

test("the help names all the commands and all the options", async (t) => {
  const { output } = await createSandbox(t).run("index.js", {
    args: ["--help"],
  });
  for (const text of [...Object.keys(bin), "--cli", "--continue", "<folder>"]) {
    assert.ok(output.includes(text), text);
  }
});

test("only the main command accepts a folder", async (t) => {
  const sandbox = createSandbox(t);
  sandbox.addFolders("Radiohead");
  sandbox.saveReports(["Radiohead"]);
  for (const file of ["configure.js", "spotify-checker-delete.js"]) {
    const { code, output } = await sandbox.run(file, {
      args: [sandbox.music],
      answers: ["y", "y"],
    });
    assert.match(output, /Unexpected argument/);
    assert.equal(code, 1);
  }
  assert.deepEqual(fs.readdirSync(sandbox.music), ["Radiohead"]);
});

test("explains how to write a path with spaces", async (t) => {
  const { code, output } = await createSandbox(t).run("index.js", {
    args: ["/Volumes/My", "Old", "Music"],
  });
  assert.match(output, /only one folder.*in quotes: "\/Volumes\/My Old Music"/);
  assert.equal(code, 1);
});
