import { Checkbox, Field, FieldLabel } from '@zukhruf/shadcn';
import { type ComponentProps, useId } from 'react';

import { useNarrowing } from './narrowing-context.ts';

// label: a name from the user's own data, in any language.
export function ChoiceRow({
  label,
  ...props
}: Omit<ComponentProps<typeof Checkbox>, 'id' | 'disabled'> & {
  readonly label: string;
}) {
  const id = useId();
  const { disabled } = useNarrowing();
  return (
    <Field orientation="horizontal" data-disabled={disabled} className="px-3">
      <Checkbox id={id} disabled={disabled} {...props} />
      <FieldLabel htmlFor={id} className="min-w-0">
        {/* bdi: a right-to-left name still starts beside its box. */}
        <span className="min-w-0 flex-1 py-2 font-normal wrap-anywhere">
          <bdi>{label}</bdi>
        </span>
      </FieldLabel>
    </Field>
  );
}
