import os,sys,time,json,subprocess,tempfile,signal
R=os.path.dirname(os.path.abspath(__file__)); tree,sig,cmd=sys.argv[1],getattr(signal,sys.argv[2]),sys.argv[3]
tree=os.path.abspath(tree)
w=tempfile.mkdtemp(); work=w+"/work"; os.mkdir(work)
json.dump([{"message":{"content":None,"tool_calls":[{"id":"a","type":"function","function":{"name":"bash","arguments":json.dumps({"command":cmd})}}]},"finish_reason":"tool_calls"},{"message":{"content":"ok"},"finish_reason":"stop"}],open(w+"/s.json","w"))
srv=subprocess.Popen(["node",R+"/fake.mjs",w+"/s.json",w+"/log"],stdout=subprocess.PIPE,text=True); port=srv.stdout.readline().strip()
p=subprocess.Popen(["node",f"{tree}/bin/jevin.js","exec","go","--yes","--provider","openai","--model","m","--judge","none"],cwd=work,env={"PATH":os.environ["PATH"],"HOME":w,"OPENAI_BASE_URL":f"http://127.0.0.1:{port}/v1"},stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
t=time.time()
while not os.path.exists(work+"/started") and time.time()-t<10: time.sleep(.05)
os.kill(p.pid,sig); code=p.wait(15); time.sleep(3.5); srv.terminate()
print(f"{tree} {sys.argv[2]}: launcher exit={code} files={sorted(f for f in os.listdir(work) if not f.startswith('.'))}")
