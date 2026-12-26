import { JsonLinesDecoder } from '@zukhruf/json';
import { z } from 'zod';

import type { SyncOutcome } from '../../contract/desktop.ts';
import type { ChoiceList } from '../../contract/narrowing.ts';
import { narrowingScope } from './lines.ts';

// Each exported schema but failureLine reads how the run of a command ended: its
// exit code and what it printed.

const jsonLines = z.string().transform(async (stdout, context) => {
  try {
    return await Array.fromAsync(
      ReadableStream.from([stdout]).pipeThrough(new JsonLinesDecoder()),
    );
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    context.addIssue({ code: 'custom', message: error.message });
    return z.NEVER;
  }
});

// The CLI prints an answer that is one value over several lines.
const oneValue = z.string().transform((stdout, context): unknown => {
  try {
    return JSON.parse(stdout);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    context.addIssue({ code: 'custom', message: error.message });
    return z.NEVER;
  }
});

const choiceList: z.ZodType<ChoiceList> = z.object({
  scope: narrowingScope,
  options: z.array(z.object({ id: z.string(), label: z.string() })),
});

export const choiceLists = z
  .object({
    exitCode: z.literal(0),
    stdout: oneValue.pipe(z.array(choiceList)),
  })
  .transform(({ stdout }) => stdout);

export const rowCount = z
  .object({
    exitCode: z.literal(0),
    stdout: oneValue.pipe(z.object({ rows: z.int() })),
  })
  .transform(({ stdout }) => stdout.rows);

// A command that gives nothing back. What it prints is for other callers.
export const nothing = z
  .object({ exitCode: z.literal(0) })
  .transform(() => null);

// The last line of a command that failed: its error, in the CLI's words. Strict,
// because a status line can have an error too.
export const failureLine = z.strictObject({ error: z.string() });

export const failure = z
  .object({ stdout: jsonLines })
  .transform(({ stdout }) => stdout.at(-1))
  .pipe(failureLine);

const instant = z.iso.datetime({ offset: true });

const absent = z.undefined().optional();

const endTime = z.union([
  z.object({ endedAt: instant, end: absent }),
  z.object({ end: z.literal('unknown'), endedAt: absent }),
]);

const syncOutcome: z.ZodType<SyncOutcome> = z.union([
  z
    .object({
      connector: z.string(),
      kind: z.literal('loaded'),
      rows: z.int(),
    })
    .and(endTime),
  z
    .object({
      connector: z.string(),
      kind: z.literal('partial'),
      rows: z.int(),
      error: z.string(),
    })
    .and(endTime),
  z
    .object({
      connector: z.string(),
      kind: z.literal('failed'),
      error: z.string(),
      sameAsBefore: z.boolean(),
    })
    .and(z.union([endTime, z.object({ endedAt: absent, end: absent })])),
  z.object({
    connector: z.string(),
    kind: z.literal('stopped'),
    why: z.enum(['removed', 'interrupted']),
  }),
  z
    .object({
      connector: z.string(),
      kind: z.literal('stopped'),
      why: z.literal('superseded'),
      error: z.string(),
    })
    .and(endTime),
]);

// What a sync says of a connector beside its outcome. cleared: a stream loads
// again from the start, and the outcome follows. watched: background sync has
// the connector, so this sync runs no pass of it and gives no outcome.
const syncNote = z.object({
  connector: z.string(),
  status: z.enum(['cleared', 'watched']),
});

// A sync exits with 1 also when a connector did not load, and then a line says
// which. With no line, the sync itself failed.
export const syncLines = z
  .object({
    exitCode: z.literal([0, 1]),
    stdout: jsonLines.pipe(z.array(z.union([syncOutcome, syncNote]))),
  })
  .refine(({ exitCode, stdout }) => exitCode === 0 || stdout.length > 0)
  .transform(({ stdout }) => stdout);
