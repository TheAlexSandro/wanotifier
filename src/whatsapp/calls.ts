import type { WASocket } from "@whiskeysockets/baileys";
import { esc } from "../utils/format.js";
import { resolveChat, resolvePhone, type ChatInfo } from "./contacts.js";
import { forwardText } from "./forward.js";

type CallInfo = {
  chat: ChatInfo;
  from: string;
  isVideo: boolean;
  isGroup: boolean;
  startedAt: number;
  accepted: boolean;
};

const activeCalls = new Map<string, CallInfo>();

const callLabel = (isVideo: boolean) =>
  isVideo ? "📹 Video call" : "📞 Panggilan suara";

function missedCallMessage(info: CallInfo) {
  const dur = Math.round((Date.now() - info.startedAt) / 1000);
  return (
    `❌ <b>${callLabel(info.isVideo)} tidak terjawab${info.isGroup ? " (grup)" : ""}</b>\n` +
    `👤 Dari: <code>${esc(info.from)}</code>\n` +
    `⏱️ Berdering ${dur} detik`
  );
}

/** Panggilan yang tak pernah selesai (tanpa event terminate) dianggap tak terjawab. */
export function startCallWatchdog() {
  setInterval(() => {
    const now = Date.now();
    for (const [id, info] of activeCalls) {
      if (now - info.startedAt > 2 * 60_000) {
        activeCalls.delete(id);
        if (!info.accepted) void forwardText(info.chat, missedCallMessage(info));
      }
    }
  }, 30_000);
}

export function registerCallEvents(sock: WASocket) {
  sock.ev.on("call", async (calls) => {
    for (const call of calls) {
      const label = callLabel(!!call.isVideo);
      const where = call.isGroup ? " (grup)" : "";

      switch (call.status) {
        case "offer": {
          if (activeCalls.has(call.id)) break;

          const callerPn = (call as any).callerPn as string | undefined;
          const from = await resolvePhone(sock, callerPn, call.from, call.chatId);
          const chat = await resolveChat(sock, {
            remoteJid: call.isGroup ? (call.groupJid ?? call.chatId) : call.from,
            remoteJidAlt: callerPn,
          });

          activeCalls.set(call.id, {
            chat,
            from,
            isVideo: !!call.isVideo,
            isGroup: !!call.isGroup,
            startedAt: Date.now(),
            accepted: false,
          });

          await forwardText(
            chat,
            `🔔 <b>${label} masuk${where}</b>\n📱 Dari: <code>${esc(from)}</code>`,
          );
          break;
        }

        case "accept": {
          const info = activeCalls.get(call.id);
          if (info) info.accepted = true;
          break;
        }

        case "terminate":
        case "timeout": {
          const info = activeCalls.get(call.id);
          if (info && !info.accepted) {
            await forwardText(info.chat, missedCallMessage(info));
          }
          activeCalls.delete(call.id);
          break;
        }

        case "reject": {
          const info = activeCalls.get(call.id);
          if (info && !info.accepted) {
            await forwardText(
              info.chat,
              `🚫 <b>${label} ditolak${where}</b>\n📱 Dari: <code>${esc(info.from)}</code>`,
            );
          }
          activeCalls.delete(call.id);
          break;
        }
      }
    }
  });
}
