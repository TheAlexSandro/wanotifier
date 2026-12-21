import { rmSync } from "node:fs";
import { DisconnectReason, type WASocket } from "@whiskeysockets/baileys";
import type { Boom } from "@hapi/boom";
import { config } from "../config.js";
import { notifyGeneral } from "../telegram/notify.js";

let pairingRequested = false;

function wipeAuth() {
  const base = config.wa.authDb;
  for (const file of [base, `${base}-wal`, `${base}-shm`, `${base}-journal`]) {
    rmSync(file, { force: true });
  }
}

export function registerConnectionEvents(
  sock: WASocket,
  reconnect: () => void,
) {
  sock.ev.on(
    "connection.update",
    async ({ connection, lastDisconnect, qr }) => {
      if (qr && !sock.authState.creds.registered && !pairingRequested) {
        const phone = config.wa.phoneNumber;
        if (!phone) {
          console.error("WA_PHONE_NUMBER belum diisi di .env");
          void notifyGeneral(
            "⚠️ <code>WA_PHONE_NUMBER</code> belum diisi di .env, pairing code tidak bisa dibuat.",
          );
        } else {
          pairingRequested = true;
          try {
            const code = await sock.requestPairingCode(phone);
            console.log("Kode pairing:", code);
            void notifyGeneral(
              `🔑 <b>Kode pairing WhatsApp</b>\n<code>${code}</code>\n\nBuka WhatsApp → Perangkat tertaut → Tautkan dengan nomor telepon.`,
            );
          } catch (e) {
            pairingRequested = false;
            console.error("Gagal minta pairing code:", e);
          }
        }
      }

      if (connection === "open") {
        console.log("✅ WhatsApp terhubung");
        void notifyGeneral("✅ <b>WA Notifier</b> terhubung");
      }

      if (connection === "close") {
        const code = (lastDisconnect?.error as Boom | undefined)?.output
          ?.statusCode;
        console.log("Koneksi terputus, code:", code);

        if (code === DisconnectReason.loggedOut) {
          console.log("Sesi logout (401), creds dihapus dan pairing ulang");
          void notifyGeneral(
            "⚠️ <b>WA Notifier</b> logout (401). Creds dihapus, menyiapkan kode pairing baru…",
          );
          wipeAuth();
          pairingRequested = false;
          setTimeout(reconnect, 3000);
          return;
        }

        if (!sock.authState.creds.registered) pairingRequested = false;
        setTimeout(reconnect, 3000);
      }
    },
  );
}
