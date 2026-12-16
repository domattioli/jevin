# How public GitHub projects use Jev

Snapshot from 2026-12-16. It covers 310 projects, grouped by the job Jev does in each one. The full list is in [jev-landscape.csv](jev-landscape.csv).

## Groups

| What Jev does | Projects | Popular / sample | Jev agreed with the grouping | Examples |
|---|---|---|---|---|
| Label or triage content | 49 | 34 / 15 | 37 of 49 | [sutro-sh/jev-align](https://github.com/sutro-sh/jev-align) (323 stars): Jev is one backend labeling uncertain examples for AI Functions that GEPA then tunes; [trungdq88/youtube-sponsor-detection](https://github.com/trungdq88/youtube-sponsor-detection) (119 stars): Finds sponsor reads in transcript lines and audio, deciding when to skip |
| Drive a screen, game or robot | 31 | 23 / 8 | 28 of 31 | [moritzkremb/jev-voice-browser](https://github.com/moritzkremb/jev-voice-browser) (438 stars): Decides intent and target for spoken commands, which Playwright executes in a browser; [rmalde/minecraft-agent](https://github.com/rmalde/minecraft-agent) (616 stars): JEV selects the next Minecraft player action from current observations |
| Judge quality or correctness | 30 | 17 / 13 | 27 of 30 | [berelevant-ai/slopless](https://github.com/berelevant-ai/slopless) (343 stars): Optional semantic checks flag writing defects per paragraph and whole text; [StartLuxLabs/DecisionPivot](https://github.com/StartLuxLabs/DecisionPivot) (156 stars): Benchmarks decision models on contrast pairs; hosted Jev is one evaluated model |
| Pick a tool, intent or destination | 28 | 14 / 14 | 26 of 28 | [BillionsBobby/JevRouter](https://github.com/BillionsBobby/JevRouter) (485 stars): Picks which model, subagent, skill or tool handles the next step; [sdras/jev-webmcp-extension](https://github.com/sdras/jev-webmcp-extension) (137 stars): Picks which WebMCP tool to call and fills its parameters from user input |
| Rank, search and filter | 25 | 19 / 6 | 23 of 25 | [uehaj/sys1grep](https://github.com/uehaj/sys1grep) (157 stars): Matches each file line to a meaning, combined with AND/OR/NOT; [Sheltercosmo/jev4pg](https://github.com/Sheltercosmo/jev4pg) (252 stars): 41 Jev operators filter, extract, rank, match and verify PostgreSQL rows |
| Pick the AI model | 18 | 8 / 10 | 16 of 18 | [gargpratyush/jev-router](https://github.com/gargpratyush/jev-router) (688 stars): Picks fast or strong model tier for each fresh Claude Code or Codex turn; [JevAgentHarness/JevAgentHarness](https://github.com/JevAgentHarness/JevAgentHarness) (94 stars): Per agent step, sends routine steps to a cheap model, hard ones to strong |
| Guard against risky actions | 16 | 11 / 5 | 13 of 16 | [leepokai/jev-guard](https://github.com/leepokai/jev-guard) (161 stars): Risk-scores each tool call as deny, ask or allow, and flags prompt injection in results; [qkal/Canny](https://github.com/qkal/Canny) (137 stars): Advisory checks: does an edit break a rule, does a message claim work is done |
| Trading and market calls | 9 | 6 / 3 | 8 of 9 | [aowang-ai/jev-trade](https://github.com/aowang-ai/jev-trade) (234 stars): Decides open, close or hold on Hyperliquid BTC, ETH, SOL, DOGE and BNB each tick; [mars-tw/jev-trading-command-center](https://github.com/mars-tw/jev-trading-command-center) (68 stars): Lets Jev pick one candidate trade to open, or WAIT, in paper trading |
| Open or local Jev alternative | 31 | 27 / 4 | 25 of 31 | [Rizzo-AI-Academy/rizzo-flow](https://github.com/Rizzo-AI-Academy/rizzo-flow) (983 stars): Local open-weight drop-in for Jev's typed decisions, on the same HTTP interface; [featherless-ai/simple-jev](https://github.com/featherless-ai/simple-jev) (666 stars): Reads next-token logits of open models to answer choice, score and truth questions |
| SDK, wrapper, skill or tutorial | 57 | 31 / 26 | 30 of 57 | [typesafe-ai/typesafe-sdk-js](https://github.com/typesafe-ai/typesafe-sdk-js) (290 stars): Official SDK that sends typed questions to TypeSafe's systemOne API; [datawhalechina/jev-cookbook](https://github.com/datawhalechina/jev-cookbook) (735 stars): Tutorial notebooks teaching Choice, Score and Noul decisions across 18 recipes |
| Unclear or not Jev | 16 | 12 / 4 | 14 of 16 | None listed |

"Popular" means 40 or more stars, plus a few known routers. "Sample" is a random draw from the remaining projects. The two parts were chosen differently, so the totals do not estimate shares of all Jev projects.

## Evidence that model picking works

Eighteen projects use Jev to pick an AI model or effort level. Few of them report results. All numbers below come from the projects themselves and were not rerun here.

- [JevAgentHarness](https://github.com/JevAgentHarness/JevAgentHarness) sends each agent step to a cheap or a strong model. On 74 Terminal-Bench 2.0 tasks, one run each:

  | Agent | Solved, strong model only to routed | Change in points, 95% interval | Cost per task |
  |---|---|---|---|
  | mini-swe-agent | 66.2% to 63.5% | -14.9 to +8.1 | 64% lower |
  | pi | 52.7% to 56.8% | -6.8 to +14.9 | 31% lower |
  | DeepSeek Harness | 66.2% to 66.2% | -8.1 to +8.1 | 28% lower |
  | Terminus-2 (the authors call it inconclusive) | 27.0% to 41.9% | +4.1 to +25.7 | 27% higher |

  Savings fell to 7% to 13% when the cheap model cost about 2.7 times less per token than the strong one. A 20-task run with GPT-6.1 Sol and GPT-6 Luna saved 6.5% and took 47% longer.
- [LiteLLM](https://github.com/BerriAI/litellm) is the one source found that compares Jev with Claude Haiku 4.5 as the classifier: 95.0% against 73.75% tier match on 80 invented cases, run three times. It did not measure the quality of the final answers.
- [jev-agent-router](https://github.com/gdrpaul3-byte/jev-agent-router) compares Jev with a cheap LLM as the router, while GPT-6 Astra writes every final answer. On four invented tasks, routing with Jev cost $0.2145, routing with GPT-6 Luna cost $0.2139, and Astra alone cost $0.2651. One of the four Jev runs missed a required citation. The authors call it a small development test.
- [routr](https://github.com/sirkirby/routr) reports Jev choosing the right work level on 29 to 30 of 36 real tasks. Its questions were tuned on Jev.
- [jev-gateway-bench](https://github.com/vinilana/jev-gateway-bench) routes tool choices, not models. Results were mixed: Opus 5 used 22% fewer input tokens on one task and 61% more on the other.

## Gaps

1. Jev against Haiku as the classifier on real tasks. LiteLLM used invented cases, and no README among the 18 model pickers reports this comparison.
2. Finished work at a useful sample size. Two model pickers were found that report task success together with total cost: JevAgentHarness, with wide intervals, and jev-agent-router, with four tasks.
3. Claude tiers. No result found shows task success and cost when Jev picks between Haiku, Sonnet and Opus.

## Jev as the sorter

Claude Sonnet wrote the group definitions and assigned every project. Jev then assigned the same projects from the same definitions and notes.

- They agreed on 247 of 310 projects (80%, Cohen's kappa 0.77).
- Agreement was 95% where Jev's top probability was at least 0.9 (154 projects), and 55% where it was below 0.7 (83 projects).
- The largest disagreement was the SDK and tutorial group. Sonnet put 57 projects there. Jev agreed on 30 and gave most of the others the job the wrapper offers.
- Jev cost $0.0132 for 310 calls, with a median of 56 ms per call.

Agreement is not accuracy. Nobody labelled these projects by hand.

## Method and limits

- GitHub search on 2026-12-16 returned 1,296 public repositories. Most queries hit the 100-result limit, so the real number is higher.
- 341 repositories were read. Link lists and projects whose README and description never mention Jev were removed, which left 310.
- Claude Haiku wrote one note per project from README excerpts. No source code was read. Every supporting quote was checked against the README text.
- Sonnet marked 81 of its 310 assignments as unsure.
- Star counts and descriptions are as of the snapshot date.
