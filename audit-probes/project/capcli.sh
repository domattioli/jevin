# usage: capcli.sh <worktree>. Offline: no key is real, judge none or cap error before any call.
W=$1; T=$(mktemp -d); mkdir -p $T/wd
cat > $T/c.json <<'J'
{"name":"demo","workdir":"wd","checks":[{"id":"a","run":"true","pass":{"exit":0}}],"gates":[],"budget":{"maxSeconds":20,"maxUsd":0.01}}
J
cat > $T/off.json <<'J'
{"name":"demo2","workdir":"wd","checks":[{"id":"a","run":"true","pass":{"exit":0},"enabled":false}],"gates":[],"budget":{"maxSeconds":20,"maxUsd":0.01}}
J
cat > $T/gonly.json <<'J'
{"name":"demo3","workdir":"wd","checks":[],"gates":[{"id":"g","question":"Is it a?","flip":"Is it not a?","state":{"t":"a"}}],"budget":{"maxSeconds":20,"maxUsd":0.01}}
J
cd $T
run(){ local d=$1; shift; out=$(env -u TYPESAFE_API_KEY -u JEVIN_BUDGET_USD "$@" 2>&1); c=$?; echo "[$c] $d :: $(echo "$out" | tail -1 | cut -c1-150)"; }
J="node $W/bin/jevin.js project"
run "run, 1 check, no judge" $J run c.json --state-dir s1
run "run, all checks off" $J run off.json --state-dir s2
run "run, gates-only project, judge none" $J run gonly.json --judge none --state-dir s3
run "gates, judge none" $J gates gonly.json --judge none --state-dir s3
run "gates, no key" $J gates gonly.json --state-dir s3
run "judge typo" $J run c.json --judge jevv --state-dir s1
run "judge empty" $J run c.json --judge "" --state-dir s1
run "judge none + bad cap (unused)" $J run c.json --judge none --cap-usd abc --state-dir s1
for cap in abc "" " " -1 -0 0x5 1e1 5,5 '$5' 5usd NaN Infinity 1e999 11 5; do
run "judge jev cap '$cap' (no gates, so no call)" $J run c.json --judge jev --cap-usd="$cap" --state-dir s1; done
run "env cap blank" env JEVIN_BUDGET_USD= $J run c.json --judge jev --state-dir s1
run "env cap junk but flag good" env JEVIN_BUDGET_USD=junk $J run c.json --judge jev --cap-usd 5 --state-dir s1
run "gates zero gates, judge jev" $J gates c.json --judge jev --state-dir s1
run "no args" $J
run "help" $J --help
rm -rf $T
