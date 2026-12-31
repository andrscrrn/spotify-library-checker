// What all the parts of the page share. The names of the music come from files, so they
// are always text, never HTML.

export const byId = (id) => document.getElementById(id);

// Create an element with what goes inside. The parts that it does not need can be false.
export function create(tag, properties, ...children) {
  const element = Object.assign(document.createElement(tag), properties);
  element.append(...children.filter(Boolean));
  return element;
}

// Ask the program for something. Fails with a message for the user.
export async function request(url, { method, body } = {}) {
  let response;
  try {
    response = await fetch(url, { method, body: body && JSON.stringify(body) });
  } catch {
    throw new Error("The program stopped. Run the command again in the terminal.");
  }
  const content = await response.json();
  if (!response.ok) throw new Error(content.error);
  return content;
}

export const count = (size, name) => `${size} ${name}${size === 1 ? "" : "s"}`;

export function formatLength(seconds) {
  if (!seconds) return "?";
  const total = Math.round(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

export function formatSize(bytes) {
  const [size, unit] = bytes >= 1e9 ? [bytes / 1e9, "GB"] : [bytes / 1e6, "MB"];
  return `${size < 10 ? size.toFixed(1) : Math.round(size)} ${unit}`;
}
