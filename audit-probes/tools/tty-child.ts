import readline from "node:readline/promises"; import fs from "node:fs";
const { bashTool } = await import((process.env.ROOT ?? process.cwd()) + "/src/tools/bash.ts");
const rl = process.env.RL ? readline.createInterface({ input: process.stdin, output: process.stdout }) : null;
const r = await bashTool.run({ command: process.env.CMD! }, { cwd: process.cwd() }).catch((e: Error) => "ERR " + e.message);
fs.writeFileSync("result", r); rl?.close(); process.exit(0);
