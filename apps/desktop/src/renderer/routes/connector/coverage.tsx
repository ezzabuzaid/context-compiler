import { Item } from '@zukhruf/shadcn';
import { type ReactNode, useId } from 'react';

import { VoiceNotesMissingModel } from '../../components/voice-notes-missing-model.tsx';
import { useKnownConnector, useVoiceNotes } from '../../feed-store.ts';

export function Coverage({ connector }: { readonly connector: string }) {
  const headingId = useId();
  const known = useKnownConnector(connector);
  const voiceNotes = useVoiceNotesLeftOut(connector);
  if (known === undefined) return null;
  if (known.excludes.length === 0 && voiceNotes === undefined) return null;
  return (
    <section className="flex flex-col gap-2">
      <h3 id={headingId} className="ps-1 text-sm font-semibold">
        Does not include
      </h3>
      <Item variant="outline">
        <ul
          aria-labelledby={headingId}
          className="flex list-disc flex-col gap-1 ps-4 text-muted-foreground"
        >
          {known.excludes.map((text) => (
            <li key={text}>{text}</li>
          ))}
          {voiceNotes !== undefined && <li>Voice note text: {voiceNotes}</li>}
        </ul>
      </Item>
    </section>
  );
}

// Why the voice notes of the connector are not transcribed. undefined: they
// are, it has none, or that is not known.
function useVoiceNotesLeftOut(connector: string): ReactNode {
  const voiceNotes = useVoiceNotes();
  switch (voiceNotes.kind) {
    case 'reading':
    case 'ended':
    case 'on':
      return undefined;
    case 'off':
    case 'no-model':
    case 'chosen-missing':
      return voiceNotes.connectors.includes(connector)
        ? reasons[voiceNotes.kind]
        : undefined;
  }
}

const reasons = {
  off: 'Voice notes is off in Setup',
  'no-model': <VoiceNotesMissingModel />,
  'chosen-missing': <VoiceNotesMissingModel />,
} as const;
