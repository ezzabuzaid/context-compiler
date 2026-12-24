import { FieldError } from '@zukhruf/shadcn';

import type { Answer } from '../../contract/desktop.ts';

// Why the last run of a command was refused, beside the control that ran it.
export function Refusal({
  answer,
}: {
  readonly answer: Answer<unknown> | null;
}) {
  return answer?.kind === 'refused' ? (
    <FieldError>{answer.message}</FieldError>
  ) : null;
}
