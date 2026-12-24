# Drives the real CLI in a real pseudo-terminal. argv: main.ts preload.mjs
import os, pty, sys, time, select, tempfile, json
main, pre = sys.argv[1:3]
d = tempfile.mkdtemp()
env = {"PATH": os.environ["PATH"], "HOME": d, "TERM": "xterm", "OPENAI_BASE_URL": "http://fake.invalid/v1", "REPLIES": json.dumps([{"calls": ["(sleep 1; touch late.txt) & (sleep 1; touch late.txt); wait"]}, {"text": "second answer"}])}
pid, fd = pty.fork()
if pid == 0:
    os.chdir(d)
    os.execvpe("node", ["node", "--experimental-strip-types", "--no-warnings", "--import", pre, main, "--provider", "openai", "--model", "m", "--mode", "full"], env)
out = b""
def pump(t):
    global out
    end = time.time() + t
    while time.time() < end:
        r, _, _ = select.select([fd], [], [], 0.1)
        if r:
            try: out += os.read(fd, 4096)
            except OSError: return
pump(1.0); os.write(fd, b"one\r"); pump(0.6); os.write(fd, b"\x03"); pump(1.8)
print("late.txt created after Ctrl-C:", os.path.exists(d + "/late.txt"))
try:
    os.write(fd, b"two\r"); pump(0.8); os.write(fd, b"\x03"); pump(0.8)
except OSError as e: print("terminal gone:", e)
p, st = os.waitpid(pid, os.WNOHANG)
print("exited:", p == pid, "code:", os.waitstatus_to_exitcode(st) if p else None)
if not p: os.kill(pid, 9)
print(out.decode(errors="replace")[-900:])

