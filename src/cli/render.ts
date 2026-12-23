import type { AgentEvent, Approver } from "../core/events.ts";

const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;
const short = (s: string, n = 400) => (s.length > n ? s.slice(0, n) + "…" : s);

// Control characters (escape codes, carriage return) and characters that change the text direction. Model and tool
// text can use them to erase, hide or reorder what the terminal shows, so print them as codes.
const HIDING = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

export function visible(s: string): string {
  return s.replace(HIDING, (c) => `\\u{${c.charCodeAt(0).toString(16)}}`);
}

/** The question a person answers before a call runs. It must show the whole call. */
export function approvalPrompt({ name, input, reason }: Parameters<Approver>[0]): string {
  const target = visible(typeof input.command === "string" ? input.command : JSON.stringify(input));
  // Numbered lines, so text in a long command cannot pass for the end of the question.
  const lines = target.split("\n");
  const shown = lines.length > 1 ? "\n" + lines.map((l, i) => `  ${i + 1}| ${l}`).join("\n") : target;
  return `Allow ${name}: ${shown}\n  (${visible(reason)}) [y/N] `;
}

export function render(e: AgentEvent, print: (s: string) => void = (s) => process.stdout.write(s + "\n")): void {
  const out = (s: string) => print(visible(s.replaceAll("\r\n", "\n")));
  const outDim = (s: string) => print(dim(visible(s)));
  switch (e.type) {
    case "assistant_text":
      out(e.text);
      break;
    case "tool_call":
      outDim(`→ ${e.name} ${short(JSON.stringify(e.input), 200)}`);
      break;
    case "permission":
      if (e.decision.action !== "allow" || e.decision.source === "judge")
        outDim(`  ${e.decision.action} (${e.decision.reason})`);
      break;
    case "tool_result":
      outDim(`${e.isError ? "  ✗ " : "  ✓ "}${short(e.output.split("\n").slice(0, 4).join(" | "), 200)}`);
      break;
    case "turn_end":
      if (e.reason !== "done") outDim(`[stopped: ${e.reason}${e.detail ? ` – ${e.detail}` : ""}]`);
      break;
  }
}
