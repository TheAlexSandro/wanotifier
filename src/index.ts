import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { config } from "./config.js";
import makeWASocket, {
  fetchLatestBaileysVersion,
} from "@whiskeysockets/baileys";
import { useSqliteAuthState } from "./sqliteAuth.js";
import { startPolling } from "./telegram/poller.js";
import { startHealthServer } from "./utils/health.js";
import { store } from "./utils/store.js";
import { startCallWatchdog, registerCallEvents } from "./whatsapp/calls.js";
import { registerConnectionEvents } from "./whatsapp/connection.js";
import { registerContactEvents } from "./whatsapp/contacts.js";
import { registerMessageEvents } from "./whatsapp/incoming.js";
import { handleTelegramMessage } from "./whatsapp/outgoing.js";
import { logger, setSocket } from "./whatsapp/session.js";

async function start() {
  const { state, saveCreds } = useSqliteAuthState(config.wa.authDb);
  const { version } = await fetchLatestBaileysVersion();

  const sock = makeWASocket({
    version,
    auth: state,
    logger,
    markOnlineOnConnect: false,
    syncFullHistory: false,
  });
  setSocket(sock);

  sock.ev.on("creds.update", saveCreds);
  registerConnectionEvents(sock, () => void start());
  registerContactEvents(sock);
  registerMessageEvents(sock);
  registerCallEvents(sock);
}

mkdirSync(config.dataDir, { recursive: true });
mkdirSync(dirname(config.wa.authDb), { recursive: true });
console.log(`Data disimpan di: ${config.wa.authDb} dan ${config.dataFile}`);

startHealthServer(config.port);
startCallWatchdog();
startPolling(handleTelegramMessage);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    store.flush();
    process.exit(0);
  });
}

start().catch((e) => {
  console.error(e);
  process.exit(1);
});
