import { closeSync, mkdirSync, openSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { NdrEvent } from "../tms/types.ts";
import type { Conversation } from "./flow.ts";

/** A customer's private chat link. The conversation starts when they first open it. */
export interface ChatLink {
  /** The NDR, and so the conversation, that it belongs to. */
  id: string;
  /** Whoever has it can read and write in the chat. */
  token: string;
  event: NdrEvent;
  copied: { by: string; at: number } | null;
  createdAt: number;
  /** The TMS no longer lists the NDR as open. */
  closed: boolean;
}

/**
 * Chat links and conversations in a SQLite file. It holds customer details, so the file is
 * readable by its owner only and must stay out of git. Use ":memory:" for a store that is
 * thrown away.
 */
export class ConversationStore {
  #db: DatabaseSync;

  constructor(path: string) {
    if (path !== ":memory:") {
      mkdirSync(dirname(path), { recursive: true });
      closeSync(openSync(path, "a", 0o600));
    }
    this.#db = new DatabaseSync(path);
    this.#db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL");
    for (const table of ["conversations", "links"]) {
      this.#db.exec(`CREATE TABLE IF NOT EXISTS ${table} (id TEXT PRIMARY KEY, data TEXT NOT NULL) STRICT`);
    }
  }

  conversations(): Conversation[] {
    return this.#all("conversations") as Conversation[];
  }

  links(): ChatLink[] {
    return this.#all("links") as ChatLink[];
  }

  saveConversation(conversation: Conversation): void {
    this.#save("conversations", conversation);
  }

  saveLink(link: ChatLink): void {
    this.#save("links", link);
  }

  close(): void {
    this.#db.close();
  }

  #all(table: "conversations" | "links"): unknown[] {
    const rows = this.#db.prepare(`SELECT data FROM ${table} ORDER BY rowid`).all();
    return rows.map((row) => JSON.parse(String(row.data)));
  }

  #save(table: "conversations" | "links", item: { id: string }): void {
    this.#db
      .prepare(`INSERT INTO ${table} (id, data) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET data = excluded.data`)
      .run(item.id, JSON.stringify(item));
  }
}
