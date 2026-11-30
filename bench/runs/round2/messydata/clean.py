#!/usr/bin/env python3
"""Clean a messy sales CSV export and write a JSON report.

Usage: python3 clean.py <input.csv> <output.json>
"""
import csv
import json
import re
import sys
import unicodedata
from datetime import datetime

CITIES = ["Medellín", "Bogotá", "Cali", "Envigado"]

DATE_FORMATS = ("%Y-%m-%d", "%d/%m/%Y", "%B %d, %Y", "%b %d, %Y")


def normalize_city(name):
    """Lowercase, strip whitespace and accents for matching."""
    name = name.strip().lower()
    name = unicodedata.normalize("NFD", name)
    return "".join(c for c in name if unicodedata.category(c) != "Mn")


CITY_MAP = {normalize_city(c): c for c in CITIES}


def parse_date(raw):
    """Return a datetime if the string matches one of the known formats, else None."""
    s = (raw or "").strip()
    for fmt in DATE_FORMATS:
        try:
            return datetime.strptime(s, fmt)
        except ValueError:
            continue
    return None


AMOUNT_RE = re.compile(r"^\d+(?:[.,]\d+)*$")


def parse_amount(raw):
    """Parse a peso amount in mixed formats; return float or None if invalid.

    A separator followed by exactly 3 digits is a thousands separator;
    a final separator followed by 1-2 digits is the decimal mark.
    """
    s = (raw or "").strip()
    s = re.sub(r"^\$\s*", "", s)
    s = re.sub(r"\s*COP$", "", s)
    s = s.strip()
    if not s or not AMOUNT_RE.match(s):
        return None
    parts = re.split(r"[.,]", s)
    if len(parts) == 1:
        # Plain integer, no separators.
        return float(parts[0])
    # Every group between separators must be exactly 3 digits (thousands).
    for part in parts[1:-1]:
        if len(part) != 3:
            return None
    last = parts[-1]
    if len(last) in (1, 2):
        # Final separator is the decimal mark.
        return float("".join(parts[:-1]) + "." + last)
    if len(last) == 3:
        # All separators are thousands separators.
        return float("".join(parts))
    return None


def main():
    if len(sys.argv) != 3:
        sys.exit("usage: python3 clean.py <input.csv> <output.json>")
    in_path, out_path = sys.argv[1], sys.argv[2]

    rows_read = 0
    duplicates = 0
    invalid = 0
    seen_ids = set()
    by_city = {}
    grand_total = 0.0

    with open(in_path, newline="", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for row in reader:
            rows_read += 1
            rid = (row.get("id") or "").strip()
            if rid in seen_ids:
                duplicates += 1
                continue
            seen_ids.add(rid)

            date = parse_date(row.get("date"))
            city = CITY_MAP.get(normalize_city(row.get("city") or ""))
            amount = parse_amount(row.get("amount"))

            if date is None or city is None or amount is None:
                invalid += 1
                continue

            month = date.strftime("%Y-%m")
            months = by_city.setdefault(city, {})
            months[month] = months.get(month, 0.0) + amount
            grand_total += amount

    by_city_out = {
        city: {month: round(total, 2) for month, total in sorted(months.items())}
        for city, months in sorted(by_city.items())
    }

    report = {
        "rows_read": rows_read,
        "duplicates": duplicates,
        "invalid": invalid,
        "by_city": by_city_out,
        "grand_total": round(grand_total, 2),
    }

    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2, ensure_ascii=False)
        f.write("\n")


if __name__ == "__main__":
    main()