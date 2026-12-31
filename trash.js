import childProcess from "child_process";

// Only the local drives of Windows have a trash. In the others it would delete the
// folder for good, so stop before. The path goes in a variable, so that no character
// in it can be taken as code.
const WINDOWS_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "$drive = [IO.DriveInfo]$env:FOLDER",
  "$hasTrash = $drive.DriveType -eq 'Fixed' -and [Environment]::UserInteractive",
  "if (-not $hasTrash) { throw 'There is no trash for this folder' }",
  "Add-Type -AssemblyName Microsoft.VisualBasic",
  "[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory(" +
    "$env:FOLDER, 'AllDialogs', 'SendToRecycleBin')",
].join("; ");

// Move a folder to the trash of the system, from where the user can recover it. If it
// cannot be moved, it stays where it is.
export function moveToTrash(folder, platform = process.platform) {
  const [command, ...args] = getCommand(folder, platform);
  const env = { ...process.env, FOLDER: folder };

  return new Promise((resolve, reject) => {
    childProcess.execFile(command, args, { env }, (error, stdout, stderr) => {
      if (error) reject(new Error(getReason(error, stderr)));
      else resolve();
    });
  });
}

function getCommand(folder, platform) {
  switch (platform) {
    case "darwin":
      // With its path, because there are other programs with this name, and one of
      // them empties the trash with "-s"
      return ["/usr/bin/trash", "-s", folder];
    case "win32":
      return [
        "powershell",
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        WINDOWS_SCRIPT,
      ];
    default:
      return ["gio", "trash", folder];
  }
}

// Get what went wrong in one line. macOS writes it among many details.
function getReason(error, stderr) {
  if (error.code === "ENOENT") return `${error.path} is not installed`;

  const [line] = stderr.trim().split(/\r?\n/);
  return line.match(/Code=-?\d+ "(.+?)" UserInfo/)?.[1] || line || error.message;
}
