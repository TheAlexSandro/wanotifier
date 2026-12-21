import type { WASocket } from "@whiskeysockets/baileys";
import pino from "pino";

export const logger = pino({ level: "silent" });

let current: WASocket | undefined;

export const setSocket = (sock: WASocket) => {
  current = sock;
};

export function getSocket(): WASocket {
  if (!current) throw new Error("WhatsApp belum terhubung");
  return current;
}
