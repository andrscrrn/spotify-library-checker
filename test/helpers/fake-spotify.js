// Local server that answers like the Spotify endpoints the tool uses

import crypto from "crypto";
import http from "http";
import { text } from "stream/consumers";

export const credentials = { clientId: "test-id", clientSecret: "test-secret" };

export function artistUrl(name) {
  return `https://open.spotify.com/artist/${encodeURIComponent(name)}`;
}

export function albumUrl(name) {
  return `https://open.spotify.com/album/${encodeURIComponent(name)}`;
}

export function songUrl(name) {
  return `https://open.spotify.com/track/${encodeURIComponent(name)}`;
}

const toArtist = (name) => ({
  name,
  external_urls: { spotify: artistUrl(name) },
});

// Search answer with these artists, or with no results if there are none
export function found(...names) {
  return { status: 200, body: { artists: { items: names.map(toArtist) } } };
}

// Album or song written as "Artist - Name", "Artist, Artist - Name" or only "Name"
function toItem(text, getUrl) {
  const [, artists, name] = text.match(/^(?:(.+?) - )?(.+)$/s);
  return {
    id: encodeURIComponent(text),
    name,
    artists: artists?.split(", ").map(toArtist) ?? [],
    external_urls: { spotify: getUrl(text) },
  };
}

// The same for albums, each one as "Artist - Album"
export function foundAlbums(...albums) {
  const items = albums.map((text) => toItem(text, albumUrl));
  return { status: 200, body: { albums: { items } } };
}

// The songs last the same as the ones that the sandbox creates
const LENGTH = { duration_ms: 200_000 };

// The same for songs of any album, each one as "Artist - Song"
export function foundTracks(...songs) {
  const album = { name: "Some Album", release_date: "2001-02-03" };
  const items = songs.map((text) => ({
    ...toItem(text, songUrl),
    ...LENGTH,
    album,
  }));
  return { status: 200, body: { tracks: { items } } };
}

// Answer with the songs of an album
export function foundSongs(...names) {
  const items = names.map((name) => ({ ...toItem(name, songUrl), ...LENGTH }));
  return { status: 200, body: { items, next: null } };
}

// Change something in all the albums or songs of an answer
export function withFields(fields, answer) {
  const { items } = answer.body.albums ?? answer.body.tracks ?? answer.body;
  for (const item of items) Object.assign(item, fields);
  return answer;
}

// Error answer in the format of the Web API
export function failed(status, message, { reason, retryAfter } = {}) {
  return {
    status,
    headers: retryAfter && { "Retry-After": retryAfter },
    body: { error: { status, message, reason } },
  };
}

// Error answer of the tokens
const rejected = (error, error_description) => ({
  status: 400,
  body: { error, error_description },
});

// Someone who uses Spotify, with the songs that they have in their library. They have
// to allow the tool to use it.
function createUser() {
  const library = new Set();
  const codes = new Map();
  let tokens = 0;
  let refreshToken = null;

  function getTokens() {
    tokens += 1;
    refreshToken = `refresh-${tokens}`;
    const body = {
      access_token: `user-${tokens}`,
      expires_in: 3600,
      refresh_token: refreshToken,
    };
    return { status: 200, body };
  }

  return {
    library,

    // Give permission in the address of a login, and get where Spotify sends the user
    allow(login) {
      const { searchParams } = new URL(login);
      const { redirect_uri, state, ...rest } = Object.fromEntries(searchParams);
      const code = crypto.randomUUID();
      codes.set(code, { redirect_uri, ...rest });
      return `${redirect_uri}?${new URLSearchParams({ code, state })}`;
    },

    // Take back the permission
    forbid() {
      refreshToken = null;
      tokens += 1;
    },

    // Exchange a code, or the last session, for new tokens. Each one works only once.
    answerToken({ grant_type, client_id, ...grant }) {
      if (client_id !== credentials.clientId) {
        return rejected("invalid_client", "Invalid client");
      }
      if (grant_type === "refresh_token") {
        return refreshToken && grant.refresh_token === refreshToken
          ? getTokens()
          : rejected("invalid_grant", "Refresh token revoked");
      }
      const login = codes.get(grant.code);
      codes.delete(grant.code);
      const hash = crypto.createHash("sha256").update(grant.code_verifier);
      return login?.redirect_uri === grant.redirect_uri &&
        login.client_id === client_id &&
        login.code_challenge === hash.digest("base64url")
        ? getTokens()
        : rejected("invalid_grant", "Invalid authorization code");
    },

    // Answer about some songs of the library
    answerLibrary(method, { authorization }, { pathname, searchParams }) {
      if (authorization !== `Bearer user-${tokens}`) {
        return failed(401, "Invalid access token");
      }
      const uris = searchParams.get("uris").split(",");
      if (uris.length > 40) return failed(400, "Too many uris requested");
      if (method === "GET" && pathname.endsWith("/contains")) {
        return { status: 200, body: uris.map((uri) => library.has(uri)) };
      }
      for (const uri of uris) {
        if (method === "PUT") library.add(uri);
        else library.delete(uri);
      }
      return { status: 200 };
    },
  };
}

// Each search gets the answers listed for its words, in order, which can be promises.
// After those, or if there are none, Spotify finds an artist with that exact name, but
// no albums or songs. The songs of an album are listed as "Artist - Album", or else there is only
// "song". Each song that is asked by its id is what its id says, or else the answer
// listed as "Artist - Song", and the answers listed as "tracks" are for all of them.
export async function startFakeSpotify(t, answers = {}) {
  const searches = [];
  const albums = [];
  const tracks = [];
  const user = createUser();
  let isDown = false;

  async function answer(request) {
    const { method, headers } = request;
    const url = new URL(request.url, "http://localhost");
    const { pathname, searchParams } = url;

    if (pathname === "/accounts.spotify.com/api/token") {
      const { clientId, clientSecret } = credentials;
      const grant = new URLSearchParams(await text(request));
      if (grant.get("grant_type") !== "client_credentials") {
        return user.answerToken(Object.fromEntries(grant));
      }
      const expected = `Basic ${btoa(`${clientId}:${clientSecret}`)}`;
      return headers.authorization === expected
        ? { status: 200, body: { access_token: "test-token", expires_in: 3600 } }
        : rejected("invalid_client", "Invalid client");
    }

    if (pathname.startsWith("/api.spotify.com/v1/me/library")) {
      return user.answerLibrary(method, headers, url);
    }

    if (headers.authorization !== "Bearer test-token") {
      return failed(401, "Invalid access token");
    }

    const [, id] = pathname.match(/v1\/albums\/([^/]+)\/tracks$/) ?? [];
    if (id) {
      const album = decodeURIComponent(id);
      albums.push(album);
      return answers[album]?.shift() ?? foundSongs("song");
    }

    if (pathname === "/api.spotify.com/v1/tracks") {
      const ids = searchParams.get("ids").split(",");
      tracks.push(ids);
      if (ids.length > 50) return failed(400, "Too many ids requested");
      const items = ids.map((text) => {
        const { body } = answers[text]?.shift() ?? foundTracks(text);
        return body.tracks.items[0] ?? null;
      });
      return answers.tracks?.shift() ?? { status: 200, body: { tracks: items } };
    }

    if (pathname === "/api.spotify.com/v1/search") {
      const type = searchParams.get("type");
      const query = searchParams.get("q");
      searches.push(query);
      const defaults = {
        artist: () => found(query),
        album: () => foundAlbums(),
        track: () => foundTracks(),
      };
      const result = await (answers[query]?.shift() ?? defaults[type]());
      result.body[`${type}s`]?.items.splice(searchParams.get("limit") ?? 5);
      return result;
    }

    return failed(404, "Not found");
  }

  const server = http.createServer(async (request, response) => {
    const { status, headers, body } = isDown
      ? failed(500, "Something went wrong")
      : await answer(request);
    response.writeHead(status, {
      "Content-Type": "application/json",
      ...headers,
    });
    response.end(body && JSON.stringify(body));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.close();
    // The ones that never get an answer
    server.closeAllConnections();
  });

  const url = `http://127.0.0.1:${server.address().port}`;
  const shutDown = () => {
    isDown = true;
  };
  return { url, searches, albums, tracks, user, shutDown };
}
