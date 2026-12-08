const HANDS = ['left', 'right'];
const REQUIRED_STABLE_FRAMES = 4;

export class HandCalibration {
  constructor() {
    this.reset();
  }

  reset(mode = 'manual') {
    this.mode = mode;
    this.step = mode === 'auto' ? 'right' : 'select';
    this.mapping = {};
    this.selectedHand = null;
    this.lastAcceptedLabel = null;
    this.candidateLabel = null;
    this.candidateFrames = 0;
    this.bothFrames = 0;
  }

  selectHand(hand) {
    if (!HANDS.includes(hand)) return false;
    if (this.mode === 'manual' && (this.step === 'both' || this.step === 'ready' || this.isConfirmed(hand))) return false;
    if (this.mode !== 'manual') this.reset();
    this.mode = 'manual';
    this.step = hand;
    this.selectedHand = hand;
    this._clearCandidate();
    this.bothFrames = 0;
    return true;
  }

  useAutomaticDetection() {
    this.reset('auto');
  }

  isConfirmed(hand) {
    return Object.values(this.mapping).includes(hand);
  }

  assignmentFor(modelSide) {
    if (this.mode === 'auto') return this.mapping[modelSide] || modelSide || null;
    return this.mapping[modelSide] || null;
  }

  observe(rawLabels, detectedHandCount = rawLabels.length) {
    if (this.step === 'ready' || this.step === 'select') return null;
    if (this.step === 'both') return this._observeBoth(rawLabels, detectedHandCount);
    if (this.step !== 'left' && this.step !== 'right') return null;
    return this.mode === 'manual'
      ? this._observeSelectedHand(rawLabels, detectedHandCount)
      : this._observeAutomaticHand(rawLabels, detectedHandCount);
  }

  _observeSelectedHand(rawLabels, detectedHandCount) {
    if (detectedHandCount !== 1 || rawLabels.length !== 1 || !HANDS.includes(rawLabels[0])) {
      this._clearCandidate();
      return null;
    }

    const modelSide = rawLabels[0];
    if (this.mapping[modelSide] && this.mapping[modelSide] !== this.selectedHand) {
      this._clearCandidate();
      return { type: 'conflict', hand: this.selectedHand };
    }
    return this._acceptCandidate(modelSide, this.selectedHand);
  }

  _observeAutomaticHand(rawLabels, detectedHandCount) {
    if (detectedHandCount !== 1 || rawLabels.length !== 1 || !HANDS.includes(rawLabels[0]) || rawLabels[0] === this.lastAcceptedLabel) {
      this._clearCandidate();
      return null;
    }
    return this._acceptCandidate(rawLabels[0], this.step);
  }

  _acceptCandidate(modelSide, hand) {
    if (this.candidateLabel === modelSide) this.candidateFrames += 1;
    else {
      this.candidateLabel = modelSide;
      this.candidateFrames = 1;
    }
    if (this.candidateFrames < REQUIRED_STABLE_FRAMES) return null;

    this.mapping[modelSide] = hand;
    this.lastAcceptedLabel = modelSide;
    this.selectedHand = null;
    this._clearCandidate();
    if (this.mode === 'auto') this.step = hand === 'right' ? 'left' : 'both';
    else this.step = HANDS.every((side) => this.isConfirmed(side)) ? 'both' : 'select';
    return { type: 'assigned', hand };
  }

  _observeBoth(rawLabels, detectedHandCount) {
    const hasBothHands = detectedHandCount === 2
      && rawLabels.length === 2
      && new Set(rawLabels).size === 2
      && HANDS.every((side) => this.isConfirmed(side));
    this.bothFrames = hasBothHands ? this.bothFrames + 1 : 0;
    if (this.bothFrames < REQUIRED_STABLE_FRAMES) return null;
    this.step = 'ready';
    return { type: 'ready' };
  }

  _clearCandidate() {
    this.candidateLabel = null;
    this.candidateFrames = 0;
  }
}
