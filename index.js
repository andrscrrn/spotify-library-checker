#!/usr/bin/env node

import { promises as fs } from "fs";
import path from "path";
import { getConfig, configExists } from "./config.js";
import {
  compareSongs,
  findAlbums,
  findBestMatch,
  findSong,
  getAlbumQuery,
  getSongQuery,
  isArtist,
  isPlayable,
} from "./matching.js";
import { getName, getSongs } from "./songs.js";
import { createSpotifyClient } from "./spotify.js";

// Get music directory from command line arguments
const musicDir = process.argv[2];

if (!musicDir) {
  console.error("Please provide the music directory path as an argument.");
  console.error("Usage: spotify-library-checker /path/to/music/directory");
  process.exit(1);
}

// Verify the directory exists
try {
  const stats = await fs.stat(musicDir);
  if (!stats.isDirectory()) {
    console.error("The provided path is not a directory.");
    process.exit(1);
  }
} catch (error) {
  console.error("The provided directory does not exist.");
  process.exit(1);
}

// Check if configuration exists
if (!(await configExists())) {
  console.error(
    "Configuration not found. Please run 'spotify-library-checker-configure' first."
  );
  process.exit(1);
}

// Get configuration
const config = await getConfig();
if (!config) {
  console.error(
    "Error reading configuration. Please run 'spotify-library-checker-configure' again."
  );
  process.exit(1);
}

const spotify = createSpotifyClient(config);

// The reports use tabs and line breaks as separators. With one in a path, the
// delete command would read the path of another folder.
function canReport(folder) {
  if (!/[\t\n]/.test(folder)) return true;

  console.error(
    `Skipping ${JSON.stringify(folder)}: tabs and line breaks are not supported`
  );
  return false;
}

// Look for songs one by one, in any album. The missing ones have `other` if there is a
// song with the same title that is not the same one.
async function findSongsOnSpotify(artistName, songs) {
  const matches = [];
  const missing = [];

  for (const song of songs) {
    const query = getSongQuery(artistName, song);
    const tracks = query ? await spotify.searchTracks(query, 10) : [];
    const match = findSong(artistName, song, tracks);
    if (match?.similarity > 0) {
      matches.push({ ...match, song });
    } else {
      missing.push({ ...song, other: match?.track ?? song.other });
    }
  }

  return { matches, missing };
}

function formatLength(seconds) {
  if (!seconds) return "?";
  const total = Math.round(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function describeMissing(missing, songs) {
  const names = missing.map(({ name, seconds, other }) => {
    if (!other) return name;
    if (!isPlayable(other)) return `${name} [cannot be played there]`;
    const length = formatLength(other.duration_ms / 1000);
    return `${name} [${formatLength(seconds)} here, ${length} there]`;
  });
  return `${missing.length} of ${
    songs.length
  } songs missing on Spotify: ${names.join(", ")}`;
}

// Check if an artist exists on Spotify with all the songs in its folder
async function checkArtistOnSpotify(artistName, folder) {
  try {
    // Get the top 5 results and find the best match
    const artists = await spotify.searchArtists(artistName, 5);
    let match = findBestMatch(artistName, artists);

    // A "_" can stand for another character, so search without it too
    const query = artistName.replaceAll("_", " ").trim();
    if (match?.similarity !== 1 && artistName.includes("_") && query) {
      artists.push(...(await spotify.searchArtists(query, 5)));
      match = findBestMatch(artistName, artists);
    }

    if (!match) return { exists: false };

    const songs = await getSongs(folder);
    const { matches, missing } = await findSongsOnSpotify(artistName, songs);
    if (missing.length > 0) {
      console.log(`  ✗ ${describeMissing(missing, songs)}`);
      return { exists: false, foundSongs: matches };
    }

    return {
      exists: true,
      url: match.artist.external_urls.spotify,
      name: match.artist.name,
      similarity: getSimilarity([match, ...matches]),
      foundSongs: matches,
    };
  } catch (error) {
    console.error(
      `Error searching Spotify for artist ${artistName}:`,
      error.message
    );
    return { error };
  }
}

// Find the album that has the most songs of a folder, and the ones that it lacks
async function findAlbumOnSpotify(artistName, albumName, songs) {
  const query = getAlbumQuery(artistName, albumName);
  const albums = query ? await spotify.searchAlbums(query, 10) : [];

  // Each edition can have different songs, so look for one that has them all
  let best = null;
  for (const match of findAlbums(artistName, albumName, albums)) {
    const tracks = await spotify.getAlbumTracks(match.album.id);
    const { found, missing, similarity } = compareSongs(songs, tracks);
    if (!best || missing.length < best.missing.length) {
      best = {
        ...match,
        found,
        missing,
        similarity: Math.min(match.similarity, similarity),
      };
    }
    if (missing.length === 0) break;
  }

  return best;
}

// Check if Spotify has all the songs in an album folder: in that album, and the ones
// that it lacks in any other. Returns the songs that it has, and the matches only if
// there are none missing.
async function checkAlbumOnSpotify(artistName, albumName, folder) {
  try {
    const songs = await getSongs(folder);
    const album = await findAlbumOnSpotify(artistName, albumName, songs);
    const { matches, missing } = await findSongsOnSpotify(
      artistName,
      album?.missing ?? songs
    );
    const foundSongs = [...(album?.found ?? []), ...matches];
    // Without any of the songs it can be another album with the same name
    if (album && (album.missing.length < songs.length || songs.length === 0)) {
      matches.unshift(album);
    }

    if (matches.length > 0 && missing.length === 0) {
      console.log(`  ✓ ${albumName}`);
      return { matches, foundSongs };
    }

    const hasSome = matches.length > 0 || missing.some(({ other }) => other);
    const details = hasSome ? ` (${describeMissing(missing, songs)})` : "";
    console.log(`  ✗ ${albumName}${details}`);
    return { foundSongs };
  } catch (error) {
    console.error(
      `Error checking album ${albumName} by ${artistName}:`,
      error.message
    );
    return { error };
  }
}

function getSimilarity(matches) {
  return Math.min(...matches.map(({ similarity }) => similarity));
}

// Describe the albums and songs that Spotify has of a folder, for the reports
function describeMatches(matches) {
  const items = matches.map(({ album, track }) => album ?? track);
  // The songs of a compilation are by several artists
  const byArtist = Map.groupBy(items, ({ artists }) =>
    artists.map(({ name }) => name).join(", ")
  );
  const names = [...byArtist].map(([artists, group]) => {
    const titles = new Set(group.map(({ name }) => name));
    return `${artists} - ${[...titles].join(", ")}`;
  });
  // The page of the artist has all the albums
  const { external_urls } = matches.length > 1 ? matches[0].artist : items[0];

  return {
    exists: true,
    url: external_urls.spotify,
    name: names.join("; "),
    similarity: getSimilarity(matches),
  };
}

// Line of a report, for a folder or a song and what Spotify has for it
function formatMatch(file, { name, url, similarity }) {
  // A name with a line break would add a line with another path
  const label = name.replace(/\s+/g, " ");
  return `${file}\t${label}\t${url}\t${(similarity * 100).toFixed(1)}%\n`;
}

// Check an artist folder and the albums inside. Returns what goes in the reports:
// the artist folder if Spotify has all the albums or none, or else each album. Each
// one goes with the songs that Spotify has.
async function checkArtistFolder(artistName, artistPath) {
  let items;
  try {
    items = await fs.readdir(artistPath, { withFileTypes: true });
  } catch (error) {
    console.error(`Error reading ${artistPath}:`, error.message);
    return [{ error }];
  }

  const albumDirs = items.filter((item) => item.isDirectory());
  if (albumDirs.length === 0) {
    const artist = await checkArtistOnSpotify(artistName, artistPath);
    return [{ folder: artistPath, ...artist }];
  }

  const albums = [];
  for (const dir of albumDirs) {
    const folder = path.join(artistPath, dir.name);
    const album = canReport(folder)
      ? await checkAlbumOnSpotify(artistName, getName(dir.name), folder)
      : { error: true };
    albums.push({ folder, ...album });
    if (album.error?.fatal) break;
  }

  const found = albums.filter(({ matches }) => matches);
  const foundSongs = albums.flatMap(({ foundSongs = [] }) => foundSongs);
  const hasErrors = albums.some(({ error }) => error);
  if (found.length === 0 && !hasErrors) {
    return [{ folder: artistPath, exists: false, foundSongs }];
  }

  // Songs outside the albums are not checked, so they must not be deleted
  const hasOtherFiles = items.some(
    (item) => !item.isDirectory() && !item.name.startsWith(".")
  );
  if (found.length === albums.length && !hasOtherFiles && isArtist(artistName)) {
    const matches = found.flatMap(({ matches }) => matches);
    return [{ folder: artistPath, ...describeMatches(matches), foundSongs }];
  }

  return albums.map(({ folder, error, matches, foundSongs }) => ({
    folder,
    error,
    foundSongs,
    ...(matches ? describeMatches(matches) : { exists: false }),
  }));
}

// Main function that runs the script
async function main() {
  try {
    // First, get Spotify access token
    await spotify.authenticate();

    // Get all first-level directories
    console.log("Scanning music directory for artists...");
    const items = await fs.readdir(musicDir, { withFileTypes: true });
    const artistDirs = items.filter((item) => item.isDirectory());

    // Create log files streams
    const matchesFile = await fs.open("spotify_matches.txt", "w");
    const noMatchesFile = await fs.open("no_matches.txt", "w");
    const songMatchesFile = await fs.open("song_matches.txt", "w");

    // Process each artist directory, one at a time because Spotify soon limits the
    // requests if there are several at once
    let checked = 0;
    for (const dir of artistDirs) {
      const artistName = getName(dir.name);
      const artistPath = path.resolve(musicDir, dir.name);
      if (!canReport(artistPath)) continue;

      console.log(`Checking artist: ${artistName}`);
      const results = await checkArtistFolder(artistName, artistPath);

      for (const { folder, error, foundSongs = [], ...match } of results) {
        // A failed search says nothing about the folder, so it goes in no file
        if (error) continue;

        if (match.exists) await matchesFile.write(formatMatch(folder, match));
        else await noMatchesFile.write(`${folder}\n`);

        for (const { song, ...songMatch } of foundSongs) {
          if (!canReport(song.file)) continue;
          const line = formatMatch(song.file, describeMatches([songMatch]));
          await songMatchesFile.write(line);
        }
      }

      if (results.some(({ error }) => error?.fatal)) break;
      if (!results.some(({ error }) => error)) checked++;
    }

    // Close file streams
    await matchesFile.close();
    await noMatchesFile.close();
    await songMatchesFile.close();

    const unchecked = artistDirs.length - checked;
    if (unchecked > 0) {
      console.error(
        `Incomplete: ${unchecked} of ${artistDirs.length} artists could not be checked completely. The folders left out are in no file.`
      );
      process.exitCode = 1;
    } else {
      console.log("Processing complete!");
    }
  } catch (error) {
    console.error("An error occurred:", error.message);
    process.exitCode = 1;
  }
}

// Run the script
(async () => {
  await main();
})();
