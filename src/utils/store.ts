import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import { config } from "../config.js";

/** Tautan antara satu pesan Telegram dan pesan WhatsApp-nya (dipakai untuk reply). */
export type LinkedMessage = {
  waId: string;
  fromMe: boolean;
  /** Pengirim asli di grup, persis seperti diterima dari WhatsApp */
  participant?: string;
  /** Teks ringkas untuk ditampilkan saat pesan ini di-quote */
  preview: string;
};

export type ContactInfo = { name?: string; notify?: string };

type Persisted = {
  contacts?: Record<string, ContactInfo>;
  topics?: Record<string, number>;
  messages?: Array<[number, LinkedMessage]>;
};

const MAX_LINKS = 5000;
const SAVE_DELAY_MS = 1000;
const PREVIEW_MAX = 300;

class Store {
  private topics = new Map<string, number>(); // chat jid -> thread id
  private jids = new Map<number, string>(); // thread id -> chat jid
  private byTg = new Map<number, LinkedMessage>(); // tg message id -> WA
  private tgByWa = new Map<string, number>(); // WA message id -> tg message id
  private contacts = new Map<string, ContactInfo>(); // nomor/LID -> nama
  private timer?: NodeJS.Timeout;

  constructor(private readonly file: string) {
    this.load();
  }

  getContact(key: string) {
    return this.contacts.get(key);
  }

  setContact(key: string, info: ContactInfo) {
    const old = this.contacts.get(key);
    const next = { ...old, ...info };
    if (old?.name === next.name && old?.notify === next.notify) return;
    this.contacts.set(key, next);
    this.scheduleSave();
  }

  getTopic(jid: string) {
    return this.topics.get(jid);
  }

  getJid(threadId: number) {
    return this.jids.get(threadId);
  }

  findTopicJidByName(name: string): string | undefined {
    const n = name.trim().toLowerCase();
    if (!n) return undefined;
    const hits: string[] = [];
    for (const [key, info] of this.contacts) {
      const jid = `${key}@s.whatsapp.net`;
      if (!this.topics.has(jid)) continue;
      if (
        info.name?.trim().toLowerCase() === n ||
        info.notify?.trim().toLowerCase() === n
      ) {
        hits.push(jid);
      }
    }
    return hits.length === 1 ? hits[0] : undefined;
  }

  setTopic(jid: string, threadId: number) {
    this.topics.set(jid, threadId);
    this.jids.set(threadId, jid);
    this.scheduleSave();
  }

  deleteTopic(jid: string) {
    const threadId = this.topics.get(jid);
    if (threadId === undefined) return;
    this.topics.delete(jid);
    this.jids.delete(threadId);
    this.scheduleSave();
  }

  link(tgMessageId: number, link: LinkedMessage) {
    this.byTg.set(tgMessageId, {
      ...link,
      preview: link.preview.slice(0, PREVIEW_MAX),
    });
    this.tgByWa.set(link.waId, tgMessageId);

    while (this.byTg.size > MAX_LINKS) {
      const [oldId, old] = this.byTg.entries().next().value as [
        number,
        LinkedMessage,
      ];
      this.byTg.delete(oldId);
      if (this.tgByWa.get(old.waId) === oldId) this.tgByWa.delete(old.waId);
    }
    this.scheduleSave();
  }

  getByTg(tgMessageId: number) {
    return this.byTg.get(tgMessageId);
  }

  getTgByWa(waId: string) {
    return this.tgByWa.get(waId);
  }

  flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;

    const data: Persisted = {
      topics: Object.fromEntries(this.topics),
      messages: [...this.byTg],
      contacts: Object.fromEntries(this.contacts),
    };
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(data));
      renameSync(tmp, this.file);
    } catch (e) {
      console.error("Gagal menyimpan data:", (e as Error).message);
    }
  }

  private scheduleSave() {
    if (this.timer) return;
    this.timer = setTimeout(() => this.flush(), SAVE_DELAY_MS);
  }

  private load() {
    if (!existsSync(this.file)) return;
    try {
      const data = JSON.parse(readFileSync(this.file, "utf8")) as Persisted;
      for (const [jid, threadId] of Object.entries(data.topics ?? {})) {
        this.topics.set(jid, threadId);
        this.jids.set(threadId, jid);
      }
      for (const [key, info] of Object.entries(data.contacts ?? {})) {
        this.contacts.set(key, info);
      }
      for (const [tgId, link] of data.messages ?? []) {
        this.byTg.set(tgId, link);
        this.tgByWa.set(link.waId, tgId);
      }
    } catch (e) {
      console.error(
        "Gagal membaca data, mulai dari kosong:",
        (e as Error).message,
      );
    }
  }
}

export const store = new Store(config.dataFile);
