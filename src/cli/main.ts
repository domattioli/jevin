#!/usr/bin/env node
// jevin CLI: chat (default), exec "<prompt>", judge "<command>", budget.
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
import { render } from "./render.ts";

const HELP = `jevin – coding agent. Claude (or any OpenAI-compatible model) does the work; Jev judges risk.

Usage:
  jevin [options]                 chat in this folder
  jevin exec "<prompt>" [options] run one task and exit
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

function judgeFor(cfg: Config, cwd: string): { judge?: Judge; budget: Budget } {
  const budget = new Budget(path.join(cwd, ".jevin", "budget.json"), cfg.judgeBudgetUsd);
  if (cfg.judge !== "jev") return { budget };
  const judge = new JevJudge({ budget, model: cfg.judgeModel, logFile: path.join(cwd, ".jevin", "judge.log.jsonl") });
  return { judge, budget };
}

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

  if (cmd === "services") {
    for (const st of serviceTools().status) console.log(`${st.on ? "on " : "off"} ${st.name.padEnd(12)} ${st.on ? st.tools.join(", ") : `set ${st.envKey}`}`);
    return;
  }
  if (cmd === "budget") {
    const { budget } = judgeFor(cfg, cwd);
    return void console.log(JSON.stringify(budget.ledger, null, 2));
  }
  if (cmd === "judge") {
    const { judge, budget } = judgeFor({ ...cfg, judge: "jev" }, cwd);
    const v = await judgeBash(judge!, rest.join(" "), cwd);
    console.log(JSON.stringify(v, null, 2));
    return void console.log(`spent so far: $${budget.ledger.spentUsd.toFixed(6)} of $${budget.ledger.capUsd}`);
  }

  const { judge } = judgeFor(cfg, cwd);
  const mode: Mode = values.plan ? "read-only" : cfg.mode;
  const policy = new Policy({ mode, workspace: cwd, rules: cfg.rules, ...(judge ? { judge } : {}) });
  const session = new SessionStore(values.resume ?? SessionStore.newFile(path.join(cwd, ".jevin", "sessions")));
  const context = renderContext(findContextFiles(cwd));
  const system = [baseSystemPrompt(cwd, mode), context].filter(Boolean).join("\n\n");
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const agent = new Agent({
    provider: makeProvider(cfg.provider, cfg.model),
    tools: [...(values.plan ? readOnlyTools : builtinTools), ...serviceTools().tools.filter((t) => !values.plan || t.readOnly)],
    policy,
    session,
    system,
    cwd,
    emit: (e) => render(e),
    approve: async ({ name, input, reason }) => {
      if (values.yes) return true;
      const target = typeof input.command === "string" ? input.command : JSON.stringify(input);
      const a = await rl.question(`Allow ${name}: ${target}\n  (${reason}) [y/N] `);
      return /^y(es)?$/i.test(a.trim());
    },
  });

  if (cmd === "exec") {
    await agent.run(rest.join(" "));
    rl.close();
    return;
  }
  console.log(`jevin · ${cfg.provider}${cfg.model ? `/${cfg.model}` : ""} · ${mode} · judge ${judge ? "jev" : "off"} · session ${session.file}`);
  console.log("Type a request. /exit to quit.");
  while (true) {
    const line = (await rl.question("› ")).trim();
    if (!line) continue;
    if (line === "/exit" || line === "/quit") break;
    await agent.run(line);
  }
  rl.close();
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
