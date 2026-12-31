// Checks that the real Spotify API still answers as the tool expects, with the
// credentials saved by the configure command. It is not part of `npm test`: run
// it with `npm run test:live`.

import test from "node:test";
import assert from "node:assert/strict";
import { getConfig } from "../lib/config.js";
import {
  compareSongs,
  findAlbums,
  findBestMatch,
  findSong,
  getAlbumQuery,
  getSongQuery,
} from "../lib/matching.js";
import { createSpotifyClient } from "../lib/spotify.js";

const config = await getConfig();
const options = { skip: !config && "Run 'node configure.js' first" };
const spotify = createSpotifyClient(config ?? {});

test("finds well-known artists on Spotify", options, async () => {
  for (const [query, name] of [
    ["Radiohead", "Radiohead"],
    ["Maná", "Maná"],
    ["Simon & Garfunkel", "Simon & Garfunkel"],
    ["AC DC", "AC/DC"],
  ]) {
    const match = findBestMatch(name, await spotify.searchArtists(query, 5));
    assert.equal(match?.artist.name, name);
    assert.match(
      match.artist.external_urls.spotify,
      /^https:\/\/open\.spotify\.com\/artist\/\w+$/
    );
  }
});

test("finds well-known albums on Spotify", options, async () => {
  for (const [artist, folder, album, name, seconds] of [
    ["Radiohead", "Kid A", /^Kid A$/, "08 Idioteque.mp3", 309],
    [
      "Queen",
      "Greatest Hits [Disc 1]",
      /^Greatest Hits\b/,
      "Killer Queen.mp3",
      181,
    ],
    [
      "Robert Plant And Alison Krauss",
      "Raising Sand",
      /^Raising Sand\b/,
      "09 Please Read The Letter.mp3",
      353,
    ],
    [
      "Various Artists",
      "Garden State",
      /^Garden State\b/,
      "10 The Only Living Boy In New York.mp3",
      237,
    ],
  ]) {
    const query = getAlbumQuery(artist, folder);
    const albums = await spotify.searchAlbums(query, 10);
    const [match] = findAlbums(artist, folder, albums);
    assert.match(match?.album.name ?? "nothing", album);

    const tracks = await spotify.getAlbumTracks(match.album.id);
    const demo = { name: "Not a song of Spotify.mp3", seconds };
    const { missing } = compareSongs([{ name, seconds }, demo], tracks);
    assert.deepEqual(
      missing.map((song) => song.name),
      [demo.name],
      folder
    );
    assert.match(
      match.album.external_urls.spotify,
      /^https:\/\/open\.spotify\.com\/album\/\w+$/
    );
  }
});

test("finds well-known songs on Spotify", options, async () => {
  for (const [folder, name, artist, seconds] of [
    ["Radiohead", "08 Idioteque.mp3", undefined, 309],
    ["AC_DC", "01 Thunderstruck.mp3", undefined, 292],
    ["Queen", "Under Pressure.mp3", "Queen/David Bowie", 246],
    ["Various Artists", "09 Let Go.mp3", "Frou Frou", 254],
  ]) {
    const song = { name, artist, seconds };
    const tracks = await spotify.searchTracks(getSongQuery(folder, song), 10);
    const match = findSong(folder, song, tracks);
    assert.ok(match?.similarity > 0, name);
    // Without this, the songs that no country can play would count as found
    assert.ok(match.track.available_markets.length > 0, name);
    assert.match(
      match.track.external_urls.spotify,
      /^https:\/\/open\.spotify\.com\/track\/\w+$/
    );
  }
});
