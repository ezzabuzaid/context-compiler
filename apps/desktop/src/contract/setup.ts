import type { Permission } from './connectors.ts';

export type PermissionStatus = {
  readonly permission: Permission;
  readonly granted: boolean;
  // The URL of its pane in System Settings, which main opens.
  readonly settings: string;
  // The connectors that need it, on or off.
  readonly connectors: readonly string[];
};

export type SpeechModel = {
  readonly id: string;
  readonly title: string;
  // The tool or app that keeps the model on this Mac.
  readonly source: string;
};

// connectors: those that have voice notes, on or off.
export type VoiceNotes = { readonly connectors: readonly string[] } & (
  | { readonly kind: 'no-model' }
  | {
      readonly kind: 'off';
      readonly models: readonly [SpeechModel, ...SpeechModel[]];
    }
  | {
      readonly kind: 'on';
      readonly chosen: SpeechModel;
      readonly others: readonly SpeechModel[];
    }
  // The chosen model, by its id, is not on this Mac any more, so nothing is
  // transcribed.
  | {
      readonly kind: 'chosen-missing';
      readonly chosen: string;
      readonly models: readonly SpeechModel[];
    }
);

// connectors: those that use the account, on or off. not-needed: none that is
// on reads from it.
export type GoogleAccount = { readonly connectors: readonly string[] } & (
  | { readonly kind: 'not-needed' }
  // A sign-in is stored, and Google has not refused it since. Whether Google
  // still accepts it is not known: only a request to Google tells that.
  | { readonly kind: 'signed-in' }
  // No OAuth client that Google accepts was chosen yet.
  | { readonly kind: 'no-client' }
  // No sign-in of the chosen client is stored that covers all that is read.
  | { readonly kind: 'signed-out' }
  // One is stored, but Google no longer accepts it.
  | { readonly kind: 'expired' }
);

// The sign-in of the user's browser. connectors: as above. not-needed: all are
// off.
export type InstagramSignIn = { readonly connectors: readonly string[] } & (
  | { readonly kind: 'not-needed' }
  // One is on, and the CLI cannot tell whether the browser is signed in.
  | { readonly kind: 'unknown' }
  | { readonly kind: 'ready' }
  | { readonly kind: 'signed-out' }
);
