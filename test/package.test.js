import test from "node:test";
import assert from "node:assert/strict";
import { execSync } from "child_process";
import fs from "fs";
import path from "path";
import { credentials } from "./helpers/fake-spotify.js";
import { createSandbox, PROJECT_DIR } from "./helpers/sandbox.js";

// A file missing from the package breaks the tool only once it is published, so
// pack it like npm does and run every command from there
test("the published package includes everything the commands need", async (t) => {
  const sandbox = createSandbox(t);
  execSync(`npm pack --silent --pack-destination "${sandbox.root}"`, {
    cwd: PROJECT_DIR,
  });
  const tarball = fs
    .readdirSync(sandbox.root)
    .find((name) => name.endsWith(".tgz"));
  execSync(`tar -xzf "${tarball}"`, { cwd: sandbox.root });

  const from = path.join(sandbox.root, "package");
  const { bin, dependencies } = JSON.parse(
    fs.readFileSync(path.join(from, "package.json"), "utf-8")
  );
  // npm only installs the dependencies that the package lists
  fs.mkdirSync(path.join(from, "node_modules"));
  for (const name of Object.keys(dependencies)) {
    const dependency = path.join("node_modules", name);
    fs.symlinkSync(
      path.join(PROJECT_DIR, dependency),
      path.join(from, dependency),
      "junction"
    );
  }

  const firstOutput = async (command) =>
    (await sandbox.run(bin[command], { from })).output;

  assert.match(await firstOutput("spotify-library-checker"), /Usage: /);
  assert.match(
    await firstOutput("spotify-library-checker-configure"),
    /Client ID: /
  );
  assert.match(
    await firstOutput("spotify-library-checker-delete"),
    /spotify_matches\.txt not found/
  );
  assert.match(
    await firstOutput("spotify-library-checker-review"),
    /Configuration not found/
  );
  assert.equal(fs.existsSync(path.join(from, "test")), false);

  // The page of the review is in other files
  sandbox.saveConfig(JSON.stringify(credentials));
  sandbox.addFolders("Muse/Absolution");
  sandbox.saveReports(["Muse"]);
  const { request } = await sandbox.startReview({ from });
  const page = await request("/");
  assert.equal(page.status, 200);
  assert.equal(page.headers["content-type"], "text/html; charset=utf-8");
  const files = [...String(page.body).matchAll(/(?:src|href)="(\/[^"]*)"/g)];
  assert.equal(files.length, 2);
  for (const [, file] of files) {
    assert.equal((await request(file)).status, 200, file);
  }
});
