import test from "node:test";
import assert from "node:assert/strict";
import timers from "timers/promises";
import { createSpotifyClient } from "../lib/spotify.js";
import {
  credentials,
  failed,
  found,
  foundAlbums,
  foundSongs,
  foundTracks,
} from "./helpers/fake-spotify.js";

const toResponse = ({ status, headers, body }) =>
  new Response(JSON.stringify(body), { status, headers });

const token = () =>
  toResponse({
    status: 200,
    body: { access_token: "test-token", expires_in: 3600 },
  });

const networkError = () =>
  new TypeError("fetch failed", {
    cause: new Error("getaddrinfo ENOTFOUND api.spotify.com"),
  });

// Create a client whose requests get these answers in order: a Response, or an
// Error if the request itself fails. The waits, in seconds, are only recorded.
function setUp(t, answers) {
  const requests = [];
  const waits = [];

  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push({ url, ...options });
    options.signal.throwIfAborted();
    const answer = answers.shift() ?? new Error(`unexpected request to ${url}`);
    if (answer instanceof Error) throw answer;
    return answer;
  });
  t.mock.method(timers, "setTimeout", async (ms) => {
    waits.push(ms / 1000);
  });

  return { spotify: createSpotifyClient(credentials), requests, waits };
}

test("asks for a token with the credentials of the app", async (t) => {
  const { spotify, requests } = setUp(t, [token()]);
  await spotify.authenticate();

  assert.equal(requests.length, 1);
  const [{ url, method, headers, body }] = requests;
  assert.equal(url, "https://accounts.spotify.com/api/token");
  assert.equal(method, "POST");
  assert.equal(headers.Authorization, `Basic ${btoa("test-id:test-secret")}`);
  assert.equal(headers["Content-Type"], "application/x-www-form-urlencoded");
  assert.equal(body, "grant_type=client_credentials");
});

test("shows why Spotify rejects the credentials", async (t) => {
  const { spotify, requests } = setUp(t, [
    toResponse({
      status: 400,
      body: { error: "invalid_client", error_description: "Invalid client" },
    }),
  ]);

  await assert.rejects(spotify.authenticate(), {
    message: "Spotify answered 400: Invalid client",
  });
  assert.equal(requests.length, 1);
});

test("searches artists with the token and the encoded name", async (t) => {
  const { spotify, requests } = setUp(t, [
    token(),
    toResponse(found("Simon & Garfunkel", "Simon")),
  ]);
  const artists = await spotify.searchArtists("Simon & Garfunkel", 5);

  assert.deepEqual(
    artists.map(({ name }) => name),
    ["Simon & Garfunkel", "Simon"]
  );
  const { origin, pathname, searchParams } = new URL(requests[1].url);
  assert.equal(origin + pathname, "https://api.spotify.com/v1/search");
  assert.deepEqual(Object.fromEntries(searchParams), {
    type: "artist",
    limit: "5",
    q: "Simon & Garfunkel",
  });
  assert.equal(requests[1].headers.Authorization, "Bearer test-token");
});

test("gets the songs of an album from all its pages", async (t) => {
  const page = (next, ...names) => {
    const answer = foundSongs(...names);
    return toResponse({ ...answer, body: { ...answer.body, next } });
  };
  const { spotify, requests } = setUp(t, [
    token(),
    page("https://api.spotify.com/v1/albums/a1/tracks?offset=2", "One", "Two"),
    page(null, "Three"),
  ]);
  const tracks = await spotify.getAlbumTracks("a1");

  assert.deepEqual(
    tracks.map(({ name }) => name),
    ["One", "Two", "Three"]
  );
  const album = "https://api.spotify.com/v1/albums/a1/tracks?limit=50";
  assert.deepEqual(
    requests.slice(1).map(({ url }) => url),
    [`${album}&offset=0`, `${album}&offset=2`]
  );
  assert.equal(requests[2].headers.Authorization, "Bearer test-token");
});

test("gets songs by their id, at most fifty at once", async (t) => {
  const ids = Array.from({ length: 51 }, (_, i) => `id${i}`);
  const answer = (ids) =>
    toResponse({ status: 200, body: { tracks: ids.map((id) => ({ id })) } });
  const { spotify, requests } = setUp(t, [
    token(),
    answer(ids.slice(0, 50)),
    // Spotify answers this for a song that it does not have anymore
    toResponse({ status: 200, body: { tracks: [null] } }),
  ]);

  assert.deepEqual(await spotify.getTracks(ids), [
    ...ids.slice(0, 50).map((id) => ({ id })),
    null,
  ]);
  const urls = requests.slice(1).map(({ url }) => new URL(url));
  assert.deepEqual(
    urls.map(({ origin, pathname }) => origin + pathname),
    Array(2).fill("https://api.spotify.com/v1/tracks")
  );
  assert.deepEqual(
    urls.map(({ searchParams }) => searchParams.get("ids")),
    [ids.slice(0, 50).join(), "id50"]
  );
  assert.equal(requests[2].headers.Authorization, "Bearer test-token");

  // Without any there is nothing to ask
  assert.deepEqual(await spotify.getTracks([]), []);
  assert.equal(requests.length, 3);
});

test("cuts the searches that Spotify rejects for their length", async (t) => {
  const { spotify, requests } = setUp(t, [
    token(),
    toResponse(foundAlbums()),
  ]);
  await spotify.searchAlbums("a".repeat(251), 10);
  assert.equal(
    new URL(requests[1].url).searchParams.get("q"),
    "a".repeat(250)
  );
});

test("searches albums in the same way", async (t) => {
  const { spotify, requests } = setUp(t, [
    token(),
    toResponse(foundAlbums("Radiohead - Kid A", "Radiohead - Amnesiac")),
  ]);
  const albums = await spotify.searchAlbums("Kid A Radiohead", 10);

  assert.deepEqual(
    albums.map(({ name }) => name),
    ["Kid A", "Amnesiac"]
  );
  const { searchParams } = new URL(requests[1].url);
  assert.deepEqual(Object.fromEntries(searchParams), {
    type: "album",
    limit: "10",
    q: "Kid A Radiohead",
  });
});

test("searches songs in the same way", async (t) => {
  const { spotify, requests } = setUp(t, [
    token(),
    toResponse(foundTracks("Muse - Uprising", "Someone - Uprising")),
  ]);
  const tracks = await spotify.searchTracks("Uprising Muse", 10);

  assert.deepEqual(
    tracks.map(({ artists }) => artists[0].name),
    ["Muse", "Someone"]
  );
  const { searchParams } = new URL(requests[1].url);
  assert.deepEqual(Object.fromEntries(searchParams), {
    type: "track",
    limit: "10",
    q: "Uprising Muse",
  });
});

test("uses the same token until a minute before it expires", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const { spotify, requests } = setUp(t, [
    token(),
    toResponse(found()),
    toResponse(found()),
    token(),
    toResponse(found()),
  ]);
  const countTokens = () =>
    requests.filter(({ url }) => url.endsWith("/api/token")).length;

  await spotify.authenticate();
  await spotify.searchArtists("A", 5);
  t.mock.timers.tick(59 * 60 * 1000 - 1);
  await spotify.searchArtists("B", 5);
  assert.equal(countTokens(), 1);

  t.mock.timers.tick(1);
  await spotify.searchArtists("C", 5);
  assert.equal(countTokens(), 2);
});

test("waits as long as Spotify asks when requests go too fast", async (t) => {
  const { spotify, waits } = setUp(t, [
    token(),
    toResponse(failed(429, "Too many requests", { retryAfter: 7 })),
    toResponse(found("Radiohead")),
  ]);

  const [artist] = await spotify.searchArtists("Radiohead", 5);
  assert.equal(artist.name, "Radiohead");
  assert.deepEqual(waits, [7]);
});

test("stops if the rate limit is still there after the retries", async (t) => {
  const limited = () =>
    toResponse(failed(429, "Too many requests", { retryAfter: 1 }));
  const { spotify, waits } = setUp(t, [
    token(),
    limited(),
    limited(),
    limited(),
    limited(),
  ]);

  await assert.rejects(spotify.searchArtists("Radiohead", 5), { fatal: true });
  assert.deepEqual(waits, [1, 1, 1]);
});

test("stops at once if the rate limit takes over a minute", async (t) => {
  const { spotify, waits } = setUp(t, [
    token(),
    toResponse(failed(429, "Too many requests", { retryAfter: 61 })),
  ]);

  await assert.rejects(spotify.searchArtists("Radiohead", 5), {
    message: /^Spotify answered 429: Too many requests\. Try again after ./,
    fatal: true,
  });
  assert.deepEqual(waits, []);
});

test("stops at once if the quota is used up, however short the wait", async (t) => {
  const { spotify, waits } = setUp(t, [
    token(),
    toResponse(
      failed(429, "Too many requests", {
        reason: "QUOTA_EXCEEDED",
        retryAfter: 1,
      })
    ),
  ]);

  await assert.rejects(spotify.searchArtists("Radiohead", 5), {
    message: /^Spotify answered 429: API quota exceeded\. Try again after ./,
    fatal: true,
  });
  assert.deepEqual(waits, []);
});

test("retries server errors, even without a JSON body", async (t) => {
  const serverError = () =>
    new Response("<h1>Oops</h1>", { status: 500, statusText: "Server Error" });
  const { spotify, waits } = setUp(t, [
    token(),
    serverError(),
    toResponse(found("Radiohead")),
    serverError(),
    serverError(),
    serverError(),
    serverError(),
  ]);

  const [artist] = await spotify.searchArtists("Radiohead", 5);
  assert.equal(artist.name, "Radiohead");
  assert.deepEqual(waits, [1]);

  await assert.rejects(spotify.searchArtists("Nirvana", 5), {
    message: "Spotify answered 500: Server Error",
    fatal: false,
  });
  assert.deepEqual(waits, [1, 1, 2, 4]);
});

test("retries network errors and stops if they continue", async (t) => {
  const { spotify, waits } = setUp(t, [
    token(),
    networkError(),
    networkError(),
    networkError(),
    networkError(),
  ]);

  await assert.rejects(spotify.searchArtists("Radiohead", 5), {
    message: "Could not reach Spotify: getaddrinfo ENOTFOUND api.spotify.com",
    fatal: true,
  });
  assert.deepEqual(waits, [1, 2, 4]);
});

test("gives up on requests that take over 15 seconds", async (t) => {
  const { spotify } = setUp(t, []);
  const { mock } = t.mock.method(AbortSignal, "timeout", () =>
    AbortSignal.abort(new DOMException("It took too long", "TimeoutError"))
  );

  await assert.rejects(spotify.authenticate(), {
    message: "Could not reach Spotify: It took too long",
  });
  assert.deepEqual(
    mock.calls.map((call) => call.arguments),
    [[15_000], [15_000], [15_000], [15_000]]
  );
});

test("stops without retrying if the token or the app is rejected", async (t) => {
  for (const status of [401, 403]) {
    const { spotify, waits } = setUp(t, [
      token(),
      toResponse(failed(status, "Not allowed")),
    ]);

    await assert.rejects(spotify.searchArtists("Radiohead", 5), {
      message: `Spotify answered ${status}: Not allowed`,
      fatal: true,
    });
    assert.deepEqual(waits, []);
    t.mock.restoreAll();
  }
});

test("a search that Spotify does not accept only affects that artist", async (t) => {
  const { spotify, waits } = setUp(t, [
    token(),
    toResponse(failed(400, "Query too long")),
  ]);

  await assert.rejects(spotify.searchArtists("Radiohead", 5), {
    message: "Spotify answered 400: Query too long",
    fatal: false,
  });
  assert.deepEqual(waits, []);
});
