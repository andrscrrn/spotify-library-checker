import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateSimilarity,
  compareSongs,
  findAlbums,
  findBestMatch,
  findSong,
  getAlbumQuery,
  getSongQuery,
} from "../lib/matching.js";
import { foundAlbums, foundTracks } from "./helpers/fake-spotify.js";

const artists = (...names) => names.map((name) => ({ name }));
// Each album as "Artist - Album" or "Artist, Artist - Album"
const albums = (...texts) => foundAlbums(...texts).body.albums.items;
// The same for songs, which last 200 seconds
const songs = (...texts) => foundTracks(...texts).body.tracks.items;
const findBestAlbum = (...args) => findAlbums(...args)[0] ?? null;

test("equal names are fully similar, whatever the case", () => {
  assert.equal(calculateSimilarity("Radiohead", "Radiohead"), 1);
  assert.equal(calculateSimilarity("RADIOHEAD", "radiohead"), 1);
});

test("a name inside another is as similar as its share of the length", () => {
  assert.equal(calculateSimilarity("The Beatles", "Beatles"), 7 / 11);
  assert.equal(calculateSimilarity("Beatles", "The Beatles"), 7 / 11);
});

test("names that do not contain each other are not similar", () => {
  assert.equal(calculateSimilarity("Radiohead", "Portishead"), 0);
});

test("names with other accents, symbols or spaces are almost equal", () => {
  for (const [folder, artist] of [
    ["Los Ángeles Negros", "Los Angeles Negros"],
    ["Choc-Quib-Town", "ChocQuibTown"],
    ["Matt & Kim", "Matt and Kim"],
    ["Johnny Marr & The Healers", "Johnny Marr + The Healers"],
  ]) {
    assert.equal(calculateSimilarity(folder, artist), 0.99, folder);
  }
});

test("names with other letters are not almost equal", () => {
  // These have no letters at all
  assert.equal(calculateSimilarity("!!!", "???"), 0);
  // And in Japanese the marks are not accents: these are "kaka" and "gaga"
  assert.equal(calculateSimilarity("カカ", "ガガ"), 0);
});

test("prefers the artist with the exact name", () => {
  const [similar, exact] = artists("Zenit", "Zénit");
  assert.equal(findBestMatch("Zénit", [similar, exact]).artist, exact);
  assert.equal(findBestMatch("Zénit", [similar]).artist, similar);
});

test("picks the most similar artist, not the first one", () => {
  const [tribute, original] = artists("Radiohead Live", "Radiohead");
  assert.deepEqual(findBestMatch("Radiohead", [tribute, original]), {
    artist: original,
    similarity: 1,
  });
});

test("picks the first artist when several are equally similar", () => {
  const [first, second] = artists("Nirvana", "NIRVANA");
  assert.equal(findBestMatch("Nirvana", [first, second]).artist, first);
});

test("accepts a similarity of exactly 80% and nothing below", () => {
  // 8 of 10 letters, and 7 of 9
  assert.equal(findBestMatch("abcdefgh", artists("abcdefghij")).similarity, 0.8);
  assert.equal(findBestMatch("abcdefg", artists("abcdefghi")), null);
});

test("takes an underscore as the symbol or space that the artist has there", () => {
  for (const [folder, artist] of [
    ["AC_DC", "AC/DC"],
    ["Therapy_", "Therapy?"],
    ["M_A_R_R_S", "M|A|R|R|S"],
    ["Pink_Floyd", "Pink Floyd"],
    ["Under_Score", "Under_Score"],
  ]) {
    assert.equal(findBestMatch(folder, artists(artist))?.similarity, 1, folder);
  }
});

test("never takes an underscore as a letter or a number", () => {
  // Otherwise a folder named "___" would match every artist with three letters
  for (const [folder, artist] of [
    ["___", "Air"],
    ["___", "311"],
    ["AC_DC", "ACxDC"],
    ["Bj_rk", "Björk"],
  ]) {
    assert.equal(findBestMatch(folder, artists(artist)), null, folder);
  }
});

test("never matches a folder that is not an artist", () => {
  // Spotify can have artists with these names
  for (const name of [
    "Various Artists",
    "various artists",
    "VA",
    "V.A.",
    "V A",
    "Unknown Artist",
    "Música",
    "Musica",
    "GarageBand",
  ]) {
    assert.equal(findBestMatch(name, artists(name)), null, name);
  }

  // And artists with a name that is similar enough
  for (const [folder, artist] of [
    ["Downloads", "Download"],
    ["Various Artists 2", "Various Artists"],
  ]) {
    assert.equal(findBestMatch(folder, artists(artist)), null, folder);
  }
});

test("matches artists whose name only resembles one of those folders", () => {
  for (const name of [
    "Download",
    "Logic",
    "Roxy Music",
    "Unknown Mortal Orchestra",
  ]) {
    assert.equal(findBestMatch(name, artists(name))?.similarity, 1, name);
  }
});

test("finds nothing when Spotify returns no artists", () => {
  assert.equal(findBestMatch("Radiohead", []), null);
});

test("looks for an album by its name and its artist", () => {
  for (const [artist, album, query] of [
    ["Radiohead", "Kid A", "Kid A Radiohead"],
    ["AC_DC", "Who Made Who_", "Who Made Who AC DC"],
    // Spotify has all the discs together, and finds less with this in the search
    ["Pink Floyd", "The Wall [Disc 1]", "The Wall Pink Floyd"],
    ["Queen", "Greatest Hits (CD2)", "Greatest Hits Queen"],
    ["Queen", "Greatest Hits - Disk 2", "Greatest Hits Queen"],
    // The guests too
    ["Queen feat. Someone", "Jazz", "Jazz Queen"],
    ["Little Feat", "Dixie Chicken", "Dixie Chicken Little Feat"],
    // Other notes help to find the album
    ["Queen", "Jazz (Deluxe)", "Jazz (Deluxe) Queen"],
    // These folders do not have the name of an artist
    ["Various Artists", "Garden State", "Garden State"],
    ["Bandas Sonoras", "Juno", "Juno"],
  ]) {
    assert.equal(getAlbumQuery(artist, album), query);
  }
});

test("does not look for folders that do not say the album or the artist", () => {
  for (const [artist, album] of [
    ["Radiohead", "Unknown Album"],
    ["Radiohead", "Álbum desconocido"],
    ["Various Artists", "Unknown Album"],
    ["Unknown Artist", "Kid A"],
    ["Music", "Radiohead"],
  ]) {
    assert.equal(getAlbumQuery(artist, album), null, `${artist}/${album}`);
  }
});

test("finds the album with the same name and the same artist", () => {
  const [other, tribute, album] = albums(
    "Radiohead - Amnesiac",
    "Vitamin String Quartet - Kid A",
    "Radiohead - Kid A"
  );
  assert.deepEqual(findBestAlbum("Radiohead", "Kid A", [other, tribute, album]), {
    album,
    artist: album.artists[0],
    similarity: 1,
  });
  assert.equal(findBestAlbum("Radiohead", "Kid A", [other, tribute]), null);
  assert.equal(findBestAlbum("Radiohead", "Kid A", []), null);
});

test("an album is as similar as the least similar of its two names", () => {
  for (const [artist, album, found, similarity] of [
    ["radiohead", "KID A", "Radiohead - Kid A", 1],
    ["Mana", "Amar es combatir", "Maná - Amar es combatir", 0.99],
    ["Maná", "Donde jugaran los ninos_", "Maná - ¿Dónde jugarán los niños?", 0.99],
    ["Beatles1", "Help!", "Beatles10 - Help!", 8 / 9],
  ]) {
    const match = findBestAlbum(artist, album, albums(found));
    assert.equal(match?.similarity, similarity, found);
  }
});

test("sorts the albums from the most to the least similar", () => {
  const [misspelled, deluxe, remaster, other, exact] = albums(
    "Radiohead - OK Conputer",
    "Radiohead - OK Computer (Deluxe Edition)",
    "Radiohead - OK Computer (Remastered)",
    "Radiohead - Kid A",
    "Radiohead - OK Computer"
  );
  const found = [misspelled, deluxe, remaster, other, exact];
  assert.deepEqual(
    findAlbums("Radiohead", "OK Computer", found).map(({ album }) => album),
    [exact, deluxe, remaster, misspelled]
  );
});

test("finds other editions of the same album", () => {
  for (const [folder, album] of [
    ["The Wall [Disc 1]", "The Wall"],
    ["The Wall ((CD 2))", "The Wall (2011 Remaster)"],
    ["Nevermind", "Nevermind (30th Anniversary Super Deluxe Edition)"],
    ["Nevermind (US Version) [Bonus Tracks]", "Nevermind - Remastered 2011"],
    ["Fearless - EP", "Fearless"],
    ["Juno - Music From The Motion Picture", "Juno (Original Soundtrack)"],
    ["Requiem For A Dream", "Requiem for a Dream / OST"],
    // Without the notes these two are different
    ["(500) Days_ Music From The Picture", "(500) Days (Music from the Picture)"],
  ]) {
    const match = findBestAlbum("X", folder, albums(`X - ${album}`));
    assert.equal(match?.similarity, 0.99, folder);
  }
});

test("does not take a different album for another edition", () => {
  for (const [folder, album] of [
    ["Blackout!", "Blackout! 2"],
    ["Led Zeppelin", "Led Zeppelin II"],
    ["Punk-O-Rama Vol. 5", "Punk-O-Rama Vol. 10"],
    ["Kid A", "Kid A (Live)"],
    ["Fearless", "Fearless (Taylor's Version)"],
    ["Nevermind", "Nevermind (Karaoke Version)"],
    ["Weezer (Green Album)", "Weezer (Red Album)"],
    ["Hits (2)", "Hits (3)"],
    ["Our Favourite Songs Vol. II", "Our Favourite Songs Vol. III"],
    ["The Dark Side Of The Moon", "The Dark Side Of The Moon (Live)"],
    // Without the notes there is nothing left to compare
    ["(Deluxe Edition)", "(Remastered)"],
    ["!!!", "???"],
  ]) {
    const match = findBestAlbum("X", folder, albums(`X - ${album}`));
    assert.equal(match, null, folder);
  }
});

test("finds the albums that several artists made together", () => {
  for (const [folder, artist] of [
    ["Method Man And Redman", "Method Man, Redman"],
    ["Silvio Rodríguez y Luis Eduardo Aute", "Luis Eduardo Aute"],
    ["Lil Jon Feat. Three 6 Mafia", "Lil Jon"],
    ["Mark Lanegan, Isobel Campbell", "Isobel Campbell, Mark Lanegan"],
  ]) {
    const match = findBestAlbum(folder, "Album", albums(`${artist} - Album`));
    assert.equal(match?.similarity, 0.9, folder);
  }

  // The name of a band can have the same words
  const [half, whole] = albums("Simon - Hits", "Simon & Garfunkel - Hits");
  const match = findBestAlbum("Simon & Garfunkel", "Hits", [half, whole]);
  assert.equal(match.album, whole);
  assert.equal(findBestAlbum("Andy Summers", "Hits", albums("Summers - Hits")), null);
});

test("finds a misspelled artist only with the name of the album", () => {
  const find = (folder, artist) =>
    findBestAlbum(folder, "Album", albums(`${artist} - Album`))?.similarity;
  assert.equal(find("Café Tacuba", "Café Tacvba"), 0.9);
  assert.equal(findBestMatch("Café Tacuba", artists("Café Tacvba")), null);

  // One letter of 5 has changed, and one of 4
  assert.equal(find("Quen", "Queen"), 0.8);
  assert.equal(find("Muse", "Mus"), undefined);
  assert.equal(find("Metalica", "Metallica"), 1 - 1 / 9);
  assert.equal(find("Nirvanna", "Nirvana"), 1 - 1 / 8);
  assert.equal(find("!!!", "???"), undefined);
});

test("finds an album with a misspelled name", () => {
  for (const [folder, album, similarity] of [
    ["No Te Olvide Lo Que Yo Dije", "No Te Olvidé Lo Que Yo Te Dije", 1 - 2 / 23],
    ["The Spirit Of Apollo", "Spirit of Apollo", 1 - 3 / 17],
    // The same number written in another way
    ["Compilation Vol. 02", "Compilaton Vol. 2", 1 - 2 / 16],
  ]) {
    const match = findBestAlbum("X", folder, albums(`X - ${album}`));
    assert.equal(match?.similarity, similarity, folder);
  }
  assert.equal(findBestAlbum("X", "Kid A", albums("X - Kid B")), null);
});

// Similarity between a file and a song by Muse that lasts 200 seconds, or null if
// they are different
function compareSong(file, name, seconds = 200) {
  const tracks = [
    { name, artists: artists("Someone", "Muse"), duration_ms: 200_000 },
  ];
  const { missing, similarity } = compareSongs([{ name: file, seconds }], tracks);
  return missing.length === 0 ? similarity : null;
}

test("finds a song by the name of its file", () => {
  for (const [file, song] of [
    ["Uprising.mp3", "Uprising"],
    ["01 uprising.MP3", "Uprising"],
    ["1-01 Uprising.m4a", "Uprising"],
    ["01 - Uprising.flac", "Uprising"],
    ["01. Uprising.ogg", "Uprising"],
    ["01_Uprising.wav", "Uprising"],
    ["Muse - Uprising.mp3", "Uprising"],
    ["01 Muse - Uprising.mp3", "Uprising"],
    ["01 Exogenesis - Overture.mp3", "Exogenesis - Overture"],
    ["01 Muse.mp3", "Muse"],
    // A number can be part of the title
    ["06 19 de Junio.mp3", "19 de Junio"],
    ["19 de Junio.mp3", "19 de Junio"],
    ["03 1999.mp3", "1999"],
    ["1999.mp3", "1999"],
    ["02 Vol. 2.mp3", "Vol. 2"],
  ]) {
    assert.equal(compareSong(file, song), 1, file);
  }
  assert.equal(compareSong("02 Resistance.mp3", "Uprising"), null);
  assert.equal(compareSong("Queen - Uprising.mp3", "Uprising"), null);
});

test("finds other editions of the same song", () => {
  for (const [file, song] of [
    ["04 Que_ Como_.mp3", "¿Qué? ¿Cómo?"],
    ["06 Here Comes Your Man (Bonus Track).mp3", "Here Comes Your Man"],
    ["14 Sea Of Love.mp3", "Sea Of Love (Remastered Version)"],
    ["01 Help!.mp3", "Help! - Remastered 2009 / Mono"],
    ["01 About A Girl (Album Version).mp3", "About a Girl"],
    ["01 One [Explicit].mp3", "One"],
    ["06 No More Weapons.mp3", "No More Weapons (feat. Damian Marley)"],
    ["09 Skit (Live) (Featuring A, B And C).mp3", "Skit - Live"],
    ["09 Skit ft. A, B & C (Live).mp3", "Skit (Live)"],
    ["06 Karma Police (Live).mp3", "Karma Police - Live - Remastered 2017"],
    // Spotify cuts some names
    ["08 Talentosas (Featuring A, B & C).mp3", "Talentosas (feat. A, B"],
  ]) {
    assert.equal(compareSong(file, song), 0.99, file);
  }
});

test("does not take another version for the same song", () => {
  for (const [file, song] of [
    ["Lucas.mp3", "Lucas - En Vivo"],
    ["Una Triste Sonrisa (Acustico).mp3", "Una Triste Sonrisa"],
    ["Act A Fool (Radio Edit).mp3", "Act A Fool"],
    ["Hand Signs ft. Adlib (instrumental).mp3", "Hand Signs (feat. Adlib)"],
    ["Hand Signs (Kaskade Remix).mp3", "Hand Signs (Tiësto Remix)"],
    ["Interlude 1.mp3", "Interlude 2"],
    ["Shine On You Crazy Diamond, Pt. II.mp3", "Shine On You Crazy Diamond, Pt. I"],
    // These are similar enough without the note
    ["Somewhere Over The Rainbow.mp3", "Somewhere Over The Rainbow (Live)"],
    // Only a few letters are different
    ["Concerto RV 524 Allegro.mp3", "Concerto RV 524: Andante"],
    ["Metamorphosis One.mp3", "Metamorphosis Two"],
    ["Lo Estamos Pasando Muy Bien.mp3", "Lo Estamos Pasando Muy Mal"],
  ]) {
    assert.equal(compareSong(file, song), null, file);
  }
});

test("finds a song with a misspelled name", () => {
  for (const [file, song, similarity] of [
    ["Recuperando Lo Escencial.mp3", "Recuperando Lo Esencial", 1 - 1 / 22],
    ["1-07 Ni un te extraño.mp3", "Ni un Textraño", 1 - 1 / 13],
    ["1-02 Rollercoaster (Demo).mp3", "My Rollercoaster [Demo]", 1 - 2 / 15],
    ["Helo.mp3", "Hello", 0.8],
  ]) {
    assert.equal(compareSong(file, song), similarity, file);
  }
  assert.equal(compareSong("Ese Beso.mp3", "Esta Vez"), null);
});

test("does not take a song with another length for the same one", () => {
  const file = "01 Uprising.mp3";
  for (const [seconds, similarity] of [
    [200, 1],
    [197, 1],
    [203, 1],
    [196.9, 0.9],
    [190, 0.9],
    [210, 0.9],
    [189.9, null],
    [210.1, null],
  ]) {
    assert.equal(
      compareSong(file, "Uprising", seconds),
      similarity,
      `${seconds} seconds`
    );
  }
  // The least similar of the title and the length
  assert.equal(compareSong("Uprisng.mp3", "Uprising", 205), 1 - 1 / 8);

  // The file does not say its length
  assert.equal(compareSong(file, "Uprising", null), null);
});

test("does not count the songs that cannot be played in any country", () => {
  const [gone, available, unknown] = songs(
    "Muse - Uprising",
    "Muse - Uprising",
    "Muse - Uprising"
  );
  gone.available_markets = [];
  available.available_markets = ["CO"];

  const song = { name: "Uprising.mp3", seconds: 200 };
  const find = (...tracks) => findSong("Muse", song, tracks);
  assert.equal(find(gone, available).track, available);
  assert.equal(find(gone, available).similarity, 1);
  // Spotify does not say it
  assert.equal(find(gone, unknown).similarity, 1);
  assert.equal(find(gone).similarity, 0);
});

test("says which songs are not in the album", () => {
  const [two, three, four] = ["Two (Remastered)", "03 THREE", "04 Four"].map(
    (name) => ({ name: `${name}.mp3`, seconds: 200 })
  );
  const tracks = songs("X - One", "X - Two", "X - Three");
  assert.deepEqual(compareSongs([two, three, four], tracks), {
    found: [
      { song: two, track: tracks[1], similarity: 0.99 },
      { song: three, track: tracks[2], similarity: 1 },
    ],
    missing: [{ ...four, other: undefined }],
    similarity: 0.99,
  });
  assert.deepEqual(compareSongs([], tracks), {
    found: [],
    missing: [],
    similarity: 1,
  });

  // The first one with the same title, if none is the same song
  const long = { ...two, seconds: 300 };
  const [first, second] = songs("X - Two", "X - Two");
  const { missing } = compareSongs([long], [...tracks.slice(0, 1), first, second]);
  assert.deepEqual(missing, [{ ...long, other: first }]);
  assert.equal(missing[0].other, first);
});

test("of several songs with the same title takes the closest in length", () => {
  const tracks = songs("Muse - Two", "Muse - Two", "Muse - Two", "Muse - Two");
  const [far, close, exact, same] = tracks;
  far.duration_ms = 203_000;
  close.duration_ms = 201_000;
  exact.duration_ms = 200_000;
  same.duration_ms = 200_000;

  const song = { name: "Two.mp3", seconds: 200 };
  const findBest = (...tracks) => {
    const [{ track }] = compareSongs([song], tracks).found;
    assert.equal(findSong("Muse", song, tracks).track, track);
    return track;
  };
  assert.equal(findBest(far, close), close);
  assert.equal(findBest(close, far), close);
  assert.equal(findBest(far, exact, close, same), exact);

  // But first the most similar title
  close.name = "Two (Remastered)";
  assert.equal(findBest(close, far), far);
});

test("gets the words to search for a song", () => {
  for (const [folder, name, artist, query] of [
    ["Muse", "Uprising.mp3", undefined, "Uprising Muse"],
    ["AC_DC", "1-09 T.N.T_ (Live).m4a", undefined, "T.N.T (Live) AC DC"],
    ["Radiohead", "05 (Nice Dream).mp3", undefined, "(Nice Dream) Radiohead"],
    ["Prince", "1999 (feat. Someone).mp3", undefined, "1999 Prince"],
    // The one that the file says is the artist of the song
    ["Various Artists", "09 Let Go.mp3", "Frou Frou", "Let Go Frou Frou"],
    ["Zach Braff", "09 Let Go.mp3", "Frou Frou", "Let Go Frou Frou"],
    // Without the guests, but this is the name of a band
    ["Hits", "Uprising.mp3", "Muse Feat. Someone", "Uprising Muse"],
    ["Little Feat", "Willin'.mp3", undefined, "Willin' Little Feat"],
    ["Muse", "Uprising.mp3", "Unknown Artist", "Uprising Muse"],
    ["Compilations", "Uprising.mp3", undefined, null],
    ["Music", "Uprising.mp3", "Various Artists", null],
  ]) {
    assert.equal(getSongQuery(folder, { name, artist }), query);
  }
});

test("finds a song by its artist in any album", () => {
  const find = (folder, artist, ...found) =>
    findSong(
      folder,
      { name: "01 Uprising.mp3", artist, seconds: 200 },
      songs(...found.map((name) => `${name} - Uprising`))
    )?.similarity;

  assert.equal(find("Muse", undefined, "Someone", "Muse"), 1);
  assert.equal(find("Various Artists", "Muse", "Various Artists", "Muse"), 1);
  // If the file says another one, it is by that one
  assert.equal(find("Someone", "Muse", "Muse"), 1);
  assert.equal(find("Muse", "Someone", "Muse"), undefined);

  // Several artists, as the files write them
  assert.equal(find("Hits", "Muse/Someone", "Someone, Muse"), 0.9);
  assert.equal(find("Hits", "AC/DC", "AC/DC"), 1);
  assert.equal(
    find("Hits", "Someone, Muse & The Others", "Muse & The Others, Someone"),
    0.9
  );
  // Spotify can have more, or less
  assert.equal(find("Hits", "Muse & Someone", "Muse, Someone, Another"), 0.9);
  assert.equal(
    find("Hits", "Muse & The B & Someone", "Muse & The B, Someone, Another"),
    0.9
  );
  assert.equal(find("Hits", "Muse feat. Someone", "Muse"), 0.9);
  // But not others, because it would be another version
  assert.equal(find("Hits", "Muse & Someone", "Muse, Another"), undefined);

  assert.equal(find("Muse", undefined, "Someone"), undefined);
  assert.equal(find("Various Artists", undefined, "Various Artists"), undefined);
  assert.equal(find("Muse", undefined), undefined);
});

test("finds the most similar song in a search", () => {
  const tracks = songs(
    "Muse - Uprising (Live)",
    "Muse - Uprisin",
    "Muse - Uprising",
    "Someone, Muse - Uprising",
    "Muse - Uprising"
  );
  const [, , long, exact] = tracks;
  long.duration_ms = 205_000;
  const find = (seconds) =>
    findSong("Muse", { name: "Uprising.mp3", seconds }, tracks);

  // Of several with the same similarity, the first one
  const { track, artist, similarity } = find(200);
  assert.equal(track, exact);
  assert.equal(artist, exact.artists[1]);
  assert.equal(similarity, 1);
  assert.equal(find(207).track, long);
});

test("says that Spotify has a song with another length", () => {
  const tracks = songs("Muse - Hysteria", "Muse - Uprising");
  const find = (seconds) =>
    findSong("Muse", { name: "Uprising.mp3", seconds }, tracks);

  assert.equal(find(100).track, tracks[1]);
  assert.equal(find(100).similarity, 0);
  assert.equal(find(undefined).similarity, 0);
});

test("the albums with several artists have to be by Various Artists", () => {
  const [single, compilation] = albums("Juno - Juno", "Various Artists - Juno");
  for (const folder of ["Various Artists", "Compilations", "Bandas Sonoras"]) {
    assert.equal(findBestAlbum(folder, "Juno", [single]), null, folder);
    assert.deepEqual(
      findBestAlbum(folder, "Juno", [single, compilation]),
      { album: compilation, artist: compilation.artists[0], similarity: 1 },
      folder
    );
  }
  assert.equal(findBestAlbum("Juno", "Juno", [compilation]), null);
});
