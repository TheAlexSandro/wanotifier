import { config } from "../config.js";
import { store } from "../utils/store.js";
import { tgJson, type TgResult } from "./api.js";

/** Chat WhatsApp yang dipetakan ke satu topik Telegram. */
export type ChatTarget = {
  /** JID kanonis chat (nomor@s.whatsapp.net atau id@g.us) */
  jid: string;
  /** Dipanggil hanya saat topik baru perlu dibuat */
  title: () => Promise<string>;
};

const TOPIC_NAME_MAX = 128;
const pending = new Map<string, Promise<number>>();

async function createTopic(target: ChatTarget): Promise<number> {
  const name = ((await target.title()).trim() || target.jid).slice(0, TOPIC_NAME_MAX);
  const res = await tgJson<{ message_thread_id: number }>("createForumTopic", {
    chat_id: config.tg.chatId,
    name,
  });
  if (!res.ok) {
    throw new Error(`Gagal membuat topik "${name}": ${res.description}`);
  }
  store.setTopic(target.jid, res.result.message_thread_id);
  return res.result.message_thread_id;
}

export function ensureTopic(target: ChatTarget): Promise<number> {
  const existing = store.getTopic(target.jid);
  if (existing) return Promise.resolve(existing);

  let promise = pending.get(target.jid);
  if (!promise) {
    promise = createTopic(target).finally(() => pending.delete(target.jid));
    pending.set(target.jid, promise);
  }
  return promise;
}

const isThreadGone = (description: string) =>
  /message thread not found/i.test(description);

/**
 * Jalankan `fn` di topik milik chat. Topik dibuat bila belum ada, dan dibuat
 * ulang sekali jika ternyata sudah dihapus dari Telegram.
 */
export async function withTopic<T>(
  target: ChatTarget,
  fn: (threadId: number) => Promise<TgResult<T>>,
): Promise<TgResult<T>> {
  try {
    let res = await fn(await ensureTopic(target));
    if (!res.ok && isThreadGone(res.description)) {
      store.deleteTopic(target.jid);
      res = await fn(await ensureTopic(target));
    }
    return res;
  } catch (e) {
    return { ok: false, code: 0, description: (e as Error).message };
  }
}
