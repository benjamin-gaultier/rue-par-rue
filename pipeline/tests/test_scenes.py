import json
import math

import pytest

from rpr.sources import kahn, scenes


def photo(pid: str, license: str = "CC0-1.0", confidence: float | None = 0.7, crop: str | None = "0.1,0.2,0.9,0.8", hfov=50.0) -> dict:
    source, source_id = pid.split(":")
    p = {"id": pid, "source": source, "source_id": source_id, "license": license}
    if crop is not None:
        p["camera_crop"] = crop
    if hfov is not None:
        p["camera_hfov"] = hfov
    if confidence is not None:
        p["camera_confidence"] = confidence
    return {"properties": p}


def test_crop_needs_a_full_camera():
    assert scenes.crop_of(photo("parismusees:1")["properties"]) == [0.1, 0.2, 0.9, 0.8]
    assert scenes.crop_of(photo("parismusees:1", hfov=None)["properties"]) is None
    assert scenes.crop_of(photo("parismusees:1", crop=None)["properties"]) is None
    assert scenes.crop_of(photo("parismusees:1", crop="0.1,0.2")["properties"]) is None


def test_only_well_placed_photos_cleared_for_reuse_get_a_scene():
    photos = [
        photo("parismusees:1"),
        photo("parismusees:2", confidence=0.3),  # lined up by eye, too loosely
        photo("parismusees:3", confidence=None),
        photo("parismusees:4", crop=None),  # a viewpoint, no camera
        photo("kahn:A 1", license=kahn.LICENSE_CC_BY, confidence=0.5),
        photo("kahn:A 2", license=kahn.LICENSE_NOT_CLEARED),
    ]
    assert [f["properties"]["id"] for f in scenes.chosen(photos)] == ["parismusees:1", "kahn:A 1"]


def test_crop_box_stays_inside_the_image():
    assert scenes.crop_box(1000, 500, [0.1, 0.2, 0.9, 0.8]) == (100, 100, 900, 400)
    assert scenes.crop_box(1000, 500, [-0.1, -0.2, 1.2, 1.1]) == (0, 0, 1000, 500)
    assert scenes.crop_box(1000, 500, [0.5, 0.5, 0.5, 0.5]) == (500, 250, 501, 251)


def test_settings_are_read_by_photo_id(tmp_path):
    f = tmp_path / "scenes.json"
    assert scenes.load_settings(f) == {}
    f.write_text(json.dumps({"about": "x", "photos": {"kahn:A 1": {"covers": [[0, 0.9, 0.1, 1]]}}}), encoding="utf-8")
    assert scenes.load_settings(f) == {"kahn:A 1": {"covers": [[0, 0.9, 0.1, 1]]}}


def test_the_checked_in_settings_are_well_formed():
    for pid, s in scenes.load_settings().items():
        assert ":" in pid
        for box in s.get("covers", []):
            x0, y0, x1, y1 = box
            assert 0 <= x0 < x1 <= 1 and 0 <= y0 < y1 <= 1, (pid, box)


def test_prune_removes_scenes_no_longer_chosen(tmp_path):
    index = {
        "a": {"image": "a.jpg", "mask": "a-mask.png"},
        "b": {"image": "b.jpg", "mask": "b-mask.png", "dress": {"swatches": {"roof": {"image": "b-sw-roof.jpg"}}}},
    }
    for name in ["a.jpg", "a-mask.png", "b.jpg", "b-mask.png", "b-sw-roof.jpg"]:
        (tmp_path / name).write_bytes(b"x")
    assert scenes.prune(index, {"a"}, tmp_path) == ["b"]
    assert list(index) == ["a"]
    assert sorted(p.name for p in tmp_path.iterdir()) == ["a-mask.png", "a.jpg"]


# ------------------------------------------------------------------ dressing


def test_the_checked_in_dressings_are_well_formed():
    for pid, s in scenes.load_settings().items():
        d = s.get("dress")
        if not d:
            continue
        a, b = d["years"]
        assert a < b, pid
        assert 0 <= d["sun"]["bearing"] < 360 and 0 < d["sun"]["height"] < 90, pid
        for name, sw in d["swatches"].items():
            x0, y0, x1, y1 = sw["box"]
            assert 0 <= x0 < x1 <= 1 and 0 <= y0 < y1 <= 1, (pid, name)
            assert "tile_m" in sw or sw["depth_m"] > 0, (pid, name)
        if "mirror" in d:
            m = d["mirror"]
            assert m["along"][0] < 0 < m["along"][1] and m["across"][0] < 0 < m["across"][1], pid


def test_the_sun_and_the_shade_of_a_surface():
    south_high = scenes.sun_vector(180, 90)
    assert south_high == pytest.approx([0, 0, 1], abs=1e-9)
    east_low = scenes.sun_vector(90, 0)
    assert east_low == pytest.approx([1, 0, 0], abs=1e-9)
    wall_east = scenes.facing({"faces": 90, "up": 0})
    assert wall_east == pytest.approx([1, 0, 0], abs=1e-9)
    assert scenes.facing({"up": 1}) == pytest.approx([0, 0, 1], abs=1e-9)
    assert scenes.shade(wall_east, east_low) == pytest.approx(1.0)
    assert scenes.shade(wall_east, [-1, 0, 0]) == pytest.approx(0.42)  # in shade
    assert scenes.focal(90) == pytest.approx(0.5)


def test_a_swatch_tile_repeats_without_seams():
    np = pytest.importorskip("numpy")
    pytest.importorskip("PIL.Image")
    rgb = np.random.default_rng(2).random((20, 30, 3)).astype(np.float32) * 0.2 + 0.5
    tile = scenes.swatch_tile(rgb, (5, 4, 15, 10), once_up=False)
    assert tile.shape == (12, 20, 3)  # mirrored sideways and upside down
    assert np.allclose(tile[:, :10], tile[:, 10:][:, ::-1])
    assert np.allclose(tile[:6], tile[6:][::-1])
    front = scenes.swatch_tile(rgb, (5, 4, 15, 10), once_up=True)
    assert front.shape == (6, 20, 3)  # a house front reads from the street up: not upside down


def test_dress_cuts_swatches_sized_from_their_distance(tmp_path):
    np = pytest.importorskip("numpy")
    Image = pytest.importorskip("PIL.Image")
    rgb = np.full((100, 200, 3), 120, np.uint8)
    rgb[:30] = (180, 190, 210)  # sky
    pic = Image.fromarray(rgb, "RGB")
    mask = np.zeros((100, 200, 3), np.uint8)
    mask[:30, :, 0] = 255
    camera = {"hfov": 90.0, "height": 1.5, "shift": 0.0}
    d = {
        "years": [1909, 1919],
        "sun": {"bearing": 180, "height": 45},
        "mirror": {"through": [2.35, 48.85], "bearing": 115, "along": [-70, 70], "across": [-30, 30], "why": "x"},
        "swatches": {
            "wall": {"box": [0.1, 0.5, 0.2, 0.7], "faces": 180, "up": 0, "depth_m": 100, "once_up": True, "z0": "box"},
            "ground": {"box": [0.3, 0.8, 0.6, 0.9], "up": 1, "tile_m": 12},
        },
    }
    out = scenes.dress(pic, Image.fromarray(mask, "RGB"), camera, d, "p", tmp_path)
    assert out["years"] == [1909, 1919]
    wall = out["swatches"]["wall"]
    # 20 px wide box, mirrored to 40 px; at 100 m with a 90° field of view, 200 px span 200 m: 1 m a pixel.
    assert (wall["tile_w"], wall["tile_h"]) == (40.0, 20.0)
    # The box's bottom edge is 0.2 picture heights below the middle, and the focal length is one picture height:
    # 100 m away, that is 20 m below the eye, 1.5 m up.
    assert wall["z0"] == pytest.approx(1.5 - 20, abs=0.1)
    assert wall["shade"] == pytest.approx(0.42 + 0.58 * math.cos(math.radians(45)), abs=1e-3)  # a south wall under a sun 45° high in the south
    assert out["swatches"]["ground"]["tile_w"] == 12.0
    assert out["haze"] == pytest.approx([180 / 255, 190 / 255, 210 / 255], abs=0.01)
    assert "lawn" not in out  # no leaves in the mask
    assert out["mirror"] == {k: d["mirror"][k] for k in ("through", "bearing", "along", "across")}
    assert sorted(p.name for p in tmp_path.iterdir()) == ["p-sw-ground.jpg", "p-sw-wall.jpg"]
    assert scenes.dress_files({"dress": out}) == ["p-sw-wall.jpg", "p-sw-ground.jpg"]


# ------------------------------------------------------------------ masks (need numpy, not installed in CI)


def street(h=60, w=80):
    """A grey street under a pale, blank sky, with a pale wall that does not reach the top."""
    np = pytest.importorskip("numpy")
    rng = np.random.default_rng(1)
    rgb = np.full((h, w, 3), 0.85, np.float32)  # sky
    rgb[h // 2 :] = 0.4 + 0.1 * rng.random((h - h // 2, w, 1))  # textured houses and street
    # a pale wall, as bright as the sky on average, with the texture of stone (std 0.05 as in Marville's prints)
    rgb[h // 3 :, 50:70] = 0.76 + 0.18 * rng.random((h - h // 3, 20, 1))
    return rgb


def test_sky_is_light_and_smooth_and_touches_the_top():
    np = pytest.importorskip("numpy")
    rgb = street()
    sky = scenes.sky_mask(rgb, colour=False)
    assert sky[:10].all()
    assert not sky[40:].any()
    assert not sky[30:, 52:68].any()  # the pale wall is not sky


def test_a_light_patch_away_from_the_top_is_not_sky():
    np = pytest.importorskip("numpy")
    rgb = np.full((40, 40, 3), 0.3, np.float32)
    rgb[20:30, 10:30] = 0.9
    assert not scenes.sky_mask(rgb, colour=False).any()


def test_colour_sky_must_be_blue_not_warm_stone():
    np = pytest.importorskip("numpy")
    rgb = np.full((40, 40, 3), 0.3, np.float32)
    rgb[:15] = (0.7, 0.74, 0.8)  # blue-grey sky
    rgb[:15, 25:] = (0.82, 0.78, 0.7)  # warm stone of a tower reaching the top
    sky = scenes.sky_mask(rgb, colour=True)
    assert sky[:12, :20].all()
    assert not sky[:, 28:].any()


def test_leaves_are_green_and_shade_on_the_ground_is_not():
    np = pytest.importorskip("numpy")
    rgb = np.full((100, 100, 3), 0.7, np.float32)
    rgb[20:60, 20:60] = (0.30, 0.36, 0.25)  # a tree
    rgb[88:98, 10:90] = (0.20, 0.26, 0.17)  # green shade wholly in the bottom fifth
    leaves = scenes.leaves_mask(rgb)
    assert leaves[25:55, 25:55].all()
    assert not leaves[:15].any()
    assert not leaves[85:].any()


def test_masks_are_scaled_to_the_picture_with_their_shares():
    pytest.importorskip("numpy")
    Image = pytest.importorskip("PIL.Image")
    np = pytest.importorskip("numpy")
    rgb = (street(120, 160) * 255).astype(np.uint8)
    img = Image.fromarray(rgb, "RGB").resize((960, 720))  # larger than the working size
    mask, shares = scenes.masks(img, colour=False, covers=[[0.0, 0.9, 0.25, 1.0]])
    assert mask.size == (960, 720)
    m = np.asarray(mask)
    assert m[5, 5, 0] == 255 and m[700, 600, 0] == 0
    assert m[710, 100, 2] == 255 and m[710, 400, 2] == 0
    assert not m[..., 1].any()  # no leaves in a black-and-white print
    assert 0.3 < shares["sky"] < 0.5
    assert shares["covered"] == pytest.approx(0.025, abs=0.005)
