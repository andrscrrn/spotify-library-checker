import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import {
  credentials,
  failed,
  foundTracks,
  startFakeSpotify,
  withFields,
} from "./helpers/fake-spotify.js";
import { createSandbox } from "./helpers/sandbox.js";
import { getId } from "../lib/library.js";

// Create a sandbox with these songs, whose reports have these folders, and also these
// songs of other ones. There is always another artist, as in any library.
function setUp(t, files, reported, songs) {
  const sandbox = createSandbox(t, { areListsInHome: true });
  sandbox.saveConfig(JSON.stringify(credentials));
  sandbox.addFiles(...files);
  sandbox.saveReports(reported, ["Someone Else"], songs);

  const id = (name) => getId(path.join(sandbox.music, name));
  return {
    ...sandbox,
    id,
    // Their addresses
    album: (name) => `/albums/${id(name)}`,
    song: (name) => `/songs/${id(name)}`,
    // The request that saves the same decision about some albums and songs
    decide: (decision, ...names) => [
      "/decisions",
      { method: "PUT", body: { ids: names.map(id), decision } },
    ],
  };
}

test("opens a page with the albums of each artist", async (t) => {
  const sandbox = setUp(
    t,
    [
      "Radiohead/Kid A/CD 1/Optimistic.mp3",
      "Radiohead/Kid A/CD 2/Idioteque.mp3",
      "Radiohead/Amnesiac/CD 1/2 Knives Out.mp3",
      "Radiohead/Amnesiac/CD 1/3 My Demo.mp3",
      "Radiohead/Amnesiac/CD 1/10 Hunting Bears.mp3",
      "Radiohead/My Mixtape/song.mp3",
      "Muse/Absolution/10 Endlessly.mp3",
      "Muse/Absolution/2 Hysteria.mp3",
      { name: "Muse/Absolution/cover.jpg", content: "" },
      "Muse/Showbiz/Sunburn.mp3",
      "Adele/Hello.mp3",
      "Björk/Demo.mp3",
      "Björk/Isobel.mp3",
      { name: "Oasis/Hits/cover.jpg", content: "" },
    ],
    ["Radiohead/Kid A", "Muse", "Gone", "Adele", "Oasis"],
    [
      "Radiohead/Amnesiac/CD 1/2 Knives Out.mp3",
      "Radiohead/Amnesiac/CD 1/10 Hunting Bears.mp3",
      "Björk/Isobel.mp3",
      "Gone/Some Album/song.mp3",
    ]
  );
  // The check did not see this one, although it did see the rest of the artist
  sandbox.addFiles("Muse/New Album/song.mp3");
  const { url, output, request } = await sandbox.startPage();
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.match(output, new RegExp(`^Your page is open at ${url}$`, "m"));

  const { status, body } = await request("/artists");
  assert.equal(status, 200);
  const describe = (file, name) => ({
    id: getId(path.join(sandbox.music, file)),
    name,
    decision: null,
  });
  const album = (folder, name, files, missing = []) => ({
    ...describe(folder, name),
    artist: folder.split("/")[0],
    isComplete: missing.length === 0,
    songs: files.map((file) => ({
      ...describe(`${folder}/${file}`, path.basename(file)),
      size: 417,
    })),
    missing,
  });
  assert.deepEqual(body, [
    { name: "Adele", albums: [album("Adele", null, ["Hello.mp3"])] },
    {
      name: "Björk",
      albums: [album("Björk", null, ["Isobel.mp3"], ["Demo.mp3"])],
    },
    {
      name: "Muse",
      albums: [
        album("Muse/Absolution", "Absolution", [
          "2 Hysteria.mp3",
          "10 Endlessly.mp3",
        ]),
        album("Muse/Showbiz", "Showbiz", ["Sunburn.mp3"]),
      ],
    },
    { name: "Oasis", albums: [album("Oasis/Hits", "Hits", [])] },
    // Without the album of which Spotify has nothing
    {
      name: "Radiohead",
      albums: [
        album(
          "Radiohead/Amnesiac",
          "Amnesiac",
          ["CD 1/2 Knives Out.mp3", "CD 1/10 Hunting Bears.mp3"],
          ["3 My Demo.mp3"]
        ),
        album("Radiohead/Kid A", "Kid A", [
          "CD 1/Optimistic.mp3",
          "CD 2/Idioteque.mp3",
        ]),
      ],
    },
  ]);

  // Without what the user deletes in the meantime
  for (const file of [
    "Muse/Showbiz",
    "Björk/Isobel.mp3",
    "Radiohead/Amnesiac/CD 1/2 Knives Out.mp3",
  ]) {
    fs.rmSync(path.join(sandbox.music, file), { recursive: true });
  }
  const left = (await request("/artists")).body.map(({ name, albums }) => [
    name,
    ...albums.map(({ name, songs }) => [name, ...songs.map(({ name }) => name)]),
  ]);
  assert.deepEqual(left, [
    ["Adele", [null, "Hello.mp3"]],
    ["Muse", ["Absolution", "2 Hysteria.mp3", "10 Endlessly.mp3"]],
    ["Oasis", ["Hits"]],
    [
      "Radiohead",
      ["Amnesiac", "10 Hunting Bears.mp3"],
      ["Kid A", "Optimistic.mp3", "Idioteque.mp3"],
    ],
  ]);
});

test("only needs the lists of what Spotify has", async (t) => {
  const songs = ["Björk/Post/Isobel.mp3", "Muse/Hysteria.mp3"];
  const sandbox = setUp(t, [...songs, "Muse/Demo.mp3"], [], songs);
  fs.rmSync(path.join(sandbox.lists, "no_matches.txt"));
  const { request } = await sandbox.startPage();
  const artists = (await request("/artists")).body;
  assert.deepEqual(
    artists.map(({ name, albums }) => [name, albums.map(({ name }) => name)]),
    [
      ["Björk", ["Post"]],
      ["Muse", [null]],
    ]
  );
});

test(
  "shows the names as Finder does",
  { skip: process.platform !== "darwin" && "Only macOS stores a slash" },
  async (t) => {
    const accented = "Sigur Rós".normalize("NFD");
    const sandbox = setUp(t, [`${accented}/A:B/C:D.mp3`], [accented]);
    const { request } = await sandbox.startPage();
    const [{ name, albums }] = (await request("/artists")).body;
    assert.equal(name, "Sigur Rós");
    assert.equal(albums[0].name, "A/B");
    assert.equal(albums[0].songs[0].name, "C/D.mp3");
  }
);

test("shows the song that Spotify has for each file", async (t) => {
  const sandbox = setUp(
    t,
    [
      { name: "Muse/Absolution/01 Hysteria.mp3", artist: "Muse", seconds: 201 },
      "Muse/Absolution/02 Endlessly.mp3",
      { name: "Muse/Absolution/03 Damaged.mp3", content: "damaged" },
      "Adele/Hello.mp3",
    ],
    ["Muse", "Adele"]
  );
  const absolution = { name: "Absolution", release_date: "2003-09-15" };
  const spotify = await startFakeSpotify(t, {
    "Muse - Hysteria": [
      withFields({ album: absolution }, foundTracks("Muse - Hysteria")),
    ],
    "Muse - Endlessly": [foundTracks("Someone, Muse - Endlessly")],
    // Spotify does not have it anymore
    "Muse - Damaged": [foundTracks()],
  });
  const { album } = sandbox;
  const { request } = await sandbox.startPage({ spotify });
  // It does not ask for anything until the user opens an album
  await request("/artists");
  assert.deepEqual(spotify.tracks, []);

  const { status, body } = await request(album("Muse/Absolution"));
  assert.equal(status, 200);
  // The same ones that the check found, without any search
  const tracks = [["Muse - Hysteria", "Muse - Endlessly", "Muse - Damaged"]];
  assert.deepEqual(spotify.tracks, tracks);
  assert.deepEqual(spotify.searches, []);
  const seconds = body.map((song) => song.seconds && Math.round(song.seconds));
  assert.deepEqual(seconds, [201, 200, undefined]);
  assert.deepEqual(
    body.map(({ id }) => `/songs/${id}`),
    ["01 Hysteria.mp3", "02 Endlessly.mp3", "03 Damaged.mp3"].map((name) =>
      sandbox.song(`Muse/Absolution/${name}`)
    )
  );
  assert.deepEqual(
    body.map(({ id, seconds, ...song }) => song),
    [
      {
        name: "01 Hysteria.mp3",
        artist: "Muse",
        track: {
          uri: `spotify:track:${encodeURIComponent("Muse - Hysteria")}`,
          title: "Hysteria",
          artist: "Muse",
          album: "Absolution",
          year: "2003",
          seconds: 200,
          isSaved: false,
        },
      },
      {
        name: "02 Endlessly.mp3",
        track: {
          uri: `spotify:track:${encodeURIComponent("Someone, Muse - Endlessly")}`,
          title: "Endlessly",
          artist: "Someone, Muse",
          album: "Some Album",
          year: "2001",
          seconds: 200,
          isSaved: false,
        },
      },
      { name: "03 Damaged.mp3", track: null },
    ]
  );

  // It does it only once
  assert.deepEqual((await request(album("Muse/Absolution"))).body, body);
  assert.deepEqual(spotify.tracks, tracks);

  // An artist without albums
  const [hello] = (await request(album("Adele"))).body;
  assert.equal(hello.track.title, "Hello");
});

test("asks for an album again if Spotify failed", async (t) => {
  // The report has no other folder to know which one is the artist
  const songs = ["Muse/Absolution/Hysteria.mp3"];
  const sandbox = setUp(t, songs, ["Muse/Absolution"]);
  const spotify = await startFakeSpotify(t, {
    tracks: [failed(400, "Something went wrong")],
  });
  const { request } = await sandbox.startPage({ spotify });

  const album = sandbox.album("Muse/Absolution");
  const error = await request(album);
  assert.equal(error.status, 502);
  assert.match(error.body.error, /Something went wrong/);

  const { status, body } = await request(album);
  assert.equal(status, 200);
  assert.equal(body[0].track.title, "Hysteria");
});

test("plays the songs from any moment, and no other file", async (t) => {
  const content = "0123456789";
  const sandbox = setUp(
    t,
    [
      { name: "Muse/Absolution/1.mp3", content },
      { name: "Muse/Absolution/2.M4A", content },
      { name: "Muse/Absolution/3.wma", content },
    ],
    ["Muse"]
  );
  const { request } = await sandbox.startPage();
  const [first, ...others] = ["1.mp3", "2.M4A", "3.wma"].map((name) =>
    sandbox.song(`Muse/Absolution/${name}`)
  );

  for (const [range, status, body, contentRange] of [
    [undefined, 200, content, undefined],
    ["bytes=0-", 206, content, "bytes 0-9/10"],
    ["bytes=3-", 206, "3456789", "bytes 3-9/10"],
    ["bytes=3-5", 206, "345", "bytes 3-5/10"],
    ["bytes=3-99", 206, "3456789", "bytes 3-9/10"],
    ["bytes=-4", 206, "6789", "bytes 6-9/10"],
    ["bytes=-99", 206, content, "bytes 0-9/10"],
    ["something else", 200, content, undefined],
  ]) {
    const answer = await request(first, {
      headers: range && { Range: range },
    });
    assert.equal(answer.status, status, range);
    assert.equal(answer.body.toString(), body, range);
    assert.equal(answer.headers["content-range"], contentRange, range);
    assert.equal(answer.headers["content-length"], String(body.length), range);
    assert.equal(answer.headers["accept-ranges"], "bytes");
    // Another website cannot play it
    assert.equal(answer.headers["cross-origin-resource-policy"], "same-origin");
  }
  const late = await request(first, { headers: { Range: "bytes=10-" } });
  assert.equal(late.status, 416);

  const types = [];
  for (const song of [first, ...others]) {
    types.push((await request(song)).headers["content-type"]);
  }
  assert.deepEqual(types, ["audio/mpeg", "audio/mp4", "application/octet-stream"]);

  for (const target of [
    // They exist, but they are not in the library
    sandbox.song("../spotify_matches.txt"),
    sandbox.album(".."),
    `${first}/`,
    "/songs/0",
    "/songs/..%2f..%2fspotify_matches.txt",
    "/../package.json",
    "/package.json",
    "/index.html",
    "/page/page.js",
    "/lib/page.js",
    "/albums/0",
  ]) {
    assert.equal((await request(target)).status, 404, target);
  }

  fs.rmSync(path.join(sandbox.music, "Muse", "Absolution", "1.mp3"));
  assert.equal((await request(first)).status, 404);
});

test("saves what the user decides about each album", async (t) => {
  const sandbox = setUp(
    t,
    ["Muse/Absolution/a.mp3", "Muse/Showbiz/b.mp3", "Radiohead/Kid A/c.mp3"],
    ["Muse", "Radiohead"]
  );
  const line = (folder, decision) =>
    `${path.join(sandbox.music, folder)}\t${decision}`;
  const readDecided = () => sandbox.readReport("review.txt").trimEnd().split("\n");
  const { request, stop } = await sandbox.startPage();
  const decide = (...args) => request(...sandbox.decide(...args));

  // Several at the same time, in any order
  const answers = await Promise.all([
    decide("delete", "Muse/Absolution"),
    decide("delete", "Muse/Showbiz"),
    decide("keep", "Radiohead/Kid A"),
  ]);
  assert.deepEqual(
    answers.map(({ status }) => status),
    [200, 200, 200]
  );
  assert.deepEqual(readDecided().sort(), [
    line("Muse/Absolution", "delete"),
    line("Muse/Showbiz", "delete"),
    line("Radiohead/Kid A", "keep"),
  ]);

  // The user can change it, or undo it
  await decide("keep", "Muse/Absolution", "Muse/Showbiz");
  await decide(null, "Muse/Showbiz");
  const saved = [line("Muse/Absolution", "keep"), line("Radiohead/Kid A", "keep")];
  assert.deepEqual(readDecided().sort(), saved);

  for (const [status, ...args] of [
    [400, "burn", "Muse/Absolution"],
    [400, undefined, "Muse/Absolution"],
    [400, "delete"],
    [404, "delete", "Muse"],
    [404, "delete", "Muse/Absolution/a.mp3"],
    // All of them or none
    [404, "delete", "Muse/Absolution", "Muse"],
  ]) {
    assert.equal((await decide(...args)).status, status, args.join());
  }
  const body = { ids: sandbox.id("Muse/Absolution"), decision: "delete" };
  assert.equal((await request("/decisions", { method: "PUT", body })).status, 400);
  assert.deepEqual(readDecided().sort(), saved);

  // And go on another day. Only the exact words count.
  await stop();
  fs.appendFileSync(
    path.join(sandbox.lists, "review.txt"),
    `${line("Muse/Showbiz", "Delete")}\n`
  );
  const again = await sandbox.startPage();
  const artists = (await again.request("/artists")).body;
  assert.deepEqual(
    artists.flatMap(({ albums }) => albums.map(({ decision }) => decision)),
    ["keep", null, "keep"]
  );

  // It changes nothing else
  assert.deepEqual(fs.readdirSync(sandbox.trash), []);
  assert.deepEqual(fs.readdirSync(sandbox.cwd), []);
  assert.deepEqual(fs.readdirSync(sandbox.lists).sort(), [
    "config.json",
    "no_matches.txt",
    "review.txt",
    "song_matches.txt",
    "spotify_matches.txt",
  ]);
  for (const album of ["Muse/Absolution", "Muse/Showbiz", "Radiohead/Kid A"]) {
    assert.equal(fs.readdirSync(path.join(sandbox.music, album)).length, 1);
  }
});

test("saves what the user decides about each song if Spotify lacks others", async (t) => {
  const found = ["Muse/Absolution/a.mp3", "Muse/Absolution/b.mp3"];
  const files = [...found, "Muse/Absolution/Demo.mp3", "Muse/Showbiz/c.mp3"];
  const sandbox = setUp(t, files, ["Muse/Showbiz"], found);
  // The check did not compare this one, although it is in a complete album
  sandbox.addFiles("Muse/Showbiz/New.mp3");

  const { request, stop } = await sandbox.startPage();
  const decide = async (...args) => (await request(...sandbox.decide(...args))).status;
  assert.equal(await decide("delete", ...found), 200);
  assert.equal(await decide("keep", found[1]), 200);
  assert.equal(await decide("delete", "Muse/Showbiz/c.mp3"), 200);
  assert.equal(await decide(null, "Muse/Showbiz/c.mp3"), 200);

  // Neither the whole album nor what Spotify lacks
  for (const file of [
    "Muse/Absolution",
    "Muse/Absolution/Demo.mp3",
    "Muse/Showbiz",
    "Muse/Showbiz/New.mp3",
  ]) {
    assert.equal(await decide("delete", file), 404, file);
  }
  assert.equal(
    sandbox.readReport("review.txt"),
    `${path.join(sandbox.music, found[0])}\tdelete\n` +
      `${path.join(sandbox.music, found[1])}\tkeep\n`
  );

  await stop();
  const again = await sandbox.startPage();
  const [{ albums }] = (await again.request("/artists")).body;
  assert.deepEqual(
    albums.map(({ name, isComplete, songs, missing }) => [
      name,
      isComplete,
      songs.map(({ name, decision }) => [name, decision]),
      missing,
    ]),
    [
      ["Absolution", false, [["a.mp3", "delete"], ["b.mp3", "keep"]], ["Demo.mp3"]],
      ["Showbiz", false, [["c.mp3", null]], ["New.mp3"]],
    ]
  );
});

test("does not bring back an old decision when an album changes", async (t) => {
  const [song, other] = ["a", "b"].map((name) => `Muse/Absolution/${name}.mp3`);
  const { saveReports, startPage, decide } = setUp(t, [song, other], ["Muse"]);
  const { request } = await startPage();
  // What another check can find: all the songs of the album, or only one
  const findAll = () => saveReports(["Muse"], ["Someone Else"]);
  const findSome = () => saveReports([], ["Muse", "Someone Else"], [song]);
  const getDecision = async () => {
    const [{ albums }] = (await request("/artists")).body;
    const [{ isComplete, decision, songs }] = albums;
    return isComplete ? decision : songs[0].decision;
  };

  await request(...decide("delete", "Muse/Absolution"));
  findSome();
  // Nobody decided about this song
  assert.equal(await getDecision(), null);
  await request(...decide("keep", song));
  findAll();
  // And it would take the song that the user keeps
  assert.equal(await getDecision(), null);

  // The other way around
  findSome();
  assert.equal(await getDecision(), "keep");
  await request(...decide("delete", song));
  findAll();
  assert.equal(await getDecision(), null);
  await request(...decide("keep", "Muse/Absolution"));
  findSome();
  assert.equal(await getDecision(), null);
});

test("does not repeat the songs without an album", async (t) => {
  const files = ["Adele/Hello.mp3", "Muse/Absolution/a.mp3"];
  const sandbox = setUp(t, files, ["Adele", "Muse"]);
  const { request } = await sandbox.startPage();
  const getAdele = async () => {
    const [{ name, albums }] = (await request("/artists")).body;
    assert.equal(name, "Adele");
    return albums.map(({ name, isComplete, songs }) => [
      name,
      isComplete,
      ...songs.map(({ name }) => name),
    ]);
  };

  // The user can start to put them in albums after the check
  fs.mkdirSync(path.join(sandbox.music, "Adele", "25"));
  assert.deepEqual(await getAdele(), [[null, true, "Hello.mp3"]]);
  sandbox.addFiles("Adele/25/River Lea.mp3");
  assert.deepEqual(await getAdele(), [[null, false, "Hello.mp3"]]);
});

test("does not offer the songs that are links to nothing", async (t) => {
  const { root, music, ...sandbox } = setUp(
    t,
    ["Muse/Absolution/a.mp3", "Muse/Absolution/Demo.mp3", "Other/Drive/b.mp3"],
    [],
    ["Muse/Absolution/a.mp3", "Muse/Absolution/b.mp3"]
  );
  const drive = path.join(root, "drive");
  fs.renameSync(path.join(music, "Other"), drive);
  const album = path.join(music, "Muse", "Absolution");
  fs.symlinkSync(path.join(drive, "Drive", "b.mp3"), path.join(album, "b.mp3"));
  const { request } = await sandbox.startPage();
  const read = async () => {
    const artists = (await request("/artists")).body;
    const albums = artists.flatMap(({ albums }) => albums);
    const { lastCheck } = (await request("/state")).body;
    const { summary, hasAlbums, undecided } = lastCheck;
    assert.equal(hasAlbums, albums.length > 0);
    return [summary, undecided, ...albums.map(({ songs }) => songs.map(({ name }) => name))];
  };
  const some = "Spotify has some of the songs of 1 album.";
  assert.deepEqual(await read(), [some, 2, ["a.mp3", "b.mp3"]]);

  // The drive is not connected
  fs.renameSync(drive, `${drive} 2`);
  assert.deepEqual(await read(), [some, 1, ["a.mp3"]]);
  fs.rmSync(path.join(album, "a.mp3"));
  assert.deepEqual(await read(), ["The songs that Spotify has are not there anymore.", 0]);
});

test("goes on if there are no lists for what the page asks", async (t) => {
  const { lists, saveReports, startPage, ...sandbox } = setUp(
    t,
    ["Muse/Absolution/a.mp3"],
    ["Muse"]
  );
  fs.rmSync(path.join(lists, "spotify_matches.txt"));
  const { request } = await startPage();
  const decide = sandbox.decide("delete", "Muse/Absolution");
  for (const [target, options] of [
    decide,
    [sandbox.album("Muse/Absolution")],
    [sandbox.song("Muse/Absolution/a.mp3")],
    ["/trash", { method: "POST", body: { ids: [sandbox.id("Muse/Absolution")] } }],
  ]) {
    const { status, body } = await request(target, options);
    assert.equal(status, 409, target);
    assert.equal(body.error, "Check your music first.");
  }

  saveReports(["Muse"]);
  assert.equal((await request(...decide)).status, 200);
});

test(
  "leaves out the folders that it cannot read",
  {
    skip:
      (process.platform === "win32" || process.getuid() === 0) &&
      "Permissions do not stop this user",
  },
  async (t) => {
    const albums = ["Muse/Absolution", "Muse/Private", "Queen/Jazz", "Radiohead/Kid A"];
    const songs = albums.map((album) => `${album}/song.mp3`);
    const sandbox = setUp(t, songs, ["Muse", "Queen", "Radiohead"]);
    const { request } = await sandbox.startPage();
    const locked = ["Muse/Private", "Queen"].map((name) =>
      path.join(sandbox.music, name)
    );
    for (const folder of locked) fs.chmodSync(folder, 0o000);
    try {
      const { body: artists } = await request("/artists");
      assert.deepEqual(
        artists.map(({ name, albums }) => [name, ...albums.map(({ name }) => name)]),
        [
          ["Muse", "Absolution"],
          ["Radiohead", "Kid A"],
        ]
      );
      const { lastCheck } = (await request("/state")).body;
      assert.equal(lastCheck.summary, "Spotify has all the songs of 2 albums.");
      assert.deepEqual((await request("/missing")).body, []);
      const [{ folder, artists: size }] = (await request("/folders")).body;
      assert.deepEqual([folder, size], [sandbox.music, 3]);

      // And they stay, although the rest of the artist goes
      await request(...sandbox.decide("delete", "Muse/Absolution"));
      const body = { ids: [sandbox.id("Muse/Absolution")] };
      const moved = await request("/trash", { method: "POST", body });
      assert.deepEqual(moved.body.failed, []);
    } finally {
      for (const folder of locked) fs.chmodSync(folder, 0o700);
    }
    assert.deepEqual(fs.readdirSync(sandbox.trash), ["Absolution"]);
    for (const song of ["Muse/Private/song.mp3", "Queen/Jazz/song.mp3"]) {
      assert.ok(fs.existsSync(path.join(sandbox.music, song)), song);
    }
  }
);

// Start a review in which the user decides this about each album and each song. Use
// `move` to do the same as the last screen of the page.
async function setUpMarked(t, files, reported, songs, decisions) {
  const sandbox = setUp(t, files, reported, songs);
  const review = await sandbox.startPage();

  async function decide(decision, ...files) {
    const { status } = await review.request(...sandbox.decide(decision, ...files));
    assert.equal(status, 200, files.join());
  }
  for (const [file, decision] of Object.entries(decisions)) {
    await decide(decision, file);
  }

  const list = (folder) =>
    fs
      .readdirSync(folder, { recursive: true })
      .filter((name) => name.endsWith(".mp3"))
      .map((name) => name.replaceAll(path.sep, "/"))
      .sort();
  return {
    ...sandbox,
    review,
    decide,
    move: (...files) =>
      review.request("/trash", {
        method: "POST",
        body: { ids: files.map(sandbox.id) },
      }),
    listMusic: () => list(sandbox.music),
    listTrash: () => list(sandbox.trash),
    readDecided: () =>
      sandbox
        .readReport("review.txt")
        .replaceAll(sandbox.music + path.sep, "")
        .replaceAll(path.sep, "/"),
  };
}

test("moves to the trash what the user marked", async (t) => {
  const post = ["a", "b", "c", "Demo"].map((name) => `Björk/Post/${name}.mp3`);
  const { review, move, listMusic, listTrash, readDecided, music } =
    await setUpMarked(
      t,
      [
        "Muse/Absolution/song.mp3",
        "Muse/Showbiz/song.mp3",
        "Radiohead/Kid A/song.mp3",
        "Radiohead/OK Computer/song.mp3",
        ...post,
      ],
      ["Muse", "Radiohead"],
      post.slice(0, 3),
      {
        "Muse/Absolution": "delete",
        "Muse/Showbiz": "delete",
        "Radiohead/Kid A": "delete",
        "Radiohead/OK Computer": "keep",
        [post[0]]: "delete",
        [post[1]]: "keep",
      }
    );

  const marked = ["Muse/Absolution", "Muse/Showbiz", "Radiohead/Kid A", post[0]];
  const { status, body } = await move(...marked);
  assert.equal(status, 200);
  assert.deepEqual(body.failed, []);

  // The folder of an artist goes too if nothing else is left in it
  assert.deepEqual(listTrash(), [
    "Kid A/song.mp3",
    "Muse/Absolution/song.mp3",
    "Muse/Showbiz/song.mp3",
    "a.mp3",
  ]);
  assert.deepEqual(fs.readdirSync(music).sort(), ["Björk", "Radiohead"]);
  const others = ["Demo", "b", "c"].map((name) => `Björk/Post/${name}.mp3`);
  assert.deepEqual(listMusic(), [...others, "Radiohead/OK Computer/song.mp3"]);
  assert.equal(
    readDecided(),
    `Radiohead/OK Computer\tkeep\n${post[1]}\tkeep\n`
  );
  for (const file of ["Muse", "Radiohead/Kid A", post[0]]) {
    const line = `✓ Moved to the trash: ${path.join(music, file)}\n`;
    assert.ok(review.output.includes(line), file);
  }

  // It answers with what is left, as when the page opens
  assert.deepEqual(body.artists, (await review.request("/artists")).body);
  assert.deepEqual(
    body.artists.map(({ name, albums }) => [
      name,
      ...albums.map(({ name, songs }) => [name, songs.length]),
    ]),
    [
      ["Björk", ["Post", 2]],
      ["Radiohead", ["OK Computer", 1]],
    ]
  );
});

test("goes on after moving everything to the trash", async (t) => {
  const { review, move, listMusic } = await setUpMarked(
    t,
    ["Muse/Absolution/song.mp3"],
    ["Muse"],
    [],
    { "Muse/Absolution": "delete" }
  );
  const { status, body } = await move("Muse/Absolution");
  assert.equal(status, 200);
  assert.deepEqual(body, { failed: [], artists: [] });
  assert.deepEqual(listMusic(), []);
  assert.deepEqual((await review.request("/artists")).body, []);
});

test("only moves what the user marked and saw in the page", async (t) => {
  const albums = ["Muse/Absolution", "Muse/Showbiz", "Muse/Drones", "Muse/Origin"];
  const { review, id, decide, move, listMusic, listTrash, readDecided, lists } =
    await setUpMarked(
      t,
      albums.map((album) => `${album}/song.mp3`),
      ["Muse"],
      [],
      {
        "Muse/Absolution": "delete",
        "Muse/Showbiz": "keep",
        "Muse/Origin": "delete",
      }
    );
  const saved = readDecided();

  for (const [body, status] of [
    [undefined, 400],
    [{}, 400],
    [{ ids: [] }, 400],
    [{ ids: id("Muse/Absolution") }, 400],
    [{ ids: [id("Muse/Absolution"), "0"] }, 404],
    // The whole artist, or a song of a complete album
    [{ ids: [id("Muse")] }, 404],
    [{ ids: [id("Muse/Absolution/song.mp3")] }, 404],
    [{ ids: [id("Muse/Absolution"), id("Muse/Showbiz")] }, 409],
    [{ ids: [id("Muse/Absolution"), id("Muse/Drones")] }, 409],
  ]) {
    const answer = await review.request("/trash", { method: "POST", body });
    assert.equal(answer.status, status, JSON.stringify(body));
    assert.ok(answer.body.error);
  }
  assert.equal((await review.request("/trash")).status, 404);
  assert.equal(listMusic().length, 4);
  assert.equal(readDecided(), saved);

  // The user marked another one in the meantime, in another tab
  const { status, body } = await move("Muse/Absolution");
  assert.equal(status, 200);
  assert.deepEqual(body.failed, []);
  assert.deepEqual(listTrash(), ["Absolution/song.mp3"]);
  assert.equal(readDecided(), "Muse/Showbiz\tkeep\nMuse/Origin\tdelete\n");

  // Or changed their mind
  await decide(null, "Muse/Origin");
  assert.equal((await move("Muse/Origin")).status, 409);
  fs.rmSync(path.join(lists, "review.txt"));
  const { status: late, body: answer } = await move("Muse/Origin");
  assert.equal(late, 409);
  assert.match(answer.error, /^Nothing was moved/);
  assert.equal(listMusic().length, 3);
});

test("moves each album only once if the user asks twice", async (t) => {
  const { move, listTrash } = await setUpMarked(
    t,
    ["Muse/Absolution/song.mp3", "Muse/Showbiz/song.mp3"],
    ["Muse"],
    [],
    { "Muse/Absolution": "delete" }
  );
  const answers = await Promise.all([
    move("Muse/Absolution"),
    move("Muse/Absolution"),
  ]);
  // Any of them can be the first one
  assert.deepEqual(answers.map(({ status }) => status).sort(), [200, 409]);
  assert.deepEqual(listTrash(), ["Absolution/song.mp3"]);
});

test("does not move an album that changed while the page was open", async (t) => {
  const post = ["a", "b", "Demo"].map((name) => `Björk/Post/${name}.mp3`);
  const { id, move, listMusic, listTrash, readDecided, addFiles, music } =
    await setUpMarked(
      t,
      ["Muse/Absolution/song.mp3", "Muse/Showbiz/song.mp3", ...post],
      ["Muse"],
      post.slice(0, 2),
      {
        "Muse/Absolution": "delete",
        "Muse/Showbiz": "delete",
        [post[0]]: "delete",
        [post[1]]: "delete",
      }
    );
  // A song that the check did not see, and another one that is not there anymore
  addFiles("Muse/Absolution/New.mp3");
  fs.rmSync(path.join(music, post[0]));

  const { status, body } = await move(
    "Muse/Absolution",
    "Muse/Showbiz",
    post[0],
    post[1]
  );
  assert.equal(status, 200);
  assert.deepEqual(
    body.failed.map((failed) => failed.id),
    [id("Muse/Absolution"), id(post[0])]
  );
  for (const { error } of body.failed) {
    assert.match(error, /^It has changed since you decided/);
  }
  assert.deepEqual(listTrash(), ["Showbiz/song.mp3", "b.mp3"]);
  assert.deepEqual(listMusic(), [
    "Björk/Post/Demo.mp3",
    "Muse/Absolution/New.mp3",
    "Muse/Absolution/song.mp3",
  ]);
  assert.equal(readDecided(), `Muse/Absolution\tdelete\n${post[0]}\tdelete\n`);
});

test("says what could not be moved, and moves the rest", async (t) => {
  const post = ["a", "b", "Demo"].map((name) => `Björk/Post/${name}.mp3`);
  const { review, id, move, listMusic, readDecided, trash } = await setUpMarked(
    t,
    ["Muse/Absolution/song.mp3", "Muse/Showbiz/song.mp3", "Adele/19/song.mp3", ...post],
    ["Muse", "Adele"],
    post.slice(0, 2),
    {
      "Muse/Absolution": "delete",
      "Muse/Showbiz": "delete",
      "Adele/19": "delete",
      [post[0]]: "delete",
      [post[1]]: "delete",
    }
  );
  // The fake trash cannot put anything in the place of a folder that is not empty
  for (const name of ["Muse", "a.mp3"]) {
    fs.mkdirSync(path.join(trash, name, "Something"), { recursive: true });
  }

  const { status, body } = await move(
    "Muse/Absolution",
    "Muse/Showbiz",
    "Adele/19",
    ...post.slice(0, 2)
  );
  assert.equal(status, 200);
  // Both albums, because they go together in the folder of the artist
  const failed = ["Muse/Absolution", "Muse/Showbiz", post[0]];
  assert.deepEqual(
    body.failed.map(({ id }) => id),
    failed.map(id)
  );
  for (const { error } of body.failed) assert.ok(error);
  assert.match(review.output, /✗ Error moving .*Muse:/);

  assert.deepEqual(listMusic(), [
    post[2],
    post[0],
    "Muse/Absolution/song.mp3",
    "Muse/Showbiz/song.mp3",
  ]);
  // They are still marked, to try again
  assert.equal(readDecided(), failed.map((file) => `${file}\tdelete\n`).join(""));
  assert.deepEqual(
    body.artists.map(({ name }) => name),
    ["Björk", "Muse"]
  );
});

test("does not mix up the albums of a page from another day", async (t) => {
  const songs = ["Muse/Absolution/a.mp3", "Muse/Showbiz/b.mp3"];
  const sandbox = setUp(t, songs, ["Muse"]);
  const before = await sandbox.startPage();
  const [{ albums }] = (await before.request("/artists")).body;
  await before.stop();

  fs.rmSync(path.join(sandbox.music, "Muse", "Absolution"), { recursive: true });
  const { request } = await sandbox.startPage();
  const answers = [];
  for (const { id } of albums) {
    const body = { ids: [id], decision: "delete" };
    answers.push(await request("/decisions", { method: "PUT", body }));
  }
  assert.deepEqual(
    answers.map(({ status }) => status),
    [404, 200]
  );
  assert.match(answers[0].body.error, /Reload this page/);
  assert.equal(
    sandbox.readReport("review.txt"),
    `${path.join(sandbox.music, "Muse", "Showbiz")}\tdelete\n`
  );
});

// Start a review of an album with two songs, which Spotify has, for someone who has not
// given permission to use their library there
async function setUpLibrary(t) {
  const files = ["Björk/Post/1 Isobel.mp3", "Björk/Post/2 Hyperballad.mp3"];
  const sandbox = setUp(t, files, ["Björk"]);
  const spotify = await startFakeSpotify(t);
  const { library } = spotify.user;
  const sessionFile = path.join(sandbox.configFile, "..", "session.json");

  async function start() {
    const review = await sandbox.startPage({ spotify });
    return {
      ...review,

      save(file, isSaved) {
        const song = sandbox.song(file);
        return review.request(song, { method: "PUT", body: { isSaved } });
      },

      async getSaved() {
        const album = sandbox.album("Björk/Post");
        const { status, body } = await review.request(album);
        assert.equal(status, 200);
        return body.map(({ track }) => track.isSaved);
      },

      // Go to the address where Spotify sends the user, and get where that leads
      async goBack(address) {
        assert.ok(address.startsWith(`${review.url}/callback?`), address);
        const target = address.slice(review.url.length);
        const { status, headers } = await review.request(target);
        assert.equal(status, 303);
        return headers.location;
      },
    };
  }

  return { sandbox, files, spotify, library, sessionFile, start };
}

test("adds songs to the library of the user on Spotify", async (t) => {
  const { sandbox, files, spotify, library, sessionFile, start } =
    await setUpLibrary(t);
  const [isobel, hyperballad] = files;
  const getUri = (title) =>
    `spotify:track:${encodeURIComponent(`Björk - ${title}`)}`;
  const { url, save, getSaved, goBack, stop } = await start();
  assert.deepEqual(await getSaved(), [false, false]);

  // The user has to give permission first
  const { status, body } = await save(hyperballad, true);
  assert.equal(status, 200);
  const { origin, pathname, searchParams } = new URL(body.login);
  assert.equal(origin + pathname, "https://accounts.spotify.com/authorize");
  const { state, code_challenge, ...rest } = Object.fromEntries(searchParams);
  assert.deepEqual(rest, {
    client_id: credentials.clientId,
    response_type: "code",
    redirect_uri: `${url}/callback`,
    scope: "user-library-read user-library-modify",
    code_challenge_method: "S256",
  });
  assert.equal(library.size, 0);

  // And then it goes on with the same song
  assert.equal(await goBack(spotify.user.allow(body.login)), "/#Bj%C3%B6rk");
  assert.deepEqual([...library], [getUri("Hyperballad")]);
  assert.deepEqual(await getSaved(), [false, true]);

  // It does not ask again, and the user can take a song out
  assert.deepEqual((await save(isobel, true)).body, {});
  assert.deepEqual(await getSaved(), [true, true]);
  assert.deepEqual((await save(hyperballad, false)).body, {});
  assert.deepEqual([...library], [getUri("Isobel")]);
  assert.deepEqual(await getSaved(), [true, false]);

  // Not even on another day
  await stop();
  const again = await start();
  assert.deepEqual(await again.getSaved(), [true, false]);
  assert.deepEqual((await again.save(hyperballad, true)).body, {});
  assert.equal(library.size, 2);

  if (process.platform !== "win32") {
    assert.equal(fs.statSync(sessionFile).mode & 0o777, 0o600);
  }
  assert.deepEqual(
    JSON.parse(fs.readFileSync(sandbox.configFile, "utf-8")),
    credentials
  );
  // This is not a decision about the album
  assert.equal(fs.existsSync(path.join(sandbox.lists, "review.txt")), false);
});

test("changes nothing if the user does not give permission", async (t) => {
  const { files, spotify, library, sessionFile, start } = await setUpLibrary(t);
  const { url, save, getSaved, goBack } = await start();
  const { login } = (await save(files[0], true)).body;
  const { searchParams } = new URL(login);
  const refused = new URLSearchParams({
    error: "access_denied",
    state: searchParams.get("state"),
  });
  assert.equal(await goBack(`${url}/callback?${refused}`), "/#Bj%C3%B6rk");

  // Each login works only once, and another website cannot start one
  const allowed = spotify.user.allow(login);
  assert.equal(await goBack(allowed), "/");
  assert.equal(await goBack(allowed.replace(/state=[^&]+/, "state=x")), "/");
  assert.equal(await goBack(allowed.replace(/&state=.+/, "")), "/");

  assert.equal(library.size, 0);
  assert.equal(fs.existsSync(sessionFile), false);
  assert.deepEqual(await getSaved(), [false, false]);
  assert.ok((await save(files[0], true)).body.login);
});

test("asks for permission again when it ends", async (t) => {
  const { files, spotify, library, sessionFile, start } = await setUpLibrary(t);
  const [isobel, hyperballad] = files;
  const { save, getSaved, goBack, stop } = await start();
  await goBack(spotify.user.allow((await save(isobel, true)).body.login));

  // The user takes it back while the page is open
  spotify.user.forbid();
  assert.deepEqual(await getSaved(), [false, false]);
  const { login } = (await save(hyperballad, true)).body;
  await goBack(spotify.user.allow(login));
  assert.equal(library.size, 2);
  const { clientId, refreshToken } = JSON.parse(fs.readFileSync(sessionFile));
  await stop();

  // Or it is for another app, although Spotify would accept it
  const session = JSON.stringify({ clientId: "other-id", refreshToken });
  fs.writeFileSync(sessionFile, session);
  const again = await start();
  assert.deepEqual(await again.getSaved(), [false, false]);
  assert.ok((await again.save(hyperballad, true)).body.login);
  assert.equal(fs.readFileSync(sessionFile, "utf-8"), session);
  assert.equal(clientId, credentials.clientId);
});

test("says why it cannot add a song", async (t) => {
  const songs = ["Muse/Absolution/Hysteria.mp3", "Muse/Absolution/Demo.mp3"];
  const sandbox = setUp(t, songs, ["Muse"]);
  // Spotify does not have this one anymore
  const spotify = await startFakeSpotify(t, { "Muse - Demo": [foundTracks()] });
  const { request } = await sandbox.startPage({ spotify });

  for (const [file, body, status, error] of [
    ["Demo.mp3", { isSaved: true }, 404, /Spotify does not have this song/],
    ["Hysteria.mp3", { isSaved: "true" }, 400, /Say if/],
    ["Hysteria.mp3", undefined, 400, /Say if/],
    ["Gone.mp3", { isSaved: true }, 404, /Reload this page/],
  ]) {
    const song = sandbox.song(`Muse/Absolution/${file}`);
    const answer = await request(song, { method: "PUT", body });
    assert.equal(answer.status, status, file);
    assert.match(answer.body.error, error);
  }
});

test("does not answer to other websites", async (t) => {
  const sandbox = setUp(t, ["Muse/Absolution/a.mp3"], ["Muse"]);
  const spotify = await startFakeSpotify(t);
  const { url, request } = await sandbox.startPage({ spotify });
  const { host, port } = new URL(url);
  const song = sandbox.song("Muse/Absolution/a.mp3");
  const ids = [sandbox.id("Muse/Absolution")];
  const decision = { ids, decision: "delete" };

  for (const [headers, status] of [
    [{ Host: host }, 200],
    [{ Host: host, Origin: url }, 200],
    [{ Host: "example.com" }, 403],
    [{ Host: `example.com:${port}` }, 403],
    [{ Host: host, Origin: "https://example.com" }, 403],
    [{ Host: host, Origin: "null" }, 403],
  ]) {
    for (const target of ["/", "/artists", song]) {
      const answer = await request(target, { headers });
      assert.equal(answer.status, status, JSON.stringify({ target, headers }));
    }
    for (const [target, body] of [
      ["/decisions", decision],
      [song, { isSaved: true }],
    ]) {
      const answer = await request(target, { method: "PUT", headers, body });
      assert.equal(answer.status, status, JSON.stringify({ target, headers }));
    }
    const callback = await request("/callback?code=1&state=1", { headers });
    assert.equal(callback.status, status === 200 ? 303 : status);
    assert.equal(
      fs.existsSync(path.join(sandbox.lists, "review.txt")),
      status === 200
    );
    fs.rmSync(path.join(sandbox.lists, "review.txt"), { force: true });
  }

  // Not even to move what the user marked
  await request("/decisions", { method: "PUT", body: decision });
  for (const [headers, status] of [
    [{ Host: "example.com" }, 403],
    [{ Host: host, Origin: "https://example.com" }, 403],
    [{ Host: host, Origin: "null" }, 403],
    [{ Host: host, Origin: url }, 200],
  ]) {
    assert.ok(fs.existsSync(path.join(sandbox.music, "Muse")));
    const options = { method: "POST", headers, body: { ids } };
    const answer = await request("/trash", options);
    assert.equal(answer.status, status, JSON.stringify(headers));
  }
  assert.deepEqual(fs.readdirSync(sandbox.trash), ["Muse"]);
});

test("can run twice at the same time", async (t) => {
  const sandbox = setUp(t, ["Muse/Absolution/a.mp3"], ["Muse"]);
  const first = await sandbox.startPage();
  const second = await sandbox.startPage();
  assert.notEqual(first.url, second.url);
  for (const { request } of [first, second]) {
    assert.equal((await request("/artists")).status, 200);
  }
});
