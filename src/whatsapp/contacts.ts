import type { WASocket } from "@whiskeysockets/baileys";
import type { ChatTarget } from "../telegram/topics.js";
import { isGroupJid, userPart } from "../utils/jid.js";
import { store } from "../utils/store.js";

const groupNameCache = new Map<string, string>();

function updateContact(
  id?: string | null,
  name?: string | null,
  notify?: string | null,
) {
  if (!id || (!name && !notify)) return;
  store.setContact(userPart(id), {
    ...(name ? { name } : {}),
    ...(notify ? { notify } : {}),
  });
}

type RawContact = {
  id?: string;
  lid?: string;
  phoneNumber?: string;
  name?: string;
  notify?: string;
};

export function registerContactEvents(sock: WASocket) {
  const register = (c: RawContact) => {
    for (const id of [c.id, c.lid, c.phoneNumber]) {
      updateContact(id, c.name, c.notify);
    }
  };

  sock.ev.on("contacts.upsert", (contacts) => contacts.forEach(register));
  sock.ev.on("contacts.update", (updates) => updates.forEach(register));
  sock.ev.on("messaging-history.set", ({ contacts }) =>
    contacts.forEach(register),
  );
}

/** Semua identitas (LID dan nomor) milik satu orang. */
async function aliases(
  sock: WASocket,
  ...jids: Array<string | null | undefined>
): Promise<string[]> {
  const list = jids.filter((j): j is string => !!j);
  const mapping = (sock.signalRepository as any).lidMapping;
  for (const j of [...list]) {
    try {
      const other = j.endsWith("@lid")
        ? await mapping?.getPNForLID(j)
        : j.endsWith("@s.whatsapp.net")
          ? await mapping?.getLIDForPN(j)
          : null;
      if (other) list.push(other);
    } catch {}
  }
  return list;
}

/** Nama kontak tersimpan diutamakan, baru nama profil (pushName). */
function getContactName(
  jids: string[],
  pushName?: string | null,
): string | undefined {
  const found = jids.map((j) => store.getContact(userPart(j)));
  return (
    found.find((c) => c?.name)?.name ||
    pushName ||
    found.find((c) => c?.notify)?.notify
  );
}

/** Apakah akun sendiri (nomor atau LID) termasuk yang di-tag. */
export async function isMentioningMe(sock: WASocket, mentioned: string[]) {
  const own = [sock.user?.id, (sock.user as any)?.lid]
    .filter(Boolean)
    .map((j) => userPart(j));
  for (const jid of mentioned) {
    const ids = await aliases(sock, jid);
    if (ids.some((j) => own.includes(userPart(j)))) return true;
  }
  return false;
}

/** Ganti "@2472894829" di teks dengan "@Nama". */
export async function applyMentions(
  sock: WASocket,
  text: string,
  mentioned: string[],
): Promise<string> {
  for (const jid of mentioned) {
    const ids = await aliases(sock, jid);
    const phone = ids.find((j) => j.endsWith("@s.whatsapp.net"));
    const me = [sock.user?.id, (sock.user as any)?.lid].some(
      (own) => own && ids.some((j) => userPart(j) === userPart(own)),
    );
    const name =
      getContactName(ids) ||
      (me ? sock.user?.name : undefined) ||
      (phone ? userPart(phone) : undefined);
    if (!name) continue;
    text = text.replace(
      new RegExp(`@${userPart(jid)}(?!\\d)`, "g"),
      () => `@${name}`,
    );
  }
  return text;
}

export async function getGroupName(sock: WASocket, jid: string) {
  const cached = groupNameCache.get(jid);
  if (cached) return cached;
  try {
    const meta = await sock.groupMetadata(jid);
    groupNameCache.set(jid, meta.subject);
    return meta.subject;
  } catch {
    return jid;
  }
}

type PhoneLookup = {
  /** Nomor telepon (digit saja) bila berhasil dipetakan */
  pn: string | null;
  /** Teks untuk ditampilkan ke manusia */
  label: string;
};

export async function lookupPhone(
  sock: WASocket,
  ...jids: Array<string | null | undefined>
): Promise<PhoneLookup> {
  const list = jids.filter((j): j is string => !!j);

  for (const j of list) {
    if (j.endsWith("@s.whatsapp.net")) {
      const pn = userPart(j);
      return { pn, label: pn };
    }
  }

  for (const j of list) {
    if (!j.endsWith("@lid")) continue;
    try {
      const pn = await (sock.signalRepository as any).lidMapping?.getPNForLID(
        j,
      );
      if (pn) {
        const digits = userPart(pn);
        return { pn: digits, label: digits };
      }
    } catch {}
  }

  const lid = list.find((j) => j.endsWith("@lid"));
  if (lid) {
    return {
      pn: null,
      label: `${userPart(lid)} (LID, nomor belum terpetakan)`,
    };
  }
  return { pn: null, label: list[0] ? userPart(list[0]) : "unknown" };
}

export async function resolvePhone(
  sock: WASocket,
  ...jids: Array<string | null | undefined>
): Promise<string> {
  return (await lookupPhone(sock, ...jids)).label;
}

export type ChatSource = {
  remoteJid: string;
  remoteJidAlt?: string | null;
  participant?: string | null;
  participantAlt?: string | null;
  pushName?: string | null;
};

export type ChatInfo = ChatTarget & {
  isGroup: boolean;
  /** Nomor pengirim (untuk grup: anggota yang mengirim) */
  number: string;
  /** Nama pengirim */
  sender: string;
};

export async function resolveChat(
  sock: WASocket,
  src: ChatSource,
): Promise<ChatInfo> {
  const isGroup = isGroupJid(src.remoteJid);

  const { pn, label } = isGroup
    ? await lookupPhone(sock, src.participantAlt, src.participant)
    : await lookupPhone(sock, src.remoteJidAlt, src.remoteJid);

  const senderIds = isGroup
    ? await aliases(sock, src.participant, src.participantAlt)
    : await aliases(sock, src.remoteJid, src.remoteJidAlt);
  // Simpan nama profil supaya mention orang ini bisa dikenali nanti
  for (const id of senderIds) updateContact(id, null, src.pushName);
  const sender = getContactName(senderIds, src.pushName) || label;

  // Satu kontak = satu topik, apa pun format JID-nya (LID atau nomor)
  const jid = isGroup || !pn ? src.remoteJid : `${pn}@s.whatsapp.net`;

  return {
    jid,
    isGroup,
    number: label,
    sender,
    title: () => (isGroup ? getGroupName(sock, jid) : Promise.resolve(sender)),
  };
}
