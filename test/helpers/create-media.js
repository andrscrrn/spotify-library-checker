// Creates the shortest files that say what the tests need, so they use no real music

const LENGTH = 200;

// MP3 that says who plays it and how many seconds it lasts, with a cover if it has a
// `picture` of some type
export function createSong({ artist, title, picture, seconds = LENGTH } = {}) {
  // First frame of an MPEG 1 Layer III file with 128 kbps and 44100 Hz
  const frame = Buffer.alloc(417);
  frame.writeUInt32BE(0xfffb9000);
  // It can say how many frames and bytes the song has, which are not here
  frame.write("Xing", 36);
  frame.writeUInt32BE(0b11, 40);
  frame.writeUInt32BE(Math.round((seconds * 44100) / 1152), 44);
  frame.writeUInt32BE(frame.length, 48);

  // ID3v2.4 tag, with its texts in UTF-8 and a front cover
  const frames = Object.entries({
    TPE1: artist && `\u0003${artist}`,
    TIT2: title && `\u0003${title}`,
    APIC: picture && `\u0003${picture.type}\0\u0003\0${picture.content}`,
  })
    .filter(([, content]) => content)
    .map(([id, content]) => {
      const header = Buffer.alloc(10);
      header.write(id);
      header.writeUInt8(Buffer.byteLength(content), 7);
      return Buffer.concat([header, Buffer.from(content)]);
    });
  if (frames.length === 0) return frame;
  const tag = Buffer.alloc(10);
  tag.write("ID3\u0004");
  tag.writeUInt8(Buffer.concat(frames).length, 9);
  return Buffer.concat([tag, ...frames, frame]);
}

// Silence that a browser can play, and that lasts the same as the songs
export function createSilence() {
  // WAV file with a channel of 8 bits
  const rate = 8000;
  const header = Buffer.alloc(44);
  header.write("RIFF");
  header.writeUInt32LE(36 + LENGTH * rate, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate, 28);
  header.writeUInt16LE(1, 32);
  header.writeUInt16LE(8, 34);
  header.write("data", 36);
  header.writeUInt32LE(LENGTH * rate, 40);
  return Buffer.concat([header, Buffer.alloc(LENGTH * rate, 0x80)]);
}

// Matroska video that lasts the same as the songs
export function createVideo() {
  const element = (id, ...contents) => {
    const data = Buffer.concat(contents.map((content) => Buffer.from(content)));
    return Buffer.concat([Buffer.from([...id, 0x80 | data.length]), data]);
  };
  const milliseconds = Buffer.alloc(4);
  milliseconds.writeFloatBE(LENGTH * 1000);
  // Number, type and codec of its only track. The type 1 is video.
  const track = [
    element([0xd7], [1]),
    element([0x83], [1]),
    element([0x86], "V_VP8"),
  ];

  return Buffer.concat([
    element([0x1a, 0x45, 0xdf, 0xa3], element([0x42, 0x82], "webm")),
    element(
      [0x18, 0x53, 0x80, 0x67],
      element([0x15, 0x49, 0xa9, 0x66], element([0x44, 0x89], milliseconds)),
      element([0x16, 0x54, 0xae, 0x6b], element([0xae], ...track))
    ),
  ]);
}
