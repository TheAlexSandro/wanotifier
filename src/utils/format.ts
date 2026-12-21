import { Blob } from "node:buffer";

export const CAPTION_MAX = 1024;
export const MESSAGE_MAX = 4096;

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export const toBlob = (buf: Buffer, type: string) =>
  new Blob([new Uint8Array(buf)], { type });

export function extFromMime(mime: string, fallback: string) {
  const sub = mime.split("/")[1]?.split(";")[0]?.trim();
  if (!sub) return fallback;
  if (sub === "mpeg") return "mp3";
  return sub;
}

/** Potong HTML tanpa menyisakan entity terpotong (mis. "&am") yang bikin parse error. */
export function clipHtml(html: string, max = MESSAGE_MAX) {
  if (html.length <= max) return html;
  return html.slice(0, max).replace(/&[a-z#0-9]*$/i, "");
}

export function buildCaption(header: string, raw: string) {
  const head = raw ? header : header.trimEnd();
  if (!raw) return head.slice(0, CAPTION_MAX);
  let n = raw.length;
  let out = head + esc(raw);
  while (out.length > CAPTION_MAX && n > 0) {
    n = Math.max(0, n - 20);
    out = head + esc(raw.slice(0, n)) + "…";
  }
  return out.length > CAPTION_MAX ? head.trimEnd().slice(0, CAPTION_MAX) : out;
}
