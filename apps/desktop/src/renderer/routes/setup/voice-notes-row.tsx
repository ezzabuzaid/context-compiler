import {
  Item,
  ItemActions,
  ItemContent,
  ItemMedia,
  ItemTitle,
  Spinner,
} from '@zukhruf/shadcn';
import { StatusIndicator } from '@zukhruf/ui';
import { useEffect } from 'react';

import { ConnectorIcon } from '../../components/connector-icon.tsx';
import { VoiceNotesMissingModel } from '../../components/voice-notes-missing-model.tsx';
import { useNeeds, useVoiceNotes } from '../../feed-store.ts';
import { ModelChoice } from './model-choice.tsx';
import { Optional } from './optional.tsx';
import { RowDetail } from './row-detail.tsx';
import { RowState } from './row-state.tsx';

const states = {
  'no-model': { status: 'neutral', text: <VoiceNotesMissingModel /> },
  off: { status: 'off', text: 'Off · voice notes are not transcribed' },
  on: { status: 'success', text: 'Transcribed on this Mac' },
  'chosen-missing': {
    status: 'warning',
    text: <VoiceNotesMissingModel />,
  },
} as const;

export function VoiceNotesRow() {
  const voiceNotes = useVoiceNotes();
  // A chosen model that is gone asks for nothing while no connector that is on
  // has voice notes.
  const needed = useNeeds().some(({ kind }) => kind === 'voice-notes');
  const noModel = voiceNotes.kind === 'no-model';
  // Nothing tells of a model that another app installs, so the feed reads again
  // when the user comes back from there. Main does that while a permission or
  // the chosen model is missing, and not when none was chosen.
  useEffect(() => {
    if (!noModel) return;
    const readAgain = () => {
      void window.desktop.retryFeed();
    };
    window.addEventListener('focus', readAgain);
    return () => {
      window.removeEventListener('focus', readAgain);
    };
  }, [noModel]);
  if (voiceNotes.kind === 'ended') return null;
  const nothingToChoose =
    noModel ||
    (voiceNotes.kind === 'chosen-missing' && voiceNotes.models.length === 0);
  return (
    <Item role="listitem">
      <ItemMedia>
        <ConnectorIcon title="Voice notes" size="default" />
      </ItemMedia>
      <ItemContent>
        <ItemTitle>
          Voice notes <Optional />
        </ItemTitle>
        <RowState>
          {voiceNotes.kind === 'reading' ? (
            <Spinner />
          ) : (
            <StatusIndicator
              status={
                voiceNotes.kind === 'chosen-missing' && !needed
                  ? 'neutral'
                  : states[voiceNotes.kind].status
              }
            >
              {states[voiceNotes.kind].text}
            </StatusIndicator>
          )}
        </RowState>
      </ItemContent>
      {!noModel && (
        <ItemActions className="max-w-1/2">
          <ModelChoice />
        </ItemActions>
      )}
      {nothingToChoose && (
        <RowDetail>
          <ol className="flex list-decimal flex-col gap-1.5 ps-4 marker:text-muted-foreground">
            <li>
              Install a speech model with an app such as Hex, or from Hugging
              Face
            </li>
            <li>It appears here; nothing is downloaded by Context Compiler</li>
          </ol>
        </RowDetail>
      )}
    </Item>
  );
}
