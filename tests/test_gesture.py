from pulse_desktop.gesture import GestureStabilizer, classify_landmarks
from pulse_desktop.models import Gesture, Hand, Landmark


def landmarks_for(tips: dict[int, tuple[float, float]]) -> tuple[Landmark, ...]:
    points = [Landmark(0.5, 0.7) for _ in range(21)]
    points[0] = Landmark(0.5, 0.8)
    points[5] = Landmark(0.4, 0.55)
    points[9] = Landmark(0.5, 0.5)
    points[13] = Landmark(0.6, 0.55)
    points[17] = Landmark(0.7, 0.6)
    for index, (x, y) in tips.items():
        points[index] = Landmark(x, y)
    return tuple(points)


def test_classify_three_supported_poses() -> None:
    assert classify_landmarks(landmarks_for({8: (0.52, 0.58), 12: (0.53, 0.58), 16: (0.54, 0.58), 20: (0.55, 0.58)})) is Gesture.FIST
    assert classify_landmarks(landmarks_for({8: (0.38, 0.05), 12: (0.48, 0.02), 16: (0.60, 0.04), 20: (0.72, 0.10)})) is Gesture.PALM
    assert classify_landmarks(landmarks_for({8: (0.38, 0.05), 12: (0.53, 0.58), 16: (0.54, 0.58), 20: (0.55, 0.58)})) is Gesture.POINT


def test_stabilizer_does_not_repeat_held_pose_or_rearm_on_brief_dropout() -> None:
    stabilizer = GestureStabilizer(stability_seconds=0.1, dropout_seconds=0.2)

    assert stabilizer.update(Hand.LEFT, Gesture.FIST, 0.0) is None
    assert stabilizer.update(Hand.LEFT, Gesture.FIST, 0.11) is not None
    assert stabilizer.update(Hand.LEFT, Gesture.FIST, 0.25) is None
    assert stabilizer.update(Hand.LEFT, Gesture.UNKNOWN, 0.30) is None
    assert stabilizer.update(Hand.LEFT, Gesture.FIST, 0.35) is None


def test_stabilizer_release_allows_same_gesture_to_repeat() -> None:
    stabilizer = GestureStabilizer(stability_seconds=0.1, dropout_seconds=0.1)

    stabilizer.update(Hand.RIGHT, Gesture.FIST, 0.0)
    first = stabilizer.update(Hand.RIGHT, Gesture.FIST, 0.11)
    stabilizer.update(Hand.RIGHT, Gesture.UNKNOWN, 0.30)
    stabilizer.update(Hand.RIGHT, Gesture.UNKNOWN, 0.42)
    stabilizer.update(Hand.RIGHT, Gesture.FIST, 0.50)
    second = stabilizer.update(Hand.RIGHT, Gesture.FIST, 0.61)

    assert first is not None
    assert second is not None
