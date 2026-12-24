import fs from "node:fs";
const replies = JSON.parse(process.env.REPLIES ?? "[]");
globalThis.fetch = async (url, init) => {
  fs.appendFileSync("requests.jsonl", init.body + "\n");
  const r = replies.shift() ?? { text: "all done" };
  if (r.hang) await new Promise((_, no) => {
    const alive = setInterval(() => {}, 1000);
    init.signal?.addEventListener("abort", () => (clearInterval(alive), no(new Error("aborted"))));
  });
  if (r.status) return new Response("nope", { status: r.status });
  const tool_calls = r.calls?.map((command, i) => ({ id: "c" + i, type: "function", function: { name: "bash", arguments: JSON.stringify({ command }) } }));
  return Response.json({ choices: [{ message: { content: r.text ?? null, tool_calls }, finish_reason: r.finish ?? (tool_calls ? "tool_calls" : "stop") }] });
};
if (process.env.TTY) {
  process.stdin.isTTY = process.stdout.isTTY = true;
  process.stdin.setRawMode = () => process.stdin;
}
