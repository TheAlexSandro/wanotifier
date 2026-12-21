import type { WAMessage, WASocket } from "@whiskeysockets/baileys";
import { config } from "../config.js";
import { esc } from "../utils/format.js";
import { isIgnoredJid } from "../utils/jid.js";
import { store, type LinkedMessage } from "../utils/store.js";
import { addToBatch, flushBatch } from "./batch.js";
import { applyMentions, isMentioningMe, resolveChat } from "./contacts.js";
import { forwardAudio, forwardSticker, forwardText } from "./forward.js";
import { buildHeader } from "./header.js";
import {
  downloadMedia,
  extractText,
  getMedia,
  getMentions,
  getReplyId,
  unwrapMessage,
} from "./messages.js";
import { getStickerAudio } from "./soundSticker.js";
import { cacheViewOnce, handleViewOnceCommand } from "./viewOnce.js";

/** WhatsApp -> Telegram: satu pesan masuk diteruskan ke topik chat-nya. */
async function handleIncoming(sock: WASocket, msg: WAMessage): Promise<void> {
  const jid = msg.key.remoteJid;
  if (!jid || isIgnoredJid(jid) || !msg.message) return;

  const rawText = extractText(msg.message);
  if (!rawText) return;

  const key = msg.key as any;
  const chat = await resolveChat(sock, {
    remoteJid: jid,
    remoteJidAlt: key.remoteJidAlt,
    participant: msg.key.participant,
    participantAlt: key.participantAlt,
    pushName: msg.pushName,
  });

  const mentioned = getMentions(msg.message);
  const text = await applyMentions(sock, rawText, mentioned);

  const batchKey = `${chat.jid}|${msg.key.participant ?? ""}`;
  const waId = msg.key.id ?? "";
  const link: LinkedMessage | undefined = waId
    ? {
        waId,
        fromMe: false,
        participant: msg.key.participant ?? undefined,
        preview: text,
      }
    : undefined;

  const replyId = getReplyId(msg.message);
  const replyTo = replyId ? store.getTgByWa(replyId) : undefined;

  if (await isMentioningMe(sock, mentioned)) {
    flushBatch(batchKey);
    // Link tg://user memicu notifikasi untuk user Telegram yang diizinkan
    const users = [...config.tg.allowedUserIds]
      .map((id) => `<a href="tg://user?id=${id}">Anda</a>`)
      .join(", ");
    await forwardText(
      chat,
      `🔔 <b>${users || "Anda"} di-tag</b> oleh ${esc(chat.sender)}`,
    );
  }

  const sticker = unwrapMessage(msg.message)?.stickerMessage;
  // Stiker Lottie bukan webp, jadi tetap diteruskan sebagai teks
  if (sticker && sticker.mimetype !== "application/was") {
    flushBatch(batchKey);
    const image = await downloadMedia(sock, msg);
    const audio = getStickerAudio(sticker);
    const sound = audio
      ? await downloadMedia(sock, { ...msg, message: { audioMessage: audio } })
      : null;

    // Stiker tidak bisa diberi caption; di grup nama pengirim dikirim lebih dulu
    const header = buildHeader(chat);
    if (header) await forwardText(chat, header.trimEnd(), undefined, replyTo);
    if (image)
      await forwardSticker(chat, image, link, replyTo, !!sticker.isAnimated);
    else await forwardText(chat, "⚠️ <i>Stiker gagal diunduh</i>", link);
    if (sound) {
      const info = {
        kind: "voice",
        caption: "",
        mimetype: "audio/ogg",
      } as const;
      await forwardAudio(chat, "", info, sound, link);
    }
    return;
  }

  const media = getMedia(msg.message);
  if (!media) {
    flushBatch(batchKey);
    await forwardText(chat, buildHeader(chat) + esc(text), link, replyTo);
    return;
  }

  const header = buildHeader(chat, { viewOnce: media.viewOnce });
  const buffer = await downloadMedia(sock, msg);

  if (media.viewOnce) {
    if (buffer && waId) {
      cacheViewOnce(waId, { media, buffer, chat, at: Date.now() });
    }
    if (!config.viewOnce.auto) {
      flushBatch(batchKey);
      await forwardText(
        chat,
        header +
          esc(text) +
          `\n\n<i>Untuk mengekstrak, balas pesan ini di WA dengan</i> <code>${esc(config.viewOnce.command)}</code>`,
        link,
        replyTo,
      );
      return;
    }
  }

  if (buffer && buffer.length <= config.mediaLimit[media.kind]) {
    if (media.kind === "image" || media.kind === "video") {
      addToBatch(batchKey, chat, header, {
        kind: media.kind,
        buffer,
        mimetype: media.mimetype,
        caption: await applyMentions(sock, media.caption, mentioned),
        replyTo,
        link,
      });
    } else {
      flushBatch(batchKey);
      void forwardAudio(chat, header, media, buffer, link, replyTo);
    }
    return;
  }

  flushBatch(batchKey);
  const reason = buffer
    ? "⚠️ <i>Media terlalu besar untuk dikirim ke Telegram</i>"
    : "⚠️ <i>Media gagal diunduh</i>";
  await forwardText(chat, header + esc(text) + "\n\n" + reason, link, replyTo);
}

export function registerMessageEvents(sock: WASocket) {
  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    for (const msg of messages) {
      if (msg.message && msg.key.fromMe) {
        await handleViewOnceCommand(sock, msg).catch((e) =>
          console.error("Command error:", e),
        );
      }
    }

    if (type !== "notify") return;

    for (const msg of messages) {
      if (!msg.message || msg.key.fromMe) continue;
      await handleIncoming(sock, msg).catch((e) =>
        console.error("Incoming error:", e),
      );
    }
  });
}
