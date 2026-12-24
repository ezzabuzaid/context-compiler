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

// connectors: those that use the account, on or off. not-needed: all are off.
export type GoogleAccount = { readonly connectors: readonly string[] } & (
  | { readonly kind: 'not-needed' }
  | { readonly kind: 'ready' }
  // No OAuth client file was chosen yet.
  | { readonly kind: 'no-client' }
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'expired' }
);

// The sign-in of the user's browser. connectors and not-needed: as above.
export type InstagramSignIn = { readonly connectors: readonly string[] } & (
  | { readonly kind: 'not-needed' }
  | { readonly kind: 'ready' }
  | { readonly kind: 'signed-out' }
);
