// Creates the shortest files that say what the tests need, so they use no real music

const LENGTH = 200;

// MP3 that says who plays it and how many seconds it lasts
export function createSong({ artist, seconds = LENGTH } = {}) {
  // First frame of an MPEG 1 Layer III file with 128 kbps and 44100 Hz
  const frame = Buffer.alloc(417);
  frame.writeUInt32BE(0xfffb9000);
  // It can say how many frames and bytes the song has, which are not here
  frame.write("Xing", 36);
  frame.writeUInt32BE(0b11, 40);
  frame.writeUInt32BE(Math.round((seconds * 44100) / 1152), 44);
  frame.writeUInt32BE(frame.length, 48);
  if (!artist) return frame;

  // ID3v2.4 tag with only the artist, in UTF-8
  const text = Buffer.from(`\u0003${artist}`);
  const tag = Buffer.alloc(20);
  tag.write("ID3\u0004");
  tag.writeUInt8(10 + text.length, 9);
  tag.write("TPE1", 10);
  tag.writeUInt8(text.length, 17);
  return Buffer.concat([tag, text, frame]);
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
