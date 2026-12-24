const W = (process.env.ROOT ?? process.cwd());
const { builtinTools } = await import(W + "/src/tools/index.ts"); const { validateInput } = await import(W + "/src/tools/types.ts");
const by = Object.fromEntries(builtinTools.map((t: any) => [t.spec.name, t.spec.inputSchema]));
const ok: [string, unknown][] = [["read", { path: "a" }], ["read", { path: "a", offset: 1, limit: 5 }], ["write", { path: "a", content: "" }], ["edit", { path: "a", old_text: "x", new_text: "" }], ["edit", { path: "a", old_text: "x", new_text: "y", replace_all: true }], ["bash", { command: "ls" }], ["bash", { command: "ls", timeout_ms: 1000 }], ["grep", { pattern: "x" }], ["grep", { pattern: "x", path: ".", glob: "*.ts", ignore_case: true }], ["glob", { pattern: "*" }]];
const bad: [string, unknown][] = [["read", {}], ["read", null], ["read", []], ["read", "a"], ["read", { path: null }], ["read", { path: 1 }], ["read", { path: "a", toString: 1 }], ["read", JSON.parse('{"path":"a","__proto__":1}')], ["read", JSON.parse('{"__proto__":{"path":"a"}}')], ["read", Object.create({ path: "a" })], ["read", { path: "a", hasOwnProperty: 1 }], ["bash", { command: ["ls"] }], ["bash", { command: "ls", timeout_ms: "5" }], ["bash", { command: "ls", timeout_ms: NaN }], ["edit", { path: "a", old_text: "x", new_text: "y", replace_all: "true" }]];
const run = (n: string, i: unknown) => { try { return validateInput(by[n], i) ?? "accepted"; } catch (e) { return "THREW " + (e as Error).message; } };
console.log("tools", Object.keys(by).join(","));
for (const [n, i] of ok) { const r = run(n, i); if (r !== "accepted") console.log("SAFE CASE REFUSED", n, JSON.stringify(i), r); }
for (const [n, i] of bad) console.log(n.padEnd(5), JSON.stringify(i), "=>", run(n, i));
