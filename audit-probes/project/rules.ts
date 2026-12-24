const W = process.argv[2];
const { mapToEnum, rankAgainst, route, verifyClaims } = await import(W + "/src/patterns/index.ts");
const V: [string, string, string, string][] = [ // label, claim, passage, want (S = supported by rule, J = leave to Jev)
  ["same", "The solver stops after exactly 15 steps.", "The solver stops after exactly 15 steps.", "S"],
  ["factorial claim", "The number of orders is exactly 5!", "The number of orders is exactly 5.", "J"],
  ["factorial passage", "The number of orders is exactly 5.", "The number of orders is exactly 5!", "J"],
  ["magnitude word", "The program cost the agency $15", "The program cost the agency $15 million.", "J"],
  ["percent", "The error rate went down by 15", "The error rate went down by 15% in May.", "J"],
  ["percent with space", "The error rate went down by 15", "The error rate went down by 15 % in May.", "J"],
  ["power", "The tolerance used is exactly 10", "The tolerance used is exactly 10^-5.", "J"],
  ["power with space", "The tolerance used is exactly 10", "The tolerance used is exactly 10 ^ -5.", "J"],
  ["minus after", "The final offset is exactly 10", "The final offset is exactly 10 - 4 rows.", "J"],
  ["fraction", "The final width is exactly 10", "The final width is exactly 10/3.", "J"],
  ["negated before", "The solver stops after exactly 15 steps", "It is not true that the solver stops after exactly 15 steps.", "J"],
  ["negated after", "The solver stops after exactly 15 steps", "The solver stops after exactly 15 steps never happens.", "J"],
  ["less-than before", "5 rows are dropped in every run", "Fewer than 5 rows are dropped in every run.", "J"],
  ["minus with space", "5 rows are dropped in every run", "- 5 rows are dropped in every run", "S"],
  ["group before", "000 rows are dropped in every run", "10 000 rows are dropped in every run", "J"],
  ["markdown bold inside", "The solver stops after exactly 15 steps.", "The solver stops after **exactly 15** steps.", "J"],
  ["markdown around", "The solver stops after exactly 15 steps.", "**The solver stops after exactly 15 steps.**", "S"],
  ["dash after", "The solver stops after exactly 15 steps", "The solver stops after exactly 15 steps—then it exits.", "S"],
  ["question", "The solver stops after exactly 15 steps", "The solver stops after exactly 15 steps?", "J"],
  ["html tag after", "The solver stops after exactly 15 steps", "<li>The solver stops after exactly 15 steps</li>", "S"],
  ["cjk 20+", "求解器在恰好十五步之后停止并且写出结果文件然后退出", "说明:求解器在恰好十五步之后停止并且写出结果文件然后退出。", "S"],
  ["ellipsis end", "The solver stops after exactly 15 steps...", "The solver stops after exactly 15 steps.", "S"],
  ["straight/curly", "The solver doesn't stop after 15 steps", "The solver doesn’t stop after 15 steps.", "S"],
];
for (const [l, claim, passage, want] of V) { const [v] = await verifyClaims(undefined, [{ id: "1", claim, passage }]); const got = v.verdict === "supported" ? "S" : "J"; console.log("verify", l.padEnd(22), got, got === want ? "" : `want ${want}`); }
const E: [string, Record<string, string>, string | null][] = [
  ["temp -5", { "temp 5": "x", "temp 0": "y" }, null], ["level-1", { level_1: "x", level_2: "y" }, "level_1"], ["T -1", { T1: "x" }, null], ["iso-8859-1", { iso_8859_1: "x" }, "iso_8859_1"], ["2026-12-23", { "2026_12_23": "x" }, "2026_12_23"],
  ["_private", { private: "x" }, null], ["In - Progress", { in_progress: "x" }, "in_progress"], ["1.5", { "15": "x" }, null], ["a+", { a: "x", "a+": "y" }, "a+"], ["A -", { "A-": "x", A: "y" }, "A-"], ["constructor", { a: "x" }, null], ["3-D", { "3d": "x" }, "3d"], ["p-value", { pvalue: "x" }, "pvalue"],
];
for (const [value, allowed, want] of E) { const r = await mapToEnum(undefined, { field: "f", value, allowed }); console.log("enum", JSON.stringify(value).padEnd(16), "of", Object.keys(allowed).join("|").padEnd(18), "=>", r.value, r.value === want ? "" : `want ${want}`); }
for (const [q, t] of [["Crash on save", "Crash on save."], ["Crash on save", "crash  on SAVE"], ["", ""], ["Crash on save", "Crash on save?"]]) console.log("rank", JSON.stringify([q, t]), (await rankAgainst(undefined, q, [{ id: "1", text: t }]))[0].label);
