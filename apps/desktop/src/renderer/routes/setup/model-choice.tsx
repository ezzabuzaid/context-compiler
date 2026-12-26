import { useVoiceNotes } from '../../feed-store.ts';
import { SpeechModelSelect } from './speech-model-select.tsx';
import { TurnOffVoiceNotesButton } from './turn-off-voice-notes-button.tsx';

export function ModelChoice() {
  const voiceNotes = useVoiceNotes();
  switch (voiceNotes.kind) {
    case 'off':
      return <SpeechModelSelect chosen="off" models={voiceNotes.models} />;
    case 'on':
      return (
        <SpeechModelSelect
          chosen={voiceNotes.chosen.id}
          models={[voiceNotes.chosen, ...voiceNotes.others]}
        />
      );
    case 'chosen-missing':
      return voiceNotes.models.length === 0 ? (
        <TurnOffVoiceNotesButton />
      ) : (
        <SpeechModelSelect chosen={null} models={voiceNotes.models} />
      );
    case 'no-model':
    case 'reading':
    case 'ended':
      return null;
  }
}
