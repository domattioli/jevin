# jevin under an interactive shell in a pty: terminal state after exit, and Ctrl+Z.
import os, pty, sys, time, json, subprocess, tempfile, select, signal, termios
R=os.path.dirname(os.path.abspath(__file__)); tree,what=sys.argv[1],sys.argv[2]
tree=os.path.abspath(tree)
w=tempfile.mkdtemp(); work=w+"/work"; os.mkdir(work)
json.dump([{"message":{"content":None,"tool_calls":[{"id":"a","type":"function","function":{"name":"bash","arguments":json.dumps({"command":"touch asked.txt"})}}]},"finish_reason":"tool_calls"},{"message":{"content":"ok"},"finish_reason":"stop"}],open(w+"/s.json","w"))
srv=subprocess.Popen(["node",R+"/fake.mjs",w+"/s.json",w+"/log"],stdout=subprocess.PIPE,text=True); port=srv.stdout.readline().strip()
env={"PATH":os.environ["PATH"],"HOME":w,"TERM":"dumb","PS1":"SHELL> ","OPENAI_BASE_URL":f"http://127.0.0.1:{port}/v1"}
pid,fd=pty.fork()
if pid==0: os.chdir(work); os.execvpe("bash",["bash","--norc","--noediting","-i"],env)
out=b""
def rd(t,until=None):
    global out; e=time.time()+t; n=len(out)
    while time.time()<e:
        if select.select([fd],[],[],.1)[0]:
            try: out+=os.read(fd,65536)
            except OSError: return False
        if until and until in out[n:]: return True
    return until is None
rd(3,b"SHELL> "); before=termios.tcgetattr(fd)
os.write(fd,f"node {tree}/bin/jevin.js exec go --provider openai --model m --judge none\n".encode()); assert rd(10,b"[y/N]"),out; time.sleep(.3)
lp=[int(x) for x in subprocess.run(["pgrep","-P",str(pid)],capture_output=True,text=True).stdout.split()][0]
if what=="n": os.write(fd,b"n\r")
if what=="ctrlc": (os.write(fd,b"\x03") if len(sys.argv)<4 else os.kill(lp,signal.SIGTERM))
if what in("SIGTERM","SIGHUP","SIGINT"): os.kill(lp,getattr(signal,what))
if what=="ctrlz":
    os.write(fd,b"\x1a"); print("shell prompt back after Ctrl+Z:",rd(2,b"SHELL> ")); (os.write(fd,b"\x03") if len(sys.argv)<4 else os.kill(lp,signal.SIGTERM))
back=rd(4,b"SHELL> "); after=termios.tcgetattr(fd)
if back: os.write(fd,b"echo code=$?\n"); rd(1)
print(f"### {tree} {what}: shell prompt back={back} terminal state same={before[:4]==after[:4]} {out.decode(errors='replace').split('code=')[-1].split()[0] if back else ''}")
for p in subprocess.run(["pgrep","-s",str(pid)],capture_output=True,text=True).stdout.split():
    try: os.kill(int(p),signal.SIGKILL)
    except ProcessLookupError: pass
os.waitpid(pid,0); srv.terminate()
