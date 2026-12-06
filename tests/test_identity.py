from pulse_desktop.identity import CalibrationStep, HandIdentityCalibrator, HandIdentityTracker
from pulse_desktop.models import Hand, HandObservation, Landmark


def observation(label: str, x: float) -> HandObservation:
    points = tuple(Landmark(x, 0.5) for _ in range(21))
    return HandObservation(label, points, (x, 0.5), 1.0)


def test_calibration_maps_model_labels_to_physical_hands() -> None:
    calibrator = HandIdentityCalibrator()

    calibrator.observe([observation("Right", 0.25)])
    status = calibrator.observe([observation("Left", 0.75)])
    done = calibrator.observe([observation("Right", 0.25), observation("Left", 0.75)])

    assert status.step is CalibrationStep.BOTH
    assert done.complete
    assert calibrator.mapping == {"right": Hand.RIGHT, "left": Hand.LEFT}


def test_crossing_hands_keep_identity_from_model_label() -> None:
    tracker = HandIdentityTracker()
    tracker.set_mapping({"right": Hand.RIGHT, "left": Hand.LEFT})

    first = tracker.resolve([observation("Right", 0.25), observation("Left", 0.75)])
    crossed = tracker.resolve([observation("Right", 0.75), observation("Left", 0.25)])

    assert first[Hand.RIGHT].model_label == "Right"
    assert crossed[Hand.RIGHT].model_label == "Right"
