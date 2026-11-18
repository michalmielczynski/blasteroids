#!/bin/bash
# menu page (bench=off) main-thread CPU, launched via node driver-less chrome
node bench/menu-cpu4.mjs > /dev/null 2>&1 &
MPID=$!
sleep 8
RPID=$(ps -eo pid,etimes,args | grep 'chrome.*--type=renderer' | grep -v grep | sort -k2 -n | head -1 | awk '{print $1}')
echo "renderer: $RPID"
CLK=$(getconf CLK_TCK)
U0=$(awk '{print $14+$15}' /proc/$RPID/stat)
T0=$(date +%s.%N)
for i in 1 2 3; do
  sleep 3
  U1=$(awk '{print $14+$15}' /proc/$RPID/stat)
  NOW=$(date +%s.%N)
  EL=$(awk "BEGIN{print $NOW-$T0}")
  awk -v d=$((U1-U0)) -v c=$CLK -v e=$EL 'BEGIN{printf "main cpu 3s: %.1f%%\n", 100*d/(c*e)}'
  U0=$U1; T0=$NOW
done
kill $MPID 2>/dev/null
echo DONE
