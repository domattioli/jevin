import { spawn } from "node:child_process";
import type { Readable } from "node:stream";
import { type Tool, ToolError, str, num } from "./types.ts";

const MAX_OUTPUT = 30_000;

/** Space kept for the "chars cut" note, so clipped text is never longer than max and a second clip changes nothing. */
const NOTE_ROOM = 40;
/** The longest delay a Node timer can hold. A larger one fires at once. */
const MAX_TIMEOUT = 2_147_483_647;
/** Wait this long after a kill for the output to end. */
const KILL_GRACE_MS = 500;
const STOP_SIGNALS: NodeJS.Signals[] = ["SIGINT", "SIGTERM", "SIGHUP"];

/** Cut the middle out of long text. `dropped` counts chars that the caller already took out of the middle. */
export function clip(s: string, max = MAX_OUTPUT, dropped = 0): string {
  if (s.length <= max) return s;
  const half = Math.max(0, Math.floor((max - NOTE_ROOM) / 2));
  // Half of a surrogate pair is not valid text, so drop it with the middle.
  const start = s.slice(0, half).replace(/[\uD800-\uDBFF]$/, "");
  const end = s.slice(s.length - half).replace(/^[\uDC00-\uDFFF]/, "");
  return `${start}\n[… ${s.length - start.length - end.length + dropped} chars cut …]\n${end}`;
}

/** Collect a stream as text. Only the two ends of long output are kept, so endless output cannot fill the memory. */
function collect(stream: Readable) {
  const got = { text: "", dropped: 0 };
  // Decode in the stream: a character can be split over two chunks.
  stream.setEncoding("utf8");
  stream.on("data", (d: string) => {
    got.text += d;
    if (got.text.length <= 4 * MAX_OUTPUT) return;
    // clip shows less than MAX_OUTPUT chars from each end, so it never shows this seam.
    got.dropped += got.text.length - 2 * MAX_OUTPUT;
    got.text = got.text.slice(0, MAX_OUTPUT) + got.text.slice(-MAX_OUTPUT);
  });
  return got;
}

export const bashTool: Tool = {
  readOnly: false,
  spec: {
    name: "bash",
    description: "Run a shell command in the work folder. Returns exit code, stdout and stderr.",
    inputSchema: {
      type: "object",
      properties: {
        command: { type: "string", description: "The command." },
        timeout_ms: { type: "integer", description: "Kill the command and its background processes after this many ms. Default 120000." },
      },
      required: ["command"],
      additionalProperties: false,
    },
  },
  target: (input) => str(input, "command"),
  async run(input, ctx) {
    const command = str(input, "command");
    const timeout = Math.min(num(input, "timeout_ms") ?? 120_000, MAX_TIMEOUT);
    if (timeout < 1) throw new ToolError("timeout_ms must be 1 or more; the command did not run");
    if (ctx.signal?.aborted) throw new ToolError("aborted; the command did not run");
    return new Promise((resolve, reject) => {
      // detached: the command gets its own process group, so a kill reaches its child processes too.
      // No stdin: a command that reads input sees the end of it and does not wait.
      const child = spawn("bash", ["-c", command], { cwd: ctx.cwd, env: process.env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
      const out = collect(child.stdout);
      const err = collect(child.stderr);
      let stopped: "timeout" | "abort" | null = null;
      let grace: NodeJS.Timeout | undefined;
      const kill = () => {
        try {
          process.kill(-child.pid!, "SIGKILL");
        } catch {
          child.kill("SIGKILL");
        }
      };
      const stop = (why: "timeout" | "abort") => {
        stopped ??= why;
        kill();
        // A process that left the group (setsid) can still hold the pipes. Stop reading, so the tool returns.
        grace ??= setTimeout(() => {
          child.stdout.destroy();
          child.stderr.destroy();
        }, KILL_GRACE_MS);
      };
      const onAbort = () => stop("abort");
      // Ctrl-C in a terminal goes to jevin's own process group only, so take the command down too.
      // Then let the signal do what it does without this listener.
      const onSignal = (sig: NodeJS.Signals) => {
        stop("abort");
        for (const s of STOP_SIGNALS) process.removeListener(s, onSignal);
        if (process.listenerCount(sig) === 0) process.kill(process.pid, sig);
      };
      const timer = setTimeout(() => stop("timeout"), timeout);
      const cleanup = () => {
        clearTimeout(timer);
        clearTimeout(grace);
        ctx.signal?.removeEventListener("abort", onAbort);
        for (const s of STOP_SIGNALS) process.removeListener(s, onSignal);
      };
      ctx.signal?.addEventListener("abort", onAbort);
      for (const s of STOP_SIGNALS) process.on(s, onSignal);
      child.on("error", (e) => {
        cleanup();
        reject(new ToolError(`failed to start: ${e.message}`));
      });
      child.on("close", (code, signal) => {
        cleanup();
        if (stopped === "abort") return reject(new ToolError("aborted; the command was killed"));
        const head = stopped === "timeout" ? `timed out after ${timeout} ms and was killed` : signal ? `killed by ${signal}` : `exit ${code}`;
        resolve(clip(`${head}\n--- stdout ---\n${out.text}\n--- stderr ---\n${err.text}`, MAX_OUTPUT, out.dropped + err.dropped));
      });
    });
  },
};
