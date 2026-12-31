// Loaded with --import to make a command believe that it runs in a terminal, so
// that it repeats what the person types as it would there.

process.stdin.isTTY = true;
process.stdin.setRawMode = () => process.stdin;
// A terminal never reads before someone asks for it, and that would not let it end
process.stdin._readableState.highWaterMark = 0;
process.stdout.isTTY = true;
process.stdout.columns = 80;
