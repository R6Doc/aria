# Aria benchmark

8 hard tasks graded by hidden tests (63 checks). Each task runs in a fresh copy with a fresh Aria
session in auto mode, using whatever model the server has loaded.

```
./run.sh <run-name>                 # all tasks → runs/<run-name>/, then grades
TASKS="calc longdoc" ./run.sh name  # a subset
./grade.sh runs/<run-name>          # re-grade
./grade.sh ref                      # reference solutions: must be 63/63
```

| Task | Checks | What it tests |
|---|---|---|
| shop | 10 | Multi-file feature (discount codes) across a 7-file app, with a detailed spec |
| salesreport | 4 | Fix a bug from a user's report (timezone month bucketing + rounding); graded under two machine timezones |
| calc | 11 | Long spec: expression calculator with precedence, assignment, functions, typed errors with positions |
| orderflow | 9 | Trace an event-driven 10-file codebase by reading only (no executing) |
| messydata | 6 | Python cleanup of a messy CSV (mixed date and number formats, duplicates, bad rows); graded on unseen data |
| longdoc | 8 | ~42k-token handbook and meeting notes; current policy after changes, future-dated changes, rejected proposals |
| email | 7 | Spanish email with 7 hard format constraints |
| exporter | 8 | Vague request ("finance wants a spreadsheet"): infer CSV and follow the code's conventions |

Each run's `<task>.json` records the time, tool calls (including bash commands), failures and the final message.
