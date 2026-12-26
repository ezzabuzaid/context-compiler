export type Row = Record<string, unknown>;

export function isRow(value: unknown): value is Row {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
export type Rows = ReadonlyMap<string, readonly Row[]>;

// A stream listing the accounts or collections an import can be narrowed to.
export type Choice = {
  readonly stream: string;
  readonly scope: 'accountIds' | 'collectionIds';
  readonly title: string;
  // Set when an import that chooses none of it loads none of its records;
  // without it, that import loads those of all.
  readonly none?: 'nothing';
  id(row: Row): string;
  // null: the app has no name for it, so its id labels it.
  label(row: Row, rows: Rows): string | null;
};

export const name = (row: Row): string | null =>
  typeof row.name === 'string' && row.name !== '' ? row.name : null;
export const byId = (row: Row) => String(row.id);

export const accounts = (label: Choice['label']): Choice => ({
  stream: 'accounts',
  scope: 'accountIds',
  title: 'accounts',
  id: byId,
  label,
});

// Collection names repeat across accounts, such as a Notes folder per account.
export const collections = (stream: string, title: string): Choice => ({
  stream,
  scope: 'collectionIds',
  title,
  id: byId,
  label: (row, rows) => {
    const account = rows
      .get('accounts')
      ?.find(({ id }) => id === row.accountId);
    return account === undefined
      ? name(row)
      : `${name(account) ?? byId(account)} / ${name(row) ?? byId(row)}`;
  },
});
