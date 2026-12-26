import { useVoiceNotes } from '../feed-store.ts';

// Which speech model voice notes lack. Nothing while they lack none, or that is
// not known.
export function VoiceNotesMissingModel() {
  const voiceNotes = useVoiceNotes();
  switch (voiceNotes.kind) {
    case 'no-model':
      return 'No speech model on this Mac';
    case 'chosen-missing':
      return 'The chosen speech model is not on this Mac';
    case 'off':
    case 'on':
    case 'reading':
    case 'ended':
      return null;
  }
}
