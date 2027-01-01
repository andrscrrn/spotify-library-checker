// Takes the place of the script of Spotify that creates its player. It writes down what the
// page asks for in `spotify.calls`, and answers as the real one does.

function createPlayer() {
  const calls = [];
  const listeners = {};
  const state = { isPaused: true, position: 0, duration: 200_000 };
  // It ends when the page knows it
  const tell = (changes) => {
    const data = { ...Object.assign(state, changes) };
    return new Promise((resolve) => {
      setTimeout(() => {
        listeners.playback_update({ data });
        resolve();
      }, 0);
    });
  };
  const player = {
    addListener(name, listener) {
      listeners[name] = listener;
    },
    loadUri(uri) {
      calls.push(["load", uri]);
      listeners.ready();
      Object.assign(state, { isPaused: true, position: 0 });
    },
    resume() {
      calls.push(["resume"]);
      // What happens if the browser does not let it start
      if (window.isSpotifyBlocked) return tell({ isPaused: true });
      // It sounds a while after it says that it plays
      tell({ isPaused: false });
      tell({ position: state.position + 500 });
    },
    pause() {
      calls.push(["pause"]);
      if (!state.isPaused) tell({ isPaused: true });
    },
    seek(seconds) {
      calls.push(["seek", seconds]);
      tell({ position: seconds * 1000 });
    },
  };
  window.spotify = { calls, state, tell };
  window.onSpotifyIframeApiReady({
    createController(element, { uri }, done) {
      calls.push(["load", uri]);
      element.append("The player of Spotify");
      done(player);
    },
  });
}

// What the browser gets instead of each script
export const scripts = {
  "https://open.spotify.com/embed/iframe-api/v1": `(${createPlayer})()`,
};
