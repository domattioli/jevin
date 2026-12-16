import type { AgentEvent } from "../core/events.ts";

const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;
const short = (s: string, n = 400) => (s.length > n ? s.slice(0, n) + "…" : s);

export function render(e: AgentEvent, out: (s: string) => void = (s) => process.stdout.write(s + "\n")): void {
  switch (e.type) {
    case "assistant_text":
      out(e.text);
      break;
    case "tool_call":
      out(dim(`→ ${e.name} ${short(JSON.stringify(e.input), 200)}`));
      break;
    case "permission":
      if (e.decision.action !== "allow" || e.decision.source === "judge")
        out(dim(`  ${e.decision.action} (${e.decision.reason})`));
      break;
    case "tool_result":
      out(dim(`${e.isError ? "  ✗ " : "  ✓ "}${short(e.output.split("\n").slice(0, 4).join(" | "), 200)}`));
      break;
    case "turn_end":
      if (e.reason !== "done") out(dim(`[stopped: ${e.reason}${e.detail ? ` – ${e.detail}` : ""}]`));
      break;
  }
}
