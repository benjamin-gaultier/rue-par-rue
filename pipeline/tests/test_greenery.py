from rpr.sources import greenery


def test_trees_are_grouped_by_genus():
    assert greenery.group_of("Platanus") == 0
    assert greenery.group_of("aesculus") == 1
    assert greenery.group_of("Populus") == 2
    assert greenery.group_of("Prunus") == 5
    assert greenery.group_of("Pinus") == 6
    assert greenery.group_of(None) == 4


def test_implausible_heights_fall_back_to_the_group_default():
    assert greenery.tree_height(18, 0) == 18
    assert greenery.tree_height(0, 0) == greenery.DEFAULT_HEIGHT[0]
    assert greenery.tree_height(120, 2) == greenery.DEFAULT_HEIGHT[2]
    assert greenery.tree_height("n/a", 5) == greenery.DEFAULT_HEIGHT[5]


def test_planting_jitter_is_stable_and_bounded():
    values = {greenery.jitter(str(i), 4) for i in range(100)}
    assert values <= {0, 1, 2, 3} and len(values) == 4
    assert greenery.jitter("abc", 4) == greenery.jitter("abc", 4)


def test_dated_gardens_have_a_year_and_a_reason():
    for name, year, note in greenery.GARDENS.values():
        assert 1600 <= year <= 2026 and name and note
    assert greenery.GARDENS[750000209][1] == 1844  # square Jean-XXIII


def test_a_street_tree_waits_for_its_land_to_open():
    key = "tree"
    j4, j3 = greenery.jitter(key, 4), greenery.jitter(key, 3)
    street = greenery.RULE["street"]
    assert greenery.planting(key, None, [], [], False) == (greenery.STREET_TREES_FROM + j4, street)
    # On the site of a house razed in 1866, or in the old lane beside it.
    assert greenery.planting(key, None, [1866], [], False) == (1867 + j3, greenery.RULE["house"])
    assert greenery.planting(key, None, [], [1862, 1866], False) == (1867 + j3, greenery.RULE["old-street"])
    # On today's parvis: not before it was enlarged, even on ground open in 1836.
    assert greenery.planting(key, None, [], [], True) == (greenery.PARVIS_FROM + j4, greenery.RULE["parvis"])
    # The latest year wins: a house of the old Hôtel-Dieu standing until 1878 on the parvis.
    assert greenery.planting(key, None, [1878], [], True)[0] == 1879 + j3


def test_garden_trees_keep_their_garden_year_beside_old_houses():
    key = "tree"
    j4 = greenery.jitter(key, 4)
    # A cloister garden is ringed by houses: they do not delay its trees.
    assert greenery.planting(key, 1700, [], [1860], True) == (1700 + j4, greenery.RULE["garden"])


def test_planting_rules_follow_the_streets_and_clearances():
    from rpr.sources import clearances, streets

    assert greenery.OLD_STREET_REACH_M == streets.GUTTER_WIDTHS[1] / 2
    assert greenery.PARVIS_FROM == next(c["until"] for c in clearances.CLEARANCES if c["id"] == "parvis") == 1874
    assert [r["id"] for r in greenery.RULES] == list(greenery.RULE)
    assert all(r["note"] for r in greenery.RULES)
