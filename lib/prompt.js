import readline from "readline";
import { Writable } from "stream";

export const isYes = (answer) => /^y(es)?$/i.test(answer.trim());

// Ask questions in the terminal. Another program can send all the answers at once, so the
// lines that arrive before their question are kept for it.
export function createPrompt() {
  const inTerminal = Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const lines = [];
  let mode = "visible";
  let isClosed = false;
  let wake = () => {};

  // Readline writes here whenever the answer changes
  const output = new Writable({
    write(chunk, encoding, callback) {
      if (mode === "visible") process.stdout.write(chunk);
      if (mode === "hidden") {
        // Whatever it writes, show only how long the answer is, cut to fit in one line
        const line = rl.getPrompt() + "*".repeat(rl.line.length);
        readline.cursorTo(process.stdout, 0);
        process.stdout.write(line.slice(0, process.stdout.columns - 1));
        readline.clearLine(process.stdout, 1);
      }
      callback();
    },
  });
  // To know where a long answer goes on in the next line
  Object.defineProperty(output, "columns", {
    get: () => process.stdout.columns,
  });

  const rl = readline.createInterface({
    input: process.stdin,
    output,
    terminal: inTerminal,
  });
  rl.on("line", (line) => {
    lines.push(line);
    wake();
  });
  rl.on("close", () => {
    isClosed = true;
    wake();
  });

  // Here Ctrl+C only closes the interface, so send the signal that it sends in
  // other programs
  rl.on("SIGINT", () => process.kill(process.pid, "SIGINT"));

  // With `isHidden`, the answer is shown as asterisks
  async function ask(question, { isHidden = false } = {}) {
    mode = isHidden ? "hidden" : "visible";
    rl.setPrompt(question);
    // After Ctrl+D it would wait forever in some versions of Node.js, or fail in others
    if (inTerminal && !isHidden && !isClosed) rl.prompt();
    else process.stdout.write(question);

    while (lines.length === 0 && !isClosed) {
      await new Promise((resolve) => {
        wake = resolve;
      });
    }
    if (lines.length === 0) throw new Error("The input ended without an answer");
    if (inTerminal && isHidden) process.stdout.write("\n");
    mode = "visible";
    return lines.shift();
  }

  return {
    ask,

    // Ask something that is yes or no. Enter is the one that `isRecommended` says.
    async confirm(question, isRecommended = false) {
      const options = isRecommended ? "[Y/n]" : "[y/N]";
      const answer = await ask(`${question} ${options} `);
      return answer.trim() ? isYes(answer) : isRecommended;
    },

    // Do something that takes a while, and forget what the user types in the meantime. It
    // would be the answer of a question that they have not seen.
    async wait(task) {
      if (!inTerminal) return task();
      mode = "silent";
      try {
        return await task();
      } finally {
        if (!isClosed) {
          rl.write(null, { ctrl: true, name: "e" });
          rl.write(null, { ctrl: true, name: "u" });
        }
        lines.length = 0;
        mode = "visible";
      }
    },

    close() {
      rl.close();
    },
  };
}
