// Loaded with --import into the commands under test. Replaces the programs of the
// system that they run, so no test can reach the real trash or open a browser.

import childProcess from "child_process";
import fs from "fs";
import path from "path";

childProcess.execFile = (command, args, { env }, callback) => {
  if (args.join(" ").includes("Choose the folder")) {
    // The user chooses this one in the window of the system, or closes it
    const { FAKE_CHOICE: folder } = process.env;
    callback(folder ? null : new Error("User canceled."), folder ?? "", "");
    return;
  }

  if (!env?.TRASH_PATH) {
    console.log(`Opened ${args.at(-1)}`);
    return;
  }

  // Move the folders and the songs to a temporary folder
  const { TRASH_PATH: file, FAKE_TRASH: trash } = env;
  fs.rename(file, path.join(trash, path.basename(file)), (error) =>
    callback(error, "", error?.message ?? "")
  );
};
