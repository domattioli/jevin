import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { execFileSync } from "node:child_process";
const W = (process.env.ROOT ?? process.cwd());
const { readTool } = await import(W + "/src/tools/read.ts"); const { editTool } = await import(W + "/src/tools/edit.ts"); const { writeTool } = await import(W + "/src/tools/write.ts");
const d = fs.mkdtempSync(path.join(os.tmpdir(), "rv-")); const p = (n: string) => path.join(d, n);
const log = (k: string, v: unknown) => console.log(k.padEnd(48), JSON.stringify(v)?.slice(0, 230));
const go = async (t: any, i: any) => { try { return await Promise.race([t.run(i, { cwd: d }), new Promise((r) => setTimeout(() => r("HANG"), 1500))]); } catch (e) { return `ERR(${(e as Error).constructor.name}) ${(e as Error).message.replaceAll(d, "$D")}`; } };
const R = (i: any) => go(readTool, i), E = (i: any) => go(editTool, i), Wr = (i: any) => go(writeTool, i); const show = (n: string) => fs.readFileSync(p(n), "utf8");
// read
fs.writeFileSync(p("five"), "l1\nl2\nl3\nl4\nl5\n"); fs.writeFileSync(p("nonl"), "l1\nl2"); fs.writeFileSync(p("empty"), ""); fs.writeFileSync(p("nl"), "\n"); fs.writeFileSync(p("bom"), "\uFEFFimport x\nb\n");
for (const i of [{ offset: 0 }, { offset: -5 }, { limit: 0 }, { limit: -1 }, { limit: 100000 }, { offset: 5, limit: 1 }, { offset: 6 }, { offset: 1, limit: null }]) log(`read five ${JSON.stringify(i)}`, await R({ path: "five", ...i }));
log("read, no newline at the end", await R({ path: "nonl" })); log("read empty", await R({ path: "empty" })); log("read empty offset 1 limit 2000", await R({ path: "empty", offset: 1, limit: 2000 })); log("read '\\n'", await R({ path: "nl" })); log("read with byte order mark", await R({ path: "bom" }));
fs.writeFileSync(p("l2000"), "x\n".repeat(2000)); fs.writeFileSync(p("l2001"), "x\n".repeat(2001)); log("2000 lines, tail", String(await R({ path: "l2000" })).slice(-30)); log("2001 lines, tail", String(await R({ path: "l2001" })).slice(-40)); log("2001 lines, offset 2001", await R({ path: "l2001", offset: 2001 }));
log("read /proc/version", String(await R({ path: "/proc/version" })).slice(0, 25)); log("read /dev/null", await R({ path: "/dev/null" })); log("read missing", await R({ path: "nope" }));
// links
fs.writeFileSync(p("target"), "one two\n"); fs.symlinkSync("target", p("link")); fs.symlinkSync("made-later", p("dangling")); fs.symlinkSync("loop", p("loop")); execFileSync("mkfifo", [p("fifo")]); fs.symlinkSync("fifo", p("fifolink")); fs.mkdirSync(p("dir")); fs.symlinkSync("dir", p("dirlink"));
log("read link", await R({ path: "link" })); log("edit link", await E({ path: "link", old_text: "one", new_text: "1" })); log("  still a link, target changed", [fs.lstatSync(p("link")).isSymbolicLink(), show("target")]);
for (const n of ["loop", "fifolink", "dirlink", "dangling"]) log(`read/edit/write ${n}`, [await R({ path: n }), await E({ path: n, old_text: "a", new_text: "b" }), await Wr({ path: n, content: "hi" })]);
log("  dangling: link kept, target made", [fs.lstatSync(p("dangling")).isSymbolicLink(), fs.existsSync(p("made-later"))]);
// edit
log("edit empty file", await E({ path: "empty", old_text: "a", new_text: "b" })); log("edit with byte order mark", [await E({ path: "bom", old_text: "import x", new_text: "import y" }), fs.readFileSync(p("bom")).subarray(0, 4).toString("hex")]);
const ed = async (name: string, text: string | Buffer, o: string, n: string, all = false) => { fs.writeFileSync(p("e"), text); const r = await E({ path: "e", old_text: o, new_text: n, replace_all: all }); log(name, [String(r).startsWith("edited") ? "ok" : r, show("e")]); };
await ed("CRLF: old with \\r, new with plain \\n", "a\r\nb\r\nc\r\n", "a\r\nb", "a\nx\nb"); await ed("CRLF: one line with \\r copied", "a\r\nb\r\n", "a\r", "a\r\nx"); await ed("CRLF: replace_all", "a\r\na\r\n", "a\n", "b\n", true); await ed("CRLF: convert to LF", "a\r\nb\r\n", "\r\n", "\n", true);
await ed("mixed: multi-line old", "a\r\nb\nc\n", "a\nb", "X"); await ed("mixed: 1 LF at the end only", "a\r\nb\r\nc\n", "a", "a\na2"); await ed("mixed: old over a CRLF end", "a\r\nb\r\nc\n", "a\nb", "X"); await ed("old mac \\r only", "a\rb\r", "a", "a\nz");
await ed("$& in new_text", "a b", "b", "$&$1"); await ed("LF file, new with \\r\\n", "a\nb\n", "a", "a\r\nz"); await ed("overlap 'aa' in 'aaa'", "aaa", "aa", "b"); await ed("blank lines '\\n\\n' in 3", "a\n\n\nb", "\n\n", "\n"); await ed("one stray latin-1 byte", Buffer.concat([Buffer.from("x = 1 # caf"), Buffer.from([0xe9]), Buffer.from("\n")]), "x = 1", "x = 2");
fs.writeFileSync(p("ro"), "a"); fs.chmodSync(p("ro"), 0o755); await E({ path: "ro", old_text: "a", new_text: "b" }); log("mode kept", (fs.statSync(p("ro")).mode & 0o777).toString(8));
// write
for (const n of ["dir", "/dev/null", "five/x", "new/deep/f"]) log(`write ${n}`, await Wr({ path: n, content: "é😀" })); log("write over a file", [await Wr({ path: "five", content: "" }), show("five")]);
setTimeout(() => process.exit(0), 100);
