import os, pty, sys, time, json, subprocess, tempfile, select, signal
R=os.path.dirname(os.path.abspath(__file__)); tree=sys.argv[1]; key=sys.argv[2].encode().decode('unicode_escape').encode()
tree=os.path.abspath(tree)
args=sys.argv[3:]
w=tempfile.mkdtemp(); work=w+"/work"; home=w+"/home"; os.mkdir(work); os.mkdir(home)
call=lambda n,a,i:{"message":{"content":None,"tool_calls":[{"id":i,"type":"function","function":{"name":n,"arguments":json.dumps(a)}}]},"finish_reason":"tool_calls"}
json.dump([call("bash",{"command":"touch asked.txt"},"a"),call("write",{"path":"after-stop-1.txt","content":"x"},"b"),call("bash",{"command":"touch asked2.txt"},"c"),call("write",{"path":"after-stop-2.txt","content":"x"},"d"),{"message":{"content":"all done"},"finish_reason":"stop"}],open(w+"/s.json","w"))
srv=subprocess.Popen(["node",R+"/fake.mjs",w+"/s.json",w+"/log"],stdout=subprocess.PIPE,text=True); port=srv.stdout.readline().strip()
env={"PATH":os.environ["PATH"],"HOME":home,"TERM":"xterm","OPENAI_BASE_URL":f"http://127.0.0.1:{port}/v1","OPENAI_API_KEY":"sk-made-up-0123456789"}
pid,fd=pty.fork()
if pid==0:
    os.chdir(work); os.execvpe("node",["node",f"{tree}/bin/jevin.js",*args,"--provider","openai","--model","m","--judge","none"],env)
out=b""; sent=False; typed=False; t0=time.time(); status=None
while time.time()-t0<20:
    if select.select([fd],[],[],0.2)[0]:
        try: d=os.read(fd,4096)
        except OSError: d=b""
        if not d: break
        out+=d
    if "exec" not in args and not typed and "›".encode() in out: os.write(fd,b"go\r"); typed=True
    if not sent and b"[y/N]" in out: time.sleep(.3); os.write(fd,key); sent=True
    p,st=os.waitpid(pid,os.WNOHANG)
    if p: status=os.waitstatus_to_exitcode(st); break
if status is None:
    time.sleep(.5); p,st=os.waitpid(pid,os.WNOHANG)
    status=os.waitstatus_to_exitcode(st) if p else "still running"
    if not p: os.kill(pid,signal.SIGKILL); os.waitpid(pid,0)
srv.terminate()
n=sum(1 for _ in open(w+"/log"))
print(f"### {tree} {args} key={key!r}: exit={status} model requests={n} files={sorted(f for f in os.listdir(work) if not f.startswith('.'))}")
print(out.decode(errors="replace"))
