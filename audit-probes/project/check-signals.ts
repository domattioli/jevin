// Terminal-like Ctrl-C: the signal goes to jevin's whole process group. Does the check live on?
import { spawn } from "node:child_process"; import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
const W = (process.env.ROOT ?? process.cwd());
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "sig-"));
  fs.writeFileSync(path.join(cwd, "jevin.project.json"), JSON.stringify({ name: "demo", workdir: ".", budget: { maxSeconds: 60, maxUsd: 0 }, checks: [{ id: "a", run: "touch started; sleep 1; touch survived", pass: { exit: 0 } }] }));
  const p = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", W + "/src/cli/main.ts", "project", "run", "jevin.project.json", "--judge", "none"], { cwd, detached: true, stdio: "ignore" });
  const ended = new Promise((r) => p.on("exit", (c, s) => r(s ?? c)));
  while (!fs.existsSync(path.join(cwd, "started"))) await sleep(20);
  process.kill(-p.pid!, sig);
  const how = await ended; await sleep(1600);
  console.log(sig, "jevin ended by", how, "| check survived:", fs.existsSync(path.join(cwd, "survived")));
}
