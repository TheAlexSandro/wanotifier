import { DatabaseSync } from "node:sqlite";
import {
  initAuthCreds,
  BufferJSON,
  proto,
  type AuthenticationCreds,
  type AuthenticationState,
  type SignalDataTypeMap,
} from "@whiskeysockets/baileys";

export function useSqliteAuthState(file: string): {
  state: AuthenticationState;
  saveCreds: () => Promise<void>;
} {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS auth (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  const selectStmt = db.prepare("SELECT value FROM auth WHERE key = ?");
  const upsertStmt = db.prepare(
    "INSERT INTO auth (key, value) VALUES (?, ?) " +
      "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  );
  const deleteStmt = db.prepare("DELETE FROM auth WHERE key = ?");

  const read = (key: string): any => {
    const row = selectStmt.get(key) as { value: string } | undefined;
    return row ? JSON.parse(row.value, BufferJSON.reviver) : null;
  };

  const write = (key: string, value: unknown): void => {
    upsertStmt.run(key, JSON.stringify(value, BufferJSON.replacer));
  };

  const creds: AuthenticationCreds = read("creds") ?? initAuthCreds();

  return {
    state: {
      creds,
      keys: {
        get: async (type, ids) => {
          const data: { [id: string]: SignalDataTypeMap[typeof type] } = {};
          for (const id of ids) {
            let value = read(`${type}-${id}`);
            if (type === "app-state-sync-key" && value) {
              value = proto.Message.AppStateSyncKeyData.fromObject(value);
            }
            if (value) data[id] = value;
          }
          return data;
        },
        set: async (data) => {
          db.exec("BEGIN");
          try {
            for (const category in data) {
              const items = (data as any)[category];
              for (const id in items) {
                const value = items[id];
                const key = `${category}-${id}`;
                if (value) write(key, value);
                else deleteStmt.run(key);
              }
            }
            db.exec("COMMIT");
          } catch (e) {
            db.exec("ROLLBACK");
            throw e;
          }
        },
      },
    },
    saveCreds: async () => {
      write("creds", creds);
    },
  };
}
