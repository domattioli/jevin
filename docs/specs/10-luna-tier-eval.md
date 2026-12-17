# 10: Luna as tier picker, against Haiku

Status: v1, Dec 16 2026. Code: `src/bench/tier-luna.ts`, `scripts/tier-luna.ts`, `npm run bench:luna`. Tests: `test/tier-luna.test.ts`. Output: `.jevin/tier-luna/`.

## Goal

Decide whether Luna (`gpt-6-luna`, via Codex CLI) is a better tier picker than Haiku. A tier picker chooses the least capable of haiku, sonnet or opus that does a coding task. Haiku is the incumbent.

Background: the 2026-12-16 bench (`docs/tier-bench-results.md`) gave Jev 54/60, Haiku 53/60, rules 33/60. Too-weak picks: 3, 1, 12. Jev failed its pass mark.

Jev is an optional reference only. It has no say in the verdict. This eval makes no Jev calls.

The 60 tasks in `examples/patterns/tier-eval.json` are now known data. They are fit for screening and for choosing settings. They are not fit for a verdict.

## Stages

### Stage 1: screen on the old 60

1. Choose Luna's effort (rule below).
2. Run 3 runs per task per model.
3. Measure pick flips between runs, paired disagreement in correctness, and paired disagreement in too-weak picks.

Stop if Luna is 10 or more points below Haiku in strict accuracy (pooled).

Effort choice, fixed before the runs: one pass of the 60 at low and one at medium, Luna only. Use medium only if it gets at least 3 more tasks strictly right than low. Otherwise use low. These two passes are not among the 3 scored runs. Haiku stays at its current bench settings.

### Stage 2: main test

840 new invented tasks, 280 per tier. Mix: 40% clear, 40% trap, 20% borderline. The tasks are varied: vague one-liners, long specs, debugging, docs, data work, several languages.

- Sonnet and Terra write half each.
- Opus and Sol label blind. The operator settles disagreements and audits 30 random agreements.
- Measure the label disagreement rate on the first 100 tasks before writing the rest.
- Freeze labels, prompt and settings before any run.

Sample size: 840 assumes 12% paired disagreement for accuracy and 5% for too-weak, about 80% power, one-sided alpha 0.05. Formula: n = (1.645 + 0.842)^2 x p_disagree / margin^2, with margin 0.03 for accuracy and 0.02 for too-weak. This gives about 825 and 774. Recompute from Stage 1 before Stage 2.

Subgroups are reported. Only the overall result decides.

### Stage 3: stability

100 of the 840 tasks, 2 extra runs per model.

### Stage 4: real outcomes

60 runnable tasks with hidden tests x 3 tiers x 3 runs = 540 agent runs. Run only if stages 2 and 3 pass and the operator approves the spend. Luna's picks must fail hidden tests no more often than Haiku's.

## Pass mark for replacing Haiku

All required:

| Test | Limit |
|---|---|
| Strict accuracy | at most 3 points worse (one-sided 95% bound, paired) |
| Too-weak picks | at most 2 points more (same test) |
| A real gain | any one of: significantly more accurate; at least 30% lower cost; at least 30% lower median time |

## Possible separate set

Up to 150 scrubbed real operator prompts. NOT approved. None collected or read.

## Fairness rules

- Identical system instruction, prompt, output format and strict parser for both models.
- Invalid replies count as wrong. They are also reported separately from transport failures (login, quota, timeout). Transport failures are retried and not scored.
- The prompt, tier definitions and reply keys use neutral names `small`, `medium`, `large`. Code maps them back to haiku, sonnet, opus. Tier definitions are checked for model names.
- Never shown to a model: `why`, `gold`, `kind`, `second_ok`, `id`.
- No tools, project files, user instructions or memory in either context. Each call runs from an empty temp dir.
- Haiku is rerun under the new prompt. Old rows are not reused.
- The two models are interleaved in a fixed seeded order, on the same day.
- Record wall time, API time where available, tokens, model id and effort.
- Cost at list price from a cited source. If the Luna price cannot be verified, report tokens and mark cost unknown.
- Spec and code are committed before any scored run.

## How each model is called

### Haiku

```
claude -p --model haiku --output-format json --system-prompt <instruction> --tools "" --no-session-persistence --safe-mode --restricted --strict-mcp-config --disable-slash-commands
```

The prompt goes on stdin. The cwd is an empty temp dir. API-key env vars are removed (subscription login). Safe mode turns off CLAUDE.md, skills, plugins, hooks and MCP.

The CLI may still add hidden context of its own that cannot be inspected from outside. The old bench's Haiku calls used about 1,170 input tokens for a prompt of a few hundred, so some unseen context is present.

### Luna

```
codex exec --json --ephemeral -s read-only
```

- Run from an empty temp dir, with a temporary `CODEX_HOME` that holds only an empty `config.toml` and a symlink to the operator's existing Codex login. This is the same method agents-inc uses for isolated runs.
- The instruction replaces Codex's base instructions (`model_instructions_file`).
- A one-model catalog drops Codex's exec, shell, apply_patch and multi-agent tools. Tool features, MCP servers, skills text, AGENTS.md, environment and permission notes are turned off.
- `codex debug prompt-input` with these settings shows only two items: the instruction and the task prompt.
- Without the temporary `CODEX_HOME`, the operator's global `~/.codex/AGENTS.md` (user instructions) is added, and no config setting removes it. MCP tool definitions are also added unless turned off.
- Server-side context, if any, cannot be seen.

### Why not the agents-inc launcher

`agents-inc run --model luna` was not used. It replaces the base instructions with its own host-tools text, so the system instruction could not match Haiku's. It also refuses to run inside a sandboxed agent session.

## Running Stage 1

Run these commands in order:

1. `npm run bench:luna -- --stage context` makes no model call. It checks that Luna sees only the instruction and the task.
2. `npm run bench:luna -- --stage smoke` makes 2 calls per model.
3. `npm run bench:luna -- --stage effort` runs Luna 60 times at low effort and 60 times at medium effort. It writes `effort-choice.json`.
4. `npm run bench:luna -- --stage scored` runs 3 runs x 60 tasks x 2 models = 360 calls, interleaved, with seed 20261216.
5. `npm run bench:luna -- --stage report` writes the report.

Reruns resume where they stopped. Transport failures are retried. The run stops on a quota error, on 5 transport errors in a row, or when it reaches `--max-calls` (default 600).

Live calls must run from the operator's terminal. Inside a sandboxed agent session, Codex cannot reach its service and the Claude login is hidden.

Output goes to `.jevin/tier-luna/`: the stage jsonl files, `effort-choice.json`, `luna-context.json` and `report.md`.

## Limits

- Labels are judgments about the sufficient tier, not proof.
- Two task texts contain the word "large" (t23 "large accounts", t40 "largest"). That is also the neutral name of the top tier.
