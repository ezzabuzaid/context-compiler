import { z } from 'zod';

import store from './store.ts';
import { sql } from './warehouse.ts';

const storedPageRow = z.object({ inputUrl: z.string() });

// The pages that the crawl stored, by the starting URL that led to them.
function storedInputs(): ReadonlySet<string> {
  try {
    return new Set(
      sql.all`SELECT DISTINCT inputUrl FROM stored_pages`.map(
        (row) => storedPageRow.parse(row).inputUrl,
      ),
    );
  } catch (error) {
    if (Error.isError(error) && /^no such table/u.test(error.message)) {
      return new Set();
    }
    throw error;
  }
}

// How the crawl went for a page that a search found: read, failed with the
// reason of its last visit, or pending.
type SeedCrawl =
  | { readonly state: 'read' | 'pending' }
  | {
      readonly state: 'failed';
      readonly reason: string;
      readonly failedAt: string;
    };

// What the crawl has read and what it could not, when this is made.
export class CrawlProgress {
  readonly #read = storedInputs();
  readonly #failures = store.failures();

  seed(url: string): SeedCrawl {
    if (this.#read.has(url)) {
      return { state: 'read' };
    }
    const failure = this.#failures.get(url);
    return failure === undefined
      ? { state: 'pending' }
      : { state: 'failed', ...failure };
  }
}
