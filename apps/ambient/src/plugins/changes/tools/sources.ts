import {
  type ZukhrufToolSet,
  defineTool,
} from '@deepagents/experimental/zukhruf';
import { z } from 'zod';

import type { Warehouse } from '../../../warehouse/warehouse.ts';

export default function sources(warehouse: Warehouse): ZukhrufToolSet[string] {
  return defineTool({
    description:
      "List the selected connectors and their connection errors. Each connector's views in marts start with its name; read marts.catalog to discover view and column descriptions.",
    inputSchema: z.object({}),
    execute: () =>
      warehouse.sources().map(({ name, error }) => ({ name, error })),
  });
}
