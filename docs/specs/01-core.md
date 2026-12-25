# 01 core: the run loop

Order: 1. Code: `src/project/run.ts`, `src/cli/project.ts`.

## Goal

Run one experiment for one project. Same code for every project.

## Interfaces

```ts
runExperiment(project: LoadedProject, opts: {
  judge?: Judge;            // live Jev, a fake, or none (gates skipped)
  label?: string;           // for example "baseline"
  stateDir: string;         // history, run outputs, plot
  only?: "checks" | "gates";
}): Promise<{ record: RunRecord; checks: CheckResult[]; gates: GateResult[] }>
```

CLI:

```
jevin project validate <config>
jevin project run <config> [--label x] [--judge jev|none] [--workdir dir]
jevin project gates <config>
jevin project plot <config>
```

Gates-only mode (`jevin project gates`) runs just the checks that enabled gates need:
checks named in a gate's state (`{ "check": "id" }`) and in its `needs` list.

Steps in one run:

1. Start the run budget (spec 05).
2. Record provenance: SHA-256 of the config file, the project's git commit and whether it has uncommitted changes, jevin's commit, Node version. This comes first, so the record says what was tested and not what the checks left behind.
3. Make a run folder `stateDir/runs/<runId>/`. Commands see it as `{out}`.
4. Run each enabled check in file order (spec 03).
5. Run each enabled gate in file order (spec 04). A gate can read a check's output.
6. Write `result.json` in the run folder. Append one line to `stateDir/history.jsonl`.
7. Exit 0 only when at least one item counted and every counted item passed.

`jevin project gates` with the judge off is an error (exit 2). So is a `--judge` value other than `jev` or `none`.

## Acceptance tests

- Checks run before gates. A gate reads a check's stdout. (test: "run: checks then gates")
- A disabled check does not run and does not count.
- History keeps no raw command output. The run folder keeps it.
- With no judge, gates are "skipped" and do not count in the total.
- An unusable gate makes the run exit non-zero. (test: "cli: unusable gate")
- Gates-only mode runs only needed checks. Provenance and `result.json` are written. (test: "core: gates mode runs only the checks that gates need")
