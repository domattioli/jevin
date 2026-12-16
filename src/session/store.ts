// Sessions as a JSONL tree (pi): each entry has id and parentId, so resume and fork stay in one file.
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { Message } from "../core/types.ts";

export interface Entry {
  id: string;
  parentId: string | null;
  at: string;
  message: Message;
}

export class SessionStore {
  readonly file: string;
  private entries = new Map<string, Entry>();
  /** The current tip of the conversation. */
  leaf: string | null = null;

  constructor(file: string) {
    this.file = file;
    if (fs.existsSync(file)) {
      for (const line of fs.readFileSync(file, "utf8").split("\n")) {
        if (!line.trim()) continue;
        const e = JSON.parse(line) as Entry;
        this.entries.set(e.id, e);
        this.leaf = e.id;
      }
    }
  }

  static newFile(dir: string): string {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    return path.join(dir, `${stamp}.jsonl`);
  }

  append(message: Message): Entry {
    const e: Entry = { id: randomUUID(), parentId: this.leaf, at: new Date().toISOString(), message };
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.appendFileSync(this.file, JSON.stringify(e) + "\n");
    this.entries.set(e.id, e);
    this.leaf = e.id;
    return e;
  }

  /** Messages from the root to the given entry (default: the leaf). */
  path(to: string | null = this.leaf): Message[] {
    const out: Message[] = [];
    let id = to;
    while (id) {
      const e = this.entries.get(id);
      if (!e) throw new Error(`unknown entry ${id}`);
      out.unshift(e.message);
      id = e.parentId;
    }
    return out;
  }

  /** Continue from an earlier entry. The next append starts a new branch. */
  fork(at: string): void {
    if (!this.entries.has(at)) throw new Error(`unknown entry ${at}`);
    this.leaf = at;
  }

  list(): Entry[] {
    return [...this.entries.values()];
  }
}
