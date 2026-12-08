// Hand Landmarker labels assume a mirrored selfie image; camera frames here are unmirrored.
export function normalizeHandedness(categoryName) {
  const side = categoryName?.toLowerCase();
  if (side !== 'left' && side !== 'right') return null;
  return side === 'left' ? 'right' : 'left';
}

export function mapCalibratedHand(side, mapping) {
  if (side !== 'left' && side !== 'right') return null;
  return mapping[side] || side;
}

const IDENTITY_MEMORY_MS = 1200;
const LABEL_MISMATCH_PENALTY = 0.02;

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export class HandIdentityTracker {
  constructor() {
    this.reset();
  }

  reset() {
    this.tracks = {
      left: null,
      right: null,
    };
  }

  assign(observations, timestamp) {
    const assignments = observations.map(() => null);
    const valid = observations
      .map((observation, index) => ({ ...observation, index }))
      .filter(({ position }) => Number.isFinite(position?.x) && Number.isFinite(position?.y));

    if (valid.length === 1) {
      const observation = valid[0];
      const active = ['left', 'right']
        .map((side) => ({ side, distance: this._distanceToTrack(side, observation.position, timestamp) }))
        .filter((track) => track.distance !== null)
        .sort((a, b) => a.distance - b.distance);
      const nearest = active[0];
      const hintedDistance = observation.side === 'left' || observation.side === 'right'
        ? this._distanceToTrack(observation.side, observation.position, timestamp)
        : null;
      const side = nearest && nearest.side !== observation.side
        && (hintedDistance === null || nearest.distance + LABEL_MISMATCH_PENALTY < hintedDistance)
        ? nearest.side
        : observation.side || nearest?.side || null;
      assignments[observation.index] = side;
    } else if (valid.length >= 2) {
      const first = valid[0];
      const second = valid[1];
      const hasActiveTrack = this._isActive('left', timestamp) || this._isActive('right', timestamp);
      const hasUniqueHints = (first.side === 'left' && second.side === 'right')
        || (first.side === 'right' && second.side === 'left');
      if (!hasActiveTrack && !hasUniqueHints) return assignments;
      const directCost = this._assignmentCost('left', first, timestamp)
        + this._assignmentCost('right', second, timestamp);
      const crossedCost = this._assignmentCost('right', first, timestamp)
        + this._assignmentCost('left', second, timestamp);
      const direct = directCost <= crossedCost;
      assignments[first.index] = direct ? 'left' : 'right';
      assignments[second.index] = direct ? 'right' : 'left';
      valid.slice(2).forEach(({ index }) => { assignments[index] = null; });
    }

    assignments.forEach((side, index) => {
      if (side) this._updateTrack(side, observations[index].position, timestamp);
    });
    return assignments;
  }

  _isActive(side, timestamp) {
    const track = this.tracks[side];
    return Boolean(track && timestamp - track.timestamp <= IDENTITY_MEMORY_MS);
  }

  _predictedPosition(side, timestamp) {
    const track = this.tracks[side];
    const elapsed = Math.min(Math.max(0, timestamp - track.timestamp) / 1000, 0.25);
    return {
      x: track.position.x + track.velocity.x * elapsed,
      y: track.position.y + track.velocity.y * elapsed,
    };
  }

  _distanceToTrack(side, position, timestamp) {
    if (!this._isActive(side, timestamp)) return null;
    return distance(this._predictedPosition(side, timestamp), position);
  }

  _assignmentCost(side, observation, timestamp) {
    const continuityDistance = this._distanceToTrack(side, observation.position, timestamp);
    const mismatch = observation.side && observation.side !== side ? LABEL_MISMATCH_PENALTY : 0;
    return (continuityDistance ?? 0) + mismatch;
  }

  _updateTrack(side, position, timestamp) {
    const previous = this.tracks[side];
    let velocity = { x: 0, y: 0 };
    if (previous && timestamp > previous.timestamp) {
      const elapsed = (timestamp - previous.timestamp) / 1000;
      const current = {
        x: (position.x - previous.position.x) / elapsed,
        y: (position.y - previous.position.y) / elapsed,
      };
      velocity = {
        x: previous.velocity.x * 0.2 + current.x * 0.8,
        y: previous.velocity.y * 0.2 + current.y * 0.8,
      };
    }
    this.tracks[side] = { position, velocity, timestamp };
  }
}
