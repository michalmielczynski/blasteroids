#!/bin/bash
# bare page main-thread CPU per mode
node bench/bare-launch.mjs $1 > /dev/null 2>&1 &
LPID=$!
sleep 8
RPID=$(ps -eo pid,etimes,args | grep 'chrome.*--type=renderer' | grep -v grep | sort -k2 -n | head -1 | awk '{print $1}')
echo "mode=$1 renderer=$RPID"
CLK=$(getconf CLK_TCK)
U0=$(awk '{print $14+$15}' /proc/$RPID/stat)
for i in 1 2 3; do
  sleep 3
  U1=$(awk '{print $14+$15}' /proc/$RPID/stat)
  awk -v d=$((U1-U0)) -v c=$CLK 'BEGIN{printf "  main cpu 3s: %.1f%%\n", 100*d/(c*3)}'
  U0=$U1
done
kill $LPID 2>/dev/null
wait $LPID 2>/dev/null
sleep 1
echo ---
