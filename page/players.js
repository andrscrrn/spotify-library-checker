// The two players, to compare a song with the one on Spotify. Only one of them sounds at a
// time.

import { byId, create } from "./dom.js";
import { createCover, getAlbumName } from "./library.js";

const localPlayer = byId("local-player");
let loaded = null; // Song that is in both
let playing = null; // The one that sounds: "local", "spotify" or none
let lastPlayed = null; // The last one that sounded with this song

// The one of Spotify comes with the first song, and says what it does with some delay
const STOPPED = { isPlaying: false, isWhole: false, seconds: 0 };
let spotifyPlayer = null;
let spotifyUri = null; // Song that it has, because loading it again takes a while
let spotify = STOPPED;
let isStarting = false;
let waiting = null; // Timer to see if it starts
let startAt = null; // Moment to which it still has to jump

async function createSpotifyPlayer(uri) {
  spotifyUri = uri;
  const api = await new Promise((resolve, reject) => {
    window.onSpotifyIframeApiReady = resolve;
    const script = create("script", {
      src: "https://open.spotify.com/embed/iframe-api/v1",
      onerror: () =>
        reject(new Error("Could not reach Spotify. Reload this page to try again.")),
    });
    document.head.append(script);
  });

  const player = await new Promise((resolve) => {
    const options = { uri, width: "100%", height: 152 };
    api.createController(byId("spotify-player"), options, resolve);
  });
  // It starts again with each song
  player.addListener("ready", () => {
    spotify = STOPPED;
  });
  player.addListener("playback_update", ({ data }) => updateSpotify(player, data));
  return player;
}

function updateSpotify(player, { isPaused, isBuffering, duration, position }) {
  // It says that it plays before it has the song
  if (!loaded?.track || !duration) return;

  // The user changed to the file while it was starting, when it does not obey a pause
  if (isStarting && playing !== "spotify") {
    if (isPaused) isStarting = false;
    else player.pause();
    return;
  }

  // It has the song, so it starts now if the browser lets it
  clearTimeout(waiting);
  if (isStarting && isPaused && !isBuffering) waiting = setTimeout(stopWaiting, 1500);

  const wasPlaying = spotify.isPlaying;
  const seconds = position / 1000;
  // Without a session it only plays a part of each song, that ends without a pause
  const isWhole = duration / 1000 > loaded.track.seconds - 5;
  spotify = { isPlaying: !isPaused && position < duration, isWhole, seconds };

  // The first time that it plays a song, it cannot jump until it sounds
  if (startAt !== null && spotify.isPlaying && seconds > 0) {
    if (isWhole && Math.abs(seconds - startAt) > 1) player.seek(startAt);
    startAt = null;
  }

  if (spotify.isPlaying && !wasPlaying) {
    isStarting = false;
    localPlayer.pause();
    setPlaying("spotify");
    showSpotifyNote(...(isWhole ? [] : describePart()));
  } else if (wasPlaying && !spotify.isPlaying && !isStarting) {
    if (playing === "spotify") setPlaying(null);
  }
}

// Safari only lets it start right after a click, and loading the song takes longer
function stopWaiting() {
  isStarting = false;
  setPlaying(null);
  showSpotifyNote("This browser did not let it start. Press play again.");
}

function describePart() {
  const link = create("a", {
    href: "https://open.spotify.com/",
    target: "_blank",
    textContent: "log in to Spotify",
  });
  return [
    "Spotify only plays a part of the song here. To hear it all, ",
    link,
    " in this browser and reload this page.",
  ];
}

function showSpotifyNote(...content) {
  byId("spotify-note").replaceChildren(...content);
}

function pauseSpotify() {
  spotifyPlayer?.then(
    (player) => player.pause(),
    () => {}
  );
}

export function pause() {
  localPlayer.pause();
  pauseSpotify();
  setPlaying(null);
}

function showLocalSong(title, details, cover) {
  byId("local-title").textContent = title;
  byId("local-details").textContent = details;
  byId("local-cover").replaceChildren(cover);
}

// Put a song in both players. Returns the one of Spotify, if it has the song.
async function load(song) {
  if (loaded?.id !== song.id) {
    const { id, name, artist, album } = song;
    loaded = song;
    lastPlayed = null;
    localPlayer.src = `/songs/${id}`;
    showLocalSong(
      name,
      [artist, getAlbumName(album)].filter(Boolean).join(" · "),
      createCover(album)
    );
    byId("spotify-frame").hidden = !song.track;
    showSpotifyNote(song.track ? "" : "Not found on Spotify");
  }
  if (!song.track) return null;

  const { uri } = song.track;
  spotifyPlayer ??= createSpotifyPlayer(uri);
  const player = await spotifyPlayer;
  // The user can choose another one while it loads
  if (loaded?.id === song.id && spotifyUri !== uri) {
    spotifyUri = uri;
    player.loadUri(uri);
  }
  return player;
}

// Take the song out of both players, because its file can be about to move
export function unload() {
  loaded = null;
  pause();
  localPlayer.removeAttribute("src");
  localPlayer.load();
  showEmpty();
}

function showEmpty() {
  const cover = create("span", { className: "cover" });
  showLocalSong("Choose a song to listen to it", "", cover);
  byId("spotify-frame").hidden = true;
  showSpotifyNote("");
}

// Get the moment from which to go on in the other version, that can be shorter
function getMoment(seconds, length) {
  return seconds < length - 2 ? seconds : 0;
}

// Play one of the versions of a song, or pause it. From one to the other it goes on
// from the same moment, to compare them.
export async function toggle(song, version) {
  if (isPlaying(song.id, version)) {
    pause();
    return;
  }

  const last = loaded?.id === song.id ? lastPlayed : null;
  const { isWhole, seconds } = spotify;
  startAt = null;
  localPlayer.pause();
  pauseSpotify();
  const loading = load(song);
  setPlaying(version);

  try {
    if (version === "local") {
      if (last === "spotify" && isWhole) {
        localPlayer.currentTime = getMoment(seconds, song.seconds);
      }
      await Promise.all([localPlayer.play().catch(() => {}), loading]);
    } else {
      if (last === "local") {
        startAt = getMoment(localPlayer.currentTime, song.track.seconds);
      }
      const player = await loading;
      // The user can change to another one while it loads
      if (!isPlaying(song.id, "spotify")) return;
      isStarting = true;
      if (startAt !== null && isWhole) player.seek(startAt);
      player.resume();
    }
  } catch (error) {
    if (playing === "spotify") setPlaying(null);
    showSpotifyNote(error.message);
  }
}

function setPlaying(version) {
  clearTimeout(waiting);
  playing = version;
  if (version) lastPlayed = version;
  for (const button of document.querySelectorAll("button.version")) {
    const { song, version } = button.dataset;
    button.ariaPressed = String(isPlaying(song, version));
  }
}

export function isPlaying(id, version) {
  return loaded?.id === id && playing === version;
}

// Get the version that sounds now, or null
export const getPlaying = () => playing;

// Get the last version that sounded with a song, or null
export const getLastPlayed = (id) => (loaded?.id === id ? lastPlayed : null);

// The user can also use the controls of each player
localPlayer.addEventListener("play", () => {
  // It says it a bit later, and it can be paused again by then
  if (playing === "local" || localPlayer.paused) return;
  pauseSpotify();
  setPlaying("local");
});
localPlayer.addEventListener("pause", () => {
  if (playing === "local") setPlaying(null);
});
localPlayer.addEventListener("error", () => {
  if (playing === "local") setPlaying(null);
  byId("local-title").textContent = `This browser cannot play ${loaded.name}`;
});

showEmpty();
