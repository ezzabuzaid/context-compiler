import type { StatusLine } from '../src/contract/feed.ts';

// What the CLI does when the app follows the status. follows prints its lines
// and stays, and fails prints them and then fails with message. misprints is
// the one kind whose JSON the types do not hold to the contract, because the
// app's schema must refuse it.
type Script =
  | { readonly kind: 'follows'; readonly lines: readonly StatusLine[] }
  | { readonly kind: 'misprints'; readonly json: unknown }
  | {
      readonly kind: 'fails';
      readonly lines: readonly StatusLine[];
      readonly message: string;
    }
  | { readonly kind: 'hangs' };

// What the CLI does with a command. hangs shows the look while it runs.
export type CommandAnswer =
  // lines: the JSON it prints. then: what the feed prints because of it, before
  // its bookmark; empty: it reads what it read before.
  | {
      readonly kind: 'prints';
      readonly lines: readonly unknown[];
      readonly then: readonly StatusLine[];
    }
  | { readonly kind: 'refuses'; readonly message: string }
  | { readonly kind: 'hangs' };

// A named state of the page, and how to get there.
export type State = {
  // The path of the page, such as /connectors/mail.
  readonly route: string;
  readonly feed: Script;
  // By the command line without --json, such as 'enable mail'. The CLI refuses
  // a command that is not here.
  readonly answers: Readonly<Record<string, CommandAnswer>>;
  // What to type in the search box of the sidebar.
  readonly search?: string;
  // The buttons, switches and checkboxes to press, by their accessible names.
  readonly press: readonly string[];
  // What proves that the page shows the state. name: a part of its accessible
  // name or of its text, which gives an alert or a status no name.
  readonly shows: {
    readonly role: 'alert' | 'button' | 'heading' | 'list' | 'status';
    readonly name: string;
  };
};
