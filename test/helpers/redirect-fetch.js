// Loaded with --import into the commands under test. Sends the requests meant
// for Spotify to the fake server, so no test can reach the network, and makes the waits
// between them shorter.

import timers from "timers/promises";

const realFetch = globalThis.fetch;
const realTimeout = timers.setTimeout;

globalThis.fetch = (url, options) => {
  const { host, pathname, search } = new URL(url);
  return realFetch(
    `${process.env.FAKE_SPOTIFY_URL}/${host}${pathname}${search}`,
    options
  );
};

timers.setTimeout = (ms, ...args) => realTimeout(ms / 100, ...args);
