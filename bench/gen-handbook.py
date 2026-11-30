"""Generate the long-document task: python3 gen-handbook.py <out.md>"""
import random, sys

rnd = random.Random(42)
HANDBOOK = """# Grano Alto S.A.S. — Operations Handbook (v3, January 2026)

## 1. Working hours
The café opens at 7:00 and closes at 20:00 Monday to Saturday, 8:00–14:00 on Sundays.
The daily team standup is at 9:30 in the back office and lasts 10 minutes.

## 2. Travel
Domestic travel per diem: 180.000 COP per day for Bogotá and Cali, 150.000 COP per day for other cities.
Per diem covers meals and local transport. Hotels are booked by operations.

## 3. Purchasing
Purchases up to 1.000.000 COP: shift lead approves. Up to 5.000.000 COP: operations manager (Lucía) approves.
Purchases above 5.000.000 COP need approval from the Finance Lead (Mariana Ruiz).

## 4. Vacation
Employees get 15 business days of vacation per year. From the third year of service, they get +1 day for each
completed year of service beyond two (maximum 20 days).

## 5. Suppliers
Coffee beans are bought from a single roaster selected each year in February. Milk comes from Lácteos El Retiro.
"""

TOPICS = [
    ("Menu tasting", ["new empanada fillings", "seasonal latte", "vegan pastry options", "the brunch board"]),
    ("Equipment maintenance", ["the espresso machine gaskets", "the grinder burrs", "the dishwasher", "the walk-in fridge"]),
    ("Marketing", ["the Instagram calendar", "the loyalty card redesign", "a collaboration with a local bakery", "the Friday live music"]),
    ("Hiring", ["a weekend barista", "a kitchen assistant", "a part-time cashier", "an intern for social media"]),
    ("Customer feedback", ["Wi-Fi complaints", "noise on Fridays", "slow lunch service", "the new chairs"]),
    ("Facilities", ["the terrace awning", "bathroom renovation quotes", "the alarm system", "pest control visits"]),
]
NAMES = ["Lucía", "Andrés", "Valentina", "Juan Pablo", "Sofía", "Camilo", "Laura", "Mateo", "Isabela", "Santiago"]

def filler(date):
    title, subs = rnd.choice(TOPICS)
    sub = rnd.choice(subs)
    who = rnd.sample(NAMES, 4)
    lines = [f"## Meeting notes — {date} — {title}", f"Attendees: {', '.join(who)}", ""]
    for _ in range(rnd.randint(12, 17)):
        n = rnd.randint(2, 98) * 1000
        lines.append(rnd.choice([
            f"- {rnd.choice(who)} reported on {sub}; the estimate is {n:,} COP".replace(",", ".") + f" and it could take {rnd.randint(2, 15)} days.",
            f"- Discussed {sub} again. {rnd.choice(who)} will collect two more quotes before the next meeting.",
            f"- Cali per diem question came up again; no change, it stays as in the handbook for now.",
            f"- Milk price from Lácteos El Retiro is {rnd.randint(38, 46) * 100}".replace(",", ".") + " COP per liter this month.",
            f"- {rnd.choice(who)} suggested trying {sub} for two weeks and measuring results.",
            f"- Sales last week were {rnd.randint(180, 420)} transactions; average ticket {rnd.randint(14, 31)}.{rnd.randint(100, 999)} COP.",
            f"- Action item: {rnd.choice(who)} to update the shared checklist about {sub}.",
            f"- No decision yet on {sub}; revisit in {rnd.randint(1, 4)} weeks.",
            f"- {rnd.choice(who)} noted that the {rnd.choice(['morning', 'afternoon', 'weekend'])} shift needs more coverage.",
        ]))
    return "\n".join(lines) + "\n"

FACTS = {
    "2026-02-18": """## Meeting notes — 2026-02-18 — Annual coffee roaster selection
Attendees: Lucía, Andrés, Mariana Ruiz, Valentina

- Compared three roasters for the year: Finca La Palma at 42.000 COP/kg, Café Andino at 39.500 COP/kg,
  Tostadores del Sur at 41.000 COP/kg.
- Café Andino is cheapest but missed 3 deliveries last year. Finca La Palma only delivers twice a month.
- DECISION: Tostadores del Sur is our roaster for 2026 (reliable weekly delivery), at 41.000 COP/kg.
""",
    "2026-03-10": """## Meeting notes — 2026-03-10 — Travel policy
Attendees: Lucía, Mariana Ruiz, Camilo

- Hotels in Bogotá got more expensive and meals too.
- DECISION: the Bogotá per diem goes up to 210.000 COP per day, effective April 1, 2026. Cali and other cities unchanged.
""",
    "2026-04-12": """## Meeting notes — 2026-04-12 — Team rituals
Attendees: Lucía, Sofía, Mateo, Laura

- Proposal: move the daily standup to 8:00 so the opening shift can join.
- Several people object: deliveries arrive at 8:00. Proposal REJECTED; standup stays where it is.
""",
    "2026-05-05": """## Meeting notes — 2026-05-05 — Finance handover
Attendees: Lucía, Mariana Ruiz, Carlos Mejía

- Mariana Ruiz is leaving the company at the end of May.
- From June 1, purchases above 5.000.000 COP are approved by Carlos Mejía (interim) until a new Finance Lead is hired.
""",
    "2026-06-30": """## Meeting notes — 2026-06-30 — HR policy update
Attendees: Lucía, Laura, Carlos Mejía

- Amendment to handbook section 4 (Vacation), effective July 1, 2026: from the third year of service, employees get
  +2 days (instead of +1) for each completed year of service beyond two. The maximum rises to 25 days.
""",
    "2026-07-22": """## Meeting notes — 2026-07-22 — Budget 2027
Attendees: Lucía, Carlos Mejía, Andrés

- Travel budget 2027 approved.
- DECISION: the Bogotá per diem will increase to 230.000 COP per day effective January 1, 2027.
""",
    "2026-08-03": """## Meeting notes — 2026-08-03 — Supplier review
Attendees: Lucía, Andrés, Valentina

- Renegotiated with Tostadores del Sur: from September 1, 2026 the price drops to 38.900 COP/kg in exchange for a 12-month volume commitment.
""",
    "2026-09-14": """## Meeting notes — 2026-09-14 — New Finance Lead
Attendees: Lucía, Carlos Mejía, Daniela Ortiz

- Daniela Ortiz joins as Finance Lead on September 21 and takes over all approvals from Carlos Mejía from that day.
- Carlos goes back to his role as accountant.
""",
    "2026-10-06": """## Meeting notes — 2026-10-06 — Team rituals (again)
Attendees: Lucía, Sofía, Mateo, Isabela

- Opening shift still can't make the standup. DECISION: starting October 13, the daily standup moves to 9:15 (accepted by everyone).
""",
}

# Filler dates across the year, plus fact dates; notes are grouped by quarter but the archive appendix is out of order.
dates = sorted({f"2026-{m:02d}-{d:02d}" for m in range(1, 11) for d in rnd.sample(range(1, 29), 13)} - set(FACTS))
blocks = [(d, filler(d)) for d in dates] + [(d, t) for d, t in FACTS.items()]
blocks.sort()
recent = [b for b in blocks if b[0] >= "2026-06-01"]
older = [b for b in blocks if b[0] < "2026-06-01"]
rnd.shuffle(older)
doc = HANDBOOK + "\n# Meeting notes (June–October 2026)\n\n" + "\n".join(t for _, t in recent)
doc += "\n# Archive: older meeting notes (unsorted, imported from the old wiki)\n\n" + "\n".join(t for _, t in older)
open(sys.argv[1], "w").write(doc)
print(len(doc), "chars")
