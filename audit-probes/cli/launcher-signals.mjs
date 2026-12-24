// Sends a stop signal to the launcher while a command with a background child runs.
import { spawn } from "node:child_process"; import fs from "node:fs"; import os from "node:os"; import path from "node:path";
const [bin, pre] = process.argv.slice(2);
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "sig-"));
  const c = spawn(process.execPath, [bin, "exec", "x", "--provider", "openai", "--model", "m", "--mode", "full", "--judge", "none"], { cwd, stdio: "ignore", env: { PATH: process.env.PATH, HOME: cwd, OPENAI_BASE_URL: "http://fake.invalid/v1", NODE_OPTIONS: "--import " + pre, REPLIES: JSON.stringify([{ calls: ["touch started; (sleep 1; touch late1.txt) & sleep 1; touch late2.txt"] }]) } });
  const done = new Promise((r) => c.on("exit", (code, s) => r(code ?? s)));
  while (!fs.existsSync(path.join(cwd, "started"))) await new Promise((r) => setTimeout(r, 30));
  c.kill(sig);
  const code = await done; await new Promise((r) => setTimeout(r, 1500));
  console.log(sig, "exit", code, "leftovers", fs.readdirSync(cwd).filter((f) => f.startsWith("late")), "requests", fs.readFileSync(path.join(cwd, "requests.jsonl"), "utf8").trim().split("\n").length);
}
