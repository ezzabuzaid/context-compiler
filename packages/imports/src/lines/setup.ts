import type { Permission } from '@workspace/connector/connector';

export type PermissionStatus = {
  readonly permission: Permission;
  readonly granted: boolean;
  // The URL of its pane in System Settings.
  readonly settings: string;
  // The connectors that need it, on or off.
  readonly connectors: readonly string[];
};

type SpeechModel = {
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
// on reads from it. signed-in: one is stored, and Google has not refused it
// since; whether Google still accepts it, only a request to Google tells.
// no-client: no OAuth client that Google accepts was chosen yet. signed-out: no
// sign-in of the chosen client is stored that covers all that is read. expired:
// one is stored, but Google no longer accepts it.
export type GoogleAccount = {
  readonly connectors: readonly string[];
  readonly kind:
    'not-needed' | 'signed-in' | 'no-client' | 'signed-out' | 'expired';
};

// The sign-in of the user's browser. connectors: as above. not-needed: all are
// off. unknown: one is on, and the CLI cannot tell whether the browser is signed
// in.
export type InstagramSignIn = {
  readonly connectors: readonly string[];
  readonly kind: 'not-needed' | 'unknown' | 'ready' | 'signed-out';
};
