import fs from "node:fs"; import path from "node:path"; const src = process.argv[2];
const { validateSpec, buildRequest } = await import(src + "/src/translate/spec.ts"); const { validateBatch, parsePubmed } = await import(src + "/src/translate/batch.ts");
for (const f of ["examples/smoke.json", "examples/aa-fare.json"]) { validateSpec(JSON.parse(fs.readFileSync(path.join(src, f), "utf8"))); console.log(f, "still valid"); }
const md = fs.readFileSync(path.join(src, "docs/translator-handoff.md"), "utf8"); for (const m of md.matchAll(/```json\n([\s\S]*?)```/g)) { try { validateSpec(JSON.parse(m[1])); console.log("handoff json block valid"); } catch (e) { console.log("handoff json block:", e.message); } }
const q = (x) => ({ text: "t", state: { a: "b" }, questions: { x: { instructions: "q", ...x } } }); const t = (n, f) => { try { console.log(n.padEnd(40), JSON.stringify(f())?.slice(0, 160)); } catch (e) { console.log(n.padEnd(40), e.constructor.name + ": " + e.message); } };
t("noul criteria keys yes/no", () => buildRequest(validateSpec(q({ type: "noul", criteria: { yes: "a", no: "b" } }))).questions.x);
t("noul criteria {}", () => buildRequest(validateSpec(q({ type: "noul", criteria: {} }))).questions.x);
t("choice null text", () => buildRequest(validateSpec(q({ type: "choice", criteria: { warm: null, cold: "x" } }))).questions.x);
t("noul criteria empty string", () => validateSpec(q({ type: "noul", criteria: "" })).questions.x);
t("noul criteria 0 / false", () => validateSpec(q({ type: "noul", criteria: 0 })).questions.x);
t("questions is an array", () => validateSpec({ ...q({}), questions: [{ type: "noul", instructions: "q" }] }));
const b = { pubmed_ids: ["1"], rule: "r", question: { instructions: "q", criteria: { true: "y", false: "n" } }, max_usd: 0.1 };
t("batch null", () => validateBatch(null)); t("batch question string", () => validateBatch({ ...b, question: "q" })); t("batch question with flip", () => validateBatch({ ...b, question: { ...b.question, flip: { instructions: "z" } } }).question); t("batch type null", () => validateBatch({ ...b, question: { ...b.question, type: null } }).question);
const x = (s) => parsePubmed(`<PubmedArticle><PMID>1</PMID><ArticleTitle>${s}</ArticleTitle></PubmedArticle>`)["1"].title;
t("surrogate code &#xD800;", () => x("a&#xD800;b")); t("&#0;", () => x("a&#0;b")); t("huge hex", () => x("a&#x" + "f".repeat(400) + ";b")); t("double escape &amp;lt;", () => x("&amp;lt;"));
