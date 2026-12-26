// A calendar day on this Mac's clock, as YYYY-MM-DD.
type Day = string;

export type Ids = readonly [string, ...string[]];

// What is saved of a connector's narrowing. null: no choice. since and until
// are both imported whole. attachments: whether the import copies files.
export type Narrowing = {
  readonly accountIds: Ids | null;
  readonly collectionIds: Ids | null;
  readonly since: Day | null;
  readonly until: Day | null;
  readonly attachments: boolean;
};

type Scope = 'accountIds' | 'collectionIds';

// What a connector can be narrowed by, known without a read of its app.
export type Narrowable = {
  // At most one for each scope. none: what no choice in it imports.
  readonly lists: readonly {
    readonly scope: Scope;
    readonly title: string;
    readonly none: 'everything' | 'nothing';
  }[];
  // What since and until select by; null: its records have no date.
  readonly datedBy: string | null;
  // false: attachments changes nothing.
  readonly storesFiles: boolean;
};

// The options of the list of the same scope: what the app has now, and each
// saved id that it no longer has, with the id as its label.
export type ChoiceList = {
  readonly scope: Scope;
  readonly options: readonly { readonly id: string; readonly label: string }[];
};
