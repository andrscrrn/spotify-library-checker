import test from "node:test";
import assert from "node:assert/strict";
import { execSync } from "child_process";
import fs from "fs";
import path from "path";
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

  const getOutput = async (command, ...args) =>
    (await sandbox.run(bin[command], { from, args })).output;
  const name = "spotify-library-checker";
  assert.match(await getOutput(name, "--help"), /^Usage:$/m);
  assert.match(await getOutput(name, "--cli"), /Client ID: /);
  assert.match(await getOutput(`${name}-configure`), /Client ID: /);
  assert.match(await getOutput(`${name}-delete`), /spotify_matches\.txt not found/);
  assert.equal(fs.existsSync(path.join(from, "test")), false);

  // Everything that the page loads, and nothing else
  const { request } = await sandbox.startPage({ from });
  const files = new Set(["/"]);
  for (const file of files) {
    const { status, headers, body } = await request(file);
    assert.equal(status, 200, file);
    assert.match(headers["content-type"], /^text\/.*; charset=utf-8$/);
    const links = String(body).matchAll(/(?:(?:src|href)="|from "\.)(\/[^"]+)"/g);
    for (const [, link] of links) files.add(link);
  }
  assert.deepEqual(
    [...files].map((file) => file.slice(1) || "index.html").sort(),
    fs.readdirSync(path.join(from, "page")).sort()
  );
});
