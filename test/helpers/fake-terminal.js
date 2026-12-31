// Loaded with --import to make a command believe that it runs in a terminal, so
// that it repeats what the person types as it would there.

process.stdin.isTTY = true;
process.stdin.setRawMode = () => process.stdin;
process.stdout.isTTY = true;
process.stdout.columns = 80;
