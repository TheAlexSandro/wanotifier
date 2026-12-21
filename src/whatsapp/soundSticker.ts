import { proto } from "@whiskeysockets/baileys";

// Baileys belum mengenal stiker bersuara (field Message.134 dan StickerMessage.26),
// jadi field itu dibaca langsung dari byte mentahnya.
// Acuan: https://github.com/WhiskeySockets/Baileys/issues/2932

type SoundSticker = proto.Message.IStickerMessage & {
  soundAudio?: proto.Message.IAudioMessage;
};

/** Ambil isi field bertipe bytes/sub-message dari data protobuf. */
function field(buf: Uint8Array, target: number): Uint8Array | undefined {
  let pos = 0;
  const varint = () => {
    let value = 0;
    let mul = 1;
    let byte: number;
    do {
      byte = buf[pos++] ?? 0;
      value += (byte & 0x7f) * mul;
      mul *= 128;
    } while (byte & 0x80);
    return value;
  };

  while (pos < buf.length) {
    const tag = varint();
    const wire = tag % 8;
    if (wire === 0) varint();
    else if (wire === 1) pos += 8;
    else if (wire === 5) pos += 4;
    else if (wire === 2) {
      const len = varint();
      if (Math.floor(tag / 8) === target) return buf.subarray(pos, pos + len);
      pos += len;
    } else return undefined;
  }
  return undefined;
}

const decode = proto.Message.decode;

proto.Message.decode = ((input: any, ...rest: any[]) => {
  const msg = (decode as any)(input, ...rest);
  if (!(input instanceof Uint8Array)) return msg;

  try {
    const wrapper = field(input, 134);
    const inner = wrapper ? field(wrapper, 1) : input;
    if (!inner) return msg;
    if (wrapper) msg.stickerMessage = (decode as any)(inner).stickerMessage;

    const sticker = field(inner, 26);
    const audio = sticker && field(sticker, 26);
    if (audio && msg.stickerMessage) {
      (msg.stickerMessage as SoundSticker).soundAudio =
        proto.Message.AudioMessage.decode(audio);
    }
  } catch (e) {
    console.error("Gagal membaca stiker bersuara:", (e as Error).message);
  }
  return msg;
}) as typeof proto.Message.decode;

export function getStickerAudio(sticker: proto.Message.IStickerMessage) {
  return (sticker as SoundSticker).soundAudio;
}
