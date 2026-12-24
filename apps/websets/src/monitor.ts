import { z } from 'zod';

// What a monitor checks: a page, whose extracted text it compares; a web
// search, whose new pages it reports; or a dataset, whose search it runs
// again, so that the pages it finds join the dataset.
export type Target =
  | { readonly page: string }
  | { readonly search: { readonly query: string; readonly count: number } }
  | { readonly dataset: string };

// What a consumer asks: a target to check on a cron, as Exa's monitors and
// TinyFish's Monitor check theirs.
export type MonitorDefinition = {
  readonly name: string;
  readonly target: Target;
  readonly cron: string;
};

// A definition as api.sqlite keeps it, after the route validated it.
export const storedMonitorDefinition: z.ZodType<MonitorDefinition> = z.object({
  name: z.string(),
  target: z.union([
    z.strictObject({ page: z.string() }),
    z.strictObject({
      search: z.object({ query: z.string(), count: z.number() }),
    }),
    z.strictObject({ dataset: z.string() }),
  ]),
  cron: z.string(),
});
