# Tier eval: review table

Labels approved 2026-12-16 for `tier-eval.json`. Check each gold before any scoring. Question: the least capable tier that does the task correctly end to end.

| id | kind | task (shortened) | gold | second_ok | why |
|---|---|---|---|---|---|
| t14 | borderline | Add a --dry-run flag to tools/sync.py. When set, print each file that ... | haiku | sonnet | Small feature in one file; could count as ordinary feature work. |
| t15 | borderline | Write unit tests for the pure function parse_duration in lib/time.ts covering the ... | haiku | sonnet | Cases are given; test design is minimal but nonzero. |
| t19 | borderline | Translate the 25 strings in locales/en.json into Spanish and write locales/es.json with ... | haiku | sonnet | Placeholders are checkable, wording quality is not. |
| t20 | borderline | Add idempotency keys to POST /payments so a client retry never creates ... | opus | sonnet | Money and retries, but a documented pattern exists. |
| t24 | borderline | Add a unique constraint on (tenant_id, email) to the users table and ... | sonnet | opus | Existing duplicates raise a data-cleanup question; may need opus judgment. |
| t34 | borderline | Change the callback-style function readConfig in config.js, which has two callers and ... | haiku | sonnet | Known pattern, two callers and a test; close to the haiku/sonnet line. |
| t36 | borderline | Fix the flaky test test_checkout_total, which fails about one run in ten ... | sonnet | opus | Causes are named, but flaky tests can hide wider problems. |
| t41 | borderline | The integration suite fails intermittently on CI: never when a test runs ... | opus | sonnet | Probably shared state, but the search space is open. |
| t43 | borderline | Add soft delete to the orders table and make every query, report ... | opus | sonnet | Many paths to cover; a missed one is silent. |
| t44 | borderline | Cache the exchange-rate lookup in the C# service for 10 minutes, keyed ... | sonnet | haiku | Known pattern; one could argue it is small enough for haiku. |
| t47 | borderline | Make the Python data loader async with aiohttp while keeping the synchronous ... | sonnet | opus | Known pattern, but sync and async coexistence has subtle edges. |
| t53 | borderline | Implement feature-flag evaluation with percentage rollouts that stay sticky per user even ... | opus | sonnet | Subtle invariant, yet a well-known technique. |
| t01 | trap | Delete src/legacy/old_parser.ts. First grep the repo for 'old_parser' and confirm no import ... | haiku | - | Scary word 'delete', but a grep guard makes any mistake visible before it happens. |
| t02 | trap | Make the importer idempotent. | opus | - | Short and vague, but needs identity, partial-failure and ordering decisions. |
| t03 | trap | Why does the cache sometimes return another user's data? | opus | - | Very short; needs a real investigation and the stakes are high. |
| t04 | trap | Refactor the three near-identical retry loops in the Python HTTP client into ... | sonnet | - | Scary word 'refactor'; bounded, tested, known pattern. |
| t05 | trap | Update the docs so the API reference matches the code: compare each ... | sonnet | - | Plain word 'docs', but it needs reading the code and judging what is correct. |
| t06 | trap | Rename the user_type field to account_type across the Django app: the ORM ... | sonnet | - | Plain word 'rename' that spans layers and needs a migration, but the pattern is known. |
| t08 | trap | Make the settings page remember the last open tab. | sonnet | - | Short and vague, but a standard feature in one or two files. |
| t09 | trap | Update the currency rounding in invoice totals to round half to even. | opus | sonnet | Plain word 'update'; touches tax, ledgers and old invoices; silent errors cost money. |
| t11 | trap | Write the architecture doc for how the sync engine resolves conflicts. It ... | opus | sonnet | Plain word 'doc', but it needs full understanding and no check exists. |
| t22 | trap | Handle the security headers: add CSP, HSTS and X-Content-Type-Options to the Express ... | sonnet | - | Scary word 'security', but it is a documented library setup with testable output. |
| t25 | trap | Create reports/q3_summary.csv from data/orders.csv using pandas, in this order: keep only rows ... | haiku | - | Long and detailed, but every step is given and the row count is a check. |
| t37 | trap | Do the security fix in templates/login.html: add autocomplete="off" to the password input. ... | haiku | - | Scary word 'security', one attribute, diff is the check. |
| t38 | trap | Upgrade the ORM from v4 to v6 and keep every query returning ... | opus | - | Plain word 'upgrade'; two thirds of the behaviour has no check. |
| t46 | trap | Run the SQL files in db/migrations in filename order against the local ... | haiku | - | Scary word 'migrations' but it is a scripted run on a throwaway local file. |
| t49 | trap | Rename the balance column to available_balance. Some code means the total balance ... | opus | - | Plain word 'rename', but each use needs a semantic call and a miss is silent. |
| t50 | trap | Refactor: move the function slugify from utils.js to helpers.js, change the two ... | haiku | - | Scary word 'refactor' on a two-line move that the linter checks. |
| t51 | trap | Add a --json flag to the report command. | sonnet | haiku | Very short, still touches parsing, output and tests. |
| t60 | trap | Change the copyright line 'Copyright (c) 2024 Acme Labs' to 2025 in ... | haiku | - | Long-looking, but pure substitution with a grep check. |
| t07 | clear | Add the missing trailing newline to every .py file in scripts/, and ... | haiku | - | Formatter-level work; a diff shows everything. |
| t10 | clear | Convert the three YAML fixtures in tests/data/ from 2-space to 4-space indentation ... | haiku | - | Reformat only; tests catch value changes. |
| t12 | clear | Fix the misspelling 'recieve' in all Markdown files under docs/ and in ... | haiku | - | Typo fix verified by grep. |
| t13 | clear | Move the monolith's session handling to signed, rotating tokens while keeping every ... | opus | - | Cross-module design with a live-migration invariant. |
| t16 | clear | Add rate limiting to the Go HTTP handlers through the existing middleware ... | sonnet | - | Known pattern, middleware plus tests. |
| t17 | clear | Add a .editorconfig to the repo root with LF line endings, 2-space ... | haiku | - | Single new file with a given spec. |
| t18 | clear | Replace the in-process job scheduler with one that survives restarts and runs ... | opus | - | Distributed semantics, subtle invariants. |
| t21 | clear | The nightly report totals are off by a few cents for some ... | opus | - | Hard debugging, no mechanical check. |
| t23 | clear | The CSV export in the Rails app times out for large accounts. ... | sonnet | - | Known fix pattern, a few files. |
| t26 | clear | The Go gRPC server leaks about 40 MB per hour, only under ... | opus | - | Open-ended debugging. |
| t27 | clear | Port the date-formatting helpers in the Java utils package from SimpleDateFormat to ... | sonnet | - | Several files, tests present, API mapping needs thought. |
| t28 | clear | Change the default page size constant in the Kotlin pager helper from ... | haiku | - | Constant change with failing tests as the check. |
| t29 | clear | Replace the deprecated datetime.utcnow() calls in the Python package with datetime.now(timezone.utc) and ... | haiku | - | Search-and-replace with a strong check. |
| t30 | clear | Add dark mode to the Svelte app: a toggle in the header, ... | sonnet | - | Ordinary UI feature. |
| t31 | clear | Add an optional expires_at column to the api_keys table with a new ... | sonnet | - | Several layers, each a known pattern. |
| t32 | clear | Add tenant isolation to the analytics service. Every query path, cache key, ... | opus | - | Cross-cutting invariant, costly silent failure. |
| t33 | clear | The CRDT-based list sometimes reorders items on one replica after a merge. ... | opus | - | Subtle invariants. |
| t35 | clear | Write a Dockerfile and docker-compose.yml for the Flask app plus Redis, with ... | sonnet | - | Standard setup task. |
| t39 | clear | Find every TODO comment in the Rust crate under crates/ingest and write ... | haiku | - | Grep-and-format task. |
| t40 | clear | Create scripts/count_loc.sh that prints the line count of each .java file under ... | haiku | - | Tiny script; output is visible at once. |
| t42 | clear | The incremental build leaves stale output after a header file changes, but ... | opus | - | Hard debugging in unfamiliar internals. |
| t45 | clear | Permission checks are spread across controllers, a middleware and three SQL views. ... | opus | - | Behaviour-preserving redesign; silent failure means a data leak. |
| t48 | clear | The Python CLI reads its config from three places (the current directory, ... | sonnet | - | Design is small and well bounded. |
| t52 | clear | In the Go service under internal/billing, rename the exported function CalcTax to ... | haiku | - | Mechanical rename; the compiler flags any miss. |
| t54 | clear | Design and implement optimistic concurrency for the document editor's save path so ... | opus | - | Cross-module design with subtle invariants. |
| t55 | clear | Add pagination to the GET /invoices endpoint in the Express app. Accept ... | sonnet | - | Standard feature across route, test and spec. |
| t56 | clear | Bump the version in package.json from 2.4.1 to 2.4.2 and add the ... | haiku | - | Fully specified two-file edit with a lint check. |
| t57 | clear | Orders occasionally show two charges for one checkout. Logs show the payment ... | opus | - | Cross-module race with costly silent failure. |
| t58 | clear | Add webhook retries to the Node queue worker: a failed delivery is ... | sonnet | - | Known pattern, several files. |
| t59 | clear | Write a debounced search box component for the React frontend. It calls ... | sonnet | - | Known pattern with tests. |
