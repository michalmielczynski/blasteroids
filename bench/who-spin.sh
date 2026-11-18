#!/bin/bash
for p in $(pgrep -f 'chrome.*--type='); do
  t=$(tr '\0' ' ' < /proc/$p/cmdline | grep -o -- '--type=' | head -1)
  ty=$(tr '\0' '\n' < /proc/$p/cmdline | grep -m1 -- '--type=' | cut -d= -f2)
  u1=$(awk '{print $14}' /proc/$p/stat 2>/dev/null) || continue
  sleep 1
  u2=$(awk '{print $14}' /proc/$p/stat 2>/dev/null) || continue
  s=$(awk '{print $3}' /proc/$p/stat 2>/dev/null)
  d=$((u2 - u1))
  echo "type=$ty pid=$p +$d jiffies/1s state=$s"
done
