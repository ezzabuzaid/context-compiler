import {
  Item,
  ItemActions,
  ItemContent,
  ItemMedia,
  ItemTitle,
} from '@zukhruf/shadcn';
import { StatusIndicator } from '@zukhruf/ui';

import { ConnectorIcon } from '../../components/connector-icon.tsx';
import { useVoiceNotes } from '../../feed-store.ts';
import { SpeechModelSelect } from './speech-model-select.tsx';

const states = {
  'no-model': { status: 'neutral', text: 'No speech model on this Mac' },
  off: { status: 'off', text: 'Off' },
  on: { status: 'success', text: 'Transcribed on this Mac' },
  'chosen-missing': {
    status: 'warning',
    text: 'The chosen speech model is not on this Mac',
  },
} as const;

export function VoiceNotesRow() {
  const voiceNotes = useVoiceNotes();
  if (voiceNotes.kind === 'reading' || voiceNotes.kind === 'ended') return null;
  const { status, text } = states[voiceNotes.kind];
  return (
    <Item role="listitem" variant="outline">
      <ItemMedia>
        <ConnectorIcon title="Voice notes" size="default" />
      </ItemMedia>
      <ItemContent>
        <ItemTitle>Voice notes</ItemTitle>
        <StatusIndicator status={status}>{text}</StatusIndicator>
      </ItemContent>
      <ItemActions>
        <ModelChoice />
      </ItemActions>
    </Item>
  );
}

function ModelChoice() {
  const voiceNotes = useVoiceNotes();
  switch (voiceNotes.kind) {
    case 'off':
      return <SpeechModelSelect chosen={null} models={voiceNotes.models} />;
    case 'on':
      return (
        <SpeechModelSelect
          chosen={voiceNotes.chosen.id}
          models={[voiceNotes.chosen, ...voiceNotes.others]}
        />
      );
    case 'chosen-missing':
      return (
        <SpeechModelSelect
          chosen={voiceNotes.chosen}
          models={voiceNotes.models}
        />
      );
    case 'no-model':
    case 'reading':
    case 'ended':
      return null;
  }
}
