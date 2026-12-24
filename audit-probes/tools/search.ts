import fs from "node:fs"; import os from "node:os"; import path from "node:path";
const { grepTool, globTool } = await import((process.env.ROOT ?? process.cwd()) + "/src/tools/search.ts");
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "rv-"));
const log = (k: string, v: unknown) => console.log(k.padEnd(44), JSON.stringify(v)?.slice(0, 330));
const g = async (cwd: string, i: any, t: any = grepTool) => { const t0 = performance.now(); let s: string; try { s = await t.run(i, { cwd }); } catch (e) { s = `ERR(${(e as Error).constructor.name}) ${(e as Error).message}`; } return [s.length > 220 ? s.slice(0, 60) + " ... " + s.slice(-150) : s, Math.round(performance.now() - t0) + " ms"]; };
const only = process.argv[2];
if (!only || only === "small") {
  const d = tmp(); fs.writeFileSync(path.join(d, "crlf.txt"), "foo\r\nbar\r\n"); fs.writeFileSync(path.join(d, "lf.txt"), "foo\nbar\n"); fs.writeFileSync(path.join(d, "bom.txt"), "\uFEFFfoo first\n"); fs.writeFileSync(path.join(d, "empty"), "");
  fs.writeFileSync(path.join(d, "u16.txt"), Buffer.from("\uFEFFneedle\n", "utf16le")); fs.writeFileSync(path.join(d, "bin"), "needle\0"); fs.symlinkSync("lf.txt", path.join(d, "link")); fs.symlinkSync("nowhere", path.join(d, "dangling"));
  log("find CRLF files: \\r$", await g(d, { pattern: "\\r$" })); log("find CRLF files: \\r", await g(d, { pattern: "\\r" })); log("o\\r in one file", await g(d, { pattern: "o\\r", path: "crlf.txt" }));
  log("^foo with a byte order mark", await g(d, { pattern: "^foo", path: "bom.txt" })); log("^$ on an empty file", await g(d, { pattern: "^$", path: "empty" })); log("^$ in lf.txt", await g(d, { pattern: "^$", path: "lf.txt" }));
  log("binary file named as path", await g(d, { pattern: "needle", path: "bin" })); log("utf-16 file named as path", await g(d, { pattern: "needle", path: "u16.txt" }));
  log("path is a link", await g(d, { pattern: "foo", path: "link" })); log("path is a dangling link", await g(d, { pattern: "foo", path: "dangling" }));
  log("glob './'", await g(d, { pattern: "foo", glob: "./" })); log("glob '..foo' (a legal name)", await g(d, { pattern: "..foo" }, globTool)); log("glob ''", await g(d, { pattern: "" }, globTool));
  log("glob '~/x'", await g(d, { pattern: "~/x" }, globTool)); log("glob is absolute, inside path", await g(d, { pattern: "foo", glob: `${d}/*.txt` }));
  // vm
  log("vm: pattern tries code", await g(d, { pattern: "x/,globalThis.pwned=1,/" })); log("pwned", (globalThis as any).pwned ?? null);
  for (const p of ["__proto__", "constructor", "(?<constructor>foo)", "(?<=o)$", "\\p{L}", "foo\\b"]) log(`pattern ${p}`, await g(d, { pattern: p, path: "lf.txt" }));
  fs.writeFileSync(path.join(d, "evil"), "this.constructor.constructor('return process')()\n${process.exit(7)}\n");
  log("text tries code", await g(d, { pattern: "process", path: "evil" }));
  const h = tmp(); for (const [n, k] of [["a", 499], ["b", 1], ["c", 1], ["d", 1]] as const) fs.writeFileSync(path.join(h, n), "x\n".repeat(k));
  log("500 hits then more files", (await g(h, { pattern: "x" }))[0]);
}
if (!only || only === "big") {
  const files = Number(process.argv[3] ?? 5000), kb = Number(process.argv[4] ?? 8); const d = tmp(); const line = "  const value = compute(input, { retries: 3, name: 'example' }); // note about it\n"; const text = line.repeat(Math.ceil((kb * 1024) / line.length));
  for (let i = 0; i < files; i++) { if (i % 100 === 0) fs.mkdirSync(path.join(d, `d${i / 100}`)); fs.writeFileSync(path.join(d, `d${Math.floor(i / 100)}`, `f${i}.ts`), text); }
  console.log(`tree: ${files} files of ${kb} KB, ${Math.round((files * kb) / 1024)} MB`);
  for (const p of ["zzz", "class \\w+Tool", "(\\w+)\\s*\\(.*zzz", ".*foo.*bar", "(a|b|c)+z$", "\\w+\\s+\\w+\\s+=\\s+zzz", "TODO|FIXME|XXX|HACK"]) log(p, await g(d, { pattern: p }));
  log("case-insensitive zzz", await g(d, { pattern: "zzz", ignore_case: true })); log("glob **/*.ts", (await g(d, { pattern: "**/*.py" }, globTool)));
  fs.rmSync(d, { recursive: true });
}
