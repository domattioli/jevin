import fs from "node:fs"; import path from "node:path"; import { spawnSync } from "node:child_process";
const { fillCommand, fill } = await import(process.argv[2]! + "/src/project/load.ts");
const base = fs.mkdtempSync(path.join(import.meta.dirname, "f-"));
const mk = (n: string) => { const d = path.join(base, n); fs.mkdirSync(d); fs.writeFileSync(d + "/x.txt", "hi\n"); return d; };
const plain = mk("plain"), space = mk("my project"), nasty = mk(`q'x $(touch PWNED) ; touch PWNED2 "z" \`touch PWNED3\` \\ &`), apos = mk("it's work");
const T: [string, string][] = [
  ["bare", "cat {out}/x.txt"], ["dq", 'cat "{out}/x.txt"'], ["sq", "cat '{out}/x.txt'"], ["mixed", `printf '%s\\n' --a={out}/b"c {out} d"'e {out} f'`],
  ["ansi-c", `printf '%s\\n' $'{out}\\tz'`], ["ansi-c escaped quote", `printf '%s\\n' $'it\\'s {out}'`], ["after ansi-c escaped quote", `printf '%s\\n' $'it\\'s'; cat {out}/x.txt`],
  ["comment with apostrophe", "echo a # don't\ncat {out}/x.txt"], ["comment with quote", 'echo a # 5" pipe\ncat {out}/x.txt'],
  ["heredoc bare", "cat <<EOF\npath {out}/x\nEOF"], ["heredoc quoted", "cat <<'EOF'\npath {out}/x\nEOF"], ["heredoc dq text", "cat <<EOF\npath \"{out}\"/x\nEOF"],
  ["heredoc quoted python", `python3 - <<'PY'\nprint(open("{out}/x.txt").read())\nPY`], ["heredoc python sq", `python3 - <<'PY'\nprint(open('{out}/x.txt').read())\nPY`], ["heredoc apostrophe then use", "cat <<EOF >/dev/null\ndon't\nEOF\ncat {out}/x.txt"],
  ["python -c dq", `python3 -c "print(open('{out}/x.txt').read())"`], ["python -c sq", `python3 -c 'print(open("{out}/x.txt").read())'`], ["node -e", `node -e 'console.log(require("fs").readFileSync("{out}/x.txt","utf8"))'`],
  ["param default", 'echo "${NOPE:-{out}/x}"'], ["param default bare", "echo ${NOPE:-{out}/x}"], ["param strip", 'p={out}/x.txt; echo "${p#{out}/}"'],
  ["case in subst in dq", 'x=a; echo "$(case $x in a) cat {out}/x.txt;; esac)"'], ["case bare", "x=a; case $x in a) cat {out}/x.txt;; esac"], ["case in dq w/ dq", 'x=a; case "$x" in "a") cat "{out}/x.txt";; esac'],
  ["arith", 'echo "$((1+(2)))" {out}/x'], ["procsub", "cat <(cat {out}/x.txt)"], ["bash -c dq", `bash -c "cat {out}/x.txt"`], ["bash -c dq sq", `bash -c "cat '{out}/x.txt'"`], ["bash -c sq dq", `bash -c 'cat "{out}/x.txt"'`],
  ["backtick in dq", 'echo "`cat {out}/x.txt`"'], ["backtick dq in dq", 'echo "`cat \\"{out}/x.txt\\"`"'], ["test regex paren", "[[ 'a(b' =~ a\\(b ]] && cat {out}/x.txt"], ["escaped quote bare", "echo \\' ; cat {out}/x.txt"], ["escaped dq bare", 'echo \\" {out}/x'],
  ["awk", "awk '{print $1}' {out}/x.txt"], ["grep -q &&", "grep -q hi {out}/x.txt && ! grep -q no {out}/x.txt && echo ok"], ["redirect", "echo z > {out}/n.txt && cat {out}/n.txt"], ["array", "a=({out}/x.txt b); cat \"${a[0]}\""], ["glob after", "cat {out}/*.txt | head -1"], ["assign", "P={out}/x.txt; cat \"$P\""], ["cd", "cd {out} && cat x.txt"], ["subst in dq bare", 'echo "$(cat {out}/x.txt)"'], ["line cont", "cat \\\n{out}/x.txt"], ["backslash placeholder", "cat \\{out}/x.txt"], ["dollar dq", 'echo $"{out}/x"'],
];
const run = (cmd: string) => { const d = path.join(base, "cwd"); fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d); const r = spawnSync("bash", ["-c", cmd], { cwd: d, encoding: "utf8", timeout: 8000 }); return { out: r.stdout, err: r.stderr.slice(0, 90).replaceAll("\n", " "), pwned: fs.readdirSync(d).join() }; };
for (const [name, t] of T) {
  const ref = run(fillCommand(t, { out: plain, workdir: plain, config_dir: plain }));
  const cells = [["space", space], ["apos", apos], ["nasty", nasty]].map(([l, d]) => { const r = run(fillCommand(t, { out: d!, workdir: d!, config_dir: d! })); const good = r.out === ref.out.replaceAll(plain, d!); const o = run(fill(t, { out: d!, workdir: d!, config_dir: d! })); const oldGood = o.out === ref.out.replaceAll(plain, d!); return `${l}:${good ? "ok" : "BAD"}${r.pwned ? "(RAN " + r.pwned + ")" : ""}${oldGood && !good ? " [REGRESSION: old ok]" : ""}${!good && l !== "nasty" ? ` out=${JSON.stringify(r.out.replaceAll(d!, "<D>").slice(0, 60))} err=${r.err.replaceAll(d!, "<D>").slice(0, 60)}` : ""}`; });
  if (cells.some((c) => c.includes("BAD") || c.includes("RAN"))) console.log(name.padEnd(28), cells.join(" | "));
}
console.log("templates", T.length); fs.rmSync(base, { recursive: true });
