export function classifyGesture(landmarks) {
  if (!landmarks || landmarks.length < 21) return null;

  const fingerPairs = [[8, 6], [12, 10], [16, 14], [20, 18]];
  const extended = fingerPairs.filter(([tip, pip]) => landmarks[tip].y < landmarks[pip].y - 0.02).length;
  const indexExtended = landmarks[8].y < landmarks[6].y - 0.02;

  if (extended === 0) return 'fist';
  if (extended >= 3) return 'open';
  if (indexExtended && extended === 1) return 'point';
  return null;
}
