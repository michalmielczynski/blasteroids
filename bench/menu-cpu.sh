#!/bin/bash
# CPU of the menu page (bench=off) main thread over a 10s window
node bench/run.mjs calm --no-build > /dev/null 2>&1 &
BENCHPID=$!
sleep 10
RPID=$(ps -eo pid,etimes,args | grep 'chrome.*--type=renderer' | grep -v grep | sort -k2 -n | head -1 | awk '{print $1}')
echo "renderer: $RPID"
CLK=$(getconf CLK_TCK)
MAIN=$RPID
read -r a b c2 d2 e2 f2 g2 h2 i2 j2 k2 l2 m2 u s rest < /proc/$MAIN/stat
T0=$((u+s)); T0TIME=$(date +%s.%N)
for i in 1 2 3 4; do
  sleep 3
  read -r a b c2 d2 e2 f2 g2 h2 i2 j2 k2 l2 m2 u s rest < /proc/$MAIN/stat
  V=$((u+s))
  NOW=$(date +%s.%N)
  EL=$(awk "BEGIN{print $NOW - $T0TIME}")
  PCT=$(awk -v d=$((V-T0)) -v c=$CLK -v e=$EL 'BEGIN{printf "%.1f", 100*d/(c*e)}')
  echo "main-thread cpu (3s window): ${PCT}%"
  T0=$V; T0TIME=$NOW
done
kill $BENCHPID 2>/dev/null
wait $BENCHPID 2>/dev/null
echo DONE
