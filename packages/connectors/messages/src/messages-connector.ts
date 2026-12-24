import { chatDatabasePath } from '@eltjs/sdk-apple-messages';
import type { ImportScope } from '@eltjs/source-apple-macos/import-scope';
import { AppleMessagesSource } from '@eltjs/source-apple-messages/apple-messages-source';
import type { Choice } from '@workspace/connector/choice';
import { Connector } from '@workspace/connector/connector';

// The names in a row of AppleMessagesSource's chats stream. Messages stores no
// name for a chat as NULL or as an empty text.
type ChatRow = {
  readonly displayName: string | null;
  readonly chatIdentifier: string | null;
};

export default class MessagesConnector extends Connector {
  readonly datedBy = 'message date';
  protected readonly choices: readonly Choice[] = [
    {
      stream: 'chats',
      scope: 'collectionIds',
      title: 'chats',
      id: (row) => String(row.guid),
      label: (row: ChatRow) =>
        row.displayName === null || row.displayName === ''
          ? String(row.chatIdentifier)
          : row.displayName,
    },
  ];
  protected readonly unscoped = [];
  protected readonly storeCopies = [];

  protected sources(scope: ImportScope) {
    return [
      new AppleMessagesSource({
        path: chatDatabasePath(this.host.home),
        home: this.host.home,
        scope,
      }),
    ] as const;
  }
}
