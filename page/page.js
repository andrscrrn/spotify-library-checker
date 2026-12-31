// Everything in the browser, in four steps: connecting to Spotify, checking the music,
// listening to decide, and moving to the trash. Each step has its address, and also each
// artist.

import { showCheck } from "./check.js";
import { showConnect } from "./connect.js";
import { byId } from "./dom.js";
import { artists, loadArtists } from "./library.js";
import { pause } from "./players.js";
import { showReview } from "./review.js";
import { getNextStep, isReady, refresh, setStep } from "./steps.js";
import { showTrash } from "./trash.js";

const SHOW = {
  connect: showConnect,
  check: showCheck,
  review: () => showReview(location.hash),
  trash: () => showTrash(),
};
const isAboutMusic = (step) => step === "review" || step === "trash";

// The step that is open. While it loads another one, the user can choose a third one.
let open = null;

async function route() {
  const { hash } = location;
  const isArtist = hash.length > 1 && !hash.startsWith("#/");
  let step = isArtist ? "review" : hash.slice(2);
  try {
    // At the start, and after a problem
    if (!open) await refresh();
    if (!isReady(step)) {
      step = getNextStep();
      history.replaceState(null, "", `#/${step}`);
    }

    const last = open;
    open = step;
    if (isAboutMusic(step) && !isAboutMusic(last)) {
      // The check can have found more
      await loadArtists();
      if (artists.length === 0) await refresh();
      if (open !== step) return;
      // Or there is nothing now, if another check has just started, or if the drive of the
      // music is not connected. The second step says it.
      if (artists.length === 0) {
        step = "check";
        open = step;
        history.replaceState(null, "", `#/${step}`);
      }
    }
    // The players are only there
    if (step !== "review") pause();
    setStep(step);
    await SHOW[step]();
  } catch ({ message }) {
    open = null;
    setStep("problem");
    byId("problem-message").textContent = message;
  }
}

byId("try-again").addEventListener("click", route);
addEventListener("hashchange", route);
route();
