// Loaded with --import into the commands under test. Sends the requests meant
// for Spotify to the fake server, so no test can reach the network.

const realFetch = globalThis.fetch;

globalThis.fetch = (url, options) => {
  const { host, pathname, search } = new URL(url);
  return realFetch(
    `${process.env.FAKE_SPOTIFY_URL}/${host}${pathname}${search}`,
    options
  );
};
