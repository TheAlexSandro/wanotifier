import type { AnyMessageContent } from "@whiskeysockets/baileys";
import { config } from "../config.js";
import { tgDownload } from "../telegram/api.js";
import type { TgMessage } from "../telegram/types.js";

export type OutgoingKind = "text" | "photo" | "video" | "voice" | "audio";

export type OutgoingContent = {
  /** Satu pesan Telegram bisa jadi lebih dari satu pesan WA (audio + caption) */
  contents: AnyMessageContent[];
  /** Teks ringkas untuk tampilan quote saat pesan ini di-reply */
  preview: string;
};

const UNSUPPORTED_KEYS = [
  "document",
  "sticker",
  "animation",
  "video_note",
  "contact",
  "location",
  "venue",
  "poll",
  "dice",
] as const;

/**
 * Jenis pesan Telegram. null = bukan pesan konten (mis. notifikasi
 * "topik dibuat") sehingga diabaikan diam-diam.
 */
export function detectKind(msg: TgMessage): OutgoingKind | "unsupported" | null {
  if (msg.text) return "text";
  if (msg.photo?.length) return "photo";
  if (msg.video) return "video";
  if (msg.voice) return "voice";
  if (msg.audio) return "audio";
  return UNSUPPORTED_KEYS.some((k) => k in msg) ? "unsupported" : null;
}

const download = (fileId: string) =>
  tgDownload(fileId, config.tg.downloadLimit);

export async function buildOutgoing(
  msg: TgMessage,
  kind: OutgoingKind,
): Promise<OutgoingContent> {
  const caption = msg.caption?.trim() || undefined;
  const label = caption ? `: ${caption}` : "";

  switch (kind) {
    case "text": {
      const text = msg.text ?? "";
      return { contents: [{ text }], preview: text };
    }

    case "photo": {
      const sizes = msg.photo ?? [];
      const best = sizes[sizes.length - 1];
      if (!best) throw new Error("Foto tidak ditemukan");
      return {
        contents: [{ image: await download(best.file_id), caption }],
        preview: `📷 Gambar${label}`,
      };
    }

    case "video": {
      if (!msg.video) throw new Error("Video tidak ditemukan");
      return {
        contents: [
          {
            video: await download(msg.video.file_id),
            mimetype: msg.video.mime_type ?? "video/mp4",
            caption,
          },
        ],
        preview: `🎬 Video${label}`,
      };
    }

    case "voice": {
      if (!msg.voice) throw new Error("Pesan suara tidak ditemukan");
      return {
        contents: [
          {
            audio: await download(msg.voice.file_id),
            mimetype: "audio/ogg; codecs=opus",
            ptt: true,
          },
        ],
        preview: "🎤 Pesan suara",
      };
    }

    case "audio": {
      if (!msg.audio) throw new Error("Audio tidak ditemukan");
      const contents: AnyMessageContent[] = [
        {
          audio: await download(msg.audio.file_id),
          mimetype: msg.audio.mime_type ?? "audio/mpeg",
        },
      ];
      // Audio WhatsApp tidak punya caption, jadi dikirim sebagai teks terpisah
      if (caption) contents.push({ text: caption });
      return { contents, preview: "🎵 Audio" };
    }
  }
}
