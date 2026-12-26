import type { LastingProblem } from '../../contract/alerts.ts';
import type { Commands } from '../commands.ts';
import type { MainWindow } from '../window.ts';
import type { Refusals } from './refusals.ts';

type Host = {
  readonly commands: Commands;
  readonly window: MainWindow;
  readonly refusals: Refusals;
};

// What the notification of a lasting problem is known by, and what its click
// and its buttons do.
export class ProblemNotice {
  readonly problem: LastingProblem;
  readonly #host: Host;

  constructor(problem: LastingProblem, host: Host) {
    this.problem = problem;
    this.#host = host;
  }

  // Without its since, which can move while the problem lasts. The kind goes
  // too, because contacts names a connector and a permission.
  get id(): string {
    const { problem } = this;
    return problem.kind === 'connector'
      ? `connector ${problem.connector}`
      : `permission ${problem.permission}`;
  }

  readonly open = (): void => {
    const { problem } = this;
    this.#host.window.open(
      problem.kind === 'connector'
        ? { kind: 'connector', connector: problem.connector }
        : { kind: 'setup' },
    );
  };

  // By their place in the notification.
  get buttons(): readonly {
    readonly text: string;
    readonly press: () => void;
  }[] {
    const { problem } = this;
    const { commands, window, refusals } = this.#host;
    return [
      problem.kind === 'connector'
        ? { text: 'Open', press: this.open }
        : {
            text: 'Open Settings',
            press: () => {
              void refusals.tell(
                'Could not open System Settings',
                commands.openPermissionSettings(problem.permission),
                window,
              );
            },
          },
      {
        text: 'Snooze 1 Day',
        press: () => {
          void refusals.tell(
            'Could not snooze',
            commands.snooze(problem),
            window,
          );
        },
      },
    ];
  }
}
