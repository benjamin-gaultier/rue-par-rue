---
stream: cite1836
priority: 4
status: open
added: 2026-11-30
needs: [cite1836-shop-fascias]
---
# A shopfront for every listed shopkeeper

Why: 92 of the 571 shopkeepers the directories list in the detailed area's buildings standing in 1836 are not lettered, because their building has fewer shop runs than listings. Shop runs come from a hash (`groundLayout` in `web/src/facades.ts`), not from any source, so a house with three listed shops may show one shopfront, and a house with no listed shop may show three.

Done when: around 1836, a building with listed shops has at least as many shop runs on its street walls as listed shops, where its walls are long enough (one run needs about 1.2 m); the count of lettered fronts in the README rises from 479; buildings with no listing keep their layout; the change is flagged in the code as a reasoned layout (the directory gives the number of shops, not their places).

Notes: `assignShopNames` in `web/src/shopnames.ts` already gives each building its list before `buildCity`; `groundLayout` could take a minimum shop count. The layout is the same in every year, so more shops in 1836 means more shops in 1850 too: say so, or tie the extra runs to the names' years. The test in `web/src/shopnames.test.ts` prints the counts.
