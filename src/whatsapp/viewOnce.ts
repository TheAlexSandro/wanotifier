import type { WAMessage, WASocket } from "@whiskeysockets/baileys";
import { config } from "../config.js";
import { esc } from "../utils/format.js";
import type { LinkedMessage } from "../utils/store.js";
import { resolveChat, type ChatInfo } from "./contacts.js";
import { forwardMedia, forwardText } from "./forward.js";
import { buildHeader } from "./header.js";
import {
  downloadMedia,
  getMedia,
  unwrapMessage,
  type MediaInfo,
} from "./messages.js";

type CachedViewOnce = {
  media: MediaInfo;
  buffer: Buffer;
  chat: ChatInfo;
  at: number;
};

const cache = new Map<string, CachedViewOnce>();
const handled = new Set<string>();

export function cacheViewOnce(id: string, entry: CachedViewOnce) {
  cache.set(id, entry);
  const now = Date.now();
  for (const [k, v] of cache) {
    if (now - v.at > config.viewOnce.cacheTtlMs) cache.delete(k);
  }
  while (cache.size > config.viewOnce.cacheMax) {
    cache.delete(cache.keys().next().value as string);
  }
}

const tsOf = (t: unknown): number =>
  typeof t === "number" ? t : ((t as any)?.toNumber?.() ?? 0);

/**
 * Perintah (default /vo) yang diketik di WhatsApp sebagai reply ke pesan
 * sekali-lihat; medianya diekstrak ke topik chat tersebut.
 */
export async function handleViewOnceCommand(
  sock: WASocket,
  msg: WAMessage,
): Promise<void> {
  const m = unwrapMessage(msg.message) ?? msg.message ?? undefined;
  if (!m) return;

  const cmd = config.viewOnce.command;
  const text = (m.conversation || m.extendedTextMessage?.text || "")
    .trim()
    .toLowerCase();
  if (text.split(/\s+/)[0] !== cmd) return;

  const id = msg.key.id ?? "";
  if (handled.has(id)) return;
  handled.add(id);
  if (handled.size > 500) handled.delete(handled.values().next().value as string);

  const ts = tsOf(msg.messageTimestamp);
  if (ts && Date.now() / 1000 - ts > 120) return;

  const jid = msg.key.remoteJid;
  if (!jid) return;

  const ctx = m.extendedTextMessage?.contextInfo;
  const quoted = ctx?.quotedMessage;
  const stanzaId = ctx?.stanzaId ?? undefined;
  const cached = stanzaId ? cache.get(stanzaId) : undefined;

  const chat =
    cached?.chat ??
    (await resolveChat(sock, {
      remoteJid: jid,
      remoteJidAlt: (msg.key as any).remoteJidAlt,
      participant: ctx?.participant,
    }));
  const say = (html: string) => forwardText(chat, html);

  if (!quoted || !stanzaId) {
    await say(`⚠️ Balas (reply) pesan sekali lihat dengan <code>${esc(cmd)}</code>`);
    return;
  }

  let media = cached?.media ?? null;
  let buffer = cached?.buffer ?? null;

  if (!cached) {
    const fake = {
      key: {
        remoteJid: jid,
        id: stanzaId,
        fromMe: false,
        participant: ctx?.participant ?? undefined,
      },
      message: quoted,
    } as WAMessage;

    media = getMedia(fake.message);
    if (!media) {
      await say("⚠️ Pesan yang di-reply bukan gambar, video, atau suara");
      return;
    }
    buffer = await downloadMedia(sock, fake);
  }

  if (!media || !buffer) {
    await say(
      "⚠️ Media tidak tersedia. Pesan sekali lihat hanya bisa diekstrak jika bot sudah online saat pesan itu masuk, dan belum kedaluwarsa dari cache.",
    );
    return;
  }
  if (buffer.length > config.mediaLimit[media.kind]) {
    await say("⚠️ Media terlalu besar untuk dikirim ke Telegram");
    return;
  }

  const link: LinkedMessage = {
    waId: stanzaId,
    fromMe: false,
    participant: ctx?.participant ?? undefined,
    preview: "👁️ Pesan sekali lihat",
  };
  const header = buildHeader(chat, { extracted: true, viewOnce: media.viewOnce });
  await forwardMedia(chat, header, media, buffer, link);
}
