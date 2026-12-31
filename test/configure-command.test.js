import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import { credentials, startFakeSpotify } from "./helpers/fake-spotify.js";
import { createSandbox } from "./helpers/sandbox.js";

const { clientId, clientSecret } = credentials;

// Run the command with a Spotify that only accepts those credentials
async function configure(t, options) {
  const sandbox = createSandbox(t);
  const spotify = await startFakeSpotify(t);
  const result = await sandbox.run("configure.js", { spotify, ...options });
  const { configFile } = sandbox;
  const saved = fs.existsSync(configFile)
    ? JSON.parse(fs.readFileSync(configFile, "utf-8"))
    : null;
  return { ...result, saved };
}

test("saves the credentials in the home folder", async (t) => {
  const { code, output, saved } = await configure(t, {
    answers: [clientId, clientSecret],
  });
  assert.match(output, /https:\/\/developer\.spotify\.com\/dashboard/);
  assert.match(output, /"Redirect URI"[^]+ http:\/\/127\.0\.0\.1:8731\/callback\n/);
  assert.match(output, /Configuration saved successfully!/);
  assert.equal(code, 0);
  assert.deepEqual(saved, credentials);
});

test("shows the credentials as asterisks in a terminal", async (t) => {
  const { output, saved } = await configure(t, {
    answers: [clientId, clientSecret],
    terminal: true,
  });
  assert.match(output, /Client ID: \*{7}\n/);
  assert.match(output, /Client secret: \*{11}\n/);
  assert.doesNotMatch(output, /test/);
  assert.deepEqual(saved, credentials);
});

test("keeps a long answer in one line of the terminal", async (t) => {
  const { output } = await configure(t, {
    answers: ["x".repeat(100), clientSecret],
    terminal: true,
  });
  // The terminal has 80 columns
  assert.match(output, /Client ID: \*{68}\n/);
  assert.doesNotMatch(output, /\*{69}/);
});

test("ignores the spaces around copied credentials", async (t) => {
  const { saved } = await configure(t, {
    answers: [` ${clientId} `, `\t${clientSecret} `],
  });
  assert.deepEqual(saved, credentials);
});

test("accepts the credentials all at once from another program", async (t) => {
  const { code, saved } = await configure(t, {
    input: `${clientId}\n${clientSecret}`,
  });
  assert.equal(code, 0);
  assert.deepEqual(saved, credentials);
});

test("fails if the input ends before both credentials", async (t) => {
  const { code, output, saved } = await configure(t, { input: `${clientId}\n` });
  assert.match(output, /The input ended without an answer/);
  assert.equal(code, 1);
  assert.equal(saved, null);
});

test("saves nothing unless it gets both credentials", async (t) => {
  for (const answers of [
    ["", clientSecret],
    [clientId, ""],
  ]) {
    const { code, output, saved } = await configure(t, { answers });
    assert.match(output, /Both the Client ID and the Client secret are required/);
    assert.equal(code, 1);
    assert.equal(saved, null);
  }
});

test("saves nothing if Spotify does not accept the credentials", async (t) => {
  const { code, output, saved } = await configure(t, {
    answers: [clientId, "wrong-secret"],
  });
  assert.match(output, /Spotify does not accept these codes/);
  assert.doesNotMatch(output, /wrong-secret|saved/);
  assert.equal(code, 1);
  assert.equal(saved, null);
});

test("saves the credentials if it cannot ask Spotify", async (t) => {
  const spotify = await startFakeSpotify(t);
  spotify.shutDown();
  const { code, output, saved } = await configure(t, {
    answers: [clientId, clientSecret],
    spotify,
  });
  assert.match(output, /Could not ask Spotify if they work\. .*500/);
  assert.match(output, /Configuration saved successfully!/);
  assert.equal(code, 0);
  assert.deepEqual(saved, credentials);
});
