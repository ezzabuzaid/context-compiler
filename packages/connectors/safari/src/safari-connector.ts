import {
  type SafariProfile,
  safariContainer,
  safariDirectory,
} from '@eltjs/sdk-apple-safari';
import type { ImportScope } from '@eltjs/source-apple-macos/import-scope';
import { AppleSafariSource } from '@eltjs/source-apple-safari/apple-safari-source';
import { type Choice, byId } from '@workspace/connector/choice';
import { Connector } from '@workspace/connector/connector';

export default class SafariConnector extends Connector {
  readonly datedBy = 'visit time';
  override readonly note =
    'Profiles select history, windows, tab groups, tabs, recently closed tabs and downloads. Dates select history visits, and the pages and topics those visits reach.';
  protected readonly choices: readonly Choice[] = [
    {
      stream: 'profiles',
      scope: 'collectionIds',
      title: 'profiles',
      id: byId,
      // Safari stores no name (a NULL title) for the profile it starts with,
      // DefaultProfile.
      label: ({ title }: Pick<SafariProfile, 'title'>) => {
        if (title === null) return 'Default profile';
        return title;
      },
    },
  ];
  // Bookmarks, the Reading List and iCloud Tabs belong to no profile or date.
  protected readonly unscoped = [
    'bookmarks',
    'readingListItems',
    'cloudTabDevices',
    'cloudTabs',
    'cloudTabPositions',
    'cloudTabCloseRequests',
  ];
  protected readonly storeCopies = [];

  protected sources(scope: ImportScope) {
    return [
      new AppleSafariSource({
        directory: safariDirectory(this.host.home),
        container: safariContainer(this.host.home),
        scope,
      }),
    ] as const;
  }
}
