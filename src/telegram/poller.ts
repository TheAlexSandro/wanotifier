import { sleep } from "../utils/format.js";
import { tgJson } from "./api.js";
import type { TgMessage, TgUpdate } from "./types.js";

type Handler = (msg: TgMessage) => Promise<void>;

/** Long polling getUpdates. Bot tidak boleh punya webhook aktif. */
export function startPolling(onMessage: Handler) {
  void (async () => {
    let offset = 0;
    let conflictHinted = false;

    for (;;) {
      const res = await tgJson<TgUpdate[]>(
        "getUpdates",
        { offset, timeout: 30, allowed_updates: ["message"] },
        1,
      );

      if (!res.ok) {
        if (res.code === 409 && !conflictHinted) {
          conflictHinted = true;
          console.error(
            "getUpdates konflik: pastikan tidak ada webhook atau instance lain yang memakai bot ini.",
          );
        }
        await sleep(3000);
        continue;
      }

      for (const update of res.result) {
        offset = update.update_id + 1;
        if (!update.message) continue;
        await onMessage(update.message).catch((e) =>
          console.error("Telegram handler error:", e),
        );
      }
    }
  })();
}
