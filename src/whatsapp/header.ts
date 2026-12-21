import { esc } from "../utils/format.js";
import type { ChatInfo } from "./contacts.js";

type HeaderOptions = {
  viewOnce?: boolean;
  /** Pesan hasil ekstrak lewat perintah /vo */
  extracted?: boolean;
};

/**
 * Baris pembuka pesan di dalam topik. Chat pribadi tidak butuh nama pengirim
 * (sudah jadi nama topik); di grup nama pengirim ditampilkan.
 */
export function buildHeader(chat: ChatInfo, opts: HeaderOptions = {}) {
  let header = "";
  if (opts.extracted) {
    header += `🔓 <i>Ekstrak pesan${opts.viewOnce ? " sekali lihat" : ""}</i>\n`;
  } else if (opts.viewOnce) {
    header += "👁️ <i>(sekali lihat)</i>\n";
  }
  if (chat.isGroup) {
    header += `👤 <b>${esc(chat.sender)}</b> · <code>${esc(chat.number)}</code>\n`;
  }
  return header;
}
