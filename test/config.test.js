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
const { configExists, getConfig, getSession, setConfig, setSession } =
  await import("../config.js");

const configDir = path.join(home, ".spotify-library-checker");
const configFile = path.join(configDir, "config.json");
const sessionFile = path.join(configDir, "session.json");

beforeEach(() => fs.rmSync(configDir, { recursive: true, force: true }));
after(() => fs.rmSync(home, { recursive: true, force: true }));

test("there is no configuration until it is saved", async () => {
  assert.equal(await configExists(), false);
  assert.equal(await getConfig(), null);
});

test("saves the credentials and replaces them", async () => {
  assert.equal(await setConfig("old-id", "old-secret"), true);
  assert.equal(await setConfig("new-id", "new-secret"), true);

  assert.equal(await configExists(), true);
  assert.deepEqual(await getConfig(), {
    clientId: "new-id",
    clientSecret: "new-secret",
  });
});

test("saves the session of the user apart from the credentials", async () => {
  assert.equal(await getSession(), null);
  await setSession({ refreshToken: "test" });
  assert.equal(await configExists(), false);

  await setConfig("test-id", "test-secret");
  assert.deepEqual(await getSession(), { refreshToken: "test" });
});

test(
  "only the owner can read the credentials and the session",
  { skip: process.platform === "win32" && "Windows has no such permissions" },
  async () => {
    const readMode = (file) => fs.statSync(file).mode & 0o777;

    await setConfig("test-id", "test-secret");
    assert.equal(readMode(configFile), 0o600);
    await setSession({ refreshToken: "test" });
    assert.equal(readMode(sessionFile), 0o600);

    // Files saved by earlier versions were readable by everyone
    fs.chmodSync(configFile, 0o644);
    await setConfig("test-id", "test-secret");
    assert.equal(readMode(configFile), 0o600);
  }
);

test("a damaged file is not a valid configuration", async () => {
  fs.mkdirSync(configDir);
  fs.writeFileSync(configFile, "{");
  assert.equal(await getConfig(), null);
});

test("tells when the credentials cannot be saved", async (t) => {
  const { mock } = t.mock.method(console, "error", () => {});
  fs.writeFileSync(configDir, "a file where the folder should be");

  assert.equal(await setConfig("test-id", "test-secret"), false);
  assert.equal(mock.calls[0].arguments[0], "Error saving configuration:");
});
