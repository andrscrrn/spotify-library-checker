// Folders for the albums with several artists. On Spotify those albums are by
// "Various Artists".
const VARIOUS_ARTISTS = simplifyAll([
  "Various Artists", "Various Artist", "Various", "VA",
  "Varios Artistas", "Varios",
  "Compilations", "Compilation", "Compilaciones", "Recopilaciones",
  "Soundtracks", "Soundtrack", "OST",
  "Bandas Sonoras", "Banda Sonora", "BSO",
]);

// Other folders that are common in a music library but are not an artist. Spotify
// has artists with many of these names, so they would be offered for deletion.
const NOT_ARTISTS = simplifyAll([
  "Unknown Artist", "Unknown Artists", "Unknown",
  "Artista Desconocido", "Desconocido",
  "Music", "Música", "iTunes", "GarageBand", "Downloads", "Descargas",
  "Audiobooks", "Audiolibros", "Podcasts", "Playlists",
  "Singles", "Sencillos", "Misc", "Other", "Others", "Otros",
]);

// Folders for the songs that do not say their album
const NOT_ALBUMS = simplifyAll([
  "Unknown Album", "Unknown", "Álbum Desconocido", "Desconocido",
]);

// Words that only tell the edition of an album or a song. Others, such as "live" or
// "remix", tell that it is a different one.
const EDITION_WORDS = simplifyAll([
  "disc", "disk", "CD", "EP", "single", "album", "promo", "US", "UK",
  "edition", "version", "deluxe", "super", "special", "limited", "expanded",
  "collector's", "anniversary", "remaster", "remastered", "mono", "stereo",
  "bonus", "track", "tracks", "explicit",
  "the", "original", "music", "from", "motion", "picture", "soundtrack", "OST",
]);

const MIN_SIMILARITY = 0.8;

// Number of a song at the start of its file, such as "1-09" or "03."
const SONG_NUMBER = /^(?:\d+[-.])?\d+[\s._-]+(?=\S)/;

// Guests of a song, such as "(feat. Someone)" or "ft. Someone", but not the end of
// "Little Feat". With them, Spotify often does not find a song that it has.
const GUESTS =
  /[([]\s*(?:feat|ft|featuring)\b[^()[\]]*[)\]]?|\s(?:feat|ft|featuring)\b[^()[\]]*[^()[\]\s.]/gi;

// Reduce a name to its letters and numbers, without case or accents, which are
// \u0300 to \u036f. So "V.A." is like "V_A", and "Matt & Kim" like "Matt and Kim".
function simplify(name) {
  return name
    .normalize("NFD")
    .replace(/[&+]/g, "and")
    .replace(/[\u0300-\u036f]|[^\p{L}\p{M}\p{N}]/gu, "")
    .toLowerCase();
}

function simplifyAll(names) {
  return new Set(names.map(simplify));
}

// Check if two names only differ in case, accents, symbols or spaces
function isSameName(name1, name2) {
  const simplified = simplify(name1);
  return simplified !== "" && simplified === simplify(name2);
}

export function isArtist(name) {
  const simplified = simplify(name);
  return !VARIOUS_ARTISTS.has(simplified) && !NOT_ARTISTS.has(simplified);
}

// Calculate similarity between two strings
export function calculateSimilarity(str1, str2) {
  const s1 = str1.toLowerCase();
  const s2 = str2.toLowerCase();
  if (s1 === s2) return 1;

  // It is less than 1 so that an artist with the exact name goes first
  if (isSameName(str1, str2)) return 0.99;

  // If one string is an exact substring of the other, check length ratio
  if (s1.includes(s2) || s2.includes(s1)) {
    const ratio =
      Math.min(s1.length, s2.length) / Math.max(s1.length, s2.length);
    return ratio;
  }

  return 0;
}

// Find the artist with the most similar name, or null if none is close enough
export function findBestMatch(artistName, artists) {
  if (!isArtist(artistName)) return null;

  let bestMatch = null;
  let highestSimilarity = 0;

  for (const artist of artists) {
    // The folder can be a copy, such as "Various Artists 2"
    if (!isArtist(artist.name)) continue;

    // Programs such as iTunes write "_" for the characters that a folder cannot
    // have, like "/" or "?". Take each one as the symbol or space that the artist
    // has in that position, but never as a letter or a number.
    const name = artistName.replace(/_/g, (char, i) =>
      /[\p{P}\p{S}\s]/u.test(artist.name[i]) ? artist.name[i] : char
    );
    const similarity = calculateSimilarity(artist.name, name);
    if (similarity > highestSimilarity) {
      highestSimilarity = similarity;
      bestMatch = artist;
    }
  }

  // Only consider it a match if similarity is above 0.8 (80%)
  if (bestMatch && highestSimilarity >= MIN_SIMILARITY) {
    return { artist: bestMatch, similarity: highestSimilarity };
  }

  return null;
}

// Get the words to search for an album, or null if its folders do not say what
// album it is
export function getAlbumQuery(artistName, albumName) {
  const isVarious = VARIOUS_ARTISTS.has(simplify(artistName));
  if (NOT_ALBUMS.has(simplify(albumName))) return null;
  if (!isArtist(artistName) && !isVarious) return null;

  // Spotify has all the discs of an album together
  const album = albumName.replace(/(?:[([]+|- )(?:dis[ck]|cd) ?\d+[)\]]*/i, "");
  const artist = isVarious ? "" : artistName.replace(GUESTS, "");
  return cleanQuery(`${album} ${artist}`);
}

// Get the words to search for a song, or null if nothing says its artist
export function getSongQuery(artistName, song) {
  const artist = getArtist(artistName, song);
  if (!artist) return null;

  // The number goes last, because "1999 (feat. Someone)" does not have one
  const title = getFileTitle(song.name)
    .replace(GUESTS, "")
    .replace(SONG_NUMBER, "");
  return cleanQuery(`${title} ${artist.replace(GUESTS, "")}`);
}

function cleanQuery(query) {
  return query.replace(/[_\s]+/g, " ").trim();
}

// Find the albums with a similar name by the same artist, the most similar first
export function findAlbums(artistName, albumName, albums) {
  const matches = [];

  for (const album of albums) {
    const artistMatch = findAuthor(artistName, album.artists);
    if (!artistMatch) continue;

    const similarity = Math.min(
      artistMatch.similarity,
      compareTitles(albumName, album.name)
    );
    if (similarity > 0) {
      matches.push({ album, artist: artistMatch.artist, similarity });
    }
  }

  return matches.sort((a, b) => b.similarity - a.similarity);
}

// Look for the songs of a folder among the ones of an album. Returns the similarity of
// the least similar one, the ones that are there, each one with its `track` and its
// similarity, and the ones that are not. These have `other` if there is a song with
// the same title that is not the same one.
export function compareSongs(songs, tracks) {
  const found = [];
  const missing = [];
  let similarity = 1;

  for (const song of songs) {
    let best = null;
    let other;
    for (const track of tracks) {
      const title = compareFileTitle(song.name, track);
      if (title === 0) continue;

      const match = {
        track,
        similarity: Math.min(title, compareRecording(song, track)),
      };
      if (isBetter(song, match, best)) best = match;
      other ??= track;
    }

    if (best?.similarity > 0) {
      found.push({ song, ...best });
      similarity = Math.min(similarity, best.similarity);
    } else {
      missing.push({ ...song, other });
    }
  }

  return { found, missing, similarity };
}

// Find a song by the same artist in the results of a search, or null if there is
// none. The similarity is 0 if there is only one with the same title that is not the
// same one.
export function findSong(artistName, song, tracks) {
  const artist = getArtist(artistName, song);
  if (!artist) return null;

  let bestMatch = null;
  for (const track of tracks) {
    const title = compareFileTitle(song.name, track);
    const artistMatch = findAuthor(artist, track.artists);
    if (title === 0 || !artistMatch) continue;

    const similarity = Math.min(
      title,
      artistMatch.similarity,
      compareRecording(song, track)
    );
    const match = { track, artist: artistMatch.artist, similarity };
    if (isBetter(song, match, bestMatch)) bestMatch = match;
  }

  return bestMatch;
}

// Get the artist of a song: the one that its file says, or else the one of its folder
function getArtist(artistName, song) {
  return [song.artist, artistName].find((name) => name && isArtist(name));
}

// Spotify also lists songs that cannot be played in any country
export function isPlayable({ available_markets: markets }) {
  return markets?.length !== 0;
}

// Check if a match is better than the best one so far. Of two with the same similarity,
// the one with the closest length is more likely to be the same recording.
function isBetter(song, match, best) {
  if (!best) return true;
  if (match.similarity !== best.similarity) {
    return match.similarity > best.similarity;
  }
  return getDifference(song, match.track) < getDifference(song, best.track);
}

// Get how many seconds longer or shorter a song is on Spotify
function getDifference(song, track) {
  return Math.abs(song.seconds - track.duration_ms / 1000);
}

// Compare how long a song lasts here and on Spotify. With the same title it can still
// be another recording, such as a live one, and those have another length.
function compareRecording(song, track) {
  if (!isPlayable(track)) return 0;

  const difference = getDifference(song, track);
  if (difference <= 3) return 1;
  // It can be the silence at the end, or not
  return difference <= 10 ? 0.9 : 0;
}

function getFileTitle(file) {
  return file.replace(/\.[^.]+$/, "");
}

// Calculate similarity between the name of a file and the title of a song
function compareFileTitle(file, track) {
  const name = getFileTitle(file);
  // The number at the start can also be part of the title
  const titles = [name.replace(SONG_NUMBER, ""), name];

  return Math.max(
    ...titles.map((title) => {
      const [first, ...rest] = title.split(" - ");
      const hasArtist = track.artists.some((artist) =>
        isSameName(first, artist.name)
      );
      // With more than two different letters it can be another song, such as the
      // "Allegro" and the "Andante" of the same concerto
      return compareTitles(
        hasArtist && rest.length > 0 ? rest.join(" - ") : title,
        track.name,
        2
      );
    })
  );
}

// Find an artist among the ones of an album or a song. The title has to match too, so
// this accepts more than when there is only an artist.
function findAuthor(artistName, artists) {
  if (VARIOUS_ARTISTS.has(simplify(artistName))) {
    const artist = artists.find(({ name }) =>
      VARIOUS_ARTISTS.has(simplify(name))
    );
    return artist ? { artist, similarity: 1 } : null;
  }

  const match = findBestMatch(artistName, artists);
  if (match) return match;

  // Spotify lists the artists of "A & B" or "A feat. B" one by one, and there can be
  // more or less. But if each side has one that the other does not, it is another
  // version, such as an "Ave Maria" by the same composer and another singer.
  const names = artistName.split(
    /\s*[,/]\s*|\s+(?:&|\+|and|y|feat\.?|ft\.?|featuring|vs\.?|with)\s+/i
  );
  const listed = simplify(artists.map(({ name }) => name).join());
  const isSameGroup =
    names.every((name) => listed.includes(simplify(name))) ||
    artists.every(({ name }) => simplify(artistName).includes(simplify(name)));

  for (const artist of artists) {
    const similarity =
      isSameGroup && names.some((name) => isSameName(name, artist.name))
        ? 0.9
        : compareSpelling(artistName, artist.name);
    if (similarity >= MIN_SIMILARITY) return { artist, similarity };
  }

  return null;
}

// Calculate the part of a name that stays the same after changing, adding and
// removing letters to get the other one (Levenshtein distance), or 0 if it takes too
// many changes
function compareSpelling(name1, name2, maxChanges = Infinity) {
  const s1 = simplify(name1);
  const s2 = simplify(name2);
  if (!s1 || !s2) return 0;

  let distances = Array.from({ length: s2.length + 1 }, (_, i) => i);
  for (let i = 1; i <= s1.length; i++) {
    const previous = distances;
    distances = [i];
    for (let j = 1; j <= s2.length; j++) {
      distances[j] = Math.min(
        previous[j] + 1,
        distances[j - 1] + 1,
        previous[j - 1] + (s1[i - 1] === s2[j - 1] ? 0 : 1)
      );
    }
  }

  const changes = distances[s2.length];
  if (changes > maxChanges) return 0;
  return 1 - changes / Math.max(s1.length, s2.length);
}

// Calculate similarity between the titles of two albums or two songs, or 0 if they
// are different
function compareTitles(title1, title2, maxChanges) {
  if (title1.toLowerCase() === title2.toLowerCase()) return 1;
  if (isSameName(title1, title2)) return 0.99;

  const a = splitTitle(title1);
  const b = splitTitle(title2);
  if (a.notes !== b.notes) return 0;
  if (isSameName(a.name, b.name)) return 0.99;

  // One of them can be misspelled, but "Vol. 2" is never "Vol. 3"
  if (getNumbers(a.name) !== getNumbers(b.name)) return 0;
  const similarity = compareSpelling(a.name, b.name, maxChanges);
  return similarity >= MIN_SIMILARITY ? similarity : 0;
}

// Separate the name of an album or a song from its notes, which go in brackets or
// after a dash. Leaves out the ones that only tell the edition, such as "[Disc 2]",
// "(10th Anniversary Edition)" or " - EP", and the guests, such as "(feat. Someone)".
function splitTitle(title) {
  const notes = [];
  const name = title
    .replace(GUESTS, "")
    .replace(
      /[([]+[^()[\]]+[)\]]+|\s[-/]\s(?:(?!\s[-/]\s)[^()[\]])+/g,
      (note) => {
        if (!isEdition(note)) notes.push(note);
        return "";
      }
    );

  return { name, notes: simplify(notes.join("")) };
}

function isEdition(note) {
  const words = note
    .split(/[\s/-]+/)
    .map((word) => simplify(word).replace(/\d+(?:st|nd|rd|th)?/, ""))
    .filter(Boolean);
  return words.length > 0 && words.every((word) => EDITION_WORDS.has(word));
}

// Get the numbers in a title, also the Roman ones
function getNumbers(title) {
  const numbers = title.toLowerCase().match(/\d+|\b[ivx]+\b/g) ?? [];
  return numbers.map((number) => Number(number) || number).join();
}
