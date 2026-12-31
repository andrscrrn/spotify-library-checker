import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";
import {
  artistUrl,
  credentials,
  failed,
  found,
  foundAlbums,
  foundSongs,
  foundTracks,
  songUrl,
  startFakeSpotify,
  withFields,
} from "./helpers/fake-spotify.js";
import { createVideo } from "./helpers/create-media.js";
import { createSandbox } from "./helpers/sandbox.js";

function readLists({ readReport }) {
  return {
    matches: readReport("spotify_matches.txt"),
    noMatches: readReport("no_matches.txt"),
    songMatches: readReport("song_matches.txt"),
  };
}

// Run the command on a music folder with these artists and albums, and also with
// these files
async function check(t, folders, answers, files = []) {
  const sandbox = createSandbox(t);
  sandbox.saveConfig(JSON.stringify(credentials));
  sandbox.addFolders(...folders);
  sandbox.addFiles(...files);
  const spotify = await startFakeSpotify(t, answers);
  const result = await sandbox.run("index.js", {
    args: [sandbox.music],
    spotify,
  });

  return {
    ...sandbox,
    ...result,
    searches: spotify.searches,
    albums: spotify.albums,
    ...readLists(sandbox),
    noMatchLine: (folder) => `${path.join(sandbox.music, folder)}\n`,
  };
}

test("rejects a path that is not a folder", async (t) => {
  const sandbox = createSandbox(t);
  const file = path.join(sandbox.music, "song.mp3");
  fs.writeFileSync(file, "");

  const missing = await sandbox.run("index.js", { args: [`${file}.zip`] });
  assert.match(missing.output, /directory does not exist/);
  assert.equal(missing.code, 1);

  const notFolder = await sandbox.run("index.js", { args: [file] });
  assert.match(notFolder.output, /not a directory/);
  assert.equal(notFolder.code, 1);
});

test("asks to configure the credentials first", async (t) => {
  const sandbox = createSandbox(t);
  sandbox.addFolders("Muse/Absolution");
  const missing = await sandbox.run("index.js", { args: [sandbox.music] });
  assert.match(missing.output, /run 'spotify-library-checker-configure' first/);
  assert.equal(missing.code, 1);

  sandbox.saveConfig("{");
  const damaged = await sandbox.run("index.js", { args: [sandbox.music] });
  assert.match(damaged.output, /run 'spotify-library-checker-configure' again/);
  assert.equal(damaged.code, 1);
});

test("reports which artist folders are on Spotify and which are not", async (t) => {
  const run = await check(
    t,
    ["Radiohead", "The Rolling Stone", "Unknown Band"],
    {
      "The Rolling Stone": [found("The Rolling Stones")],
      "Unknown Band": [found()],
    }
  );

  assert.equal(
    run.matches,
    run.matchLine("Radiohead") +
      run.matchLine("The Rolling Stone", "The Rolling Stones", "94.4%")
  );
  assert.equal(run.noMatches, `${path.join(run.music, "Unknown Band")}\n`);
  assert.match(run.output, /Processing complete!/);
  assert.equal(run.code, 0);
});

test("never reports a folder that is not an artist as a match", async (t) => {
  // This Spotify has an artist with the name of each folder
  const run = await check(t, ["Radiohead", "Various Artists"]);
  assert.equal(run.matches, run.matchLine("Radiohead"));
  assert.equal(run.noMatches, `${path.join(run.music, "Various Artists")}\n`);
  assert.equal(run.code, 0);
});

test("looks for the artist among the first five results", async (t) => {
  const run = await check(t, ["Muse", "Nirvana"], {
    Muse: [found("A", "B", "C", "D", "E", "Muse")],
    Nirvana: [found("A", "B", "C", "D", "Nirvana")],
  });
  assert.equal(run.matches, run.matchLine("Nirvana"));
  assert.equal(run.noMatches, `${path.join(run.music, "Muse")}\n`);
});

test("only looks at the artist folders and the album folders inside", async (t) => {
  const sandbox = createSandbox(t);
  sandbox.saveConfig(JSON.stringify(credentials));
  sandbox.addFolders("Nirvana", "Radiohead/OK Computer/Scans");
  fs.writeFileSync(path.join(sandbox.music, "loose song.mp3"), "");
  const spotify = await startFakeSpotify(t);

  const { code, output } = await sandbox.run("index.js", {
    args: [sandbox.music],
    spotify,
  });
  assert.deepEqual(spotify.searches, [
    "Nirvana",
    "OK Computer Radiohead",
    "song Radiohead",
  ]);
  assert.equal(code, 0, output);
  // And it says it, before the first artist
  assert.match(
    output,
    /artists\.\.\.\n  ✗ Songs without an album \(1 next to the artists, not searched\)\nChecking/
  );
});

test("does not take a folder of other files for an artist", async (t) => {
  // This Spotify has an artist with the name of each folder
  const run = await check(t, ["Radiohead"], {}, [
    { name: "Muse/.DS_Store", content: "" },
    { name: "Paris/beach.jpg", content: "" },
    { name: "Taxes/2026.pdf", content: "" },
  ]);
  // Nothing is lost with an empty one
  assert.equal(run.matches, run.matchLine("Muse") + run.matchLine("Radiohead"));
  assert.equal(run.noMatches, run.noMatchLine("Paris") + run.noMatchLine("Taxes"));
  assert.deepEqual(run.searches, ["Muse", "Radiohead"]);
  assert.equal(
    run.output.match(/✗ Songs without an album \(there are none, only other files\)/g).length,
    2
  );
});

test("reports an artist folder if Spotify has all its albums", async (t) => {
  const run = await check(t, ["Matt & Kim/Grand", "Muse/Absolution", "Muse/_"], {
    "Grand Matt & Kim": [foundAlbums("Kim - Grand", "Matt and Kim - Grand")],
    "Absolution Muse": [foundAlbums("Muse - Absolution (Deluxe Edition)")],
    Muse: [foundAlbums("Muse - _")],
  });
  assert.equal(
    run.matches,
    run.matchLine("Matt & Kim", "Matt and Kim - Grand", "99.0%") +
      run.matchLine(
        "Muse",
        "Muse - Absolution (Deluxe Edition), _",
        "99.0%",
        artistUrl("Muse")
      )
  );
  assert.equal(run.noMatches, "");
  assert.match(run.output, /Processing complete!/);
  assert.equal(run.code, 0);
});

test("reports each album folder if Spotify only has some", async (t) => {
  const run = await check(t, ["Radiohead/Kid A", "Radiohead/My Mixtape"], {
    "Kid A Radiohead": [foundAlbums("Radiohead - Kid A")],
  });
  assert.equal(
    run.matches,
    run.matchLine("Radiohead/Kid A", "Radiohead - Kid A")
  );
  assert.equal(run.noMatches, run.noMatchLine("Radiohead/My Mixtape"));
  assert.match(
    run.output,
    /artist: Radiohead \(1 of 1\)\n  ✓ Kid A\n  ✗ My Mixtape\n/
  );
  assert.equal(run.code, 0);
});

test("reports an artist folder without matches if Spotify has no album", async (t) => {
  const run = await check(t, ["Radiohead/Demo", "Radiohead/Unknown Album"]);
  // Without the name of the album there are only the songs to look for
  assert.deepEqual(run.searches, [
    "Demo Radiohead",
    "song Radiohead",
    "song Radiohead",
  ]);
  assert.match(run.output, /  ✗ Demo\n  ✗ Unknown Album\n/);
  assert.equal(run.matches, "");
  assert.equal(run.noMatches, run.noMatchLine("Radiohead"));
  assert.equal(run.code, 0);
});

test("does not report an artist folder with songs outside its albums", async (t) => {
  const sandbox = createSandbox(t);
  sandbox.saveConfig(JSON.stringify(credentials));
  sandbox.addFolders("Adele/19", "Blur/13", "Muse/Absolution", "Radiohead/Kid A");
  sandbox.addFiles("Adele/...Live.mkv", "Radiohead/My Demo.mp3", "Radiohead/Other.mp3");
  // Something that is not a song also stays, but not what the user does not see
  for (const name of ["Blur/photo.jpg", "Muse/.DS_Store", "Muse/._photo.jpg"]) {
    sandbox.addFiles({ name, content: "" });
  }
  const spotify = await startFakeSpotify(t, {
    "19 Adele": [foundAlbums("Adele - 19")],
    "13 Blur": [foundAlbums("Blur - 13")],
    "Absolution Muse": [foundAlbums("Muse - Absolution")],
    "Kid A Radiohead": [foundAlbums("Radiohead - Kid A")],
  });

  const { output } = await sandbox.run("index.js", { args: [sandbox.music], spotify });
  assert.equal(
    sandbox.readReport("spotify_matches.txt"),
    sandbox.matchLine("Adele/19", "Adele - 19") +
      sandbox.matchLine("Blur/13", "Blur - 13") +
      sandbox.matchLine("Muse", "Muse - Absolution") +
      sandbox.matchLine("Radiohead/Kid A", "Radiohead - Kid A")
  );
  assert.equal(sandbox.readReport("no_matches.txt"), "");
  // It does not look for the songs, and it says it
  assert.deepEqual(output.match(/^  . Songs without an album.*$/gm), [
    "  ✗ Songs without an album (1 next to the albums, not searched)",
    "  ✗ Songs without an album (2 next to the albums, not searched)",
  ]);
});

test("looks for the songs whose name starts with a dot", async (t) => {
  const run = await check(
    t,
    [],
    {
      "Absolution Muse": [foundAlbums("Muse - Absolution")],
      "Muse - Absolution": [foundSongs("Muse - Hysteria")],
      "Showbiz Muse": [foundAlbums("Muse - Showbiz")],
      "Muse - Showbiz": [foundSongs("Muse - ...Sunburn")],
      "Hullabaloo Muse": [foundAlbums("Muse - Hullabaloo")],
      "Drones Muse": [foundAlbums("Muse - Drones")],
      "Muse - Drones": [foundSongs("Muse - Reapers")],
    },
    [
      "Muse/Absolution/Hysteria.mp3",
      // Only the user has this one
      "Muse/Absolution/...My Demo.mp3",
      // This one has no title
      "Muse/Drones/.mp3",
      "Muse/Drones/Reapers.mp3",
      "Muse/Showbiz/...Sunburn.mp3",
      // Nobody can compare this one, so it stays
      { name: "Muse/Hullabaloo/.38 Demo.mid", content: "" },
      // The other ones that macOS writes are not of the user
      { name: "Muse/Showbiz/._...Sunburn.mp3", content: "" },
      { name: "Muse/Showbiz/.DS_Store", content: "" },
    ]
  );
  assert.equal(run.matches, run.matchLine("Muse/Showbiz", "Muse - Showbiz"));
  assert.equal(
    run.noMatches,
    run.noMatchLine("Muse/Absolution") +
      run.noMatchLine("Muse/Drones") +
      run.noMatchLine("Muse/Hullabaloo")
  );
  assert.match(run.output, /✗ Absolution \(1 of 2 songs missing .*: \.{3}My Demo\.mp3\)/);
  assert.match(run.output, /✗ Drones \(1 of 2 songs missing on Spotify: \.mp3\)/);
});

test("does not report an album if Spotify lacks some of its songs", async (t) => {
  const run = await check(
    t,
    ["Muse/Absolution"],
    {
      "Absolution Muse": [foundAlbums("Muse - Absolution")],
      "Kid A Radiohead": [foundAlbums("Radiohead - Kid A")],
      "Radiohead - Kid A": [foundSongs("Optimistic", "Idioteque")],
    },
    [
      "Radiohead/Kid A/08 Idioteque.mp3",
      "Radiohead/Kid A/11 My Demo.m4a",
      "Radiohead/Kid A/Idioteque (Live).mp3",
    ]
  );
  assert.equal(run.matches, run.matchLine("Muse", "Muse - Absolution"));
  assert.equal(run.noMatches, run.noMatchLine("Radiohead"));
  assert.match(
    run.output,
    /  ✗ Kid A \(2 of 3 songs missing on Spotify: 11 My Demo\.m4a, Idioteque \(Live\)\.mp3\)\n/
  );
  assert.equal(run.code, 0);
});

test("reports each song that Spotify has, also of the folders that it lacks", async (t) => {
  const run = await check(
    t,
    [],
    {
      "Hello Adele": [foundTracks("Adele - Hello")],
      "Absolution Muse": [foundAlbums("Muse - Absolution")],
      "Muse - Absolution": [foundSongs("Muse - Hysteria")],
      "Bliss Muse": [foundTracks("Muse - Bli\nss")],
      "Kid A Radiohead": [foundAlbums("Radiohead - Kid A")],
      "Radiohead - Kid A": [foundSongs("Radiohead - Optimistic")],
      "Idiotecque Radiohead": [foundTracks("Radiohead - Idioteque")],
    },
    [
      "Adele/Hello.mp3",
      "Adele/My Demo.mp3",
      "Muse/Absolution/Hysteria.mp3",
      "Muse/Unknown Album/Bliss.mp3",
      "Muse/Unknown Album/My Demo.mp3",
      "Radiohead/Kid A/CD 1/06 Optimistic.mp3",
      "Radiohead/Kid A/CD 2/08 Idiotecque.mp3",
      "Radiohead/Kid A/CD 2/09 My Demo.mp3",
    ]
  );
  assert.equal(
    run.matches,
    run.matchLine("Muse/Absolution", "Muse - Absolution")
  );
  assert.equal(
    run.noMatches,
    ["Adele", "Muse/Unknown Album", "Radiohead"].map(run.noMatchLine).join("")
  );
  assert.equal(
    run.songMatches,
    run.songLine("Adele/Hello.mp3", "Adele - Hello") +
      run.songLine("Muse/Absolution/Hysteria.mp3", "Muse - Hysteria") +
      run.songLine(
        "Muse/Unknown Album/Bliss.mp3",
        "Muse - Bli ss",
        "99.0%",
        songUrl("Muse - Bli\nss")
      ) +
      run.songLine(
        "Radiohead/Kid A/CD 1/06 Optimistic.mp3",
        "Radiohead - Optimistic"
      ) +
      run.songLine(
        "Radiohead/Kid A/CD 2/08 Idiotecque.mp3",
        "Radiohead - Idioteque",
        "90.0%"
      )
  );
  assert.equal(run.code, 0);
});

test("reports the songs of an artist folder that Spotify has complete", async (t) => {
  const run = await check(
    t,
    [],
    {
      "Hello Adele": [foundTracks("Adele - Hello")],
      "Absolution Muse": [foundAlbums("Muse - Absolution")],
      "Muse - Absolution": [foundSongs("Muse - Hysteria")],
      "Endlessly Muse": [foundTracks("Muse - Endlessly")],
    },
    [
      "Adele/Hello.mp3",
      "Muse/Absolution/Endlessly.mp3",
      "Muse/Absolution/Hysteria.mp3",
    ]
  );
  assert.equal(run.noMatches, "");
  assert.deepEqual(run.songMatches.split("\n").sort(), [
    "",
    ...["Adele/Hello", "Muse/Absolution/Endlessly", "Muse/Absolution/Hysteria"]
      .map((song) => run.songLine(`${song}.mp3`).trimEnd()),
  ]);
});

test("looks for the edition of an album that has all the songs", async (t) => {
  const editions = [
    "Radiohead - Kid A",
    "Radiohead - Kid A (Deluxe Edition)",
    "Radiohead - Kid A (Special Edition)",
  ];
  const answers = () => ({
    "Kid A Radiohead": [foundAlbums(...editions)],
    [editions[0]]: [foundSongs("One")],
    [editions[1]]: [foundSongs("One", "Two")],
    [editions[2]]: [foundSongs("One", "Three")],
  });

  const files = ["Radiohead/Kid A/01 One.mp3", "Radiohead/Kid A/02 Two.mp3"];
  const all = await check(t, [], answers(), files);
  assert.equal(all.matches, all.matchLine("Radiohead", editions[1], "99.0%"));
  assert.deepEqual(all.albums, editions.slice(0, 2));

  // If none has them all, it shows what the most complete one lacks
  files.push("Radiohead/Kid A/03 Three.mp3");
  const some = await check(t, [], answers(), files);
  assert.equal(some.matches, "");
  assert.match(some.output, /1 of 3 songs missing on Spotify: 03 Three\.mp3\)/);
  assert.deepEqual(some.albums, editions);
});

test("finds an album with a misspelled name if it has the same songs", async (t) => {
  const answers = () => ({
    "In Ranbows Radiohead": [foundAlbums("Radiohead - In Rainbows")],
    "Radiohead - In Rainbows": [foundSongs("Nude", "Reckoner")],
  });

  const same = await check(t, [], answers(), [
    "Radiohead/In Ranbows/03 Nude.mp3",
  ]);
  assert.equal(
    same.matches,
    same.matchLine("Radiohead", "Radiohead - In Rainbows", "90.0%")
  );

  const other = await check(t, [], answers(), [
    "Radiohead/In Ranbows/03 Other.mp3",
  ]);
  assert.equal(other.noMatches, other.noMatchLine("Radiohead"));
});

test("shows the similarity of the least similar song", async (t) => {
  const run = await check(
    t,
    [],
    {
      "Kid A Radiohead": [foundAlbums("Radiohead - Kid A")],
      "Radiohead - Kid A": [foundSongs("Optimistic", "Idioteque")],
    },
    ["Radiohead/Kid A/06 Optimistic.mp3", "Radiohead/Kid A/08 Idiotecque.mp3"]
  );
  assert.equal(
    run.matches,
    run.matchLine("Radiohead", "Radiohead - Kid A", "90.0%")
  );
});

test("compares every song of an album, but not the files that come with it", async (t) => {
  const answers = () => ({
    "The Wall Pink Floyd": [foundAlbums("Pink Floyd - The Wall")],
    "Pink Floyd - The Wall": [foundSongs("Mother", "Canción")],
  });

  const files = [
    "Pink Floyd/The Wall/CD1/06 Mother.mp3",
    // An accented name stored as macOS does
    "Pink Floyd/The Wall/CD2/01 Canción.mp3".normalize("NFD"),
    "Pink Floyd/The Wall/CD1/06 Mother.lrc",
    "Pink Floyd/The Wall/CD2/.DS_Store",
    "Pink Floyd/The Wall/Folder.JPG",
    "Pink Floyd/The Wall/Digital Booklet.pdf",
  ];
  const all = await check(t, [], answers(), files);
  assert.equal(
    all.matches,
    all.matchLine("Pink Floyd", "Pink Floyd - The Wall")
  );

  // The tool does not know what this file is, so it is not safe to delete it
  files.push("Pink Floyd/The Wall/CD2/Concert.mkv");
  const some = await check(t, [], answers(), files);
  assert.equal(some.matches, "");
  assert.match(some.output, /1 of 3 songs missing on Spotify: Concert\.mkv\)/);
});

test("only needs the name of an album without songs", async (t) => {
  const run = await check(
    t,
    [],
    { "Kid A Radiohead": [foundAlbums("Radiohead - Kid A")] },
    ["Radiohead/Kid A/cover.png", "Radiohead/My Demos/cover.png"]
  );
  assert.equal(
    run.matches,
    run.matchLine("Radiohead/Kid A", "Radiohead - Kid A")
  );
  assert.equal(run.noMatches, run.noMatchLine("Radiohead/My Demos"));
});

test("looks in other albums for the songs that an album lacks", async (t) => {
  const run = await check(
    t,
    [],
    {
      "Kid A Radiohead": [foundAlbums("Radiohead - Kid A")],
      "Radiohead - Kid A": [foundSongs("Optimistic")],
      "Idioteque Radiohead": [foundTracks("Radiohead - Idioteque")],
    },
    ["Radiohead/Kid A/06 Optimistic.mp3", "Radiohead/Kid A/08 Idioteque.mp3"]
  );
  assert.deepEqual(run.searches, ["Kid A Radiohead", "Idioteque Radiohead"]);
  assert.equal(
    run.matches,
    run.matchLine(
      "Radiohead",
      "Radiohead - Kid A, Idioteque",
      "100.0%",
      artistUrl("Radiohead")
    )
  );
  assert.match(run.output, /  ✓ Kid A\n/);
});

test("ignores an album that has none of the songs", async (t) => {
  const run = await check(
    t,
    [],
    {
      "Demos Radiohead": [foundAlbums("Radiohead - Demos")],
      "Nude Radiohead": [foundTracks("Radiohead - Nude")],
    },
    ["Radiohead/Demos/Nude.mp3"]
  );
  assert.equal(
    run.matches,
    run.matchLine(
      "Radiohead",
      "Radiohead - Nude",
      "100.0%",
      songUrl("Radiohead - Nude")
    )
  );
});

test("finds one by one the songs that do not say their album", async (t) => {
  const uprising = () =>
    withFields({ duration_ms: 205_000 }, foundTracks("Muse - Uprising"));
  const run = await check(
    t,
    [],
    {
      "Hysteria Muse": [foundTracks("Muse - Hysteria")],
      "Uprising Muse": [uprising(), uprising()],
    },
    [
      "Muse/Unknown Album/01 Uprising.mp3",
      "Muse/Unknown Album/Hysteria.mp3",
      "Muse/Unknown Album/Uprising.mp3",
    ]
  );
  // It has the similarity of the least similar song, and no name twice
  assert.equal(
    run.matches,
    run.matchLine("Muse", "Muse - Uprising, Hysteria", "90.0%", artistUrl("Muse"))
  );
  assert.match(run.output, /  ✓ Unknown Album\n/);
});

test("uses the artist that each song of a compilation says", async (t) => {
  const run = await check(
    t,
    [],
    {
      "Uprising Muse": [foundTracks("Muse - Uprising")],
      "Nude Radiohead": [foundTracks("Radiohead - Nude")],
    },
    [
      { name: "Various Artists/Hits/01 Uprising.mp3", artist: "Muse" },
      { name: "Various Artists/Hits/02 Nude.mp3", artist: "Radiohead" },
      // Nothing says who plays this one
      "Various Artists/More Hits/01 Uprising.mp3",
    ]
  );
  assert.deepEqual(run.searches, [
    "Hits",
    "Uprising Muse",
    "Nude Radiohead",
    "More Hits",
  ]);
  assert.equal(
    run.matches,
    run.matchLine(
      "Various Artists/Hits",
      "Muse - Uprising; Radiohead - Nude",
      "100.0%",
      artistUrl("Muse")
    )
  );
  assert.equal(run.noMatches, run.noMatchLine("Various Artists/More Hits"));
});

test("uses all the artists that a file says", async (t) => {
  const name = "David Bowie, Queen - Under Pressure";
  const run = await check(
    t,
    [],
    { "Under Pressure Queen/David Bowie": [foundTracks(name)] },
    [
      {
        name: "Various Artists/Hits/Under Pressure.mp3",
        artist: "Queen\0David Bowie",
      },
    ]
  );
  assert.equal(
    run.matches,
    run.matchLine("Various Artists/Hits", name, "90.0%", songUrl(name))
  );
});

test("does not take a song with another length for the same one", async (t) => {
  const long = { duration_ms: 309_600 };
  const run = await check(
    t,
    [],
    {
      "Kid A Radiohead": [foundAlbums("Radiohead - Kid A")],
      "Radiohead - Kid A": [foundSongs("Optimistic", "Idioteque")],
      "Idioteque Radiohead": [
        withFields(long, foundTracks("Radiohead - Idioteque")),
      ],
      "Uprising Muse": [withFields(long, foundTracks("Muse - Uprising"))],
      // Only the album has this one
      "Bleach Nirvana": [foundAlbums("Nirvana - Bleach")],
      "Nirvana - Bleach": [withFields(long, foundSongs("Blew"))],
    },
    [
      "Muse/Unknown Album/Uprising.mp3",
      "Nirvana/Bleach/Blew.mp3",
      "Radiohead/Kid A/06 Optimistic.mp3",
      { name: "Radiohead/Kid A/08 Idioteque.mp3", seconds: 65 },
    ]
  );
  assert.equal(run.matches, "");
  assert.match(
    run.output,
    /  ✗ Unknown Album \(1 of 1 songs missing on Spotify: Uprising\.mp3 \[3:20 here, 5:10 there\]\)\n/
  );
  assert.match(
    run.output,
    /  ✗ Bleach \(1 of 1 songs missing on Spotify: Blew\.mp3 \[3:20 here, 5:10 there\]\)\n/
  );
  assert.match(
    run.output,
    /  ✗ Kid A \(1 of 2 songs missing on Spotify: 08 Idioteque\.mp3 \[1:05 here, 5:10 there\]\)\n/
  );
});

test("does not take a video for its song", async (t) => {
  const run = await check(
    t,
    [],
    {
      "The Wall Pink Floyd": [foundAlbums("Pink Floyd - The Wall")],
      "Pink Floyd - The Wall": [foundSongs("Mother")],
      "Mother Pink Floyd": [foundTracks("Pink Floyd - Mother")],
    },
    [
      "Pink Floyd/The Wall/Mother.mp3",
      { name: "Pink Floyd/The Wall/Mother.mkv", content: createVideo() },
    ]
  );
  assert.equal(run.matches, "");
  assert.match(run.output, /1 of 2 songs missing on Spotify: Mother\.mkv /);
});

test("does not confirm a song that it cannot read", async (t) => {
  const run = await check(
    t,
    [],
    {
      "Kid A Radiohead": [foundAlbums("Radiohead - Kid A")],
      "Radiohead - Kid A": [foundSongs("Idioteque", "Optimistic")],
      "Idioteque Radiohead": [foundTracks("Radiohead - Idioteque")],
    },
    [
      { name: "Radiohead/Kid A/Idioteque.mp3", content: "" },
      { name: "Radiohead/Kid A/Optimistic", content: "not a song" },
    ]
  );
  assert.equal(run.matches, "");
  assert.match(
    run.output,
    /2 of 2 songs missing on Spotify: Idioteque\.mp3 \[\? here, 3:20 there\], Optimistic \[\? here, 3:20 there\]\)/
  );
});

test("does not count what cannot be played in any country", async (t) => {
  const gone = { available_markets: [] };
  const run = await check(
    t,
    [],
    {
      "Kid A Radiohead": [foundAlbums("Radiohead - Kid A")],
      "Radiohead - Kid A": [
        withFields(gone, foundSongs("Idioteque", "Optimistic")),
      ],
      "Idioteque Radiohead": [foundTracks("Radiohead - Idioteque")],
      "Optimistic Radiohead": [
        withFields(gone, foundTracks("Radiohead - Optimistic")),
      ],
    },
    ["Radiohead/Kid A/Idioteque.mp3", "Radiohead/Kid A/Optimistic.mp3"]
  );
  assert.equal(run.matches, "");
  assert.match(
    run.output,
    /1 of 2 songs missing on Spotify: Optimistic\.mp3 \[cannot be played there\]\)/
  );
});

test("compares the songs of an artist folder without albums", async (t) => {
  const run = await check(
    t,
    [],
    {
      "Hysteria Muse": [foundTracks("Muse - Hysteria")],
      "Uprising Muse": [
        withFields({ duration_ms: 205_000 }, foundTracks("Muse - Uprising")),
      ],
      "Nude Radiohead": [foundTracks("Radiohead - Nude")],
      "Unknown Band": [found()],
    },
    [
      "Muse/Hysteria.mp3",
      "Muse/Uprising.mp3",
      "Radiohead/My Demo.mp3",
      "Radiohead/Nude.mp3",
      "Unknown Band/Song.mp3",
    ]
  );
  // Without the artist there is no need to look for the songs
  assert.deepEqual(run.searches, [
    "Muse",
    "Hysteria Muse",
    "Uprising Muse",
    "Radiohead",
    "My Demo Radiohead",
    "Nude Radiohead",
    "Unknown Band",
  ]);
  assert.equal(run.matches, run.matchLine("Muse", "Muse", "90.0%"));
  assert.equal(
    run.noMatches,
    run.noMatchLine("Radiohead") + run.noMatchLine("Unknown Band")
  );
  assert.match(
    run.output,
    /  ✗ Songs without an album \(1 of 2 songs missing on Spotify: My Demo\.mp3\)\n/
  );
});

test("looks for a song among the first ten results", async (t) => {
  const others = Array.from({ length: 9 }, (_, i) => `Muse - Other ${i}`);
  const run = await check(
    t,
    [],
    {
      "Hysteria Muse": [foundTracks(...others, "Muse - Hysteria")],
      "Uprising Muse": [foundTracks(...others, "Muse - X", "Muse - Uprising")],
    },
    ["Muse/Unknown Album/Hysteria.mp3", "Muse/Unknown Album/Uprising.mp3"]
  );
  assert.match(run.output, /1 of 2 songs missing on Spotify: Uprising\.mp3\)/);
});

test("leaves out a folder if the search of a song fails", async (t) => {
  const run = await check(
    t,
    [],
    {
      "Hysteria Muse": [foundTracks("Muse - Hysteria")],
      "Uprising Muse": [failed(400, "Query too long")],
      "Nude Radiohead": [failed(400, "Query too long")],
    },
    [
      "Muse/Unknown Album/Hysteria.mp3",
      "Muse/Unknown Album/Uprising.mp3",
      "Radiohead/Nude.mp3",
    ]
  );
  // There is nothing to write
  assert.equal(run.matches, null);
  assert.equal(run.noMatches, null);
  assert.equal(run.songMatches, null);
  assert.match(run.output, /album Unknown Album by Muse: .*Query too long/);
  assert.match(run.output, /artist Radiohead: .*Query too long/);
  assert.match(run.output, /Incomplete: 2 of 2 artists could not be checked/);
  assert.equal(run.code, 1);
});

test("stops when the quota runs out between the songs of a folder", async (t) => {
  const run = await check(
    t,
    ["Radiohead"],
    {
      "Hysteria Muse": [
        failed(429, "Too many requests", { reason: "QUOTA_EXCEEDED" }),
      ],
    },
    ["Muse/Unknown Album/Hysteria.mp3", "Muse/Unknown Album/Uprising.mp3"]
  );
  assert.deepEqual(run.searches, ["Hysteria Muse"]);
  // It found nothing to write
  assert.equal(run.matches, null);
  assert.equal(run.noMatches, null);
  assert.match(run.output, /Incomplete: 2 of 2 artists could not be checked/);
  assert.match(run.output, /because Spotify answered 429: API quota exceeded/);
  assert.match(run.output, /The lists stay as they were/);
  assert.doesNotMatch(run.output, /To go on, run/);
  assert.equal(run.code, 1);
});

test("leaves out an album if Spotify does not say its songs", async (t) => {
  const run = await check(t, ["Muse/Absolution", "Muse/Drones"], {
    "Absolution Muse": [foundAlbums("Muse - Absolution")],
    "Muse - Absolution": [failed(404, "Resource not found")],
    "Drones Muse": [foundAlbums("Muse - Drones")],
  });
  assert.equal(run.matches, run.matchLine("Muse/Drones", "Muse - Drones"));
  assert.equal(run.noMatches, "");
  assert.match(run.output, /Error checking album Absolution by Muse: .*404/);
  assert.match(run.output, /Incomplete: 1 of 1 artists could not be checked/);
  assert.equal(run.code, 1);
});

test("checks one by one the albums with several artists", async (t) => {
  const run = await check(
    t,
    ["Compilations/Juno", "Music/Radiohead", "Various Artists/Garden State"],
    {
      Juno: [foundAlbums("Someone - Juno", "Various Artists - Juno")],
      "Garden State": [foundAlbums("Various Artists - Garden State")],
    }
  );
  assert.deepEqual(run.searches, ["Juno", "Garden State"]);
  assert.equal(
    run.matches,
    run.matchLine("Compilations/Juno", "Various Artists - Juno") +
      run.matchLine(
        "Various Artists/Garden State",
        "Various Artists - Garden State"
      )
  );
  assert.equal(run.noMatches, run.noMatchLine("Music"));
});

test("looks for the album among the first ten results", async (t) => {
  const others = Array.from({ length: 9 }, (_, i) => `Muse - Live ${i}`);
  const run = await check(t, ["Muse/Absolution", "Muse/Drones"], {
    "Absolution Muse": [foundAlbums(...others, "Muse - Absolution")],
    "Drones Muse": [foundAlbums(...others, "Muse - Live 9", "Muse - Drones")],
  });
  assert.equal(
    run.matches,
    run.matchLine("Muse/Absolution", "Muse - Absolution")
  );
  assert.equal(run.noMatches, run.noMatchLine("Muse/Drones"));
});

test("reports full paths even if the music folder is relative", async (t) => {
  const sandbox = createSandbox(t);
  sandbox.saveConfig(JSON.stringify(credentials));
  sandbox.addFolders("Radiohead", "Unknown Band");
  const spotify = await startFakeSpotify(t, { "Unknown Band": [found()] });

  await sandbox.run("index.js", {
    args: [path.relative(sandbox.cwd, sandbox.music)],
    spotify,
  });
  assert.equal(
    sandbox.readReport("spotify_matches.txt"),
    sandbox.matchLine("Radiohead")
  );
  assert.equal(
    sandbox.readReport("no_matches.txt"),
    `${path.join(sandbox.music, "Unknown Band")}\n`
  );
});

test("searches names with special characters exactly as they are", async (t) => {
  const names = [
    "100% Band #1",
    "Florence + the Machine",
    "Guns N' Roses",
    "Simon & Garfunkel",
    "東京事変",
  ];
  const run = await check(t, names);
  assert.deepEqual(run.searches, names);
  assert.equal(run.noMatches, "");
});

test("finds artists with accents however the folder stores them", async (t) => {
  const decomposed = "Sigur Rós".normalize("NFD");
  const run = await check(t, ["Maná", decomposed]);

  assert.deepEqual(run.searches, ["Maná", "Sigur Rós"]);
  // The delete command needs the path as it is on disk
  assert.equal(
    run.matches,
    run.matchLine("Maná") + run.matchLine(decomposed, "Sigur Rós")
  );
});

test("keeps each folder in one line whatever the name on Spotify", async (t) => {
  const run = await check(t, ["Radiohead"], {
    Radiohead: [found("Radio\nhead")],
  });
  assert.equal(
    run.matches,
    run.matchLine(
      "Radiohead",
      "Radio head",
      "99.0%",
      artistUrl("Radio\nhead")
    )
  );
});

test("finds albums with accents however the folder stores them", async (t) => {
  const album = "Sigur Rós/Með suð í eyrum".normalize("NFD");
  const run = await check(t, [album, "Sigur Rós/Demo".normalize("NFD")], {
    "Með suð í eyrum Sigur Rós": [foundAlbums("Sigur Rós - Með suð í eyrum")],
  });
  assert.equal(run.matches, run.matchLine(album, "Sigur Rós - Með suð í eyrum"));
});

test("finds artists that Spotify writes with other accents or symbols", async (t) => {
  const run = await check(t, ["Los Ángeles Negros", "Matt & Kim"], {
    "Los Ángeles Negros": [found("Los Angeles Negros")],
    "Matt & Kim": [found("Matt and Kim")],
  });
  assert.equal(
    run.matches,
    run.matchLine("Los Ángeles Negros", "Los Angeles Negros", "99.0%") +
      run.matchLine("Matt & Kim", "Matt and Kim", "99.0%")
  );
  assert.equal(run.noMatches, "");
});

test(
  "searches the names that Finder shows with a slash",
  { skip: process.platform !== "darwin" && "Only macOS stores it as a colon" },
  async (t) => {
    const run = await check(
      t,
      [],
      { "24/7 AC/DC": [foundTracks("AC/DC - 24/7")] },
      ["AC:DC/24:7.mp3"]
    );
    assert.deepEqual(run.searches, ["AC/DC", "24/7 AC/DC"]);
    assert.equal(run.matches, run.matchLine("AC:DC", "AC/DC"));
  }
);

test("searches again without the underscores if there is no match", async (t) => {
  const run = await check(t, ["AC_DC", "Under_Score", "_"], {
    AC_DC: [found()],
    "AC DC": [found("A", "B", "C", "D", "AC/DC")],
    _: [found()],
  });
  assert.deepEqual(run.searches, ["AC_DC", "AC DC", "Under_Score", "_"]);
  assert.equal(
    run.matches,
    run.matchLine("AC_DC", "AC/DC") + run.matchLine("Under_Score")
  );
  assert.equal(run.noMatches, `${path.join(run.music, "_")}\n`);
  assert.equal(run.code, 0);
});

test("takes the best match of both searches", async (t) => {
  const run = await check(t, ["N_E_R_D"], {
    N_E_R_D: [found("Nerd")],
    "N E R D": [found("N.E.R.D")],
  });
  assert.equal(run.matches, run.matchLine("N_E_R_D", "N.E.R.D"));
});

test(
  "leaves out the folders that the reports cannot hold",
  { skip: process.platform === "win32" && "Windows does not allow these names" },
  async (t) => {
    const run = await check(t, ["Queen\tLive", "Queen\nLive", "Radiohead"]);
    assert.deepEqual(run.searches, ["Radiohead"]);
    assert.equal(run.matches, run.matchLine("Radiohead"));
    assert.equal(run.noMatches, "");
    assert.match(run.output, /Skipping ".*Queen\\tLive"/);
    assert.match(run.output, /Skipping ".*Queen\\nLive"/);
    assert.match(run.output, /Incomplete: 2 of 3 artists could not be checked/);
    assert.equal(run.code, 1);
  }
);

test(
  "leaves out the albums that the reports cannot hold",
  { skip: process.platform === "win32" && "Windows does not allow these names" },
  async (t) => {
    const run = await check(t, ["Muse/Dro\tnes", "Muse/Showbiz"], {
      "Showbiz Muse": [foundAlbums("Muse - Showbiz")],
    });
    assert.deepEqual(run.searches, ["Showbiz Muse"]);
    // With the whole folder, the album that was not checked would be deleted
    assert.equal(run.matches, run.matchLine("Muse/Showbiz", "Muse - Showbiz"));
    assert.equal(run.noMatches, "");
    assert.match(run.output, /Skipping ".*Dro\\tnes"/);
    assert.match(run.output, /Incomplete: 1 of 1 artists could not be checked/);
    assert.equal(run.code, 1);
  }
);

test(
  "leaves out the songs that the reports cannot hold",
  { skip: process.platform === "win32" && "Windows does not allow these names" },
  async (t) => {
    const run = await check(
      t,
      [],
      {
        "Absolution Muse": [foundAlbums("Muse - Absolution")],
        "Muse - Absolution": [foundSongs("Muse - Hysteria", "Muse - Endlessly")],
      },
      ["Muse/Absolution/Endles\tsly.mp3", "Muse/Absolution/Hysteria.mp3"]
    );
    assert.equal(run.matches, run.matchLine("Muse", "Muse - Absolution", "99.0%"));
    assert.match(run.output, /Skipping ".*Endles\\tsly\.mp3"/);
    assert.equal(run.songMatches, run.songLine("Muse/Absolution/Hysteria.mp3"));
  }
);

test(
  "leaves out an artist folder that it cannot read and checks the rest",
  { skip: !process.getuid?.() && "Needs a user without access to every folder" },
  async (t) => {
    const sandbox = createSandbox(t);
    sandbox.saveConfig(JSON.stringify(credentials));
    sandbox.addFolders("Muse", "Radiohead");
    const locked = path.join(sandbox.music, "Muse");
    fs.chmodSync(locked, 0o000);
    const { code, output } = await sandbox.run("index.js", {
      args: [sandbox.music],
      spotify: await startFakeSpotify(t),
    });
    fs.chmodSync(locked, 0o755);

    assert.match(output, /Error reading .*Muse: EACCES/);
    assert.match(output, /Incomplete: 1 of 2 artists could not be checked/);
    assert.equal(
      sandbox.readReport("spotify_matches.txt"),
      sandbox.matchLine("Radiohead")
    );
    assert.equal(sandbox.readReport("no_matches.txt"), "");
    assert.equal(code, 1);
  }
);

test("waits and retries when Spotify limits the requests", async (t) => {
  const run = await check(t, ["Radiohead"], {
    Radiohead: [failed(429, "Too many requests", { retryAfter: 1 })],
  });
  assert.deepEqual(run.searches, ["Radiohead", "Radiohead"]);
  assert.equal(run.matches, run.matchLine("Radiohead"));
  assert.equal(run.code, 0);
});

test("leaves out an artist whose search fails and checks the rest", async (t) => {
  const run = await check(t, ["A", "B", "C"], {
    B: [failed(400, "Query too long")],
  });

  assert.equal(run.matches, run.matchLine("A") + run.matchLine("C"));
  assert.equal(run.noMatches, "");
  assert.match(run.output, /artist B: Spotify answered 400: Query too long/);
  assert.match(run.output, /Incomplete: 1 of 3 artists could not be checked/);
  assert.equal(run.code, 1);
});

test("leaves out an album whose search fails and checks the rest", async (t) => {
  const run = await check(t, ["Muse/Absolution", "Muse/Drones", "Muse/Showbiz"], {
    "Absolution Muse": [foundAlbums("Muse - Absolution")],
    "Drones Muse": [failed(400, "Query too long")],
  });

  assert.equal(
    run.matches,
    run.matchLine("Muse/Absolution", "Muse - Absolution")
  );
  assert.equal(run.noMatches, run.noMatchLine("Muse/Showbiz"));
  assert.match(
    run.output,
    /album Drones by Muse: Spotify answered 400: Query too long/
  );
  assert.match(run.output, /Incomplete: 1 of 1 artists could not be checked/);
  assert.equal(run.code, 1);
});

test("does not report an artist without matches if a search fails", async (t) => {
  const run = await check(t, ["Muse/Drones", "Muse/Showbiz"], {
    "Drones Muse": [failed(400, "Query too long")],
  });
  assert.equal(run.noMatches, run.noMatchLine("Muse/Showbiz"));
});

test("stops when the quota runs out between the albums of an artist", async (t) => {
  const run = await check(
    t,
    ["Muse/Absolution", "Muse/Drones", "Muse/Showbiz", "Radiohead/Kid A"],
    {
      "Absolution Muse": [foundAlbums("Muse - Absolution")],
      "Drones Muse": [
        failed(429, "Too many requests", { reason: "QUOTA_EXCEEDED" }),
      ],
    }
  );

  assert.deepEqual(run.searches, ["Absolution Muse", "Drones Muse"]);
  assert.equal(
    run.matches,
    run.matchLine("Muse/Absolution", "Muse - Absolution")
  );
  assert.equal(run.noMatches, "");
  assert.match(run.output, /Incomplete: 2 of 2 artists could not be checked/);
  assert.equal(run.code, 1);
});

test("stops when the quota runs out and keeps what it checked", async (t) => {
  const run = await check(t, ["A", "B", "C"], {
    B: [
      failed(429, "Too many requests", {
        reason: "QUOTA_EXCEEDED",
        retryAfter: 3600,
      }),
    ],
  });

  assert.deepEqual(run.searches, ["A", "B"]);
  assert.equal(run.matches, run.matchLine("A"));
  assert.equal(run.noMatches, "");
  assert.match(run.output, /API quota exceeded\. Try again after/);
  assert.match(run.output, /Incomplete: 2 of 3 artists could not be checked/);
  assert.equal(run.code, 1);
});

test("keeps the earlier reports if the credentials are rejected", async (t) => {
  const sandbox = createSandbox(t);
  sandbox.saveConfig(JSON.stringify({ ...credentials, clientSecret: "wrong" }));
  sandbox.addFolders("Radiohead");
  const reports = ["spotify_matches.txt", "no_matches.txt", "song_matches.txt"];
  for (const report of reports) {
    fs.writeFileSync(path.join(sandbox.cwd, report), "earlier");
  }

  const { code, output } = await sandbox.run("index.js", {
    args: [sandbox.music],
    spotify: await startFakeSpotify(t),
  });
  // Once, and not for each artist
  assert.match(output, /^Error: Spotify answered 400: Invalid client/m);
  assert.doesNotMatch(output, /Checking artist/);
  assert.equal(code, 1);
  for (const report of reports) {
    assert.equal(sandbox.readReport(report), "earlier");
  }
});

// Answer that never comes
const never = new Promise(() => {});

const quotaExceeded = () =>
  failed(429, "Too many requests", { reason: "QUOTA_EXCEEDED" });

test("says how many artists there are and what to do at the end", async (t) => {
  const run = await check(
    t,
    ["Muse/Absolution", "Radiohead/Kid A"],
    {
      "Absolution Muse": [foundAlbums("Muse - Absolution")],
      "Kid A Radiohead": [foundAlbums("Radiohead - Kid A")],
    },
    ["Radiohead/Kid A/My Demo.mp3"]
  );
  assert.match(run.output, /^Checking artist: Muse \(1 of 2\)$/m);
  assert.match(run.output, /^Checking artist: Radiohead \(2 of 2\)$/m);
  assert.match(
    run.output,
    /all the songs of 1 album, and some of the songs of 1 more\./
  );
  assert.match(run.output, /^  spotify-library-checker +Listen to them/m);
  assert.match(run.output, /^  spotify-library-checker-delete +Decide here/m);
  assert.doesNotMatch(run.output, /--continue/);

  const nothing = await check(t, ["Unknown Band"], { "Unknown Band": [found()] });
  assert.match(nothing.output, /Spotify has none of the songs in this folder/);
});

test("suggests the right folder if there are no artists in this one", async (t) => {
  const sandbox = createSandbox(t);
  sandbox.saveConfig(JSON.stringify(credentials));
  sandbox.addFolders("Media/Music/Muse/Absolution", "Media/Music/Adele/19");
  const spotify = await startFakeSpotify(t);
  const { code, output } = await sandbox.run("index.js", {
    args: [sandbox.music],
    spotify,
  });
  const folder = path.join(sandbox.music, "Media", "Music");
  assert.match(output, /There are no artists with songs in this folder/);
  assert.ok(output.includes(`spotify-library-checker "${folder}"`), output);
  assert.equal(code, 1);
  assert.deepEqual(spotify.searches, []);

  // But the user knows better if there are some
  sandbox.addFolders("Queen/Jazz");
  const args = [sandbox.music];
  const checked = await sandbox.run("index.js", { args, spotify });
  assert.match(checked.output, /Checking artist: Queen \(2 of 2\)/);
  assert.equal(checked.code, 0);
});

test("does not check a folder without artists", async (t) => {
  const sandbox = createSandbox(t);
  sandbox.saveConfig(JSON.stringify(credentials));
  sandbox.addFiles("song.mp3");
  // What the user has at home is not music
  fs.mkdirSync(path.join(sandbox.home, "Documents", "Taxes"), { recursive: true });
  const spotify = await startFakeSpotify(t);
  for (const folder of [sandbox.music, sandbox.home, sandbox.root]) {
    const { code, output } = await sandbox.run("index.js", { args: [folder], spotify });
    assert.match(output, /It needs a folder for each artist inside/, folder);
    assert.equal(code, 1);
  }
  assert.deepEqual(spotify.searches, []);
  assert.equal(sandbox.readReport("spotify_matches.txt"), null);
});

test("does not check the home folder if it is a link either", async (t) => {
  const sandbox = createSandbox(t);
  sandbox.saveConfig(JSON.stringify(credentials));
  const home = path.join(sandbox.root, "real home");
  fs.renameSync(sandbox.home, home);
  fs.symlinkSync(home, sandbox.home, "junction");
  fs.mkdirSync(path.join(home, "Documents", "Taxes"), { recursive: true });
  const spotify = await startFakeSpotify(t);
  for (const folder of ["~", sandbox.home, home]) {
    const { code, output } = await sandbox.run("index.js", { args: [folder], spotify });
    assert.match(output, /It needs a folder for each artist inside/, folder);
    assert.equal(code, 1);
  }
  assert.deepEqual(spotify.searches, []);
});

test("knows a folder that is written in another way", async (t) => {
  const sandbox = createSandbox(t);
  sandbox.saveConfig(JSON.stringify(credentials));
  sandbox.addFolders("Adele/19", "Muse/Absolution");
  const link = path.join(sandbox.root, "link");
  fs.symlinkSync(sandbox.music, link, "junction");
  // Some systems do not care about the capital letters
  const names = [link, path.join(sandbox.root, "MUSIC")].filter((name) =>
    fs.existsSync(name)
  );
  for (const name of names) {
    const spotify = await startFakeSpotify(t, {
      "19 Adele": [foundAlbums("Adele - 19")],
      "Absolution Muse": [quotaExceeded(), foundAlbums("Muse - Absolution")],
    });
    const run = (...args) => sandbox.run("index.js", { args, spotify });
    await run(name);
    const found = sandbox.matchLine("Adele", "Adele - 19");
    assert.equal(sandbox.readReport("spotify_matches.txt"), found, name);

    spotify.searches.length = 0;
    await run("--continue", name);
    assert.deepEqual(spotify.searches, ["Absolution Muse"]);
    assert.equal(
      sandbox.readReport("spotify_matches.txt"),
      found + sandbox.matchLine("Muse", "Muse - Absolution")
    );
  }
});

test("only checks the artists that are left to go on with a check", async (t) => {
  const sandbox = createSandbox(t);
  sandbox.saveConfig(JSON.stringify(credentials));
  const folders = ["Adele/19", "Muse/Absolution", "Muse/Showbiz", "Radiohead/Kid A"];
  sandbox.addFolders(...folders);
  const answers = {
    "19 Adele": [foundAlbums("Adele - 19")],
    "Absolution Muse": [foundAlbums("Muse - Absolution")],
    // The quota runs out with the second album of the second artist
    "Showbiz Muse": [quotaExceeded(), foundAlbums()],
    "Kid A Radiohead": [foundAlbums("Radiohead - Kid A")],
  };
  const spotify = await startFakeSpotify(t, answers);
  // This Spotify does not say who plays the songs of an album
  const songLine = (folder) =>
    sandbox.songLine(`${folder}/song.mp3`, " - song", "100.0%", songUrl("song"));

  const first = await sandbox.run("index.js", { args: [sandbox.music], spotify });
  assert.match(first.output, /Incomplete: 2 of 3 artists/);
  assert.match(first.output, /^  spotify-library-checker --continue$/m);
  assert.equal(first.code, 1);
  assert.deepEqual(readLists(sandbox), {
    matches:
      sandbox.matchLine("Adele", "Adele - 19") +
      sandbox.matchLine("Muse/Absolution", "Muse - Absolution"),
    noMatches: "",
    songMatches: songLine("Adele/19") + songLine("Muse/Absolution"),
  });

  // It knows which folder it is, and it checks again the artist that it left half done
  answers["Absolution Muse"] = [foundAlbums("Muse - Absolution")];
  spotify.searches.length = 0;
  const second = await sandbox.run("index.js", { args: ["--continue"], spotify });
  assert.match(second.output, /^Checking artist: Muse \(2 of 3\)$/m);
  assert.match(second.output, /^Checking artist: Radiohead \(3 of 3\)$/m);
  assert.match(second.output, /Processing complete!/);
  assert.equal(second.code, 0);
  assert.deepEqual(spotify.searches, [
    "Absolution Muse",
    "Showbiz Muse",
    "song Muse",
    "Kid A Radiohead",
  ]);
  const complete = {
    matches:
      sandbox.matchLine("Adele", "Adele - 19") +
      sandbox.matchLine("Muse/Absolution", "Muse - Absolution") +
      sandbox.matchLine("Radiohead", "Radiohead - Kid A"),
    noMatches: `${path.join(sandbox.music, "Muse", "Showbiz")}\n`,
    songMatches:
      songLine("Adele/19") + songLine("Muse/Absolution") + songLine("Radiohead/Kid A"),
  };
  assert.deepEqual(readLists(sandbox), complete);

  // There is nothing left
  spotify.searches.length = 0;
  const third = await sandbox.run("index.js", {
    args: ["--continue", sandbox.music],
    spotify,
  });
  assert.match(third.output, /Processing complete!\nSpotify has all the songs of 3 albums\.\n/);
  assert.deepEqual(spotify.searches, []);
  assert.deepEqual(readLists(sandbox), complete);
});

test("goes on with the artists that are new since the last check", async (t) => {
  const sandbox = createSandbox(t);
  sandbox.saveConfig(JSON.stringify(credentials));
  // With only one, its folder could be the one of the music
  sandbox.addFolders("Adele/19", "Adele/21");
  const spotify = await startFakeSpotify(t, {
    "19 Adele": [foundAlbums("Adele - 19")],
    "Hysteria Muse": [foundTracks("Muse - Hysteria")],
  });
  await sandbox.run("index.js", { args: [sandbox.music], spotify });

  // Without any album
  sandbox.addFiles("Muse/Hysteria.mp3");
  const { output } = await sandbox.run("index.js", { args: ["--continue"], spotify });
  assert.deepEqual(output.match(/Checking artist: .*/g), ["Checking artist: Muse (2 of 2)"]);
  assert.equal(
    sandbox.readReport("spotify_matches.txt"),
    sandbox.matchLine("Adele/19", "Adele - 19") + sandbox.matchLine("Muse")
  );
});

test("goes on with the music that is new in the artists that it checked", async (t) => {
  const sandbox = createSandbox(t);
  sandbox.saveConfig(JSON.stringify(credentials));
  sandbox.addFolders("Adele/19", "Blur/13", "Muse/Absolution");
  sandbox.addFiles("Radiohead/Kid A/Optimistic.mp3", "Radiohead/My Demos/a.mp3");
  const found = (name) => Array(2).fill(foundAlbums(name));
  const spotify = await startFakeSpotify(t, {
    "19 Adele": found("Adele - 19"),
    "21 Adele": found("Adele - 21"),
    "13 Blur": found("Blur - 13"),
    "Absolution Muse": found("Muse - Absolution"),
    "Kid A Radiohead": found("Radiohead - Kid A"),
    "Radiohead - Kid A": Array(2).fill(foundSongs("Radiohead - Optimistic")),
  });
  const run = (...args) => sandbox.run("index.js", { args, spotify });
  await run(sandbox.music);
  const { matches } = readLists(sandbox);
  assert.equal(
    matches,
    sandbox.matchLine("Adele", "Adele - 19") +
      sandbox.matchLine("Blur", "Blur - 13") +
      sandbox.matchLine("Muse", "Muse - Absolution") +
      sandbox.matchLine("Radiohead/Kid A", "Radiohead - Kid A")
  );

  // An album, a picture, a song in a complete album, and another one that is not there
  sandbox.addFiles(
    "Adele/21/song.mp3",
    { name: "Blur/13/cover.jpg", content: "" },
    "Muse/Absolution/song.mp3",
    "Radiohead/Kid A/My Remix.mp3"
  );
  const { output } = await run("--continue");
  assert.deepEqual(output.match(/Checking artist: .*/g), [
    "Checking artist: Adele (3 of 4)",
    "Checking artist: Radiohead (4 of 4)",
  ]);
  assert.equal(
    sandbox.readReport("spotify_matches.txt"),
    sandbox.matchLine(
      "Adele",
      "Adele - 19, 21",
      "100.0%",
      artistUrl("Adele")
    ) +
      sandbox.matchLine("Blur", "Blur - 13") +
      sandbox.matchLine("Muse", "Muse - Absolution")
  );

  // There is nothing new now
  spotify.searches.length = 0;
  await run("--continue");
  assert.deepEqual(spotify.searches, []);
});

test(
  "goes on until the end with the songs that the reports cannot hold",
  { skip: process.platform === "win32" && "Its folders cannot have these names" },
  async (t) => {
    const sandbox = createSandbox(t);
    sandbox.saveConfig(JSON.stringify(credentials));
    sandbox.addFiles("Muse/Absolution/Hys\tteria.mp3");
    const spotify = await startFakeSpotify(t, {
      "Absolution Muse": [foundAlbums("Muse - Absolution")],
      "Muse - Absolution": [foundSongs("Muse - Hysteria")],
    });
    await sandbox.run("index.js", { args: [sandbox.music], spotify });
    spotify.searches.length = 0;
    const { output, code } = await sandbox.run("index.js", {
      args: ["--continue", sandbox.music],
      spotify,
    });
    assert.deepEqual(spotify.searches, [], output);
    assert.equal(code, 0);
  }
);

test("does not repeat an artist whose folder has another name now", async (t) => {
  const sandbox = createSandbox(t);
  sandbox.saveConfig(JSON.stringify(credentials));
  sandbox.addFolders("Adele/19", "muse/Showbiz", "radio head/Kid A");
  const spotify = await startFakeSpotify(t, {
    "19 Adele": [foundAlbums("Adele - 19")],
    "Showbiz muse": [foundAlbums("Muse - Showbiz")],
    "Showbiz Muse": [foundAlbums("Muse - Showbiz")],
    "Kid A radio head": [foundAlbums("Radiohead - Kid A")],
    "Kid A Radiohead": [foundAlbums("Radiohead - Kid A")],
  });
  await sandbox.run("index.js", { args: [sandbox.music], spotify });
  const marked = path.join(sandbox.music, "muse", "Showbiz");
  fs.writeFileSync(path.join(sandbox.cwd, "review.txt"), `${marked}\tdelete\n`);
  // Most systems find the first one with both names
  for (const [before, now] of [["muse", "Muse"], ["radio head", "Radiohead"]]) {
    fs.renameSync(path.join(sandbox.music, before), path.join(sandbox.music, now));
  }
  await sandbox.run("index.js", { args: ["--continue"], spotify });
  assert.equal(
    sandbox.readReport("spotify_matches.txt"),
    ["Adele - 19", "Muse - Showbiz", "Radiohead - Kid A"]
      .map((name) => sandbox.matchLine(name.split(" - ")[0], name))
      .join("")
  );

  // What the user decided about the other name does not count, so it does not delete it
  const { output } = await sandbox.run("spotify-checker-delete.js", { answers: ["y"] });
  assert.match(output, /You marked nothing to delete/);
  assert.deepEqual(fs.readdirSync(sandbox.trash), []);
});

test("cannot go on without the lists of a check", async (t) => {
  const { code, output } = await createSandbox(t).run("index.js", {
    args: ["--continue"],
  });
  assert.match(output, /There is no check to go on with/);
  assert.equal(code, 1);
});

test("goes on in another music folder with new lists", async (t) => {
  const sandbox = createSandbox(t);
  sandbox.saveConfig(JSON.stringify(credentials));
  sandbox.addFolders("Old/Muse/Absolution", "New/Muse/Absolution");
  sandbox.saveReports(["Old/Muse/Absolution"]);
  const spotify = await startFakeSpotify(t, {
    "Absolution Muse": [foundAlbums("Muse - Absolution")],
  });
  const folder = path.join(sandbox.music, "New");
  await sandbox.run("index.js", { args: ["--continue", folder], spotify });
  assert.equal(
    sandbox.readReport("spotify_matches.txt"),
    sandbox.matchLine("New/Muse", "Muse - Absolution")
  );
});

test("says how to go on only if there are lists of that folder", async (t) => {
  const sandbox = createSandbox(t);
  sandbox.saveConfig(JSON.stringify(credentials));
  sandbox.addFolders("Old/Adele/19", "Old/Blur/13", "New/Muse/Absolution");
  const spotify = await startFakeSpotify(t, {
    "13 Blur": [quotaExceeded()],
    "Absolution Muse": [quotaExceeded(), quotaExceeded(), quotaExceeded()],
  });
  const run = async (...args) => {
    const { output } = await sandbox.run("index.js", { args, spotify });
    assert.match(output, /The lists stay as they were/);
    return /, run this in this same folder:\n  spotify-library-checker --continue$/m.test(
      output
    );
  };

  const folder = path.join(sandbox.music, "New");
  assert.equal(await run(folder), false);
  sandbox.saveReports(["Old/Adele"]);
  assert.equal(await run(folder), false);
  assert.equal(await run("--continue", folder), false);
  assert.equal(await run("--continue"), true);
});

test(
  "stops with Ctrl+C, and keeps what it found",
  { skip: process.platform === "win32" && "Windows has no such signal" },
  async (t) => {
    for (const terminal of [false, true]) {
      const sandbox = createSandbox(t);
      sandbox.saveConfig(JSON.stringify(credentials));
      sandbox.addFolders("Adele/19", "Muse/Absolution", "Muse/Showbiz", "Radiohead/Kid A");
      const spotify = await startFakeSpotify(t, {
        "19 Adele": [foundAlbums("Adele - 19")],
        "Absolution Muse": [foundAlbums("Muse - Absolution")],
        "Showbiz Muse": [never],
      });
      const { code, signal, output } = await sandbox.run("index.js", {
        args: [sandbox.music],
        spotify,
        terminal,
        // In the middle of an artist, that goes in no list
        stopAt: /Absolution/,
      });
      assert.match(output, /Stopped: 2 of 3 artists are left/);
      assert.match(output, /^  spotify-library-checker --continue$/m);
      assert.doesNotMatch(output, /Error|Processing complete/);
      // It is the same for a terminal if the last one comes when it has already ended
      assert.ok(code === 130 || signal === "SIGINT", `${code} ${signal}`);
      assert.equal(
        sandbox.readReport("spotify_matches.txt"),
        sandbox.matchLine("Adele", "Adele - 19")
      );
      assert.equal(sandbox.readReport("no_matches.txt"), "");
    }
  }
);

test(
  "ends with another Ctrl+C if something does not answer",
  { skip: process.platform === "win32" && "Windows has no such signal" },
  async (t) => {
    const sandbox = createSandbox(t);
    sandbox.saveConfig(JSON.stringify(credentials));
    sandbox.addFolders("Muse/Absolution");
    // Nobody reads this one, so writing there never ends
    execFileSync("mkfifo", [path.join(sandbox.cwd, "spotify_matches.txt.new")]);
    const { signal } = await sandbox.run("index.js", {
      args: [sandbox.music],
      spotify: await startFakeSpotify(t),
      stopAt: /✗ Absolution/,
    });
    assert.equal(signal, "SIGINT");
  }
);

test("keeps the last lists until it finds something", async (t) => {
  const sandbox = createSandbox(t);
  sandbox.addFolders("Muse/Absolution");
  sandbox.saveReports(["Muse"]);
  const lists = readLists(sandbox);
  const run = async (answers, config = credentials) => {
    sandbox.saveConfig(JSON.stringify(config));
    const spotify = await startFakeSpotify(t, answers);
    return sandbox.run("index.js", { args: [sandbox.music], spotify });
  };

  const rejected = await run({}, { ...credentials, clientSecret: "wrong" });
  assert.match(rejected.output, /Spotify answered 400/);
  assert.deepEqual(readLists(sandbox), lists);

  // Because of something that ends the check, or only leaves out each artist
  for (const failure of [quotaExceeded(), failed(400, "Query too long")]) {
    const { output } = await run({ "Absolution Muse": [failure] });
    assert.match(output, /Incomplete: 1 of 1 .* The lists stay as they were/);
    assert.deepEqual(readLists(sandbox), lists);
  }

  // Not finding anything is a result too
  await run({ "Absolution Muse": [foundAlbums()] });
  assert.deepEqual(readLists(sandbox), {
    matches: "",
    noMatches: `${path.join(sandbox.music, "Muse")}\n`,
    songMatches: "",
  });
  assert.deepEqual(
    fs.readdirSync(sandbox.cwd).filter((name) => name.endsWith(".new")),
    []
  );
});

test(
  "says it at once if it cannot write the lists",
  {
    skip:
      (process.platform === "win32" || process.getuid() === 0) &&
      "Permissions do not stop this user",
  },
  async (t) => {
    const sandbox = createSandbox(t);
    sandbox.saveConfig(JSON.stringify(credentials));
    sandbox.addFolders("Muse/Absolution");
    const spotify = await startFakeSpotify(t);
    fs.chmodSync(sandbox.cwd, 0o500);
    const { code, output } = await sandbox.run("index.js", {
      args: [sandbox.music],
      spotify,
    });
    fs.chmodSync(sandbox.cwd, 0o700);
    assert.match(output, /Cannot write the lists in .*cwd/);
    assert.equal(code, 1);
    assert.deepEqual(spotify.searches, []);
  }
);
