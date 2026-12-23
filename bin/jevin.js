#!/usr/bin/env node
// Thin launcher: runs the TypeScript entry with Node's built-in type stripping (Node 22.6+).
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
const here = path.dirname(fileURLToPath(import.meta.url));
const entry = path.join(here, "..", "src", "cli", "main.ts");
const child = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings=ExperimentalWarning", entry, ...process.argv.slice(2)], { stdio: "inherit" });
// Pass a stop signal on. Without this, only the launcher ends and the agent goes on running tools.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => child.kill(signal));
child.on("error", (e) => {
  console.error(e.message);
  process.exit(1);
});
child.on("exit", (code) => process.exit(code ?? 1));
