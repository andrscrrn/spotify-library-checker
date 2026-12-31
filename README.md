# Spotify Music Library Checker

[![npm version](https://img.shields.io/npm/v/spotify-library-checker.svg)](https://www.npmjs.com/package/spotify-library-checker)
[![npm downloads](https://img.shields.io/npm/dm/spotify-library-checker.svg)](https://www.npmjs.com/package/spotify-library-checker)
[![Tests](https://github.com/andrscrrn/spotify-library-checker/actions/workflows/publish.yml/badge.svg?branch=main)](https://github.com/andrscrrn/spotify-library-checker/actions/workflows/publish.yml)
[![Node.js version](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fandrscrrn%2Fspotify-library-checker%2Fmain%2Fpackage.json&query=%24.engines.node&label=node&color=brightgreen)](https://nodejs.org)
[![License](https://img.shields.io/npm/l/spotify-library-checker.svg)](https://github.com/andrscrrn/spotify-library-checker/blob/main/LICENSE)
[![PayPal](https://img.shields.io/badge/Donate-PayPal-blue.svg)](https://www.paypal.me/andrscrrn)

Moving from your own music files to Spotify? This tool finds which of your albums are there, song by song, so that you can delete the ones that you do not need anymore. You listen to each file next to the one on Spotify, you decide, and only what you mark goes to the trash.

![The page, with the songs of an album next to the ones on Spotify and a player for each version](https://raw.githubusercontent.com/andrscrrn/spotify-library-checker/main/docs/listen.png)

## Quick Start

1. Install [Node.js](https://nodejs.org), version 22 or higher. It is what runs this tool
2. Open a terminal, which is a window where you write commands. On macOS it is the app called Terminal, and on Windows it is Command Prompt
3. Paste this there and press Enter. If it asks to install the tool, answer `y`:

```bash
npx spotify-library-checker
```

It opens a page in your browser that takes you through everything, step by step. Leave the terminal open until you finish. To go on another day, open it and run the same again.

If you prefer the terminal, this does everything there, but without listening to the songs:

```bash
npx spotify-library-checker --cli
```

## Contents

- [Features](#features)
- [Installation](#installation)
- [In Your Browser](#in-your-browser)
- [In the Terminal](#in-the-terminal)
- [When a Song Is the Same](#when-a-song-is-the-same)
- [Output Format](#output-format)
- [Safety Features](#safety-features)
- [Contributing](#contributing)

## Features

- Does everything in a page of your browser or in the terminal, from choosing the music folder to moving to the trash what you decide
- Finds your music folder by itself if it is in one of the usual places
- Looks for each album on Spotify, and compares the title, the artist and the length of its songs with yours
- Looks one by one for the songs that the album does not have there, and shows which ones are missing
- Finds names that Spotify writes with other accents, symbols or spaces, other editions of the same album or song, albums that several artists made together, and misspelled names
- Plays your file and the one on Spotify from the same moment, so that you can compare them
- Adds songs to your library on Spotify
- Can stop at any time and go on another day
- Never deletes anything by itself. What you choose goes to the trash, after you confirm it

## Prerequisites

- Node.js 22 or higher
- A Spotify Premium account. Spotify asks for it to create what the [first step](#1-connect) needs, which costs nothing more
- A music folder that has a folder for each artist, with a folder for each album inside:

```
Music
├── Radiohead
│   ├── Kid A
│   └── OK Computer
└── Various Artists
    └── Garden State
```

The Music app of macOS keeps its songs this way, usually in `~/Music/Music/Media.localized/Music`.

## Installation

You can run it with `npx`, as above, without installing anything. To have its commands always at hand, install it globally:

```bash
npm install -g spotify-library-checker
```

| Command | What it does |
| --- | --- |
| `spotify-library-checker` | Opens the page, to do everything in your browser |
| `spotify-library-checker --cli` | Does everything in the terminal, step by step |
| `spotify-library-checker "/path/to/your/music"` | Only checks a music folder |
| `spotify-library-checker --continue` | Goes on with the last check, only with what is not in its lists yet |
| `spotify-library-checker-delete` | Moves to the trash what you decide, from the terminal |
| `spotify-library-checker-configure` | Connects to Spotify from the terminal, or to another account |

All of them have a `--help`. What the tool finds and what you decide is saved in `~/.spotify-library-checker`, so you can go on from any folder. The command that only checks a music folder is different: it writes [its lists](#output-format) in the folder where you run it, so run the other commands in the same one.

With `npx`, write the last two this way:

```bash
npx -p spotify-library-checker spotify-library-checker-delete
```

### Upgrading From Another Version

Version 2.1 has the page and the step by step mode in the terminal. The commands of 2.0 and its lists still work, but run the check again before you delete anything. Version 2.0 did not see the songs whose name starts with a dot, such as `...And Justice for All.mp3`, so its list can have folders with one that is not on Spotify.

Version 2.1.0 saved everything in the folder where you ran it. To go on with that, run the tool in the same folder.

If you come from version 1:

- It needs Node.js 22 or higher
- Run the check again before you delete anything. Version 1 only compared the names of the artists, so its list can have folders with songs that are not on Spotify
- The lists can have album folders now, not only artist folders
- Folders go to the trash instead of being deleted for good

## In Your Browser

Run `spotify-library-checker` and follow the four steps of the page. You can go back to any of them, close it and go on another day.

Only your computer can open the page, and only while the command is running. Press Ctrl+C in the terminal when you finish. It has been tested on macOS, in Google Chrome, Firefox and the engine of Safari.

### 1. Connect

To look for your music on Spotify, the tool needs two codes of your own, which are called Client ID and Client secret. You get them by creating what Spotify calls an app. You do not have to program anything, and you only do it once. The page tells you how:

1. Open [Spotify for Developers](https://developer.spotify.com/dashboard), log in with your Spotify account, and choose "Create app". If you already have one for this tool, choose it and go to step 3
2. Write any name and any description. In "Redirect URI", paste `http://127.0.0.1:8731/callback` and press "Add". Then accept the terms and press "Save"
3. Copy the two codes that Spotify shows now. To see the second one, press "View client secret"

The page asks Spotify if they work before it saves them in `~/.spotify-library-checker/config.json`, which only your user can read.

To use another account, or if you do not need the tool anymore, press "Disconnect" in this step. It deletes the two codes from your computer, and also the permission to [add songs to your library](#add-songs-to-your-library). Your music, the lists and what you decided stay as they are. If you do not need the lists either, delete the folder `~/.spotify-library-checker`.

### 2. Check

![The page while it checks a music folder](https://raw.githubusercontent.com/andrscrrn/spotify-library-checker/main/docs/check.png)

Choose your music folder. The page offers the one of the last check and the usual ones, if they have music, and you can also choose another one or write its path. It shows how many artists and albums it has before you start.

Then it looks on Spotify for each album. It makes one request at a time, because Spotify limits them, so a few hundred songs can take several minutes. You can stop it at any time: it keeps what it found, and "Go on" continues from there. You also see "Go on" if you add music later, to check [only what is new](#check).

At the end, "What Spotify does not have" shows the songs that it did not find there. Those always stay. It also shows the ones that are not inside an album, but next to the artists or to their albums. It does not look for them, so they stay too.

### 3. Listen and Decide

The check compares names and lengths, but not the sound. Spotify can have another recording with the same title and almost the same length, such as one that the band made again, and you can only know it if you listen to both.

- Play one of the two, and then the other. It goes on from the same moment
- Choose "Keep" or "Can be deleted" for each album, and choose the same one again to undo it
- Use "Next album to decide" to go through all of them, or look for one by its artist, its name or its songs
- To see only some of them, use "To decide", "Delete" and "Keep"

If Spotify only has some of the songs of an album, you decide about each song, or about all of them at once. The ones that it does not have always stay:

![An album that Spotify does not have complete, with a decision for each song](https://raw.githubusercontent.com/andrscrrn/spotify-library-checker/main/docs/songs.png)

To hear the whole songs, log in to Spotify in the same browser. Otherwise it only plays a part of each one, which may not be the same part. Google Chrome is the best one for this: Firefox and Safari limit the cookies of other sites, so the player may not know that you are logged in. If your browser cannot play the format of one of your files, the page says it, and another browser may be able to.

What you decide is saved at once, and another check does not change it.

| Key | What it does |
| --- | --- |
| <kbd>Space</kbd> | Play or pause |
| <kbd>1</kbd> <kbd>2</kbd> | Listen to your file, or to the one on Spotify from the same moment |
| <kbd>↑</kbd> <kbd>↓</kbd> | Go to another song |
| <kbd>K</kbd> <kbd>D</kbd> | Keep it, or mark that it can be deleted |
| <kbd>N</kbd> | Next album to decide |
| <kbd>?</kbd> | Show the keys |

#### Add Songs to Your Library

Click on "Add to library" next to a song, or on its <kbd>+</kbd> in a small window, to add it to your library on Spotify, in Liked Songs. Click on it again to take it out.

The first time, it takes you to Spotify to give permission, and then it comes back and adds the song. After that, the page also shows which songs you already have there. The permission lasts six months, and you can take it back in the [apps with access to your account](https://www.spotify.com/account/apps/). It is saved in `~/.spotify-library-checker/session.json`.

If Spotify only answers `redirect_uri: Not matching configuration`, add `http://127.0.0.1:8731/callback` to the redirect URIs of your app in the [dashboard](https://developer.spotify.com/dashboard). The port does not matter, so `http://127.0.0.1:8000/callback` works too.

### 4. Move to the Trash

![The last step of the page, with what the user marked](https://raw.githubusercontent.com/andrscrrn/spotify-library-checker/main/docs/trash.png)

The last step shows every album and every song that you marked as "Can be deleted", and how much space they take. Nothing has moved yet: you can listen to them again, or change your mind about any of them.

To move them, click on the button at the top and confirm it. What you kept and what you have not decided about stays where it is. If the folder of an artist has nothing else left, it goes to the trash too.

You can recover a folder or a song until you empty the trash, which is also when you get its space back. If one cannot be moved, for example because its drive has no trash, it stays where it is and the page says why.

It uses the trash of your system: macOS 15 or later, the local drives of Windows, or Linux with the `gio` command. It has only been tested on macOS so far, so on Windows and Linux try it first with a folder that you do not need.

The app that you play your music with can still show those songs, because it keeps its own list.

## In the Terminal

`spotify-library-checker --cli` does everything with questions. You cannot listen to the songs there, but after the check it can open the page for that. The first time, it also asks for the two codes of [your app on Spotify](#1-connect).

```
Where is your music? It has a folder for each artist.

  1. ~/Music/Music/Media.localized/Music (3 artists)

Choose a number, or write or drag a folder here [1]:

~/Music/Music/Media.localized/Music
3 artists and 4 albums: Copper & Fern, Juno Ferrer, Low Tide Radio

Check this folder? [Y/n]
Scanning music directory for artists...
Checking artist: Copper & Fern (1 of 3)
  ✓ Evergreen Motel
Checking artist: Juno Ferrer (2 of 3)
  ✗ Medianoche (1 of 6 songs missing on Spotify: 06 Medianoche (Maqueta).mp3)
Checking artist: Low Tide Radio (3 of 3)
  ✓ Harbour Lights
  ✗ Salt and Static (2 of 7 songs missing on Spotify: 06 Drift (Rehearsal).mp3, 07 Hidden Track.mp3)

Processing complete!
Spotify has all the songs of 2 albums, and some of the songs of 2 more.

What do you want to do?

  1. Decide here, folder by folder, what goes to the trash
  2. Listen to them in your browser, next to the ones on Spotify, and decide
  3. Check everything again, or another folder
  4. Finish

Choose a number [1]:
```

### One Step at a Time

You can also run each step on its own, for example in a script.

#### Check

```bash
spotify-library-checker "/path/to/your/music"
```

It writes [its lists](#output-format) in the folder where you run it.

Press Ctrl+C to stop it. It keeps what it found until then, and this goes on with the rest:

```bash
spotify-library-checker --continue
```

It also checks what is new since the last time: other artists, other albums of an artist if Spotify had some of them, and other songs in an album that it had complete. If something cannot be checked, for example because Spotify limits the requests, it is left out of the lists, and `--continue` tries it again. The command ends with an error if there is anything left.

#### Delete

Run this in the same folder where you ran the check, or in any folder if you did it in the page or with `--cli`:

```bash
spotify-library-checker-delete
```

If you decided in the page, it shows the albums and the songs that you marked as "Can be deleted", and asks once:

```
In your review you marked these to delete:

  /path/to/your/music/Muse (2 albums)
  /path/to/your/music/Radiohead/OK Computer
  /path/to/your/music/Radiohead/Kid A/06 Optimistic.mp3

You have not decided yet: 3 albums and 12 songs

Move 2 folders and 1 song to the trash? [y/N]
```

Otherwise it asks about each folder that Spotify has complete:

```
1 of 2: ~/Music/Music/Media.localized/Music/Copper & Fern
Spotify match: Copper & Fern - Evergreen Motel, Similarity: 100.0%
https://open.spotify.com/album/...
Move "Copper & Fern" to the trash? (q to stop) [y/N]
```

Answer `y` to move the folder, or press Enter to keep it. It skips the folders with songs that you added after the check, because nobody has looked for them on Spotify. If you decided in the page and you want to be asked about each folder instead, delete [`review.txt`](#reviewtxt).

#### Configure

```bash
spotify-library-checker-configure
```

It asks for the two codes of [your app on Spotify](#1-connect) and saves them, also to use the ones of another account. To delete them, press "Disconnect" in the page.

## When a Song Is the Same

An album is only a match if Spotify has all the songs in its folder, in that album or in any other. A song on Spotify is the same as yours if all of these are true:

- It has the title that your file has as its name. One with another name on Spotify counts as missing
- It is in the album of its folder, or it is by the artist that your file says, so the songs of a compilation can be found too. If the file does not say any, it is by the artist of the folder
- It is at most 10 seconds longer or shorter. With another length it is probably another recording, so it counts as missing and you see both lengths
- It can be played in some country. Spotify also lists songs that cannot be played anywhere, so these count as missing. It does not know which ones can be played in your country

Other versions of a song, such as a live one or a remix, count as different songs. Images, texts and playlists are ignored. Any other file that is not a song, such as a video, counts as missing.

The similarity says how close the names are. If it is below 99%, some name is not quite the same, or some song is more than 3 seconds longer or shorter, so check it before you delete the folder.

Spotify does not always give the same results for the same search, so a few folders can change from one day to another. If a folder is not a match, Spotify can still have it.

## Output Format

The check writes three lists, in place of the ones of the last check. What you decide goes in a fourth one. They have a path in each line, and their columns are separated by tabs.

They are in `~/.spotify-library-checker`, which is inside the folder of your user. macOS hides it because its name starts with a dot, so press Cmd+Shift+. in Finder to see it.

The lists of `spotify-library-checker "/path/to/your/music"` are in the folder where you run it instead. If you open the page or run another command there, it uses those.

### spotify_matches.txt

The folders that Spotify has complete:

```
/path/to/folder    Spotify Name    Spotify URL    Similarity%
```

If Spotify has all the albums of an artist, or none of them, the artist folder is listed. If it only has some, each album folder is listed in its file.

The name is the artist and the album, such as `Radiohead - Kid A`, followed by the songs that were found outside it, such as `Radiohead - Kid A, Fog`. An artist folder has the names of all its albums, or only the artist if it has no album folders. If there is more than one name, the URL is the one of the artist.

### no_matches.txt

The folders that Spotify does not have, or not complete:

```
/path/to/folder
```

### song_matches.txt

Each song that Spotify has, also the ones of the folders in `no_matches.txt`:

```
/path/to/song    Spotify Name    Spotify URL    Similarity%
```

### review.txt

What you decided about each album folder or each song, `delete` or `keep`:

```
/path/to/folder    delete
/path/to/song    keep
```

## Safety Features

- Nothing moves until you say so: you mark it in the page and confirm it, or you answer `y` in the terminal. It goes to the trash, from where you can recover it
- A folder is only listed as a match if Spotify has all its songs, with almost the same length. The similarity has to be at least 80%
- An artist folder is only listed as a match if Spotify has all its albums and there are no other files next to them
- Common folders that are not an artist, such as "Various Artists", "Unknown Artist" or "Music", are never listed as matches. The albums inside "Various Artists" are checked one by one
- A folder that only has other files, such as pictures, is never listed as a match, even if there is an artist with its name
- The folder of an album is only moved if the check found all the songs that it has now. Otherwise only the songs that you marked are moved
- It only moves what it has just shown you. If you change your mind in the meantime, in another tab for example, or if a folder gets other songs, that stays where it is and it tells you
- Your files stay on your computer. Spotify only gets the names of your artists, albums and songs, to search for them
- The page does not answer to other computers or to other websites
- It only changes your library on Spotify when you click on the button of a song
- The codes of your app and your permission are only on your computer, in files that only your user can read. "Disconnect" deletes them

## Contributing

Feel free to submit issues and pull requests.

Run the tests with `npm test`, after `npm install`. They use local stand-ins for Spotify and the trash, and temporary folders, so they need no credentials and never touch your music library. The ones of the page run in Google Chrome, without a window, and are skipped if it is not installed. To check the real Spotify API with your saved credentials, run `npm run test:live`.

GitHub Actions runs the tests on each push. To publish a version, run `npm version` and push its tag: if the tests pass, [the workflow](.github/workflows/publish.yml) publishes it to npm with [Trusted Publishing](https://docs.npmjs.com/trusted-publishers), without any token.

## License

[ISC](LICENSE)
