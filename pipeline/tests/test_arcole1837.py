import math

import pytest

from rpr.sources import arcole1837

geometry = pytest.importorskip("shapely.geometry")


def across(x: float, y: float) -> float:
    """Distance of a point east of the 1837 west line, in metres."""
    ux, uy = arcole1837.direction()
    wx, wy = arcole1837.WEST_AT_QUAI
    return (x - wx) * uy - (y - wy) * ux


def street_point(along: float, east: float) -> tuple[float, float]:
    """A point `along` metres from the quai corner toward the parvis, `east` metres east of the west line."""
    ux, uy = arcole1837.direction()
    wx, wy = arcole1837.WEST_AT_QUAI
    return wx - along * ux + east * uy, wy - along * uy - east * ux


def house(along: float, east0: float, east1: float, depth: float = 8.0):
    corners = [street_point(along, east0), street_point(along + depth, east0), street_point(along + depth, east1), street_point(along, east1)]
    return geometry.Polygon(corners)


def test_the_street_is_12_m_wide_between_its_two_measured_corners():
    band = arcole1837.band()
    assert across(*arcole1837.WEST_AT_QUAI) == pytest.approx(0, abs=1e-6)
    assert across(*arcole1837.EAST_AT_PARVIS) == pytest.approx(12.0, abs=1e-6)
    assert band.area == pytest.approx(12.0 * 165.0)
    ux, uy = arcole1837.direction()
    assert math.degrees(math.atan2(uy, ux)) == pytest.approx(55.8, abs=0.1)  # runs north-north-east to the quai


def test_a_house_across_the_line_loses_its_front_and_keeps_its_back():
    back = arcole1837.cut("PA1", house(50, 9, 20))
    assert back.area == pytest.approx(8 * 8, rel=1e-6)  # 3 m of its 11 m width was in the street
    assert across(*back.centroid.coords[0]) > 12


def test_houses_off_the_line_or_barely_touching_it_stay_whole():
    assert arcole1837.cut("PA1", house(50, 14, 20)) is None
    assert arcole1837.cut("PA1", house(50, 11.9, 20)) is None  # 0.8 m² in the street
    assert arcole1837.cut("PA1", house(200, 5, 10)) is None  # past the parvis end


def test_the_line_takes_a_house_inside_it_or_one_left_too_thin():
    assert arcole1837.cut("PA1", house(50, 2, 10)).is_empty
    assert arcole1837.cut("PA1", house(50, 8, 13.5)).is_empty  # 1.5 m left


def test_the_three_houses_lazare_lists_keep_their_fronts():
    piece = house(50, 9, 20)
    assert arcole1837.cut("PA7861", piece) is None
    assert arcole1837.crosses_kept("PA7861", piece)
    assert not arcole1837.crosses_kept("PA1", piece)


def test_the_metadata_row_counts_the_houses():
    assert arcole1837.summary(0) == []
    (row,) = arcole1837.summary(20)
    assert row["until"] == 1837 and row["reasoned"] and row["houses"] == 20
