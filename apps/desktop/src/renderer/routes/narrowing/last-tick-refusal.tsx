import { FieldError, Item } from '@zukhruf/shadcn';

// Why a press left the last ticked option as it was. list: the title.
export function LastTickRefusal({ list }: { readonly list: string }) {
  return (
    <Item>
      <FieldError>
        Keep at least one of the {list}. To import none, turn the connector off.
      </FieldError>
    </Item>
  );
}
