// Drives a real browser without a window, to use the page as a person does. Each one has
// an empty profile, makes no sound, and cannot reach the network. The player of Spotify is
// a fake one.

import { spawn } from "child_process";
import { once } from "events";
import fs from "fs";
import os from "os";
import path from "path";
import timers from "timers/promises";
import { scripts } from "./fake-player.js";

const PLACES = {
  darwin: [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  ],
  linux: ["/usr/bin/google-chrome", "/usr/bin/chromium"],
  win32: ["C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"],
};

// Google Chrome or one like it, or undefined if this computer has none
export const browserPath =
  process.env.CHROME_PATH ??
  PLACES[process.platform]?.find((file) => fs.existsSync(file));

const FLAGS = [
  "--headless=new",
  "--remote-debugging-pipe",
  "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
  "--mute-audio",
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-background-networking",
  "--disable-component-update",
  "--disable-sync",
  // It would ask for the password of the real one
  "--use-mock-keychain",
  "--password-store=basic",
];

const KEYS = {
  " ": { code: "Space", keyCode: 32, text: " " },
  ArrowDown: { code: "ArrowDown", keyCode: 40 },
  ArrowUp: { code: "ArrowUp", keyCode: 38 },
  Enter: { code: "Enter", keyCode: 13, text: "\r" },
  Escape: { code: "Escape", keyCode: 27 },
  Tab: { code: "Tab", keyCode: 9 },
};

// The browser gets commands and tells what happens in messages of JSON that end with a zero
function connect({ stdio: [, , , input, output] }) {
  const pending = new Map();
  const listeners = [];
  let lastId = 0;
  let text = "";
  output.setEncoding("utf-8").on("data", (chunk) => {
    const messages = (text + chunk).split("\0");
    text = messages.pop();
    for (const message of messages.map((message) => JSON.parse(message))) {
      const { id, method, params, result, error } = message;
      if (!id) {
        for (const listener of listeners) listener(method, params);
        continue;
      }
      const { resolve, reject } = pending.get(id);
      pending.delete(id);
      if (error) reject(new Error(error.message));
      else resolve(result);
    }
  });
  // It is closed at the end
  input.on("error", () => {});

  return {
    send: (method, params = {}, sessionId) =>
      new Promise((resolve, reject) => {
        lastId += 1;
        pending.set(lastId, { resolve, reject });
        const message = { id: lastId, method, params, sessionId };
        input.write(`${JSON.stringify(message)}\0`);
      }),
    listen: (listener) => listeners.push(listener),
  };
}

// Delete the profile of a browser that has just closed. Its other processes can still write
// there for a moment, so each try deletes again everything that there is.
async function deleteProfile(profile) {
  for (let left = 100; ; left -= 1) {
    try {
      return fs.rmSync(profile, { recursive: true, force: true });
    } catch (error) {
      if (left === 0) throw error;
      await timers.setTimeout(100);
    }
  }
}

// Open a page in a new browser, which closes with the test
export async function openPage(t, url) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "spotify-library-browser-"));
  const child = spawn(
    browserPath,
    [...FLAGS, `--user-data-dir=${profile}`, "about:blank"],
    { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] }
  );
  const closed = once(child, "close");
  t.after(async () => {
    child.kill();
    await closed;
    await deleteProfile(profile);
  });

  const { send: sendTo, listen } = connect(child);
  const { targetId } = await sendTo("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await sendTo("Target.attachToTarget", {
    targetId,
    flatten: true,
  });
  const send = (method, params) => sendTo(method, params, sessionId);

  // What goes wrong in the page, also what its security rules do not allow
  const errors = [];
  listen((method, params) => {
    if (method === "Runtime.exceptionThrown") {
      const { text, exception } = params.exceptionDetails;
      errors.push(exception?.description ?? text);
    }
    if (method === "Log.entryAdded") {
      const { level, source, text } = params.entry;
      // An album without a cover, or something that the page tells the user
      if (level === "error" && source !== "network") errors.push(text);
    }
    if (method === "Fetch.requestPaused") {
      const { requestId, request } = params;
      const script = scripts[request.url];
      const answer = script
        ? send("Fetch.fulfillRequest", {
            requestId,
            responseCode: 200,
            responseHeaders: [{ name: "Content-Type", value: "text/javascript" }],
            body: Buffer.from(script).toString("base64"),
          })
        : send("Fetch.failRequest", { requestId, errorReason: "NameNotResolved" });
      answer.catch(() => {});
    }
  });

  await Promise.all([
    send("Page.enable"),
    send("Runtime.enable"),
    send("Log.enable"),
    send("Fetch.enable", { patterns: [{ urlPattern: "https://*" }] }),
    send("Emulation.setDeviceMetricsOverride", {
      width: 1280,
      height: 860,
      deviceScaleFactor: 1,
      mobile: false,
    }),
  ]);
  await send("Page.navigate", { url });

  // Run something in the page, with these arguments, and get its result
  async function evaluate(task, ...args) {
    const { result, exceptionDetails } = await send("Runtime.evaluate", {
      expression: `(${task})(...${JSON.stringify(args)})`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails) {
      throw new Error(exceptionDetails.exception?.description ?? "It failed");
    }
    return result.value;
  }

  // Wait until something happens in the page, and get it
  async function waitFor(task, ...args) {
    const limit = Date.now() + 15_000;
    for (;;) {
      // The page can be loading
      const value = await evaluate(task, ...args).catch(() => null);
      if (value) return value;
      if (Date.now() > limit) {
        const text = await evaluate(() => document.body.innerText);
        throw new Error(`The page did not do it: ${task} ${args}\n${text}`);
      }
      await timers.setTimeout(20);
    }
  }

  // Do something, and wait until the page knows that an element did this because of it. The
  // browser says it a bit later.
  async function waitForEvent(selector, type, task) {
    await evaluate(
      (selector, type) => {
        window.isOver = false;
        const end = () => {
          window.isOver = true;
        };
        document.querySelector(selector).addEventListener(type, end, { once: true });
      },
      selector,
      type
    );
    await task();
    await waitFor(() => window.isOver);
  }

  // Open the same page again
  async function reload() {
    await evaluate(() => {
      window.isOld = true;
    });
    await send("Page.reload");
    await waitFor(() => !window.isOld && document.readyState === "complete");
  }

  // Get where the center of an element is, once the user can see it and nothing covers it
  const locate = (selector, text) =>
    waitFor(
      (selector, text) => {
        const element = [...document.querySelectorAll(selector)].find(
          (element) => !text || element.textContent.includes(text)
        );
        if (!element?.checkVisibility()) return null;
        if (element.disabled || element.closest("[inert]")) return null;
        if (getComputedStyle(element).pointerEvents === "none") return null;
        element.scrollIntoView({ block: "nearest" });
        const { x, y, width, height } = element.getBoundingClientRect();
        const center = { x: x + width / 2, y: y + height / 2 };
        const top = document.elementFromPoint(center.x, center.y);
        return element.contains(top) || top?.contains(element) ? center : null;
      },
      selector,
      text
    );

  // Click on a place, whatever is there
  async function clickAt({ x, y }) {
    const press = { x, y, button: "left", clickCount: 1 };
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await send("Input.dispatchMouseEvent", { type: "mousePressed", ...press });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", ...press });
  }

  return {
    reload,
    errors,
    evaluate,
    waitFor,
    waitForEvent,
    clickAt,
    click: async (selector, text) => clickAt(await locate(selector, text)),

    async press(key) {
      const { code, keyCode, text } = KEYS[key] ?? {
        code: `Key${key.toUpperCase()}`,
        keyCode: key.toUpperCase().charCodeAt(),
        text: key,
      };
      const event = { key, code, windowsVirtualKeyCode: keyCode };
      await send("Input.dispatchKeyEvent", { type: "keyDown", ...event, text });
      await send("Input.dispatchKeyEvent", { type: "keyUp", ...event });
    },

    write: (text) => send("Input.insertText", { text }),

    // Get the text of each one of these elements that the user can see
    getTexts: (selector) =>
      evaluate(
        (selector) =>
          [...document.querySelectorAll(selector)]
            .filter((element) => element.checkVisibility())
            .map((element) => element.innerText.replace(/\s+/g, " ").trim()),
        selector
      ),

    // Wait until the user can see a text in one of these elements
    waitForText: (selector, text) =>
      waitFor(
        (selector, text) =>
          [...document.querySelectorAll(selector)].some(
            (element) =>
              element.checkVisibility() && element.innerText.includes(text)
          ),
        selector,
        text
      ),
  };
}
