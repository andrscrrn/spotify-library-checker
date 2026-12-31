// First step: the app that the user creates on Spotify, which has two codes. In the code
// they are its credentials.

import { byId, request } from "./dom.js";
import { go, refresh, state } from "./steps.js";

function update() {
  byId("connected").hidden = !state.isConnected;
  byId("credentials").hidden = state.isConnected;
  byId("dashboard").href = state.dashboardUrl;
  byId("redirect-uri").textContent = state.redirectUri;
  byId("stops-check").hidden = !state.isChecking;
}

export async function showConnect() {
  for (const id of ["disconnected", "disconnect-error"]) byId(id).textContent = "";
  update();
  // A check can have started, or the user can have disconnected in another tab
  await refresh();
  update();
}

const question = byId("disconnection");
byId("disconnect").addEventListener("click", () => {
  // It would keep the last answer if the user cancels now
  question.returnValue = "";
  update();
  question.showModal();
});
question.addEventListener("close", async () => {
  if (question.returnValue !== "disconnect") return;
  byId("disconnect").disabled = true;
  try {
    await request("/credentials", { method: "DELETE" });
    await showConnect();
    byId("disconnected").textContent =
      "You are disconnected. This computer does not have your codes anymore.";
  } catch ({ message }) {
    byId("disconnect-error").textContent = message;
  }
  byId("disconnect").disabled = false;
});

byId("copy").addEventListener("click", async () => {
  await navigator.clipboard.writeText(state.redirectUri);
  byId("copy").textContent = "Copied";
  setTimeout(() => {
    byId("copy").textContent = "Copy";
  }, 2000);
});

byId("credentials").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = byId("save-credentials");
  button.disabled = true;
  button.textContent = "Asking Spotify…";
  byId("credentials-error").textContent = "";
  try {
    const body = {
      clientId: byId("client-id").value,
      clientSecret: byId("client-secret").value,
    };
    await request("/credentials", { method: "PUT", body });
    await refresh();
    byId("credentials").reset();
    go("#/check");
  } catch ({ message }) {
    byId("credentials-error").textContent = message;
  }
  button.disabled = false;
  button.textContent = "Connect";
});
