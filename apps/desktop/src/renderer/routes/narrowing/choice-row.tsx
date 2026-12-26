import { Checkbox, Field, FieldLabel } from '@zukhruf/shadcn';
import { type ComponentProps, useId } from 'react';

// label: a name from the user's own data, in any language.
export function ChoiceRow({
  label,
  ...props
}: Omit<ComponentProps<typeof Checkbox>, 'id'> & { readonly label: string }) {
  const id = useId();
  return (
    <Field orientation="horizontal">
      <Checkbox id={id} {...props} />
      <FieldLabel htmlFor={id} className="min-w-0">
        {/* bdi: a right-to-left name still starts beside its box. */}
        <span className="min-w-0 flex-1 py-1 font-normal wrap-anywhere">
          <bdi>{label}</bdi>
        </span>
      </FieldLabel>
    </Field>
  );
}
