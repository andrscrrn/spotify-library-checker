// Loaded with --import into the commands under test. Moves the folders to a temporary
// one instead of running the command of the system, so no test can reach the real
// trash.

import childProcess from "child_process";
import fs from "fs";
import path from "path";

childProcess.execFile = (command, args, { env }, callback) => {
  const { FOLDER: folder, FAKE_TRASH: trash } = env;
  fs.rename(folder, path.join(trash, path.basename(folder)), (error) =>
    callback(error, "", error?.message ?? "")
  );
};
