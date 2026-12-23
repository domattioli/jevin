# 02 config schema

Order: 1. Code: `src/project/schema.ts`, `src/project/load.ts`.

## Goal

One JSON file per project holds every project fact. Bad files fail early, with every problem listed at once.

## Shape

```jsonc
{
  "name": "structured-gist",            // lower-case id
  "workdir": "../../../structured-gist", // from the config file's folder; --workdir overrides
  "budget": { "maxSeconds": 900, "maxUsd": 0.05 },
  "plot": { "baseline": "label:baseline", "title": "..." },
  "checks": [ { "id", "run", "pass", "score"?, "timeoutSec"?, "enabled"?, "note"? } ],
  "gates":  [ { "id", "question", "flip", "expect"?, "criteria"?, "flipCriteria"?, "state", "maxChars"?, "enabled"?, "note"? } ]
}
```

Placeholders in `run`, in score files and in gate state: `{workdir}`, `{out}` (this run's folder), `{config_dir}`.

Gate state values: a plain string, `{ "file": "path" }`, or `{ "check": "id", "stream": "stdout" }`.

## Rules the validator enforces

- ids are unique across checks and gates.
- `pass` has at least one of `exit`, `min`, `max`. `min`/`max` need a score source.
- A gate's `question` and `flip` each end with "?" and differ.
- Broad questions are refused: "will this work", "is this good/correct/right", "should we ship".
- A gate state that names a check must name a real check.
- `budget.maxUsd` is at most 10.
- Unknown keys are refused at every level. They are almost always typos (`timeout` for `timeoutSec`).
- A gate's `needs` must name real checks.
- A gate that runs must not name a check with `enabled: false`, in `needs` or in state.
- `enabled` is `true` or `false`, not a string. `maxChars` is a whole number, 1 or more. Limits are finite numbers.
- `criteria` and `flipCriteria` hold only `true` and `false`, both text.

## Editor help

`projects/project.schema.json` is a JSON Schema. Put `"$schema": "../project.schema.json"` at the top of a config for completion and inline errors in editors.
The schema is help only. jevin's validator is the source of truth: it checks rules a schema cannot, such as broad questions and check references.

## Acceptance tests

- Good config loads with defaults. (test: "config: a good config loads")
- A config with ten faults lists all ten. (test: "config: every problem is listed at once")
- workdir resolves from the config folder; the flag wins. (test: "config: workdir resolves")
- Both shipped configs validate. (test: "shipped project configs validate")
- Unknown keys are refused; `$schema` is allowed. (test: "config: unknown keys are refused")
- The JSON Schema knows every key the shipped configs use. (test: "config: the JSON Schema accepts")
