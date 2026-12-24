import { z } from 'zod';

// A field that the API extracts from every item: text, a number, an ISO 8601
// date, a URL, or one of its options.
export type Field =
  | {
      readonly name: string;
      readonly description: string;
      readonly format: 'text' | 'number' | 'date' | 'url';
    }
  | {
      readonly name: string;
      readonly description: string;
      readonly format: 'options';
      readonly options: readonly string[];
    };

// What a consumer asks: the pages that meet every criterion, found by a web
// search, given as pages, or linked from lists, each with the fields to
// extract, as Exa's Websets take a search with criteria, imports and
// enrichments.
export type Definition = {
  readonly title: string;
  readonly search?: { readonly query: string; readonly count: number };
  readonly criteria: readonly { readonly description: string }[];
  readonly pages: readonly string[];
  readonly lists: readonly string[];
  readonly fields: readonly Field[];
};

// A definition as api.sqlite keeps it, after the route validated it.
export const storedDefinition: z.ZodType<Definition> = z.object({
  title: z.string(),
  search: z.object({ query: z.string(), count: z.number() }).optional(),
  criteria: z.array(z.object({ description: z.string() })),
  pages: z.array(z.string()),
  lists: z.array(z.string()),
  fields: z.array(
    z.discriminatedUnion('format', [
      z.object({
        name: z.string(),
        description: z.string(),
        format: z.enum(['text', 'number', 'date', 'url']),
      }),
      z.object({
        name: z.string(),
        description: z.string(),
        format: z.literal('options'),
        options: z.array(z.string()),
      }),
    ]),
  ),
});
