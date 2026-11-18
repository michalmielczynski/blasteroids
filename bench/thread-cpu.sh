#!/bin/bash
# per-thread CPU% of the youngest chrome renderer, over 3 seconds
node bench/run.mjs calm --no-build > /dev/null 2>&1 &
BENCHPID=$!
sleep 8
RPID=$(ps -eo pid,etimes,args | grep 'chrome.*--type=renderer' | grep -v grep | sort -k2 -n | head -1 | awk '{print $1}')
echo "renderer: $RPID"
CLK=$(getconf CLK_TCK)
declare -A T0MAP
for tid in $(ls /proc/$RPID/task); do
  read -r a b c2 d2 e2 f2 g2 h2 i2 j2 k2 l2 m2 u s rest < /proc/$RPID/task/$tid/stat 2>/dev/null
  T0MAP[$tid]=$((u+s))
done
sleep 3
echo "--- per-thread CPU% (over 3s) ---"
for tid in $(ls /proc/$RPID/task); do
  read -r a b c2 d2 e2 f2 g2 h2 i2 j2 k2 l2 m2 u s rest < /proc/$RPID/task/$tid/stat 2>/dev/null || continue
  V=$((u+s)); P=${T0MAP[$tid]:-0}
  if [ "$V" != "$P" ]; then
    awk -v d=$((V-P)) -v c=$CLK 'BEGIN{printf "tid=%s cpu=%.1f%%\n", tid, 100*d/(c*3)}' tid=$tid
  fi
done
kill $BENCHPID 2>/dev/null
wait $BENCHPID 2>/dev/null
echo DONE
