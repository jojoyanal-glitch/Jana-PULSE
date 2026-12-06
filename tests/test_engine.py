from pulse_desktop.engine import Note, RhythmEngine
from pulse_desktop.models import GamePhase, Gesture, GestureEvent, Hand, InputSource, Judgment


def event(timestamp: float, hand: Hand, gesture: Gesture) -> GestureEvent:
    return GestureEvent(timestamp, hand, gesture, InputSource.KEYBOARD)


def ready_engine() -> RhythmEngine:
    engine = RhythmEngine(round_seconds=10, seed=7)
    engine.start(0.0)
    engine.phase = GamePhase.PLAYING
    engine.notes = [
        Note(Hand.LEFT, Gesture.FIST, 10.0),
        Note(Hand.RIGHT, Gesture.PALM, 10.0),
    ]
    engine._round_end = 100.0
    return engine


def test_perfect_and_good_can_score_simultaneously() -> None:
    engine = ready_engine()

    assert engine.submit_gesture(event(10.0, Hand.LEFT, Gesture.FIST)) is Judgment.PERFECT
    assert engine.submit_gesture(event(10.16, Hand.RIGHT, Gesture.PALM)) is Judgment.GOOD
    assert engine.score == 160
    assert engine.max_combo == 2


def test_wrong_hand_does_not_resolve_note() -> None:
    engine = ready_engine()

    assert engine.submit_gesture(event(10.0, Hand.RIGHT, Gesture.FIST)) is Judgment.WRONG
    assert not engine.notes[0].resolved


def test_miss_resolves_once_and_resets_combo() -> None:
    engine = ready_engine()
    engine.combo = 3

    engine.update(10.3)
    engine.update(11.0)

    assert engine.misses == 2
    assert engine.combo == 0
    assert all(note.resolved for note in engine.notes)


def test_pause_shifts_unresolved_targets_and_requires_resume_countdown() -> None:
    engine = ready_engine()
    engine.pause(5.0)
    engine.resume(15.0)

    assert engine.phase is GamePhase.COUNTDOWN
    assert engine.notes[0].target_time == 21.0
    engine.update(15.9)
    assert engine.phase is GamePhase.COUNTDOWN


def test_reset_clears_round_state() -> None:
    engine = ready_engine()

    engine.reset()

    assert engine.phase is GamePhase.HOME
    assert engine.notes == []
    assert engine.score == 0
    