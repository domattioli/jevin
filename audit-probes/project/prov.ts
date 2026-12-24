import fs from "node:fs"; import path from "node:path"; import os from "node:os"; import { execFileSync } from "node:child_process";
const W = process.argv[2];
const { loadProject } = await import(W + "/src/project/load.ts"); const { runExperiment } = await import(W + "/src/project/run.ts");
const d = fs.mkdtempSync(path.join(os.tmpdir(), "prov-")); const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd: d, stdio: "pipe" });
const f = path.join(d, "c.json");
const put = (run: string) => fs.writeFileSync(f, JSON.stringify({ name: "demo", workdir: ".", budget: { maxSeconds: 60, maxUsd: 0 }, checks: [{ id: "a", run, pass: { exit: 0 } }] }));
async function go(l: string, stateDir: string) { try { const { record: r } = await runExperiment(loadProject(f), { stateDir }); const p = r.provenance; console.log(l.padEnd(34), `commit=${p.workdirCommit?.slice(0, 7)} head=${(() => { try { return g("rev-parse", "HEAD").toString().slice(0, 7); } catch { return "none"; } })()} dirty=${p.workdirDirty} jevin=${p.jevinCommit?.slice(0, 7)} cfg=${p.configSha256.slice(0, 6)}`); } catch (e: any) { console.log(l, "THROW", e.message.slice(0, 100)); } }
put("true"); await go("not a git folder", path.join(d, "s0")); fs.rmSync(path.join(d, "s0"), { recursive: true });
g("init", "-q"); await go("no commit yet", path.join(os.tmpdir(), path.basename(d) + "-s"));
g("add", "."); g("commit", "-qm", "1");
await go("clean, state inside project", path.join(d, ".jevin")); await go("second run, state inside project", path.join(d, ".jevin")); fs.rmSync(path.join(d, ".jevin"), { recursive: true });
const out = path.join(os.tmpdir(), path.basename(d) + "-s");
put("git -c user.name=t -c user.email=t@example.invalid commit -q --allow-empty -m 2; echo x > made"); g("commit", "-qam", "2"); await go("check commits and leaves a file", out);
put("echo '{}' > c.json; rm c.json"); fs.rmSync(path.join(d, "made"), { force: true }); g("commit", "-qam", "3"); await go("check deletes the config", out);
fs.rmSync(d, { recursive: true }); fs.rmSync(out, { recursive: true, force: true });
