// The contract between the preload, which exposes it, and the page, which
// calls it. Each function is one message; the page never names a channel.

// The state of the newest pass that was not stopped; never: no such pass yet.
type ShownState = 'never' | 'succeeded' | 'partial' | 'failed' | 'running';

type StreamStatus = {
  readonly stream: string;
  readonly state: ShownState;
  readonly lastSuccessAt: string | null;
  readonly currentAsOf: string | null;
};

// A connector that is off or was never set up. The CLI also prints the
// selection it kept, which the page does not show.
type DisabledConnector = {
  readonly connector: string;
  readonly title: string;
  readonly enabled: false;
};

// An enabled connector and what its passes loaded.
type EnabledConnector = {
  readonly connector: string;
  readonly title: string;
  readonly enabled: true;
  readonly selection: string;
  readonly state: ShownState;
  readonly completedAt: string | null;
  readonly lastSuccessAt: string | null;
  readonly currentAsOf: string | null;
  readonly error: string | null;
  readonly streams: readonly StreamStatus[];
};

export type ConnectorStatus = DisabledConnector | EnabledConnector;

// A connector as the settings alone know it, with nothing of its passes.
export type KnownConnector = {
  readonly connector: string;
  readonly title: string;
  readonly enabled: boolean;
};

// The connectors by name, in the order the CLI lists them.
export type Status =
  | { readonly kind: 'connecting' }
  | {
      readonly kind: 'live';
      readonly connectors: ReadonlyMap<string, ConnectorStatus>;
    }
  // The history of the passes is in the warehouse, so nothing is claimed of it.
  | {
      readonly kind: 'unreachable';
      readonly error: string;
      readonly connectors: ReadonlyMap<string, KnownConnector>;
    }
  // The CLI process that feeds the status ended or printed a bad line.
  | { readonly kind: 'ended'; readonly message: string };

// A whole status replaces the one before it; changed replaces one connector.
export type StatusChange =
  Status | { readonly kind: 'changed'; readonly connector: ConnectorStatus };

export interface DesktopApi {
  // The whole status first, then each change. Returns its unsubscribe.
  readonly onStatus: (listener: (change: StatusChange) => void) => () => void;
  // Starts the feed again, only from 'ended' or 'unreachable'.
  readonly retryStatus: () => Promise<void>;
}

declare global {
  interface Window {
    desktop: DesktopApi;
  }
}
