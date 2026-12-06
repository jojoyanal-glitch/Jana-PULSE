export const GESTURE_META = Object.freeze({
  fist: { label: 'FIST', instruction: 'Make a closed fist', shape: 'circle' },
  open: { label: 'OPEN PALM', instruction: 'Show an open palm', shape: 'square' },
  point: { label: 'POINT UP', instruction: 'Point your index finger up', shape: 'diamond' },
});

export const DIFFICULTIES = Object.freeze({
  easy: { label: 'Easy', travelTime: 2.8, timingWindow: 0.24, noteGap: 1.55, simultaneousChance: 0 },
  medium: { label: 'Medium', travelTime: 2.45, timingWindow: 0.21, noteGap: 1.12, simultaneousChance: 0 },
  hard: { label: 'Hard', travelTime: 2.05, timingWindow: 0.18, noteGap: 0.82, simultaneousChance: 0.38 },
  expert: { label: 'Expert', travelTime: 1.75, timingWindow: 0.14, noteGap: 0.62, simultaneousChance: 0.58 },
});

// Exported for the deterministic acceptance test and future demo tooling.
export const ACCEPTANCE_SEQUENCE = Object.freeze([
  { hand: 'left', gesture: 'fist', offset: 3.1 },
  { hand: 'right', gesture: 'point', offset: 3.1 },
  { hand: 'left', gesture: 'fist', offset: 5.8 },
]);

const HANDS = ['left', 'right'];
const PRACTICE_SEQUENCE = [
  { hand: 'left', gesture: 'fist' },
  { hand: 'right', gesture: 'open' },
  { hand: 'left', gesture: 'point' },
];
const RELEASE_GRACE_MS = 180;

function otherHand(hand) {
  return hand === 'left' ? 'right' : 'left';
}

function clamp(value, minimum, maximum) {
  return Math.max(minimum, Math.min(maximum, value));
}

export class CueEngine {
  constructor(level = 'easy', random = Math.random, overrides = {}) {
    if (!DIFFICULTIES[level]) throw new Error(`Unknown level: ${level}`);
    this.level = level;
    this.config = { ...DIFFICULTIES[level], ...overrides };
    this.random = random;
    this.reset();
  }

  reset() {
    this.phase = 'idle';
    this.cues = { left: null, right: null };
    this.notes = [];
    this.nextNoteId = 1;
    this.recognized = { left: null, right: null };
    this.handState = { left: this.emptyHandState(), right: this.emptyHandState() };
    this.feedback = [];
    this.score = 0;
    this.streak = 0;
    this.bestStreak = 0;
    this.successes = 0;
    this.misses = 0;
    this.reactionTimes = [];
    this.roundStartedAt = 0;
    this.roundEndsAt = 0;
    this.practiceSequence = [];
    this.pausedAt = 0;
    this.resumePhase = null;
  }

  emptyHandState() {
    return { recognized: null, transitionCount: 0, releaseCount: 0, lostSince: null, releaseCounted: false };
  }

  startRound(now, durationSeconds = 30, sequence = null) {
    this.reset();
    this.phase = 'playing';
    this.roundStartedAt = now;
    this.roundEndsAt = now + durationSeconds * 1000;
    if (sequence) {
      sequence.forEach((spec) => this._scheduleNote({ ...spec, targetTime: now + spec.offset * 1000 }));
    } else {
      this._scheduleGeneratedRound(now);
    }
    this._refreshCues();
  }

  startPractice(now, initialGestures = {}) {
    this.reset();
    this.phase = 'practice';
    this.practiceSequence = PRACTICE_SEQUENCE;
    HANDS.forEach((hand) => {
      const gesture = initialGestures[hand];
      if (gesture) this.observeGesture(hand, gesture, now);
    });
    const firstTarget = now + 3400;
    this.practiceSequence.forEach((spec, index) => {
      this._scheduleNote({ ...spec, targetTime: firstTarget + index * 4300, sequenceIndex: index, travelTime: 3.4 });
    });
    this.roundStartedAt = now;
    this.roundEndsAt = firstTarget + (this.practiceSequence.length - 1) * 4300 + 1000;
    this._refreshCues();
  }

  observeGesture(hand, gesture, timestamp) {
    if (!HANDS.includes(hand)) return;
    const state = this.handState[hand];
    if (gesture === null || gesture === 'unknown') {
      if (state.recognized !== null && state.lostSince === null) state.lostSince = timestamp;
      if (state.lostSince !== null && !state.releaseCounted && timestamp - state.lostSince >= RELEASE_GRACE_MS) {
        state.releaseCount += 1;
        state.releaseCounted = true;
      }
      state.recognized = null;
      this.recognized[hand] = null;
      return;
    }

    const previousGesture = state.recognized;
    state.lostSince = null;
    state.releaseCounted = false;
    if (state.recognized === gesture) return;
    state.recognized = gesture;
    state.transitionCount += 1;
    this.recognized[hand] = gesture;
    this._handleGestureOnset(hand, gesture, previousGesture, timestamp);
  }

  update(now) {
    if (this.phase !== 'playing' && this.phase !== 'practice') return;
    this.notes
      .filter((note) => !note.resolved && now > note.targetTime + note.timingWindow)
      .forEach((note) => this._missNote(note, now));
    this._refreshCues();
    if (this.phase === 'practice' && this.notes.every((note) => note.resolved)) this.phase = 'practice-complete';
    if (this.phase === 'playing' && now >= this.roundEndsAt && this.notes.every((note) => note.resolved)) this.phase = 'results';
  }

  pause(now) {
    if (this.phase !== 'playing' && this.phase !== 'practice') return false;
    this.pausedAt = now;
    this.resumePhase = this.phase;
    this.phase = 'paused';
    return true;
  }

  resume(now) {
    if (this.phase !== 'paused') return false;
    const offset = Math.max(0, now - this.pausedAt);
    this.notes.filter((note) => !note.resolved).forEach((note) => {
      note.spawnTime += offset;
      note.targetTime += offset;
    });
    this.roundEndsAt += offset;
    this.phase = this.resumePhase || 'playing';
    this.pausedAt = 0;
    this.resumePhase = null;
    this._refreshCues();
    return true;
  }

  timeRemaining(now) {
    return Math.max(0, this.roundEndsAt - now);
  }

  noteProgress(note, now) {
    return clamp((now - note.spawnTime) / (note.targetTime - note.spawnTime), 0, 1);
  }

  visibleNotes(hand, now) {
    return this.notes
      .filter((note) => note.hand === hand && !note.resolved && now >= note.spawnTime && now <= note.targetTime + note.timingWindow)
      .sort((a, b) => a.targetTime - b.targetTime)
      .map((note) => ({ ...note, progress: this.noteProgress(note, now) }));
  }

  cueProgress(hand, now) {
    const cue = this.cues[hand];
    if (!cue) return 0;
    return clamp((cue.targetTime - now) / (cue.targetTime - cue.spawnTime), 0, 1);
  }

  averageReaction() {
    if (!this.reactionTimes.length) return 0;
    return this.reactionTimes.reduce((sum, value) => sum + value, 0) / this.reactionTimes.length;
  }

  result() {
    const total = this.successes + this.misses;
    return {
      score: this.score,
      accuracy: total ? Math.round((this.successes / total) * 100) : 0,
      averageReaction: this.averageReaction(),
      bestStreak: this.bestStreak,
      successes: this.successes,
      misses: this.misses,
    };
  }

  popFeedback() {
    const items = this.feedback;
    this.feedback = [];
    return items;
  }

  _scheduleGeneratedRound(now) {
    let targetTime = now + this.config.travelTime * 1000;
    let nextHand = 'left';
    while (targetTime <= this.roundEndsAt) {
      const simultaneous = this.config.simultaneousChance > 0 && this.random() < this.config.simultaneousChance;
      this._scheduleNote({ hand: nextHand, gesture: this.randomGesture(), targetTime });
      if (simultaneous) this._scheduleNote({ hand: otherHand(nextHand), gesture: this.randomGesture(), targetTime });
      nextHand = otherHand(nextHand);
      targetTime += this.config.noteGap * 1000;
    }
  }

  _scheduleNote(spec) {
    const targetTime = spec.targetTime;
    const timingWindow = (spec.timingWindow ?? this.config.timingWindow) * 1000;
    const travelTime = (spec.travelTime ?? this.config.travelTime) * 1000;
    const state = this.handState[spec.hand];
    this.notes.push({
      id: this.nextNoteId++,
      hand: spec.hand,
      gesture: spec.gesture,
      shape: GESTURE_META[spec.gesture].shape,
      spawnTime: targetTime - travelTime,
      targetTime,
      timingWindow,
      baselineGesture: state.recognized,
      baselineRelease: state.releaseCount,
      resolved: false,
      result: null,
      sequenceIndex: spec.sequenceIndex ?? null,
    });
  }

  _refreshCues() {
    HANDS.forEach((hand) => {
      this.cues[hand] = this.notes
        .filter((note) => note.hand === hand && !note.resolved)
        .sort((a, b) => a.targetTime - b.targetTime)[0] || null;
    });
  }

  _handleGestureOnset(hand, gesture, previousGesture, timestamp) {
    if (this.phase !== 'playing' && this.phase !== 'practice') return;
    const pendingNotes = this.notes
      .filter((candidate) => candidate.hand === hand && !candidate.resolved)
      .sort((a, b) => a.targetTime - b.targetTime);
    const note = pendingNotes.find((candidate) => timestamp >= candidate.targetTime - candidate.timingWindow) || pendingNotes[0];
    if (!note) return;

    if (note.gesture !== gesture) {
      this.feedback.push({ hand, kind: 'wrong', label: 'Wrong shape', timestamp });
      return;
    }

    if (timestamp < note.targetTime - note.timingWindow) {
      note.earlyGesture = gesture;
      return;
    }

    const state = this.handState[hand];
    const heldEarly = note.earlyGesture === gesture && previousGesture === null && state.releaseCount <= note.baselineRelease;
    const fresh = !heldEarly && (note.baselineGesture !== gesture
      || previousGesture !== null && previousGesture !== gesture
      || state.releaseCount > note.baselineRelease);
    if (!fresh) {
      this.feedback.push({ hand, kind: 'held', label: 'Release, then repeat', timestamp });
      return;
    }

    if (timestamp <= note.targetTime + note.timingWindow) {
      this._hitNote(note, timestamp);
    } else {
      this.feedback.push({ hand, kind: 'late', label: 'Too late', timestamp });
    }
  }

  _hitNote(note, timestamp) {
    if (note.resolved) return;
    note.resolved = true;
    note.result = 'hit';
    this.successes += 1;
    this.streak += 1;
    this.bestStreak = Math.max(this.bestStreak, this.streak);
    this.score += 10 + Math.min(this.streak, 5);
    this.reactionTimes.push(Math.abs(timestamp - note.targetTime));
    this.feedback.push({
      hand: note.hand,
      kind: 'hit',
      label: `Hit ${Math.round(timestamp - note.targetTime)}ms`,
      timestamp,
    });
    this._refreshCues();
  }

  _missNote(note, timestamp) {
    if (note.resolved) return;
    note.resolved = true;
    note.result = 'miss';
    this.misses += 1;
    this.streak = 0;
    this.feedback.push({ hand: note.hand, kind: 'miss', label: 'Miss', timestamp });
  }

  randomGesture() {
    return Object.keys(GESTURE_META)[Math.floor(this.random() * Object.keys(GESTURE_META).length)];
  }
}
