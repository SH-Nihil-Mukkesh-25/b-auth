export const MIN_DURATION_MINUTES = 1;
export const MAX_DURATION_MINUTES = 240;

/** Formats a whole number of minutes without fractional-hour shorthand. */
export function formatDuration(minutes: number): string {
  const wholeMinutes = Math.max(0, Math.round(minutes));
  if (wholeMinutes < 60) return `${wholeMinutes}m`;

  const hours = Math.floor(wholeMinutes / 60);
  const remainder = wholeMinutes % 60;
  return remainder === 0 ? `${hours}h` : `${hours}h ${remainder}m`;
}
