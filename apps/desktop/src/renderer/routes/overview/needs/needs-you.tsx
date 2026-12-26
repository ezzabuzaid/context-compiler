import { ItemGroup } from '@zukhruf/shadcn';
import { useId } from 'react';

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
      <h3 id={headingId} className="font-medium">
        Needs you
      </h3>
      <ItemGroup aria-labelledby={headingId}>
        {needs.map((need) => {
          switch (need.kind) {
            case 'permission': {
              const { permission } = need.permission;
              return (
                <PermissionNeed
                  key={`permission ${permission}`}
                  permission={permission}
                  stopped={need.stopped}
                />
              );
            }
            case 'voice-notes':
              return <VoiceNotesNeed key="voice-notes" />;
            case 'google':
              return <GoogleNeed key="google" google={need.google} />;
            case 'instagram':
              return <InstagramNeed key="instagram" />;
            case 'failed':
              return (
                <FailedNeed
                  key={`connector ${need.connector.connector}`}
                  connector={need.connector}
                  state={need.state}
                />
              );
            case 'partial':
              return (
                <PartialNeed
                  key={`connector ${need.connector.connector}`}
                  connector={need.connector}
                  state={need.state}
                />
              );
          }
        })}
      </ItemGroup>
    </section>
  );
}
