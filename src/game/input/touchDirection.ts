/** Convert a normalized stick displacement into eight directions, with a dead zone. */
export function touchDirection(x: number, y: number): string[] {
  if (Math.hypot(x, y) < 0.22) return [];
  const keys: string[] = [];
  const threshold = Math.max(Math.abs(x), Math.abs(y)) * 0.42;
  if (Math.abs(x) >= threshold) keys.push(x < 0 ? 'KeyA' : 'KeyD');
  if (Math.abs(y) >= threshold) keys.push(y < 0 ? 'KeyW' : 'KeyS');
  return keys;
}
