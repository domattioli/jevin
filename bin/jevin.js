#!/usr/bin/env node
// Thin launcher: runs the TypeScript entry with Node's built-in type stripping (Node 22.6+).
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
const here = path.dirname(fileURLToPath(import.meta.url));
const entry = path.join(here, "..", "src", "cli", "main.ts");
const r = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings=ExperimentalWarning", entry, ...process.argv.slice(2)], { stdio: "inherit" });
process.exit(r.status ?? 1);
