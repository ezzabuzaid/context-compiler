import { hash } from 'node:crypto';
import { join } from 'node:path';

import type { ImportScope } from '@eltjs/source-apple-macos/import-scope';

import type { Selection } from './selection.ts';
import { isStrings } from './strings.ts';

function isImportScope(value: unknown): value is ImportScope {
  return (
    typeof value === 'object' &&
    value !== null &&
    (!('accountIds' in value) || isStrings(value.accountIds)) &&
    (!('collectionIds' in value) || isStrings(value.collectionIds)) &&
    (!('startAt' in value) || typeof value.startAt === 'string') &&
    (!('endAt' in value) || typeof value.endAt === 'string')
  );
}

function parseScope(text: string): ImportScope {
  const scope: unknown = JSON.parse(text);
  if (!isImportScope(scope)) throw new TypeError('Invalid stored scope');
  return scope;
}

export function parseRow(row: Record<string, unknown>): Selection {
  return {
    connector: String(row.connector),
    scope: parseScope(String(row.scope)),
    includeAttachments: row.include_attachments === 1,
  };
}

// The same choices give the same text, in whatever order they were made.
function scopeText({
  accountIds,
  collectionIds,
  startAt,
  endAt,
}: ImportScope): string {
  return JSON.stringify({
    accountIds: accountIds?.toSorted(),
    collectionIds: collectionIds?.toSorted(),
    startAt,
    endAt,
  });
}

// The values of a selection's row: connector, scope and include_attachments.
export function rowValues({
  connector,
  scope,
  includeAttachments,
}: Selection): [string, string, number] {
  return [connector, scopeText(scope), includeAttachments ? 1 : 0];
}

// An import's folder in its connector's folder is named by the first hex
// digits of the SHA-256 of its selection.
const keyDigits = 16;

export function importFolder(selection: Selection): string {
  const [connector, ...choices] = rowValues(selection);
  return join(
    connector,
    hash('sha256', JSON.stringify(choices)).slice(0, keyDigits),
  );
}
