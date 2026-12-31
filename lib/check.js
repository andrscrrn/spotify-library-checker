// Checks which folders of a music library Spotify has, and writes the lists. It says what
// it finds with events, so that the terminal and the page can show it in their own way:
//
//   { type: "artist", name, number, total }   It starts with an artist
//   { type: "found", name }                   Spotify has all the songs of an album
//   { type: "missing", name, details }        Spotify lacks some of them, or all
//   { type: "error", message }                Something cannot be checked
//
// The songs of an artist can be in no album, and then the name is null.

import { constants, promises as fs } from "fs";
import path from "path";
import { setMusicFolder } from "./config.js";
import { getArtistFolders, getSongsWithoutArtist, isInside } from "./folders.js";
import { formatMatch, getListsFolder, readCheck, saveCheck } from "./lists.js";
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
import { getName, getSongs, isCounted, isHidden, listSongs } from "./songs.js";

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

function getSimilarity(matches) {
  return Math.min(...matches.map(({ similarity }) => similarity));
}

// Describe the albums and songs that Spotify has of a folder, for the lists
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

// The lists use tabs and line breaks as separators. With one in a path, the delete command
// would read the path of another folder.
const fitsInLists = (file) => !/[\t\n]/.test(file);

function createChecker(spotify, tell) {
  function canSave(file) {
    if (fitsInLists(file)) return true;

    const message = `Skipping ${JSON.stringify(
      file
    )}: tabs and line breaks are not supported`;
    tell({ type: "error", message });
    return false;
  }

  function fail(message, error) {
    tell({ type: "error", message: `${message}: ${error.message}` });
    return { error };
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

  // Check if an artist exists on Spotify with all the songs in its folder
  async function checkArtistOnSpotify(artistName, folder) {
    // Get the top 5 results and find the best match
    const artists = await spotify.searchArtists(artistName, 5);
    let match = findBestMatch(artistName, artists);

    // A "_" can stand for another character, so search without it too
    const query = artistName.replaceAll("_", " ").trim();
    if (match?.similarity !== 1 && artistName.includes("_") && query) {
      artists.push(...(await spotify.searchArtists(query, 5)));
      match = findBestMatch(artistName, artists);
    }

    if (!match) {
      tell({ type: "missing", name: null });
      return { exists: false };
    }

    const songs = await getSongs(folder);
    const { matches, missing } = await findSongsOnSpotify(artistName, songs);
    if (missing.length > 0) {
      const details = describeMissing(missing, songs);
      tell({ type: "missing", name: null, details });
      return { exists: false, foundSongs: matches };
    }

    tell({ type: "found", name: null });
    return {
      exists: true,
      url: match.artist.external_urls.spotify,
      name: match.artist.name,
      similarity: getSimilarity([match, ...matches]),
      foundSongs: matches,
    };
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
      tell({ type: "found", name: albumName });
      return { matches, foundSongs };
    }

    const hasSome = matches.length > 0 || missing.some(({ other }) => other);
    const details = hasSome ? describeMissing(missing, songs) : undefined;
    tell({ type: "missing", name: albumName, details });
    return { foundSongs };
  }

  // Check an artist folder and the albums inside. Returns what goes in the lists: the
  // artist folder if Spotify has all the albums or none, or else each album. Each one
  // goes with the songs that Spotify has.
  async function checkArtistFolder(artistName, artistPath) {
    let items;
    try {
      items = await fs.readdir(artistPath, { withFileTypes: true });
    } catch (error) {
      return [fail(`Error reading ${artistPath}`, error)];
    }

    const albumDirs = items.filter((item) => item.isDirectory());
    const files = items.filter((item) => !item.isDirectory() && !isHidden(item.name));
    const songFiles = files.filter(({ name }) => isCounted(name));
    if (albumDirs.length === 0 && files.length > 0 && songFiles.length === 0) {
      // Many artists have the name of a place or a thing, so it can be a folder of pictures
      const details = "there are none, only other files";
      tell({ type: "missing", name: null, details });
      return [{ folder: artistPath, exists: false }];
    }
    if (albumDirs.length === 0) {
      const artist = await checkArtistOnSpotify(artistName, artistPath).catch(
        (error) => fail(`Error searching Spotify for artist ${artistName}`, error)
      );
      return [{ folder: artistPath, ...artist }];
    }

    const albums = [];
    for (const dir of albumDirs) {
      const folder = path.join(artistPath, dir.name);
      const albumName = getName(dir.name);
      const album = canSave(folder)
        ? await checkAlbumOnSpotify(artistName, albumName, folder).catch((error) =>
            fail(`Error checking album ${albumName} by ${artistName}`, error)
          )
        : { error: true };
      albums.push({ folder, ...album });
      if (album.error?.fatal) break;
    }

    // Nothing says what they are, so the user has to know that it does not look for them
    if (songFiles.length > 0) {
      const details = `${songFiles.length} next to the albums, not searched`;
      tell({ type: "missing", name: null, details });
    }

    const found = albums.filter(({ matches }) => matches);
    const foundSongs = albums.flatMap(({ foundSongs = [] }) => foundSongs);
    const hasErrors = albums.some(({ error }) => error);
    if (found.length === 0 && !hasErrors) {
      return [{ folder: artistPath, exists: false, foundSongs }];
    }

    // Whatever is outside the albums is not checked, so it must not be deleted
    if (
      found.length === albums.length &&
      files.length === 0 &&
      isArtist(artistName)
    ) {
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

  // Get the lines of an artist in each list
  function getLines(results) {
    const lines = { matches: [], noMatches: [], songs: [] };
    for (const { folder, error, foundSongs = [], ...match } of results) {
      // A failed search says nothing about the folder, so it goes in no list
      if (error) continue;

      if (match.exists) lines.matches.push(formatMatch(folder, match));
      else lines.noMatches.push(folder);

      for (const { song, ...songMatch } of foundSongs) {
        if (!canSave(song.file)) continue;
        lines.songs.push(formatMatch(song.file, describeMatches([songMatch])));
      }
    }
    return lines;
  }

  // Returns the lines of the artist, and the error if it could not check everything
  return async (folder) => {
    if (!canSave(folder)) return { lines: getLines([]), error: true };

    const results = await checkArtistFolder(getName(path.basename(folder)), folder);
    // One that stops the check matters more
    const errors = results.flatMap(({ error }) => error ?? []);
    const error = errors.find(({ fatal }) => fatal) ?? errors[0];
    return { lines: getLines(results), error };
  };
}

// Get the lines of the lists for each one of these artists of a music folder, by its folder
async function readArtists(musicFolder, folders) {
  const artists = new Map();
  for (const { list, file, line } of await readCheck()) {
    // The lists can be of another music folder
    if (!isInside(file, musicFolder)) continue;
    const [name] = path.relative(musicFolder, file).split(path.sep);
    const folder = path.join(musicFolder, name);
    // If its name changed, it is another one now. Most disks still find it with the old name
    // if only the capital letters are different, and it would be there twice.
    if (!folders.includes(folder)) continue;
    const lines = artists.get(folder) ?? { matches: [], noMatches: [], songs: [] };
    lines[list].push(line);
    artists.set(folder, lines);
  }
  return artists;
}

// Get the folders of the artists that have something that is not in the lists yet. The check
// can stop with only some albums of an artist, and the user can add more music later.
export async function getUnchecked(musicFolder) {
  const lists = { matches: new Set(), noMatches: new Set(), songs: new Set() };
  for (const { list, file } of await readCheck()) lists[list].add(file);

  async function isListed(folder) {
    if (lists.noMatches.has(folder)) return true;
    if (!lists.matches.has(folder)) return false;
    // Spotify has all the songs of these, so any other one is new
    const songs = await listSongs(folder).catch(() => []);
    return songs.every(({ file }) => lists.songs.has(file) || !fitsInLists(file));
  }

  async function isChecked(folder) {
    if (await isListed(folder)) return true;
    const items = await fs.readdir(folder, { withFileTypes: true }).catch(() => []);
    const albums = items.filter((item) => item.isDirectory());
    if (albums.length === 0) return false;
    const areListed = await Promise.all(
      albums.map(({ name }) => isListed(path.join(folder, name)))
    );
    return areListed.every(Boolean);
  }

  const folders = await getArtistFolders(musicFolder);
  const areChecked = await Promise.all(folders.map(isChecked));
  return folders.filter((folder, i) => !areChecked[i]);
}

// Check a music folder, and replace the lists of the last check, or only add the artists
// that they lack if it `isContinuing`. Returns how many artists are left because it could
// not check them completely, and if the lists have what it found.
export async function checkMusic(
  musicFolder,
  { spotify, tell, signal, isContinuing = false }
) {
  // Fail now, and not after the first artist
  await fs.access(getListsFolder(), constants.W_OK).catch(() => {
    throw new Error(`Cannot write the lists in ${getListsFolder()}`);
  });
  await spotify.authenticate();

  const isStopped = () => Boolean(signal?.aborted);
  const checkArtist = createChecker(spotify, (event) => {
    // When the user stops it, what it was doing fails
    if (!isStopped()) tell(event);
  });
  const all = await getArtistFolders(musicFolder);
  const folders = isContinuing ? await getUnchecked(musicFolder) : all;
  const artists = isContinuing ? await readArtists(musicFolder, all) : new Map();

  let isSaved = false;
  async function save() {
    const lines = [...artists.values()];
    await saveCheck({
      matches: lines.flatMap(({ matches }) => matches),
      noMatches: lines.flatMap(({ noMatches }) => noMatches),
      songs: lines.flatMap(({ songs }) => songs),
    });
    if (!isSaved) await setMusicFolder(getListsFolder(), musicFolder);
    isSaved = true;
  }

  const { length: loose } = await getSongsWithoutArtist(musicFolder);
  if (loose > 0) {
    const details = `${loose} next to the artists, not searched`;
    tell({ type: "missing", name: null, details });
  }

  // One at a time, because Spotify soon limits the requests if there are several at once
  let left = folders.length;
  let error = null;
  for (const [i, folder] of folders.entries()) {
    const name = getName(path.basename(folder));
    const number = all.length - folders.length + i + 1;
    if (!isStopped()) tell({ type: "artist", name, number, total: all.length });

    const { lines, error: failure } = await checkArtist(folder);
    // It can have half of this artist
    if (isStopped()) break;
    if (!failure) left--;
    if (lines.matches.length + lines.noMatches.length > 0) {
      artists.set(folder, lines);
      // After each one, so that nothing is lost if the computer turns off. Until the
      // first one, the lists of the last check stay.
      await save();
    }
    if (failure?.fatal) {
      error = failure.message;
      break;
    }
  }

  // If it could check nothing, the lists of the last check are worth more than empty ones
  const isWhole = !isStopped() && !error;
  if (isWhole && artists.size > 0) await save();
  return { total: all.length, left, isStopped: isStopped(), isSaved, error };
}
