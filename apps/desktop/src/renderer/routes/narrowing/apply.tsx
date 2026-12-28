import { FieldError } from '@zukhruf/shadcn';
import { ConfirmDialog, TheButton } from '@zukhruf/ui';
import { useState } from 'react';

import { useNarrowing } from './narrowing-context.ts';

// title: of the connector.
export function Apply({ title }: { readonly title: string }) {
  const {
    draft,
    changed,
    command: { answer, running, run },
  } = useNarrowing();
  const [asks, setAsks] = useState(false);
  if (!changed) return null;
  return (
    // It stays in view below a long list.
    <div className="sticky bottom-0 flex items-center justify-end gap-4 bg-background py-3">
      {/* A refusal can name hundreds of ids, and must not cover the page. */}
      <div className="max-h-24 overflow-y-auto wrap-anywhere">
        {answer?.kind === 'refused' && (
          <FieldError>The selection was not saved: {answer.message}</FieldError>
        )}
      </div>
      <TheButton
        loading={running}
        onClick={() => {
          setAsks(true);
        }}
      >
        Apply
      </TheButton>
      <ConfirmDialog
        open={asks}
        onOpenChange={setAsks}
        title={`Replace ${title}’s import?`}
        description={`The current import is removed, and ${title} imports again at once with this selection.`}
        confirmLabel="Replace"
        variant="default"
        onConfirm={() => {
          setAsks(false);
          run(draft);
        }}
      />
    </div>
  );
}
