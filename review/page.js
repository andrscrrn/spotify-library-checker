// Page of the review: the artists, their albums, two players to compare each song with
// the one on Spotify, and a last screen to move to the trash what the user marked. The
// names come from files, so they are always text, never HTML.

const byId = (id) => document.getElementById(id);

function create(tag, properties, ...children) {
  const element = Object.assign(document.createElement(tag), properties);
  element.append(...children);
  return element;
}

async function request(url, options) {
  let response;
  try {
    response = await fetch(url, options);
  } catch {
    throw new Error("The review stopped. Run the command again in the terminal.");
  }
  const body = await response.json();
  if (!response.ok) throw new Error(body.error);
  return body;
}

function formatLength(seconds) {
  if (!seconds) return "?";
  const total = Math.round(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

// Players. Only one of them sounds at a time.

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

function updateSpotify(player, { isPaused, duration, position }) {
  // It says that it plays before it has the song
  if (!loaded?.track || !duration) return;

  // The user changed to the file while it was starting, when it does not obey a pause
  if (isStarting && playing !== "spotify") {
    if (isPaused) isStarting = false;
    else player.pause();
    return;
  }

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

// Put a song in both players. Returns the one of Spotify, if it has the song.
async function load(song) {
  if (loaded?.id !== song.id) {
    loaded = song;
    lastPlayed = null;
    localPlayer.src = `/songs/${song.id}`;
    byId("local-title").textContent = song.name;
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
function unload() {
  localPlayer.pause();
  pauseSpotify();
  loaded = null;
  setPlaying(null);
  localPlayer.removeAttribute("src");
  localPlayer.load();
  byId("local-title").textContent = "Choose a song to listen to it";
  byId("spotify-frame").hidden = true;
  showSpotifyNote("");
}

// Get the moment from which to go on in the other version, that can be shorter
function getMoment(seconds, length) {
  return seconds < length - 2 ? seconds : 0;
}

// Play one of the versions of a song, or pause it. From one to the other it goes on
// from the same moment, to compare them.
async function toggle(song, version) {
  const isLoaded = loaded?.id === song.id;
  if (isLoaded && playing === version) {
    localPlayer.pause();
    pauseSpotify();
    setPlaying(null);
    return;
  }

  const last = isLoaded ? lastPlayed : null;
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
  playing = version;
  if (version) lastPlayed = version;
  for (const button of document.querySelectorAll("button.version")) {
    const { song, version } = button.dataset;
    button.ariaPressed = String(isPlaying(song, version));
  }
}

function isPlaying(id, version) {
  return loaded?.id === id && playing === version;
}

// The user can also use the controls of each player
localPlayer.addEventListener("play", () => {
  if (playing === "local") return;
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

// Albums of an artist

let artists = [];
let current = null; // Artist that is open
let position = -1; // Place of the last album that was opened, among all of them

const getAlbums = () => artists.flatMap(({ albums }) => albums);

const count = (size, name) => `${size} ${name}${size === 1 ? "" : "s"}`;

// An artist can have only songs
const getAlbumName = ({ name }) => name ?? "Songs without an album";

// Get what the user decides about: a whole album, or each one of its songs if Spotify
// lacks others
function getChoices(albums) {
  return albums.flatMap((album) => (album.isComplete ? album : album.songs));
}

// Button to play one of the two versions of a song
function createVersion(song, version, { title, details, seconds, difference = "" }) {
  const length = formatLength(seconds);
  const player = version === "local" ? "your file" : "on Spotify";
  const button = create(
    "button",
    {
      type: "button",
      className: `version ${version}`,
      ariaLabel: `Play ${player}: ${title}, ${details}, ${length}`,
      ariaPressed: String(isPlaying(song.id, version)),
      onclick: () => toggle(song, version),
    },
    create(
      "span",
      {},
      create("b", { textContent: title }),
      create("small", { textContent: details })
    ),
    create(
      "span",
      { className: "length" },
      length,
      create("small", { textContent: difference })
    )
  );
  Object.assign(button.dataset, { song: song.id, version });
  return button;
}

function createSong(song) {
  const { name, artist, seconds, track } = song;
  const yours = createVersion(song, "local", {
    title: name,
    details: artist ?? "The file does not say its artist",
    seconds,
  });
  if (!track) {
    const missing = create(
      "div",
      { className: "version missing" },
      create("span", { textContent: "Not found on Spotify" })
    );
    return create("div", { className: "song" }, yours, missing);
  }

  const album = track.year ? `${track.album} (${track.year})` : track.album;
  const theirs = createVersion(song, "spotify", {
    title: track.title,
    details: `${track.artist} · ${album}`,
    seconds: track.seconds,
    difference: describeDifference(track.seconds - seconds),
  });
  const match = create("div", { className: "match" }, theirs, ...createSave(song));
  return create("div", { className: "song" }, yours, match);
}

function describeDifference(seconds) {
  if (!(Math.abs(seconds) >= 1)) return "";
  return `${Math.abs(seconds).toFixed(1)} s ${seconds > 0 ? "longer" : "shorter"}`;
}

// Button to add a song to the library of the user on Spotify, or to take it out
function createSave({ id, track }) {
  const error = create("p", { className: "error", role: "alert" });
  const button = create("button", { type: "button", onclick: save });

  async function save() {
    const isSaved = !track.isSaved;
    error.textContent = "";
    button.ariaBusy = "true";
    try {
      const { login } = await request(`/songs/${id}`, {
        method: "PUT",
        body: JSON.stringify({ isSaved }),
      });
      // The first time the user has to give permission there, and then it comes back
      if (login) location.assign(login);
      else track.isSaved = isSaved;
    } catch ({ message }) {
      error.textContent = `Not saved. ${message}`;
    }
    update();
  }

  function update() {
    const { isSaved, title } = track;
    button.className = isSaved ? "save saved" : "save";
    button.textContent = isSaved ? "In your library" : "Add to library";
    button.ariaLabel = `${button.textContent}: ${title}`;
    button.title = `${isSaved ? "Take it out of" : "Add it to"} your library on Spotify`;
    button.ariaBusy = "false";
  }

  update();
  return [button, error];
}

async function showSongs(album, section) {
  const { id, isComplete, songs, missing } = album;
  section.replaceChildren(
    create("p", { className: "message", textContent: "Looking on Spotify…" })
  );
  try {
    album.found ??= await request(`/albums/${id}`);
  } catch (error) {
    const retry = create("button", {
      type: "button",
      textContent: "Try again",
      onclick: () => showSongs(album, section),
    });
    section.replaceChildren(
      create("p", { className: "message" }, error.message, retry)
    );
    return;
  }

  section.replaceChildren(
    create(
      "div",
      { className: "columns" },
      create("span", { textContent: "Your file" }),
      create("span", { textContent: "On Spotify" })
    ),
    ...songs.map((song) => {
      const row = createSong(album.found.find(({ id }) => id === song.id));
      if (!isComplete) row.append(createDecision(song, song.name));
      return row;
    })
  );
  if (missing.length > 0) {
    const textContent = `Spotify does not have these, so they stay: ${missing.join(", ")}`;
    section.append(create("p", { className: "message", textContent }));
  }
}

// Buttons to decide about an album or a song
function createDecision(choice, name) {
  const error = create("p", { className: "error", role: "alert" });
  const choices = { keep: "Keep", delete: "Can be deleted" };
  const buttons = Object.entries(choices).map(([decision, textContent]) =>
    create("button", {
      type: "button",
      className: decision,
      textContent,
      ariaPressed: String(choice.decision === decision),
      async onclick() {
        // The same one again undoes it
        const chosen = choice.decision === decision ? null : decision;
        try {
          await request(`/decisions/${choice.id}`, {
            method: "PUT",
            body: JSON.stringify({ decision: chosen }),
          });
        } catch ({ message }) {
          error.textContent = `Not saved. ${message}`;
          return;
        }

        error.textContent = "";
        choice.decision = chosen;
        for (const button of buttons) {
          button.ariaPressed = String(button.className === chosen);
        }
        updateArtists();
      },
    })
  );
  const group = { role: "group", ariaLabel: `Decision about ${name}` };
  return create(
    "div",
    { className: "decision" },
    error,
    create("div", group, ...buttons)
  );
}

function createAlbum(album, isOpen) {
  const { id, isComplete, songs, missing } = album;
  const name = getAlbumName(album);
  const section = create("div", { className: "songs", hidden: true });
  const size = count(songs.length + missing.length, "song");
  const title = create(
    "button",
    { type: "button", ariaExpanded: "false", onclick: toggleSongs },
    name,
    create("small", {
      textContent: isComplete ? size : `${songs.length} of ${size} on Spotify`,
    })
  );
  // The ones that are complete have the buttons instead
  album.status = create("span", { className: "status" });

  function toggleSongs() {
    section.hidden = !section.hidden;
    title.ariaExpanded = String(!section.hidden);
    if (section.hidden) return;
    position = getAlbums().indexOf(album);
    showSongs(album, section);
  }
  if (isOpen) toggleSongs();

  return create(
    "section",
    { className: isComplete ? "album" : "album partial", id: `album-${id}` },
    create(
      "header",
      {},
      create("h3", {}, title),
      isComplete ? createDecision(album, name) : album.status
    ),
    section
  );
}

// Show one of the two parts of the page: an artist, or what goes to the trash
function show(part, hash) {
  for (const id of ["artist", "trash"]) byId(id).hidden = id !== part;
  history.replaceState(null, "", hash);
}

function showArtist(artist, album) {
  current = artist;
  show("artist", `#${encodeURIComponent(artist.name)}`);

  // Looking for the songs takes a while, so do not open many albums at once
  const found = getFound(artist);
  const open = found.length <= 3 ? found : [album];
  position = getAlbums().indexOf(artist.albums[0]) - 1;

  byId("artist").replaceChildren(
    create("h2", { textContent: artist.name }),
    ...artist.albums.map((album) => createAlbum(album, open.includes(album)))
  );
  byId("artist").scrollTop = 0;
  const first = album ?? open[0];
  if (artist.albums.indexOf(first) > 0) byId(`album-${first.id}`).scrollIntoView();
  updateArtists();
  artist.button.scrollIntoView({ block: "nearest" });
}

// What goes to the trash, which is the last step

// The name of an artist never gives this one, because it is encoded
const TRASH_HASH = "#/trash";

// Get what the user marked to delete, each one with its artist and its album
function getMarked() {
  return artists.flatMap((artist) =>
    artist.albums.flatMap((album) =>
      getChoices([album])
        .filter(({ decision }) => decision === "delete")
        .map((choice) => ({ artist, album, choice }))
    )
  );
}

// Say how many there are of each kind, such as "1 album and 3 songs"
function describeSize(choices) {
  const albums = choices.filter(({ songs }) => songs).length;
  const songs = choices.length - albums;
  return [albums > 0 && count(albums, "album"), songs > 0 && count(songs, "song")]
    .filter(Boolean)
    .join(" and ");
}

// An album or a song of the list, which can still change its decision
function createMarked({ artist, album, choice }, error) {
  const isAlbum = choice === album;
  const name = isAlbum ? getAlbumName(album) : choice.name;
  const details = isAlbum
    ? [album.name && "Album", count(album.songs.length, "song")]
    : ["Song", album.name];
  const title = create(
    "button",
    {
      type: "button",
      title: "Listen to it again",
      onclick: () => showArtist(artist, album),
    },
    create("b", { textContent: name }),
    create("small", { textContent: details.filter(Boolean).join(" · ") })
  );
  const row = create("li", {}, title, createDecision(choice, name));
  if (error) {
    const textContent = `Not moved. ${error}`;
    row.append(create("p", { className: "error", textContent }));
  }
  return row;
}

// Show all that the user marked, with what happened if they just moved it
function showMarked(result = "", errors = new Map()) {
  current = null;
  show("trash", TRASH_HASH);
  byId("result").textContent = result;
  byId("marked").replaceChildren(
    ...[...Map.groupBy(getMarked(), ({ artist }) => artist)].map(
      ([{ name }, marked]) =>
        create(
          "section",
          { className: "album" },
          create("h3", { textContent: name }),
          create(
            "ul",
            {},
            ...marked.map((item) => createMarked(item, errors.get(item.choice.id)))
          )
        )
    )
  );
  byId("trash").scrollTop = 0;
  updateArtists();
}

function updateMarked() {
  const size = describeSize(getMarked().map(({ choice }) => choice));
  const left = getChoices(getAlbums()).filter(({ decision }) => !decision);
  byId("finish").disabled = !size;
  byId("move").hidden = !size;
  byId("move").textContent = `Move ${size} to the trash`;
  byId("question").textContent = `Move ${size} to the trash?`;
  byId("summary").textContent = [
    size
      ? 'You marked these as "Can be deleted".'
      : 'Nothing is marked as "Can be deleted".',
    left.length > 0 && `Not decided yet, so they stay: ${describeSize(left)}.`,
  ]
    .filter(Boolean)
    .join(" ");
}

async function moveMarked() {
  const marked = getMarked().map(({ choice }) => choice);
  unload();
  const answer = await request("/trash", {
    method: "POST",
    body: JSON.stringify({ ids: marked.map(({ id }) => id) }),
  });
  setArtists(answer.artists);

  const errors = new Map(answer.failed.map(({ id, error }) => [id, error]));
  const moved = describeSize(marked.filter(({ id }) => !errors.has(id)));
  const others = describeSize(marked.filter(({ id }) => errors.has(id)));
  const result = [
    moved && `Moved ${moved} to the trash.`,
    others && `Could not move ${others}.`,
  ];
  showMarked(result.filter(Boolean).join(" "), errors);
}

byId("finish").addEventListener("click", () => showMarked());
byId("move").addEventListener("click", () => byId("confirmation").showModal());
byId("cancel").addEventListener("click", () => byId("confirmation").close());

// The question stays open while it moves them, because it is too late to cancel
byId("confirmation").addEventListener("cancel", (event) => {
  if (byId("cancel").disabled) event.preventDefault();
});
byId("confirm").addEventListener("click", async () => {
  const buttons = [byId("confirm"), byId("cancel")];
  for (const button of buttons) button.disabled = true;
  byId("confirm").textContent = "Moving…";
  try {
    await moveMarked();
  } catch ({ message }) {
    showMarked(message);
  }
  for (const button of buttons) button.disabled = false;
  byId("confirm").textContent = "Move to the trash";
  byId("confirmation").close();
});

// List of artists

// Without case or accents
function simplify(text) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

// Get the albums of an artist that have what the user looks for
function getFound({ name, albums }) {
  const search = simplify(byId("search").value.trim());
  const has = (text) => simplify(text).includes(search);
  if (has(name)) return albums;
  return albums.filter(
    ({ name, songs }) => has(name ?? "") || songs.some(({ name }) => has(name))
  );
}

function countDecided(albums, decision) {
  const choices = getChoices(albums);
  return choices.filter((choice) => choice.decision === decision).length;
}

function describeStatus(albums) {
  const left = countDecided(albums, null);
  if (left > 0) return `${left} left`;
  if (countDecided(albums, "keep") === 0) return "Delete";
  return countDecided(albums, "delete") === 0 ? "Keep" : "Decided";
}

function createArtist(artist) {
  artist.status = create("span", { className: "status" });
  artist.button = create(
    "button",
    { type: "button", onclick: () => showArtist(artist) },
    create("span", { textContent: artist.name }),
    artist.status
  );
  return create("li", {}, artist.button);
}

function updateArtists() {
  for (const artist of artists) {
    artist.button.parentElement.hidden = getFound(artist).length === 0;
    artist.button.ariaCurrent = artist === current ? "true" : null;
    artist.status.textContent = describeStatus(artist.albums);
  }
  for (const album of current?.albums ?? []) {
    album.status.textContent = describeStatus([album]);
  }
  byId("nothing").hidden =
    artists.length === 0 || artists.some((artist) => getFound(artist).length > 0);
  updateMarked();

  const albums = getAlbums();
  const left = countDecided(albums, null);
  byId("progress").textContent = [
    left > 0
      ? `${left} of ${getChoices(albums).length} to decide`
      : "All decided",
    `${countDecided(albums, "delete")} to delete`,
    `${countDecided(albums, "keep")} to keep`,
  ].join(" · ");
  byId("next").disabled = left === 0;
}

byId("search").addEventListener("input", updateArtists);

byId("next").addEventListener("click", () => {
  byId("search").value = "";
  // After the last one that was opened to the end, and then from the start
  const albums = getAlbums();
  const next = [
    ...albums.slice(position + 1),
    ...albums.slice(0, position + 1),
  ].find((album) => countDecided([album], null) > 0);
  showArtist(
    artists.find(({ albums }) => albums.includes(next)),
    next
  );
});

function setArtists(all) {
  artists = all;
  position = -1;
  byId("artists").replaceChildren(...artists.map(createArtist));
}

try {
  setArtists(await request("/artists"));
  const name = decodeURIComponent(location.hash.slice(1));
  // There are none left after moving all of them
  if (location.hash === TRASH_HASH || artists.length === 0) showMarked();
  else showArtist(artists.find((artist) => artist.name === name) ?? artists[0]);
} catch (error) {
  byId("progress").textContent = error.message;
}
