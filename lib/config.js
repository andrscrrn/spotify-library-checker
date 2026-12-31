import { promises as fs } from "fs";
import path from "path";
import os from "os";

// The folder of the program, which is the same one wherever the user runs it
export const CONFIG_DIR = path.join(os.homedir(), ".spotify-library-checker");
const CONFIG_FILE = path.join(CONFIG_DIR, "config.json");
const SESSION_FILE = path.join(CONFIG_DIR, "session.json");
const CHECKS_FILE = path.join(CONFIG_DIR, "checks.json");

async function read(file) {
  try {
    return JSON.parse(await fs.readFile(file, "utf-8"));
  } catch {
    return null;
  }
}

async function write(file, content) {
  // Ensure config directory exists
  await fs.mkdir(CONFIG_DIR, { recursive: true });

  // The files hold secrets, so only their owner can read them
  await fs.writeFile(file, JSON.stringify(content, null, 2), { mode: 0o600 });
  // `mode` only applies to new files, so fix the ones that already existed
  await fs.chmod(file, 0o600);
}

// Get the credentials of the user, or null if there are none that can be used
export async function getConfig() {
  const config = await read(CONFIG_FILE);
  return config?.clientId && config.clientSecret ? config : null;
}

// The same, or an error that says what to do
export async function requireConfig() {
  const config = await getConfig();
  if (config) return config;

  const command = "'spotify-library-checker-configure'";
  const exists = await fs.access(CONFIG_FILE).then(
    () => true,
    () => false
  );
  throw new Error(
    exists
      ? `Could not read the configuration. Please run ${command} again.`
      : `Configuration not found. Please run ${command} first.`
  );
}

export async function setConfig({ clientId, clientSecret }) {
  await write(CONFIG_FILE, { clientId, clientSecret });
}

// The session of the user on Spotify, if they allowed the tool to use their library
export async function getSession() {
  return read(SESSION_FILE);
}

export async function setSession(session) {
  await write(SESSION_FILE, session);
}

// Delete the credentials and the session. The credentials go last, so that it is still
// connected if something fails.
export async function removeConfig() {
  for (const file of [SESSION_FILE, CONFIG_FILE]) await fs.rm(file, { force: true });
}

// The music folder of the lists that are in a folder, which they do not say
export async function getMusicFolder(listsFolder) {
  const checks = await read(CHECKS_FILE);
  return checks?.[listsFolder] ?? null;
}

export async function setMusicFolder(listsFolder, folder) {
  const checks = await read(CHECKS_FILE);
  await write(CHECKS_FILE, { ...checks, [listsFolder]: folder });
}
