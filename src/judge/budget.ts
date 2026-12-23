// Spend ledger for live judge calls. Stops before the cap, never after.
import fs from "node:fs";
import path from "node:path";
import { inspect } from "node:util";

/** Jev 1.13/1.14 input price from docs.typesafe.ai/go/models (Dec 2026): $0.042 per million tokens. Output is free. */
export const JEV_USD_PER_INPUT_TOKEN = 0.042 / 1_000_000;

export interface Ledger {
  capUsd: number;
  spentUsd: number;
  calls: number;
  inputTokens: number;
}

export class BudgetExceeded extends Error {}

function isAmount(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && n >= 0;
}

/** Undefined when there is no file yet: a new ledger. An unreadable ledger is an error, never a reset. */
export function readLedger(file: string): Ledger | undefined {
  const bad = (why: string) => new Error(`cannot use the judge budget ledger ${file}: ${why}. Fix or move it; not resetting.`);
  let l: Partial<Ledger> | null;
  try {
    l = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw bad((e as Error).message);
  }
  if (l === null || typeof l !== "object" || Array.isArray(l)) throw bad("it is not a JSON object");
  if (!isAmount(l.spentUsd)) throw bad(`spentUsd is ${inspect(l.spentUsd)}`);
  for (const k of ["calls", "inputTokens"] as const) {
    if (l[k] !== undefined && !isAmount(l[k])) throw bad(`${k} is ${inspect(l[k])}`);
  }
  return { capUsd: 10, calls: 0, inputTokens: 0, ...l } as Ledger;
}

/** A holder needs a few milliseconds. An older lock was left by a process that died. */
const STALE_LOCK_MS = 5000;

function takeLock(lock: string): void {
  for (;;) {
    try {
      fs.closeSync(fs.openSync(lock, "wx"));
      return;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
    const at = fs.statSync(lock, { throwIfNoEntry: false })?.mtimeMs;
    if (at !== undefined && Math.abs(Date.now() - at) > STALE_LOCK_MS) fs.rmSync(lock, { force: true });
    else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
  }
}

/** Run `use` while no other process can touch the ledger. `use` gets the real path: a move onto a symlink would split the ledger in two. */
function withLock<T>(file: string, use: (real: string) => T): T {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const real = fs.existsSync(file) ? fs.realpathSync(file) : file;
  const lock = `${real}.lock`;
  takeLock(lock);
  try {
    return use(real);
  } finally {
    fs.rmSync(lock, { force: true });
  }
}

/**
 * Read, change and write the ledger as one step, so processes that share it do not lose each other's spend.
 * The new text replaces the file in one move, so a crash leaves the old ledger and never half of a new one.
 */
export function updateLedger<T extends Ledger>(file: string, change: (now: Ledger | undefined) => T): T {
  return withLock(file, (real) => {
    const next = change(readLedger(real));
    fs.writeFileSync(`${real}.tmp`, JSON.stringify(next, null, 2));
    fs.renameSync(`${real}.tmp`, real);
    return next;
  });
}

export class Budget {
  readonly file: string;
  ledger: Ledger;

  constructor(file: string, capUsd: number) {
    // Every comparison with NaN is false, so a cap that is not a number would never stop a call.
    if (!isAmount(capUsd)) throw new Error(`the judge budget cap must be a number of US dollars, 0 or more, got ${inspect(capUsd)}`);
    this.file = file;
    const empty: Ledger = { capUsd, spentUsd: 0, calls: 0, inputTokens: 0 };
    this.ledger = { ...empty, ...readLedger(file), capUsd };
  }

  /** Rough pre-call estimate: ~3 chars per token, doubled for safety. */
  static estimateTokens(payload: unknown): number {
    return Math.ceil((JSON.stringify(payload).length / 3) * 2);
  }

  /** What is on disk, other processes' spend included, but never less than this process has already seen. */
  private latest(onDisk: Ledger | undefined): Ledger {
    return onDisk && onDisk.spentUsd >= this.ledger.spentUsd ? { ...onDisk, capUsd: this.ledger.capUsd } : this.ledger;
  }

  check(estimatedTokens: number): void {
    // Takes the lock as record() will, so a ledger that cannot be written stops the call before it is paid for.
    this.ledger = this.latest(withLock(this.file, readLedger));
    const est = estimatedTokens * JEV_USD_PER_INPUT_TOKEN;
    if (!(this.ledger.spentUsd + est <= this.ledger.capUsd)) {
      throw new BudgetExceeded(
        `judge budget would pass the cap: spent $${this.ledger.spentUsd.toFixed(6)} of $${this.ledger.capUsd}, next call ~$${est.toFixed(6)}`,
      );
    }
  }

  record(inputTokens: number): void {
    if (!isAmount(inputTokens)) throw new Error(`bad token count for the judge budget: ${inspect(inputTokens)}`);
    const add = (l: Ledger): Ledger => ({
      ...l,
      calls: l.calls + 1,
      inputTokens: l.inputTokens + inputTokens,
      spentUsd: l.spentUsd + inputTokens * JEV_USD_PER_INPUT_TOKEN,
    });
    try {
      this.ledger = updateLedger(this.file, (now) => add(this.latest(now)));
    } catch (e) {
      // The money is spent even if the file cannot say so. Keep it in memory so this process still stops at the cap.
      this.ledger = add(this.ledger);
      throw e;
    }
  }
}
