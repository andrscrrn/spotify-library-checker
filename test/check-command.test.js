import test from "node:test";
import assert from "node:assert/strict";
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
    matches: sandbox.readReport("spotify_matches.txt"),
    noMatches: sandbox.readReport("no_matches.txt"),
    songMatches: sandbox.readReport("song_matches.txt"),
    noMatchLine: (folder) => `${path.join(sandbox.music, folder)}\n`,
  };
}

test("asks for the music folder", async (t) => {
  const { code, output } = await createSandbox(t).run("index.js");
  assert.match(output, /Usage: spotify-library-checker \/path\/to\/music/);
  assert.equal(code, 1);
});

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
  assert.match(run.output, /artist: Radiohead\n  ✓ Kid A\n  ✗ My Mixtape\n/);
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
  sandbox.addFolders("Muse/Absolution", "Radiohead/Kid A");
  sandbox.addFiles("Radiohead/My Demo.mp3");
  // This is not a song, but a file that Finder creates
  fs.writeFileSync(path.join(sandbox.music, "Muse", ".DS_Store"), "");
  const spotify = await startFakeSpotify(t, {
    "Absolution Muse": [foundAlbums("Muse - Absolution")],
    "Kid A Radiohead": [foundAlbums("Radiohead - Kid A")],
  });

  await sandbox.run("index.js", { args: [sandbox.music], spotify });
  assert.equal(
    sandbox.readReport("spotify_matches.txt"),
    sandbox.matchLine("Muse", "Muse - Absolution") +
      sandbox.matchLine("Radiohead/Kid A", "Radiohead - Kid A")
  );
  assert.equal(sandbox.readReport("no_matches.txt"), "");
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
    /artist: Radiohead\n  ✗ 1 of 2 songs missing on Spotify: My Demo\.mp3\n/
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
  assert.equal(run.matches, "");
  assert.equal(run.noMatches, "");
  assert.equal(run.songMatches, "");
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
  assert.equal(run.matches, "");
  assert.equal(run.noMatches, "");
  assert.match(run.output, /Incomplete: 2 of 2 artists could not be checked/);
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
  assert.match(output, /Spotify answered 400: Invalid client/);
  assert.equal(code, 1);
  for (const report of reports) {
    assert.equal(sandbox.readReport(report), "earlier");
  }
});
