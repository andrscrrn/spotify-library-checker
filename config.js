import { promises as fs } from "fs";
import path from "path";
import os from "os";

const CONFIG_DIR = path.join(os.homedir(), ".spotify-library-checker");
const CONFIG_FILE = path.join(CONFIG_DIR, "config.json");
const SESSION_FILE = path.join(CONFIG_DIR, "session.json");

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

export async function getConfig() {
  return read(CONFIG_FILE);
}

export async function setConfig(clientId, clientSecret) {
  try {
    await write(CONFIG_FILE, { clientId, clientSecret });
    return true;
  } catch (error) {
    console.error("Error saving configuration:", error.message);
    return false;
  }
}

export async function configExists() {
  try {
    await fs.access(CONFIG_FILE);
    return true;
  } catch {
    return false;
  }
}

// The session of the user on Spotify, if they allowed the tool to use their library
export async function getSession() {
  return read(SESSION_FILE);
}

export async function setSession(session) {
  await write(SESSION_FILE, session);
}
