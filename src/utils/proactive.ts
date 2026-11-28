export function isWithinQuietHours(now: Date, start: string, end: string): boolean {
  const parseMinutes = (value: string): number | null => {
    const match = /^(\d{2}):(\d{2})$/.exec(value);
    if (!match) return null;
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    return hour < 24 && minute < 60 ? hour * 60 + minute : null;
  };

  const startMinute = parseMinutes(start);
  const endMinute = parseMinutes(end);
  // Invalid preferences fail closed so a bad setting cannot create an
  // unexpected interruption.
  if (startMinute === null || endMinute === null) return true;
  if (startMinute === endMinute) return false;

  const currentMinute = now.getHours() * 60 + now.getMinutes();
  return startMinute < endMinute
    ? currentMinute >= startMinute && currentMinute < endMinute
    : currentMinute >= startMinute || currentMinute < endMinute;
}
