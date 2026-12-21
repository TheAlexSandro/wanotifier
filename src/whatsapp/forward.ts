import sharp from "sharp";
import { buildCaption } from "../utils/format.js";
import { enqueue } from "../utils/queue.js";
import { store, type LinkedMessage } from "../utils/store.js";
import type { TgResult } from "../telegram/api.js";
import {
  sendAlbum,
  sendAnimation,
  sendAudio,
  sendSticker,
  sendText,
  type MediaItem,
} from "../telegram/send.js";
import { withTopic, type ChatTarget } from "../telegram/topics.js";
import type { MediaInfo } from "./messages.js";

/** Media yang siap dikirim, lengkap dengan caption mentah dan tautan ke pesan WA. */
export type ForwardItem = MediaItem & {
  caption: string;
  link?: LinkedMessage;
};

const ALBUM_MAX = 10;

function report(what: string, res: TgResult<unknown>) {
  if (!res.ok) {
    console.error(`Gagal meneruskan ${what} ke Telegram:`, res.description);
  }
  return res.ok;
}

function link(tgMessageId: number, linked?: LinkedMessage) {
  if (linked) store.link(tgMessageId, linked);
}

export function forwardText(
  target: ChatTarget,
  html: string,
  linked?: LinkedMessage,
  replyTo?: number,
) {
  return enqueue(async () => {
    const res = await withTopic(target, (tid) => sendText(tid, html, replyTo));
    if (report("teks", res) && res.ok) link(res.result.message_id, linked);
  });
}

export function forwardAlbum(
  target: ChatTarget,
  header: string,
  items: ForwardItem[],
) {
  return enqueue(async () => {
    const allCaptions = items
      .map((i) => i.caption.trim())
      .filter(Boolean)
      .join("\n");

    for (let start = 0; start < items.length; start += ALBUM_MAX) {
      const chunk = items.slice(start, start + ALBUM_MAX);
      const caption = start === 0 ? buildCaption(header, allCaptions) : "";

      const res = await withTopic(target, (tid) =>
        sendAlbum(tid, caption, chunk),
      );
      if (report("media", res) && res.ok) {
        res.result.forEach((m, i) => link(m.message_id, chunk[i]?.link));
      }
    }
  });
}

export function forwardAudio(
  target: ChatTarget,
  header: string,
  info: MediaInfo,
  buffer: Buffer,
  linked?: LinkedMessage,
  replyTo?: number,
) {
  return enqueue(async () => {
    const caption = buildCaption(header, "");
    const audio = { voice: info.kind === "voice", mimetype: info.mimetype };

    const res = await withTopic(target, (tid) =>
      sendAudio(tid, caption, audio, buffer, replyTo),
    );
    if (report("audio", res) && res.ok) link(res.result.message_id, linked);
  });
}

export function forwardSticker(
  target: ChatTarget,
  buffer: Buffer,
  linked?: LinkedMessage,
  replyTo?: number,
  animated?: boolean,
) {
  return enqueue(async () => {
    // Telegram tidak memutar webp animasi, jadi diubah ke GIF dulu
    const gif = animated
      ? await sharp(buffer, { animated: true })
          .flatten({ background: "#ffffff" })
          .gif()
          .toBuffer()
          .catch((e: Error) => {
            console.error("Gagal mengonversi stiker:", e.message);
            return null;
          })
      : null;
    const res = await withTopic(target, (tid) =>
      gif
        ? sendAnimation(tid, gif, replyTo)
        : sendSticker(tid, buffer, replyTo),
    );
    if (report("stiker", res) && res.ok) link(res.result.message_id, linked);
  });
}

/** Kirim satu media langsung (tanpa menunggu album). */
export function forwardMedia(
  target: ChatTarget,
  header: string,
  media: MediaInfo,
  buffer: Buffer,
  linked?: LinkedMessage,
  replyTo?: number,
) {
  if (media.kind === "image" || media.kind === "video") {
    return forwardAlbum(target, header, [
      {
        kind: media.kind,
        buffer,
        mimetype: media.mimetype,
        caption: media.caption,
        replyTo,
        link: linked,
      },
    ]);
  }
  return forwardAudio(target, header, media, buffer, linked, replyTo);
}
