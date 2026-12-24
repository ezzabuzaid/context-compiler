import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';

const cursorSchema = z.object({ offset: z.number().int().nonnegative() });

// An items cursor is the offset of its page, opaque to the consumer.
export class ItemsCursor {
  readonly offset: number;

  constructor(offset: number) {
    this.offset = offset;
  }

  static parse(given: string): ItemsCursor {
    let parsed;
    try {
      parsed = cursorSchema.safeParse(
        JSON.parse(Buffer.from(given, 'base64url').toString()),
      );
    } catch (error) {
      if (!(error instanceof SyntaxError)) {
        throw error;
      }
    }
    if (parsed?.success !== true) {
      throw new HTTPException(400, {
        message: 'The cursor is not one that this API gave',
        cause: { code: 'invalid_cursor' },
      });
    }
    return new ItemsCursor(parsed.data.offset);
  }

  toString(): string {
    return Buffer.from(JSON.stringify({ offset: this.offset })).toString(
      'base64url',
    );
  }
}
