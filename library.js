import crypto from "crypto";
import fs from "fs";
import path from "path";
import { readMatches, readSongUrls } from "./matches.js";
import { getName, listSongs } from "./songs.js";

const compareFiles = new Intl.Collator("en", { numeric: true }).compare;

// Get what identifies an album or a song in the page of the review. It only depends on
// where it is, so a page that was open since another day never means another album.
export function getId(file) {
  const hash = crypto.createHash("sha256").update(file).digest("hex");
  return hash.slice(0, 16);
}

// Get the folder of the music, which the lists do not say. It is what all their folders
// share, because each one is an artist, or an album inside one.
function getMusicFolder(folders) {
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
  const items = await fs.promises.readdir(folder, { withFileTypes: true });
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
    // folder inside
    const isArtist = path.dirname(folder) === musicFolder;
    if (isArtist && fs.existsSync(folder)) {
      for (const album of await getAlbumFolders(folder)) folders.add(album);
    } else {
      folders.add(folder);
    }
  }
  return [...folders].filter((folder) => fs.existsSync(folder)).sort(compareFiles);
}

// Get the albums of the lists that the check wrote, each one with the songs that Spotify
// has and the names of the `missing` ones. It is complete if there are none.
export async function readLibrary() {
  const matches = await readMatches();
  const urls = await readSongUrls();
  if (matches.length === 0 && urls.size === 0) return [];

  const others = await fs.promises
    .readFile("no_matches.txt", "utf-8")
    .catch(() => "");
  const musicFolder = getMusicFolder([
    ...matches.map(({ folder }) => folder),
    ...others.split("\n").filter(Boolean),
    ...[...urls.keys()].map((file) => path.dirname(file)),
  ]);

  const library = [];
  for (const folder of await findAlbums(musicFolder, matches, urls)) {
    const [artist, album = null] = path
      .relative(musicFolder, folder)
      .split(path.sep)
      .map(getName);
    const files = (await listSongs(folder))
      .map((song) => ({ ...song, url: urls.get(song.file) }))
      .sort((a, b) => compareFiles(a.file, b.file));
    const songs = files.filter(({ url }) => url);
    const missing = files.filter(({ url }) => !url).map(({ name }) => name);
    const isComplete = missing.length === 0;

    // Without any of the songs there is nothing to decide about
    if (!isComplete && songs.length === 0) continue;
    library.push({ folder, artist, album, isComplete, songs, missing });
  }
  return library;
}

// Get what the user has to decide about: the whole folder of an album if Spotify has all
// its songs, or else each one of the songs that it has
export function getChoices({ folder, isComplete, songs }) {
  return isComplete ? [folder] : songs.map(({ file }) => file);
}
