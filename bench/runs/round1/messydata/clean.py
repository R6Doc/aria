#!/usr/bin/env python3
"""Clean a messy sales CSV export and write a JSON report.

Usage: python3 clean.py <input.csv> <output.json>
"""

import csv
import json
import re
import sys
import unicodedata
from datetime import date
from decimal import Decimal, ROUND_HALF_UP

CITIES = ["Medellín", "Bogotá", "Cali", "Envigado"]

MONTHS = {
    "january": 1, "february": 2, "march": 3, "april": 4,
    "may": 5, "june": 6, "july": 7, "august": 8,
    "september": 9, "october": 10, "november": 11, "december": 12,
    "jan": 1, "feb": 2, "mar": 3, "apr": 4,
    "jun": 6, "jul": 7, "aug": 8, "sep": 9, "sept": 9,
    "oct": 10, "nov": 11, "dec": 12,
}


def normalize_city(s):
    """Lowercase, strip accents and collapse whitespace."""
    s = unicodedata.normalize("NFKD", s)
    s = "".join(c for c in s if not unicodedata.combining(c))
    s = re.sub(r"\s+", " ", s).strip().lower()
    return s


CITY_MAP = {normalize_city(c): c for c in CITIES}


def parse_date(s):
    """Return (year, month) or None if the date is not in a known format."""
    s = s.strip()
    m = re.fullmatch(r"(\d{4})-(\d{1,2})-(\d{1,2})", s)
    if m:
        y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
    else:
        m = re.fullmatch(r"(\d{1,2})/(\d{1,2})/(\d{4})", s)
        if m:  # day/month/year
            d, mo, y = int(m.group(1)), int(m.group(2)), int(m.group(3))
        else:
            m = re.fullmatch(r"([A-Za-z]+)\s+(\d{1,2}),\s+(\d{4})", s)
            if not m:
                return None
            mo = MONTHS.get(m.group(1).lower())
            if mo is None:
                return None
            d, y = int(m.group(2)), int(m.group(3))
    try:
        date(y, mo, d)
    except ValueError:
        return None
    return y, mo


def parse_amount(s):
    """Parse a peso amount in mixed formats; return Decimal or None."""
    s = s.strip()
    s = re.sub(r"^\$\s*", "", s)
    s = re.sub(r"\s+COP$", "", s, flags=re.IGNORECASE)
    s = re.sub(r"\s+", "", s)
    if not s or not re.fullmatch(r"[\d.,]+", s):
        return None
    groups = re.split(r"[.,]", s)
    if any(not g.isdigit() for g in groups):
        return None
    if len(groups) == 1:
        return Decimal(groups[0])
    last = groups[-1]
    if len(last) in (1, 2):
        # trailing separator followed by 1-2 digits: decimal mark
        int_groups, dec = groups[:-1], last
    else:
        # all separators are thousands separators
        int_groups, dec = groups, None
    if len(int_groups) > 1:
        if not 1 <= len(int_groups[0]) <= 3:
            return None
        if any(len(g) != 3 for g in int_groups[1:]):
            return None
    whole = "".join(int_groups)
    if dec is None:
        return Decimal(whole)
    return Decimal(whole + "." + dec)


def main():
    if len(sys.argv) != 3:
        print("usage: python3 clean.py <input.csv> <output.json>", file=sys.stderr)
        return 1

    in_path, out_path = sys.argv[1], sys.argv[2]
    rows_read = duplicates = invalid = 0
    seen_ids = set()
    by_city = {}
    grand_total = Decimal("0")

    with open(in_path, newline="", encoding="utf-8") as f:
        reader = csv.reader(f)
        next(reader, None)  # header
        for row in reader:
            if not row:
                continue
            rows_read += 1
            if len(row) < 5:
                invalid += 1
                continue
            rid = row[0].strip()
            if rid in seen_ids:
                duplicates += 1
                continue
            seen_ids.add(rid)
            ym = parse_date(row[1])
            city = CITY_MAP.get(normalize_city(row[2]))
            amount = parse_amount(row[3])
            if ym is None or city is None or amount is None:
                invalid += 1
                continue
            month_key = "%04d-%02d" % (ym[0], ym[1])
            city_months = by_city.setdefault(city, {})
            city_months[month_key] = city_months.get(month_key, Decimal("0")) + amount
            grand_total += amount

    def q(d):
        return float(d.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))

    report = {
        "rows_read": rows_read,
        "duplicates": duplicates,
        "invalid": invalid,
        "by_city": {
            city: {m: q(by_city[city][m]) for m in sorted(by_city[city])}
            for city in sorted(by_city)
        },
        "grand_total": q(grand_total),
    }

    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=2)
        f.write("\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())