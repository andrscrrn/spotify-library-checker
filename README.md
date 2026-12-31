# Spotify Music Library Checker

[![npm version](https://img.shields.io/npm/v/spotify-library-checker.svg)](https://www.npmjs.com/package/spotify-library-checker)
[![npm downloads](https://img.shields.io/npm/dm/spotify-library-checker.svg)](https://www.npmjs.com/package/spotify-library-checker)
[![Node.js version](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fandrscrrn%2Fspotify-library-checker%2Fmain%2Fpackage.json&query=%24.engines.node&label=node&color=brightgreen)](https://nodejs.org)
[![License](https://img.shields.io/npm/l/spotify-library-checker.svg)](https://github.com/andrscrrn/spotify-library-checker/blob/main/LICENSE)
[![PayPal](https://img.shields.io/badge/Donate-PayPal-blue.svg)](https://www.paypal.me/andrscrrn)

A Node.js utility to help you clean up your local music library by checking which artists and albums are available on Spotify. The tool scans your local music directory, looks for each album on Spotify, checks that it has all your songs, looks for the missing ones in the rest of Spotify, and helps you identify which folders you can delete if you're transitioning to Spotify streaming.

## Features

- Scans the artist folders in your music folder and the album folders inside them
- Uses Spotify's API to find each album, by its name and its artist
- Compares the title, the artist and the length of the songs in your folder with the ones on Spotify
- Looks one by one for the songs that the album does not have, and shows which ones are missing
- Implements smart name matching with similarity scoring
- Finds names that Spotify writes with other accents, symbols or spaces, and other editions of the same album or song, and gives them a similarity of 99%
- Finds albums that several artists made together, and artists, albums and songs with a misspelled name
- Generates reports of matches and non-matches
- Includes a safe deletion utility, which asks before it moves each folder to the trash

## Prerequisites

- Node.js (v22 or higher)
- A Spotify Developer account (Spotify requires Premium for the account that owns the app)

## Installation

You can install this tool globally using npm:

```bash
npm install -g spotify-library-checker
```

Or run it directly using npx:

```bash
npx -p spotify-library-checker spotify-library-checker-configure
npx spotify-library-checker "/path/to/your/music"
npx -p spotify-library-checker spotify-library-checker-delete
```

### Upgrading from Version 1

The commands, the configuration file and the format of the two lists are the same, but:

- It needs Node.js 22 or higher
- Run the check again before you delete anything. Version 1 only compared the names of the artists, so its list can have folders with songs that are not on Spotify
- The lists can have album folders now, not only artist folders
- Folders go to the trash instead of being deleted for good

## Configuration

Before using the tool, you need to configure your Spotify API credentials:

1. Get your Spotify API credentials:

   1. Go to [Spotify Developer Dashboard](https://developer.spotify.com/dashboard)
   2. Create a new application. It asks for a redirect URI, which this tool does not use, so `http://127.0.0.1:8000/callback` is fine
   3. Copy the Client ID and Client Secret from the settings of the application

2. Run the configuration command:

   ```bash
   spotify-library-checker-configure
   ```

   This will prompt you for your Spotify credentials and save them securely in `~/.spotify-library-checker/config.json`.

## Usage

### 1. Check Your Library Against Spotify

Run the command with your music directory path as an argument:

```bash
spotify-library-checker "/path/to/your/music/directory"
```

The directory should have a folder for each artist, with a folder for each album inside:

```
/path/to/your/music/directory
├── Radiohead
│   ├── Kid A
│   └── OK Computer
└── Various Artists
    └── Garden State
```

The Music app of macOS keeps its songs this way, usually in `~/Music/Music/Media.localized/Music`.

This will:

1. Scan the artist folders in the specified directory and the album folders inside them
2. Look for each album on Spotify and compare its songs with yours
3. Look for the other songs one by one: the ones that the album does not have, the ones of an album that Spotify does not have, and the ones in an artist folder without album folders
4. Generate two files in the folder where you run the command, in place of the ones of the last run:
   - `spotify_matches.txt`: Lists folders with matches on Spotify
   - `no_matches.txt`: Lists folders with no matches on Spotify

It makes one request at a time, because Spotify limits them, so a few hundred songs can take several minutes.

If Spotify has all the albums of an artist, or none of them, the artist folder is listed. If it only has some, each album folder is listed in its file.

An album is only a match if Spotify has all the songs in its folder, in that album or in any other. If some are missing, the command shows which ones:

```
Checking artist: Radiohead
  ✗ Kid A (2 of 11 songs missing on Spotify: 08 Idioteque.mp3 [6:13 here, 5:09 there], 11 My Demo.mp3)
  ✓ OK Computer
```

A song on Spotify is the same as yours if all of these are true:

- It has the title that your file has as its name. One with another name on Spotify counts as missing
- It is in the album of its folder, or it is by the artist that your file says, so the songs of a compilation can be found too. If the file does not say any, it is by the artist of the folder
- It is at most 10 seconds longer or shorter. With another length it is probably another recording, so it counts as missing and the command shows both lengths
- It can be played in some country. Spotify also lists songs that cannot be played anywhere, so these count as missing and the command says it. It does not know which ones can be played in your country

Images, texts and playlists are ignored. Any other file that is not a song, such as a video, counts as missing. If the similarity is below 99%, some name is not quite the same, or some song is more than 3 seconds longer or shorter, so check it before you delete the folder.

If something cannot be checked, for example because Spotify limits the requests, it is left out of both files and the command tells you how many artists are incomplete.

Spotify does not always give the same results for the same search, so a few folders can change from one day to another. If a folder is not a match, Spotify can still have it.

### 2. Delete Matched Folders (Optional)

If you want to delete the folders that have matches on Spotify, run this in the same folder where you ran the check:

```bash
spotify-library-checker-delete
```

This script will:

- Read the `spotify_matches.txt` file
- Ask for confirmation before moving each folder to the trash
- Show the match quality (similarity percentage) for each one

```
Move "OK Computer" to the trash (Spotify match: Radiohead - OK Computer, Similarity: 100.0%)? [y/N]
```

Answer `y` to move the folder, or press Enter to keep it.

You can recover a folder until you empty the trash, which is also when you get its space back. If a folder cannot be moved, for example because its drive has no trash, it stays where it is and the command says why.

It uses the trash of your system: macOS 15 or later, the local drives of Windows, or Linux with the `gio` command. It has only been tested on macOS so far, so on Windows and Linux try it first with a folder that you do not need.

The app that you play your music with can still show the songs of those folders, because it keeps its own list.

## Output Format

### spotify_matches.txt

Each line is a folder, with its columns separated by tabs:

```
/path/to/folder    Spotify Name    Spotify URL    Similarity%
```

The name is the artist and the album, such as `Radiohead - Kid A`, followed by the songs that were found outside it, such as `Radiohead - Kid A, Fog`. An artist folder has the names of all its albums, or only the artist if it has no album folders. If there is more than one name, the URL is the one of the artist.

### no_matches.txt

```
/path/to/folder
```

## Safety Features

- Similarity threshold of 80% to prevent false matches
- A folder is only listed as a match if Spotify has all its songs, with almost the same length. Other versions of a song, such as a live one or a remix, count as different songs
- An artist folder is only listed as a match if Spotify has all its albums and there are no other files next to them
- Common folders that are not an artist, such as "Various Artists", "Unknown Artist" or "Music", are never listed as matches. The albums inside "Various Artists" are checked one by one
- Confirmation prompt before moving each folder to the trash, from where you can recover it
- Full paths in log files for transparency
- Error handling and logging
- Directory existence validation
- Directory path validation
- Secure credential storage in user's home directory

## Contributing

Feel free to submit issues and pull requests.

Run the tests with `npm test`, after `npm install`. They use local stand-ins for Spotify and for the trash, and temporary folders, so they need no credentials and never touch your music library. To check the real Spotify API with your saved credentials, run `npm run test:live`.

## License

[ISC](LICENSE)
