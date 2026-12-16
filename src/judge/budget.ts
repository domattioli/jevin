// Spend ledger for live judge calls. Stops before the cap, never after.
import fs from "node:fs";
import path from "node:path";

/** Jev 1.13/1.14 input price from docs.typesafe.ai/go/models (Dec 2026): $0.042 per million tokens. Output is free. */
export const JEV_USD_PER_INPUT_TOKEN = 0.042 / 1_000_000;

export interface Ledger {
  capUsd: number;
  spentUsd: number;
  calls: number;
  inputTokens: number;
}

export class BudgetExceeded extends Error {}

export class Budget {
  readonly file: string;
  ledger: Ledger;

  constructor(file: string, capUsd: number) {
    this.file = file;
    let ledger: Ledger = { capUsd, spentUsd: 0, calls: 0, inputTokens: 0 };
    try {
      ledger = { ...ledger, ...JSON.parse(fs.readFileSync(file, "utf8")), capUsd };
    } catch {
      // new ledger
    }
    this.ledger = ledger;
  }

  /** Rough pre-call estimate: ~3 chars per token, doubled for safety. */
  static estimateTokens(payload: unknown): number {
    return Math.ceil((JSON.stringify(payload).length / 3) * 2);
  }

  check(estimatedTokens: number): void {
    const est = estimatedTokens * JEV_USD_PER_INPUT_TOKEN;
    if (this.ledger.spentUsd + est > this.ledger.capUsd) {
      throw new BudgetExceeded(
        `judge budget would pass the cap: spent $${this.ledger.spentUsd.toFixed(6)} of $${this.ledger.capUsd}, next call ~$${est.toFixed(6)}`,
      );
    }
  }

  record(inputTokens: number): void {
    this.ledger.calls += 1;
    this.ledger.inputTokens += inputTokens;
    this.ledger.spentUsd += inputTokens * JEV_USD_PER_INPUT_TOKEN;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.ledger, null, 2));
  }
}
