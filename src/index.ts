import "dotenv/config";
import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  getContentType,
  jidNormalizedUser,
  type WAMessage,
  type WASocket,
} from "@whiskeysockets/baileys";
import { Boom } from "@hapi/boom";
import pino from "pino";
import { fetch, Agent, ProxyAgent } from "undici";
import { createServer } from "node:http";

const PORT = Number(process.env.PORT ?? 8080);

createServer((_req, res) => {
  res.writeHead(200, { "Content-Type": "text/plain" });
  res.end("ok");
}).listen(PORT, "0.0.0.0", () => {
  console.log(`Health server listen di :${PORT}`);
});

const TG_TOKEN = process.env.TELEGRAM_BOT_TOKEN!;
const TG_CHAT_ID = process.env.TELEGRAM_CHAT_ID!;
const TG_API = process.env.TELEGRAM_API_BASE ?? "https://api.telegram.org";

if (!TG_TOKEN || !TG_CHAT_ID) {
  throw new Error("TELEGRAM_BOT_TOKEN dan TELEGRAM_CHAT_ID wajib diisi");
}

const logger = pino({ level: "silent" });
const groupNameCache = new Map<string, string>();
let pairingRequested = false;

const dispatcher = process.env.TELEGRAM_PROXY
  ? new ProxyAgent(process.env.TELEGRAM_PROXY)
  : new Agent({ connect: { timeout: 30_000, family: 4 } });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

let queue: Promise<void> = Promise.resolve();

function sendTelegram(html: string) {
  queue = queue.then(() => sendWithRetry(html));
  return queue;
}

async function sendWithRetry(html: string, tries = 5) {
  for (let i = 1; i <= tries; i++) {
    try {
      const res = await fetch(`${TG_API}/bot${TG_TOKEN}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: TG_CHAT_ID,
          text: html.slice(0, 4096),
          parse_mode: "HTML",
          disable_web_page_preview: true,
        }),
        dispatcher,
        signal: AbortSignal.timeout(30_000),
      });

      if (res.ok) return;

      if (res.status === 429) {
        const data = (await res.json()) as {
          parameters?: { retry_after?: number };
        };
        await sleep((data.parameters?.retry_after ?? 5) * 1000);
        continue;
      }

      console.error("Telegram error:", res.status, await res.text());
      return;
    } catch (err) {
      console.error(
        `Telegram gagal (percobaan ${i}/${tries}):`,
        (err as Error).message,
      );
      await sleep(2000 * i);
    }
  }
  console.error("Pesan Telegram dibuang setelah semua percobaan gagal");
}

const userPart = (jid: string) => jidNormalizedUser(jid).split("@")[0];

async function resolvePhone(
  sock: WASocket,
  ...jids: Array<string | null | undefined>
): Promise<string> {
  const list = jids.filter((j): j is string => !!j);

  for (const j of list) {
    if (j.endsWith("@s.whatsapp.net")) return userPart(j);
  }

  for (const j of list) {
    if (!j.endsWith("@lid")) continue;
    try {
      const pn = await (sock.signalRepository as any).lidMapping?.getPNForLID(
        j,
      );
      if (pn) return userPart(pn);
    } catch {}
  }

  const lid = list.find((j) => j.endsWith("@lid"));
  if (lid) return `${userPart(lid)} (LID, nomor belum terpetakan)`;
  return list[0] ? userPart(list[0]) : "unknown";
}

function extractText(msg: WAMessage): string {
  const m = msg.message;
  if (!m) return "[pesan kosong]";

  const type = getContentType(m);
  switch (type) {
    case "conversation":
      return m.conversation ?? "";
    case "extendedTextMessage":
      return m.extendedTextMessage?.text ?? "";
    case "imageMessage":
      return `📷 Gambar${m.imageMessage?.caption ? `: ${m.imageMessage.caption}` : ""}`;
    case "videoMessage":
      return `🎬 Video${m.videoMessage?.caption ? `: ${m.videoMessage.caption}` : ""}`;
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
      return `[${type ?? "unknown"}]`;
  }
}

async function getGroupName(sock: WASocket, jid: string) {
  if (groupNameCache.has(jid)) return groupNameCache.get(jid)!;
  try {
    const meta = await sock.groupMetadata(jid);
    groupNameCache.set(jid, meta.subject);
    return meta.subject;
  } catch {
    return jid;
  }
}

type CallInfo = {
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

setInterval(() => {
  const now = Date.now();
  for (const [id, info] of activeCalls) {
    if (now - info.startedAt > 2 * 60_000) {
      activeCalls.delete(id);
      if (!info.accepted) void sendTelegram(missedCallMessage(info));
    }
  }
}, 30_000);

const IGNORED_TYPES = new Set([
  "protocolMessage",
  "senderKeyDistributionMessage",
  "messageContextInfo",
]);

async function start() {
  const { state, saveCreds } = await useMultiFileAuthState(
    process.env.AUTH_DIR ?? "auth_info",
  );
  const { version } = await fetchLatestBaileysVersion();

  const sock = makeWASocket({
    version,
    auth: state,
    logger,
    markOnlineOnConnect: false,
    syncFullHistory: false,
  });

  sock.ev.on("creds.update", saveCreds);
  sock.ev.on(
    "connection.update",
    async ({ connection, lastDisconnect, qr }) => {
      if (qr && !sock.authState.creds.registered && !pairingRequested) {
        const phone = process.env.WA_PHONE_NUMBER?.replace(/\D/g, "");
        if (!phone) {
          console.error("WA_PHONE_NUMBER belum diisi di .env");
        } else {
          pairingRequested = true;
          try {
            const code = await sock.requestPairingCode(phone);
            console.log("Kode pairing:", code);
          } catch (e) {
            pairingRequested = false;
            console.error("Gagal minta pairing code:", e);
          }
        }
      }

      if (connection === "open") {
        console.log("✅ WhatsApp terhubung");
        void sendTelegram("✅ <b>WA Notifier</b> terhubung");
      }

      if (connection === "close") {
        const code = (lastDisconnect?.error as Boom | undefined)?.output
          ?.statusCode;
        const loggedOut = code === DisconnectReason.loggedOut;
        console.log("Koneksi terputus, code:", code);

        if (loggedOut) {
          void sendTelegram(
            "⚠️ <b>WA Notifier</b> logout. Hapus folder <code>auth_info</code> lalu pairing ulang.",
          );
        } else {
          if (!sock.authState.creds.registered) pairingRequested = false;
          setTimeout(start, 3000);
        }
      }
    },
  );

  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    if (type !== "notify") return;

    for (const msg of messages) {
      if (!msg.message || msg.key.fromMe) continue;
      const jid = msg.key.remoteJid;
      if (!jid || jid === "status@broadcast") continue;

      const contentType = getContentType(msg.message);
      if (!contentType || IGNORED_TYPES.has(contentType)) continue;

      const key = msg.key as any;
      const isGroup = jid.endsWith("@g.us");

      const number = isGroup
        ? await resolvePhone(sock, key.participantAlt, msg.key.participant)
        : await resolvePhone(sock, key.remoteJidAlt, jid);

      const sender = msg.pushName || number;
      const text = extractText(msg);

      let header = `💬 <b>Pesan WhatsApp</b>\n`;
      if (isGroup) {
        header += `👥 Grup: <b>${esc(await getGroupName(sock, jid))}</b>\n`;
      }
      header += `👤 Dari: <b>${esc(sender)}</b>\n📱 Nomor: <code>${esc(number)}</code>\n\n`;

      await sendTelegram(header + esc(text));
    }
  });

  sock.ev.on("call", async (calls) => {
    for (const call of calls) {
      const label = callLabel(!!call.isVideo);
      const where = call.isGroup ? " (grup)" : "";

      switch (call.status) {
        case "offer": {
          if (activeCalls.has(call.id)) break;

          const from = await resolvePhone(
            sock,
            (call as any).callerPn,
            call.from,
            (call as any).chatId,
          );

          activeCalls.set(call.id, {
            from,
            isVideo: !!call.isVideo,
            isGroup: !!call.isGroup,
            startedAt: Date.now(),
            accepted: false,
          });

          await sendTelegram(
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
            await sendTelegram(missedCallMessage(info));
          }
          activeCalls.delete(call.id);
          break;
        }

        case "reject": {
          const info = activeCalls.get(call.id);
          if (info && !info.accepted) {
            await sendTelegram(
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

start().catch((e) => {
  console.error(e);
  process.exit(1);
});
