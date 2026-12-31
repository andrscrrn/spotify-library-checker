import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import { createSandbox } from "./helpers/sandbox.js";

test("saves the credentials in the home folder", async (t) => {
  const sandbox = createSandbox(t);
  const { code, output } = await sandbox.run("configure.js", {
    answers: ["test-id", "test-secret"],
  });

  assert.match(output, /Configuration saved successfully!/);
  assert.equal(code, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(sandbox.configFile, "utf-8")), {
    clientId: "test-id",
    clientSecret: "test-secret",
  });
});

test("shows the credentials as asterisks in a terminal", async (t) => {
  const sandbox = createSandbox(t);
  const { output } = await sandbox.run("configure.js", {
    answers: ["test-id", "test-secret"],
    terminal: true,
  });

  assert.match(output, /Client ID: \*{7}\n/);
  assert.match(output, /Client Secret: \*{11}\n/);
  assert.doesNotMatch(output, /test/);
  assert.deepEqual(JSON.parse(fs.readFileSync(sandbox.configFile, "utf-8")), {
    clientId: "test-id",
    clientSecret: "test-secret",
  });
});

test("keeps a long answer in one line of the terminal", async (t) => {
  const { output } = await createSandbox(t).run("configure.js", {
    answers: ["x".repeat(100), "test-secret"],
    terminal: true,
  });
  // The terminal has 80 columns
  assert.match(output, /Client ID: \*{68}\n/);
  assert.doesNotMatch(output, /\*{69}/);
});

test("ignores the spaces around copied credentials", async (t) => {
  const sandbox = createSandbox(t);
  await sandbox.run("configure.js", {
    answers: [" test-id ", "\ttest-secret "],
  });

  assert.deepEqual(JSON.parse(fs.readFileSync(sandbox.configFile, "utf-8")), {
    clientId: "test-id",
    clientSecret: "test-secret",
  });
});

test("accepts the credentials all at once from another program", async (t) => {
  const sandbox = createSandbox(t);
  const { code } = await sandbox.run("configure.js", {
    input: "test-id\ntest-secret",
  });

  assert.equal(code, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(sandbox.configFile, "utf-8")), {
    clientId: "test-id",
    clientSecret: "test-secret",
  });
});

test("fails if the input ends before both credentials", async (t) => {
  const sandbox = createSandbox(t);
  const { code, output } = await sandbox.run("configure.js", {
    input: "test-id\n",
  });

  assert.match(output, /The input ended without an answer/);
  assert.equal(code, 1);
  assert.equal(fs.existsSync(sandbox.configFile), false);
});

test("saves nothing unless it gets both credentials", async (t) => {
  for (const answers of [
    ["", "test-secret"],
    ["test-id", ""],
  ]) {
    const sandbox = createSandbox(t);
    const { code, output } = await sandbox.run("configure.js", { answers });

    assert.match(output, /Both Client ID and Client Secret are required/);
    assert.equal(code, 1);
    assert.equal(fs.existsSync(sandbox.configFile), false);
  }
});
