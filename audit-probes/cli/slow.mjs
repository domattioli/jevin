// Fake OpenAI-compatible endpoint on 127.0.0.1. argv[2]: scenario file (JSON list of messages), argv[3]: log file.
import http from "node:http"; import fs from "node:fs";
const script = JSON.parse(fs.readFileSync(process.argv[2], "utf8")); let i = 0;
http.createServer((q, r) => { let b = ""; q.on("data", d => b += d); q.on("end", () => {
  fs.appendFileSync(process.argv[3], b + "\n");
  const s = script[Math.min(i++, script.length - 1)];
  r.setHeader("content-type", "application/json"); setTimeout(() => r.end(JSON.stringify({ choices: [s] })), 5000); }); })
  .listen(0, "127.0.0.1", function () { console.log(this.address().port); });
