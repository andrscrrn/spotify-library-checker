// The local server of the page. Only this computer can reach it, and it does not answer to
// other websites.

import { once } from "events";
import fs from "fs";
import http from "http";
import path from "path";
import { json } from "stream/consumers";
import { pipeline } from "stream/promises";
import { PORT } from "./credentials.js";

const PAGE_FOLDER = path.join(import.meta.dirname, "..", "page");
const PAGE_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
};

// The player of Spotify is a script that needs `eval`, and a frame
const SPOTIFY_SCRIPTS = "https://open.spotify.com https://*.spotifycdn.com";
const HEADERS = {
  "Content-Security-Policy": [
    "default-src 'self'",
    `script-src 'self' 'unsafe-eval' ${SPOTIFY_SCRIPTS}`,
    "frame-src https://open.spotify.com",
    "img-src 'self' data:",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; "),
  // Other websites cannot use the songs
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "no-store",
};

const AUDIO_TYPES = {
  ".aac": "audio/aac",
  ".aif": "audio/aiff",
  ".aiff": "audio/aiff",
  ".flac": "audio/flac",
  ".m4a": "audio/mp4",
  ".mp3": "audio/mpeg",
  ".mp4": "audio/mp4",
  ".oga": "audio/ogg",
  ".ogg": "audio/ogg",
  ".opus": "audio/ogg",
  ".wav": "audio/wav",
};

// Error that the page shows to the user
export class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Get the part of a file that the browser asks for, to jump to any moment of a song
function getRange(header, size) {
  const [, first, last] = header?.match(/^bytes=(\d*)-(\d*)$/) ?? [];
  if (!first && !last) return null;

  // "-500" are the last 500 bytes
  const start = first ? Number(first) : Math.max(size - Number(last), 0);
  const end = first && last ? Math.min(Number(last), size - 1) : size - 1;
  if (start > end) throw new RequestError(416, "The song ends before that");
  return { start, end };
}

// The answers that are not JSON. A route returns one of these, or else what goes as JSON.

export function sendSong(file) {
  return async ({ headers }, response) => {
    const { size } = await fs.promises.stat(file).catch(() => {
      throw new RequestError(404, "This file does not exist anymore");
    });
    const range = getRange(headers.range, size);
    const { start, end } = range ?? { start: 0, end: size - 1 };

    response.writeHead(range ? 206 : 200, {
      ...HEADERS,
      "Content-Type":
        AUDIO_TYPES[path.extname(file).toLowerCase()] ??
        "application/octet-stream",
      "Content-Length": end - start + 1,
      "Accept-Ranges": "bytes",
      ...(range && { "Content-Range": `bytes ${start}-${end}/${size}` }),
    });
    // The browser closes the connection when it has enough, and that is fine
    await pipeline(fs.createReadStream(file, { start, end }), response).catch(
      () => {}
    );
  };
}

export function sendContent(type, content, headers) {
  return (request, response) => {
    response.writeHead(200, { ...HEADERS, "Content-Type": type, ...headers });
    response.end(content);
  };
}

export function redirect(location) {
  return (request, response) => {
    response.writeHead(303, { ...HEADERS, Location: location });
    response.end();
  };
}

function sendJson(response, status, body) {
  response.writeHead(status, { ...HEADERS, "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
}

// Get the routes of the files of the page, which are always the same ones
function getPageRoutes() {
  const files = fs.readdirSync(PAGE_FOLDER).map((name) => [
    `GET /${name === "index.html" ? "" : name}`,
    async () => {
      const content = await fs.promises.readFile(path.join(PAGE_FOLDER, name));
      return sendContent(PAGE_TYPES[path.extname(name)], content);
    },
  ]);
  return Object.fromEntries(files);
}

async function answer(request, response, routes, origin) {
  const { method, headers } = request;
  // Another website can send its visitors here, but with its own address
  if (
    `http://${headers.host}` !== origin ||
    (headers.origin && headers.origin !== origin)
  ) {
    throw new RequestError(403, `Open ${origin} instead`);
  }

  const { pathname, searchParams } = new URL(request.url, origin);
  const [, folder, id] = pathname.match(/^(\/\w+)\/(\w+)$/) ?? [];
  const route = `${method} ${id ? `${folder}/:id` : pathname}`;
  if (!Object.hasOwn(routes, route)) throw new RequestError(404, "Not found");

  const hasBody = ["POST", "PUT"].includes(method);
  const body = hasBody ? await json(request).catch(() => null) : null;
  const query = Object.fromEntries(searchParams);
  const result = await routes[route]({ id, query, body: body ?? {}, origin });
  if (typeof result === "function") await result(request, response);
  // JSON has no undefined
  else sendJson(response, 200, result === undefined ? {} : result);
}

// Start the server with some routes, such as "GET /albums/:id", each one with a function
// that gets its answer. Returns its address.
export async function startServer(routes) {
  const all = { ...getPageRoutes(), ...routes };
  let origin;
  const server = http.createServer(async (request, response) => {
    try {
      await answer(request, response, all, origin);
    } catch (error) {
      if (response.headersSent) response.destroy();
      else sendJson(response, error.status ?? 500, { error: error.message });
    }
  });

  // Always the same port, so that the page still works after running the command again
  server.listen(PORT, "127.0.0.1");
  try {
    await once(server, "listening");
  } catch (error) {
    if (error.code !== "EADDRINUSE") throw error;
    // Another one that is free
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
  }

  origin = `http://127.0.0.1:${server.address().port}`;
  return origin;
}
