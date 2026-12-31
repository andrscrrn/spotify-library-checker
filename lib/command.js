// What all the commands share: their options, their help, and what they say if they fail

import fs from "fs";
import { parseArgs } from "util";

const OPTIONS = {
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
};

function getVersion() {
  const file = new URL("../package.json", import.meta.url);
  return JSON.parse(fs.readFileSync(file, "utf-8")).version;
}

// Run a command with the options that the user wrote. It only accepts a folder if
// `allowPositionals` is true.
export async function runCommand(name, { help, ...config }, run) {
  let args;
  try {
    args = parseArgs({
      ...config,
      options: { ...OPTIONS, ...config.options },
    });
  } catch ({ message }) {
    console.error(message);
    console.error(`Run '${name} --help' to see how to use it.`);
    process.exitCode = 1;
    return;
  }

  const { values, positionals } = args;
  if (values.help) return console.log(help);
  if (values.version) return console.log(getVersion());

  try {
    await run(values, positionals);
  } catch (error) {
    console.error("Error:", error.message);
    process.exitCode = 1;
  }
}
