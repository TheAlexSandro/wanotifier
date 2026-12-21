import type { WAMessage } from "@whiskeysockets/baileys";
import { config } from "../config.js";
import { reactToMessage } from "../telegram/send.js";
import { notifyThread } from "../telegram/notify.js";
import type { TgMessage } from "../telegram/types.js";
import { esc } from "../utils/format.js";
import { store, type LinkedMessage } from "../utils/store.js";
import { buildOutgoing, detectKind } from "./outgoingContent.js";
import { getSocket } from "./session.js";

/**
 * Pesan "bukan reply" di dalam topik forum tetap membawa reply_to_message
 * yang menunjuk ke pesan pembuka topik; itu bukan reply sungguhan.
 */
function realReplyId(msg: TgMessage): number | undefined {
  const reply = msg.reply_to_message;
  if (!reply) return undefined;
  if (reply.forum_topic_created || reply.message_id === msg.message_thread_id) {
    return undefined;
  }
  return reply.message_id;
}

function toQuoted(jid: string, link: LinkedMessage): WAMessage {
  return {
    key: {
      remoteJid: jid,
      id: link.waId,
      fromMe: link.fromMe,
      participant: link.participant,
    },
    message: { conversation: link.preview },
  } as WAMessage;
}

const isAllowed = (userId: number) =>
  config.tg.allowedUserIds.size === 0 ||
  config.tg.allowedUserIds.has(String(userId));

/** Telegram -> WhatsApp: pesan yang kamu ketik di sebuah topik dikirim ke chat-nya. */
export async function handleTelegramMessage(msg: TgMessage): Promise<void> {
  if (String(msg.chat.id) !== config.tg.chatId) return;

  const threadId = msg.message_thread_id;
  if (!threadId || !msg.from || msg.from.is_bot) return;
  if (!isAllowed(msg.from.id)) return;

  const kind = detectKind(msg);
  if (!kind) return;

  const reply = (html: string) => notifyThread(threadId, html, msg.message_id);

  if (kind === "unsupported") {
    await reply("⚠️ Hanya teks, gambar, video, dan audio yang bisa diteruskan ke WhatsApp.");
    return;
  }

  const jid = store.getJid(threadId);
  if (!jid) {
    await reply("⚠️ Topik ini tidak terhubung ke chat WhatsApp mana pun.");
    return;
  }

  if (Date.now() / 1000 - msg.date > config.tg.staleAfterSec) {
    await reply("⚠️ Pesan tidak dikirim ke WhatsApp karena terlalu lama menunggu (bot sempat offline). Kirim ulang jika masih perlu.");
    return;
  }

  try {
    const out = await buildOutgoing(msg, kind);

    const replyId = realReplyId(msg);
    const linked = replyId ? store.getByTg(replyId) : undefined;
    const quoted = linked ? toQuoted(jid, linked) : undefined;

    const sock = getSocket();
    let firstId: string | undefined;
    for (const [i, content] of out.contents.entries()) {
      const sent = await sock.sendMessage(
        jid,
        content,
        i === 0 && quoted ? { quoted } : undefined,
      );
      firstId ??= sent?.key.id ?? undefined;
    }

    if (firstId) {
      store.link(msg.message_id, {
        waId: firstId,
        fromMe: true,
        preview: out.preview,
      });
    }
    void reactToMessage(msg.message_id, "👍");
  } catch (e) {
    console.error("Gagal kirim ke WhatsApp:", e);
    await reply(`⚠️ Gagal mengirim ke WhatsApp: <code>${esc((e as Error).message)}</code>`);
  }
}
