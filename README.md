# jevin

Own coding-agent harness. Parts taken from the most popular open harnesses, with one new idea:

**Judgments from Jev, decisions in code.** A large model (Claude, or any OpenAI-compatible model) does the work. Jev (TypeSafe System One) answers small yes/no questions with a probability. Plain code reads those numbers and decides.

## What works now (v0)

- Agent loop: model calls tools until it stops. All tool results go back in one message. Stops on refusal, max tokens, or max steps.
- Tools: read, write, edit, bash, grep, glob, ls.
- Permission modes: `read-only`, `workspace-write` (default), `full`. Rules in `.jevin/config.json` (last match wins).
- Jev risk judge for shell commands. Jev answers 7 risk questions (deletes files, network, outside workspace, installs software, discards git work, reads secrets, admin rights).
  - Every risk below 0.3: run it.
  - Any risk at 0.7 or more: ask the user, and name the risk.
  - Anything between: ask the user, and say Jev was not sure.
  - Jev call fails: ask the user. A failed call is never read as "safe".
- Spend cap for Jev: ledger in `.jevin/budget.json`. A call that would pass the cap does not run.
- Sessions as JSONL trees (fork from any message). `AGENTS.md` / `CLAUDE.md` context files.
- Providers: Anthropic (`claude-opus-5-5`, adaptive thinking, server-side refusal fallbacks on), OpenAI-compatible, mock.

## Projects: checks, Jev gates, budget, plot

jevin works for any project. Each project has one config file in `projects/<name>/jevin.project.json`.

- **Checks**: commands score the work. Code decides pass or fail.
- **Gates**: narrow Jev yes/no questions. Each gate is asked twice in one call, with opposite framing (flip test). If the answers do not flip, the gate is unusable and does not count.
- **Budget**: time and Jev spend per run. Total live spend is capped at $10.
- **Plot**: passes per run against a baseline (`plot.svg`, `history.csv`).

```
node bin/jevin.js project validate projects/structured-gist/jevin.project.json
node bin/jevin.js project run projects/structured-gist/jevin.project.json --workdir ../structured-gist --judge none --label baseline
node bin/jevin.js project plot projects/structured-gist/jevin.project.json
```

Live gates run in GitHub: Actions > project-live > Run workflow. Specs: [docs/specs/00-spec-of-specs.md](docs/specs/00-spec-of-specs.md).

## Outside services (optional)

Each one turns on only when its key is set. Check with `node bin/jevin.js services`.

| Service | Key | Tools | Notes |
|---|---|---|---|
| Keenable | `KEENABLE_API_KEY` | `web_search` | web search |
| Firecrawl | `FIRECRAWL_API_KEY` | `web_fetch` | page to markdown |
| Supermemory | `SUPERMEMORY_API_KEY` | `memory_search`, `memory_add` | API v5; namespace `SUPERMEMORY_NAMESPACE` (default `jevin`) |
| AgentMail | `AGENTMAIL_API_KEY` | `mail_list`, `mail_read` | the agent's own inbox, read only; `AGENTMAIL_INBOX` or the first inbox |

Reads from a service are allowed. `memory_add` asks first in `workspace-write` mode and is blocked in `read-only` mode. Keys go only in auth headers and are removed from error text. Email text is marked as data, not instructions.

Live smoke test: Actions tab, **services-live**, Run workflow. It makes one or two small calls per service and reads mail only.

## Run

Needs Node 22.6 or newer.

```sh
npm install
ant auth login            # or set ANTHROPIC_API_KEY
export TYPESAFE_API_KEY=...  # your Jev key; keep it out of chats and commits
node bin/jevin.js         # chat in this folder
node bin/jevin.js exec "add a test for parse()"
node bin/jevin.js judge "rm -rf build"   # one live Jev call
node bin/jevin.js budget
```

Flags: `--provider anthropic|openai|mock`, `--model`, `--mode`, `--plan` (read-only tools), `--judge jev|none`, `--resume <file>`, `--yes`.

## Tests

```sh
npm run typecheck
npm test                  # offline, no keys, no spend
npm run eval:judge        # live Jev eval, needs TYPESAFE_API_KEY, stops at JEVIN_BUDGET_USD (default 10)
```

Live eval in GitHub: Actions tab, **jev-live**, Run workflow. It reads the repo secret `JEV_API_KEY`. The spend ledger is kept between runs, so the $10 cap covers all runs together. It only runs when started by hand.

What a live eval sends to TypeSafe: the 22 test commands in `test/fixtures/bash-cases.json`, a made-up folder path, and the question text in `src/judge/questions.ts`. Nothing else.

## Layout

```
src/core        loop, types, events, system prompt
src/tools       read write edit bash grep glob ls
src/permission  modes, rules, safe list, judge step
src/judge       Jev adapter, questions, truth table, budget
src/providers   anthropic, openai-compat, mock
src/session     JSONL session tree
src/context     AGENTS.md loader
src/cli         CLI
```

See `docs/sources.md` for which harness each idea came from.

## Ask Jev in plain words (jev-translator)

A plain question becomes a `TranslateSpec` (`src/translate/spec.ts`): the person's words, the state Jev reads, and typed questions (noul, choice, score). A noul can carry a `flip` (the opposite framing); it rides in the same call and the result flags a verdict that changes with framing.

- `src/translate/run.ts` runs one spec through `Budget`, returns three columns (words, Jev input, Jev output with cost) and renders a Markdown table.
- `npm run ask:jev` with `JEV_SPEC` (or `JEV_SPEC_FILE`) and `TYPESAFE_API_KEY` makes one live call.
- `npm run ask:local -- spec.json` makes the same call from this Mac. The key stays in your ignored env file. One shared $10 cap covers local and Actions spend (`npm run ledger:sync` first). Setup is in `docs/translator-handoff.md`.
- `.github/workflows/jev-ask.yml` (backup path) does the same from the Actions tab (input `spec`), sharing the spend ledger with `jev-live`. GitHub can start it only once the file is on the default branch.
