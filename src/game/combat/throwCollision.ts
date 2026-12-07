import type { Vec2 } from '../types';

/** Segment test keeps a fast thrown actor from passing through a target between frames. */
export function thrownBodyCrosses(from: Vec2, to: Vec2, target: Vec2, elevation: number): boolean {
  if (elevation <= 0 || elevation > 190) return false;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const span = dx * dx + dy * dy;
  const progress = span > 0
    ? Math.max(0, Math.min(1, ((target.x - from.x) * dx + (target.y - from.y) * dy) / span))
    : 0;
  const nearestX = from.x + dx * progress;
  const nearestY = from.y + dy * progress;
  return Math.abs(target.x - nearestX) <= 68 && Math.abs(target.y - nearestY) <= 42;
}
