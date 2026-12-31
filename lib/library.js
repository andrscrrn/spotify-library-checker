import crypto from "crypto";
import fs from "fs";
import path from "path";
import { getMusicFolder } from "./config.js";
import { getSongsWithoutArtist, isInside, NOT_THERE } from "./folders.js";
import {
  getListsDate,
  getListsFolder,
  readMatches,
  readNoMatches,
  readSongUrls,
} from "./lists.js";
import { compareNames, getName, listSongs } from "./songs.js";

// Get the songs of a folder, or null if it cannot be read. It is not the same as having
// none: nobody knows what is inside, so it has to stay.
async function readSongs(folder) {
  return listSongs(folder).catch(() => null);
}

// Get what identifies an album or a song in the page of the review. It only depends on
// where it is, so a page that was open since another day never means another album.
export function getId(file) {
  const hash = crypto.createHash("sha256").update(file).digest("hex");
  return hash.slice(0, 16);
}

// Get the folder of the music, which the lists do not say. The check saves it in the
// configuration, but the lists can also be from another version or another computer. Then
// it is what all their folders share, because each one is an artist, or an album inside
// one.
async function findMusicFolder(folders) {
  const saved = await getMusicFolder(getListsFolder());
  if (saved && folders.every((folder) => isInside(folder, saved))) return saved;

  const [first, ...others] = folders.map((folder) =>
    path.dirname(folder).split(path.sep)
  );
  const end = first.findIndex((name, i) =>
    others.some((other) => other[i] !== name)
  );
  return first.slice(0, end === -1 ? first.length : end).join(path.sep);
}

// Get the album folders inside the one of an artist, or itself if there are none
async function getAlbumFolders(folder) {
  const items = await fs.promises
    .readdir(folder, { withFileTypes: true })
    .catch(() => []);
  const albums = items
    .filter((item) => item.isDirectory())
    .map(({ name }) => path.join(folder, name));
  return albums.length > 0 ? albums : [folder];
}

// Get the album folder of a song, or the one of its artist if it is in none
function getAlbumFolder(musicFolder, file) {
  const [artist, album = ""] = path
    .relative(musicFolder, path.dirname(file))
    .split(path.sep);
  return path.join(musicFolder, artist, album);
}

// Get the folders of the albums that are in the lists and still exist
async function findAlbums(musicFolder, matches, urls) {
  const folders = new Set(
    [...urls.keys()].map((file) => getAlbumFolder(musicFolder, file))
  );
  for (const { folder } of matches) {
    // The list can have the folder of an artist, and here it is one album for each
    // folder inside, unless what Spotify has are its songs without an album
    const isArtist = path.dirname(folder) === musicFolder;
    if (isArtist && !folders.has(folder) && fs.existsSync(folder)) {
      for (const album of await getAlbumFolders(folder)) folders.add(album);
    } else {
      folders.add(folder);
    }
  }
  return [...folders].filter((folder) => fs.existsSync(folder)).sort(compareNames);
}

// Get the music folder of the lists that the check wrote, or null if there are none or they
// have nothing
export async function readMusicFolder() {
  if (!(await getListsDate())) return null;
  const folders = [
    ...(await readMatches()).map(({ folder }) => folder),
    ...(await readNoMatches()),
    ...[...(await readSongUrls()).keys()].map((file) => path.dirname(file)),
  ];
  return folders.length > 0 ? findMusicFolder(folders) : null;
}

// Get the size of a song, or null if it is not there: the user can move it in the meantime,
// or it can be a link to a drive that is not connected
async function getSize(file) {
  const stats = await fs.promises.stat(file).catch(() => null);
  return stats?.size ?? null;
}

// Get the names of an album folder. An artist can have only songs, without an album.
function getNames(musicFolder, folder) {
  const names = path.relative(musicFolder, folder).split(path.sep).map(getName);
  const [artist, album = null] = names;
  return { artist, album };
}

// Get the albums of the lists that the check wrote, each one with the songs that Spotify
// has and the names of the `missing` ones. It is complete if there are none.
export async function readLibrary() {
  const matches = await readMatches();
  const urls = await readSongUrls();
  const musicFolder = await readMusicFolder();
  if (!musicFolder) return [];

  const library = [];
  for (const folder of await findAlbums(musicFolder, matches, urls)) {
    const { artist, album } = getNames(musicFolder, folder);
    const found = await readSongs(folder);
    if (!found) continue;

    const files = await Promise.all(
      found.map(async (song) => ({
        ...song,
        url: urls.get(song.file),
        size: await getSize(song.file),
      }))
    );
    const songs = files.filter(({ url, size }) => url && size !== null);
    const missing = files.filter(({ url }) => !url).map(({ name }) => name);
    const isComplete = missing.length === 0;

    // Without any of the songs there is nothing to decide about
    if (!isComplete && songs.length === 0) continue;
    library.push({ folder, artist, album, isComplete, songs, missing });
  }
  return library;
}

// Get the songs that are next to the albums of an artist, and not inside one
async function getLooseSongs(artistFolder) {
  const [album] = await getAlbumFolders(artistFolder);
  if (album === artistFolder) return [];
  const songs = (await readSongs(artistFolder)) ?? [];
  return songs.filter(({ file }) => path.dirname(file) === artistFolder);
}

// Get the albums of which Spotify lacks songs, that stay as they are. Each one has the names
// of the `missing` ones, and how many songs it has with the others. The songs that are next
// to the albums of an artist, or next to the artists, also stay, because the check does not
// look for them: `isSkipped`.
export async function readMissing() {
  const urls = await readSongUrls();
  const musicFolder = await readMusicFolder();
  if (!musicFolder) return [];

  const noMatches = await readNoMatches();
  const matches = (await readMatches()).map(({ folder }) => folder);
  const artists = new Set(
    [...matches, ...noMatches].map((folder) => {
      const [name] = path.relative(musicFolder, folder).split(path.sep);
      return path.join(musicFolder, name);
    })
  );
  const missing = [];
  function add(folder, songs, details) {
    const names = songs.filter(({ file }) => !urls.has(file)).map(({ name }) => name);
    if (names.length === 0) return;
    const { artist, album: name } = getNames(musicFolder, folder);
    missing.push({ artist, name, size: songs.length, missing: names, ...details });
  }

  for (const folder of noMatches) {
    const albums = artists.has(folder) ? await getAlbumFolders(folder) : [folder];
    for (const album of albums) add(album, (await readSongs(album)) ?? []);
  }
  for (const artist of artists) {
    add(artist, await getLooseSongs(artist), { isSkipped: true });
  }
  missing.sort((a, b) => compareNames(a.artist, b.artist));

  const names = await getSongsWithoutArtist(musicFolder);
  if (names.length === 0) return missing;
  const loose = { artist: null, name: null, size: names.length, missing: names };
  return [{ ...loose, isSkipped: true }, ...missing];
}

// Get what the user has to decide about: the whole folder of an album if Spotify has all
// its songs, or else each one of the songs that it has
export function getChoices({ folder, isComplete, songs }) {
  return isComplete ? [folder] : songs.map(({ file }) => file);
}

// Say why there is nothing to decide about
async function describeNothing() {
  const musicFolder = await readMusicFolder();
  if (musicFolder && !fs.existsSync(musicFolder)) return NOT_THERE;
  const hadSongs = (await readSongUrls()).size > 0;
  return hadSongs
    ? "The songs that Spotify has are not there anymore."
    : "Spotify has none of the songs in this folder.";
}

// Say how much of the music in the lists is on Spotify, from what `readLibrary` returns
export async function describeLibrary(library) {
  const count = (size) => `${size} album${size === 1 ? "" : "s"}`;
  const complete = library.filter(({ isComplete }) => isComplete).length;
  const others = library.length - complete;
  if (library.length === 0) return describeNothing();
  if (others === 0) return `Spotify has all the songs of ${count(complete)}.`;
  if (complete === 0) return `Spotify has some of the songs of ${count(others)}.`;
  return `Spotify has all the songs of ${count(
    complete
  )}, and some of the songs of ${others} more.`;
}
