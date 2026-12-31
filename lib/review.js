// What the page needs to listen to each song next to the one that Spotify has, to add it
// to the library of the user there, to decide what can be deleted, and to move it to the
// trash at the end. The page asks for the albums and the songs by their id, so it cannot
// get any other file.

import { getChoices, getId, readLibrary } from "./library.js";
import { DECISIONS, readDecisions, saveDecisions } from "./lists.js";
import { getItems, moveItems } from "./marked.js";
import { RequestError } from "./server.js";
import { getCover, readSong } from "./songs.js";

// What the page needs to know about a song on Spotify
function describeTrack({ id, name, artists, album, duration_ms }) {
  return {
    uri: `spotify:track:${id}`,
    title: name,
    artist: artists.map(({ name }) => name).join(", "),
    album: album.name,
    year: album.release_date?.slice(0, 4),
    seconds: duration_ms / 1000,
  };
}

// Run tasks one at a time, in the order in which they come
function createQueue() {
  let last = Promise.resolve();
  return (task) => {
    last = last.then(task, task);
    return last;
  };
}

export function createReview(spotify, account) {
  // Spotify limits the requests, and two decisions cannot be written at once
  const askInTurn = createQueue();
  const saveInTurn = createQueue();

  // The songs of each album that the page already asked for, because it takes a while
  const found = new Map();
  let items = null;

  async function read() {
    const library = await readLibrary().catch((error) => {
      if (error.code !== "ENOENT") throw error;
      throw new RequestError(409, "Check your music first.");
    });
    const byId = (entries) =>
      new Map(entries.map(([file, value]) => [getId(file), value]));
    return {
      library,
      albums: byId(library.map((album) => [album.folder, album])),
      songs: byId(
        library.flatMap((album) =>
          album.songs.map(({ file }) => [file, { file, album }])
        )
      ),
      choices: byId(library.flatMap(getChoices).map((file) => [file, file])),
    };
  }

  // Read the lists and the folders again, which can change while the page is open
  function load() {
    items = read().catch((error) => {
      items = null;
      throw error;
    });
    return items;
  }

  async function find(type, id) {
    const found = (await (items ?? load()))[type].get(id);
    if (found) return found;
    throw new RequestError(404, "This is not in the list. Reload this page.");
  }

  // Get the folders and the songs that the user chose
  async function findChoices(ids) {
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new RequestError(400, "Say which albums or songs");
    }
    return Promise.all(ids.map((id) => find("choices", id)));
  }

  async function findSongs(album) {
    const songs = await Array.fromAsync(album.songs, readSong);
    // The last part of the address of a song on Spotify is its id
    const ids = songs.map(({ url }) => url.split("/").at(-1));
    const tracks = await spotify.getTracks(ids);
    return songs.map(({ name, file, artist, title, seconds }, i) => ({
      id: getId(file),
      name,
      title,
      artist,
      seconds,
      track: tracks[i] && describeTrack(tracks[i]),
    }));
  }

  // Get the songs of an album, each one with the one that the check found on Spotify
  async function getSongs(album) {
    // Another check can find other songs
    const key = album.songs.map(({ url }) => url).join() + album.folder;
    if (!found.has(key)) {
      const songs = askInTurn(() => findSongs(album)).catch((error) => {
        // So that the user can try again
        found.delete(key);
        throw new RequestError(502, error.message);
      });
      found.set(key, songs);
    }
    return found.get(key);
  }

  // Get the song that Spotify has for one of the user
  async function getTrack(id) {
    const songs = await getSongs((await find("songs", id)).album);
    const { track } = songs.find((song) => song.id === id);
    if (!track) throw new RequestError(404, "Spotify does not have this song");
    return track;
  }

  // Find out which of these the user has in their library on Spotify
  async function getSaved(tracks) {
    try {
      if (!(await account.isAllowed())) return [];
      return await account.areSaved(tracks.map(({ uri }) => uri));
    } catch {
      // The user can listen to the songs without this
      return [];
    }
  }

  // Move to the trash what the user saw in the page. Returns what could not be moved.
  async function moveMarked(files) {
    const decisions = await readDecisions();
    if (files.some((file) => decisions?.get(file) !== "delete")) {
      throw new RequestError(
        409,
        "Nothing was moved, because what you marked has changed. Reload this page to see it."
      );
    }

    // An album that has other songs now is not what the user decided about
    const { library } = await load();
    const marked = await getItems(library, (file) => files.includes(file));
    const failed = await moveItems(marked);
    const covered = new Set(marked.flatMap(({ choices }) => choices));
    const error = "It has changed since you decided. Reload this page to see it.";
    return [
      ...failed,
      ...files
        .filter((file) => !covered.has(file))
        .map((file) => ({ file, error })),
    ];
  }

  return {
    getFile: async (id) => (await find("songs", id)).file,

    async getCover(id) {
      const cover = await getCover(await find("albums", id));
      if (!cover) throw new RequestError(404, "This album has no cover");
      return cover;
    },

    // All the artists with their albums, without what takes time to get
    async getArtists() {
      const { library } = await load();
      const decisions = await readDecisions();
      const describe = (file, name) => ({
        id: getId(file),
        // An artist can have only songs, without an album
        name,
        decision: decisions?.get(file) ?? null,
      });

      const described = library.map(
        ({ folder, artist, album, isComplete, songs, missing }) => ({
          ...describe(folder, album),
          artist,
          isComplete,
          songs: songs.map(({ file, name, size }) => ({
            ...describe(file, name),
            size,
          })),
          missing,
        })
      );
      return [...Map.groupBy(described, ({ artist }) => artist)]
        .map(([name, albums]) => ({ name, albums }))
        .sort((a, b) => a.name.localeCompare(b.name));
    },

    async getSongs(id) {
      const songs = await getSongs(await find("albums", id));
      const tracks = songs.flatMap(({ track }) => track ?? []);
      const saved = await getSaved(tracks);
      tracks.forEach((track, i) => {
        track.isSaved = saved[i] ?? false;
      });
      return songs;
    },

    // Add a song to the library of the user on Spotify, or take it out. If the user has
    // to give permission first, returns the address to do it.
    async save(id, isSaved, callbackUrl) {
      if (typeof isSaved !== "boolean") {
        throw new RequestError(400, "Say if the song has to be saved");
      }
      const { uri } = await getTrack(id);
      if (!(await account.isAllowed())) {
        return { login: account.startLogin(callbackUrl, { id, uri, isSaved }) };
      }
      await account.setSaved(uri, isSaved);
      return {};
    },

    // Do what needed the permission, unless the user did not give it. Returns the place
    // of the page to go back to.
    async finishLogin(state, code) {
      const details = await account.finishLogin(state, code);
      if (!details) return "/";
      const { id, uri, isSaved } = details;
      if (code) await account.setSaved(uri, isSaved);
      const { album } = await find("songs", id);
      return `/#${encodeURIComponent(album.artist)}`;
    },

    // Save the same decision about all of them, or forget the one that they have
    async decide(ids, decision) {
      const files = await findChoices(ids);
      if (decision !== null && !DECISIONS.includes(decision)) {
        throw new RequestError(400, "Unknown decision");
      }
      await saveInTurn(() => saveDecisions(files, decision));
    },

    // Returns the ones that stay because they could not be moved, with the reason
    async moveToTrash(ids) {
      const files = await findChoices(ids);
      const failed = await saveInTurn(() => moveMarked(files));
      return failed.map(({ file, error }) => ({ id: getId(file), error }));
    },
  };
}
