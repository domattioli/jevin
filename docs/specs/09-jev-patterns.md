# 09: Jev patterns: routing, verification, extraction, ranking

Status: v1, Dec 16 2026. Code: `src/patterns/`. Tests: `test/patterns.test.ts`. Live demo: `scripts/patterns-demo.ts`, workflow `patterns-live`.

## Goal

Four reusable ways to use Jev inside any project. Each one is a jevin primitive with offline tests and a labeled eval set.

## One shared shape

Every pattern has the same 4 steps:

1. **Code rules first.** If a rule settles it, Jev is not called. Example: a regex picks the route, or the claim is a word-for-word quote.
2. **One narrow Jev choice.** Jev picks a label from a fixed list. Jev never writes the value. Code maps the label back.
3. **Confidence threshold.** Below the threshold, the answer is "unsure".
4. **Fallback.** Unsure or failed goes to the existing system or to a person. A failed call is an error, never a "no".

Labels are named, never positional (`mesh_research`, not `a` or `option_1`).

## The 4 primitives

| Pattern | Function | Rules | Jev question | Fallback |
|---|---|---|---|---|
| Routing | `route(decider, {message, recent?, current?}, {routes, threshold=0.6, topK=3, fallback?, sticky=true})` | regex per route, sticky thread owner | one choice over route ids; state = message + up to 20 recent messages | existing router, or null = ask the user with the top 3 routes |
| Verification (semantic linter) | `verifyClaims(decider, [{id, claim, passage}], {batch=4})` | empty passage = unsupported; verbatim claim (20+ chars, whole words, every symbol the same) = supported | 2 nouls per claim: "supported?" and its flip "contradicted or not backed?" | flip disagrees = `unsure`; failed call = `error` |
| Messy extraction | `extractOne(decider, {field, description, text, pattern?\|candidates?})`, `mapToEnum(decider, {field, value, allowed})` | 0 candidates = null; 1 candidate = it; exact enum match | one choice over candidates + `none_of_these` | null (ask a person) |
| Semantic ranking | `rankAgainst(decider, query, items, {rubric=DUPLICATE_RUBRIC, batch=6, threshold=0.5})` | identical text = top label | one choice per item: same_bug / related / unrelated | low confidence keeps the score but is marked unsure |

Ranking score = sum of label probability x label weight (same_bug 1, related 0.5, unrelated 0). Code sorts. Jev never sorts.

All four take a `Decider`. `JevDecider` checks the $10 ledger before each call, records spend after it, checks each answer type, and throws `JudgeError` on failure.

## Eval and metrics

`evaluate(cases, run, {baseline?})` runs a labeled set in shadow mode. It changes nothing. It reports:

- **accuracy** of decided answers (rule or Jev)
- **wrong**: misroutes for a router
- **fallbackRate** and **ruleRate**
- **errors**
- **endToEndAccuracy**: what a user would see, fallback answers included
- **latency** p50, p95, max (ms)
- **baseline**: the existing system's accuracy and its agreement with the new one

Eval sets (invented, no real data): `examples/patterns/routing-eval.json` (12 messages, 5 routes), `verify-sg.json` (6 claims on a structured-gist source), `extract-eval.json` (4 dates, 4 status values). Ranking uses live CHILmesh issues; it has no gold labels yet.

## Proven uses (checked Dec 16 2026)

- **Sanity, company agent harness.** Jev routes each message among 66 agents. State is the message plus up to 20 recent messages. Below 0.4 confidence it shows the user the top 3 agents. Threads stay with their agent. No published accuracy numbers. https://www.sanity.io/engineering/how-we-built-our-company-agent-harness
- **MiniRouter Fusion.** "A classifier (TypeSafe Jev) labels its task type and complexity." The label picks an ordered model list. A "No label" row is used when the classifier cannot answer. (Source read Dec 16; link not kept. Find it again before quoting it outside this repo.)
- **Vercel AI Gateway, November 2026 production index.** "More than nine in ten evaluation requests went to Typesafe AI's Jev." "Evaluation models handled nearly a third of November requests." https://vercel.com/blog/ai-gateway-production-index-november-2026
- **LiteLLM decision classifiers.** A Jev choice question picks the tier, with `classifier_fallback` and a circuit breaker on timeout. Their advice: compare tier choices on representative prompts before changing production routing. That is our shadow `evaluate`. https://docs.litellm.ai/docs/auto_router/decision_classifiers
- Not a source: the OpenRouter fusion-router doc does not mention Jev.

## Acceptance

Offline (`npm test`, no network, no keys):

1. `route: rule first, then Jev, then fallback with top routes`
2. `verify: rules, flip test, batching, error is never unsupported`
3. `extract: one candidate is a rule, several go to Jev, none and unsure give null`
4. `rank: rubric labels, code sorts, failed items last`
5. `evaluate: accuracy, misroutes, fallback rate, baseline agreement, latency`
6. `JevDecider: budget check before the call, ledger after, typed answers checked`

Live: one `patterns-live` run, all 4 patterns, under the shared $10 ledger. Results below.

## Live results

Run 49714214818, Dec 16 2026. Run spend $0.000556. Ledger after: $0.002631 of $10.

| Pattern | Set | Result | Fallback | Latency / spend |
|---|---|---|---|---|
| Routing | 12 messages, 5 routes | 11/12 right, 1 misroute (r12: take-home eval harness went to dev_tooling, gold job_search). Keyword router alone: 11/12 | 0% | p50 83 ms, p95 169 ms, $0.000209 |
| Verification | 6 claims on sg hook-fix-recap | 6/6 right. Unsupported claims: p 0.02, flip 0.93-0.95. Supported: p 0.97-0.99, flip 0.04-0.09 | 0 unsure | $0.000071 |
| Extraction | 4 reply-by dates, 4 status values | 4/4 dates (incl. "no deadline" = none), 4/4 statuses (1 by rule) | 0% | $0.000122 |
| Ranking | 12 CHILmesh issues | Top: #344 "element_quality ignores the 4th vertex of quads" (related, 0.66), then #335 (related, 0.39). 10 unrelated, 1 unsure. No gold labels yet | 1 unsure | $0.000153 |

Reading: the eval sets are tiny and invented, so these numbers show the plumbing works, not the accuracy. r12 is a real ambiguity (job prep about a dev tool). Routing gained nothing over keywords on this set; a bigger, harder set is needed to show a gain.

## Open

- Thresholds (0.6 route and extract, 0.5 rank) are starting values. Tune them on a bigger labeled set, not on the demo set.
- Ranking needs gold labels from the user before its accuracy means anything.
