import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ACCEPTANCE_SEQUENCE, CueEngine } from './cue-engine.js';
import { HandIdentityTracker, mapCalibratedHand, normalizeHandedness } from './hand-mapping.js';
import { classifyGesture } from './gesture-recognition.js';
import { HandCalibration } from './hand-calibration.js';
import { noteOffsetAtProgress } from './note-layout.js';

// Camera frames are unmirrored; swapping MediaPipe labels preserves physical identity.
assert.equal(normalizeHandedness('Left'), 'right');
assert.equal(normalizeHandedness('Right'), 'left');
assert.equal(normalizeHandedness(undefined), null);
assert.equal(mapCalibratedHand('right', { right: 'right', left: 'left' }), 'right');
assert.equal(mapCalibratedHand('left', { right: 'right', left: 'left' }), 'left');
assert.equal(mapCalibratedHand(null, {}), null);

const manualCalibration = new HandCalibration();
assert.equal(manualCalibration.step, 'select');
assert.equal(manualCalibration.selectHand('left'), true);
assert.equal(manualCalibration.selectedHand, 'left');
assert.equal(manualCalibration.observe(['right'], 2), null);
for (let frame = 0; frame < 3; frame += 1) assert.equal(manualCalibration.observe(['right']), null);
assert.deepEqual(manualCalibration.observe(['right']), { type: 'assigned', hand: 'left' });
assert.deepEqual(manualCalibration.mapping, { right: 'left' });
assert.equal(manualCalibration.step, 'select');
assert.equal(manualCalibration.selectHand('right'), true);
assert.deepEqual(manualCalibration.observe(['right']), { type: 'conflict', hand: 'right' });
for (let frame = 0; frame < 3; frame += 1) assert.equal(manualCalibration.observe(['left']), null);
assert.deepEqual(manualCalibration.observe(['left']), { type: 'assigned', hand: 'right' });
assert.equal(manualCalibration.step, 'both');
for (let frame = 0; frame < 3; frame += 1) assert.equal(manualCalibration.observe(['right', 'left']), null);
assert.deepEqual(manualCalibration.observe(['right', 'left']), { type: 'ready' });
assert.equal(manualCalibration.isConfirmed('left'), true);
assert.equal(manualCalibration.isConfirmed('right'), true);

const automaticCalibration = new HandCalibration();
automaticCalibration.useAutomaticDetection();
assert.equal(automaticCalibration.mode, 'auto');
assert.equal(automaticCalibration.step, 'right');
for (let frame = 0; frame < 3; frame += 1) assert.equal(automaticCalibration.observe(['left']), null);
assert.deepEqual(automaticCalibration.observe(['left']), { type: 'assigned', hand: 'right' });
assert.equal(automaticCalibration.assignmentFor('left'), 'right');
for (let frame = 0; frame < 3; frame += 1) assert.equal(automaticCalibration.observe(['right']), null);
assert.deepEqual(automaticCalibration.observe(['right']), { type: 'assigned', hand: 'left' });
assert.equal(automaticCalibration.observe(['left', 'right'], 1), null);
for (let frame = 0; frame < 3; frame += 1) assert.equal(automaticCalibration.observe(['left', 'right']), null);
assert.deepEqual(automaticCalibration.observe(['left', 'right']), { type: 'ready' });

const unidentified = new HandIdentityTracker();
assert.deepEqual(unidentified.assign([
  { side: null, position: { x: 0.4, y: 0.5 } },
], 0), [null]);
assert.deepEqual(unidentified.assign([
  { side: null, position: { x: 0.4, y: 0.5 } },
  { side: null, position: { x: 0.6, y: 0.5 } },
], 30), [null, null]);

const identity = new HandIdentityTracker();
assert.deepEqual(identity.assign([
  { side: 'left', position: { x: 0.3, y: 0.5 } },
  { side: 'right', position: { x: 0.7, y: 0.5 } },
], 0), ['left', 'right']);
assert.deepEqual(identity.assign([
  { side: 'left', position: { x: 0.42, y: 0.5 } },
  { side: 'right', position: { x: 0.58, y: 0.5 } },
], 100), ['left', 'right']);
assert.deepEqual(identity.assign([
  { side: 'right', position: { x: 0.58, y: 0.5 } },
  { side: 'left', position: { x: 0.42, y: 0.5 } },
], 200), ['left', 'right']);
assert.deepEqual(identity.assign([
  { side: 'right', position: { x: 0.62, y: 0.5 } },
], 250), ['left']);
assert.deepEqual(identity.assign([
  { side: 'right', position: { x: 0.7, y: 0.5 } },
  { side: 'left', position: { x: 0.3, y: 0.5 } },
], 300), ['left', 'right']);
identity.assign([], 350);
assert.deepEqual(identity.assign([
  { side: 'right', position: { x: 0.75, y: 0.5 } },
], 500), ['left']);

function landmarks(extendedFingers) {
  const points = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.6 }));
  [[8, 6], [12, 10], [16, 14], [20, 18]].forEach(([tip, pip], index) => {
    points[pip] = { x: 0.5, y: 0.5 };
    points[tip] = { x: 0.5, y: extendedFingers.includes(index) ? 0.4 : 0.65 };
  });
  return points;
}
assert.equal(classifyGesture(landmarks([])), 'fist');
assert.equal(classifyGesture(landmarks([0, 1, 2, 3])), 'open');
assert.equal(classifyGesture(landmarks([0])), 'point');
assert.equal(classifyGesture(landmarks([1, 2])), null);
assert.equal(classifyGesture([]), null);

function round(sequence, duration = 10, level = 'easy') {
  const engine = new CueEngine(level, () => 0);
  engine.startRound(0, duration, sequence);
  return engine;
}

// Acceptance sequence: left circle/fist + right diamond/point together, then
// a second left circle/fist. Each lane resolves independently.
const firstCrossing = round(ACCEPTANCE_SEQUENCE);
firstCrossing.observeGesture('left', 'fist', 3100);
firstCrossing.observeGesture('right', 'point', 3100);
firstCrossing.update(3100);
assert.equal(firstCrossing.successes, 2);
assert.equal(firstCrossing.notes.filter((note) => note.result === 'hit').length, 2);

// A held gesture scores once per matching note, even with no new transition.
firstCrossing.update(6050);
assert.equal(firstCrossing.successes, 2);
assert.equal(firstCrossing.misses, 1);

// Both hands keep their states through the consecutive left-lane note.
const repeated = round(ACCEPTANCE_SEQUENCE);
repeated.observeGesture('left', 'fist', 3100);
repeated.observeGesture('right', 'point', 3100);
repeated.update(3100);
repeated.update(5800);
assert.equal(repeated.successes, 3);
assert.equal(repeated.score, 36);
assert.equal(repeated.result().score, 36);
repeated.update(10000);
assert.equal(repeated.phase, 'results');
assert.equal(repeated.result().score, 36);
assert.equal(repeated.result().accuracy, 100);

// A gesture recognized before the window remains active and scores in-window.
const heldBeforeNote = round([{ hand: 'left', gesture: 'fist', offset: 1 }]);
heldBeforeNote.observeGesture('left', 'fist', 200);
heldBeforeNote.update(759);
assert.equal(heldBeforeNote.successes, 0);
heldBeforeNote.update(760);
assert.equal(heldBeforeNote.successes, 1);
heldBeforeNote.update(1241);
assert.equal(heldBeforeNote.misses, 0);

// A changed gesture state is used for the next note.
const changedState = round([
  { hand: 'left', gesture: 'fist', offset: 1 },
  { hand: 'left', gesture: 'open', offset: 2 },
]);
changedState.observeGesture('left', 'fist', 200);
changedState.update(1000);
assert.equal(changedState.successes, 1);
changedState.observeGesture('left', 'open', 1100);
changedState.update(2000);
assert.equal(changedState.successes, 2);
assert.deepEqual(changedState.notes.map((note) => note.result), ['hit', 'hit']);

// Unknown or missing poses cannot score a note.
const dropout = round([{ hand: 'right', gesture: 'fist', offset: 1 }]);
dropout.observeGesture('right', 'fist', 0);
dropout.observeGesture('right', 'unknown', 700);
dropout.update(1000);
assert.equal(dropout.successes, 0);
dropout.update(1241);
assert.equal(dropout.misses, 1);

const unknown = round([{ hand: 'left', gesture: 'point', offset: 1 }]);
unknown.observeGesture('left', null, 0);
unknown.update(1000);
assert.equal(unknown.successes, 0);
unknown.update(1241);
assert.equal(unknown.misses, 1);

// Simultaneous notes and wrong-hand input remain independent.
const simultaneous = round([
  { hand: 'left', gesture: 'open', offset: 1 },
  { hand: 'right', gesture: 'fist', offset: 1 },
]);
simultaneous.observeGesture('right', 'open', 1000);
assert.equal(simultaneous.successes, 0);
simultaneous.observeGesture('left', 'open', 1000);
simultaneous.observeGesture('right', 'fist', 1100);
simultaneous.update(1100);
assert.equal(simultaneous.successes, 2);
assert.equal(simultaneous.score, 23);

// Exact timing-window edges count, and updates cannot score a note twice.
const windowEdges = round([{ hand: 'left', gesture: 'fist', offset: 1 }]);
windowEdges.observeGesture('left', 'fist', 0);
windowEdges.update(760);
assert.equal(windowEdges.successes, 1);
windowEdges.update(900);
windowEdges.update(1000);
assert.equal(windowEdges.successes, 1);
assert.equal(windowEdges.score, 11);

const boundary = round([{ hand: 'right', gesture: 'point', offset: 1 }]);
boundary.observeGesture('right', 'point', 0);
boundary.update(1240);
assert.equal(boundary.successes, 1);

// Current-state scoring rules are identical at all four difficulties.
for (const level of ['easy', 'medium', 'hard', 'expert']) {
  const byDifficulty = round([{ hand: 'right', gesture: 'open', offset: 1 }], 4, level);
  byDifficulty.observeGesture('right', 'open', 100);
  byDifficulty.update(1000);
  assert.equal(byDifficulty.successes, 1, `${level} should score a held pose`);
  assert.equal(byDifficulty.misses, 0, `${level} should not miss a matching held pose`);
}

// The rendered target center must coincide with the hit-line center at progress 1.
assert.equal(noteOffsetAtProgress(0, 420, 28, 3), 0);
assert.equal(noteOffsetAtProgress(1, 420, 28, 3), 390.5);
assert.equal(noteOffsetAtProgress(1.5, 420, 28, 3), 390.5);

const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');
const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
const app = readFileSync(new URL('./app.js', import.meta.url), 'utf8');
assert.match(css, /\.beat-note\.is-diamond\s*\{[^}]*inline-size:\s*clamp\(38px,\s*4\.4vw,\s*55px\);\s*block-size:\s*clamp\(38px,\s*4\.4vw,\s*55px\);/s);
assert.match(css, /\.hand-indicator\.is-point \.pose-icon \{[^}]*border:\s*0;[^}]*transform:\s*none;/s);
assert.match(css, /\.hand-indicator\.is-point \.pose-icon::before \{[^}]*inline-size:\s*20px;\s*block-size:\s*20px;[^}]*aspect-ratio:\s*1;[^}]*transform:\s*rotate\(45deg\)/s);
assert.match(css, /\.beat-note\.is-diamond\.is-hit\s*\{[^}]*rotate\(45deg\)(?! scaleX)/s);
assert.doesNotMatch(html, /data-action="start-practice"|practice-panel/);
assert.match(html, /Try a round/);
assert.doesNotMatch(app, /startPractice|tickPractice|renderPractice|practiceEngine|practiceAnimationFrame/);

// Pausing shifts unresolved target timestamps instead of losing player time.
const paused = round([{ hand: 'left', gesture: 'point', offset: 2 }]);
assert.equal(paused.pause(500), true);
assert.equal(paused.phase, 'paused');
assert.equal(paused.resume(2500), true);
assert.equal(paused.phase, 'playing');
paused.observeGesture('left', 'point', 4000);
paused.update(4000);
assert.equal(paused.successes, 1);

console.log('cue-engine acceptance tests passed');
