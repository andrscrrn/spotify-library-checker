import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";

// config.js looks for the home folder when it loads, so point it to a temporary
// one first. The check protects the real configuration if that ever fails.
const home = fs.mkdtempSync(path.join(os.tmpdir(), "spotify-library-checker-"));
process.env.HOME = home;
process.env.USERPROFILE = home;
assert.equal(os.homedir(), home);
const {
  getConfig,
  getMusicFolder,
  getSession,
  removeConfig,
  requireConfig,
  setConfig,
  setMusicFolder,
  setSession,
} = await import("../lib/config.js");

const configDir = path.join(home, ".spotify-library-checker");
const configFile = path.join(configDir, "config.json");
const sessionFile = path.join(configDir, "session.json");
const credentials = { clientId: "test-id", clientSecret: "test-secret" };

beforeEach(() => fs.rmSync(configDir, { recursive: true, force: true }));
after(() => fs.rmSync(home, { recursive: true, force: true }));

test("there is no configuration until it is saved", async () => {
  assert.equal(await getConfig(), null);
  await assert.rejects(requireConfig(), /not found.*-configure' first/);
});

test("saves the credentials and replaces them", async () => {
  await setConfig({ clientId: "old-id", clientSecret: "old-secret" });
  await setConfig(credentials);
  assert.deepEqual(await getConfig(), credentials);
  assert.deepEqual(await requireConfig(), credentials);
});

test("saves the session of the user apart from the credentials", async () => {
  assert.equal(await getSession(), null);
  await setSession({ refreshToken: "test" });
  assert.equal(await getConfig(), null);

  await setConfig(credentials);
  assert.deepEqual(await getSession(), { refreshToken: "test" });
});

test(
  "only the owner can read the credentials and the session",
  { skip: process.platform === "win32" && "Windows has no such permissions" },
  async () => {
    const readMode = (file) => fs.statSync(file).mode & 0o777;

    await setConfig(credentials);
    assert.equal(readMode(configFile), 0o600);
    await setSession({ refreshToken: "test" });
    assert.equal(readMode(sessionFile), 0o600);

    // Files saved by earlier versions were readable by everyone
    fs.chmodSync(configFile, 0o644);
    await setConfig(credentials);
    assert.equal(readMode(configFile), 0o600);
  }
);

test("a damaged file is not a valid configuration", async () => {
  fs.mkdirSync(configDir);
  for (const content of ["{", "{}", "null", '{ "clientId": "test-id" }']) {
    fs.writeFileSync(configFile, content);
    assert.equal(await getConfig(), null, content);
    await assert.rejects(requireConfig(), /Could not read.*-configure' again/);
  }
});

test("fails when the credentials cannot be saved", async () => {
  fs.writeFileSync(configDir, "a file where the folder should be");
  await assert.rejects(setConfig(credentials), { code: "EEXIST" });
});

test("remembers the music folder of the lists in each folder", async (t) => {
  assert.equal(await getMusicFolder(), null);
  await setMusicFolder("/music");

  const cwd = process.cwd();
  t.after(() => process.chdir(cwd));
  process.chdir(home);
  assert.equal(await getMusicFolder(), null);
  await setMusicFolder("/other");
  assert.equal(await getMusicFolder(), "/other");
  process.chdir(cwd);
  assert.equal(await getMusicFolder(), "/music");
});

test("deletes the credentials and the session, but not the music folders", async () => {
  // There can be nothing to delete
  await removeConfig();
  await setConfig(credentials);
  await setSession({ refreshToken: "test" });
  await setMusicFolder("/music");
  await removeConfig();
  assert.deepEqual(fs.readdirSync(configDir), ["checks.json"]);
  assert.equal(await getMusicFolder(), "/music");
});

test("is still connected if it cannot delete everything", async () => {
  await setConfig(credentials);
  fs.mkdirSync(sessionFile);
  await assert.rejects(removeConfig());
  assert.deepEqual(await getConfig(), credentials);
});
