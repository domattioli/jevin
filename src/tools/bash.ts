import { spawn } from "node:child_process";
import { type Tool, ToolError, str, num } from "./types.ts";

const MAX_OUTPUT = 30_000;

export function clip(s: string, max = MAX_OUTPUT): string {
  if (s.length <= max) return s;
  const half = Math.floor(max / 2);
  return `${s.slice(0, half)}\n[… ${s.length - max} chars cut …]\n${s.slice(-half)}`;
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
        timeout_ms: { type: "integer", description: "Kill after this many ms. Default 120000." },
      },
      required: ["command"],
      additionalProperties: false,
    },
  },
  target: (input) => str(input, "command"),
  run(input, ctx) {
    const command = str(input, "command");
    const timeout = num(input, "timeout_ms") ?? 120_000;
    return new Promise((resolve, reject) => {
      const child = spawn("bash", ["-c", command], { cwd: ctx.cwd, signal: ctx.signal, env: process.env });
      let out = "";
      let err = "";
      const timer = setTimeout(() => child.kill("SIGKILL"), timeout);
      child.stdout.on("data", (d) => (out += d));
      child.stderr.on("data", (d) => (err += d));
      child.on("error", (e) => {
        clearTimeout(timer);
        reject(new ToolError(`failed to start: ${e.message}`));
      });
      child.on("close", (code, signal) => {
        clearTimeout(timer);
        const head = signal ? `killed by ${signal}` : `exit ${code}`;
        resolve(clip(`${head}\n--- stdout ---\n${out}\n--- stderr ---\n${err}`));
      });
    });
  },
};
