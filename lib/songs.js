import { promises as fs } from "fs";
import path from "path";
import { parseFile, selectCover } from "music-metadata";

// Files that often come with an album. Any other one counts as a song, because the
// folder must not be deleted if Spotify does not have it.
const NOT_SONGS =
  /\.(?:jpe?g|png|gif|bmp|webp|pdf|txt|lrc|nfo|log|cue|m3u8?|pls|sfv|md5|ini|db)$/i;

const SONG =
  /\.(?:aac|ac3|aif[cf]?|alac|ape|caf|dff|dsf|dts|flac|m4[abp]|mka|mp[234c]|og[ag]|opus|shn|spx|tta|wav|wma|wv)$/i;

// If a file is not of the user, such as ".DS_Store", or the "._" ones that macOS writes in
// other drives. The name of a song can start with a dot too, but it has an extension, or it
// is only the extension if the song has no title.
export function isHidden(name) {
  if (name.startsWith("._")) return true;
  return name.startsWith(".") && !path.extname(name) && !SONG.test(name);
}

export const isSong = (name) => SONG.test(name) && !isHidden(name);

// If a file that comes with the music has to be on Spotify before deleting its folder
export const isCounted = (name) => !isHidden(name) && !NOT_SONGS.test(name);

// Only pictures, because the browser would run the code of other types such as SVG
const COVER_TYPE = /^(?:image\/)?(jpe?g|png|gif|webp)$/i;
const COVER_FILE = /^(?:cover|folder|front)\.(?:jpe?g|png)$/i;

// "2" goes before "10"
export const compareNames = new Intl.Collator("en", { numeric: true }).compare;

// Get the name of a folder as the user sees it. macOS can store "é" as two
// characters, "e" plus its accent, and always stores "/" as ":".
export function getName(folderName) {
  const name = folderName.normalize("NFC");
  return process.platform === "darwin" ? name.replaceAll(":", "/") : name;
}

// Get the names and the paths of the songs in a folder and in the folders inside, in order
export async function listSongs(folder) {
  const items = await fs.readdir(folder, {
    recursive: true,
    withFileTypes: true,
  });

  return items
    .filter((item) => !item.isDirectory())
    .map((item) => ({
      name: getName(item.name),
      file: path.join(item.parentPath, item.name),
    }))
    .filter(({ name }) => isCounted(name))
    .sort((a, b) => compareNames(a.file, b.file));
}

// Add to a song the title, the artist and the seconds that its file says. Adds nothing if
// it is damaged or it is not a song, so that nothing on Spotify is like it.
export async function readSong(song) {
  try {
    const { common, format } = await parseFile(song.file, { skipCovers: true });
    // A video has the title of its song, and almost the same length
    if (format.hasVideo) return song;

    return {
      ...song,
      title: common.title,
      artist: common.artists?.join("/") ?? common.artist,
      seconds: format.duration,
    };
  } catch {
    return song;
  }
}

export async function getSongs(folder) {
  return Array.fromAsync(await listSongs(folder), readSong);
}

// Get the cover of an album, from its first song or from a picture in its folder, or null
export async function getCover({ folder, songs }) {
  if (songs.length > 0) {
    const cover = await parseFile(songs[0].file)
      .then(({ common }) => selectCover(common.picture))
      .catch(() => null);
    const [, type] = cover?.format.match(COVER_TYPE) ?? [];
    if (type) {
      return { type: `image/${type.replace("jpg", "jpeg")}`, data: cover.data };
    }
  }

  const names = await fs.readdir(folder).catch(() => []);
  const name = names.find((name) => COVER_FILE.test(name));
  if (!name) return null;
  const type = path.extname(name).toLowerCase() === ".png" ? "png" : "jpeg";
  return {
    type: `image/${type}`,
    data: await fs.readFile(path.join(folder, name)),
  };
}
