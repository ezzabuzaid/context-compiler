import { Item, ItemContent, ItemMedia, ItemTitle } from '@zukhruf/shadcn';

import { ConnectorIcon } from '../../components/connector-icon.tsx';
import { useGoogleAccount } from '../../feed-store.ts';
import { GoogleAccountAction } from './google-account-action.tsx';
import { GoogleAccountState } from './google-account-state.tsx';
import { OpenGoogleCloudButton } from './open-google-cloud-button.tsx';
import { Optional } from './optional.tsx';
import { RowDetail } from './row-detail.tsx';
import { RowState } from './row-state.tsx';

export function GoogleAccountRow() {
  const google = useGoogleAccount();
  if (google.kind === 'ended') return null;
  return (
    <Item role="listitem">
      <ItemMedia>
        <ConnectorIcon title="Google account" size="default" />
      </ItemMedia>
      <ItemContent>
        <ItemTitle>
          Google account <Optional />
        </ItemTitle>
        <RowState>
          <GoogleAccountState />
        </RowState>
      </ItemContent>
      <GoogleAccountAction variant="default" />
      {google.kind === 'no-client' && (
        <RowDetail>
          <ol className="flex list-decimal flex-col gap-1.5 ps-4 marker:text-muted-foreground">
            <li>
              <div className="flex flex-wrap items-center gap-2">
                <span className="me-auto">
                  Create a Desktop app OAuth client in Google Cloud
                </span>
                <OpenGoogleCloudButton />
              </div>
            </li>
            <li>Choose its client_secret.json</li>
            <li>Sign in when the browser opens</li>
          </ol>
        </RowDetail>
      )}
    </Item>
  );
}
