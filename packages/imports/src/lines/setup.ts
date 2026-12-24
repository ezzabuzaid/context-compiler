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

// connectors: those that use the account, on or off. not-needed: all are off.
export type GoogleAccount = {
  readonly connectors: readonly string[];
  readonly kind:
    'not-needed' | 'ready' | 'no-client' | 'signed-out' | 'expired';
};

// The sign-in of the user's browser. connectors and not-needed: as above.
export type InstagramSignIn = {
  readonly connectors: readonly string[];
  readonly kind: 'not-needed' | 'ready' | 'signed-out';
};
