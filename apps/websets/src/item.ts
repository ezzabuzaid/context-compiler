import { z } from 'zod';

// How one criterion went for one page: not judged yet, a call that failed,
// or the model's answer with its reasoning and the sentence that decides,
// as Exa's Websets give an evaluation.
export type Evaluation =
  | { readonly criterion: string; readonly state: 'pending' }
  | {
      readonly criterion: string;
      readonly state: 'failed';
      readonly error: string;
    }
  | {
      readonly criterion: string;
      readonly state: 'judged';
      readonly satisfied: 'yes' | 'no' | 'unclear';
      readonly reasoning: string;
      readonly quote: string | null;
    };

// One field of a page that meets every criterion: not read yet, a call that
// failed, or its value with the sentence that states it.
export type FieldResult =
  | { readonly state: 'pending' }
  | { readonly state: 'failed'; readonly error: string }
  | {
      readonly state: 'read';
      readonly value: unknown;
      readonly quote: string | null;
    };

// An item as the API gives it: a page of a dataset, with the id that the
// event log gave it, where it came from, how each criterion went, and its
// fields.
export type Item = {
  readonly id: string;
  readonly url: string;
  readonly title: string | null;
  readonly source: 'search' | 'page' | 'list';
  readonly loadedAt: string;
  readonly evaluations: readonly Evaluation[];
  readonly fields: Readonly<Record<string, FieldResult>>;
};

// An item as the event log keeps it.
export const storedItem: z.ZodType<Item> = z.object({
  id: z.string(),
  url: z.string(),
  title: z.string().nullable(),
  source: z.enum(['search', 'page', 'list']),
  loadedAt: z.string(),
  evaluations: z.array(
    z.discriminatedUnion('state', [
      z.object({ criterion: z.string(), state: z.literal('pending') }),
      z.object({
        criterion: z.string(),
        state: z.literal('failed'),
        error: z.string(),
      }),
      z.object({
        criterion: z.string(),
        state: z.literal('judged'),
        satisfied: z.enum(['yes', 'no', 'unclear']),
        reasoning: z.string(),
        quote: z.string().nullable(),
      }),
    ]),
  ),
  fields: z.record(
    z.string(),
    z.discriminatedUnion('state', [
      z.object({ state: z.literal('pending') }),
      z.object({ state: z.literal('failed'), error: z.string() }),
      z.object({
        state: z.literal('read'),
        value: z.unknown(),
        quote: z.string().nullable(),
      }),
    ]),
  ),
});
