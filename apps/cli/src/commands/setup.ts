import {
  cancel,
  confirm,
  intro,
  isCancel,
  log,
  multiselect,
  outro,
  spinner,
  text,
} from '@clack/prompts';
import {
  type Command as Declaration,
  InvalidArgumentError,
  Option,
} from 'commander';

import type { ImportScope } from '@eltjs/source-apple-macos/import-scope';
import type { ChoiceOptions, Connector } from '@workspace/connector/connector';
import { type DayBound, since, until } from '@workspace/connector/day-bound';
import { type Selection, selectionProblems } from '@workspace/settings';

import { Command, type Output } from './command.ts';

type Narrowed = {
  connector: Connector;
  scope: { -readonly [K in keyof ImportScope]: ImportScope[K] };
  includeAttachments: boolean;
};

// setup --connector notes --collection <id> --since 2025-01-01 --connector
// mail: commander reads flags in order, so each narrowing flag applies to the
// --connector before it. Connectors it does not name stay as they are. Without
// --connector, a person at a terminal answers prompts instead.
export class SetupCommand extends Command {
  readonly name = 'setup';
  readonly summary =
    'Turn connectors on and narrow any of them, leaving the others as they are; prompts when no --connector is given';
  readonly #flagged: Narrowed[] = [];

  protected configure(declaration: Declaration): void {
    const current = (flag: string) => {
      const selection = this.#flagged.at(-1);
      if (selection === undefined)
        throw new InvalidArgumentError(
          `--${flag} must follow the --connector it narrows`,
        );
      return selection;
    };
    const narrow =
      (flag: 'account' | 'collection') =>
      (id: string): string => {
        const { scope: narrowed } = current(flag);
        const scope = flag === 'account' ? 'accountIds' : 'collectionIds';
        narrowed[scope] = [...(narrowed[scope] ?? []), id];
        return id;
      };
    const date =
      (bound: DayBound) =>
      (value: string): string => {
        const { scope } = current(bound.flag);
        const instant = bound.parse(value);
        if (instant === null) throw new InvalidArgumentError('Use YYYY-MM-DD');
        scope[bound.key] = instant;
        return value;
      };
    declaration
      .addOption(
        new Option(
          '--connector <connector>',
          'a connector to turn on, with everything unless the flags after it narrow it; repeat for more',
        ).choices(this.imports.names),
      )
      .addOption(
        new Option(
          '--account <id>',
          'import only this account of the --connector before it',
        ).argParser(narrow('account')),
      )
      .addOption(
        new Option(
          '--collection <id>',
          'import only this folder, mailbox, chat, calendar, list, profile or category of the --connector before it',
        ).argParser(narrow('collection')),
      )
      .addOption(
        new Option(
          '--since <date>',
          "import records of the --connector before it from this day (YYYY-MM-DD, on this Mac's clock)",
        ).argParser(date(since)),
      )
      .addOption(
        new Option(
          '--until <date>',
          "import records of the --connector before it through this day (YYYY-MM-DD, on this Mac's clock)",
        ).argParser(date(until)),
      )
      .option(
        '--no-attachments',
        'import the --connector before it without attachment files',
      )
      .option('--sync', 'sync right after saving');
    declaration.on('option:connector', (name: string) => {
      this.#flagged.push({
        connector: this.imports.connector(name),
        scope: {},
        includeAttachments: true,
      });
    });
    declaration.on('option:no-attachments', () => {
      current('no-attachments').includeAttachments = false;
    });
  }

  protected async run(
    declaration: Declaration,
    interactive: boolean,
  ): Promise<Output | undefined> {
    if (this.#flagged.length > 0)
      return this.#fromFlags(declaration.opts().sync === true, interactive);
    if (!interactive)
      throw new Error('Name the connectors to import with --connector');
    await this.#fromPrompts();
    return undefined;
  }

  async #fromFlags(
    sync: boolean,
    interactive: boolean,
  ): Promise<Output | undefined> {
    const selections = this.#flagged.map(
      ({ connector, scope, includeAttachments }) => ({
        connector: connector.name,
        scope,
        includeAttachments,
      }),
    );
    const uncleared = await this.#select(selections);
    // A sync clears again what this could not, and reports itself.
    if (sync) {
      await this.sync(undefined, interactive);
      return undefined;
    }
    return {
      data: { connectors: selections, uncleared },
      text: () =>
        [
          `Saved ${this.#flagged.map(({ connector, scope }) => connector.titled(scope)).join(', ')}.`,
          ...uncleared.map(({ error }) => error),
        ].join('\n'),
    };
  }

  // Saves the selections, and gives each connector whose earlier rows are still
  // in the warehouse, with why. Those leave exit status 1, since nothing of the
  // new selection loads until a later run clears them.
  async #select(
    selections: readonly Selection[],
  ): Promise<readonly { connector: string; error: string }[]> {
    const uncleared = await this.imports.select(selections, this.signal);
    if (uncleared.length > 0) process.exitCode = 1;
    return uncleared.map(({ connector, error }) => ({
      connector,
      error: error.message,
    }));
  }

  // Which connectors, then which of them to narrow and how. Each chosen
  // connector is opened first, so macOS asks for access now and a refusal is
  // named. A connector that is unticked is turned off and keeps its import; one
  // that was off starts from the selection it kept. Cancelling saves nothing;
  // once saved, declining only skips the sync.
  async #fromPrompts(): Promise<void> {
    const { enabled, disabled } = this.imports.saved();
    const previous = new Map(
      [...enabled, ...disabled].map((selection) => [
        selection.connector,
        selection,
      ]),
    );
    const ticked = this.imports.connectors.filter(({ name }) =>
      enabled.some(({ connector }) => connector === name),
    );
    intro('Context Compiler setup');
    const chosen = await multiselect<Connector>({
      message: 'Which connectors should be imported?',
      signal: this.signal,
      options: this.imports.connectors.map((connector) => ({
        value: connector,
        label: connector.title,
      })),
      initialValues: ticked,
      required: true,
    });
    if (isCancel(chosen)) {
      cancelled();
      return;
    }

    const checking = spinner();
    checking.start('Checking access');
    const choices = new Map<Connector, ChoiceOptions[]>();
    const denied: string[] = [];
    for (const connector of chosen)
      try {
        choices.set(connector, await connector.listChoices(this.signal));
      } catch (error) {
        if (this.signal.aborted && error === this.signal.reason) throw error;
        denied.push(
          `${connector.title}: ${Error.isError(error) ? error.message : String(error)}`,
        );
      }
    checking.stop(
      `Checked access to ${chosen.map(({ title }) => title).join(', ')}`,
    );
    for (const warning of denied) log.warn(warning);

    const narrowable = chosen.filter(
      (connector) =>
        choices.get(connector)?.some(({ options }) => options.length > 0) ===
          true || connector.datedBy !== null,
    );
    const narrowing =
      narrowable.length === 0
        ? []
        : await multiselect<Connector>({
            message: 'Narrow any connector? (leave empty to narrow none)',
            signal: this.signal,
            options: narrowable.map((connector) => ({
              value: connector,
              label: connector.title,
            })),
            initialValues: narrowable.filter(
              ({ name }) =>
                Object.keys(previous.get(name)?.scope ?? {}).length > 0,
            ),
            required: false,
          });
    if (isCancel(narrowing)) {
      cancelled();
      return;
    }

    const selections: Selection[] = [];
    for (const connector of chosen) {
      const includeAttachments =
        previous.get(connector.name)?.includeAttachments ?? true;
      if (!narrowing.includes(connector)) {
        selections.push({
          connector: connector.name,
          scope: {},
          includeAttachments,
        });
        continue;
      }
      const scope = await this.#narrow(
        connector,
        choices.get(connector) ?? [],
        previous.get(connector.name)?.scope ?? {},
      );
      if (scope === null) {
        cancelled();
        return;
      }
      selections.push({ connector: connector.name, scope, includeAttachments });
    }
    const uncleared = await this.#select(selections);
    this.imports.disable(
      ticked
        .filter((connector) => !chosen.includes(connector))
        .map(({ name }) => name),
    );

    for (const { error } of uncleared) log.warn(error);

    const sync = await confirm({
      message: 'Sync now?',
      signal: this.signal,
    });
    outro(
      `Saved ${selections.map(({ connector, scope }) => this.imports.connector(connector).titled(scope)).join(', ')}.`,
    );
    if (sync === true) await this.sync(undefined, true);
  }

  async #narrow(
    connector: Connector,
    choices: readonly ChoiceOptions[],
    previous: ImportScope,
  ): Promise<ImportScope | null> {
    const { title, datedBy } = connector;
    const scope: Narrowed['scope'] = {};
    for (const choice of choices) {
      if (choice.options.length === 0) continue;
      const ids = await multiselect<string>({
        message: `${title}: ${choice.title} (leave empty for ${choice.none === 'nothing' ? 'none' : 'all'})`,
        signal: this.signal,
        options: choice.options.map(({ id, label }) => ({ value: id, label })),
        initialValues: (previous[choice.scope] ?? []).filter((id) =>
          choice.options.some((option) => option.id === id),
        ),
        required: false,
      });
      if (isCancel(ids)) return null;
      if (ids.length > 0)
        scope[choice.scope] = [...(scope[choice.scope] ?? []), ...ids];
    }
    if (datedBy !== null)
      for (const bound of [since, until]) {
        const saved = previous[bound.key];
        const answer = await text({
          message: `${title}: ${datedBy} ${bound.flag} (YYYY-MM-DD, leave empty for no limit)`,
          signal: this.signal,
          initialValue: saved === undefined ? '' : bound.show(saved),
          validate: (value) =>
            value === undefined || value === '' || bound.parse(value) !== null
              ? undefined
              : 'Use YYYY-MM-DD',
        });
        if (isCancel(answer)) return null;
        const instant = answer ? bound.parse(answer) : null;
        if (instant !== null) scope[bound.key] = instant;
      }
    const [problem] = selectionProblems(
      [{ connector: connector.name, scope, includeAttachments: true }],
      () => connector,
    );
    if (problem !== undefined) {
      log.warn(`${problem}; try again.`);
      return this.#narrow(connector, choices, previous);
    }
    return scope;
  }
}

function cancelled(): void {
  cancel('Setup cancelled; nothing changed.');
  process.exitCode = 130;
}
