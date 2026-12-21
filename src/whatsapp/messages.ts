import {
  downloadMediaMessage,
  getContentType,
  type proto,
  type WAMessage,
  type WASocket,
} from "@whiskeysockets/baileys";
import { logger } from "./session.js";

export type MediaKind = "image" | "video" | "voice" | "audio";

export type MediaInfo = {
  kind: MediaKind;
  caption: string;
  mimetype: string;
  viewOnce?: boolean;
};

type Msg = proto.IMessage | null | undefined;

export function unwrapMessage(msg: Msg): proto.IMessage | undefined {
  if (!msg) return undefined;
  const next =
    msg.ephemeralMessage?.message ??
    msg.viewOnceMessage?.message ??
    msg.viewOnceMessageV2?.message ??
    msg.viewOnceMessageV2Extension?.message ??
    msg.documentWithCaptionMessage?.message;
  return next ? unwrapMessage(next) : msg;
}

export function isViewOnceWrapped(msg: Msg): boolean {
  if (!msg) return false;
  return !!(
    msg.viewOnceMessage ||
    msg.viewOnceMessageV2 ||
    msg.viewOnceMessageV2Extension ||
    isViewOnceWrapped(msg.ephemeralMessage?.message)
  );
}

/** Teks ringkas pesan; null untuk tipe yang tidak diteruskan. */
export function extractText(msg: Msg): string | null {
  const m = unwrapMessage(msg);
  if (!m) return null;

  switch (getContentType(m)) {
    case "conversation":
      return m.conversation || null;
    case "extendedTextMessage":
      return m.extendedTextMessage?.text || null;
    case "imageMessage":
      return `📷 Gambar${m.imageMessage?.caption ? `: ${m.imageMessage.caption}` : ""}`;
    case "videoMessage":
      return `🎬 Video${m.videoMessage?.caption ? `: ${m.videoMessage.caption}` : ""}`;
    case "ptvMessage":
      return "🔵 Video bundar";
    case "audioMessage":
      return m.audioMessage?.ptt ? "🎤 Pesan suara" : "🎵 Audio";
    case "documentMessage":
      return `📄 Dokumen: ${m.documentMessage?.fileName ?? "-"}`;
    case "stickerMessage":
      return "🏷️ Stiker";
    case "locationMessage":
      return "📍 Lokasi";
    case "contactMessage":
      return `👤 Kontak: ${m.contactMessage?.displayName ?? "-"}`;
    case "reactionMessage":
      return `${m.reactionMessage?.text ?? ""} (reaksi)`;
    default:
      return null;
  }
}

/** ID pesan WhatsApp yang di-reply oleh pesan ini (jika ada). */
export function getReplyId(msg: Msg): string | undefined {
  const m = unwrapMessage(msg);
  if (!m) return undefined;
  const type = getContentType(m);
  if (!type) return undefined;
  const ctx = (m as any)[type]?.contextInfo as proto.IContextInfo | undefined;
  return ctx?.stanzaId ?? undefined;
}

/** JID yang di-tag dalam pesan. */
export function getMentions(msg: Msg): string[] {
  const m = unwrapMessage(msg);
  if (!m) return [];
  const type = getContentType(m);
  if (!type) return [];
  const ctx = (m as any)[type]?.contextInfo as proto.IContextInfo | undefined;
  return ctx?.mentionedJid ?? [];
}

export function getMedia(msg: Msg): MediaInfo | null {
  if (!msg) return null;
  const viewOnce = isViewOnceWrapped(msg);
  const inner = unwrapMessage(msg) ?? msg;

  switch (getContentType(inner)) {
    case "imageMessage":
      return {
        kind: "image",
        caption: inner.imageMessage?.caption ?? "",
        mimetype: inner.imageMessage?.mimetype ?? "image/jpeg",
        viewOnce: viewOnce || !!inner.imageMessage?.viewOnce,
      };
    case "videoMessage":
      return {
        kind: "video",
        caption: inner.videoMessage?.caption ?? "",
        mimetype: inner.videoMessage?.mimetype ?? "video/mp4",
        viewOnce: viewOnce || !!inner.videoMessage?.viewOnce,
      };
    case "ptvMessage":
      // Video bundar WhatsApp dikirim ke Telegram sebagai video biasa
      return {
        kind: "video",
        caption: "🔵 Video bundar",
        mimetype: inner.ptvMessage?.mimetype ?? "video/mp4",
        viewOnce: viewOnce || !!inner.ptvMessage?.viewOnce,
      };
    case "audioMessage":
      return {
        kind: inner.audioMessage?.ptt ? "voice" : "audio",
        caption: "",
        mimetype: inner.audioMessage?.mimetype ?? "audio/ogg",
        viewOnce: viewOnce || !!inner.audioMessage?.viewOnce,
      };
    default:
      return null;
  }
}

export async function downloadMedia(
  sock: WASocket,
  msg: WAMessage,
): Promise<Buffer | null> {
  try {
    const inner = unwrapMessage(msg.message) ?? msg.message ?? undefined;
    const target: WAMessage = { ...msg, message: inner };

    const buf = await downloadMediaMessage(
      target,
      "buffer",
      {},
      { logger, reuploadRequest: sock.updateMediaMessage },
    );
    return buf as Buffer;
  } catch (e) {
    console.error("Gagal unduh media:", (e as Error).message);
    return null;
  }
}
