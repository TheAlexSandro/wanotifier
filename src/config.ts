import "dotenv/config";
import { join } from "node:path";

const MB = 1024 * 1024;

// Semua data yang harus bertahan antar deploy (creds WA + pemetaan topik) ada di sini.
// Arahkan DATA_DIR ke volume persisten milik server.
const dataDir = process.env.DATA_DIR ?? "data";

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} wajib diisi`);
  return value;
}

const csv = (value?: string) =>
  (value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

export const config = {
  port: Number(process.env.PORT ?? 8080),
  dataDir,
  dataFile: process.env.DATA_FILE ?? join(dataDir, "store.json"),

  tg: {
    token: required("TELEGRAM_BOT_TOKEN"),
    // ID supergroup Telegram (dengan fitur Topics aktif) tempat semua topik dibuat
    chatId: required("TELEGRAM_CHAT_ID"),
    apiBase: process.env.TELEGRAM_API_BASE ?? "https://api.telegram.org",
    proxy: process.env.TELEGRAM_PROXY,
    // Kosong = semua anggota grup boleh membalas ke WhatsApp
    allowedUserIds: new Set(csv(process.env.TELEGRAM_ALLOWED_USER_IDS)),
    // Pesan Telegram yang lebih tua dari ini tidak diteruskan (misal bot sempat offline)
    staleAfterSec: 5 * 60,
    // Batas unduh file via Bot API
    downloadLimit: 20 * MB,
  },

  wa: {
    phoneNumber: process.env.WA_PHONE_NUMBER?.replace(/\D/g, ""),
    authDb: process.env.AUTH_DB ?? join(dataDir, "auth.db"),
  },

  viewOnce: {
    command: (process.env.VO_COMMAND ?? "/vo").trim().toLowerCase(),
    auto: process.env.AUTO_VIEW_ONCE !== "0",
    cacheMax: 30,
    cacheTtlMs: 60 * 60_000,
  },

  // Batas ukuran media WA -> Telegram
  mediaLimit: {
    image: 10 * MB,
    video: 50 * MB,
    voice: 50 * MB,
    audio: 50 * MB,
  },

  albumWaitMs: 3000,
} as const;
