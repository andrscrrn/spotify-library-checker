// Minimal client for the Spotify Web API calls this tool makes: getting an app token
// (Client Credentials flow), searching for artists, albums or songs, and getting the
// songs of an album or some of any album. The ones that need the permission of the user
// are in account.js.

import timers from "timers/promises";

export const TOKEN_URL = "https://accounts.spotify.com/api/token";
const SEARCH_URL = "https://api.spotify.com/v1/search";
const ALBUMS_URL = "https://api.spotify.com/v1/albums";
const TRACKS_URL = "https://api.spotify.com/v1/tracks";

const MAX_ATTEMPTS = 4;
const MAX_WAIT_SECONDS = 60;
const TIMEOUT_MS = 15_000;
// Spotify rejects longer searches
const MAX_QUERY_LENGTH = 250;
const MAX_TRACKS = 50;

// `fatal` means the next requests would fail too, so callers should stop.
class SpotifyError extends Error {
  constructor(message, { status, fatal, retryable, retryAfter = null }) {
    super(message);
    this.name = "SpotifyError";
    this.status = status;
    this.fatal = fatal;
    this.retryable = retryable;
    this.retryAfter = retryAfter;
  }
}

const getStopped = () => new SpotifyError("Stopped", { fatal: true });

// Send a single request and return its JSON body, if any, or throw a SpotifyError
async function send(url, { signal, ...options }) {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  let response;
  try {
    response = await fetch(url, {
      ...options,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (response.ok) {
      const content = await response.text();
      return content && JSON.parse(content);
    }
  } catch (error) {
    if (signal?.aborted) throw getStopped();
    // fetch keeps the useful detail, such as ENOTFOUND, in `cause`
    const detail = error.cause?.message || error.cause?.code || error.message;
    throw new SpotifyError(`Could not reach Spotify: ${detail}`, {
      fatal: true,
      retryable: true,
    });
  }

  const { status, statusText, headers } = response;
  const body = (await response.json().catch(() => null)) ?? {};
  const retryAfter = Number(headers.get("retry-after")) || null;

  // Spotify asks clients not to retry when the quota is used up, only when they
  // are sending requests too fast. Both cases answer 429.
  const quotaExceeded = body.error?.reason === "QUOTA_EXCEEDED";

  const detail = quotaExceeded
    ? "API quota exceeded"
    : (body.error_description ?? body.error?.message ?? statusText);
  let message = `Spotify answered ${status}: ${detail}`;
  if (status === 429 && retryAfter) {
    const retryDate = new Date(Date.now() + retryAfter * 1000);
    message += `. Try again after ${retryDate.toLocaleString()}`;
  }

  throw new SpotifyError(message, {
    status,
    fatal: [401, 403, 429].includes(status),
    retryable: status >= 500 || (status === 429 && !quotaExceeded),
    retryAfter,
  });
}

// Send a request, retrying temporary failures: network errors, 5xx responses
// and short rate limits. The `signal` stops it, also while it waits.
export async function request(url, options) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await send(url, options);
    } catch (error) {
      // Wait as long as Spotify asks, or 1, 2 and 4 seconds if it does not say
      const wait = error.retryAfter ?? 2 ** (attempt - 1);
      if (
        !error.retryable ||
        attempt === MAX_ATTEMPTS ||
        wait > MAX_WAIT_SECONDS
      ) {
        throw error;
      }
      const { signal } = options;
      await timers.setTimeout(wait * 1000, null, { signal }).catch(() => {
        throw getStopped();
      });
    }
  }
}

// Get a client for some credentials. The `signal` stops all its requests.
export function createSpotifyClient({ clientId, clientSecret }, signal) {
  let accessToken = null;
  let renewAt = 0;

  // Get an access token. Throws if Spotify rejects the credentials.
  async function authenticate() {
    const credentials = Buffer.from(`${clientId}:${clientSecret}`);
    const data = await request(TOKEN_URL, {
      method: "POST",
      headers: {
        Authorization: `Basic ${credentials.toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
      signal,
    });

    accessToken = data.access_token;
    // Tokens last an hour. Renew a minute early so none expires mid-request.
    renewAt = Date.now() + (data.expires_in - 60) * 1000;
  }

  async function get(url) {
    if (Date.now() >= renewAt) await authenticate();

    return request(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal,
    });
  }

  // Get the items of a type that best match a query, most relevant first
  async function search(type, query, limit) {
    const q = encodeURIComponent(query.slice(0, MAX_QUERY_LENGTH));
    const data = await get(`${SEARCH_URL}?type=${type}&limit=${limit}&q=${q}`);
    return data[`${type}s`].items;
  }

  // Get all the songs of an album, which come in pages
  async function getAlbumTracks(id) {
    const tracks = [];
    let page;
    do {
      page = await get(
        `${ALBUMS_URL}/${id}/tracks?limit=50&offset=${tracks.length}`
      );
      tracks.push(...page.items);
    } while (page.next);
    return tracks;
  }

  // Get some songs by their id, in the same order. The ones that Spotify does not have
  // anymore are null.
  async function getTracks(ids) {
    const tracks = [];
    for (let i = 0; i < ids.length; i += MAX_TRACKS) {
      const some = ids.slice(i, i + MAX_TRACKS);
      const data = await get(`${TRACKS_URL}?ids=${some.join()}`);
      tracks.push(...data.tracks);
    }
    return tracks;
  }

  return {
    authenticate,
    searchArtists: (name, limit) => search("artist", name, limit),
    searchAlbums: (query, limit) => search("album", query, limit),
    searchTracks: (query, limit) => search("track", query, limit),
    getAlbumTracks,
    getTracks,
  };
}
