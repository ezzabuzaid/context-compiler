import { Fragment, useId } from 'react';

import type { NeedRow } from '../../../../contract/needs.ts';
import {
  GroupedList,
  GroupedListSeparator,
} from '../../../components/grouped-list.tsx';
import { useNeedRows } from '../../../feed-store.ts';
import { FailedNeed } from './failed-need.tsx';
import { GoogleNeed } from './google-need.tsx';
import { InstagramNeed } from './instagram-need.tsx';
import { PartialNeed } from './partial-need.tsx';
import { PermissionsNeed } from './permissions-need.tsx';
import { VoiceNotesNeed } from './voice-notes-need.tsx';
import { WarehouseNeed } from './warehouse-need.tsx';

export function NeedsYou() {
  const needs = useNeedRows();
  const headingId = useId();
  if (needs.length === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      <h3 id={headingId} className="ps-1 text-sm font-semibold">
        Needs you
      </h3>
      <GroupedList aria-labelledby={headingId}>
        {needs.map((need, index) => (
          <Fragment key={needKey(need)}>
            {index > 0 && <GroupedListSeparator />}
            <Row need={need} />
          </Fragment>
        ))}
      </GroupedList>
    </section>
  );
}

function needKey(need: NeedRow): string {
  switch (need.kind) {
    case 'permissions':
    case 'warehouse':
    case 'voice-notes':
    case 'google':
    case 'instagram':
      return need.kind;
    case 'failed':
    case 'partial':
      return `connector ${need.connector.connector}`;
  }
}

function Row({ need }: { readonly need: NeedRow }) {
  switch (need.kind) {
    case 'permissions':
      return <PermissionsNeed first={need.missing[0].permission.permission} />;
    case 'warehouse':
      return <WarehouseNeed />;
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
