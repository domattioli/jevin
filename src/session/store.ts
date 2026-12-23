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
  /** The file ends in the middle of a line, so the next entry needs a line break first. */
  private midLine = false;

  constructor(file: string) {
    this.file = file;
    if (!fs.existsSync(file)) return;
    const text = fs.readFileSync(file, "utf8");
    this.midLine = text !== "" && !text.endsWith("\n");
    text.split("\n").forEach((line, i) => {
      if (!line.trim()) return;
      let e: Entry;
      try {
        e = JSON.parse(line);
      } catch {
        // A crash in the middle of a write leaves one such line. If a later entry needs it, the parent check fails.
        process.emitWarning(`${file}:${i + 1}: skipped a broken session line`);
        return;
      }
      if (typeof e?.id !== "string" || !Array.isArray(e.message?.content)) throw new Error(`${file}:${i + 1}: not a session entry`);
      // A parent is always written before its child. This also rules out a loop.
      if (this.entries.has(e.id) || (e.parentId !== null && !this.entries.has(e.parentId)))
        throw new Error(`${file}:${i + 1}: damaged session, the entry before this one is missing or out of order`);
      this.entries.set(e.id, e);
      this.leaf = e.id;
    });
    if (text.trim() && !this.leaf) throw new Error(`${file} is not a session file`);
  }

  static newFile(dir: string): string {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    return path.join(dir, `${stamp}.jsonl`);
  }

  append(message: Message): Entry {
    const e: Entry = { id: randomUUID(), parentId: this.leaf, at: new Date().toISOString(), message };
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.appendFileSync(this.file, (this.midLine ? "\n" : "") + JSON.stringify(e) + "\n");
    this.midLine = false;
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
