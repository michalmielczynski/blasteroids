#!/bin/bash
# Snapshot renderer state: CPU burn + syscall activity + thread stacks.
RP=$(pgrep -f -- '--type=renderer' | head -1)
echo "renderer pid: $RP"
if [ -z "$RP" ]; then echo no renderer; exit 0; fi
echo "--- stat sample A ---"
awk '{print "utime="$14" stime="$15}' /proc/$RP/stat 2>/dev/null
cat /proc/$RP/status 2>/dev/null | grep -E "^State|voluntary|nonvoluntary"
sleep 3
echo "--- stat sample B (3s later) ---"
awk '{print "utime="$14" stime="$15}' /proc/$RP/stat 2>/dev/null
echo "--- per-thread utime (top 5) ---"
for t in /proc/$RP/task/*/stat; do
  tid=$(basename $(dirname $t))
  awk -v tid=$tid '{printf "tid=%s utime=%s stime=%s state=%s\n", tid, $14, $15, $3}' $t 2>/dev/null
done | sort -t= -k3 -rn | head -5
echo "--- strace 2s ---"
timeout 2 strace -p $RP -c 2>&1 | tail -15
