// A bound of the dates a selection covers, which a person types and reads as a
// calendar day on this Mac's clock, and an ImportScope keeps as an instant.
class DayBound {
  readonly flag: 'since' | 'until';
  readonly key: 'startAt' | 'endAt';
  // The days from the midnight that starts the typed day to the instant.
  readonly #days: number;

  constructor(flag: 'since' | 'until', key: 'startAt' | 'endAt', days: number) {
    this.flag = flag;
    this.key = key;
    this.#days = days;
  }

  // The instant a typed day names, or null when it is not a calendar date.
  parse(day: string): string | null {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
    const instant = new Date(`${day}T00:00`);
    // Date rolls 2026-02-30 over to March; only a day that reads back as typed
    // is a calendar date.
    if (localDay(instant) !== day) return null;
    instant.setDate(instant.getDate() + this.#days);
    return instant.toISOString();
  }

  // The day a saved instant shows as, the inverse of parse.
  show(instant: string): string {
    const day = new Date(instant);
    day.setDate(day.getDate() - this.#days);
    return localDay(day);
  }
}

export type { DayBound };

export const since = new DayBound('since', 'startAt', 0);
// Takes in the whole typed day, and endAt is exclusive.
export const until = new DayBound('until', 'endAt', 1);

function localDay(instant: Date): string {
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${instant.getFullYear()}-${pad(instant.getMonth() + 1)}-${pad(instant.getDate())}`;
}
