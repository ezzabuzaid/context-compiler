import type { Instant } from './instant.ts';

// An instant as the page and the tray write it, in the Mac's time zone: "25
// Dec, 14:05". It always has its day, so it stays true after midnight with no
// timer.
export function moment(instant: Instant): string {
  // A new format each time: one that is kept holds the time zone in which it
  // was made, and the app runs on while the Mac travels.
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(instant));
}
