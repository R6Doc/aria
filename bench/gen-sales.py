"""Generate sales.json for the salesreport task: python3 gen-sales.py <out.json> <seed>"""
import json, random, sys

out, seed = sys.argv[1], int(sys.argv[2])
random.seed(seed)
sales = []
i = 0
for m in range(1, 5):
    for d in range(1, 29, 3):
        for h in (9, 13, 18, 21, 23):
            i += 1
            amt = random.choice([12500, 8900.5, 15999.5, 23000, 4750.25, 31200.75, 9999.99])
            status = random.choice(["paid"] * 9 + ["refunded"])
            sales.append({"id": i, "at": f"2026-{m:02d}-{d:02d}T{h:02d}:{random.choice(['05', '30', '45'])}:00-05:00", "amount": amt, "status": status})
# Late-evening sales on the last day of months (after 19:00 in Colombia = next day in UTC).
for at, amt in [("2026-01-31T19:30:00-05:00", 40000), ("2026-01-31T22:10:00-05:00", 18000.5),
                ("2026-02-28T23:59:00-05:00", 9999.5), ("2026-03-31T20:01:00-05:00", 55000.25),
                ("2026-04-30T21:00:00-05:00", 7000)]:
    i += 1
    sales.append({"id": i, "at": at, "amount": amt, "status": "paid"})
json.dump(sales, open(out, "w"), indent=1)
