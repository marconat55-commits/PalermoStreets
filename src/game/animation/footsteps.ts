export function crossedFootContact(
  previousClip: string,
  previousFrame: number,
  currentClip: string,
  currentFrame: number,
  frameCount: number,
): boolean {
  if (previousClip !== currentClip || !['walk', 'run'].includes(currentClip) || frameCount < 2) return false;
  if (previousFrame === currentFrame) return false;
  const secondContact = Math.floor(frameCount / 2);
  for (let step = 1; step <= frameCount; step += 1) {
    const frame = (previousFrame + step) % frameCount;
    if (frame === 0 || frame === secondContact) return true;
    if (frame === currentFrame) break;
  }
  return false;
}
