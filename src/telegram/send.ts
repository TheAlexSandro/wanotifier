import { FormData } from "undici";
import { config } from "../config.js";
import { clipHtml, extFromMime, toBlob } from "../utils/format.js";
import { tgCall, tgJson, type TgResult } from "./api.js";

export type SentMessage = { message_id: number };

export type MediaItem = {
  kind: "image" | "video";
  buffer: Buffer;
  mimetype: string;
  /** ID pesan Telegram yang ingin dibalas */
  replyTo?: number;
};

const target = (threadId?: number) => ({
  chat_id: config.tg.chatId,
  ...(threadId ? { message_thread_id: threadId } : {}),
});

const replyParams = (replyTo?: number) => ({
  message_id: replyTo,
  allow_sending_without_reply: true,
});

function baseForm(threadId: number, caption: string, replyTo?: number) {
  const form = new FormData();
  form.append("chat_id", config.tg.chatId);
  form.append("message_thread_id", String(threadId));
  if (caption) {
    form.append("caption", caption);
    form.append("parse_mode", "HTML");
  }
  if (replyTo) {
    form.append("reply_parameters", JSON.stringify(replyParams(replyTo)));
  }
  return form;
}

/** threadId kosong = kirim ke topik General. */
export function sendText(
  threadId: number | undefined,
  html: string,
  replyTo?: number,
) {
  return tgJson<SentMessage>("sendMessage", {
    ...target(threadId),
    text: clipHtml(html),
    parse_mode: "HTML",
    disable_web_page_preview: true,
    ...(replyTo ? { reply_parameters: replyParams(replyTo) } : {}),
  });
}

function sendSingle(threadId: number, caption: string, item: MediaItem) {
  const isImage = item.kind === "image";
  const field = isImage ? "photo" : "video";
  const ext = extFromMime(item.mimetype, isImage ? "jpg" : "mp4");

  return tgCall<SentMessage>(isImage ? "sendPhoto" : "sendVideo", () => {
    const form = baseForm(threadId, caption, item.replyTo);
    if (!isImage) form.append("supports_streaming", "true");
    form.append(field, toBlob(item.buffer, item.mimetype), `${field}.${ext}`);
    return { body: form };
  });
}

/** Kirim 1 media, atau album 2-10 media. Caption hanya dipasang di item pertama. */
export async function sendAlbum(
  threadId: number,
  caption: string,
  items: MediaItem[],
): Promise<TgResult<SentMessage[]>> {
  if (items.length === 1) {
    const res = await sendSingle(threadId, caption, items[0]);
    return res.ok ? { ok: true, result: [res.result] } : res;
  }

  const replyTo = items.find((i) => i.replyTo)?.replyTo;

  return tgCall<SentMessage[]>("sendMediaGroup", () => {
    const form = new FormData();
    form.append("chat_id", config.tg.chatId);
    form.append("message_thread_id", String(threadId));
    if (replyTo) {
      form.append("reply_parameters", JSON.stringify(replyParams(replyTo)));
    }

    const media = items.map((item, idx) => {
      const entry: Record<string, unknown> = {
        type: item.kind === "image" ? "photo" : "video",
        media: `attach://f${idx}`,
      };
      if (item.kind === "video") entry.supports_streaming = true;
      if (idx === 0 && caption) {
        entry.caption = caption;
        entry.parse_mode = "HTML";
      }
      return entry;
    });

    form.append("media", JSON.stringify(media));
    items.forEach((item, idx) => {
      const ext = extFromMime(
        item.mimetype,
        item.kind === "image" ? "jpg" : "mp4",
      );
      form.append(
        `f${idx}`,
        toBlob(item.buffer, item.mimetype),
        `file${idx}.${ext}`,
      );
    });
    return { body: form };
  });
}

export function sendAudio(
  threadId: number,
  caption: string,
  audio: { voice: boolean; mimetype: string },
  buffer: Buffer,
  replyTo?: number,
) {
  const method = audio.voice ? "sendVoice" : "sendAudio";
  const field = audio.voice ? "voice" : "audio";
  const ext = audio.voice ? "ogg" : extFromMime(audio.mimetype, "mp3");
  const mime = audio.voice ? "audio/ogg" : audio.mimetype;

  return tgCall<SentMessage>(method, () => {
    const form = baseForm(threadId, caption, replyTo);
    form.append(field, toBlob(buffer, mime), `${field}.${ext}`);
    return { body: form };
  });
}

export function sendSticker(
  threadId: number,
  buffer: Buffer,
  replyTo?: number,
) {
  return tgCall<SentMessage>("sendSticker", () => {
    const form = baseForm(threadId, "", replyTo);
    form.append("sticker", toBlob(buffer, "image/webp"), "sticker.webp");
    return { body: form };
  });
}

export function sendAnimation(threadId: number, gif: Buffer, replyTo?: number) {
  return tgCall<SentMessage>("sendAnimation", () => {
    const form = baseForm(threadId, "", replyTo);
    form.append("animation", toBlob(gif, "image/gif"), "sticker.gif");
    return { body: form };
  });
}

export function reactToMessage(messageId: number, emoji: string) {
  return tgJson(
    "setMessageReaction",
    {
      chat_id: config.tg.chatId,
      message_id: messageId,
      reaction: [{ type: "emoji", emoji }],
    },
    1,
  );
}
