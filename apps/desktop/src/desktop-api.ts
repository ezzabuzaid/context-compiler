// The contract between the preload, which exposes it, and the page, which
// calls it. Each function is one command of the CLI; the page never names a
// channel.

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

export interface DesktopApi {
  // context-compiler status --json
  readonly status: () => Promise<readonly ConnectorStatus[]>;
}

declare global {
  interface Window {
    desktop: DesktopApi;
  }
}
