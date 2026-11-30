---
stream: cite1836
priority: 4
status: open
added: 2026-11-29
needs: [cite1836-atlas-house-lots]
---
# Parcels numbered on two streets

Why: `street_doors` in `pipeline/rpr/sources/model3d.py` counts only the street with the most numbers, so a corner house with one door on each street is one house. A parcel with two numbers on each of two streets (PA6028, rue d'Anjou n°1 and 3, rue Dauphine n°30 and 32) becomes two houses where it may have held three or four.

Done when: the parcels with numbers on two streets are counted, a sample of 10 is compared with their Vasserot sheets (the index lists a sheet per house), and the cut follows what the sheets show, or the item records why the busiest-street rule stands.

Notes: the plans' index notes a house's second address ("et 3 rue des Deux-Ermites"), which says when two numbers are one house (`MATCH_SECOND` in `pipeline/rpr/sources/vasserot_plans.py`).
