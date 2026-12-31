// Local server that answers like the Spotify endpoints the tool uses

import http from "http";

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

// Album or song written as "Artist - Name" or "Artist, Artist - Name"
function toItem(text, getUrl) {
  const [, artists, name] = text.match(/^(.+?) - (.+)$/);
  return {
    id: encodeURIComponent(text),
    name,
    artists: artists.split(", ").map(toArtist),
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
  const items = songs.map((text) => ({ ...toItem(text, songUrl), ...LENGTH }));
  return { status: 200, body: { tracks: { items } } };
}

// Answer with the songs of an album
export function foundSongs(...names) {
  const items = names.map((name) => ({ name, artists: [], ...LENGTH }));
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

// Each search gets the answers listed for its words, in order. After those, or if
// there are none, Spotify finds an artist with that exact name, but no albums or
// songs. The songs of an album are listed as "Artist - Album", or else there is only
// "song".
export async function startFakeSpotify(t, answers = {}) {
  const searches = [];
  const albums = [];

  function answer({ url, headers }) {
    const { pathname, searchParams } = new URL(url, "http://localhost");

    if (pathname === "/accounts.spotify.com/api/token") {
      const { clientId, clientSecret } = credentials;
      const expected = `Basic ${btoa(`${clientId}:${clientSecret}`)}`;
      return headers.authorization === expected
        ? { status: 200, body: { access_token: "test-token", expires_in: 3600 } }
        : {
            status: 400,
            body: {
              error: "invalid_client",
              error_description: "Invalid client",
            },
          };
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

    if (pathname === "/api.spotify.com/v1/search") {
      const type = searchParams.get("type");
      const query = searchParams.get("q");
      searches.push(query);
      const defaults = {
        artist: () => found(query),
        album: () => foundAlbums(),
        track: () => foundTracks(),
      };
      const result = answers[query]?.shift() ?? defaults[type]();
      result.body[`${type}s`]?.items.splice(searchParams.get("limit") ?? 5);
      return result;
    }

    return failed(404, "Not found");
  }

  const server = http.createServer((request, response) => {
    const { status, headers, body } = answer(request);
    response.writeHead(status, {
      "Content-Type": "application/json",
      ...headers,
    });
    response.end(JSON.stringify(body));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());

  const url = `http://127.0.0.1:${server.address().port}`;
  return { url, searches, albums };
}
