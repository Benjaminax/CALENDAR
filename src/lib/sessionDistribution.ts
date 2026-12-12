export function deriveSessionDistribution(weeklyPeriods: number): number[] {
  const periods = Number.isFinite(weeklyPeriods) ? Math.max(0, Math.floor(weeklyPeriods)) : 0;
  if (periods === 0) return [];
  if (periods <= 3) return [periods];
  if (periods === 4) return [2, 2];
  if (periods === 5) return [2, 3];

  const sessions: number[] = [];
  let remaining = periods;
  while (remaining > 6) {
    sessions.push(3);
    remaining -= 3;
  }
  sessions.push(...(remaining === 4 ? [2, 2] : remaining === 5 ? [2, 3] : [3, 3]));
  return sessions;
}
