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
// The end of any question
const PROMPT = /(?:: |\[(?:y\/N|Y\/n)\] )$/;

// The page and the step by step mode keep the lists in the folder of the program, which is
// in the home folder. The check of a folder writes them in the current one.
export function createSandbox(t, { areListsInHome = false } = {}) {
  // The temporary folder of macOS is a link, and the reports have real paths
  const root = fs.mkdtempSync(
    path.join(fs.realpathSync(os.tmpdir()), "spotify-library-checker-")
  );
  // A page that is still open could write there
  const openPages = [];
  t.after(async () => {
    await Promise.all(openPages.map((stop) => stop()));
    fs.rmSync(root, { recursive: true, force: true });
  });

  const home = path.join(root, "home");
  const cwd = path.join(root, "cwd");
  const music = path.join(root, "music");
  const trash = path.join(root, "trash");
  for (const dir of [home, cwd, music, trash]) fs.mkdirSync(dir);

  const programFolder = path.join(home, ".spotify-library-checker");
  const configFile = path.join(programFolder, "config.json");
  const lists = areListsInHome ? programFolder : cwd;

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

  // Line of spotify_matches.txt for a folder and what was found for it: an "Artist" or
  // an "Artist - Album"
  function matchLine(folder, name = folder, similarity = "100.0%", url) {
    url ??= name.includes(" - ") ? albumUrl(name) : artistUrl(name);
    return `${path.join(music, folder)}\t${name}\t${url}\t${similarity}\n`;
  }

  // Line of song_matches.txt for a song and what was found for it: the same one, or
  // else an "Artist - Song"
  function songLine(file, name, similarity = "100.0%", url) {
    const [artist] = file.split("/");
    const title = path.parse(file).name.replace(/^\d+ /, "");
    name ??= `${artist} - ${title}`;
    url ??= songUrl(name);
    return `${path.join(music, file)}\t${name}\t${url}\t${similarity}\n`;
  }

  // Start a command without waiting for its end
  function start(command, options) {
    const { args = [], terminal, spotify, choice, from = PROJECT_DIR } = options;
    const { currentFolder = cwd, port } = options;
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
        cwd: currentFolder,
        env: {
          ...process.env,
          HOME: home,
          USERPROFILE: home,
          FAKE_SPOTIFY_URL: spotify?.url,
          FAKE_TRASH: trash,
          // The folder that the user chooses in the window of the system
          ...(choice && { FAKE_CHOICE: choice }),
          // The one that the page tries first
          ...(port && { FAKE_PORT: port }),
        },
        // Only for one that hangs, because some computers are much slower than others
        timeout: 60_000,
      }
    );
  }

  return {
    root,
    home,
    cwd,
    music,
    trash,
    configFile,
    lists,

    addFiles,
    matchLine,
    songLine,

    // Add folders, each one as "Artist", which is empty, or as "Artist/Album", which
    // has a song
    addFolders(...names) {
      for (const name of names) {
        if (name.includes("/")) addFiles(`${name}/song.mp3`);
        else fs.mkdirSync(path.join(music, name));
      }
    },

    saveConfig(content) {
      fs.mkdirSync(path.dirname(configFile), { recursive: true });
      fs.writeFileSync(configFile, content);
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
      const contents = {
        "spotify_matches.txt": matches.map((folder) => matchLine(folder)),
        "no_matches.txt": noMatches.map((name) => `${path.join(music, name)}\n`),
        "song_matches.txt": [...matched, ...songs].map((file) =>
          songLine(file)
        ),
      };
      fs.mkdirSync(lists, { recursive: true });
      for (const [name, lines] of Object.entries(contents)) {
        fs.writeFileSync(path.join(lists, name), lines.join(""));
      }
    },

    // Get what a list has, or null if there is none
    readReport(name) {
      const file = path.join(lists, name);
      return fs.existsSync(file) ? fs.readFileSync(file, "utf-8") : null;
    },

    // Start the page, which ends with the test or with `stop`. Use `request` to ask for
    // what the page uses, and `output` to get what it has printed until then.
    async startPage(options = {}) {
      const child = start("index.js", options);
      if (options.input) child.stdin.end(options.input);
      const closed = once(child, "close");
      const stop = () => {
        child.kill();
        return closed;
      };
      openPages.push(stop);

      let output = "";
      const url = await new Promise((resolve, reject) => {
        for (const stream of [child.stdout, child.stderr]) {
          stream.setEncoding("utf-8").on("data", (text) => {
            output += text;
            const [, opened] = output.match(/^Opened (.+)$/m) ?? [];
            if (opened) resolve(opened);
          });
        }
        closed.then(() => reject(new Error(`The page ended:\n${output}`)));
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
    // question gets the next answer, and the input closes when none are left. An answer can
    // be a function that returns it, to do something while the question waits.
    // Use `input` instead of `answers` to send everything at once, `terminal` to
    // get what a person would see while typing, and `stopAt` or `typeAt` to send Ctrl+C
    // or an answer that nobody asked for when it prints something. The second one can have a
    // function to call when the command has the answer.
    run(command, options = {}) {
      const { answers = [], input, stopAt } = options;
      const { typeAt: [typeAt, typed, whenTyped] = [] } = options;
      const child = start(command, options);
      if (input) child.stdin.end(input);

      const pending = [...answers];
      let stopping = null;
      let isTyped = false;
      let output = "";
      let answered = 0;
      for (const stream of [child.stdout, child.stderr]) {
        stream.setEncoding("utf-8").on("data", (text) => {
          output += text;
          if (!stopping && stopAt?.test(output)) {
            // With npx each Ctrl+C comes twice, at any moment, and the user can press it
            // again if the command does not end
            stopping = setInterval(() => child.kill("SIGINT"), 1);
          }
          if (!isTyped && typeAt?.test(output)) {
            isTyped = true;
            child.stdin.write(typed, whenTyped);
          }
          const unanswered = output.slice(answered);
          if (!PROMPT.test(stripVTControlCharacters(unanswered))) return;
          answered = output.length;
          if (pending.length === 0) {
            child.stdin.end();
            return;
          }
          const answer = pending.shift();
          child.stdin.write(`${typeof answer === "function" ? answer() : answer}\n`);
        });
      }

      return new Promise((resolve, reject) => {
        child.on("close", (code, signal) => {
          clearInterval(stopping);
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
