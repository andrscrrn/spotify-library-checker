// Runs the commands in temporary folders, so the tests never touch the real
// configuration, reports, music library or trash.

import { spawn } from "child_process";
import { once } from "events";
import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import { buffer } from "stream/consumers";
import { stripVTControlCharacters } from "util";
import { createSong } from "./create-media.js";
import { albumUrl, artistUrl, songUrl } from "./fake-spotify.js";

export const PROJECT_DIR = path.join(import.meta.dirname, "..", "..");

const REDIRECT_FETCH = new URL("./redirect-fetch.js", import.meta.url).href;
const FAKE_SYSTEM = new URL("./fake-system.js", import.meta.url).href;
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

  // Start a command without waiting for its end
  function start(command, { args = [], terminal, spotify, from = PROJECT_DIR }) {
    const preloads = [REDIRECT_FETCH, FAKE_SYSTEM];
    if (terminal) preloads.push(FAKE_TERMINAL);

    return spawn(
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

    // Line of song_matches.txt for a song and what was found for it: the same one, or
    // else an "Artist - Song"
    songLine(file, name, similarity = "100.0%", url) {
      const [artist] = file.split("/");
      const title = path.parse(file).name.replace(/^\d+ /, "");
      name ??= `${artist} - ${title}`;
      url ??= songUrl(name);
      return `${path.join(music, file)}\t${name}\t${url}\t${similarity}\n`;
    },

    // Write the reports as the check does: the folders with everything on Spotify, whose
    // songs are there too, the other folders, and the songs of these that are there
    saveReports(matches, noMatches = [], songs = []) {
      const matched = matches
        .filter((folder) => fs.existsSync(path.join(music, folder)))
        .flatMap((folder) =>
          fs
            .readdirSync(path.join(music, folder), { recursive: true })
            .filter((name) => /\.(mp3|m4a|wma)$/i.test(name))
            .map((name) => `${folder}/${name.replaceAll(path.sep, "/")}`)
        );
      const lines = {
        "spotify_matches.txt": matches.map((folder) => this.matchLine(folder)),
        "no_matches.txt": noMatches.map((name) => `${path.join(music, name)}\n`),
        "song_matches.txt": [...matched, ...songs].map((file) =>
          this.songLine(file)
        ),
      };
      for (const [name, content] of Object.entries(lines)) {
        fs.writeFileSync(path.join(cwd, name), content.join(""));
      }
    },

    readReport(name) {
      return fs.readFileSync(path.join(cwd, name), "utf-8");
    },

    // Start the review, which ends with the test or with `stop`. Use `request` to ask
    // for what the page uses, and `output` to get what it has printed until then.
    async startReview(options = {}) {
      const child = start("review.js", options);
      const closed = once(child, "close");
      const stop = () => {
        child.kill();
        return closed;
      };
      t.after(stop);

      let output = "";
      const url = await new Promise((resolve, reject) => {
        for (const stream of [child.stdout, child.stderr]) {
          stream.setEncoding("utf-8").on("data", (text) => {
            output += text;
            const [, opened] = output.match(/^Opened (.+)$/m) ?? [];
            if (opened) resolve(opened);
          });
        }
        closed.then(() => reject(new Error(`The review ended:\n${output}`)));
      });

      async function request(target, { method = "GET", headers, body } = {}) {
        const sent = http.request(new URL(target, url), { method, headers });
        // As it is, without solving any ".."
        sent.path = target;
        sent.end(body && JSON.stringify(body));
        const [response] = await once(sent, "response");
        const content = await buffer(response);
        const isJson = response.headers["content-type"] === "application/json";
        return {
          status: response.statusCode,
          headers: response.headers,
          body: isJson ? JSON.parse(content) : content,
        };
      }

      return {
        url,
        get output() {
          return output;
        },
        request,
        stop,
      };
    },

    // Run a command and return its exit code and everything it printed. Each
    // question gets the next answer, and the input closes when none are left.
    // Use `input` instead of `answers` to send everything at once, and
    // `terminal` to get what a person would see while typing.
    run(command, options = {}) {
      const { answers = [], input } = options;
      const child = start(command, options);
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
