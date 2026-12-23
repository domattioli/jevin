# 04 Jev gates and the flip test

Order: 3. Code: `src/project/gates.ts`.

## Goal

Use Jev only for narrow yes/no facts at decision points, and only when its answer is stable.

## How a gate works

1. Build the state from files, literal text or a check's output. Cut each value at `maxChars` (default 20000) to bound spend.
2. Send ONE Jev call with two questions: `question` and `flip`.
   `flip` is the same question with opposite framing.
   Example: "Does the outline keep every claim from the source?" / "Does the outline leave out at least one claim from the source?"
3. Map each probability to a verdict: yes at 0.7 or more, no at 0.3 or less, else unsure.
4. Flip test: the two verdicts must be clear opposites (yes/no or no/yes).
   - Not opposite: outcome **unusable**. It is not a pass and not a fail. The run reports it.
   - Opposite: outcome **pass** when the question's verdict equals `expect` (default yes), else **fail**.
5. A failed Jev call is **error**, never "no". A spend stop is **skipped**.
   An answer that is not a number from 0 to 1 is also **error**.

## Good gate questions

- One fact. Answerable from the state alone.
- Example: "Is every claim in the outline supported by the source?"
- Not: "Is this outline good?" The validator refuses broad questions.
- Add a negative control: the same question on an input that is known to be wrong, with `expect: "no"`.
  If the control passes as yes, the question is not trustworthy.

## Controls (built out Dec 16)

- A gate can list `controls`: `[{ id, state, expect, note? }]`.
- `state` replaces some state values of the gate. Keys must be gate state keys. Other values stay.
- Each control is one more Jev call: same question, same flip, other input.
- Order: main call first. If main is unusable, controls do not run (no spend).
- Any control not **pass** makes the gate **unusable**. Reason names the control.
  - wrong answer: "control X gave the wrong answer"
  - control flip not opposite: "control X failed the flip test"
  - control call error / budget stop: the gate is error / skipped.
- Why: a question that says yes to bad input cannot tell good from bad. Its pass means nothing.
- `needs` and control `{check}` sources make those checks run in `gates` mode.

## Flip gap (built out Dec 16)

- Every gate result records `flipGap = |p + pFlip - 1|`.
- 0 = answers mirror each other. Near 1 = the framing, not the input, sets the answer.
- Use it to compare question wordings over runs. It does not change the outcome.

## Interfaces

```ts
verdict(p): "yes" | "no" | "unsure"
decideGate(expect, p, pFlip): { outcome, reason, verdict, flipVerdict }   // pure
runGate(spec, judge | undefined, ctx): Promise<GateResult>
```

## Acceptance tests

- Verdict bands and every flip case. (test: "gates: verdict bands and flip test")
- Judge error gives error, not fail. No judge gives skipped. Missing check output gives error. (test: "gates: a failed judge call is an error")
- Controls: a right control passes; a wrong or unsure control makes the gate unusable; flip gap 0 on mirrored answers. (test: "gates: controls must answer right, or the gate is unusable")
- Config: control state keys must be gate keys; expect must be yes or no. (test: "config: control state keys must exist on the gate")
- Live: each gate is one Jev call with both questions. The judge log shows the exact payload.
