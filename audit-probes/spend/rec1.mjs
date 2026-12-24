// args: src dir, ledger, start time, count
const [, , src, file, at, n] = process.argv;
const { Budget } = await import(src + "/src/judge/budget.ts");
const b = new Budget(file, 10);
while (Date.now() < Number(at)) {}
let err = "";
for (let i = 0; i < Number(n); i++) { try { b.record(100); } catch (e) { err += (e.code ?? e.message) + ";"; } }
if (err) console.log("ERR " + err);
