import {
  type TeamsConversation,
  teamsDirectory,
} from '@eltjs/sdk-microsoft-teams';
import type { ImportScope } from '@eltjs/source-apple-macos/import-scope';
import { TeamsSource } from '@eltjs/source-microsoft-teams/teams-source';
import {
  type Choice,
  type Rows,
  accounts,
  byId,
} from '@workspace/connector/choice';
import { Connector } from '@workspace/connector/connector';

// An account by its organization's first domain.
const account: Choice['label'] = (row) => {
  const domains = Array.isArray(row.tenantDomains) ? row.tenantDomains : [];
  return String(domains[0] ?? row.tenantId);
};

// A team or chat that Teams stores no name for, by its kind and id.
const unnamed = (name: string | null, kind: string, id: string): string => {
  if (name === null) return `${kind} ${id}`;
  return name;
};

// The rows of the streams a label reads, with TeamsSource's conversations
// typed as the SDK reads them.
type TeamsRows = {
  get(stream: 'conversations'): readonly TeamsConversation[] | undefined;
} & Rows;

// A conversation as Teams' chat list names it: a channel after its team, a
// team by its name, a chat by its topic or, without one, its members.
const conversation = (row: TeamsConversation, rows: TeamsRows): string => {
  if (row.type === 'Topic') {
    const team = rows.get('conversations')?.find(({ id }) => id === row.teamId);
    const channel = row.topic ?? 'channel';
    return team === undefined
      ? channel
      : `${team.teamName ?? team.topic ?? 'team'} / ${channel}`;
  }
  if (row.type === 'Space')
    return unnamed(row.teamName ?? row.topic, 'team', row.id);
  if (row.type === 'StreamOfNotes') return 'Notes';
  return unnamed(row.topic ?? row.title, row.type, row.id);
};

export default class TeamsConnector extends Connector {
  readonly datedBy = 'date sent';
  override readonly note =
    'Teams keeps only the messages it has loaded on this Mac, so older history is imported only once Teams loads it.';
  protected readonly choices: readonly Choice[] = [
    accounts(account),
    {
      stream: 'conversations',
      scope: 'collectionIds',
      title: 'conversations',
      id: byId,
      label: conversation,
    },
  ];
  protected readonly unscoped = [];
  protected readonly storeCopies = [];

  protected sources(scope: ImportScope) {
    return [
      new TeamsSource({
        directory: teamsDirectory(this.host.home),
        scope,
      }),
    ] as const;
  }
}
