import os, pty, sys, tempfile, time, signal
R = os.path.dirname(os.path.abspath(__file__))
def go(name, cmd, rl, ctrl_c):
    d = tempfile.mkdtemp(prefix="tty-")
    pid, fd = pty.fork()
    if pid == 0:
        os.chdir(d); os.environ["CMD"] = cmd
        if rl: os.environ["RL"] = "1"
        os.execvp("node", ["node", "--experimental-strip-types", "--no-warnings", R + "/tty-child.ts"])
    t = time.time()
    while not os.path.exists(d + "/started") and time.time() - t < 10: time.sleep(0.05)
    for _ in range(ctrl_c):
        time.sleep(0.4)
        try: os.write(fd, b"\x03")
        except OSError: pass
    t = time.time(); st = None
    while time.time() - t < 6:
        p, s = os.waitpid(pid, os.WNOHANG)
        if p: st = s; break
        time.sleep(0.05)
    waited = round(time.time() - t, 1)
    if st is None: os.kill(pid, signal.SIGKILL); os.waitpid(pid, 0)
    time.sleep(2.6)
    res = open(d + "/result").read()[:150] if os.path.exists(d + "/result") else None
    end = None if st is None else (("signal", os.WTERMSIG(st)) if os.WIFSIGNALED(st) else ("exit", os.WEXITSTATUS(st)))
    print(f"{name:34} jevin={end} after {waited}s survived={os.path.exists(d + '/survived')} result={res!r}")
long = "touch started; sleep 2.5; touch survived"
go("no readline, Ctrl-C x1", long, False, 1)
go("readline open, Ctrl-C x1", long, True, 1)
go("readline open, Ctrl-C x2", long, True, 2)
go("command reads /dev/tty", "touch started; echo hello > /dev/tty && echo tty-ok", False, 0)
