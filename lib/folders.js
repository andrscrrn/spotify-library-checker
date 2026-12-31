// Helps the user to choose the folder of their music, which has a folder for each artist:
// where it usually is, what is inside a folder before checking it, and the window of the
// system to choose one.

import childProcess from "child_process";
import { promises as fs } from "fs";
import os from "os";
import path from "path";
import { getName, isSong } from "./songs.js";

// The folders that the user chooses do not have links either
const HOME = await getRealPath(os.homedir());

// Where the Music app of macOS and iTunes keep the songs
const USUAL_FOLDERS = [
  "Music/Music/Media.localized/Music",
  "Music/Music/Media/Music",
  "Music/iTunes/iTunes Media/Music",
  "Music/iTunes/iTunes Music",
  "Music",
];

// Folders of the system that a drive has next to the ones of the artists. The names of
// some artists start with a dot too.
const SYSTEM_FOLDER =
  /^(?:\.(?:DocumentRevisions-V100|fseventsd|Spotlight-V100|TemporaryItems|Trash.*)|\$RECYCLE\.BIN|System Volume Information|lost\+found|@eaDir)$/i;

export const NO_ARTISTS =
  "This is not a music folder. It needs a folder for each artist inside.";
export const NOT_THERE =
  "This folder is not there now. If it is in another drive, connect it and try again.";

// How much to look inside a folder, because the user can choose one with everything
const MAX_DEPTH = 6;
const MAX_FOLDERS = 5000;
const MAX_SECONDS = 4;

async function getItems(folder) {
  // It can be one that the user cannot read
  return fs.readdir(folder, { withFileTypes: true }).catch(() => []);
}

// Get the folders of the artists that the check looks at
export async function getArtistFolders(musicFolder) {
  const items = await fs
    .readdir(musicFolder, { withFileTypes: true })
    .catch((error) => {
      if (error.code === "ENOENT") throw new Error(NOT_THERE);
      if (!["EACCES", "EPERM"].includes(error.code)) throw error;
      throw new Error("This program has no permission to read this folder.");
    });
  return items
    .filter((item) => item.isDirectory() && !SYSTEM_FOLDER.test(item.name))
    .map(({ name }) => path.join(musicFolder, name));
}

// Get the names of the songs that are next to the folders of the artists. The check does not
// look for them, because nothing says whose they are.
export async function getSongsWithoutArtist(musicFolder) {
  const items = await getItems(musicFolder);
  return items
    .filter((item) => !item.isDirectory() && isSong(item.name))
    .map(({ name }) => getName(name));
}

// Get the folders that have songs, in any level inside this one
async function findSongFolders(root) {
  const found = [];
  const end = Date.now() + MAX_SECONDS * 1000;
  let level = [root];
  let read = 0;

  for (let depth = 0; depth <= MAX_DEPTH && level.length > 0; depth++) {
    const next = [];
    while (level.length > 0) {
      if (read >= MAX_FOLDERS || Date.now() > end) return found;
      const some = level.splice(0, 50);
      read += some.length;
      const contents = await Promise.all(some.map(getItems));
      contents.forEach((items, i) => {
        if (items.some((item) => !item.isDirectory() && isSong(item.name))) {
          found.push(some[i]);
        }
        for (const item of items) {
          if (item.isDirectory()) next.push(path.join(some[i], item.name));
        }
      });
    }
    level = next;
  }
  return found;
}

export function isInside(folder, parent) {
  const relative = path.relative(parent, folder);
  // It is the whole path if they are in different drives of Windows. The name of an
  // artist can start with dots too.
  return (
    relative !== "" &&
    relative.split(path.sep)[0] !== ".." &&
    !path.isAbsolute(relative)
  );
}

// Get the folder inside this one that has the artists, if it is not this one. Most of the
// songs are in the folder of an album, which is in the one of its artist.
function findMusicFolder(root, songFolders) {
  const parents = Map.groupBy(songFolders, (folder) =>
    path.dirname(path.dirname(folder))
  );
  for (const [parent, folders] of parents) {
    const artists = new Set(folders.map((folder) => path.dirname(folder)));
    const isMost = folders.length > songFolders.length / 2;
    if (isMost && artists.size > 1 && isInside(parent, root)) return parent;
  }
  return null;
}

// Look inside a folder before checking it. Returns how many artists and albums the check
// would find, some of their names, and if it has any songs where they should be. If the
// artists seem to be in another folder inside, it is the `suggestion`.
export async function lookInside(folder) {
  // Looking in all the files of the user takes long, and macOS asks for permission
  const hasEverything = folder === HOME || isInside(HOME, folder);
  if (hasEverything) {
    const [suggestion = null] = await getMusicFolders();
    return {
      folder,
      artists: 0,
      albums: 0,
      names: [],
      hasSongs: false,
      suggestion: suggestion?.folder ?? null,
    };
  }

  const artistFolders = await getArtistFolders(folder);
  const contents = await Promise.all(artistFolders.map(getItems));
  const songFolders = await findSongFolders(folder);
  const isArtistOrAlbum = (songFolder) => {
    const depth = path.relative(folder, songFolder).split(path.sep).length;
    return songFolder !== folder && depth <= 2;
  };

  return {
    folder,
    artists: artistFolders.length,
    albums: contents.flat().filter((item) => item.isDirectory()).length,
    names: artistFolders
      .map((artistFolder) => getName(path.basename(artistFolder)))
      .sort((a, b) => a.localeCompare(b))
      .slice(0, 5),
    hasSongs: songFolders.some(isArtistOrAlbum),
    suggestion: findMusicFolder(folder, songFolders),
  };
}

// Get the folders that have music, with what is inside: the one of the last check, if there
// is one, and then the usual ones of this computer
export async function getMusicFolders(lastFolder) {
  const usual = USUAL_FOLDERS.map((name) => path.join(HOME, name));
  const folders = lastFolder ? [lastFolder, ...usual] : usual;
  const found = new Map();
  for (const written of folders) {
    if (!(await isFolder(written))) continue;

    // The usual one can be a link to another drive
    const folder = await getRealPath(written);
    try {
      let content = await lookInside(folder);
      const { suggestion } = content;
      // The user chose the last one as it is
      if (suggestion && written !== lastFolder) content = await lookInside(suggestion);
      if (content.hasSongs) found.set(content.folder, content);
    } catch {
      // There can be no permission to read it
    }
  }
  return [...found.values()];
}

async function isFolder(folder) {
  const stats = await fs.stat(folder).catch(() => null);
  return Boolean(stats?.isDirectory());
}

// Get the path of a folder as the system has it. It can also be written with other capital
// letters, or through a link, and the lists of two checks have to say the same.
async function getRealPath(folder) {
  return fs.realpath(folder).catch(() => folder);
}

// Get the folder that the user wrote. It can come from another program, with quotes, or be
// dragged to a terminal, which adds a backslash before the spaces.
export async function findFolder(text) {
  const written = text.trim().replace(/^(["'])(.*)\1$/, "$2");
  if (!written) throw new Error("Write the path of a folder.");

  const folders = [written, written.replace(/\\(.)/g, "$1")].map((name) =>
    path.resolve(name.replace(/^~(?=$|[\\/])/, () => HOME))
  );
  for (const folder of folders) {
    if (await isFolder(folder)) return getRealPath(folder);
  }

  const exists = await fs.access(folders[0]).then(
    () => true,
    () => false
  );
  throw new Error(
    exists
      ? "The provided path is not a directory."
      : "The provided directory does not exist."
  );
}

// Write a path as the user knows it
export function shorten(folder) {
  if (folder === HOME) return "~";
  return isInside(folder, HOME)
    ? `~${path.sep}${path.relative(HOME, folder)}`
    : folder;
}

const QUESTION = "Choose the folder that has a folder for each artist";

// The window has to be on top of the browser
const WINDOWS_SCRIPT = [
  "Add-Type -AssemblyName System.Windows.Forms",
  "[Console]::OutputEncoding = [Text.Encoding]::UTF8",
  "$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true }",
  "$dialog = New-Object System.Windows.Forms.FolderBrowserDialog",
  `$dialog.Description = '${QUESTION}'`,
  "if ($dialog.ShowDialog($owner) -eq 'OK') { $dialog.SelectedPath }",
].join("; ");

const DIALOGS = {
  darwin: [
    [
      "/usr/bin/osascript",
      "-e",
      "activate",
      "-e",
      `POSIX path of (choose folder with prompt "${QUESTION}")`,
    ],
  ],
  win32: [
    ["powershell", "-NoProfile", "-STA", "-Command", WINDOWS_SCRIPT],
  ],
  linux: [
    ["zenity", "--file-selection", "--directory", `--title=${QUESTION}`],
    ["kdialog", "--title", QUESTION, "--getexistingdirectory", HOME],
  ],
};

// Open the window of the system to choose a folder. Returns null if the user closes it.
export async function chooseFolder(platform = process.platform) {
  for (const [command, ...args] of DIALOGS[platform] ?? DIALOGS.linux) {
    const { error, output } = await new Promise((resolve) => {
      childProcess.execFile(command, args, {}, (error, stdout) =>
        // The name of a folder can end with a space
        resolve({ error, output: stdout?.replace(/\r?\n$/, "") })
      );
    });
    if (error?.code === "ENOENT") continue;
    // Closing it is an error for some of them, and an empty answer for others
    return output ? getRealPath(path.resolve(output)) : null;
  }
  throw new Error(
    "This system has no window to choose a folder. Write its path instead."
  );
}
