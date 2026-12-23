#!/bin/sh
# Runs inside a container: calls Control Tower over host.docker.internal the
# way sidecars do, every 100 ms for $2 seconds. Prints one line per failure
# and a summary. curl exit codes: 7 refused, 28 timeout, 52 empty reply, 56 reset.
PORT=$1
END=$(( $(date +%s) + ${2:-30} ))
ok=0; fail=0
while [ "$(date +%s)" -lt "$END" ]; do
  out=$(curl -s -o /dev/null -w '%{http_code} %{time_total}' \
    --connect-timeout 2 --max-time 10 "http://host.docker.internal:$PORT/health")
  rc=$?
  if [ $rc -eq 0 ]; then ok=$((ok+1)); else fail=$((fail+1)); echo "fail rc=$rc $out"; fi
  sleep 0.1
done
echo "summary ok=$ok fail=$fail"
