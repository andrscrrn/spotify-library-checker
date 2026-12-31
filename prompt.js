import readline from "readline";
import { Writable } from "stream";

// Ask questions in the terminal. Another program can send all the answers at
// once, so the lines that arrive before their question are kept for it. With
// `hidden`, the answers are shown as asterisks.
export function createPrompt({ hidden = false } = {}) {
  const inTerminal = Boolean(process.stdin.isTTY && process.stdout.isTTY);

  // Readline writes here whenever the answer changes. Whatever it writes, show
  // only how long the answer is, cut to fit in one line.
  const asterisks = new Writable({
    write(chunk, encoding, callback) {
      const line = rl.getPrompt() + "*".repeat(rl.line.length);
      readline.cursorTo(process.stdout, 0);
      process.stdout.write(line.slice(0, process.stdout.columns - 1));
      readline.clearLine(process.stdout, 1);
      callback();
    },
  });

  const rl = readline.createInterface({
    input: process.stdin,
    output: hidden ? asterisks : process.stdout,
    terminal: inTerminal,
  });
  const lines = rl[Symbol.asyncIterator]();

  // Here Ctrl+C only closes the interface, so send the signal that it sends in
  // other programs
  rl.on("SIGINT", () => process.kill(process.pid, "SIGINT"));

  return {
    async ask(question) {
      rl.setPrompt(question);
      if (inTerminal && !hidden) rl.prompt();
      else process.stdout.write(question);

      const { value, done } = await lines.next();
      if (done) throw new Error("The input ended without an answer");
      if (inTerminal && hidden) process.stdout.write("\n");
      return value;
    },

    close() {
      rl.close();
    },
  };
}
