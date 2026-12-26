import {
  Item,
  ItemActions,
  ItemContent,
  ItemMedia,
  ItemTitle,
} from '@zukhruf/shadcn';
import { StatusIndicator } from '@zukhruf/ui';
import { Link } from 'react-router';

import { ConnectorIcon } from '../../../components/connector-icon.tsx';
import { VoiceNotesMissingModel } from '../../../components/voice-notes-missing-model.tsx';
import { ModelChoice } from '../../setup/model-choice.tsx';

export function VoiceNotesNeed() {
  return (
    <Item role="listitem" variant="outline">
      <ItemMedia>
        <ConnectorIcon title="Voice notes" size="default" />
      </ItemMedia>
      <ItemContent>
        <ItemTitle>
          <Link to="/setup">Voice notes</Link>
        </ItemTitle>
        <StatusIndicator status="warning">
          <VoiceNotesMissingModel />, so voice notes are not transcribed
        </StatusIndicator>
      </ItemContent>
      <ItemActions className="max-w-1/2 flex-col items-end">
        <ModelChoice />
      </ItemActions>
    </Item>
  );
}
