export function noteOffsetAtProgress(progress, fieldHeight, lineBottomInset, lineHeight) {
  const boundedProgress = Math.max(0, Math.min(1, progress));
  const targetCenter = Math.max(0, fieldHeight - lineBottomInset - lineHeight / 2);
  return boundedProgress * targetCenter;
}
