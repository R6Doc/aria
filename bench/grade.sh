#!/bin/bash
# ./grade.sh <results-dir> — runs hidden tests for every task folder present.
B=$(cd "$(dirname "$0")" && pwd); R=$(cd "$1" && pwd); P=0; T=0
for t in shop salesreport calc orderflow messydata longdoc email exporter; do
  [ -d "$R/$t" ] || continue
  out=$(TASK_DIR="$R/$t" node --test "$B/hidden/$t.test.mjs" 2>&1)
  pass=$(echo "$out" | grep -oE "^ℹ pass [0-9]+" | grep -oE "[0-9]+"); fail=$(echo "$out" | grep -oE "^ℹ fail [0-9]+" | grep -oE "[0-9]+")
  case $t in shop) tot=10;; salesreport) tot=4;; calc) tot=11;; orderflow) tot=9;; messydata) tot=6;; longdoc) tot=8;; email) tot=7;; exporter) tot=8;; esac
  printf '%-12s %s/%s\n' "$t" "${pass:-0}" "$tot"; P=$((P + ${pass:-0})); T=$((T + tot))
done
echo "TOTAL $P/$T"
