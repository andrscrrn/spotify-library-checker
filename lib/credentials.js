// The credentials of the app that each user creates on Spotify

import { setConfig } from "./config.js";
import { createSpotifyClient } from "./spotify.js";

export const DASHBOARD_URL = "https://developer.spotify.com/dashboard";

// Where Spotify sends the user after asking for permission. The settings of the app need
// the same address, but there the port does not matter.
export const PORT = 8731;
export const CALLBACK = "/callback";
export const REDIRECT_URI = `http://127.0.0.1:${PORT}${CALLBACK}`;

const GUIDE = `To look for your music on Spotify, this program needs two codes of your own. You get them
by creating what Spotify calls an app. You do not have to program anything, and you only do
it once. It costs nothing, but Spotify asks for a Premium account.

  1. Open ${DASHBOARD_URL} and choose "Create app". If you
     already have one for this program, choose it and go to step 3

  2. Write any name and any description. In "Redirect URI", paste this address and press
     "Add":

     ${REDIRECT_URI}

     Then accept the terms and press "Save"

  3. Spotify shows the two codes now, so copy them here. To see the second one, press
     "View client secret" there
`;

// What is wrong with the credentials that the user wrote
class CredentialsError extends Error {
  isFinal = true;
}

// Ask Spotify if some credentials work, and throw a CredentialsError if they do not
export async function checkCredentials(credentials) {
  try {
    await createSpotifyClient(credentials).authenticate();
  } catch (error) {
    if (![400, 401].includes(error.status)) throw error;
    throw new CredentialsError(
      "Spotify does not accept these codes. Copy both again from the page of your app."
    );
  }
}

// Ask the user for the credentials in the terminal, and save them if they work
export async function askCredentials(prompt) {
  console.log(GUIDE);

  // Copied credentials can bring spaces along
  const ask = async (question) =>
    (await prompt.ask(question, { isHidden: true })).trim();
  const clientId = await ask("Client ID: ");
  const clientSecret = await ask("Client secret: ");
  if (!clientId || !clientSecret) {
    throw new CredentialsError("Both the Client ID and the Client secret are required.");
  }

  const credentials = { clientId, clientSecret };
  try {
    await checkCredentials(credentials);
  } catch (error) {
    if (error.isFinal) throw error;
    // They can still be right, and nobody wants to write them again
    console.error(`\nCould not ask Spotify if they work. ${error.message}`);
  }
  await setConfig(credentials);
  console.log("\nConfiguration saved successfully!");
}
