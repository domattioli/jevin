// usage: schema.ts <src root> [dump dir]. Prints accept or refuse for many configs.
import fs from "node:fs"; import path from "node:path";
const W = process.argv[2]; const dump = process.argv[3];
const { validateProject } = await import(W + "/src/project/schema.ts");
const base = () => ({ name: "demo", workdir: ".", budget: { maxSeconds: 60, maxUsd: 0.05 }, checks: [{ id: "a", run: "true", pass: { exit: 0 } }, { id: "b", run: "true", pass: { exit: 0 } }], gates: [{ id: "g", question: "Q?", flip: "F?", state: { t: "x" } }] }) as any;
const C = (f: (c: any) => void) => { const c = base(); f(c); return c; };
const raw = (from: string, to: string) => JSON.parse(JSON.stringify(base()).replace(from, to));
const cases: [string, any][] = [
  ["base", base()],
  ["check enabled 'false'", C((c) => (c.checks[0].enabled = "false"))], ["check enabled null", C((c) => (c.checks[0].enabled = null))], ["check enabled 0", C((c) => (c.checks[0].enabled = 0))],
  ["gate needs off check", C((c) => { c.checks[0].enabled = false; c.gates[0].needs = ["a"]; })],
  ["off gate needs off check", C((c) => { c.checks[0].enabled = false; c.gates[0].needs = ["a"]; c.gates[0].enabled = false; })],
  ["gate state off check", C((c) => { c.checks[0].enabled = false; c.gates[0].state = { t: { check: "a" } }; })],
  ["control state off check", C((c) => { c.checks[0].enabled = false; c.gates[0].controls = [{ id: "k", expect: "no", state: { t: { check: "a" } } }]; })],
  ["criteria ok", C((c) => (c.gates[0].criteria = { true: "y", false: "n" }))], ["criteria one key", C((c) => (c.gates[0].criteria = { true: "y" }))], ["criteria {}", C((c) => (c.gates[0].criteria = {}))],
  ["criteria yes/no", C((c) => (c.gates[0].criteria = { yes: "y", no: "n" }))], ["criteria text", C((c) => (c.gates[0].criteria = "y"))], ["criteria null", C((c) => (c.gates[0].criteria = null))], ["flipCriteria num", C((c) => (c.gates[0].flipCriteria = { true: 1 }))],
  ["maxChars 1.5", C((c) => (c.gates[0].maxChars = 1.5))], ["maxChars 0", C((c) => (c.gates[0].maxChars = 0))], ["maxChars 1000", C((c) => (c.gates[0].maxChars = 1000))], ["maxChars 1e999", raw('"flip"', '"maxChars":1e999,"flip"')], ["maxChars 1e300", raw('"flip"', '"maxChars":1e300,"flip"')],
  ["maxSeconds 1e999", raw('"maxSeconds":60', '"maxSeconds":1e999')], ["timeoutSec 1e999", raw('"run":"true"', '"timeoutSec":1e999,"run":"true"')], ["timeoutSec .5", raw('"run":"true"', '"timeoutSec":0.5,"run":"true"')],
  ["maxUsd -1e999", raw('"maxUsd":0.05', '"maxUsd":-1e999')], ["maxUsd 1e999", raw('"maxUsd":0.05', '"maxUsd":1e999')],
  ["pass min -1e999", raw('"pass":{"exit":0}', '"score":{"from":"stdout-json","path":"x"},"pass":{"min":-1e999}')], ["pass max 1e999", raw('"pass":{"exit":0}', '"score":{"from":"stdout-json","path":"x"},"pass":{"max":1e999}')],
  ["pass min>max", raw('"pass":{"exit":0}', '"score":{"from":"stdout-json","path":"x"},"pass":{"min":5,"max":1}')],
  ["pass {}", raw('"pass":{"exit":0}', '"pass":{}')], ["exit 1.5", raw('"exit":0', '"exit":1.5')], ["exit 300", raw('"exit":0', '"exit":300')],
  ["score exit+regex", raw('"pass"', '"score":{"from":"exit","regex":"x"},"pass"')], ["score json-file extra", raw('"pass"', '"score":{"from":"json-file","file":"f","path":"p","regex":"x"},"pass"')], ["score json-file no path", raw('"pass"', '"score":{"from":"json-file","file":"f"},"pass"')], ["score stdout-regex", raw('"pass"', '"score":{"from":"stdout-regex","regex":"(x)"},"pass"')], ["score regex bad", raw('"pass"', '"score":{"from":"stdout-regex","regex":"("},"pass"')], ["score regex no group", raw('"pass"', '"score":{"from":"stdout-regex","regex":"x"},"pass"')], ["score with note", raw('"pass"', '"score":{"from":"exit","note":"x"},"pass"')], ["score from constructor", raw('"pass"', '"score":{"from":"constructor"},"pass"')],
  ["state file extra", C((c) => (c.gates[0].state = { t: { file: "f", encoding: "utf8" } }))], ["state file+check", C((c) => (c.gates[0].state = { t: { file: "f", check: "a" } }))], ["state check typo stram", C((c) => (c.gates[0].state = { t: { check: "a", stram: "stderr" } }))], ["state file empty", C((c) => (c.gates[0].state = { t: { file: "" } }))],
  ["plot title 5", C((c) => (c.plot = { title: 5 }))], ["plot title", C((c) => (c.plot = { title: "t" }))], ["plot null", C((c) => (c.plot = null))], ["$schema", { $schema: "../project.schema.json", ...base() }],
  ["id shared by check and gate", C((c) => (c.gates[0].id = "a"))], ["no gates, no checks", C((c) => { c.checks = []; c.gates = []; })], ["note number", C((c) => (c.checks[0].note = 5))],
  ["env number", C((c) => (c.checks[0].env = { A: 1 }))], ["name bad", C((c) => (c.name = "../x"))],
];
for (const [l, c] of cases) { let r = "accept"; try { validateProject(c); } catch (e: any) { r = "REFUSE " + e.message.split("\n").slice(1).join(" ").slice(0, 110) || "REFUSE " + e.message; } console.log(l.padEnd(30), r); }
if (dump) fs.writeFileSync(path.join(dump, "cases.json"), JSON.stringify(cases.map(([l, c]) => { let ok = true; try { validateProject(c); } catch { ok = false; } return { l, c, ok }; })));
