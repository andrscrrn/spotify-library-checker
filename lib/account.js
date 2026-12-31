// The library of the user on Spotify, to see and change which songs it has. The user
// has to give permission once, on the website of Spotify, and it lasts six months
// (Authorization Code flow with PKCE).

import crypto from "crypto";
import { getConfig, getSession, setSession } from "./config.js";
import { request, TOKEN_URL } from "./spotify.js";

const LOGIN_URL = "https://accounts.spotify.com/authorize";
const LIBRARY_URL = "https://api.spotify.com/v1/me/library";
const SCOPE = "user-library-read user-library-modify";
// Spotify rejects longer lists
const MAX_SONGS = 40;

export function createAccount({ clientId }) {
  const logins = new Map();
  let accessToken = null;
  let renewAt = 0;
  let renewal = null;

  // Get an access token, and save what is needed to get the next one
  async function authenticate(grant) {
    const data = await request(TOKEN_URL, {
      method: "POST",
      body: new URLSearchParams({ client_id: clientId, ...grant }),
    });

    // Most of the times it changes, and then the last one does not work anymore
    const refreshToken = data.refresh_token ?? grant.refresh_token;
    // The user can disconnect in the meantime, or use another app
    const config = await getConfig();
    if (config?.clientId === clientId) await setSession({ clientId, refreshToken });
    accessToken = data.access_token;
    // Tokens last an hour. Renew a minute early so none expires mid-request.
    renewAt = Date.now() + (data.expires_in - 60) * 1000;
  }

  // Go on with the last session, if there is one and it has not ended
  async function renew() {
    accessToken = null;
    const session = await getSession();
    // It only works with the app that asked for it
    if (session?.clientId !== clientId) return;

    try {
      await authenticate({
        grant_type: "refresh_token",
        refresh_token: session.refreshToken,
      });
    } catch (error) {
      if (error.status !== 400) throw error;
    }
  }

  // Get an access token, or null if the user has to give permission
  async function getAccessToken() {
    if (Date.now() >= renewAt) {
      // Several requests at once have to share it, because it only works for one
      renewal ??= renew().finally(() => {
        renewal = null;
      });
      await renewal;
    }
    return accessToken;
  }

  async function send(method, path, uris) {
    try {
      const query = encodeURIComponent(uris.join());
      return await request(`${LIBRARY_URL}${path}?uris=${query}`, {
        method,
        headers: { Authorization: `Bearer ${await getAccessToken()}` },
      });
    } catch (error) {
      // The user can take back the permission, so do not use the same token again
      if (error.status === 401) renewAt = 0;
      throw error;
    }
  }

  return {
    async isAllowed() {
      return (await getAccessToken()) !== null;
    },

    // Get the address where the user gives permission. After that, Spotify sends them
    // to `redirectUri` with what `finishLogin` needs, which returns the same `details`.
    startLogin(redirectUri, details) {
      const state = crypto.randomUUID();
      const verifier = crypto.randomBytes(32).toString("base64url");
      logins.set(state, { verifier, redirectUri, details });

      const hash = crypto.createHash("sha256").update(verifier);
      const params = new URLSearchParams({
        client_id: clientId,
        response_type: "code",
        redirect_uri: redirectUri,
        scope: SCOPE,
        state,
        code_challenge_method: "S256",
        code_challenge: hash.digest("base64url"),
      });
      return `${LOGIN_URL}?${params}`;
    },

    // There is no code if the user does not give permission
    async finishLogin(state, code) {
      const login = logins.get(state);
      logins.delete(state);
      if (login && code) {
        await authenticate({
          grant_type: "authorization_code",
          code,
          redirect_uri: login.redirectUri,
          code_verifier: login.verifier,
        });
      }
      return login?.details;
    },

    // Find out which songs are in the library, in the same order
    async areSaved(uris) {
      const saved = [];
      for (let i = 0; i < uris.length; i += MAX_SONGS) {
        const some = uris.slice(i, i + MAX_SONGS);
        saved.push(...(await send("GET", "/contains", some)));
      }
      return saved;
    },

    // Add a song to the library, or take it out
    async setSaved(uri, isSaved) {
      await send(isSaved ? "PUT" : "DELETE", "", [uri]);
    },
  };
}
