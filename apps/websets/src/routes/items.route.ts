import { validate } from '@sdk-it/hono/runtime';
import type { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';

import { candidates, itemResource } from '../items.ts';
import store from '../store.ts';
import { ItemsCursor } from './items-cursor.ts';

export default function (router: Hono) {
  /**
   * @openapi listItems
   * @summary List a dataset's items
   * @tags items
   * @description The pages of a dataset that meet every criterion, each with its evaluations and fields, as Exa lists the items of a webset. An item reaches the API with the event that announces it.
   */
  router.get(
    '/v1/datasets/:id/items',
    validate((payload) => ({
      id: { select: payload.params.id, against: z.string() },
      limit: {
        select: payload.query.limit,
        against: z.coerce.number().int().min(1).max(100).default(20),
      },
      cursor: { select: payload.query.cursor, against: z.string().optional() },
    })),
    (c) => {
      const dataset = store.crawled().find(({ id }) => id === c.var.input.id);
      if (dataset === undefined) {
        throw new HTTPException(404, {
          message: 'No such dataset',
          cause: { code: 'not_found' },
        });
      }
      const ids = store.itemIds(dataset.id);
      const items = candidates(dataset).flatMap((page) => {
        const id = ids.get(page.url);
        return page.matches && id !== undefined ? [itemResource(id, page)] : [];
      });
      const { limit: size, cursor: given } = c.var.input;
      const offset = given === undefined ? 0 : ItemsCursor.parse(given).offset;
      const next = offset + size;
      return c.json({
        data: items.slice(offset, next),
        hasMore: next < items.length,
        nextCursor:
          next < items.length ? new ItemsCursor(next).toString() : null,
      });
    },
  );
}
