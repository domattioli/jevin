# race.sh <tree> <main|bin> <delay after pid appears> <runs>
W=$1; how=$2; delay=$3; n=$4; T=$(mktemp -d); cd $T; esc=0; 
echo '{"name":"demo","workdir":".","budget":{"maxSeconds":60,"maxUsd":0},"checks":[{"id":"a","run":"echo $$ > pid; sleep 1.5; touch done","pass":{"exit":0}}]}' > c.json
one(){ mkdir r$1; cp c.json r$1; cd r$1
 if [ $how = bin ]; then node $W/bin/jevin.js project run c.json --judge none --state-dir s >out.txt 2>&1 & else node --experimental-strip-types --no-warnings $W/src/cli/main.ts project run c.json --judge none --state-dir s >out.txt 2>&1 & fi
 j=$!; until [ -s pid ]; do :; done; sleep $delay; kill -HUP $j; wait $j; echo $? > code; }
for i in $(seq $n); do (one $i) 2>/dev/null & [ $((i % 6)) = 0 ] && wait; done; wait; sleep 2
echo "$how delay=$delay: $(ls -d r*/done 2>/dev/null | wc -l) of $n checks outlived jevin; codes $(cat r*/code | sort | uniq -c | tr '\n' ' ')"; rm -rf $T
