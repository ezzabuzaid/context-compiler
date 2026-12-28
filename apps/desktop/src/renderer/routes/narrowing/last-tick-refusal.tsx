import { FieldError } from '@zukhruf/shadcn';

// Why a press left the last ticked option as it was, as the note of the list's
// section. list: the title.
export function LastTickRefusal({ list }: { readonly list: string }) {
  return (
    <FieldError>
      Keep at least one of the {list}. To import none, turn the connector off.
    </FieldError>
  );
}
