"""Generate a messy sales CSV and its correct report: python3 gen-messy.py <out.csv> <expected.json> <seed>"""
import csv, json, random, sys

out_csv, out_json, seed = sys.argv[1], sys.argv[2], int(sys.argv[3])
rnd = random.Random(seed)
CITIES = {"Medellín": ["Medellín", "medellin", " MEDELLÍN", "Medellin "], "Bogotá": ["Bogotá", "bogota", "BOGOTA", " Bogotá "],
          "Cali": ["Cali", "cali ", "CALI"], "Envigado": ["Envigado", "envigado", " ENVIGADO"]}
MONTHS = ["January", "February", "March", "April"]
ABBR = ["Jan", "Feb", "Mar", "Apr"]

def fmt_date(y, m, d):
    k = rnd.randrange(4)
    if k == 0: return f"{y}-{m:02d}-{d:02d}"
    if k == 1: return f"{d:02d}/{m:02d}/{y}"
    if k == 2: return f"{MONTHS[m-1]} {d}, {y}"
    return f"{ABBR[m-1]} {d}, {y}"

def fmt_amount(cents):
    pesos, c = divmod(cents, 100)
    k = rnd.randrange(5)
    co = f"{pesos:,}".replace(",", ".")
    us = f"{pesos:,}"
    if k == 0: return f"{co},{c:02d}" if c else co                    # 1.234.567,50 / 1.234.567
    if k == 1: return f"${us}.{c:02d}"                                  # $1,234,567.50
    if k == 2: return f"{pesos}.{c:02d}" if c else str(pesos)          # 1234567.50 / 1234567
    if k == 3: return f"$ {co},{c:02d} COP" if c else f"$ {co} COP"
    return f"{us}.{c:02d}" if c else us                                 # 1,234,567 (commas only)

rows, truth, seen = [], {}, set()
dups = invalid = 0
next_id = 1000
for _ in range(220):
    kind = rnd.random()
    if kind < 0.08 and rows:  # duplicate of an earlier row (same id, possibly different formatting)
        rows.append(dict(rnd.choice(rows))); dups += 1; continue
    next_id += 1
    city = rnd.choice(list(CITIES)); m = rnd.randint(1, 4); d = rnd.randint(1, 28)
    cents = rnd.choice([rnd.randint(1000, 999999) * 100, rnd.randint(100000, 99999999)])
    row = {"id": str(next_id), "date": fmt_date(2026, m, d), "city": rnd.choice(CITIES[city]), "amount": fmt_amount(cents), "channel": rnd.choice(["web", "store", "whatsapp"])}
    bad = rnd.random()
    if bad < 0.04: row["amount"] = ""
    elif bad < 0.07: row["amount"] = "N/A"
    elif bad < 0.09: row["city"] = "Barranquilla"
    elif bad < 0.11: row["date"] = "sometime in March"
    if bad < 0.11:
        invalid += 1
    else:
        truth.setdefault(city, {}).setdefault(f"2026-{m:02d}", 0)
        truth[city][f"2026-{m:02d}"] += cents
    rows.append(row)

with open(out_csv, "w", newline="", encoding="utf-8") as f:
    w = csv.DictWriter(f, fieldnames=["id", "date", "city", "amount", "channel"])
    w.writeheader(); w.writerows(rows)
by_city = {c: {k: round(v / 100, 2) for k, v in sorted(ms.items())} for c, ms in sorted(truth.items())}
grand = round(sum(sum(ms.values()) for ms in truth.values()) / 100, 2)
json.dump({"rows_read": len(rows), "duplicates": dups, "invalid": invalid, "by_city": by_city, "grand_total": grand}, open(out_json, "w"), ensure_ascii=False, indent=1)
