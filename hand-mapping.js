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
