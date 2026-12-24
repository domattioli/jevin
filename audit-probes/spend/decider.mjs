import fs from "node:fs"; import os from "node:os"; import path from "node:path"; const src = process.argv[2];
const { Budget } = await import(src + "/src/judge/budget.ts"); const { JevDecider } = await import(src + "/src/patterns/decider.ts");
const b = new Budget(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "b-")), "b.json"), 10); process.env.TYPESAFE_API_KEY = "made-up-key-1234567890";
const q = { x: { type: "noul", instructions: "q" } };
const d = new JevDecider({ budget: b, client: { systemOne: async () => ({ model: "m", answers: { x: { type: "noul", noul: null } }, usage: { input_tokens: 10 } }) } });
console.log("decider noul:null ->", JSON.stringify((await d.ask({ a: 1 }, q)).answers));
const e = new JevDecider({ budget: b, client: { systemOne: async () => { throw new Error("Incorrect API key made-up-key-1234567890"); } } });
await e.ask({ a: 1 }, q).catch((x) => console.log("decider error text:", x.message)); console.log("ledger calls after 1 reply + 1 lost call:", b.ledger.calls);
