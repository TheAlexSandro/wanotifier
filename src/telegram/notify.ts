import { enqueue } from "../utils/queue.js";
import { sendText } from "./send.js";

/** Pesan sistem ke topik General. */
export const notifyGeneral = (html: string) =>
  enqueue(() => sendText(undefined, html));

/** Pesan sistem di dalam topik tertentu. */
export const notifyThread = (threadId: number, html: string, replyTo?: number) =>
  enqueue(() => sendText(threadId, html, replyTo));
