import fs from "node:fs"; import path from "node:path"; import os from "node:os"; import { execSync, spawnSync } from "node:child_process";
const R=(process.env.ROOT ?? process.cwd())+"/src/";
const { bashTool, clip } = await import(R+"tools/bash.ts");
const { readTool } = await import(R+"tools/read.ts");
const { editTool, applyEdit } = await import(R+"tools/edit.ts");
const { writeTool } = await import(R+"tools/write.ts");
const { grepTool, globTool, globToRegExp, lsTool } = await import(R+"tools/search.ts");
const { validateInput } = await import(R+"tools/types.ts");
const t=()=>fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"r-")));
const log=(k:string,v:unknown)=>console.log(k.padEnd(44),(JSON.stringify(v)??"undefined").slice(0,260));
const within=async(p:Promise<any>,ms:number)=>{const t0=Date.now();const r=await Promise.race([p.then((v:any)=>v,(e:any)=>e.constructor.name+": "+e.message),new Promise(r=>setTimeout(()=>r("HANG >"+ms),ms))]);return [Date.now()-t0,r]};
const cwd=t(); const c={cwd};
log("bash timeout w/ child",await within(bashTool.run({command:"sleep 3 & sleep 3",timeout_ms:200},c),2000));
{const ac=new AbortController(); setTimeout(()=>ac.abort(),200); log("bash abort w/ child",await within(bashTool.run({command:"(sleep 2; touch survived) & sleep 3"},{cwd,signal:ac.signal}),1500)); await new Promise(r=>setTimeout(r,2500)); log("  child survived abort",fs.existsSync(path.join(cwd,"survived")));}
{const ac=new AbortController(); ac.abort(); log("bash pre-aborted",await within(bashTool.run({command:"touch pre"},{cwd,signal:ac.signal}),1500)); log("  ran?",fs.existsSync(path.join(cwd,"pre")));}
log("bash background only",await within(bashTool.run({command:"sleep 3 & echo hi",timeout_ms:60000},c),2000));
log("bash cat stdin",await within(bashTool.run({command:"cat",timeout_ms:1500},c),2000));
for (const ms of [0,-5,1e10,NaN]) log("timeout_ms "+ms,await within(bashTool.run({command:"sleep 0.3; echo ok",timeout_ms:ms},c),2000));
const u=await bashTool.run({command:`node -e 'const b=Buffer.from("é".repeat(5)); process.stdout.write(b.subarray(0,3)); setTimeout(()=>process.stdout.write(b.subarray(3)),100)'`},c); log("bash utf8 split",u);
if(process.env.YES){const m0=process.memoryUsage().rss; const r=await within(bashTool.run({command:"yes 0123456789012345678901234567890123456789",timeout_ms:1500},c),20000); log("bash yes 1.5s", [r[0],String(r[1]).slice(0,60),String(r[1]).length]); log("  rss growth MB",Math.round((process.memoryUsage().rss-m0)/1e6));}
log("clip length 30001",clip("x".repeat(30001)).length); log("clip twice",(()=>{const a=clip("x".repeat(100000));const b=clip(a);return [a.length,b.length,b.match(/\[…[^\]]*\]/g)]})());
log("clip surrogate",(()=>{const s=clip("a"+"😀".repeat(20000));return s.isWellFormed()})());
log("clip half=0",clip("abcdef",1));
const sch:any={type:"object",properties:{path:{type:"string"},n:{type:"number"},i:{type:"integer"},o:{type:"object"}},required:["path"],additionalProperties:false};
for (const [k,j] of Object.entries({constructor:'{"path":"a","constructor":"x"}',toString:'{"path":"a","toString":1}',proto:'{"path":"a","__proto__":{"x":1}}',protoReq:'{"__proto__":{"path":"a"}}',nul:'{"path":null}',nullopt:'{"path":"a","n":null}',objArr:'{"path":"a","o":[]}'})) log("validate "+k,validateInput(sch,JSON.parse(j)));
log("validate NaN",validateInput(sch,{path:"a",n:NaN})); log("validate Inf",validateInput(sch,{path:"a",n:Infinity}));log("validate 1e999 json",validateInput(sch,JSON.parse('{"path":"a","n":1e999}')));
log("validate required constructor",validateInput({type:"object",properties:{constructor:{type:"string"}} as any,required:["constructor"]},{}));
log("inherited str",(()=>{const o:any=JSON.parse('{"__proto__":{"command":"x"}}');return [o.command,"command" in o]})());
fs.writeFileSync(path.join(cwd,"f"),"1\n2\n3\n4\n5\n");
for (const i of [{offset:0},{offset:-3,limit:2},{offset:99},{limit:0},{limit:-2},{limit:2},{offset:4},{}]) log("read "+JSON.stringify(i),await within(readTool.run({path:"f",...i},c),1000));
fs.writeFileSync(path.join(cwd,"empty"),""); log("read empty",await within(readTool.run({path:"empty"},c),1000));
fs.mkdirSync(path.join(cwd,"d")); log("read dir",await within(readTool.run({path:"d"},c),1000));
fs.writeFileSync(path.join(cwd,"bin"),Buffer.from([0,1,2,255,254,0,10,200])); log("read bin",await within(readTool.run({path:"bin"},c),1000));
fs.writeFileSync(path.join(cwd,"latin"),Buffer.from("caf\xe9 x\n","latin1")); await editTool.run({path:"latin",old_text:"x",new_text:"y"},c); log("edit latin1 bytes",fs.readFileSync(path.join(cwd,"latin")).toString("hex"));
fs.writeFileSync(path.join(cwd,"bom"),"\ufeffa\n"); await editTool.run({path:"bom",old_text:"a",new_text:"b"},c); log("edit bom",fs.readFileSync(path.join(cwd,"bom")).toString("hex"));
fs.writeFileSync(path.join(cwd,"crlf"),"a\r\nb\r\nc\r\n"); log("read crlf",await readTool.run({path:"crlf"},c)); log("edit crlf multi",await within(editTool.run({path:"crlf",old_text:"a\nb",new_text:"a\nB"},c),1000));log("edit crlf new line",await within(editTool.run({path:"crlf",old_text:"b",new_text:"b\nb2"},c),1000)); log("  bytes",fs.readFileSync(path.join(cwd,"crlf"),"utf8"));
fs.writeFileSync(path.join(cwd,"x.sh"),"echo a\n",{mode:0o755}); await editTool.run({path:"x.sh",old_text:"a",new_text:"b"},c); log("edit mode kept",(fs.statSync(path.join(cwd,"x.sh")).mode&0o777).toString(8));
log("replace_all overlap aaa/aa",applyEdit("aaa","aa","b",true)); log("overlap unique aaa/aa",(()=>{try{return applyEdit("aaa","aa","b",false)}catch(e){return (e as Error).message}})());
execSync("mkfifo "+path.join(cwd,"fifo"));
log("write into dir path",await within(writeTool.run({path:"d",content:"x"},c),1000));
for (const [g,s] of [["*.{ts,js}","a.ts"],["[ab].ts","a.ts"],["**","a/b"],["a**b","a/x/b"],["src/**","src/a/b"],["src/**/","src/a"],["**/a","a"],["a/**/b","a/b"],["./*.ts","a.ts"],["*","\n"],["*.ts",".x.ts"],["**/*.ts",".h/x.ts"],["?","😀"],["a/**/b","ab"]] as const) log("glob "+g+" ~ "+JSON.stringify(s),globToRegExp(g).test(s));
log("glob missing folder",await within(globTool.run({pattern:"*",path:"nope"},c),1000)); log("glob on a file",await within(globTool.run({pattern:"*",path:"f"},c),1000));
fs.mkdirSync(path.join(cwd,"s")); fs.writeFileSync(path.join(cwd,"s/x.ts"),"needle\nNEEDLE"); fs.symlinkSync(cwd,path.join(cwd,"s/loop")); fs.symlinkSync("x.ts",path.join(cwd,"s/ln.ts"));
log("glob symlinks",await within(globTool.run({pattern:"**/*.ts"},c),1000)); log("grep symlinks",await within(grepTool.run({pattern:"needle"},c),1000)); log("grep icase",await within(grepTool.run({pattern:"needle",ignore_case:true},c),1000));
log("grep file+glob",await grepTool.run({pattern:"needle",path:"s/x.ts",glob:"*.ts"},c)); log("grep outside",await grepTool.run({pattern:"needle",path:path.join(cwd,"s")},{cwd:t()}));
log("grep symlink root dir",await grepTool.run({pattern:"needle",path:"s/loop/s"},c));
const big=t(); for(let i=0;i<5200;i++) fs.writeFileSync(path.join(big,"f"+String(i).padStart(5,"0")),i>=5000?"rare\n":"many\n"); 
{const r=await grepTool.run({pattern:"rare"},{cwd:big}); log("grep >5000 files rare",[r.split("\n").length,r.slice(-60)]); const m=await grepTool.run({pattern:"many"},{cwd:big}); log("grep >500 hits",[m.split("\n").length,m.slice(-60)]); const g=await globTool.run({pattern:"*"},{cwd:big}); log("glob >5000",[g.length,g.includes("5000"),g.slice(-40)]);}
fs.writeFileSync(path.join(cwd,"one"),"hit\n".repeat(100000)); {const m=await grepTool.run({pattern:"hit",path:"one"},c); log("grep 1 file 100k hits",[m.length,m.match(/\[….*\]/)?.[0]]);}
log("ls dir",await lsTool.run({},c)); log("ls file",await within(lsTool.run({path:"f"},c),1000));
log("read fifo",await within(readTool.run({path:"fifo"},c),1500)); log("edit fifo",await within(editTool.run({path:"fifo",old_text:"a",new_text:"b"},c),1500)); log("grep path fifo",await within(grepTool.run({pattern:"x",path:"fifo"},c),1500));
process.exit(0);
