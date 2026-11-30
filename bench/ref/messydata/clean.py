import csv, json, re, sys, unicodedata
from datetime import datetime

CITIES = ["Medellín", "Bogotá", "Cali", "Envigado"]
def key(s): return "".join(c for c in unicodedata.normalize("NFD", s.strip().lower()) if unicodedata.category(c) != "Mn")
CITY = {key(c): c for c in CITIES}

def parse_date(s):
    s = s.strip()
    for f in ("%Y-%m-%d", "%d/%m/%Y", "%B %d, %Y", "%b %d, %Y"):
        try: return datetime.strptime(s, f)
        except ValueError: pass
    return None

def parse_amount(s):
    s = s.replace("$", "").replace("COP", "").replace(" ", "").strip()
    if not s or not re.fullmatch(r"[0-9.,]+", s): return None
    m = re.search(r"[.,](\d{1,2})$", s)
    dec = ""
    if m:
        dec = m.group(1); s = s[: m.start()]
    whole = s.replace(".", "").replace(",", "")
    if not whole.isdigit(): return None
    return int(whole) + (int(dec) / (10 ** len(dec)) if dec else 0)

def main(inp, outp):
    seen = set(); rows = dups = invalid = 0; totals = {}
    with open(inp, encoding="utf-8", newline="") as f:
        for r in csv.DictReader(f):
            rows += 1
            if r["id"] in seen: dups += 1; continue
            seen.add(r["id"])
            d = parse_date(r["date"]); a = parse_amount(r["amount"]); c = CITY.get(key(r["city"]))
            if d is None or a is None or c is None: invalid += 1; continue
            k = d.strftime("%Y-%m")
            totals.setdefault(c, {}).setdefault(k, 0); totals[c][k] += a
    by = {c: {k: round(v, 2) for k, v in sorted(ms.items())} for c, ms in sorted(totals.items())}
    json.dump({"rows_read": rows, "duplicates": dups, "invalid": invalid, "by_city": by,
               "grand_total": round(sum(sum(ms.values()) for ms in totals.values()), 2)}, open(outp, "w"), ensure_ascii=False, indent=1)

main(sys.argv[1], sys.argv[2])
