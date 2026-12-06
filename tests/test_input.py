from pulse_desktop.input import KeyboardInput
from pulse_desktop.models import Gesture, Hand


def test_keyboard_repeat_requires_release() -> None:
    keyboard = KeyboardInput()

    first = keyboard.key_down("a", 1.0)
    repeated = keyboard.key_down("a", 1.1, repeat=True)
    held = keyboard.key_down("a", 1.2)
    keyboard.key_up("a")
    second = keyboard.key_down("a", 1.3)

    assert (first.hand, first.gesture) == (Hand.LEFT, Gesture.FIST)
    assert repeated is None
    assert held is None
    assert second is not None
