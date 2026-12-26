import { Field, FieldLabel, Item, Switch } from '@zukhruf/shadcn';
import { useId } from 'react';

import { useNarrowing } from './narrowing-context.ts';

export function Attachments() {
  const id = useId();
  const { draft, change } = useNarrowing();
  return (
    <Item variant="outline">
      <Field orientation="horizontal">
        <FieldLabel htmlFor={id}>Attachments</FieldLabel>
        <Switch
          id={id}
          checked={draft.attachments}
          onCheckedChange={(attachments) => {
            change({ attachments });
          }}
        />
      </Field>
    </Item>
  );
}
