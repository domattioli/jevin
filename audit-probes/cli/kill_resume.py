import os, sys, time, json, subprocess, tempfile, signal, glob
R=os.path.dirname(os.path.abspath(__file__)); tree=sys.argv[1]
tree=os.path.abspath(tree)
w=tempfile.mkdtemp(); work=w+"/work"; home=w+"/home"; os.mkdir(work); os.mkdir(home)
c=lambda n,a,i:{"id":i,"type":"function","function":{"name":n,"arguments":json.dumps(a)}}
json.dump([{"message":{"content":None,"tool_calls":[c("bash",{"command":"echo one >> done.txt"},"a"),c("bash",{"command":"sleep 20"},"b")]},"finish_reason":"tool_calls"},{"message":{"content":"ok"},"finish_reason":"stop"}],open(w+"/s.json","w"))
srv=subprocess.Popen(["node",R+"/fake.mjs",w+"/s.json",w+"/log"],stdout=subprocess.PIPE,text=True); port=srv.stdout.readline().strip()
env={"PATH":os.environ["PATH"],"HOME":home,"OPENAI_BASE_URL":f"http://127.0.0.1:{port}/v1","OPENAI_API_KEY":"sk-made-up-0123456789"}
base=["node",f"{tree}/bin/jevin.js"]; tail=["--yes","--provider","openai","--model","m","--judge","none"]
p=subprocess.Popen(base+["exec","go"]+tail,cwd=work,env=env,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,start_new_session=True)
time.sleep(3); os.killpg(p.pid,signal.SIGINT); p.wait()
s=glob.glob(work+"/.jevin/sessions/*.jsonl")[0]
if len(sys.argv)>2: open(s,"a").write('{"id":"cut')
r=subprocess.run(base+["exec","go on","--resume",s]+tail,cwd=work,env=env,stdin=subprocess.DEVNULL,capture_output=True,text=True)
srv.terminate(); L=open(w+"/log").read().splitlines()
print(f"### {tree}: done.txt={open(work+'/done.txt').read()!r} requests={len(L)} resume exit={r.returncode}"); print("stdout:",r.stdout.strip()); print("stderr:",r.stderr.strip())
if len(L)>1: print("sent:",json.dumps(json.loads(L[1])["messages"][1:]))
