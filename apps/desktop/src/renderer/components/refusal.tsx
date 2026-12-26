import { FieldError } from '@zukhruf/shadcn';

import type { Answer } from '../../contract/desktop.ts';

// Why the last run of a command was refused, beside the control that ran it.
// It can name a file, whose path has no space to break a line at.
export function Refusal({
  answer,
}: {
  readonly answer: Answer<unknown> | null;
}) {
  return answer?.kind === 'refused' ? (
    <div className="wrap-anywhere">
      <FieldError>{answer.message}</FieldError>
    </div>
  ) : null;
}
