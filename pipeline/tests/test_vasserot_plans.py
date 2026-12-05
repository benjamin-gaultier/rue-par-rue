import math

import pytest

from shapely.affinity import rotate, scale, translate
from shapely.geometry import Polygon

from rpr.sources import vasserot_plans as vp


def test_plan_street_parsing():
    assert vp.plan_street("Paris - Marmousets (rue des) n°17") == ("rue des marmousets", "17")
    assert vp.plan_street("Paris - Dauphine (place) n°16") == ("place dauphine", "16")
    assert vp.plan_street("Paris - Barillerie (rue de la) n°24 bis") == ("rue de la barillerie", "24")
    assert vp.address_key("Rue des Marmousets", "17") == vp.address_key("rue des marmousets", "17")


def test_registration_recovers_rotation_scale_and_position():
    # An L-shaped plot, as a sheet might draw it in pixels (y down).
    sheet = Polygon([(0, 0), (300, 0), (300, 120), (120, 120), (120, 400), (0, 400)])
    # The same plot on the ground: mirrored into y-up, 0.05 m per pixel, turned 37°, moved.
    ground = translate(rotate(scale(vp.to_math(sheet), 0.05, 0.05, origin=(0, 0)), 37, origin=(0, 0)), 652100, 6862300)
    fit = vp.register(sheet, ground)
    assert fit.iou > 0.97
    assert math.isclose(fit.scale, 0.05, rel_tol=0.01)
    assert abs(((fit.angle - 37) + 180) % 360 - 180) < 1
    placed = vp.place(vp.to_math(sheet), fit)
    assert placed.symmetric_difference(ground).area / ground.area < 0.05


def test_registration_rejects_unrelated_shapes():
    sheet = Polygon([(0, 0), (100, 0), (100, 400), (0, 400)])  # long and thin
    ground = Polygon([(0, 0), (20, 0), (20, 20), (0, 20)])  # square
    assert vp.register(sheet, ground).iou < vp.MIN_IOU


def test_plan_numbers_reads_ranges_and_bis():
    assert vp.plan_numbers("Paris - Haut-Moulin-en-la-cité (rue du) n°6 et 8") == ["6", "8"]
    assert vp.plan_numbers("Paris - Sainte-Anne-en-la-Cité (rue) n°9 BIS") == ["9bis"]
    assert vp.plan_numbers("Paris - Arcole (rue d') n°5 bis") == ["5bis"]
    assert vp.plan_numbers("Paris - Barillerie (rue de la) n°12-14") == ["12", "14"]
    assert vp.plan_numbers("Paris - Dauphine (place)") == []


def test_resolve_street_strips_the_index_qualifier_and_spelling():
    known = {"rue sainte anne", "rue de harlay", "rue des deux hermites", "rue du haut moulin"}
    assert vp.resolve_street("rue sainte anne en la cite", known) == ("rue sainte anne", vp.MATCH_QUALIFIER)
    assert vp.resolve_street("rue de harlay au palais", known) == ("rue de harlay", vp.MATCH_QUALIFIER)
    assert vp.resolve_street("rue des deux ermites", known) == ("rue des deux hermites", vp.MATCH_SPELLING)
    assert vp.resolve_street("rue de harlay", known) == ("rue de harlay", vp.MATCH_ADDRESS)
    assert vp.resolve_street("rue d arcole", known) == (None, "")


def test_match_parcels_needs_every_number():
    index = {vp.address_key("rue x", "6"): "P6", vp.address_key("rue x", "8"): "P8", vp.address_key("rue x", "9"): "P9"}
    assert vp.match_parcels("rue x", ["6", "8"], index) == ["P6", "P8"]
    assert vp.match_parcels("rue x", ["6", "10"], index) is None
    assert vp.match_parcels("rue x", ["9bis"], index) == ["P9"]  # no point of its own: the plain number's parcel
    index[vp.address_key("rue x", "9bis")] = "P9b"
    assert vp.match_parcels("rue x", ["9bis"], index) == ["P9b"]


def test_unnamed_points_take_the_name_only_on_the_outline():
    place = Polygon([(0, 0), (100, 0), (50, 60)])
    points = [("2", "A", 50, 0.05), ("4", "B", 75, 30.5), ("28", "C", 50, -9)]
    assert vp.name_unnamed_points(points, place) == {"2": "A", "4": "B"}


def test_streets_named_after_1836_are_not_used():
    assert vp.named_by_1836({"ouverture": "Lettres patentes du 28 mai 1607.", "denomination": None})
    assert not vp.named_by_1836({"ouverture": None, "denomination": "Décision ministérielle du 13 février 1837."})
    assert vp.display_name("Paris - Arcole (rue d') n°5") == "rue d'Arcole"
    assert vp.display_name("Paris - Dauphine (place) n°27") == "place Dauphine"


def _sheet(tmp_path, draw):

    cv2 = pytest.importorskip("cv2")  # [vision] extra; CI installs only [dev,geo]
    import numpy as np

    img = np.full((1000, 700, 3), (200, 222, 228), np.uint8)  # yellowed paper (BGR)
    draw(cv2, img)
    path = tmp_path / "sheet.jpg"
    cv2.imwrite(str(path), img)
    return path


def test_segment_reads_a_sheet_drawn_in_ink_from_its_walls(tmp_path):
    def draw(cv2, img):
        cv2.rectangle(img, (200, 300), (400, 700), (30, 30, 30), 9)  # walls
        cv2.line(img, (200, 500), (400, 500), (30, 30, 30), 9)  # a partition
        cv2.line(img, (280, 700), (320, 700), (200, 222, 228), 11)  # a door in the street wall
        cv2.putText(img, "Rue de la Juiverie", (150, 800), cv2.FONT_HERSHEY_SCRIPT_SIMPLEX, 1, (40, 40, 40), 1)
        cv2.rectangle(img, (0, 0), (699, 25), (150, 140, 235), -1)  # pink strip along the scan's edge

    prop, built, _, walls_only, how = vp.segment(_sheet(tmp_path, draw))
    assert how == vp.SEGMENT_INK and walls_only
    ys, xs = (prop > 0).nonzero()
    assert abs(xs.min() - 196) < 8 and abs(xs.max() - 404) < 8 and abs(ys.min() - 296) < 8 and abs(ys.max() - 704) < 8
    assert (built > 0).sum() == (prop > 0).sum()


def test_segment_closes_an_ink_drawing_whose_side_is_drawn_thin(tmp_path):
    def draw(cv2, img):
        # An L of thick walls; the shop front on the right is a thin double line
        # (rue de Perpignan n°11). The hull of the walls alone cuts a diagonal.
        cv2.line(img, (200, 300), (450, 300), (30, 30, 30), 11)
        cv2.line(img, (200, 300), (200, 700), (30, 30, 30), 11)
        cv2.line(img, (200, 700), (300, 700), (30, 30, 30), 11)
        cv2.line(img, (300, 700), (450, 700), (30, 30, 30), 2)
        cv2.line(img, (450, 300), (450, 700), (30, 30, 30), 2)
        cv2.line(img, (440, 310), (440, 700), (30, 30, 30), 2)
        # A neighbour's wall across a gap stays out.
        cv2.line(img, (600, 300), (600, 700), (30, 30, 30), 11)

    path = _sheet(tmp_path, draw)
    prop, *_ = vp.segment(path)
    assert prop[680, 430] == 0  # the walls alone: their hull cuts the corner
    prop, _, _, _, how = vp.segment(path, thin=True)
    assert how == vp.SEGMENT_INK
    ys, xs = (prop > 0).nonzero()
    assert abs(xs.max() - 451) < 8 and abs(ys.max() - 705) < 8
    # The corner the hull would cut off is inside.
    assert prop[680, 430] > 0
    assert prop[500, 600] == 0


def _lines(segments, shape=(1000, 800)):
    cv2 = pytest.importorskip("cv2")
    np = pytest.importorskip("numpy")
    mask = np.zeros(shape, np.uint8)
    for a, b, width in segments:
        cv2.line(mask, a, b, 255, width)
    return mask


def test_drop_spurs_drops_lines_ruled_past_a_corner_and_keeps_the_walls():
    mask = _lines(
        [
            ((200, 200), (500, 200), 11),
            ((500, 200), (500, 700), 11),
            ((500, 700), (200, 700), 11),
            ((200, 700), (200, 200), 11),
            ((500, 200), (580, 200), 3),  # the street's line ruled on past the corner
            ((200, 450), (120, 450), 3),  # a neighbour's wall line
            ((350, 700), (350, 950), 3),  # a line longer than SPUR_PX stays
        ]
    )
    kept = vp.drop_spurs(mask)
    assert kept[200, 560] == 0 and kept[450, 140] == 0
    assert kept[200, 350] and kept[450, 500] and kept[700, 300] and kept[450, 200]
    assert kept[900, 350]


def test_drawn_hull_leaves_out_the_paper_beside_a_wing_that_steps_in():
    # A house whose lower wing steps in on the right (rue Chanoinesse n°16),
    # open at its street front: the hull cuts a triangle of paper.
    mask = _lines(
        [
            ((200, 100), (600, 100), 11),
            ((600, 100), (600, 400), 11),
            ((600, 400), (400, 400), 11),
            ((400, 400), (400, 900), 11),
            ((400, 900), (330, 900), 11),
            ((200, 900), (200, 100), 11),
            ((200, 900), (260, 900), 11),  # the gateway left open
        ]
    )
    filled = vp.drawn_hull(mask)
    assert filled[700, 520] == 0  # the paper below the wing
    assert filled[600, 300] and filled[250, 500] and filled[890, 300]


def test_drawn_hull_keeps_a_yard_open_on_one_side_and_drops_ruled_lines():
    # Rooms at the top and bottom, a yard between them open on the left
    # (rue Chanoinesse n°12); the street's lines are ruled on past the right corners.
    mask = _lines(
        [
            ((200, 100), (500, 100), 11),
            ((500, 100), (500, 900), 11),
            ((500, 900), (200, 900), 11),
            ((200, 100), (200, 350), 11),
            ((200, 350), (500, 350), 11),
            ((200, 900), (200, 650), 11),
            ((200, 650), (500, 650), 11),
            ((500, 100), (600, 100), 3),
            ((500, 900), (600, 900), 3),
        ]
    )
    filled = vp.drawn_hull(mask)
    assert filled[500, 300]  # the yard
    ys, xs = (filled > 0).nonzero()
    assert xs.max() < 530  # the lines ran on to 600: no strip of paper on the right


def test_segment_reads_whole_a_drawing_whose_walls_windows_break_up(tmp_path):
    def draw(cv2, img):
        # Two strips of rooms (rue de la Pelleterie n°5): the party walls and
        # the middle wall are thick; the back wall is broken by windows drawn
        # as thin lines, so the left strip is a cluster of its own. The street
        # front is a dashed shop front.
        cv2.line(img, (200, 300), (200, 700), (30, 30, 30), 11)
        cv2.line(img, (320, 300), (320, 700), (30, 30, 30), 11)
        cv2.line(img, (450, 300), (450, 700), (30, 30, 30), 13)
        cv2.line(img, (320, 300), (450, 300), (30, 30, 30), 11)
        cv2.line(img, (320, 700), (450, 700), (30, 30, 30), 11)
        cv2.line(img, (320, 500), (450, 500), (30, 30, 30), 11)
        cv2.line(img, (200, 300), (320, 300), (30, 30, 30), 2)  # windows: thin
        cv2.line(img, (200, 306), (320, 306), (30, 30, 30), 2)
        for x in range(200, 320, 16):  # the shop front: dashes
            cv2.line(img, (x, 700), (x + 9, 700), (30, 30, 30), 2)
        cv2.putText(img, "x", (440, 230), cv2.FONT_HERSHEY_SIMPLEX, 1.5, (30, 30, 30), 7)  # a thick mark above

    path = _sheet(tmp_path, draw)
    prop, *_ = vp.segment(path)
    assert prop[500, 260] == 0  # one strip only
    prop, built, _, walls_only, how = vp.segment(path, whole=True)
    assert how == vp.SEGMENT_INK and walls_only
    ys, xs = (prop > 0).nonzero()
    assert abs(xs.min() - 195) < 8 and abs(xs.max() - 456) < 8
    assert abs(ys.min() - 295) < 8 and abs(ys.max() - 705) < 8
    assert prop[500, 260] > 0 and prop[690, 260] > 0  # the left strip, up to its shop front
    assert prop[215, 450] == 0  # the mark stays out


def test_segment_keeps_the_pink_wash_when_the_building_is_washed(tmp_path):
    def draw(cv2, img):
        cv2.rectangle(img, (200, 300), (400, 700), (150, 140, 235), -1)  # washed rooms
        cv2.rectangle(img, (200, 300), (400, 700), (30, 30, 30), 9)
        cv2.rectangle(img, (500, 100), (650, 160), (30, 30, 30), 9)  # an inked box away from the drawing

    *_, how = vp.segment(_sheet(tmp_path, draw))
    assert how == vp.SEGMENT_PINK


def test_segment_ignores_a_washed_fragment_inside_an_ink_drawing(tmp_path):
    def draw(cv2, img):
        cv2.rectangle(img, (150, 250), (500, 750), (30, 30, 30), 9)
        cv2.rectangle(img, (160, 260), (200, 300), (150, 140, 235), -1)  # one washed corner

    *_, how = vp.segment(_sheet(tmp_path, draw))
    assert how == vp.SEGMENT_INK


def test_segment_ignores_a_number_written_in_red_beside_an_ink_drawing(tmp_path):
    def draw(cv2, img):
        cv2.rectangle(img, (200, 300), (400, 700), (30, 30, 30), 9)
        # The corrected house number, in red ink under the drawing (rue de Perpignan n°7).
        cv2.putText(img, "5", (420, 800), cv2.FONT_HERSHEY_SIMPLEX, 2, (60, 40, 200), 8)

    *_, how = vp.segment(_sheet(tmp_path, draw))
    assert how == vp.SEGMENT_INK


def test_segment_reads_a_grey_wash_across_a_white_stair_hall(tmp_path):
    def draw(cv2, img):
        # Two rooms washed grey (rue du Cloître-Notre-Dame, 1851), a white stair hall between.
        cv2.rectangle(img, (200, 300), (400, 470), (160, 160, 160), -1)
        cv2.rectangle(img, (200, 520), (400, 700), (160, 160, 160), -1)
        cv2.rectangle(img, (200, 300), (400, 700), (30, 30, 30), 3)
        # A room washed pink on the same sheet is built too.
        cv2.rectangle(img, (400, 520), (480, 700), (150, 140, 235), -1)

    path = _sheet(tmp_path, draw)
    assert vp.segment(path)[4] != vp.SEGMENT_GREY
    prop, built, _, walls_only, how = vp.segment(path, grey=True)
    assert how == vp.SEGMENT_GREY and not walls_only
    ys, xs = (prop > 0).nonzero()
    assert abs(ys.min() - 300) < 10 and abs(ys.max() - 700) < 10 and abs(xs.max() - 480) < 10
    assert built[400, 300] and built[600, 300] and built[600, 440]


def test_segment_refuses_a_grey_reading_of_walls_alone(tmp_path):
    def draw(cv2, img):
        cv2.rectangle(img, (200, 300), (400, 700), (150, 150, 150), 11)  # grey walls, rooms unwashed

    assert vp.segment(_sheet(tmp_path, draw), grey=True) is None


def test_segment_walled_takes_in_the_white_stair_hall_and_yard(tmp_path):
    def draw(cv2, img):
        # Rooms washed grey (rue du Cloître-Notre-Dame n°4, 1851); to their left
        # a white stair hall and a yard closed by thin walls.
        cv2.rectangle(img, (300, 300), (500, 600), (160, 160, 160), -1)
        cv2.rectangle(img, (300, 300), (500, 600), (30, 30, 30), 7)
        cv2.rectangle(img, (180, 300), (300, 600), (60, 60, 60), 1)
        cv2.line(img, (180, 450), (300, 450), (60, 60, 60), 1)
        # The street's name under the drawing, not touching it.
        cv2.putText(img, "Cloitre", (300, 660), cv2.FONT_HERSHEY_SIMPLEX, 1, (40, 40, 40), 2)

    path = _sheet(tmp_path, draw)
    prop, built, _, walls_only, how = vp.segment(path, grey=True)
    assert prop[450, 240] == 0  # the grey reading leaves the white rooms out
    prop, built, _, walls_only, how = vp.segment(path, grey=True, walled=True)
    assert how == vp.SEGMENT_GREY and not walls_only
    ys, xs = (prop > 0).nonzero()
    assert abs(xs.min() - 180) < 8 and abs(xs.max() - 503) < 8
    assert abs(ys.min() - 297) < 8 and abs(ys.max() - 603) < 8  # the name stays out
    assert prop[380, 240] and prop[520, 240]
    assert built[450, 400] and not built[450, 240]


def test_segment_walled_closes_a_yard_open_through_its_gateway(tmp_path):
    def draw(cv2, img):
        # A U of rooms washed grey around a yard (rue du Cloître-Notre-Dame n°6),
        # the yard open to the street through a gateway 80 px wide.
        for x0, y0, x1, y1 in ((200, 200, 600, 330), (200, 330, 330, 700), (410, 330, 600, 700)):
            cv2.rectangle(img, (x0, y0), (x1, y1), (160, 160, 160), -1)
            cv2.rectangle(img, (x0, y0), (x1, y1), (30, 30, 30), 5)

    prop, *_ = vp.segment(_sheet(tmp_path, draw), grey=True, walled=True)
    assert prop[500, 370] > 0  # the yard is in the property
    assert prop[150, 400] == 0 and prop[750, 400] == 0


def test_segment_walled_refuses_grey_walls_alone(tmp_path):
    def draw(cv2, img):
        cv2.rectangle(img, (200, 300), (400, 700), (150, 150, 150), 11)

    assert vp.segment(_sheet(tmp_path, draw), grey=True, walled=True) is None


def test_stray_mark():
    drawing = (100, 100, 400, 500)
    assert vp.stray_mark((120, 120, 40, 40), drawing)  # a washed corner inside the drawing
    assert not vp.stray_mark((100, 100, 300, 400), drawing)  # the wash fills the drawing
    assert vp.stray_mark((520, 650, 60, 50), drawing)  # a red number beside it
    assert not vp.stray_mark((600, 100, 300, 400), drawing)  # a washed building beside a small inked box


def test_box_share_and_edge():
    assert vp.box_share((0, 0, 10, 10), (0, 0, 20, 20)) == 0.25
    assert vp.box_share((50, 50, 10, 10), (0, 0, 20, 20)) == 0
    assert vp.touches_edge((0, 400, 700, 20), (1000, 700))
    assert not vp.touches_edge((200, 300, 200, 400), (1000, 700))


def test_a_corrected_number_keeps_the_number_written_on_the_sheet():
    assert vp.plan_street("Paris - Arcole (rue d') n°22 [en fait : 20]") == ("rue d arcole", "22")
    assert vp.plan_numbers("Paris - Chanoinesse (rue) n°20 [en fait 24]") == ["20"]
    assert vp.plan_numbers("Paris - Cloître-Notre-Dame (rue du) n°24 [en fait : 24 et 26]") == ["24"]
    assert vp.plan_numbers("Paris - Marmousets (rue des) n°18 bis [en fait : 22]") == ["18bis"]
    # Brackets that are not a correction are part of the number.
    assert vp.plan_numbers("Paris - Orfèvres (quai des) n°4 [BIS]") == ["4bis"]
    assert vp.plan_street("Paris - Cité (quai de la) n°sans numéro : au bord du quai, plan de 4 bateaux") is None


def test_second_addresses_need_a_number_and_skip_corrections():
    detail = "division ou quartier : Cité ; et 3 rue des Deux-Ermites ; actuellement rue de Lutèce ; propriétaire : Aune"
    assert vp.second_addresses(detail) == [("rue des deux ermites", ["3"])]
    assert vp.second_addresses("quartier : Cité ; et 2 rue Chanoinesse [Fournel propriétaire] ; et quai de la Cité") == [
        ("rue chanoinesse", ["2"])
    ]
    assert vp.second_addresses("quartier : Cité ; et 4 et 6 rue de Glatigny") == [("rue de glatigny", ["4", "6"])]
    assert vp.second_addresses("quartier : Cité ; en fait : 13 quai Napoléon ; et rue Basse-des-Ursins") == []
    assert vp.second_addresses("quartier : Palais de Justice ; et 22, rue de la Barillerie") == [("rue de la barillerie", ["22"])]


def test_sheet_size_and_scale_bar():
    assert vp.sheet_long_cm("35,7 x 22 cm") == 35.7
    assert vp.sheet_long_cm("19 x 32 cm") == 32
    assert vp.sheet_long_cm("") is None
    assert round(vp.sheet_scale("14.8 cm / 30 m")) == 203
    assert vp.sheet_scale("10 cm / 20 m") == 200
    assert vp.sheet_scale("sans échelle") == 200
    assert vp.sheet_scale("incomplète") == 200


def test_a_fit_at_the_wrong_scale_is_refused():
    # A 30 cm sheet at 1:200 covers 60 m.
    assert vp.scale_holds(vp.fitted_scale(63, 30.0), 200)
    # Rue du Milieu-des-Ursins n°4: fitted so that a 37.4 cm sheet would cover 351 m.
    assert not vp.scale_holds(vp.fitted_scale(351, 37.4), vp.sheet_scale("14.8 cm / 30 m"))
    assert not vp.scale_holds(vp.fitted_scale(38, 32.1), 200)
    # A sheet drawn at 1:400 may cover twice the ground.
    assert vp.scale_holds(vp.fitted_scale(120, 30.0), vp.sheet_scale("7.4 cm / 30 m"))
    # No paper size in the index: nothing to check against.
    assert vp.scale_holds(vp.fitted_scale(351, None), 200)


def _ground(sheet, angle=0.0):
    """A sheet outline (pixels, y down) as it lies on the ground: 0.05 m per pixel, turned, moved."""
    return translate(rotate(scale(vp.to_math(sheet), 0.05, 0.05, origin=(0, 0)), angle, origin=(0, 0)), 652100, 6862300)


def test_turn_between_measures_walls_against_the_parcels_sides():
    plot = Polygon([(0, 0), (20, 0), (20, 12), (0, 12)])
    assert vp.turn_between(plot, plot) == 0
    assert abs(vp.turn_between(rotate(plot, 10, origin="centroid"), plot) - 10) < 0.2
    # Walls are compared with the side they run along, so a square turned 45° is 45° off, not 0.
    square = Polygon([(0, 0), (15, 0), (15, 15), (0, 15)])
    assert abs(vp.turn_between(rotate(square, 45, origin="centroid"), square) - 45) < 0.2
    # Steps in a wall shorter than a room are not sides.
    stepped = Polygon([(0, 0), (20, 0), (20, 12), (11, 12), (11, 12.4), (10, 12.4), (10, 12), (0, 12)])
    assert vp.turn_between(stepped, plot) == 0
    # Nothing long enough to compare.
    assert vp.turn_between(Polygon([(0, 0), (1, 0), (1, 1), (0, 1)]), plot) is None


def test_straighten_keeps_a_fit_whose_walls_follow_the_parcel():
    sheet = Polygon([(0, 0), (300, 0), (300, 120), (120, 120), (120, 400), (0, 400)])
    ground = _ground(sheet, 37)
    fit = vp.register(sheet, ground)
    kept = vp.straighten(sheet, ground, fit)
    assert kept.angle == fit.angle and kept.turned_back == 0
    assert kept.turn < 1


def test_straighten_turns_back_a_fit_that_overlaps_best_askew():
    # A fit handed over 11° off a parcel it matches is turned back onto it.
    sheet = Polygon([(0, 0), (400, 0), (400, 300), (0, 300)])
    ground = _ground(sheet)
    askew = vp.Fit(scale=0.05, angle=11.0, dx=0, dy=0, iou=0.8)
    back = vp.straighten(sheet, ground, askew)
    assert back is not None
    assert abs(back.turned_back + 11) <= 3 and back.turn <= vp.GOOD_TURN
    assert back.iou > 0.9
    placed = vp.place(vp.to_math(sheet), back)
    assert placed.symmetric_difference(ground).area / ground.area < 0.15


def test_straighten_rejects_a_drawing_that_only_fits_askew():
    # A rectangle fits a square of the same area best along its diagonal, as
    # rue des Marmousets n°17 did: turned straight, it no longer overlaps enough.
    sheet = Polygon([(0, 0), (480, 0), (480, 300), (0, 300)])
    side = math.sqrt(480 * 300) * 0.05
    ground = Polygon([(0, 0), (side, 0), (side, side), (0, side)])
    fit = vp.register(sheet, ground)
    assert fit.iou < vp.MIN_IOU or vp.straighten(sheet, ground, fit) is None
    turned = vp.Fit(scale=0.05, angle=30.0, dx=0, dy=0, iou=0.73)
    assert vp.straighten(sheet, ground, turned) is None


def test_sheet_metres_per_pixel():
    # A 32 cm sheet at 1:200 covers 64 m; scanned 2,000 px long, a pixel is 3.2 cm.
    assert vp.sheet_m_per_px(32.0, 200, 2000) == 0.032
    assert vp.sheet_m_per_px(None, 200, 2000) is None


def test_fit_inside_places_a_drawing_that_leaves_its_yard_out():
    pytest.importorskip("cv2")  # [vision] extra; CI installs only [dev,geo]
    # An L-shaped house drawn without the yard that closes its parcel into a rectangle.
    house = Polygon([(0, 0), (300, 0), (300, 280), (120, 280), (120, 400), (0, 400)])
    yard = Polygon([(120, 280), (300, 280), (300, 400), (120, 400)])
    parcel = _ground(house.union(yard), 37)
    # Turned half round, the yard at the other corner, it fits as well: alone, there is no telling.
    assert vp.fit_inside(house, parcel, 0.05) is None
    # The block atlas's built part of the parcel tells which way round it goes.
    fit = vp.fit_inside(house, parcel, 0.05, atlas_built=_ground(house, 37).buffer(-0.3))
    assert fit is not None and vp.inside_holds(fit) and fit.ways == 2
    assert abs(fit.scale - 0.05) < 0.003
    assert fit.inside > 0.97 and abs(fit.covered - house.area / (house.area + yard.area)) < 0.03
    assert fit.turn < 1
    placed = vp.place(vp.to_math(house), fit)
    assert placed.symmetric_difference(_ground(house, 37)).area / placed.area < 0.1


def test_front_off_measures_the_way_a_drawings_bottom_faces():
    from shapely.geometry import Point

    centre = Point(0, 0)
    # Unturned, the bottom of the sheet faces south.
    assert vp.front_off(0, centre, Point(0, -10)) == 0
    assert vp.front_off(0, centre, Point(0, 10)) == 180
    # Turned 90° anticlockwise, the bottom faces east.
    assert abs(vp.front_off(90, centre, Point(10, 0))) < 1e-9
    assert abs(vp.front_off(90, centre, Point(0, -10)) - 90) < 1e-9
    # A point at the centre says nothing.
    assert vp.front_off(0, centre, Point(0.5, 0)) is None


def test_fit_inside_takes_the_way_round_from_the_address_point():
    pytest.importorskip("cv2")  # [vision] extra; CI installs only [dev,geo]
    from shapely.geometry import Point

    # The L-shaped house of the test above, its yard left out; the atlas marks the whole parcel built.
    house = Polygon([(0, 0), (300, 0), (300, 280), (120, 280), (120, 400), (0, 400)])
    yard = Polygon([(120, 280), (300, 280), (300, 400), (120, 400)])
    parcel = _ground(house.union(yard), 37)
    atlas = parcel.buffer(-0.01)
    assert vp.fit_inside(house, parcel, 0.05, atlas_built=atlas) is None
    # The street runs along the bottom of the sheet: the address point stands there.
    street = _ground(Point(150, 420), 37)
    fit = vp.fit_inside(house, parcel, 0.05, atlas_built=atlas, front_at=street)
    assert fit is not None and fit.ways == 2 and fit.way_by == "address"
    placed = vp.place(vp.to_math(house), fit)
    assert placed.symmetric_difference(_ground(house, 37)).area / placed.area < 0.1
    # A point at the back turns it half round, yard onto the street.
    back = vp.fit_inside(house, parcel, 0.05, atlas_built=atlas, front_at=_ground(Point(150, -20), 37))
    assert back is not None and abs((back.angle - fit.angle) % 360 - 180) < 10
    # A point on the side faces neither way.
    assert vp.fit_inside(house, parcel, 0.05, atlas_built=atlas, front_at=_ground(Point(-20, 200), 37)) is None


def test_half_turn_brings_the_street_front_onto_the_street():
    from shapely.geometry import Point

    # A deep, narrow house with a yard at the back (top of the sheet), on a
    # rectangular parcel: it overlaps the parcel as well either way round.
    house = Polygon([(0, 0), (200, 0), (200, 120), (120, 120), (120, 160), (200, 160), (200, 400), (0, 400)])
    parcel = _ground(Polygon([(0, 0), (200, 0), (200, 400), (0, 400)]), 37)
    street = _ground(Point(100, 430), 37)  # the address point, under the drawing
    s = vp.register(house, parcel).scale

    def at(angle):  # the house at `angle`, centred on the parcel
        c = rotate(scale(vp.to_math(house), s, s, origin=(0, 0)), angle, origin=(0, 0)).centroid
        return vp.Fit(scale=s, angle=angle, dx=parcel.centroid.x - c.x, dy=parcel.centroid.y - c.y, iou=0.9)

    right = at(37.0)
    # The fit turned half round, its front on the yard.
    wrong = vp.straighten(house, parcel, at(217.0))
    assert vp.front_off(wrong.angle, vp.place(vp.to_math(house), wrong).centroid, street) > 170
    turned = vp.half_turn(house, parcel, wrong, street)
    assert turned is not None and abs(((turned.angle - right.angle) + 180) % 360 - 180) < 1
    assert turned.iou >= wrong.iou - vp.HALF_TURN_TIE
    # A fit that already faces its point is left as it is.
    assert vp.half_turn(house, parcel, turned, street) is None
    # So is one whose point stands on its side: it may be a corner house.
    assert vp.half_turn(house, parcel, wrong, _ground(Point(-30, 200), 37)) is None
    assert vp.half_turn(house, parcel, wrong, None) is None


def test_corner_turn_puts_both_streets_of_a_corner_house_on_their_sides():
    from shapely.geometry import Point

    # A square house with a yard notch at the back right, on a square parcel at
    # a corner: it overlaps the parcel almost as well at every quarter turn.
    house = Polygon([(0, 0), (300, 0), (300, 230), (230, 230), (230, 300), (0, 300)])
    parcel = _ground(Polygon([(0, 0), (300, 0), (300, 300), (0, 300)]), 37)
    s = vp.register(house, parcel).scale
    # The sheet writes one street under the drawing and the other on its right.
    under, right = _ground(Point(150, 330), 37), _ground(Point(330, 150), 37)
    streets = {"rue a": under, "rue b": right}

    def at(angle):
        c = rotate(scale(vp.to_math(house), s, s, origin=(0, 0)), angle, origin=(0, 0)).centroid
        return vp.straighten(house, parcel, vp.Fit(scale=s, angle=angle, dx=parcel.centroid.x - c.x, dy=parcel.centroid.y - c.y, iou=0.9))

    good = at(37.0)
    # Turned half round, its bottom faces neither street: turned back.
    turned = vp.corner_turn(house, parcel, at(217.0), streets)
    assert turned is not None and abs(((turned.angle - good.angle) + 180) % 360 - 180) < 2
    # A quarter turn too.
    turned = vp.corner_turn(house, parcel, at(-53.0), streets)
    assert turned is not None and abs(((turned.angle - good.angle) + 180) % 360 - 180) < 2
    # A fit whose bottom faces a street is left as it is, even the wrong one.
    assert vp.corner_turn(house, parcel, good, streets) is None
    assert vp.corner_turn(house, parcel, at(127.0), streets) is None
    # A house on one street is left to `half_turn`.
    assert vp.corner_turn(house, parcel, at(217.0), {"rue a": under}) is None
    # Two streets facing each other (a house through the block) make no corner.
    back = _ground(Point(150, -30), 37)
    assert vp.corner_turn(house, parcel, at(-53.0), {"rue a": under, "rue c": back}) is None


def test_label_turn_brings_the_written_side_onto_the_street():
    from shapely.geometry import Point

    # A square house with a yard notch at the back right, on a square parcel:
    # it overlaps the parcel almost as well at every quarter turn.
    house = Polygon([(0, 0), (300, 0), (300, 230), (230, 230), (230, 300), (0, 300)])
    parcel = _ground(Polygon([(0, 0), (300, 0), (300, 300), (0, 300)]), 37)
    s = vp.register(house, parcel).scale

    def at(angle):
        c = rotate(scale(vp.to_math(house), s, s, origin=(0, 0)), angle, origin=(0, 0)).centroid
        return vp.straighten(house, parcel, vp.Fit(scale=s, angle=angle, dx=parcel.centroid.x - c.x, dy=parcel.centroid.y - c.y, iou=0.9))

    def same(a, b):
        return abs(((a.angle - b.angle) + 180) % 360 - 180) < 2

    good = at(37.0)
    under, right, top = _ground(Point(150, 330), 37), _ground(Point(330, 150), 37), _ground(Point(150, -30), 37)
    # The street under the drawing: a quarter turn off is turned back.
    turned = vp.label_turn(house, parcel, at(-53.0), under, "bottom")
    assert turned is not None and same(turned, good)
    # The street on the right of the drawing, or above it.
    turned = vp.label_turn(house, parcel, at(127.0), right, "right")
    assert turned is not None and same(turned, good)
    turned = vp.label_turn(house, parcel, at(217.0), top, "top")
    assert turned is not None and same(turned, good)
    # A fit whose written side faces its point is left as it is, even if its
    # bottom does not: that is what tells it from `half_turn`.
    assert vp.label_turn(house, parcel, good, right, "right") is None
    assert vp.label_turn(house, parcel, good, _ground(Point(-30, 150), 37), "left") is None
    # No side read, or no point: nothing to go by.
    assert vp.label_turn(house, parcel, at(-53.0), under, None) is None
    assert vp.label_turn(house, parcel, at(-53.0), None, "bottom") is None


def test_label_turn_keeps_a_fit_that_overlaps_far_better_as_it_is():
    from shapely.geometry import Point

    # A long, narrow house turned a quarter no longer fits its parcel.
    house = Polygon([(0, 0), (100, 0), (100, 400), (0, 400)])
    parcel = _ground(house, 37)
    fit = vp.straighten(house, parcel, vp.register(house, parcel))
    assert vp.label_turn(house, parcel, fit, _ground(Point(130, 200), 37), "bottom") is None


def test_written_sides_name_each_sheet_once():
    plans = [plan for plans in vp.WRITTEN_SIDES.values() for plan in plans.split()]
    assert len(plans) == len(set(plans)) == len(vp.WRITTEN_SIDE)
    assert set(vp.WRITTEN_SIDES) == set(vp.SIDE_ANGLE)


def test_half_turn_keeps_a_fit_that_overlaps_far_better_as_it_is():
    from shapely.geometry import Point

    # A house wider at the back than at the front: turned half round, it no
    # longer fits its parcel, whatever the address point says.
    house = Polygon([(0, 0), (300, 0), (300, 150), (200, 150), (200, 400), (0, 400)])
    parcel = _ground(house, 37)
    fit = vp.straighten(house, parcel, vp.register(house, parcel))
    assert vp.half_turn(house, parcel, fit, _ground(Point(100, -30), 37)) is None


def test_best_shift_brings_a_narrow_drawing_to_the_front():
    pytest.importorskip("cv2")  # [vision] extra; CI installs only [dev,geo]
    from shapely.geometry import Point

    # A house 10 m by 6 m in a parcel 10 m by 9 m: it fits anywhere along the depth.
    plot = Polygon([(0, 0), (10, 0), (10, 9), (0, 9)])
    house = Polygon([(0, 0), (10, 0), (10, 6), (0, 6)])
    img = vp.rasterize(plot, 0, 9, 101, 91, 0.1)
    _, _, dy = vp.best_shift(house, img, 0, 9, 0.1, toward=Point(5, 9.5))
    assert abs(dy - 3) < 0.15  # against the street at the top
    _, _, dy = vp.best_shift(house, img, 0, 9, 0.1, toward=Point(5, -0.5))
    assert abs(dy) < 0.15


def test_fit_inside_refuses_a_drawing_that_does_not_fill_its_parcel():
    pytest.importorskip("cv2")  # [vision] extra; CI installs only [dev,geo]
    # A small square house in a parcel three times its size: it could sit anywhere.
    house = Polygon([(0, 0), (200, 0), (200, 200), (0, 200)])
    parcel = _ground(Polygon([(0, 0), (600, 0), (600, 200), (0, 200)]))
    assert not vp.inside_holds(vp.fit_inside(house, parcel, 0.05))
    # A scale that cannot be right: the best size is at the end of the range tried.
    assert vp.fit_inside(house, _ground(Polygon([(0, 0), (400, 0), (400, 400), (0, 400)])), 0.05) is None
    assert vp.fit_inside(house, parcel, None) is None


def test_fit_at_own_scale_keeps_only_fits_that_hold():
    pytest.importorskip("cv2")  # [vision] extra; CI installs only [dev,geo]
    # An L-shaped house turned 20° on the ground, its yard left out; the block atlas says which way round.
    house = Polygon([(0, 0), (300, 0), (300, 280), (120, 280), (120, 400), (0, 400)])
    parcel = _ground(Polygon([(0, 0), (300, 0), (300, 400), (0, 400)]), 20)
    fit = vp.fit_at_own_scale(house, parcel, 0.05, atlas_built=_ground(house, 20).buffer(-0.3))
    assert fit is not None and abs(fit.scale - 0.05) < 0.003 and fit.turn < 1
    # A house far smaller than its parcel, or one with no scale, is not placed.
    small = Polygon([(0, 0), (100, 0), (100, 100), (0, 100)])
    assert vp.fit_at_own_scale(small, parcel, 0.05) is None
    assert vp.fit_at_own_scale(house, parcel, None) is None


def test_later_addresses_are_read_from_the_old_streets_notes():
    detail = "division ou quartier : Cité ; îlot n°23 ; en fait : 27 rue de la Cité ; propriétaire : Lecler puis Longcosté"
    assert vp.later_addresses(detail) == [("rue de la cite", "27")]
    assert vp.later_addresses("actuellement partie de la rue de la Cité ; et 11 rue Constantine ; propriétaire : Vignes") == [
        ("rue constantine", "11")
    ]
    assert vp.later_addresses("quartier : Cité ; en fait : 28 bis rue Constantine") == [("rue constantine", "28bis")]
    # A note with no number gives nothing.
    assert vp.later_addresses("quartier : Cité ; en fait : rue de la Cité ; propriétaire : Parissot") == []
    assert vp.corrected_numbers("Paris - Constantine (rue de) n°22 [en fait\xa0: 28 bis]") == ["28bis"]
    assert vp.corrected_numbers("Paris - Constantine (rue de) n°20 [en fait 26]") == ["26"]
    assert vp.corrected_numbers("Paris - Constantine (rue de) n°11") == []
    assert vp.sheet_year("1846") == 1846
    assert vp.sheet_year("sans date") is None


def plan(id, adresse, later=(), year=None):
    street, number = vp.plan_street(adresse)
    return vp.Plan(
        id, adresse, "Cité", "", "", "", street, number, tuple(vp.plan_numbers(adresse)),
        corrected=tuple(vp.corrected_numbers(adresse)), later=tuple(later), year=year,
    )


def test_concordance_finds_the_1836_parcel_of_a_sheet_drawn_under_a_later_address():
    old = [
        plan("8110", "Paris - Juiverie (rue de la) n°17", [("rue de la cite", "27")]),
        plan("8150", "Paris - Vieille-Draperie (rue de la) n°14", [("rue constantine", "28bis")]),
        plan("8143", "Paris - Juiverie (rue de la) n°9 et 11", [("rue constantine", "11")]),
        # Two houses claim 8 rue de la Cité: the note is left out.
        plan("8118", "Paris - Lanterne (rue de la) n°14 et 16", [("rue de la cite", "8")]),
        plan("8119", "Paris - Lanterne (rue de la) n°10 et 12", [("rue de la cite", "8")]),
    ]
    index = {
        vp.address_key("rue de la juiverie", "17"): "PA7747",
        vp.address_key("rue de la juiverie", "23"): "PA7745",
        vp.address_key("rue de la juiverie", "9"): "PA7760",
        vp.address_key("rue de la juiverie", "11"): "PA7760",
        vp.address_key("rue de la vieille draperie", "14"): "PA7550",
    }
    known = {k.split("|")[0] for k in index} | {"rue des trois canettes"}
    table = vp.concordance(old + [plan("8378", "Paris - Perpignan (rue de) n°11", [("rue des trois canettes", "4")])], known)
    assert "rue cite|8" not in table
    # A note on a street the cadastre knows is the house's other door, not a later address.
    assert "rue trois canettes|4" not in table
    # The corrected number is the one looked up, not the number written.
    assert vp.concordance_match(plan("8111", "Paris - Cité (rue de la) n°33 [en fait : 27]"), table, index, known) == ["PA7747"]
    assert vp.concordance_match(plan("8148", "Paris - Constantine (rue de) n°22 [en fait : 28 bis]"), table, index, known) == ["PA7550"]
    assert vp.concordance_match(plan("8142", "Paris - Constantine (rue de) n°11"), table, index, known) == ["PA7760"]
    assert vp.concordance_match(plan("8104", "Paris - Cité (rue de la) n°11"), table, index, known) is None


def test_pale_rooms_reads_pale_rooms_and_walls_but_not_a_white_yard(tmp_path):
    import numpy as np

    def draw(cv2, img):
        cv2.rectangle(img, (200, 300), (400, 500), (150, 140, 235), -1)  # a room washed pink
        cv2.rectangle(img, (200, 500), (300, 700), (200, 217, 230), -1)  # a room washed pale (a* 4 above the paper)
        # The yard, (300, 500)-(400, 700), is left white.
        cv2.rectangle(img, (200, 300), (400, 700), (30, 30, 30), 9)
        cv2.line(img, (200, 500), (400, 500), (30, 30, 30), 9)
        cv2.line(img, (300, 500), (300, 700), (30, 30, 30), 9)

    path = _sheet(tmp_path, draw)
    prop = np.zeros((1000, 700), np.uint8)
    prop[296:705, 196:405] = 255
    pink = np.zeros_like(prop)
    pink[305:496, 205:396] = 255  # what `segment` finds: the plainly pink room
    built = vp.pale_rooms(path, prop, pink)
    assert built[400, 300] and built[600, 250]  # both rooms
    assert built[300, 300] and built[600, 200]  # the walls round them
    assert not built[600, 350]  # the yard
    assert not built[200, 300]  # nothing outside the property


def test_ink_rooms_parts_a_walled_area_along_its_walls_and_dotted_lines(tmp_path):
    import numpy as np

    def draw(cv2, img):
        cv2.rectangle(img, (200, 300), (400, 700), (30, 30, 30), 9)
        cv2.line(img, (200, 400), (400, 400), (30, 30, 30), 9)  # the back building
        cv2.line(img, (300, 300), (300, 400), (30, 30, 30), 9)  # two rooms in it
        for x in range(200, 400, 10):  # the yard closed by a dotted line (rue Chanoinesse n°20)
            cv2.line(img, (x, 600), (x + 4, 600), (30, 30, 30), 2)
        cv2.rectangle(img, (390, 690), (395, 695), (30, 30, 30), -1)  # a speck: too small to weigh

    path = _sheet(tmp_path, draw)
    prop = np.zeros((1000, 700), np.uint8)
    prop[296:705, 196:405] = 255
    parts = vp.ink_rooms(path, prop)
    hits = [(p[350, 250] > 0, p[350, 350] > 0, p[500, 300] > 0, p[650, 300] > 0) for p in parts]
    # The two back rooms, the yard and the front room, each a part of its own.
    assert sorted(hits) == sorted([(True, False, False, False), (False, True, False, False), (False, False, True, False), (False, False, False, True)])
    assert all(not p[200, 300] for p in parts)  # nothing outside the walled area


def test_ink_yards_keeps_the_large_parts_the_atlas_marks_as_yards():
    yard = Polygon([(0, 0), (10, 0), (10, 8), (0, 8)])
    room = Polygon([(0, 8), (10, 8), (10, 16), (0, 16)])
    light_well = Polygon([(10, 0), (13, 0), (13, 3), (10, 3)])
    atlas_yards = Polygon([(-1, -1), (14, -1), (14, 9), (-1, 9)])
    # The room overlaps the atlas's yard by 1 m in 8: it stays built.
    assert vp.ink_yards([yard, room, light_well], atlas_yards) == [yard]
    assert vp.ink_yards([yard], None) == []
    assert vp.ink_yards([yard], Polygon()) == []
