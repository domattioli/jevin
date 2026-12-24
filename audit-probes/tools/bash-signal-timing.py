# The command's first act is SIGINT to jevin. jevin must die AND the command must die.
import subprocess, sys, tempfile, time, os
src, n = sys.argv[1], int(sys.argv[2]); js = f'const {{ bashTool }} = await import("{src}"); await bashTool.run({{ command: "kill -INT $PPID; sleep 0.6; touch survived" }}, {{ cwd: process.cwd() }});'
dirs = []; codes = {}
for k in range(0, n, 10):
    ps = []
    for _ in range(min(10, n - k)):
        d = tempfile.mkdtemp(prefix="race-"); dirs.append(d)
        ps.append(subprocess.Popen(["node", "--experimental-strip-types", "--no-warnings", "--input-type=module", "-e", js], cwd=d, stderr=subprocess.DEVNULL))
    for p in ps: c = p.wait(); codes[c] = codes.get(c, 0) + 1
time.sleep(1.5); print(src[-40:], "runs", n, "exit codes", codes, "command survived", sum(os.path.exists(d + "/survived") for d in dirs))
