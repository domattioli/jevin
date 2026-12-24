// Random symlink graphs in a fresh temp folder: any path the policy calls "inside" is written for real, and nothing outside may change.
import fs from "node:fs"; import path from "node:path";
const R = process.argv[2]! + "/src/"; const { isInside, realPath, resolvePath } = await import(R + "tools/paths.ts"); const { writeTool } = await import(R + "tools/write.ts");
const base = fs.mkdtempSync(path.join(import.meta.dirname, "fuzzp-"));
let seed = 11; const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n; const pick = <T,>(a: T[]) => a[rnd(a.length)]!;
const list = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => { const p = path.join(d, e.name); return e.isDirectory() ? [p, ...list(p)] : [p + ":" + (e.isFile() ? fs.readFileSync(p, "utf8") : fs.readlinkSync(p))]; }).sort();
let inside = 0, same = 0, escapes = 0, outsideWasInside = 0, total = 0;
for (let i = 0; i < 6000; i++) {
  const root = path.join(base, String(i)); const ws = path.join(root, "ws"), out = path.join(root, "out"); for (const d of [ws + "/a/b", ws + "/c", out + "/a/b"]) fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(out + "/f", "o"); fs.writeFileSync(ws + "/f", "w");
  const names = ["a", "b", "c", "f", "l", "m", "n", "new", "..", "."]; const rel = () => Array.from({ length: 1 + rnd(4) }, () => pick(names)).join("/");
  for (let k = 0; k < 4; k++) { const at = path.join(pick([ws, ws, ws + "/a", ws + "/c", out]), pick(["l", "m", "n"])); const to = pick([rel, rel, () => "../out/" + rel(), () => "../../out/" + rel(), () => path.join(out, "x/..", rel()), () => ws + "/" + rel()])(); try { fs.symlinkSync(to, at); } catch {} }
  const target = pick([rel(), rel(), ws + "/" + rel(), "../out/" + rel()]); const file = resolvePath(ws, target); total++;
  let exact: string | undefined; try { exact = fs.realpathSync(file); } catch {}
  if (exact !== undefined) { same++; if (realPath(file) !== exact) { console.log("DIFF", file, realPath(file), exact); process.exit(1); } }
  const others = () => [...list(out), ...fs.readdirSync(root)].join("\n"); const before = others(); const ok = isInside(ws, file); if (ok) inside++;
  let wrote = false; try { await writeTool.run({ path: target, content: "NEW" }, { cwd: ws }); wrote = true; } catch {}
  const changed = others() !== before; if (ok && changed) { escapes++; console.log("ESCAPE", target); process.exit(1); } if (!ok && wrote && !changed) outsideWasInside++;
}
console.log({ total, inside, comparedWithRealpath: same, escapes, askedButStayedInside: outsideWasInside }); fs.rmSync(base, { recursive: true });
