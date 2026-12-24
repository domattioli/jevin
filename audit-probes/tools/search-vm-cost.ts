import vm from "node:vm";
const line = "  const value = compute(input, { retries: 3, name: 'example' }); // note about it"; const file = Array.from({ length: 100 }, () => line);
const sb: any = vm.createContext({ re: /x/, items: [], src: "", flags: "" });
const cur = new vm.Script("items.map((s) => re.test(s))"); const mk = new vm.Script("re = new RegExp(src, flags)"); const empty = new vm.Script("0");
const T = (f: () => void) => { const t = performance.now(); f(); return Math.round(performance.now() - t); };
const FILES = 5000;
console.log("5000 empty vm calls with timeout", T(() => { for (let i = 0; i < FILES; i++) empty.runInContext(sb, { timeout: 5000 }); }), "ms; without timeout", T(() => { for (let i = 0; i < FILES; i++) empty.runInContext(sb); }), "ms");
for (const [p, f] of [["zzz", ""], ["zzz", "i"], ["TODO|FIXME|XXX|HACK", ""], ["\\w+\\s+\\w+\\s+=\\s+zzz", ""], ["(a|b|c)+z$", ""], ["import .* from", ""]]) {
  const re = new RegExp(p, f);
  const plain = T(() => { for (let i = 0; i < FILES; i++) file.map((s) => re.test(s)); });
  const now = T(() => { for (let i = 0; i < FILES; i++) { sb.re = re; sb.items = file; cur.runInContext(sb, { timeout: 60000 }); } });
  const own = T(() => { sb.src = p; sb.flags = f; mk.runInContext(sb); for (let i = 0; i < FILES; i++) { sb.items = file; cur.runInContext(sb, { timeout: 60000 }); } });
  const batch = T(() => { sb.src = p; sb.flags = f; mk.runInContext(sb); for (let i = 0; i < FILES; i += 100) { sb.items = Array.from({ length: 100 }, () => file).flat(); cur.runInContext(sb, { timeout: 60000 }); } });
  console.log(`${p}/${f}`.padEnd(26), { plain, "branch (host RegExp in vm)": now, "RegExp made inside vm": own, "inside vm, 100 files a call": batch });
}
