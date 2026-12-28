import { Item, ItemActions } from '@zukhruf/shadcn';
import { StatusIndicator } from '@zukhruf/ui';

import { VoiceNotesMissingModel } from '../../../components/voice-notes-missing-model.tsx';
import { ModelChoice } from '../../setup/model-choice.tsx';
import { NeedLook } from './need-look.tsx';

export function VoiceNotesNeed() {
  return (
    <Item role="listitem">
      <NeedLook to="/setup" title="Voice notes">
        <StatusIndicator status="warning">
          <VoiceNotesMissingModel />, so voice notes are not transcribed
        </StatusIndicator>
      </NeedLook>
      <ItemActions className="max-w-1/2 flex-col items-end">
        <ModelChoice />
      </ItemActions>
    </Item>
  );
}
