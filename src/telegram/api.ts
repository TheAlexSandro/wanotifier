import { Agent, ProxyAgent, fetch, type FormData } from "undici";
import { config } from "../config.js";
import { sleep } from "../utils/format.js";

export type TgResult<T> =
  | { ok: true; result: T }
  | { ok: false; code: number; description: string };

type TgRequest = { body: string | FormData; headers?: Record<string, string> };

type TgEnvelope<T> = {
  ok: boolean;
  result?: T;
  error_code?: number;
  description?: string;
  parameters?: { retry_after?: number };
};

const dispatcher = config.tg.proxy
  ? new ProxyAgent(config.tg.proxy)
  : new Agent({ connect: { timeout: 30_000, family: 4 } });

export async function tgCall<T>(
  method: string,
  build: () => TgRequest,
  tries = 5,
): Promise<TgResult<T>> {
  let last: TgResult<T> = { ok: false, code: 0, description: "unknown" };

  for (let i = 1; i <= tries; i++) {
    try {
      const { body, headers } = build();
      const res = await fetch(
        `${config.tg.apiBase}/bot${config.tg.token}/${method}`,
        {
          method: "POST",
          headers,
          body,
          dispatcher,
          signal: AbortSignal.timeout(120_000),
        },
      );
      const data = (await res.json()) as TgEnvelope<T>;

      if (data.ok) return { ok: true, result: data.result as T };

      last = {
        ok: false,
        code: data.error_code ?? res.status,
        description: data.description ?? res.statusText,
      };

      if (data.error_code === 429) {
        await sleep((data.parameters?.retry_after ?? 5) * 1000);
        continue;
      }

      console.error(`Telegram ${method} error:`, last.code, last.description);
      return last;
    } catch (err) {
      last = { ok: false, code: 0, description: (err as Error).message };
      console.error(
        `Telegram ${method} gagal (percobaan ${i}/${tries}):`,
        last.description,
      );
      if (i < tries) await sleep(2000 * i);
    }
  }

  console.error(`Telegram ${method} dibuang setelah semua percobaan gagal`);
  return last;
}

export function tgJson<T>(
  method: string,
  payload: Record<string, unknown>,
  tries?: number,
) {
  return tgCall<T>(
    method,
    () => ({
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
    tries,
  );
}

export async function tgDownload(
  fileId: string,
  maxBytes: number,
): Promise<Buffer> {
  const info = await tgJson<{ file_path?: string; file_size?: number }>(
    "getFile",
    { file_id: fileId },
  );
  if (!info.ok) throw new Error(`getFile gagal: ${info.description}`);

  const { file_path, file_size } = info.result;
  if (!file_path) throw new Error("File tidak tersedia");
  if (file_size && file_size > maxBytes) throw new Error("File terlalu besar");

  const res = await fetch(`${config.tg.apiBase}/file/bot${config.tg.token}/${file_path}`, {
    dispatcher,
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) throw new Error(`Unduh file gagal (${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}
