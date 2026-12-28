import { ItemSeparator } from '@zukhruf/shadcn';
import { Fragment, useId } from 'react';

import type { Need } from '../../../../contract/needs.ts';
import { useNeeds } from '../../../feed-store.ts';
import { FailedNeed } from './failed-need.tsx';
import { GoogleNeed } from './google-need.tsx';
import { InstagramNeed } from './instagram-need.tsx';
import { PartialNeed } from './partial-need.tsx';
import { PermissionNeed } from './permission-need.tsx';
import { VoiceNotesNeed } from './voice-notes-need.tsx';

export function NeedsYou() {
  const needs = useNeeds();
  const headingId = useId();
  if (needs.length === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      <h3 id={headingId} className="ps-1 text-sm font-semibold">
        Needs you
      </h3>
      <div
        role="list"
        aria-labelledby={headingId}
        className="flex flex-col rounded-lg border"
      >
        {needs.map((need, index) => (
          <Fragment key={needKey(need)}>
            {/* Hidden, because a list holds only its items for a screen
                reader. */}
            {index > 0 && <ItemSeparator aria-hidden="true" className="my-0" />}
            <NeedRow need={need} />
          </Fragment>
        ))}
      </div>
    </section>
  );
}

function needKey(need: Need): string {
  switch (need.kind) {
    case 'permission':
      return `permission ${need.permission.permission}`;
    case 'voice-notes':
    case 'google':
    case 'instagram':
      return need.kind;
    case 'failed':
    case 'partial':
      return `connector ${need.connector.connector}`;
  }
}

function NeedRow({ need }: { readonly need: Need }) {
  switch (need.kind) {
    case 'permission':
      return (
        <PermissionNeed
          permission={need.permission.permission}
          stopped={need.stopped}
        />
      );
    case 'voice-notes':
      return <VoiceNotesNeed />;
    case 'google':
      return <GoogleNeed google={need.google} />;
    case 'instagram':
      return <InstagramNeed />;
    case 'failed':
      return <FailedNeed connector={need.connector} state={need.state} />;
    case 'partial':
      return <PartialNeed connector={need.connector} state={need.state} />;
  }
}
