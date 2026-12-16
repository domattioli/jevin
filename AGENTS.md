# Notes for agents working on jevin

- TypeScript run by Node's type stripping. No enums, no namespaces, no parameter properties.
- `npm run typecheck` and `npm test` must pass. Tests are offline: use MockProvider and FakeJudge.
- Jev questions live only in `src/judge/questions.ts`. One judgment per question. Decisions stay in code.
- A failed Jev call is an error, never a "no". Never log or commit API keys.
- Live Jev calls go through `Budget`. Do not bypass it.
