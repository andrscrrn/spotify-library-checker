// Runs the commands in temporary folders, so the tests never touch the real
// configuration, reports, music library or trash.

import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { stripVTControlCharacters } from "util";
import { createSong } from "./create-media.js";
import { albumUrl, artistUrl } from "./fake-spotify.js";

export const PROJECT_DIR = path.join(import.meta.dirname, "..", "..");

const REDIRECT_FETCH = new URL("./redirect-fetch.js", import.meta.url).href;
const FAKE_TRASH = new URL("./fake-trash.js", import.meta.url).href;
const FAKE_TERMINAL = new URL("./fake-terminal.js", import.meta.url).href;
const PROMPT = /(Client ID: |Client Secret: |\[y\/N\] )$/;

export function createSandbox(t) {
  // The temporary folder of macOS is a link, and the reports have real paths
  const root = fs.mkdtempSync(
    path.join(fs.realpathSync(os.tmpdir()), "spotify-library-checker-")
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const home = path.join(root, "home");
  const cwd = path.join(root, "cwd");
  const music = path.join(root, "music");
  const trash = path.join(root, "trash");
  for (const dir of [home, cwd, music, trash]) fs.mkdirSync(dir);

  const configFile = path.join(home, ".spotify-library-checker", "config.json");

  // Add songs, each one as "Artist/Album/Song.mp3" or as { name, artist, seconds } to
  // choose what the file says. With `content` it is not a song.
  function addFiles(...files) {
    for (const file of files) {
      const { name, content, ...song } =
        typeof file === "string" ? { name: file } : file;
      fs.mkdirSync(path.join(music, path.dirname(name)), { recursive: true });
      fs.writeFileSync(path.join(music, name), content ?? createSong(song));
    }
  }

  return {
    root,
    cwd,
    music,
    trash,
    configFile,

    addFiles,

    // Add folders, each one as "Artist", which is empty, or as "Artist/Album", which
    // has a song
    addFolders(...names) {
      for (const name of names) {
        if (name.includes("/")) addFiles(`${name}/song.mp3`);
        else fs.mkdirSync(path.join(music, name));
      }
    },

    saveConfig(content) {
      fs.mkdirSync(path.dirname(configFile));
      fs.writeFileSync(configFile, content);
    },

    // Line of spotify_matches.txt for a folder and what was found for it: an
    // "Artist" or an "Artist - Album"
    matchLine(folder, name = folder, similarity = "100.0%", url) {
      url ??= name.includes(" - ") ? albumUrl(name) : artistUrl(name);
      return `${path.join(music, folder)}\t${name}\t${url}\t${similarity}\n`;
    },

    readReport(name) {
      return fs.readFileSync(path.join(cwd, name), "utf-8");
    },

    // Run a command and return its exit code and everything it printed. Each
    // question gets the next answer, and the input closes when none are left.
    // Use `input` instead of `answers` to send everything at once, and
    // `terminal` to get what a person would see while typing.
    run(command, options = {}) {
      const { args = [], answers = [], input, terminal, spotify } = options;
      const { from = PROJECT_DIR } = options;
      const preloads = [REDIRECT_FETCH, FAKE_TRASH];
      if (terminal) preloads.push(FAKE_TERMINAL);

      const child = spawn(
        process.execPath,
        [
          ...preloads.flatMap((file) => ["--import", file]),
          path.join(from, command),
          ...args,
        ],
        {
          cwd,
          env: {
            ...process.env,
            HOME: home,
            USERPROFILE: home,
            FAKE_SPOTIFY_URL: spotify?.url,
            FAKE_TRASH: trash,
          },
          timeout: 10_000,
        }
      );

      if (input) child.stdin.end(input);

      const pending = [...answers];
      let output = "";
      let answered = 0;
      for (const stream of [child.stdout, child.stderr]) {
        stream.setEncoding("utf-8").on("data", (text) => {
          output += text;
          const unanswered = output.slice(answered);
          if (!PROMPT.test(stripVTControlCharacters(unanswered))) return;
          answered = output.length;
          if (pending.length > 0) child.stdin.write(`${pending.shift()}\n`);
          else child.stdin.end();
        });
      }

      return new Promise((resolve, reject) => {
        child.on("close", (code, signal) => {
          output = stripVTControlCharacters(output);
          // The timeout ends the command with this signal
          if (signal === "SIGTERM") {
            reject(new Error(`${command} did not end:\n${output}`));
          } else {
            resolve({ code, signal, output });
          }
        });
      });
    },
  };
}
