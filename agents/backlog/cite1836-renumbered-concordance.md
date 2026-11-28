---
stream: cite1836
priority: 3
status: done
done: 2026-11-28, PR #PRNUM — the index's notes on the old streets' sheets ("en fait : 27 rue de la Cité") read the other way: 5 of the 24 sheets matched (46 → 41 without a match), 1 traced on a parcel its 1836 sheet already holds (118 → 119 traced, 3D model unchanged), 3 draw houses cut back by the street works, 1 scan shows another house; the 19 left are in cite1836-later-street-houses
added: 2026-11-21
needs: []
---
# A concordance for the 24 sheets left on the renumbered streets

Why: 24 Vasserot sheets on the rue d'Arcole (11), the rue de Constantine (9) and the rue de la Cité (4) still find no parcel: the plans' index gives them no second address, so their footprints are not drawn.

Done when: a source giving the 1836 address or parcel of each house is found and written in DATA_SOURCES.md, and the sheets it covers are matched (fit and scale still checked); or the item is blocked with what was searched.

Notes:
- These sheets are dated 1842 to 1851, after the streets were cut or widened (rue d'Arcole 1837, rue de Constantine in the 1840s). Some draw houses rebuilt on new lots, which will not fit an 1836 parcel and are not the Cité of 1836. Check the date of the building before using a sheet for the 1836 view; a later date needs its own start year in the model.
- The index's corrected numbers ("en fait") were tried in PR #23 and do not help: they are a later numbering.
- Clues already in the index's `detail` notes, not used yet: corners ("angle de la rue Cocatrix", "angle de la rue des Marmousets et de la rue Constantine"), side streets without a number ("et rue de la Licorne"), owners' names (the same owner sometimes has a sheet under the old street name: "Juiverie (rue de la) n°27 … en fait : 37 rue de la Cité" gives the pair old 27 = new 37 directly). Collect those "en fait : N rue de la Cité / rue Constantine / rue d'Arcole" notes on the old streets' sheets first: they are a concordance in the reverse direction.
- Other places to look: the sheets' margins, the Bottin of 1836–1840 (SoDUCo directories), Lazare's Dictionnaire des rues (1844).
- Shape alone does not work (PR #17). A corner note narrows the candidates to the parcels that touch both streets; with the scale check that may be enough for some.

Result (PR #PRNUM):
- The source is the plans' index itself (already in DATA_SOURCES.md): 20 notes on sheets drawn under the old names give the later address on the rue de la Cité, the rue de Constantine or the rue d'Arcole. Two of them (rue de la Juiverie n°9 et 11, rue du Chevet-Saint-Landry n°22) are on sheets that name no quarter.
- The notes use the corrected ("en fait") numbering: the owners agree only that way (rue de la Cité n°33, corrected to 27, owner Longcosté = rue de la Juiverie n°17, owner Lecler puis Longcosté; rue de Constantine n°22 and 26, corrected to 28 bis and 28, owner Alcan Galey = rue de la Vieille-Draperie n°14 and 12).
- The 5 sheets reached, all drawn 1846 to 1849: rue de Constantine n°22 [28 bis] fits (IoU 0.81) on a parcel already traced from rue de la Vieille-Draperie n°14, which the model keeps. Rue de la Cité n°33 [27] and rue de Constantine n°26 [28] draw a small square on a long parcel: the house was cut back by the works. Rue de la Cité n°9 does not fit, and its parcel is held by rue de la Lanterne n°11. The scan linked to rue de Constantine n°11 shows rue de Perpignan n°8 (owner Didier): it fitted the wrong parcel at 1:281 and is now left out (`OTHER_HOUSE`).
- Not tried: inferring numbers between two notes (rue de la Juiverie n°15 to 27 = rue de la Cité n°25 to 37 is a steady +10, but the run below n°15 meets rue de la Lanterne's own numbers and does not settle); corner notes ("angle de la rue Cocatrix") with the scale check.
