import { promises as fs } from "fs";
import path from "path";
import { parseFile } from "music-metadata";

// Files that often come with an album. Any other one counts as a song, because the
// folder must not be deleted if Spotify does not have it.
const NOT_SONGS =
  /\.(?:jpe?g|png|gif|bmp|webp|pdf|txt|lrc|nfo|log|cue|m3u8?|pls|sfv|md5|ini|db)$/i;

// Get the name of a folder as the user sees it. macOS can store "é" as two
// characters, "e" plus its accent, and always stores "/" as ":".
export function getName(folderName) {
  const name = folderName.normalize("NFC");
  return process.platform === "darwin" ? name.replaceAll(":", "/") : name;
}

// Get the names and the paths of the songs in a folder and in the folders inside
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
    .filter(({ name }) => !name.startsWith(".") && !NOT_SONGS.test(name));
}

// Add to a song the artist and the seconds that its file says. Adds nothing if it is
// damaged or it is not a song, so that nothing on Spotify is like it.
export async function readSong(song) {
  try {
    const { common, format } = await parseFile(song.file, { skipCovers: true });
    // A video has the title of its song, and almost the same length
    if (format.hasVideo) return song;

    return {
      ...song,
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
