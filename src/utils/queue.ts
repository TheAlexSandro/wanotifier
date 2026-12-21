/**
 * Antrean serial: semua pengiriman ke Telegram lewat sini supaya urutan pesan
 * terjaga dan pembuatan topik tidak balapan.
 * Jangan memanggil enqueue() dari dalam fungsi yang sudah berjalan di antrean (deadlock).
 */
let tail: Promise<unknown> = Promise.resolve();

export function enqueue<T>(fn: () => Promise<T>): Promise<T | undefined> {
  const run = tail.then(fn);
  tail = run.catch((e) => console.error("Queue error:", e));
  return run.catch(() => undefined);
}
