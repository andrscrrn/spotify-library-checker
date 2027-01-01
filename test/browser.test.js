// Uses the page in a real browser, as a person does

import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import { browserPath, openPage } from "./helpers/browser.js";
import { createSilence } from "./helpers/create-media.js";
import {
  credentials,
  failed,
  foundAlbums,
  foundTracks,
  startFakeSpotify,
  withFields,
} from "./helpers/fake-spotify.js";
import { createSandbox } from "./helpers/sandbox.js";

const options = { skip: !browserPath && "This computer has no Chrome" };

// Open the page of someone who has these songs, and whose last check found them all but
// the ones called "Demo"
async function openReview(t, files, { hash = "", answers } = {}) {
  const sandbox = createSandbox(t, { areListsInHome: true });
  sandbox.saveConfig(JSON.stringify(credentials));
  sandbox.addFiles(...files);
  const names = files.map((file) => file.name ?? file);
  const songs = names.filter((name) => !name.includes("Demo"));
  const albums = new Set(names.map((name) => path.dirname(name)));
  // There is always another artist, as in any library
  sandbox.saveReports([], ["Someone Else", ...albums], songs);
  const spotify = await startFakeSpotify(t, answers);
  const server = await sandbox.startPage({ spotify });
  const page = await openPage(t, `${server.url}/${hash}`);
  return { ...sandbox, ...page, server, spotify };
}

test("does everything, from the credentials to the trash", options, async (t) => {
  const sandbox = createSandbox(t, { areListsInHome: true });
  sandbox.addFolders("Adele/19", "Muse/Absolution", "Muse/My Mixtape", "Muse/Showbiz");
  const usual = path.join(sandbox.home, "Music", "Music", "Media", "Music");
  fs.mkdirSync(path.dirname(usual), { recursive: true });
  fs.renameSync(sandbox.music, usual);
  const spotify = await startFakeSpotify(t, {
    "19 Adele": [foundAlbums("Adele - 19")],
    "Absolution Muse": [foundAlbums("Muse - Absolution")],
    "Showbiz Muse": [foundAlbums("Muse - Showbiz")],
  });
  const { url } = await sandbox.startPage({ spotify });
  const { click, write, waitForText, getTexts, evaluate, errors } =
    await openPage(t, url);

  // Connect
  await waitForText("h2", "Connect to Spotify");
  assert.deepEqual(await getTexts("#steps a[href]"), ["Connect"]);
  // Without touching what the user has copied
  await evaluate(() => {
    navigator.clipboard.writeText = async (text) => {
      window.copied = text;
    };
  });
  await click("#copy");
  await waitForText("#copy", "Copied");
  const address = "http://127.0.0.1:8731/callback";
  assert.deepEqual(await getTexts("#redirect-uri"), [address]);
  assert.equal(await evaluate(() => window.copied), address);
  const { clientId, clientSecret } = credentials;
  for (const secret of ["wrong", clientSecret]) {
    await evaluate(() => document.querySelector("#credentials").reset());
    await click("#client-id");
    await write(clientId);
    await click("#client-secret");
    await write(secret);
    await click("#save-credentials");
    if (secret === "wrong") {
      await waitForText("#credentials-error", "does not accept these codes");
    }
  }

  // Check
  await waitForText(".folder", "2 artists and 4 albums");
  await click("#start");
  await waitForText("#last-title", "It is ready.");
  assert.deepEqual(await getTexts("#last-summary"), [
    "Spotify has all the songs of 3 albums.",
  ]);
  assert.deepEqual(await getTexts("#check-log li"), [
    "Adele",
    "✓ 19",
    "Muse",
    "✓ Absolution",
    "✗ My Mixtape",
    "✓ Showbiz",
  ]);
  await click("#missing summary");
  await waitForText("#missing-log", "My Mixtape");
  assert.deepEqual(await getTexts("#missing-log li"), [
    "Muse",
    "My Mixtape All its songs (1)",
  ]);

  // Listen and decide
  await click("#last-review");
  await waitForText("#review h2", "Adele");
  await click(".version.local");
  // It has no sound
  await waitForText("#local-title", "This browser cannot play song.mp3");
  await click(".decision .delete");
  await waitForText("#progress", "2 to decide · 1 to delete · 0 to keep");
  await click("#next");
  await waitForText("#review h2", "Muse");
  await click("#review .album:nth-of-type(1) .delete");
  await click("#review .album:nth-of-type(2) .keep");
  await waitForText("#progress", "All decided · 2 to delete · 1 to keep");
  // Another click on the same one undoes it
  await click("#review .album:nth-of-type(2) .keep");
  await waitForText("#progress", "1 to decide · 2 to delete · 0 to keep");

  // Move to the trash
  await click("#finish");
  await waitForText("#summary", "Not decided yet, so they stay: 1 album.");
  await click("#move", "Move 2 albums to the trash");
  await waitForText("#question", "Move 2 albums to the trash?");
  assert.equal(await evaluate(() => document.activeElement.id), "cancel");
  await click("#cancel");
  assert.deepEqual(fs.readdirSync(sandbox.trash), []);
  await click("#move");
  await click("#confirm");
  await waitForText("#result", "Moved 2 albums to the trash. Empty it to get");
  assert.deepEqual(fs.readdirSync(sandbox.trash).sort(), ["Absolution", "Adele"]);
  assert.deepEqual(fs.readdirSync(path.join(usual, "Muse")), ["My Mixtape", "Showbiz"]);
  await waitForText("#summary", 'Nothing is marked as "Can be deleted".');
  assert.deepEqual(await getTexts("#artists li"), ["Muse 1 left"]);
  // And the other steps know it
  await click("#steps a[href]", "Check");
  await waitForText("#last-summary", "Spotify has all the songs of 1 album.");
  await waitForText(".folder", "1 artist and 2 albums");
  await click("#last-review");
  // The one that was in the player is not there anymore
  await click("#artists a", "Muse");
  await waitForText("#local-title", "Choose a song to listen to it");
  assert.deepEqual(errors, []);
});

test("stops the check, and goes on with it", options, async (t) => {
  const sandbox = createSandbox(t, { areListsInHome: true });
  const { music } = sandbox;
  sandbox.saveConfig(JSON.stringify(credentials));
  sandbox.addFolders("Adele/19", "Muse/Absolution", "Radiohead/Kid A");
  const quotaExceeded = failed(429, "Quota exceeded", { reason: "QUOTA_EXCEEDED" });
  const spotify = await startFakeSpotify(t, {
    "19 Adele": [foundAlbums("Adele - 19"), quotaExceeded, new Promise(() => {})],
    "Absolution Muse": [new Promise(() => {}), foundAlbums("Muse - Absolution")],
  });
  const { url } = await sandbox.startPage({ spotify, choice: music });
  const { click, write, press, reload, waitForText, getTexts, evaluate, errors } =
    await openPage(t, url);

  // The music is not in the usual places
  await waitForText("#folder-note", "It is not in any of the usual places.");
  assert.equal(await evaluate(() => document.querySelector("#start").disabled), true);
  await click("#path");
  await write(path.join(music, "Gone"));
  await press("Enter");
  await waitForText("#choose-error", "The provided directory does not exist.");
  // A folder without any artist
  await evaluate(() => document.querySelector("#path").select());
  await write(sandbox.trash);
  await press("Enter");
  await waitForText(".folder", "It needs a folder for each artist");
  assert.equal(await evaluate(() => document.querySelector("#start").disabled), true);
  // The window of the system chooses the right one
  await click("#browse");
  await waitForText(".folder", "3 artists and 3 albums");
  assert.deepEqual(await getTexts("#choose-error"), []);
  // Enter looks inside another one, and does not check the last one
  await click("#path");
  await write(sandbox.trash);
  await press("Enter");
  await waitForText(".folder:has(:checked)", "It needs a folder for each artist");
  await click("#browse");
  await waitForText(".folder:has(:checked)", "3 artists and 3 albums");
  await click("#start");

  await waitForText("#check-status", "2 of 3 artists · Muse");
  assert.deepEqual(await getTexts("#check-counts"), [
    "✓ 1 complete on Spotify ✗ 0 not complete",
  ]);
  assert.match(await evaluate(() => document.title), /^2\/3 · /);
  // It goes on if the user looks at another step, and if the page loads again
  await click("#steps a[href]", "Connect");
  await waitForText("h3", "You are connected");
  await click("#disconnect");
  await waitForText("#disconnection p", "The check that is running stops too.");
  await press("Escape");
  await reload();
  await click("#steps a[href]", "Check");
  await waitForText("#check-status", "2 of 3 artists · Muse");
  await click("#stop");
  await waitForText("#last-title", "You stopped it. This is what it found until then.");

  await click("#continue", "Go on with the 2 artists left");
  await waitForText("#last-title", "It is ready.");
  assert.deepEqual(await getTexts("#check-log li"), [
    "Muse",
    "✓ Absolution",
    "Radiohead",
    "✗ Kid A",
  ]);
  assert.deepEqual(await getTexts("#last-summary"), [
    "Spotify has all the songs of 2 albums.",
  ]);
  assert.equal(await evaluate(() => document.title), "Spotify Library Checker");

  // A check that finds nothing does not replace the last one
  const seeLastCheck = async () => {
    const [summary] = await getTexts("#last-summary");
    assert.match(summary, /^You still have the last check: .*music, .+ [AP]M\. Spotify has/);
    assert.match(summary, /all the songs of 2 albums\.$/);
  };
  await click("#start");
  await waitForText("#last-title", "It could not check anything. ");
  await seeLastCheck();
  await click("#start");
  await waitForText("#check-status", "1 of 3 artists · Adele");
  await click("#stop");
  await waitForText("#last-title", "You stopped it before it found anything.");
  await seeLastCheck();
  assert.deepEqual(errors, []);
});

test("disconnects from Spotify if the user confirms it", options, async (t) => {
  const files = ["Muse/Absolution/a.mp3"];
  const { configFile, errors, ...page } = await openReview(t, files, {
    hash: "#/connect",
  });
  const { click, press, write, waitForEvent, waitForText, getTexts, evaluate } = page;
  const sessionFile = path.join(configFile, "..", "session.json");
  const ask = async () => {
    await click("#disconnect");
    await waitForText("#disconnection h2", "Disconnect from Spotify?");
  };
  const close = (task) => waitForEvent("#disconnection", "close", task);
  const cancel = () => click("#disconnection button", "Cancel");

  await ask();
  assert.equal(await evaluate(() => document.activeElement.innerText), "Cancel");
  assert.doesNotMatch((await getTexts("#disconnection p")).join(), /stops too/);
  await close(() => press("Enter"));
  await ask();
  await close(cancel);

  // It could not do it, and then the user changes their mind
  fs.mkdirSync(sessionFile);
  await ask();
  await click("#disconnection button", "Disconnect");
  await waitForText("#disconnect-error", "You are still connected. ");
  fs.rmdirSync(sessionFile);
  await ask();
  await close(cancel);
  await ask();
  await close(() => press("Escape"));
  await ask();
  assert.equal(fs.existsSync(configFile), true);

  await click("#disconnection button", "Disconnect");
  await waitForText("#disconnected", "You are disconnected.");
  assert.equal(fs.existsSync(configFile), false);
  assert.deepEqual(await getTexts("#connected"), []);
  assert.deepEqual(await getTexts("#steps a[href]"), ["Connect"]);

  // What the last check found is still there
  for (const [input, code] of [
    ["#client-id", credentials.clientId],
    ["#client-secret", credentials.clientSecret],
  ]) {
    await click(input);
    await write(code);
  }
  await click("#save-credentials");
  await waitForText("#last-summary", "Spotify has all the songs of 1 album.");
  await click("#steps a[href]", "Connect");
  await waitForText("h3", "You are connected");
  for (const id of ["#disconnected", "#disconnect-error"]) {
    assert.deepEqual((await getTexts(id)).filter(Boolean), [], id);
  }
  assert.deepEqual(errors, []);
});

test("sees that the user disconnected in another tab", options, async (t) => {
  const files = ["Muse/Absolution/a.mp3"];
  const { click, reload, waitForText, getTexts, server, errors } = await openReview(
    t,
    files
  );
  const { request } = server;
  await waitForText("#review h2", "Muse");
  await request("/credentials", { method: "DELETE" });
  await click("#steps a[href]", "Connect");
  await waitForText("#credentials h3", "Create an app on Spotify");
  assert.deepEqual(await getTexts("#steps a[href]"), ["Connect"]);
  assert.deepEqual(await getTexts("#connected"), []);

  // Also when it cannot go on
  await request("/credentials", { method: "PUT", body: credentials });
  await reload();
  await click("#connected a", "Choose your music");
  await waitForText("#last-review", "Listen and decide");
  // The first step can still be asking if it is connected
  await reload();
  await waitForText("#last-review", "Listen and decide");
  await request("/credentials", { method: "DELETE" });
  await click("#last-review");
  await waitForText("#problem-message", "Connect to Spotify first.");
  await click("#try-again");
  await waitForText("#credentials h3", "Create an app on Spotify");
  assert.deepEqual(errors, []);
});

test("chooses a folder while it looks for the usual ones", options, async (t) => {
  const sandbox = createSandbox(t, { areListsInHome: true });
  const { home, music } = sandbox;
  sandbox.saveConfig(JSON.stringify(credentials));
  sandbox.addFolders("Songs/Adele/25", "Songs/Muse/Absolution");
  const other = path.join(home, "Music", "Queen");
  fs.cpSync(path.join(music, "Songs", "Muse"), other, { recursive: true });
  const spotify = await startFakeSpotify(t);
  // The artists are in the one inside
  const { url } = await sandbox.startPage({ spotify, choice: music });
  const { click, waitForText, getTexts, evaluate, errors } = await openPage(
    t,
    `${url}/#/connect`
  );
  await waitForText("h3", "You are connected");
  // There can be a lot of music in a drive that is slow
  await evaluate(() => {
    const { fetch } = window;
    const ready = new Promise((resolve) => {
      window.finish = resolve;
    });
    window.fetch = async (address, details) => {
      if (address === "/folders") await ready;
      return fetch(address, details);
    };
  });
  await click("#steps a[href]", "Check");
  await waitForText("#folder-note", "Looking for your music…");
  await click("#browse");
  await waitForText(".folder:has(:checked)", "Adele, Muse");
  await evaluate(() => window.finish());
  await waitForText(".folder", "Queen");
  assert.deepEqual(await getTexts(".folder:has(:checked) small"), [
    "2 artists and 2 albums",
    "Adele, Muse",
  ]);
  const note = [`The artists seem to be in ${path.join(music, "Songs")}`];
  assert.deepEqual(await getTexts("#folder-note"), note);
  assert.deepEqual(await getTexts("#choose-error"), []);
  assert.deepEqual(errors, []);
});

test("starts another check right after the last one", options, async (t) => {
  const sandbox = createSandbox(t, { areListsInHome: true });
  sandbox.saveConfig(JSON.stringify(credentials));
  sandbox.addFolders("Adele/19");
  const spotify = await startFakeSpotify(t, {
    "19 Adele": [foundAlbums("Adele - 19"), new Promise(() => {})],
  });
  const { url } = await sandbox.startPage({ spotify, choice: sandbox.music });
  const { click, waitFor, waitForText, getTexts, evaluate, errors } = await openPage(
    t,
    url
  );
  await click("#browse");
  await waitForText(".folder", "1 artist and 1 album");
  // With a lot of music, looking in the folders takes a while
  await evaluate(() => {
    const { fetch } = window;
    window.waiting = new Map();
    window.fetch = async (address, details) => {
      if (["/state", "/folders"].includes(address)) {
        await new Promise((resolve) => window.waiting.set(address, resolve));
      }
      return fetch(address, details);
    };
  });
  await click("#start");
  await waitFor(() => window.waiting.has("/state"));
  // It does not have the result yet
  assert.deepEqual(await getTexts("#choose, #last-check, #check-title"), [
    `Checking ${sandbox.music}`,
  ]);
  await evaluate(() => window.waiting.get("/state")());
  await waitForText("#last-title", "It is ready.");
  await waitFor(() => window.waiting.has("/folders"));
  await click("#start");
  await waitForText("#check-status", "1 of 1 artist · Adele");
  await evaluate(() => window.waiting.get("/folders")());
  assert.deepEqual(await getTexts("#choose, #last-check"), []);
  assert.deepEqual(errors, []);
});

test("goes on from the same moment in the other player", options, async (t) => {
  const songs = ["1 Hysteria", "2 Endlessly"];
  const { errors, ...page } = await openReview(
    t,
    songs.map((name) => ({
      name: `Muse/Absolution/${name}.wav`,
      content: createSilence(),
    }))
  );
  const { click, waitFor, waitForEvent, waitForText, getTexts, evaluate } = page;
  const uri = (title) => `spotify:track:${encodeURIComponent(`Muse - ${title}`)}`;
  const getCalls = () => evaluate(() => window.spotify.calls.splice(0));
  const getCallsToPlay = async () =>
    (await getCalls()).filter(([name]) => name !== "pause");
  const waitForPlaying = (...versions) =>
    waitFor(
      (versions) => {
        const pressed = document.querySelectorAll('.version[aria-pressed="true"]');
        const names = [...pressed].map(({ innerText, classList }) =>
          `${classList[1]} ${innerText.split("\n")[0]}`
        );
        return names.join() === versions.join();
      },
      versions
    );

  const moveFile = async (seconds) => {
    await waitFor(() => document.querySelector("audio").currentTime > 0);
    await evaluate((seconds) => {
      document.querySelector("audio").currentTime = seconds;
    }, seconds);
  };

  // The song goes on while the test works
  const assertIsAround = (seconds, expected) =>
    assert.ok(seconds >= expected && seconds < expected + 10, String(seconds));

  // From the file to Spotify
  await click(".version.local", "Hysteria");
  await waitForPlaying("local 1 Hysteria.wav");
  await moveFile(90);
  await waitForEvent("audio", "pause", () => click(".version.spotify", "Hysteria"));
  await waitForPlaying("spotify Hysteria");
  assert.equal(await evaluate(() => document.querySelector("audio").paused), true);
  await waitFor(() => window.spotify.state.position >= 90_000);
  const [load, ...calls] = await getCalls();
  assert.deepEqual(load, ["load", uri("Hysteria")]);
  const [resume, [action, moment]] = calls.slice(-2);
  assert.deepEqual([resume, action], [["resume"], "seek"]);
  assertIsAround(moment, 90);

  // And back
  await evaluate(() => window.spotify.tell({ position: 120_000 }));
  await click(".version.local", "Hysteria");
  await waitForPlaying("local 1 Hysteria.wav");
  const { currentTime, paused } = await evaluate(() => {
    const { currentTime, paused } = document.querySelector("audio");
    return { currentTime, paused };
  });
  assert.equal(paused, false);
  assertIsAround(currentTime, 120);
  assert.deepEqual(await getCalls(), [["pause"]]);

  // Now Spotify has the song, so it goes to that moment before it sounds
  await moveFile(60);
  await waitForEvent("audio", "pause", () => click(".version.spotify", "Hysteria"));
  await waitForPlaying("spotify Hysteria");
  const [[first, second], ...others] = await getCallsToPlay();
  assert.equal(first, "seek");
  assertIsAround(second, 60);
  assert.deepEqual(others, [["resume"]]);
  // The page has to know that it started
  await evaluate(() => window.spotify.tell({}));
  await click(".version.local", "Hysteria");
  await waitForPlaying("local 1 Hysteria.wav");

  // Another song starts at the beginning
  await click(".version.spotify", "Endlessly");
  await waitForPlaying("spotify Endlessly");
  assert.deepEqual(await getCallsToPlay(), [["load", uri("Endlessly")], ["resume"]]);

  // The user can use the controls of the player of Spotify too
  await evaluate(() => window.spotify.tell({ isPaused: true }));
  await waitForPlaying();
  await click(".version.local", "Endlessly");
  await waitForPlaying("local 2 Endlessly.wav");
  await getCalls();
  await evaluate(() => window.spotify.tell({ isPaused: false }));
  await waitForPlaying("spotify Endlessly");
  assert.equal(await evaluate(() => document.querySelector("audio").paused), true);
  await click(".version.spotify", "Endlessly");
  await waitForPlaying();
  assert.deepEqual(await getCalls(), [["pause"]]);

  // Without a session on Spotify it only plays a part
  assert.doesNotMatch(String(await getTexts("#spotify-note")), /only plays a part/);
  await evaluate(() => Object.assign(window.spotify.state, { duration: 30_000 }));
  await click(".version.spotify", "Endlessly");
  await waitForText("#spotify-note", "Spotify only plays a part of the song here");
  assert.deepEqual(errors, []);
});

test("says it if the browser does not let Spotify start", options, async (t) => {
  const { click, waitFor, waitForText, getTexts, evaluate, errors } = await openReview(t, [
    { name: "Muse/Absolution/Hysteria.wav", content: createSilence() },
  ]);
  const getPlaying = () =>
    evaluate(() =>
      [...document.querySelectorAll('.version[aria-pressed="true"]')].map(
        ({ classList }) => classList[1]
      )
    );
  const waitForPlaying = (...versions) =>
    waitFor(
      (versions) =>
        [...document.querySelectorAll('.version[aria-pressed="true"]')]
          .map(({ classList }) => classList[1])
          .join() === versions.join(),
      versions
    );
  // The page gives Spotify some time, that only ends when the test says it
  await evaluate(() => {
    const { setTimeout, clearTimeout } = window;
    const waiting = new Set();
    window.setTimeout = (task, ms, ...details) => {
      if (ms < 1000) return setTimeout(task, ms, ...details);
      const timer = { task };
      waiting.add(timer);
      return timer;
    };
    window.clearTimeout = (timer) => waiting.delete(timer) || clearTimeout(timer);
    window.isWaiting = () => waiting.size > 0;
    window.endTime = () => {
      const timers = [...waiting];
      waiting.clear();
      for (const { task } of timers) task();
    };
  });
  const waitForSpotify = () => waitFor(() => window.isWaiting());
  const endTime = () => evaluate(() => window.endTime());

  await evaluate(() => {
    window.isSpotifyBlocked = true;
  });
  await click(".version.spotify");
  await waitForSpotify();
  assert.deepEqual(await getPlaying(), ["spotify"]);
  await endTime();
  const note = "This browser did not let it start. Press play again.";
  assert.deepEqual(await getTexts("#spotify-note"), [note]);
  assert.deepEqual(await getPlaying(), []);

  await evaluate(() => {
    window.isSpotifyBlocked = false;
  });
  await click(".version.spotify");
  await waitForPlaying("spotify");
  await waitFor(() => document.querySelector("#spotify-note").innerText === "");

  // It does not matter anymore if the user goes to the file
  await evaluate(() => {
    window.isSpotifyBlocked = true;
  });
  await click(".version.spotify");
  await waitForPlaying();
  await click(".version.spotify");
  await waitForSpotify();
  // Spotify can say more than once that it has not started, also when it is late
  const repeat = () => evaluate(() => window.spotify.tell({ isPaused: true }));
  await repeat();
  await click(".version.local");
  await waitForPlaying("local");
  await repeat();
  await endTime();
  assert.deepEqual(await getPlaying(), ["local"]);
  // Or if it only takes a while
  await click(".version.spotify");
  await waitForSpotify();
  await evaluate(() => window.spotify.tell({ isPaused: false }));
  await endTime();
  assert.deepEqual(await getPlaying(), ["spotify"]);
  assert.deepEqual(await getTexts("#spotify-note"), [""]);
  assert.deepEqual(errors, []);
});

test("listens and decides with the keys", options, async (t) => {
  const { music, readReport, errors, ...page } = await openReview(t, [
    ...["1 Rolling", "2 Skyfall", "3 Demo"].map((name) => ({
      name: `Adele/19/${name}.wav`,
      content: createSilence(),
    })),
    "Muse/Absolution/Hysteria.mp3",
  ]);
  const { press, click, waitFor, waitForText, getTexts, evaluate } = page;
  const waitForDecisions = async (progress, ...lines) => {
    await waitForText("#progress", progress);
    const expected = lines.map((line) => `${path.join(music, line)}\n`).join("");
    assert.equal(readReport("review.txt"), expected);
  };
  const [rolling, skyfall] = [
    "Adele/19/1 Rolling.wav\tdelete",
    "Adele/19/2 Skyfall.wav\tkeep",
  ];
  const isPlaying = (version, name) =>
    [...document.querySelectorAll('.version[aria-pressed="true"]')].some(
      (button) => button.matches(`.${version}`) && button.innerText.includes(name)
    );

  await waitForText("button.version", "Skyfall");
  await press("ArrowDown");
  await press("d");
  await waitForDecisions("1 to delete · 0 to keep", rolling);
  // The one that sounds changes with the selected one
  await press("1");
  await waitFor(isPlaying, "local", "Rolling");
  await press("ArrowDown");
  await waitFor(isPlaying, "local", "Skyfall");
  await press("2");
  await waitFor(isPlaying, "spotify", "Skyfall");
  await press("k");
  await waitForDecisions("1 to delete · 1 to keep", rolling, skyfall);
  await press(" ");
  await waitFor(() => !document.querySelector('.version[aria-pressed="true"]'));

  // The same key again undoes it
  await press("k");
  await waitForDecisions("1 to delete · 0 to keep", rolling);
  await press("ArrowUp");
  await waitForText(".song[aria-current]", "1 Rolling.wav");

  // The keys do nothing behind the help
  await press("?");
  await waitForText("#keys-title", "Keyboard shortcuts");
  await press("ArrowDown");
  await press("Escape");
  await waitFor(() => !document.querySelector("#keys").open);
  assert.match(String(await getTexts(".song[aria-current]")), /1 Rolling\.wav/);

  // Or while the user writes in the search
  await press("n");
  await waitForText("#review h2", "Muse");
  await click("#search");
  for (const key of "duck") await press(key);
  assert.equal(await evaluate(() => document.querySelector("#search").value), "duck");
  await waitForDecisions("1 to delete · 0 to keep", rolling);
  assert.deepEqual(errors, []);
});

test("only decides with the keys about what is on the screen", options, async (t) => {
  const names = Array.from({ length: 20 }, (_, i) => `${i + 10}.mp3`);
  const files = [...names, "Demo.mp3"].map((name) => `Adele/19/${name}`);
  const { press, click, waitFor, waitForText, getTexts, evaluate, readReport, errors } =
    await openReview(t, files);
  await waitForText("button.version", "29.mp3");
  await press("ArrowDown");
  await press("ArrowDown");
  await waitForText(".song[aria-current]", "11.mp3");

  // It goes back to the song if the user scrolled in the meantime
  const isSeen = () => {
    const { top, bottom } = document
      .querySelector(".song[aria-current]")
      .getBoundingClientRect();
    const review = document.querySelector("#review").getBoundingClientRect();
    return top >= review.top && bottom <= review.bottom;
  };
  await evaluate(() => {
    document.querySelector("#review").scrollTop = 1e6;
  });
  assert.equal(await evaluate(isSeen), false);
  await press("k");
  await waitForText("#progress", "19 to decide · 0 to delete · 1 to keep");
  await waitFor(isSeen);

  // The album is closed
  await click(".album h3 button");
  await press("d");
  await press("k");
  await click(".album h3 button");
  await waitForText(".song[aria-current]", "11.mp3");
  assert.equal((await getTexts(".song[aria-current]")).length, 1);
  await waitForText("#progress", "19 to decide · 0 to delete · 1 to keep");
  assert.match(readReport("review.txt"), /^.*11\.mp3\tkeep\n$/);
  await press("d");
  await waitForText("#progress", "19 to decide · 1 to delete · 0 to keep");
  assert.match(readReport("review.txt"), /^.*11\.mp3\tdelete\n$/);
  assert.deepEqual(errors, []);
});

test("moves nothing when the songs of an album come", options, async (t) => {
  const songs = ["a", "b", "Demo"].map((name) => `Muse/Absolution/${name}.mp3`);
  const files = [...songs, "Muse/Showbiz/c.mp3"];
  // It needs two lines
  const album = { name: "An Album With Quite a Long Name", release_date: "2003" };
  const answers = { "Muse - a": [withFields({ album }, foundTracks("Muse - a"))] };
  const { click, press, waitForText, getTexts, evaluate, errors } = await openReview(
    t,
    files,
    { hash: "#/check", answers }
  );
  await waitForText("#last-review", "Listen and decide");
  await evaluate(() => {
    const { fetch } = window;
    const ready = new Promise((resolve) => {
      window.finish = resolve;
    });
    window.fetch = async (address, details) => {
      if (address.startsWith("/albums/")) await ready;
      return fetch(address, details);
    };
  });
  await click("#last-review");
  await waitForText("#review h2", "Muse");
  const loading = ["a", "b", "c"].map((name) => `${name}.mp3 Looking on Spotify…`);
  assert.deepEqual(
    (await getTexts(".song")).map((text) => text.replace(" KeepCan be deleted", "")),
    loading
  );

  // The user can be about to click on any of these
  const getPlaces = () =>
    evaluate(() =>
      [...document.querySelectorAll("#review .decision, .message")].map((element) => {
        const { x, y } = element.getBoundingClientRect();
        return [x, y];
      })
    );
  const places = await getPlaces();
  assert.equal(places.length, 5);
  // There is nothing to listen to yet
  await press("ArrowDown");
  await press("d");
  await evaluate(() => window.finish());
  for (const name of ["a", "b", "c"]) {
    await waitForText(".song:not([inert]) .version.local", `${name}.mp3`);
  }
  await waitForText(".version.spotify", album.name);
  assert.deepEqual(await getPlaces(), places);
  // So the user can click at once
  assert.equal(await evaluate(() => document.querySelectorAll(".moved").length), 0);
  await waitForText("#progress", "3 to decide · 0 to delete · 0 to keep");
  assert.deepEqual(errors, []);
});

test("takes no click on what has just moved", options, async (t) => {
  // So many albums are closed until the user opens one
  const songs = ["1/a", "1/Demo", "2/b", "3/c", "4/d"];
  const files = songs.map((name) => `Muse/${name}.mp3`);
  // It needs more lines than the ones that have a place until it comes
  const album = { name: "A Very Long Name ".repeat(8), release_date: "2003" };
  const found = withFields({ album }, foundTracks("Muse - a"));
  const answers = { tracks: [failed(400, "No")], "Muse - a": [found, found] };
  const { click, clickAt, waitForText, evaluate, errors } = await openReview(t, files, {
    answers,
  });
  await waitForText("#progress", "4 to decide");
  await evaluate(() => {
    // The time only goes on when the test says it
    const waiting = [];
    window.setTimeout = (task) => waiting.push(task);
    window.goOn = () => waiting.splice(0).forEach((task) => task());
    // The library on Spotify does not answer
    const { fetch } = window;
    window.requests = [];
    window.fetch = (address, details) => {
      window.requests.push(address);
      return address.startsWith("/songs/") ? Promise.reject() : fetch(address, details);
    };
  });
  const clickNow = async (selector) => {
    const place = await evaluate((selector) => {
      const button = document.querySelector(selector);
      button.scrollIntoView({ block: "nearest" });
      const { x, y, width, height } = button.getBoundingClientRect();
      return { x: x + width / 2, y: y + height / 2 };
    }, selector);
    await clickAt(place);
  };
  const [song, other] = [".song .delete", ".album:nth-of-type(2) .delete"];

  await click(".album h3 button");
  await waitForText(".message", "Try again");
  await clickNow(other);
  await evaluate(() => window.goOn());
  await click(".message button");
  await waitForText(".version.spotify", album.name.trim());
  await clickNow(song);
  await clickNow(other);
  await evaluate(() => window.goOn());
  await click(".save");
  await waitForText(".match .error", "Not saved.");
  await clickNow(other);
  await evaluate(() => window.goOn());

  // None of those clicks decided anything, and the next ones do
  assert.equal(await evaluate(() => window.requests.includes("/decisions")), false);
  await click(song);
  await click(other);
  await waitForText("#progress", "2 to decide · 2 to delete · 0 to keep");
  assert.deepEqual(errors, []);
});

test("decides about all the songs of an album at once", options, async (t) => {
  const files = ["a", "b", "c", "Demo"].map((name) => `Adele/19/${name}.mp3`);
  const { click, waitForText, evaluate, readReport, errors } = await openReview(t, files);
  await waitForText(".message", "did not find these on Spotify, so they stay: Demo.mp3");
  await click(".song .keep");
  await waitForText("#progress", "2 to decide · 0 to delete · 1 to keep");

  await click(".album > header .delete", "All can be deleted");
  await waitForText("#progress", "All decided · 3 to delete · 0 to keep");
  assert.equal(readReport("review.txt").match(/\tdelete\n/g).length, 3);
  assert.deepEqual(
    await evaluate(() =>
      [...document.querySelectorAll(".delete")].map(({ ariaPressed }) => ariaPressed)
    ),
    ["true", "true", "true", "true"]
  );
  await click(".album > header .delete");
  await waitForText("#progress", "3 to decide · 0 to delete · 0 to keep");
  assert.equal(readReport("review.txt"), "");

  // The last click is the one that stays, also if it takes longer to save the other one
  await evaluate(() => {
    const { fetch } = window;
    window.fetch = async (...request) => {
      window.fetch = fetch;
      await new Promise((resolve) => setTimeout(resolve, 300));
      return fetch(...request);
    };
    document.querySelector(".album > header .delete").click();
    [...document.querySelectorAll(".song .keep")].at(-1).click();
  });
  await waitForText("#progress", "All decided · 2 to delete · 1 to keep");
  assert.deepEqual(readReport("review.txt").match(/\w\.mp3\t\w+/g).sort(), [
    "a.mp3\tdelete",
    "b.mp3\tdelete",
    "c.mp3\tkeep",
  ]);
  assert.deepEqual(errors, []);
});

test("goes back to the check if there are no albums anymore", options, async (t) => {
  const files = ["Adele/19/a.mp3", "Muse/Absolution/b.mp3"];
  const { music, click, reload, waitFor, waitForText, evaluate, errors } =
    await openReview(t, files, { hash: "#/check" });
  await waitForText("#last-review", "Listen and decide");
  // The drive of the music is not connected
  fs.renameSync(music, `${music} 2`);
  await click("#last-review");
  await waitForText("#last-summary", "This folder is not there now.");
  assert.equal(await evaluate(() => location.hash), "#/check");

  fs.renameSync(`${music} 2`, music);
  await reload();
  // Another check can replace the lists just when the page asks for them
  await evaluate(() => {
    const { fetch } = window;
    window.fetch = (target, options) => {
      if (target !== "/artists") return fetch(target, options);
      window.fetch = fetch;
      return Promise.resolve(Response.json([]));
    };
  });
  await click("#last-review");
  await waitFor(() => location.hash === "#/check" && !document.querySelector("#check").hidden);
  await click("#last-review");
  await waitForText("#review h2", "Adele");
  assert.deepEqual(errors, []);
});

test("says which songs stay, and why", options, async (t) => {
  const { click, reload, waitForText, getTexts, addFiles, saveReports, errors } =
    await openReview(t, ["Adele/19/a.mp3", "Muse/Absolution/b.mp3"], { hash: "#/check" });
  const songs = ["Adele/19/a.mp3", "Muse/Absolution/b.mp3"];
  const see = async (note) => {
    await click("#missing summary");
    await waitForText("#missing-note", note);
    return getTexts("#missing-log li");
  };
  // The check did not get to the last artist
  addFiles("Queen/Jazz/c.mp3");
  assert.deepEqual(await see("It has all the songs that it looked for until now."), []);

  saveReports([], ["Adele/19", "Muse", "Queen"], [...songs, "Queen/Jazz/c.mp3"]);
  await reload();
  assert.deepEqual(await see("It has all your songs."), []);

  addFiles("Adele/19/Demo.mp3", "Muse/Loose.mp3", "Muse/Other.mp3", "Here.mp3");
  await reload();
  assert.deepEqual(await see("It did not find these songs there, so they always stay."), [
    "Next to the artists",
    "Songs without an album It only looks for the ones inside an album: Here.mp3",
    "Adele",
    "19 1 of 2 songs: Demo.mp3",
    "Muse",
    "Songs without an album It only looks for the ones inside an album: Loose.mp3, Other.mp3",
  ]);
  assert.deepEqual(errors, []);
});

test("finds an artist, an album or a song", options, async (t) => {
  const { click, write, waitForText, getTexts, evaluate, errors } = await openReview(t, [
    "Adele/19/Hometown.mp3",
    "Björk/Post/Isobel.mp3",
    "Björk/Homogenic/Jóga.mp3",
    "Muse/Absolution/Hysteria.mp3",
  ]);
  await waitForText("#artists li", "Muse");
  const open = async (artist) => {
    await click("#artists a", artist);
    await waitForText("#review h2", artist);
  };
  const search = async (text) => {
    await evaluate(() => {
      document.querySelector("#search").value = "";
    });
    await click("#search");
    await write(text);
    // Without how many are left
    const items = await getTexts("#artists li");
    return items.map((item) => item.split(" ")[0]);
  };
  // The open one is always there
  await open("Muse");
  assert.deepEqual(await search("bjork"), ["Björk", "Muse"]);
  assert.deepEqual(await search("HOMO"), ["Björk", "Muse"]);
  assert.deepEqual(await search("joga"), ["Björk", "Muse"]);
  assert.deepEqual(await search("hom"), ["Adele", "Björk", "Muse"]);
  assert.deepEqual(await search("nobody"), ["Muse"]);
  await search(" ");

  await open("Adele");
  await click(".decision .keep");
  await waitForText("#progress", "1 to keep");
  await open("Muse");
  const filter = async (name) => {
    await click("#filter label", name);
    return getTexts("#artists li");
  };
  assert.deepEqual(await filter("Keep"), ["Adele Keep", "Muse 1 left"]);
  assert.deepEqual(await filter("To decide"), ["Björk 2 left", "Muse 1 left"]);
  assert.deepEqual(await filter("Delete"), ["Muse 1 left"]);
  assert.equal((await filter("All")).length, 3);
  assert.deepEqual(errors, []);
});

test("adds a song to the library on Spotify", options, async (t) => {
  const { click, waitForText, evaluate, reload, spotify, server, errors } =
    await openReview(t, ["Muse/Absolution/Hysteria.mp3"]);
  await waitForText(".save", "Add to library");

  // As if the user had given permission before
  const id = await evaluate(() => document.querySelector(".song").dataset.song);
  const body = { isSaved: false };
  const { login } = (await server.request(`/songs/${id}`, { method: "PUT", body })).body;
  const { pathname, search } = new URL(spotify.user.allow(login));
  await server.request(pathname + search);

  await click(".save");
  await waitForText(".save", "In your library");
  assert.equal(spotify.user.library.size, 1);
  await reload();
  await waitForText(".save", "In your library");
  await click(".save");
  await waitForText(".save", "Add to library");
  assert.equal(spotify.user.library.size, 0);
  assert.deepEqual(errors, []);
});

test(
  "shows the names of the files as they are, and never as code",
  { skip: options.skip || (process.platform === "win32" && "Windows cannot store them") },
  async (t) => {
    const name = '<img src=x onerror="document.title = 1">';
    const { waitForText, evaluate, click, errors } = await openReview(t, [
      { name: `${name}/${name}/${name}.mp3`, artist: name },
      `${name}/${name}/Demo ${name}.mp3`,
    ]);
    await waitForText(".version.local", `${name}.mp3`);
    await waitForText(".message", `they stay: Demo ${name}.mp3`);
    await click(".version.local");
    await click(".song .delete");
    await waitForText("#progress", "1 to delete");
    await click("#finish");
    await waitForText("#marked", name);
    await click("#marked a");
    await waitForText("#review h2", name);
    await click("#steps a[href]", "Check");
    await click("#missing summary");
    await waitForText("#missing-log", name);
    assert.equal(await evaluate(() => document.querySelector("[onerror]")), null);
    assert.equal(await evaluate(() => document.title), "Spotify Library Checker");
    assert.deepEqual(errors, []);
  }
);

test("opens each place by its address", options, async (t) => {
  const { evaluate, waitFor, waitForText, click, reload, server, errors } =
    await openReview(
      t,
      ["Adele/19/a.mp3", "Björk/Post/b.mp3", "connect/Album/c.mp3", "100% A&B/Hi/d.mp3"],
      { hash: "#Bj%C3%B6rk" }
    );
  await waitForText("#review h2", "Björk");
  await click("#artists a", "100% A&B");
  await waitForText("#review h2", "100% A&B");
  for (const [hash, selector, text, address = hash] of [
    ["#connect", "#review h2", "connect"],
    ["#/connect", "#connect h2", "Connect to Spotify"],
    ["#/check", "#check h2", "Check your music"],
    ["#/trash", "#trash h2", "What goes to the trash"],
    // The last artist that was open
    ["#/review", "#review h2", "connect", "#connect"],
    ["#Nobody", "#review h2", "connect", "#connect"],
    ["#/nowhere", "#review h2", "connect", "#connect"],
  ]) {
    await evaluate((hash) => {
      location.hash = hash;
    }, hash);
    await waitForText(selector, text);
    await waitFor((address) => location.hash === address, address);
  }

  // When the program ends, the page says it. The other steps can still be asking for
  // something, but not after it loads again.
  await reload();
  await waitForText("button.version.local", "c.mp3");
  await server.stop();
  await click(".decision .keep");
  await waitForText(".decision .error", "Not saved. The program stopped.");
  assert.deepEqual(errors, []);
});
