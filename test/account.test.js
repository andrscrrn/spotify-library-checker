import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import timers from "timers/promises";
import { credentials, failed } from "./helpers/fake-spotify.js";

// The session is in the home folder, so point it to a temporary one first, as in
// config.test.js
const home = fs.mkdtempSync(path.join(os.tmpdir(), "spotify-library-checker-"));
process.env.HOME = home;
process.env.USERPROFILE = home;
assert.equal(os.homedir(), home);
const { getSession, removeConfig, setConfig, setSession } = await import(
  "../lib/config.js"
);
const { createAccount } = await import("../lib/account.js");

const configDir = path.join(home, ".spotify-library-checker");
beforeEach(() => fs.rmSync(configDir, { recursive: true, force: true }));
after(() => fs.rmSync(home, { recursive: true, force: true }));

const { clientId } = credentials;

const tokens = (name, refresh_token) => ({
  status: 200,
  body: { access_token: name, expires_in: 3600, refresh_token },
});

// Create an account whose requests get these answers in order, or else fail. With
// `null` the answer is empty, and with a function it is what it returns.
async function setUp(t, refreshToken, answers) {
  const requests = [];
  t.mock.method(timers, "setTimeout", async () => {});
  t.mock.method(globalThis, "fetch", async (url, { method, headers, body }) => {
    const form = body && Object.fromEntries(body);
    requests.push({ url, method, token: headers?.Authorization, form });
    const next = answers.shift();
    const answer = typeof next === "function" ? await next() : next;
    if (answer === undefined) throw new TypeError("fetch failed");
    if (answer === null) return new Response("");
    const { status, body: content } = answer;
    return new Response(JSON.stringify(content), { status });
  });

  await setConfig(credentials);
  if (refreshToken) await setSession({ clientId, refreshToken });
  return { account: createAccount(credentials), requests };
}

test("uses the library with the session of the user", async (t) => {
  const { account, requests } = await setUp(t, "first", [
    tokens("one", "second"),
    { status: 200, body: [true, false] },
    null,
    null,
  ]);
  const uris = ["spotify:track:a", "spotify:track:b"];
  assert.deepEqual(await account.areSaved(uris), [true, false]);
  await account.setSaved("spotify:track:b", true);
  await account.setSaved("spotify:track:a", false);

  const [renewal, ...others] = requests;
  assert.equal(renewal.url, "https://accounts.spotify.com/api/token");
  // Without the secret, which Spotify rejects here
  assert.equal(renewal.token, undefined);
  assert.deepEqual(renewal.form, {
    client_id: clientId,
    grant_type: "refresh_token",
    refresh_token: "first",
  });

  const library = "https://api.spotify.com/v1/me/library";
  assert.deepEqual(
    others.map(({ url, method, token }) => [method, decodeURIComponent(url), token]),
    [
      ["GET", `${library}/contains?uris=${uris}`, "Bearer one"],
      ["PUT", `${library}?uris=spotify:track:b`, "Bearer one"],
      ["DELETE", `${library}?uris=spotify:track:a`, "Bearer one"],
    ]
  );
});

test("renews the session once for all the requests", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const { account, requests } = await setUp(t, "first", [
    tokens("one", "second"),
    null,
    tokens("two"),
    null,
    null,
    tokens("three", "third"),
    null,
  ]);
  const uri = "spotify:track:a";
  await account.setSaved(uri, true);

  // A minute before it expires
  t.mock.timers.tick(59 * 60 * 1000);
  await Promise.all([account.setSaved(uri, false), account.setSaved(uri, true)]);
  // Spotify did not give another one, so it is still the same
  assert.equal((await getSession()).refreshToken, "second");

  t.mock.timers.tick(59 * 60 * 1000 - 1);
  await account.isAllowed();
  assert.equal(requests.length, 5);
  t.mock.timers.tick(1);
  await account.setSaved(uri, true);
  assert.equal((await getSession()).refreshToken, "third");

  assert.deepEqual(
    requests.map(({ token, form }) => token ?? form.refresh_token),
    ["first", "Bearer one", "second", "Bearer two", "Bearer two", "second", "Bearer three"]
  );
});

test("does not save the session if the user disconnects while it renews", async (t) => {
  const renewed = tokens("one", "second");
  const { account } = await setUp(t, "first", [
    () => removeConfig().then(() => renewed),
  ]);
  await account.isAllowed();
  assert.equal(await getSession(), null);
  t.mock.restoreAll();

  // Or if they use another app
  const other = { ...credentials, clientId: "other-id" };
  const { account: last } = await setUp(t, "first", [
    () => setConfig(other).then(() => renewed),
  ]);
  await last.isAllowed();
  assert.equal((await getSession()).refreshToken, "first");
});

test("asks about many songs in several requests", async (t) => {
  const uris = Array.from({ length: 41 }, (_, i) => `spotify:track:${i}`);
  const { account, requests } = await setUp(t, "first", [
    tokens("one"),
    { status: 200, body: uris.slice(0, 40).map((_, i) => i === 39) },
    { status: 200, body: [true] },
  ]);
  const saved = await account.areSaved(uris);
  assert.deepEqual(
    uris.filter((_, i) => saved[i]),
    ["spotify:track:39", "spotify:track:40"]
  );
  assert.deepEqual(
    requests.slice(1).map(({ url }) => decodeURIComponent(url).split(",").length),
    [40, 1]
  );
});

test("only needs permission if Spotify says that the session ended", async (t) => {
  const { account, requests } = await setUp(t, null, []);
  assert.equal(await account.isAllowed(), false);
  assert.deepEqual(requests, []);
  t.mock.restoreAll();

  // It cannot know it without a connection
  const answers = [];
  const { account: other } = await setUp(t, "first", answers);
  await assert.rejects(other.isAllowed(), /Could not reach Spotify/);
  answers.push({ status: 400, body: { error: "invalid_grant" } });
  assert.equal(await other.isAllowed(), false);
  answers.push(tokens("one", "second"));
  assert.equal(await other.isAllowed(), true);
});

test("stops using a token that Spotify rejects", async (t) => {
  const { account, requests } = await setUp(t, "first", [
    tokens("one", "second"),
    failed(401, "The access token expired"),
    tokens("two", "third"),
    null,
  ]);
  const uri = "spotify:track:a";
  await assert.rejects(account.setSaved(uri, true), {
    message: "Spotify answered 401: The access token expired",
  });
  await account.setSaved(uri, true);
  assert.equal(requests.at(-1).token, "Bearer two");
});
