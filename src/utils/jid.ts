import { jidNormalizedUser } from "@whiskeysockets/baileys";

export const userPart = (jid: string) => jidNormalizedUser(jid).split("@")[0];

export const isGroupJid = (jid: string) => jid.endsWith("@g.us");

export const isIgnoredJid = (jid: string) =>
  jid === "status@broadcast" ||
  jid.endsWith("@broadcast") ||
  jid.endsWith("@newsletter");
