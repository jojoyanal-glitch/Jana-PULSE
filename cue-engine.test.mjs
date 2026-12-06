import assert from 'node:assert/strict';
import { ACCEPTANCE_SEQUENCE, CueEngine } from './cue-engine.js';
import { mapCalibratedHand, normalizeHandedness } from './hand-mapping.js';

// Camera frames are unmirrored; swapping MediaPipe labels preserves physical identity.
assert.equal(normalizeHandedness('Left'), 'right');
assert.equal(normalizeHandedness('Right'), 'left');
assert.equal(normalizeHandedness(undefined), null);
assert.equal(mapCalibratedHand('right', { right: 'right', left: 'left' }), 'right');
assert.equal(mapCalibratedHand('left', { right: 'right', left: 'left' }), 'left');
assert.equal(mapCalibratedHand(null, {}), null);

function round(sequence, duration = 10) {
  const engine = new CueEngine('easy', () => 0);
  engine.startRound(0, duration, sequence);
  return engine;
}

// Acceptance sequence: left circle/fist + right diamond/point together, then
// a second left circle/fist. Each lane resolves independently.
const firstCrossing = round(ACCEPTANCE_SEQUENCE);
firstCrossing.observeGesture('left', 'fist', 3100);
firstCrossing.observeGesture('right', 'point', 3100);
assert.equal(firstCrossing.successes, 2);
assert.equal(firstCrossing.notes.filter((note) => note.result === 'hit').length, 2);

// Holding the left fist through the second circle cannot score another note.
firstCrossing.update(6050);
assert.equal(firstCrossing.successes, 2);
assert.equal(firstCrossing.misses, 1);

// A fresh fist transition at the second crossing scores one additional hit.
const repeated = round(ACCEPTANCE_SEQUENCE);
repeated.observeGesture('left', 'fist', 3100);
repeated.observeGesture('right', 'point', 3100);
repeated.observeGesture('left', null, 5400);
repeated.observeGesture('left', null, 5600);
repeated.observeGesture('left', 'fist', 5800);
assert.equal(repeated.successes, 3);

// Early input is not buffered into the hit line.
const early = round([{ hand: 'left', gesture: 'fist', offset: 1 }]);
early.observeGesture('left', 'fist', 200);
early.update(1250);
assert.equal(early.successes, 0);
assert.equal(early.misses, 1);

// Brief tracking loss does not re-arm the same pose.
const dropout = round([{ hand: 'right', gesture: 'fist', offset: 1 }]);
dropout.observeGesture('right', 'fist', 0);
dropout.observeGesture('right', null, 700);
dropout.observeGesture('right', 'fist', 800);
dropout.update(1250);
assert.equal(dropout.successes, 0);
assert.equal(dropout.misses, 1);

// Simultaneous notes and wrong-hand input remain independent.
const simultaneous = round([
  { hand: 'left', gesture: 'open', offset: 1 },
  { hand: 'right', gesture: 'fist', offset: 1 },
]);
simultaneous.observeGesture('right', 'open', 1000);
assert.equal(simultaneous.successes, 0);
simultaneous.observeGesture('left', 'open', 1000);
simultaneous.observeGesture('right', 'fist', 1100);
assert.equal(simultaneous.successes, 2);

// Pausing shifts unresolved target timestamps instead of losing player time.
const paused = round([{ hand: 'left', gesture: 'point', offset: 2 }]);
assert.equal(paused.pause(500), true);
assert.equal(paused.phase, 'paused');
assert.equal(paused.resume(2500), true);
assert.equal(paused.phase, 'playing');
paused.observeGesture('left', 'point', 4000);
assert.equal(paused.successes, 1);

console.log('cue-engine acceptance tests passed');
