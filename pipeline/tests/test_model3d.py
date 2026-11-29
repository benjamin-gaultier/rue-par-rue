from rpr.sources import model3d


def test_estimated_heights_are_stable_and_in_range():
    a = model3d.estimated_height("vasserot:123")
    assert a == model3d.estimated_height("vasserot:123")
    lo, hi = model3d.EST_HEIGHT
    heights = [model3d.estimated_height(f"k{i}") for i in range(200)]
    assert all(lo <= h <= hi for h in heights)
    assert len(set(heights)) > 50  # varied, not a flat block


def test_period_classes():
    assert model3d.STANDING_IN_1836 == {1, 2}
    assert model3d.PERIOD_FROM[3] == 1851
    assert model3d.APUR_PERIODS[1] == "before 1800"


def test_open_spaces_are_not_extruded():
    assert model3d.is_open_space({"CODE_FIAB": "2P", "NOM_CODE2": "Parvis Notre Dame", "NUM_ILOT": ""})
    assert model3d.is_open_space({"CODE_FIAB": "2M", "NOM_CODE2": "Marché aux Fleurs", "NUM_ILOT": ""})
    assert not model3d.is_open_space({"CODE_FIAB": "", "NOM_CODE2": "Administration des Hospices", "NUM_ILOT": "36"})
    assert not model3d.is_open_space({"CODE_FIAB": "", "NOM_CODE2": "", "NUM_ILOT": "12"})


def test_fix_text():
    assert model3d.fix_text("H\u00c3\u00b4tel de Ville") == "Hôtel de Ville"
    assert model3d.fix_text("Cite") == "Cite"


def test_big_parcels_split_into_house_lots():
    import pytest

    geometry = pytest.importorskip("shapely.geometry")
    parcel = geometry.box(0, 0, 36, 18)  # about 4 x 2 lots of 9 m
    lots = model3d.split_houses(parcel)
    assert 6 <= len(lots) <= 10
    assert all(lot.area >= 8 for lot in lots)
    # Lots are inset a little from each other but cover nearly the whole parcel.
    assert 0.9 * parcel.area < sum(lot.area for lot in lots) <= parcel.area
    small = geometry.box(0, 0, 10, 12)
    assert model3d.split_houses(small) == [small]


def test_courtyard_parcels_split_into_lots_around_the_court():
    import pytest

    geometry = pytest.importorskip("shapely.geometry")
    ring = geometry.box(0, 0, 30, 30).difference(geometry.box(9, 9, 21, 21))
    lots = model3d.split_houses(ring)
    assert len(lots) >= 6
    assert not any(lot.intersects(geometry.box(10, 10, 20, 20)) for lot in lots)


def test_atlas_gives_the_built_part_of_a_parcel():
    import pytest

    geometry = pytest.importorskip("shapely.geometry")
    parcel = geometry.box(0, 0, 10, 20)
    house, yard = geometry.box(0, 0, 10, 12), geometry.box(0, 12, 10, 20)
    # A neighbour's house touches the parcel's side: it adds nothing.
    neighbour = geometry.box(10, 0, 20, 20)
    built = model3d.atlas_footprint(parcel, [house, neighbour], [yard])
    assert built.equals(house)


def test_atlas_keeps_two_buildings_and_drops_slivers():
    import pytest

    geometry = pytest.importorskip("shapely.geometry")
    parcel = geometry.box(0, 0, 10, 30)
    front, back = geometry.box(0, 0, 10, 10), geometry.box(0, 20, 10, 30)
    yard = geometry.box(0, 10, 10, 20).difference(geometry.box(4, 14, 5, 15))
    sliver = geometry.box(4, 14, 5, 15)  # 1 m2 of wash inside the yard
    built = model3d.atlas_footprint(parcel, [front, back, sliver], [yard])
    assert built.geom_type == "MultiPolygon" and len(built.geoms) == 2
    assert built.area == front.area + back.area


def test_atlas_says_nothing_or_all_yard():
    import pytest

    geometry = pytest.importorskip("shapely.geometry")
    parcel = geometry.box(0, 0, 10, 20)
    # Half the parcel is not drawn in the atlas: fall back on the parcel.
    assert model3d.atlas_footprint(parcel, [geometry.box(0, 0, 10, 10)], []) is None
    assert model3d.atlas_footprint(parcel, [], []) is None
    # Drawn as a yard all over: covered, and nothing built.
    all_yard = model3d.atlas_footprint(parcel, [], [parcel])
    assert all_yard is not None and all_yard.is_empty


def test_a_sheet_found_by_its_1836_address_comes_before_a_later_one(tmp_path, monkeypatch):
    import json

    from rpr.sources import model3d
    from rpr.sources.vasserot_plans import MATCH_ADDRESS, MATCH_LATER

    def feature(plan, match, iou, size):
        ring = [[0, 0], [size, 0], [size, size], [0, size], [0, 0]]
        return {
            "type": "Feature",
            "properties": {"parcel": "PA1", "plan": plan, "address": plan, "url": "", "iou": iou, "match": match},
            "geometry": {"type": "Polygon", "coordinates": [ring]},
        }

    path = tmp_path / "traced.geojson"
    path.write_text(json.dumps({"type": "FeatureCollection", "features": [
        feature("later", MATCH_LATER, 0.9, 20),
        feature("own", MATCH_ADDRESS, 0.75, 10),
    ]}), encoding="utf-8")
    monkeypatch.setattr(model3d, "area_file", lambda area, kind: path)
    traced = model3d.load_traced("cite", lambda x, y, z=None: (x, y))
    assert traced["PA1"]["address"] == "own"


def test_atlas_parts_keep_touching_buildings_apart():
    import pytest

    geometry = pytest.importorskip("shapely.geometry")
    parcel = geometry.box(0, 0, 20, 10)
    left, right = geometry.box(0, 0, 10, 10), geometry.box(10, 0, 20, 10)
    parts = model3d.atlas_parts(parcel, [left, right], [])
    assert len(parts) == 2 and sum(p.area for p in parts) == parcel.area
    # The one-geometry view still merges them, as the footprint.
    assert model3d.atlas_footprint(parcel, [left, right], []).area == parcel.area


def test_house_lots_follow_the_atlas_first():
    import pytest

    geometry = pytest.importorskip("shapely.geometry")
    footprint = geometry.box(0, 0, 30, 10)
    parts = [geometry.box(0, 0, 12, 10), geometry.box(12, 0, 30, 10)]
    lots, how = model3d.house_lots(footprint, parts, [])
    assert how == model3d.LOTS_ATLAS and len(lots) == 2
    assert sorted(round(lot.area) for lot in lots) == [116, 174]  # 12 x 10 and 18 x 10 m, inset 10 cm


def test_house_lots_cut_between_doors_on_one_street():
    import pytest

    geometry = pytest.importorskip("shapely.geometry")
    footprint = geometry.box(0, 0, 30, 12)  # street along y = 0
    doors = [("rue de la calandre", geometry.Point(x, 0)) for x in (4, 14, 25)]
    lots, how = model3d.house_lots(footprint, None, doors)
    assert how == model3d.LOTS_DOORS and len(lots) == 3
    # Cuts fall halfway between doors: at x = 9 and x = 19.5.
    starts = sorted(round(lot.bounds[0], 1) for lot in lots)
    assert starts == [0.1, 9.1, 19.6]  # each lot inset 10 cm


def test_doors_on_two_streets_are_one_corner_house():
    import pytest

    geometry = pytest.importorskip("shapely.geometry")
    footprint = geometry.box(0, 0, 18, 12)
    doors = [("rue a", geometry.Point(5, 0)), ("rue b", geometry.Point(0, 6)), ("rue a", geometry.Point(5.5, 0))]
    assert model3d.street_doors(doors) == [doors[0][1]]  # 12 and 12 bis together are one door
    lots, how = model3d.house_lots(footprint, None, doors)
    assert how == model3d.LOTS_ONE_DOOR and lots == [footprint]


def test_house_lots_fall_back_on_the_rule():
    import pytest

    geometry = pytest.importorskip("shapely.geometry")
    big = geometry.box(0, 0, 36, 18)
    lots, how = model3d.house_lots(big, None, [])
    assert how == model3d.LOTS_RULE and len(lots) > 2
    # One number on a footprint longer than any traced house: still the rule.
    long = geometry.box(0, 0, 80, 10)
    lots, how = model3d.house_lots(long, None, [("quai", geometry.Point(40, 0))])
    assert how == model3d.LOTS_RULE
    small = geometry.box(0, 0, 10, 12)
    assert model3d.house_lots(small, None, []) == ([small], None)
