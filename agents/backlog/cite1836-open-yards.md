---
stream: cite1836
priority: 3
status: done
done: 2026-11-28, PR #41 — a washed sheet that fits under 0.72 is tried again at its own scale and slid to where most of it falls inside the parcel; kept when 90% falls inside, it covers 70% and its walls follow 70% of the parcel's sides; the block atlas chooses the way round when two fit as well: 109 → 118 traced, none lost, the 109 others unchanged; follow-ups in cite1836-yard-way-round and cite1836-inside-near-misses
added: 2026-11-21
needs: []
---
# Sheets whose open yard is left out of the drawn property

Why: 7 sheets fit their parcel at IoU 0.67-0.72, just under the 0.72 bar, because a yard open on one side is not closed by the boundary lines the segmenter looks for, so the property drawn is smaller than the parcel (plans 8226, 8227, 8288, 8070, 8170, 8181, 8252).

Done when: the property outline includes a yard bounded by the parcel's own sides (for example: fit the built part, then score it by how much of it falls inside the parcel rather than by IoU with the whole parcel), these sheets traced if the fit holds, and no accepted fit visibly wrong in a check by eye.

Update 2026-11-28: 4 more among the sheets with a corrected number leave out an open yard or an outbuilding (plans 8093, 8177, 8366, 8367).
