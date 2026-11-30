Write `clean.py` (Python 3, standard library only) so that

    python3 clean.py <input.csv> <output.json>

reads a messy sales export (see `sales_raw.csv`, columns: id,date,city,amount,channel) and writes a JSON report:

    {
      "rows_read": <data rows in the file, excluding the header>,
      "duplicates": <rows whose id already appeared earlier in the file>,
      "invalid": <non-duplicate rows that had to be skipped>,
      "by_city": { "<City>": { "YYYY-MM": <total amount>, ... }, ... },
      "grand_total": <sum of all valid rows>
    }

Rules:
- Duplicates: keep the FIRST row for each id; later rows with the same id are counted as duplicates and ignored (even if formatted differently).
- Dates come in several formats: `2026-03-05`, `05/03/2026` (day/month/year), `March 5, 2026`, `Mar 5, 2026`. Anything else makes the row invalid.
- Amounts are pesos and come in mixed formats, possibly with `$`, spaces and a `COP` suffix:
  Colombian `1.234.567,50` (dots for thousands, comma for decimals), US `1,234,567.50`, plain `1234567.50` or `1234567`,
  and thousands-only forms like `1.234.567` or `1,234,567`. A separator followed by exactly 3 digits is a thousands separator;
  a separator followed by 1–2 digits at the end is the decimal mark. Empty or non-numeric amounts make the row invalid.
- Cities: match case-, accent- and whitespace-insensitively to exactly these names: `Medellín`, `Bogotá`, `Cali`, `Envigado` (use these spellings in the output). Any other city makes the row invalid.
- Totals are rounded to 2 decimals. `by_city` keys and month keys sorted ascending; only include cities/months that have valid rows.

Your script will be run on other files in the same format.
