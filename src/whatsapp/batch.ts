import { config } from "../config.js";
import type { ChatTarget } from "../telegram/topics.js";
import { forwardAlbum, type ForwardItem } from "./forward.js";

type Batch = {
  target: ChatTarget;
  header: string;
  items: ForwardItem[];
  timer?: NodeJS.Timeout;
};

const batches = new Map<string, Batch>();

/** Kumpulkan gambar/video yang datang beruntun supaya dikirim sebagai satu album. */
export function addToBatch(
  key: string,
  target: ChatTarget,
  header: string,
  item: ForwardItem,
) {
  let batch = batches.get(key);
  if (!batch) {
    batch = { target, header, items: [] };
    batches.set(key, batch);
  }
  batch.items.push(item);
  if (batch.timer) clearTimeout(batch.timer);
  batch.timer = setTimeout(() => flushBatch(key), config.albumWaitMs);
}

export function flushBatch(key: string) {
  const batch = batches.get(key);
  if (!batch) return;
  if (batch.timer) clearTimeout(batch.timer);
  batches.delete(key);
  void forwardAlbum(batch.target, batch.header, batch.items);
}
