import { CueEngine, DIFFICULTIES, GESTURE_META } from './cue-engine.js';
import { HandIdentityTracker, mapCalibratedHand, normalizeHandedness } from './hand-mapping.js';
import { classifyGesture } from './gesture-recognition.js';
import { HandCalibration } from './hand-calibration.js';
import { noteOffsetAtProgress } from './note-layout.js';

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

let FilesetResolver;
let HandLandmarker;
let DrawingUtils;

const levelConfig = DIFFICULTIES;
const gestureMeta = GESTURE_META;
const HAND_BOX_SMOOTHING = 0.24;
const laneStyles = getComputedStyle(document.documentElement);
const HAND_COLORS = {
  left: laneStyles.getPropertyValue('--lane-left').trim(),
  right: laneStyles.getPropertyValue('--lane-right').trim(),
};
const renderedNotes = new WeakMap();
const KEY_BINDINGS = {
  a: ['left', 'fist'], s: ['left', 'open'], d: ['left', 'point'],
  j: ['right', 'fist'], k: ['right', 'open'], l: ['right', 'point'],
};

const app = {
  screen: 'home',
  level: 'easy',
  cameraStream: null,
  handLandmarker: null,
  handTrackingPromise: null,
  drawingUtils: { calibration: null, game: null },
  animationFrame: null,
  handDetectionFrame: null,
  gameRunId: 0,
  cueEngine: null,
  audioContext: null,
  audioEnabled: true,
  bestScore: Number(localStorage.getItem('pulse-best-score') || 0),
  lastVideoTime: -1,
  hands: { left: null, right: null },
  handIdentityTracker: new HandIdentityTracker(),
  handPositions: { left: null, right: null },
  handBoxes: { left: null, right: null },
  calibration: new HandCalibration(),
};

function ensureAudio() {
  if (!app.audioEnabled || app.audioContext) return app.audioContext;
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext) return null;
  app.audioContext = new AudioContext();
  return app.audioContext;
}

function playTone(kind) {
  const context = ensureAudio();
  if (!context) return;
  if (context.state === 'suspended') context.resume().catch(() => {});
  const frequencies = { hit: 660, wrong: 180, late: 220, miss: 120 };
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  const now = context.currentTime;
  oscillator.type = kind === 'hit' ? 'sine' : 'triangle';
  oscillator.frequency.value = frequencies[kind] || 220;
  gain.gain.setValueAtTime(kind === 'hit' ? 0.055 : 0.035, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
  oscillator.connect(gain).connect(context.destination);
  oscillator.start(now);
  oscillator.stop(now + 0.12);
}

function setScreen(name) {
  if (app.animationFrame && name !== 'gameplay') {
    cancelAnimationFrame(app.animationFrame);
    app.animationFrame = null;
    app.gameRunId += 1;
  }
  if (app.handDetectionFrame !== null && !isHandTrackingScreen(name)) {
    cancelAnimationFrame(app.handDetectionFrame);
    app.handDetectionFrame = null;
  }
  if (name === 'home') {
    if (app.cameraStream) stopCamera();
    app.cueEngine = null;
  }
  app.screen = name;
  $$('.screen').forEach((screen) => {
    const active = screen.dataset.screen === name;
    screen.hidden = !active;
    screen.inert = !active;
    screen.classList.toggle('is-active', active);
  });
  const focusTarget = name === 'home' ? $('#home-title') : $(`[data-screen="${name}"] h2`);
  focusTarget?.setAttribute('tabindex', '-1');
  focusTarget?.focus({ preventScroll: true });
}

function selectLevel(level) {
  if (!levelConfig[level]) return;
  app.level = level;
  $$('.level-option').forEach((button) => {
    const selected = button.dataset.level === level;
    button.classList.toggle('is-selected', selected);
    button.setAttribute('aria-pressed', String(selected));
  });
}

function resetCalibration() {
  app.calibration = new HandCalibration();
  app.handIdentityTracker.reset();
  const continueButton = $('#calibration-continue');
  continueButton.disabled = true;
  continueButton.textContent = 'Continue';
  $('#camera-button').textContent = 'Turn on camera';
  updateCalibrationMappingUI();
  cameraMessage(calibrationPrompt(), false);
}

function updateCalibrationMappingUI() {
  const calibration = app.calibration;
  ['left', 'right'].forEach((side) => {
    const confirmation = $(`#calibration-${side}-confirmation`);
    const confirmed = calibration.isConfirmed(side);
    if (confirmation) {
      confirmation.textContent = `${side.toUpperCase()} · ${confirmed ? 'CONFIRMED' : 'WAITING'}`;
      confirmation.classList.toggle('is-confirmed', confirmed);
    }
    const button = $(`[data-calibration-hand="${side}"]`);
    if (button) {
      button.setAttribute('aria-pressed', String(calibration.selectedHand === side));
      button.disabled = confirmed || calibration.step === 'both' || calibration.step === 'ready';
    }
  });
  const autoButton = $('#calibration-auto');
  if (autoButton) {
    autoButton.setAttribute('aria-pressed', String(calibration.mode === 'auto'));
    autoButton.textContent = calibration.mode === 'auto' ? 'Use manual hand selection instead' : 'Use automatic detection instead';
  }
  const instruction = $('#calibration-instruction');
  if (instruction) instruction.textContent = calibrationPrompt();
  const detectionStatus = $('#calibration-detection-status');
  if (detectionStatus) {
    detectionStatus.textContent = calibration.step === 'both' || calibration.step === 'ready'
      ? 'Both hands visible'
      : calibration.step === 'select'
        ? 'Choose one hand'
        : 'One hand at a time';
  }
}

function calibrationPrompt() {
  const calibration = app.calibration;
  if (calibration.mode === 'auto') {
    if (calibration.step === 'right') return 'Automatic detection: raise your physical right hand alone and hold it steady.';
    if (calibration.step === 'left') return 'Right hand confirmed. Now raise your physical left hand alone and hold it steady.';
    if (calibration.step === 'both') return 'Both hands assigned. Show both hands together to verify the lanes.';
    return 'Both hands confirmed. Continue when you are ready.';
  }
  if (calibration.step === 'left' || calibration.step === 'right') {
    return `Raise your physical ${calibration.step} hand alone and hold it steady for camera confirmation.`;
  }
  if (calibration.step === 'both') return 'Both hands assigned. Show both together so the camera can verify the labels.';
  if (calibration.step === 'ready') return 'Both physical hands are confirmed. Continue when you are ready.';
  if (calibration.isConfirmed('left')) return 'Left Hand confirmed. Select Right Hand and raise it alone.';
  if (calibration.isConfirmed('right')) return 'Right Hand confirmed. Select Left Hand and raise it alone.';
  return 'Choose Left Hand or Right Hand, then raise that physical hand alone.';
}

function selectCalibrationHand(side) {
  if (!app.calibration.selectHand(side)) return;
  $('#calibration-continue').disabled = true;
  updateCalibrationMappingUI();
  cameraMessage(calibrationPrompt(), Boolean(app.cameraStream));
}

function useAutomaticCalibration() {
  if (app.calibration.mode === 'auto') app.calibration = new HandCalibration();
  else app.calibration.useAutomaticDetection();
  $('#calibration-continue').disabled = true;
  updateCalibrationMappingUI();
  cameraMessage(calibrationPrompt(), Boolean(app.cameraStream));
}

function cameraMessage(text, live = false) {
  $('#camera-help').textContent = text;
  $('#camera-status').textContent = live ? 'Camera live' : 'Camera is off';
  $$('.status-light').forEach((light) => light.classList.toggle('is-live', live));
  $('#camera-placeholder').hidden = live;
}

function setGameCameraState(live) {
  const placeholder = $('#game-camera-offline');
  if (placeholder) placeholder.hidden = live;
}

async function loadHandTracking() {
  if (app.handLandmarker) return app.handLandmarker;
  if (!app.handTrackingPromise) {
    app.handTrackingPromise = (async () => {
      const visionModule = await import('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/vision_bundle.mjs');
      ({ FilesetResolver, HandLandmarker, DrawingUtils } = visionModule);
      app.drawingUtils.calibration = new DrawingUtils($('#calibration-canvas').getContext('2d'));
      app.drawingUtils.game = new DrawingUtils($('#game-canvas').getContext('2d'));
      const vision = await FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/wasm');
      app.handLandmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
          delegate: 'GPU',
        },
        runningMode: 'VIDEO',
        numHands: 2,
      });
      return app.handLandmarker;
    })().finally(() => { app.handTrackingPromise = null; });
  }
  return app.handTrackingPromise;
}

async function startCamera() {
  const cameraButton = $('#camera-button');
  if (app.cameraStream) {
    cameraMessage(calibrationPrompt(), true);
    scheduleHandDetection();
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    cameraMessage('This browser cannot open a camera. Use keyboard or tap controls.');
    cameraButton.textContent = 'Camera unavailable';
    $('#calibration-continue').disabled = false;
    $('#calibration-continue').textContent = 'Start with manual controls';
    return;
  }
  cameraButton.disabled = true;
  cameraMessage('Requesting camera access…');
  try {
    app.cameraStream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' }, audio: false });
    const calibrationVideo = $('#calibration-video');
    const gameVideo = $('#game-video');
    calibrationVideo.srcObject = app.cameraStream;
    gameVideo.srcObject = app.cameraStream;
    await calibrationVideo.play();
    await gameVideo.play();
    app.lastVideoTime = -1;
    setGameCameraState(true);
    cameraMessage('Camera live · loading hand tracking…', true);
    $('#camera-button').textContent = 'Loading hand tracking…';
    try {
      await loadHandTracking();
    } catch (error) {
      console.error('Hand tracking failed to load', error);
      cameraMessage('Camera works, but hand tracking failed to load. Check internet and refresh.', false);
      cameraButton.disabled = false;
      cameraButton.textContent = 'Try camera again';
      $('#calibration-continue').disabled = false;
      $('#calibration-continue').textContent = 'Start with manual controls';
      return;
    }
    cameraMessage(calibrationPrompt(), true);
    $('#camera-button').textContent = 'Camera ready ✓';
    scheduleHandDetection();
  } catch (error) {
    cameraButton.disabled = false;
    cameraButton.textContent = 'Try camera again';
    $('#calibration-continue').disabled = false;
    $('#calibration-continue').textContent = 'Start with manual controls';
    cameraMessage(error.name === 'NotAllowedError' ? 'Camera access was blocked. Use keyboard or tap controls.' : 'Camera unavailable. Use keyboard or tap controls.');
  }
}

function stopCamera() {
  if (app.handDetectionFrame !== null) {
    cancelAnimationFrame(app.handDetectionFrame);
    app.handDetectionFrame = null;
  }
  app.cameraStream?.getTracks().forEach((track) => track.stop());
  app.cameraStream = null;
  app.lastVideoTime = -1;
  app.handIdentityTracker.reset();
  $('#calibration-video').srcObject = null;
  $('#game-video').srcObject = null;
  setGameCameraState(false);
  $$('.status-light').forEach((light) => light.classList.remove('is-live'));
  app.hands = { left: null, right: null };
  app.handPositions = { left: null, right: null };
  app.handBoxes = { left: null, right: null };
  app.lastVideoTime = -1;
  updateRecognitionUI();
  updateHandCursors();
  updateHandBoxes();
}

function palmCenter(landmarks) {
  const palmPoints = [0, 5, 9, 13, 17].map((index) => landmarks[index]);
  return {
    x: palmPoints.reduce((sum, point) => sum + point.x, 0) / palmPoints.length,
    y: palmPoints.reduce((sum, point) => sum + point.y, 0) / palmPoints.length,
  };
}

function updateHandCursors() {
  ['left', 'right'].forEach((side) => {
    const cursor = $(`#${side}-hand-cursor`);
    const hand = app.handPositions[side];
    if (!cursor) return;
    cursor.classList.toggle('is-visible', Boolean(hand));
    cursor.classList.toggle('is-ready', Boolean(hand && hand.y >= 0.56));
    if (hand) {
      const y = Math.max(10, Math.min(88, hand.y * 100));
      cursor.style.insetBlockStart = `${y}%`;
    }
  });
}

function updateHandBoxes() {
  const activePrefix = app.screen === 'gameplay' ? 'game' : 'calibration';
  ['calibration', 'game'].forEach((prefix) => {
    ['left', 'right'].forEach((side) => {
      const box = $(`#${prefix}-${side}-box`);
      if (!box) return;
      const hand = app.handBoxes[side];
      const visible = prefix === activePrefix && Boolean(hand);
      box.classList.toggle('is-visible', visible);
      if (!visible) return;
      // The video is mirrored in CSS, so mirror the box coordinates too.
      const geometry = [
        `${((1 - hand.maxX) * 100).toFixed(2)}%`,
        `${(hand.minY * 100).toFixed(2)}%`,
        `${((hand.maxX - hand.minX) * 100).toFixed(2)}%`,
        `${((hand.maxY - hand.minY) * 100).toFixed(2)}%`,
      ];
      const label = `${side.toUpperCase()} · ${gestureMeta[hand.gesture]?.label || 'MISSING'}`;
      if (box.dataset.geometry !== geometry.join('|')) {
        [box.style.left, box.style.top, box.style.width, box.style.height] = geometry;
        box.dataset.geometry = geometry.join('|');
      }
      const text = box.querySelector('span');
      if (text.textContent !== label) text.textContent = label;
    });
  });
}

function smoothHandBox(previous, next) {
  if (!previous || !next) return next;
  const blend = (from, to) => from + (to - from) * HAND_BOX_SMOOTHING;
  return {
    minX: blend(previous.minX, next.minX),
    maxX: blend(previous.maxX, next.maxX),
    minY: blend(previous.minY, next.minY),
    maxY: blend(previous.maxY, next.maxY),
    gesture: next.gesture,
  };
}

function mapModelHand(rawSide) {
  return mapCalibratedHand(rawSide, app.calibration.mapping);
}

function calibrationHandFor(modelSide, detectionCount) {
  if (app.calibration.mode === 'manual') {
    if (app.calibration.selectedHand && detectionCount === 1) return app.calibration.selectedHand;
    return app.calibration.assignmentFor(modelSide);
  }
  return mapModelHand(modelSide);
}

function updateRecognitionUI() {
  ['left', 'right'].forEach((side) => {
    const element = $(`#${side}-gesture-name`);
    const gesture = app.hands[side];
    const recognized = gesture || '';
    const label = gesture && gestureMeta[gesture] ? gestureMeta[gesture].label : 'MISSING';
    if (element && element.dataset.recognizedGesture !== recognized) {
      element.textContent = label;
      element.className = `gesture-name${gesture ? ` is-${gesture}` : ' is-missing'}`;
      element.dataset.recognizedGesture = recognized;
    }
    const indicator = $(`#${side}-hand-indicator`);
    if (indicator && indicator.dataset.recognizedGesture !== recognized) {
      indicator.className = `hand-indicator${gesture ? ` is-${gesture}` : ' is-missing'}`;
      indicator.setAttribute('aria-label', `${side} hand: ${label}`);
      const gestureLabel = indicator.querySelector('.hand-indicator-gesture');
      if (gestureLabel) gestureLabel.textContent = label;
      indicator.dataset.recognizedGesture = recognized;
    }
    const lane = $(`.game-lane[data-hand="${side}"]`);
    const isTracking = Boolean(gesture);
    if (lane && lane.classList.contains('is-tracking') !== isTracking) lane.classList.toggle('is-tracking', isTracking);
  });
}

function updateCalibration(rawLabels, detectedHandCount) {
  const outcome = app.calibration.observe(rawLabels, detectedHandCount);
  if (!outcome) return;
  updateCalibrationMappingUI();
  if (outcome.type === 'assigned') {
    cameraMessage(calibrationPrompt(), true);
  } else if (outcome.type === 'conflict') {
    const message = 'The camera label is already assigned to the other hand. Try again or use automatic detection.';
    if ($('#camera-help').textContent !== message) cameraMessage(message, true);
  } else if (outcome.type === 'ready') {
    $('#calibration-continue').disabled = false;
    cameraMessage(calibrationPrompt(), true);
  }
}

function drawHands(result, canvas, drawingUtils, identities, observations) {
  if (!canvas || !drawingUtils || !HandLandmarker) return;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const nextBoxes = { left: null, right: null };
  if (!result?.landmarks) {
    app.handBoxes = { left: null, right: null };
    updateHandBoxes();
    return;
  }
  result.landmarks.forEach((landmarks, index) => {
    const side = identities[index];
    if (!side) return;
    const gesture = observations[index].gesture;
    const color = HAND_COLORS[side];
    drawingUtils.drawConnectors(landmarks, HandLandmarker.HAND_CONNECTIONS, { color, lineWidth: 3 });
    drawingUtils.drawLandmarks(landmarks, { color: '#fffef8', lineWidth: 1, radius: 2 });
    let minX = 1;
    let maxX = 0;
    let minY = 1;
    let maxY = 0;
    landmarks.forEach(({ x, y }) => {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    });
    nextBoxes[side] = {
      minX: Math.max(0, minX - 0.025),
      maxX: Math.min(1, maxX + 0.025),
      minY: Math.max(0, minY - 0.04),
      maxY: Math.min(1, maxY + 0.04),
      gesture,
    };
  });
  app.handBoxes = {
    left: smoothHandBox(app.handBoxes.left, nextBoxes.left),
    right: smoothHandBox(app.handBoxes.right, nextBoxes.right),
  };
  updateHandBoxes();
}

function scheduleHandDetection() {
  if (!app.cameraStream || !app.handLandmarker || !isHandTrackingScreen(app.screen) || app.handDetectionFrame !== null) return;
  app.handDetectionFrame = requestAnimationFrame(detectHands);
}

function isHandTrackingScreen(screen) {
  return screen === 'calibration' || screen === 'gameplay';
}

function detectHands() {
  app.handDetectionFrame = null;
  if (!app.cameraStream || !app.handLandmarker || !isHandTrackingScreen(app.screen)) return;
  const video = app.screen === 'gameplay' ? $('#game-video') : $('#calibration-video');
  const canvas = app.screen === 'gameplay' ? $('#game-canvas') : $('#calibration-canvas');
  const drawingUtils = app.screen === 'gameplay' ? app.drawingUtils.game : app.drawingUtils.calibration;
  if (!video || video.readyState < 2) {
    scheduleHandDetection();
    return;
  }
  if (video.currentTime !== app.lastVideoTime) {
    app.lastVideoTime = video.currentTime;
    const timestamp = performance.now();
    const result = app.handLandmarker.detectForVideo(video, timestamp);
    const observations = [];
    const rawLabels = [];
    result.landmarks?.forEach((landmarks, index) => {
      const modelSide = normalizeHandedness(result.handednesses?.[index]?.[0]?.categoryName);
      if (modelSide) rawLabels.push(modelSide);
      observations.push({
        modelSide,
        side: modelSide ? mapModelHand(modelSide) : null,
        position: palmCenter(landmarks),
        gesture: classifyGesture(landmarks),
      });
    });
    if (app.screen === 'calibration') updateCalibration(rawLabels, observations.length);
    const identities = app.screen === 'calibration'
      ? observations.map(({ modelSide }) => calibrationHandFor(modelSide, observations.length))
      : app.handIdentityTracker.assign(observations, timestamp);

    app.hands = { left: null, right: null };
    app.handPositions = { left: null, right: null };
    identities.forEach((side, index) => {
      if (!side) return;
      app.hands[side] = observations[index].gesture;
      app.handPositions[side] = observations[index].position;
    });
    drawHands(result, canvas, drawingUtils, identities, observations);
    if (app.cueEngine) {
      ['left', 'right'].forEach((side) => app.cueEngine.observeGesture(side, app.hands[side], timestamp));
    }
    updateRecognitionUI();
    updateHandCursors();
  }
  scheduleHandDetection();
}

function renderNotes(side, now, engine, containerId) {
  const container = $(`#${containerId}`);
  if (!container) return;
  const visibleNotes = engine.visibleNotes(side, now);
  let elements = renderedNotes.get(container);
  if (!elements) {
    elements = new Map();
    renderedNotes.set(container, elements);
  }
  const visibleIds = new Set();
  const fieldHeight = container.clientHeight;
  const hitLine = container.parentElement?.querySelector('.beat-line');
  const lineInset = hitLine ? Number.parseFloat(getComputedStyle(hitLine).insetBlockEnd) || 0 : 0;
  const travelDistance = noteOffsetAtProgress(1, fieldHeight, lineInset, hitLine?.offsetHeight || 0);
  visibleNotes.forEach((note) => {
    const meta = gestureMeta[note.gesture];
    let element = elements.get(note.id);
    if (!element) {
      element = document.createElement('div');
      element.className = `beat-note note-${side} is-${meta.shape}`;
      element.setAttribute('aria-label', `${side} hand ${meta.label} note`);
      element.dataset.noteId = String(note.id);
      elements.set(note.id, element);
      container.appendChild(element);
    }
    visibleIds.add(note.id);
    element.style.setProperty('--note-offset', `${(note.progress * travelDistance).toFixed(1)}px`);
    const isNear = now >= note.targetTime - note.timingWindow;
    if (element.classList.contains('is-near') !== isNear) element.classList.toggle('is-near', isNear);
  });
  elements.forEach((element, id) => {
    if (visibleIds.has(id)) return;
    element.remove();
    elements.delete(id);
  });
}

function renderCueLanes(now, engine) {
  renderNotes('left', now, engine, 'left-notes');
  renderNotes('right', now, engine, 'right-notes');
  const status = app.cameraStream ? 'Tracking' : 'Practice mode';
  const statusElement = $('#game-status-text');
  if (statusElement.textContent !== status) statusElement.textContent = status;
  const remaining = String(Math.ceil(engine.timeRemaining(now) / 1000)).padStart(2, '0');
  const timeElement = $('#time-readout');
  if (timeElement.textContent !== remaining) timeElement.textContent = remaining;
  const score = String(engine.score).padStart(3, '0');
  const scoreElement = $('#score-readout');
  if (scoreElement.textContent !== score) scoreElement.textContent = score;
  const streak = String(engine.streak).padStart(2, '0');
  const streakElement = $('#round-readout');
  if (streakElement.textContent !== streak) streakElement.textContent = streak;
}

function applyFeedback(engine) {
  engine.popFeedback().forEach((item) => {
    const feedback = $(`#${item.hand}-feedback`);
    if (!feedback) return;
    feedback.textContent = item.label;
    feedback.className = `lane-feedback is-${item.kind}`;
    playTone(item.kind);
    if (item.kind === 'hit') {
      const line = $(`#${item.hand}-beat-line`);
      line?.classList.remove('is-pulse');
      requestAnimationFrame(() => line?.classList.add('is-pulse'));
      window.setTimeout(() => line?.classList.remove('is-pulse'), 280);
    }
  });
}

function startGame() {
  if (app.animationFrame) {
    cancelAnimationFrame(app.animationFrame);
    app.animationFrame = null;
  }
  const runId = ++app.gameRunId;
  const now = performance.now();
  app.handIdentityTracker.reset();
  app.cueEngine = new CueEngine(app.level);
  app.cueEngine.startRound(now);
  ensureAudio();
  ['left', 'right'].forEach((side) => {
    $(`#${side}-feedback`).textContent = '';
    $(`#${side}-feedback`).className = 'lane-feedback';
  });
  setScreen('gameplay');
  updatePauseUI();
  if (app.cameraStream) scheduleHandDetection();
  tickGame(runId);
}

function updatePauseUI() {
  const paused = app.cueEngine?.phase === 'paused';
  const pauseButton = $('#game-pause');
  const overlay = $('#game-pause-overlay');
  if (pauseButton) pauseButton.textContent = paused ? 'Resume' : 'Pause';
  if (overlay) overlay.hidden = !paused;
  if (paused) $('#game-status-text').textContent = 'Paused';
}

function togglePause() {
  const engine = app.cueEngine;
  if (app.screen !== 'gameplay' || !engine) return;
  const now = performance.now();
  if (engine.phase === 'paused') {
    engine.resume(now);
    updatePauseUI();
    tickGame(app.gameRunId);
    return;
  }
  if (engine.pause(now)) {
    if (app.animationFrame) cancelAnimationFrame(app.animationFrame);
    app.animationFrame = null;
    updatePauseUI();
  }
}

function startRecalibration() {
  if (app.animationFrame) cancelAnimationFrame(app.animationFrame);
  app.animationFrame = null;
  app.gameRunId += 1;
  app.cueEngine = null;
  stopCamera();
  resetCalibration();
  setScreen('calibration');
  startCamera();
}

function toggleSound() {
  app.audioEnabled = !app.audioEnabled;
  if (app.audioEnabled) ensureAudio();
  const button = $('#sound-toggle');
  if (button) {
    button.textContent = app.audioEnabled ? 'Sound on' : 'Sound off';
    button.setAttribute('aria-pressed', String(app.audioEnabled));
  }
}

function registerGesture(side, gesture) {
  const engine = app.cueEngine;
  if (!engine) return;
  engine.observeGesture(side, gesture, performance.now());
  updateRecognitionUI();
}

function tickGame(runId) {
  if (app.screen !== 'gameplay' || !app.cueEngine || runId !== app.gameRunId) return;
  if (app.cueEngine.phase === 'paused') {
    updatePauseUI();
    return;
  }
  // Use the same monotonic clock as camera input and the cue engine. The
  // requestAnimationFrame timestamp can jump after a tab has been backgrounded.
  const now = performance.now();
  app.cueEngine.update(now);
  renderCueLanes(now, app.cueEngine);
  applyFeedback(app.cueEngine);
  if (app.cueEngine.phase === 'results') { finishGame(); return; }
  app.animationFrame = requestAnimationFrame(() => tickGame(runId));
}

function finishGame() {
  app.animationFrame = null;
  const result = app.cueEngine.result();
  $('#result-score').textContent = String(result.score).padStart(3, '0');
  $('#result-streak').textContent = String(result.bestStreak);
  $('#result-level').textContent = levelConfig[app.level].label;
  $('#result-accuracy').textContent = `${result.accuracy}%`;
  $('#result-reaction').textContent = result.averageReaction ? `${Math.round(result.averageReaction)}ms` : '—';
  $('#result-hits').textContent = String(result.successes);
  $('#result-misses').textContent = String(result.misses);
  app.bestScore = Math.max(app.bestScore, result.score);
  localStorage.setItem('pulse-best-score', String(app.bestScore));
  $('#result-best-score').textContent = String(app.bestScore).padStart(3, '0');
  $('#result-detail').textContent = result.successes ? 'You caught the pulse.' : 'The next pulse is yours.';
  stopCamera();
  setScreen('results');
}

function handleKey(event) {
  const key = event.key.toLowerCase();
  if (event.type === 'keydown' && !event.repeat && (key === ' ' || key === 'p')) {
    event.preventDefault();
    togglePause();
    return;
  }
  if (event.type === 'keydown' && key === 'escape') {
    event.preventDefault();
    if (app.screen === 'gameplay' && app.cueEngine?.phase !== 'paused') togglePause();
    else setScreen('home');
    return;
  }
  if (event.type === 'keydown' && !event.repeat && key === 'h' && app.screen === 'home') {
    event.preventDefault();
    setScreen('how-to-play');
    return;
  }
  const binding = KEY_BINDINGS[key];
  if (!binding) return;
  event.preventDefault();
  const [side, gesture] = binding;
  if (event.type === 'keyup') {
    const engine = app.cueEngine;
    engine?.observeGesture(side, null, performance.now());
    updateRecognitionUI();
    return;
  }
  if (!event.repeat) registerGesture(side, gesture);
}

function wireEvents() {
  $$('[data-action="play"]').forEach((button) => button.addEventListener('click', () => {
    resetCalibration();
    setScreen('calibration');
    startCamera();
    $('#calibration-continue').focus();
  }));
  $$('[data-action="how-to-play"]').forEach((button) => button.addEventListener('click', () => setScreen('how-to-play')));
  $$('[data-action="calibration"]').forEach((button) => button.addEventListener('click', () => setScreen('calibration')));
  $$('[data-action="start-game"]').forEach((button) => button.addEventListener('click', startGame));
  $$('[data-action="home"]').forEach((button) => button.addEventListener('click', () => setScreen('home')));
  $$('[data-action="pause"]').forEach((button) => button.addEventListener('click', togglePause));
  $$('[data-action="resume"]').forEach((button) => button.addEventListener('click', togglePause));
  $$('[data-action="recalibrate"]').forEach((button) => button.addEventListener('click', startRecalibration));
  $('#sound-toggle')?.addEventListener('click', toggleSound);
  $$('.level-option').forEach((button) => button.addEventListener('click', () => selectLevel(button.dataset.level)));
  $$('[data-calibration-hand]').forEach((button) => button.addEventListener('click', () => selectCalibrationHand(button.dataset.calibrationHand)));
  $('#calibration-auto').addEventListener('click', useAutomaticCalibration);
  $('#camera-button').addEventListener('click', startCamera);
  $('#calibration-continue').addEventListener('click', async () => {
    if (!app.cameraStream) await startCamera();
    if (app.cameraStream && app.calibration.step !== 'ready') {
      cameraMessage(calibrationPrompt(), true);
      return;
    }
    setScreen('round-intro');
  });
  $$('[data-hand-input]').forEach((button) => button.addEventListener('click', () => {
    const side = button.dataset.handInput;
    const gesture = button.dataset.gestureInput;
    registerGesture(side, gesture);
    window.setTimeout(() => {
      const engine = app.cueEngine;
      engine?.observeGesture(side, null, performance.now());
      updateRecognitionUI();
    }, 220);
  }));
  window.addEventListener('keydown', handleKey);
  window.addEventListener('keyup', handleKey);
}

function init() {
  selectLevel(app.level);
  wireEvents();
  setScreen(app.screen);
}

init();
