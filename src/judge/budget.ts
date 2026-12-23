// Spend ledger for live judge calls. Stops before the cap, never after.
import { randomUUID } from "node:crypto";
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

function isStale(lock: string): boolean {
  const at = fs.statSync(lock, { throwIfNoEntry: false })?.mtimeMs;
  return at !== undefined && Math.abs(Date.now() - at) > STALE_LOCK_MS;
}

/** False when the lock exists. The token in it says who holds it. */
function createLock(lock: string, token: string): boolean {
  let fd: number;
  try {
    fd = fs.openSync(lock, "wx");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw e;
  }
  try {
    fs.writeFileSync(fd, token);
  } catch (e) {
    fs.unlinkSync(lock);
    throw e;
  } finally {
    fs.closeSync(fd);
  }
  return true;
}

function holds(lock: string, token: string): boolean {
  try {
    return fs.readFileSync(lock, "utf8") === token;
  } catch {
    return false;
  }
}

function dropLock(lock: string, token: string): void {
  if (holds(lock, token)) fs.rmSync(lock, { force: true });
}

/** Wait for the lock and take it. Returns the token of this holder. */
function takeLock(lock: string): string {
  const token = randomUUID();
  while (!createLock(lock, token)) {
    if (!isStale(lock)) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
      continue;
    }
    // Many processes can see the same old lock. One at a time may remove it, and only after a second look: the lock
    // can be a new one by now, and to remove that would let two processes write at once.
    const turn = `${lock}.old`;
    const mine = takeLock(turn);
    try {
      if (isStale(lock)) fs.unlinkSync(lock);
    } catch (e) {
      throw new Error(`cannot remove the old lock ${lock} of the judge budget ledger: ${(e as Error).message}. Delete it by hand.`);
    } finally {
      dropLock(turn, mine);
    }
  }
  return token;
}

/**
 * Run `use` while no other process can touch the ledger. `use` gets the real path, since a move onto a symlink would
 * split the ledger in two, and a check that the lock is still ours, since a process that was paused can lose it.
 */
function withLock<T>(file: string, use: (real: string, stillOurs: () => boolean) => T): T {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const real = fs.existsSync(file) ? fs.realpathSync(file) : file;
  const lock = `${real}.lock`;
  const token = takeLock(lock);
  try {
    return use(real, () => holds(lock, token));
  } finally {
    dropLock(lock, token);
  }
}

/** Write a new file that can take the place of `real`: same mode and, where that is allowed, same owner. */
function writeCopy(real: string, copy: string, text: string): void {
  const old = fs.statSync(real, { throwIfNoEntry: false });
  // Closed to others until the mode is set, so the text of a private ledger is never open for a moment.
  fs.writeFileSync(copy, text, old ? { mode: 0o600 } : {});
  if (!old) return;
  const now = fs.statSync(copy);
  if (now.uid !== old.uid || now.gid !== old.gid) {
    try {
      fs.chownSync(copy, old.uid, old.gid);
    } catch {
      // Only root may give a file away.
    }
  }
  fs.chmodSync(copy, old.mode & 0o777);
}

/**
 * Read, change and write the ledger as one step, so processes that share it do not lose each other's spend.
 * The new text replaces the file in one move, so a crash leaves the old ledger and never half of a new one.
 * `change` runs again when another process took the lock in the meantime.
 */
export function updateLedger<T extends Ledger>(file: string, change: (now: Ledger | undefined) => T): T {
  for (;;) {
    const done = withLock(file, (real, stillOurs) => {
      const next = change(readLedger(real));
      const copy = `${real}.${process.pid}.tmp`;
      try {
        writeCopy(real, copy, JSON.stringify(next, null, 2));
        if (!stillOurs()) return undefined;
        fs.renameSync(copy, real);
      } catch (e) {
        throw new Error(`cannot write the judge budget ledger ${real}: ${(e as Error).message}`);
      } finally {
        fs.rmSync(copy, { force: true });
      }
      return next;
    });
    if (done) return done;
  }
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
