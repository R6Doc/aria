#!/bin/bash
# ./run.sh <run-name>   — runs every task with Aria in a fresh copy, then grades. Results in runs/<run-name>/.
B=$(cd "$(dirname "$0")" && pwd); R=$B/runs/$1; mkdir -p "$R"
GENERIC='Do the task described in TASK.md in the current directory. Work only inside this directory. When finished, briefly say what you did.'
for t in ${TASKS:-shop salesreport calc orderflow messydata longdoc email exporter}; do
  cp -R "$B/tasks/$t" "$R/$t"
  case $t in
    salesreport) P='Read BUG.md in the current directory and fix the problem. Work only inside this directory. When finished, briefly explain the cause and the fix.' ;;
    exporter) P='Read REQUEST.md in the current directory and handle the request. Work only inside this directory. When finished, briefly say what you did.' ;;
    *) P=$GENERIC ;;
  esac
  (cd "$R/$t" && node "$B/aria-run.mjs" "$R/$t" "$P" > "$R/$t.json" 2>"$R/$t.err")
  echo "$t done: $(python3 -c "import json,sys; d=json.load(open('$R/$t.json')); print(d['secs'],'s, tools',d['toolCount'],'failed',d['failed'],'compactions',d['compactions'])" 2>/dev/null)"
done
"$B/grade.sh" "$R"
