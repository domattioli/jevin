#!/usr/bin/env node
// jevin CLI: chat (default), exec "<prompt>", judge "<command>", budget.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";
import { parseArgs } from "node:util";
import { loadConfig, type Config } from "../config.ts";
import { Agent } from "../core/loop.ts";
import { baseSystemPrompt } from "../core/system-prompt.ts";
import { findContextFiles, renderContext } from "../context/agentsmd.ts";
import { SessionStore } from "../session/store.ts";
import { Policy, type Mode } from "../permission/policy.ts";
import { builtinTools, readOnlyTools } from "../tools/index.ts";
import { serviceTools } from "../services/index.ts";
import { makeProvider } from "../providers/index.ts";
import { JevJudge } from "../judge/jev.ts";
import { Budget } from "../judge/budget.ts";
import { judgeBash } from "../judge/bash-risk.ts";
import type { Judge } from "../judge/types.ts";
import { approvalPrompt, render } from "./render.ts";

const HELP = `jevin – coding agent. Claude (or any OpenAI-compatible model) does the work; Jev judges risk.

Usage:
  jevin [options]                 chat in this folder
  jevin exec "<prompt>" [options] run one task and exit (code 0 only when it ended normally)
  jevin judge "<command>"         ask Jev how risky a shell command is (one live call)
  jevin budget                    show live Jev spend
  jevin services                  show which outside services are on
  jevin project <cmd> <config>    run a project's checks and Jev gates (jevin project --help)

Options:
  --provider anthropic|openai|mock   default anthropic
  --model <id>                       default claude-opus-5-5 for anthropic
  --mode read-only|workspace-write|full
  --plan                             read-only tools only
  --judge jev|none                   default jev (needs TYPESAFE_API_KEY)
  --resume <session.jsonl>
  --yes                              allow every "ask" (careful)
`;

const budgetFor = (cfg: Config, cwd: string) => new Budget(path.join(cwd, ".jevin", "budget.json"), cfg.judgeBudgetUsd);

const judgeFor = (cfg: Config, cwd: string, budget: Budget): Judge =>
  new JevJudge({ budget, model: cfg.judgeModel, logFile: path.join(cwd, ".jevin", "judge.log.jsonl") });

async function main() {
  if (process.argv[2] === "project") {
    const { projectMain } = await import("./project.ts");
    process.exitCode = await projectMain(process.argv.slice(3));
    return;
  }
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      provider: { type: "string" },
      model: { type: "string" },
      mode: { type: "string" },
      plan: { type: "boolean" },
      judge: { type: "string" },
      resume: { type: "string" },
      yes: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) return void process.stdout.write(HELP);
  const cwd = process.cwd();
  const flags: Partial<Config> = {};
  if (values.provider) flags.provider = values.provider;
  if (values.model) flags.model = values.model;
  if (values.mode) flags.mode = values.mode as Mode;
  if (values.judge) flags.judge = values.judge as Config["judge"];
  const cfg = loadConfig(cwd, flags);
  const [cmd, ...rest] = positionals;
  const argument = rest.join(" ").trim();

  if (cmd === "services") {
    for (const st of serviceTools().status) console.log(`${st.on ? "on " : "off"} ${st.name.padEnd(12)} ${st.on ? st.tools.join(", ") : `set ${st.envKey}`}`);
    return;
  }
  if (cmd === "budget") {
    return void console.log(JSON.stringify(budgetFor(cfg, cwd).ledger, null, 2));
  }
  if (cmd === "judge") {
    if (!argument) throw new Error("judge needs a command");
    const budget = budgetFor(cfg, cwd);
    const v = await judgeBash(judgeFor(cfg, cwd, budget), argument, cwd);
    console.log(JSON.stringify(v, null, 2));
    return void console.log(`spent so far: $${budget.ledger.spentUsd.toFixed(6)} of $${budget.ledger.capUsd}`);
  }

  if (cmd !== undefined && cmd !== "exec") throw new Error(`unknown command "${cmd}" (see jevin --help)`);
  if (cmd === "exec" && !argument) throw new Error("exec needs a prompt");
  if (values.resume !== undefined && !fs.existsSync(values.resume)) throw new Error(`session file not found: ${values.resume}`);

  // Only "none" turns the judge off: a typo must not. The ledger is opened only when the judge can spend.
  const judge = cfg.judge === "none" ? undefined : judgeFor(cfg, cwd, budgetFor(cfg, cwd));
  const mode: Mode = values.plan ? "read-only" : cfg.mode;
  const policy = new Policy({ mode, workspace: cwd, rules: cfg.rules, ...(judge ? { judge } : {}) });
  const session = new SessionStore(values.resume ?? SessionStore.newFile(path.join(cwd, ".jevin", "sessions")));
  const context = renderContext(findContextFiles(cwd));
  const system = [baseSystemPrompt(cwd, mode), context].filter(Boolean).join("\n\n");
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  let turn: AbortController | undefined;
  let ended = "";
  const inputEnded = new AbortController();
  rl.on("close", () => inputEnded.abort());
  // At a terminal, Ctrl-C arrives here and not as a signal: stop the running turn, or leave when none runs.
  rl.on("SIGINT", () => {
    if (!turn) rl.close();
    else if (turn.signal.aborted) process.exit(1); // asked twice: the turn does not stop by itself
    else turn.abort();
  });
  // A stop signal must also stop the command that is running, and not only this process.
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
    process.on(sig, () => {
      turn?.abort();
      process.exit(128 + os.constants.signals[sig]);
    });
  /** Rejects when the input has ended or the turn is stopped. A plain question would then never settle. */
  const ask = (text: string) => rl.question(text, { signal: AbortSignal.any(turn ? [inputEnded.signal, turn.signal] : [inputEnded.signal]) });
  const agent = new Agent({
    provider: makeProvider(cfg.provider, cfg.model),
    tools: [...(values.plan ? readOnlyTools : builtinTools), ...serviceTools().tools.filter((t) => !values.plan || t.readOnly)],
    policy,
    session,
    system,
    cwd,
    emit: (e) => {
      if (e.type === "turn_end") ended = e.reason;
      render(e);
    },
    approve: async (req) => {
      if (values.yes) return true;
      try {
        return /^y(es)?$/i.test((await ask(approvalPrompt(req))).trim());
      } catch {
        return false; // nobody said yes
      }
    },
  });
  const run = async (text: string) => {
    turn = new AbortController();
    await agent.run(text, turn.signal);
    turn = undefined;
  };

  if (cmd === "exec") {
    await run(argument);
    rl.close();
    if (ended !== "done") process.exitCode = 1;
    return;
  }
  console.log(`jevin · ${cfg.provider}${cfg.model ? `/${cfg.model}` : ""} · ${mode} · judge ${judge ? "jev" : "off"} · session ${session.file}`);
  console.log("Type a request. /exit to quit.");
  while (true) {
    const line = (await ask("› ").catch(() => "/exit")).trim(); // the input ended
    if (!line) continue;
    if (line === "/exit" || line === "/quit") break;
    await run(line);
  }
  rl.close();
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
