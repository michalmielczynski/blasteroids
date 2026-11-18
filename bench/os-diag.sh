#!/bin/bash
# Sample renderer state during the dark period of a busy run.
# Run: node bench/run.mjs busy --no-build in the background, then this.
port=4173
# find chrome processes
CHROME_MAIN=$(pgrep -f "headless=new" | head -1)
echo "main chrome pid: $CHROME_MAIN"
RENDERER=$(pgrep -f "--type=renderer" | head -1)
echo "renderer pid: $RENDERER"
for i in 1 2 3; do
  echo "=== sample $i (t=$(date +%S)s) ==="
  cat /proc/$RENDERER/status 2>/dev/null | grep -E "State|voluntary_ctxt"
  cat /proc/$RENDERER/stat 2>/dev/null | awk '{print "utime=" $14 " stime=" $15 " threads=" $20}'
  sleep 2
done
echo "=== cgroup cpu ==="
for f in /sys/fs/cgroup/cpu.max /sys/fs/cgroup/cpu/cpu.cfs_quota_us /sys/fs/cgroup/cpu/cpu.cfs_period_us; do
  [ -f "$f" ] && echo "$f: $(cat $f)"
done
if [ -f /sys/fs/cgroup/cpu.stat ]; then cat /sys/fs/cgroup/cpu.stat; fi
if command -v strace >/dev/null 2>&1; then
  echo "=== strace renderer 1.5s ==="
  timeout 1.5 strace -p $RENDERER -c 2>&1 | head -25
else
  echo "strace not available"
fi
