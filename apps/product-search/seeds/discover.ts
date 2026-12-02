// Builds src/shops.json, the seed list of the Jordan product search: each
// .jo host whose product pages Common Crawl's newest index holds, and that is
// a shop, with how the crawl reads it. A shop that answers the WooCommerce
// Store API is read through it, since one request there gives 100 products
// and its pages give one each, as a merchant feed is read in place of a
// crawl. Any other shop whose product page declares a schema.org Product is
// read through its pages from its home page, whose robots.txt and sitemaps
// ListingReader follows. One product page per website gives false
// negatives, such as a category page or a timeout, so a run adds the shops
// it verifies to those that shops.json holds and removes none, as Nutch's
// injector merges seeds into its crawl database. A website that
// seeds/excluded.json names, such as a donation fund, is no retail shop: a
// run skips it and drops it from shops.json, as Nutch's URL filters drop a
// URL before the injector sees it. Common Crawl misses some shops, so a shop
// found in another way is added to shops.json by hand.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { Backoff, SemaphoreSlim, delay } from '@zukhruf/async';
import * as robots from 'robots-parser';
import { z } from 'zod';

import { WebProduct } from '@eltjs/sdk-web-product';

// robots-parser 3.0.1 (its latest release) is CommonJS, but its index.d.ts
// declares `export default` over `module.exports = function`, so TypeScript
// types the namespace's default as the module, while Node gives
// module.exports, the parser, as the default. Copied from elt's crawler
// (docs/copied-code.md).
const loaded: unknown = robots.default;
if (!isRobotsParser(loaded))
  throw new TypeError('robots-parser did not load as a function');
const robotsParser = loaded;
function isRobotsParser(
  value: unknown,
): value is typeof robots.default.default {
  return typeof value === 'function';
}

const userAgent = 'JordanProductSearch/0.1 (seed discovery)';
const headers = { 'user-agent': userAgent };

const Shops = z.array(
  z.object({ input: z.string(), kind: z.enum(['store-api', 'pages']) }),
);
type Shop = z.infer<typeof Shops>[number];
type Verdict =
  | { readonly host: string; readonly shop: Shop }
  | { readonly host: string; readonly skipped: string };

// The index server of Common Crawl answers 400, 502, 503 and 504 under load
// (on 2026-11-28 page 3 answered 400, then 200 to the same request), and can
// close a 200 response in the middle of a line; it asks for one request at a
// time. A body that complete refuses is read again, as a 5xx is.
const backoff = new Backoff({
  initial: 10_000,
  multiplier: 2,
  max: 120_000,
  jitter: { kind: 'equal' },
});
async function index(
  api: string,
  query: URLSearchParams,
  complete: (body: string) => boolean,
): Promise<string> {
  for (let retries = 0; ; retries++) {
    const response = await fetch(`${api}?${query}`, { headers });
    // A page with no capture answers 404.
    if (response.status === 404) return '';
    const body = response.ok ? await response.text() : null;
    if (body !== null && complete(body)) return body;
    const failure =
      body === null
        ? `${response.status} ${response.statusText}`
        : `a body cut after ${body.length} characters`;
    if (
      retries === 5 ||
      ![200, 400, 429, 500, 502, 503, 504].includes(response.status)
    )
      throw new Error(failure);
    await delay(backoff.duration(retries), {
      clock: globalThis,
      signal: undefined,
    });
  }
}

const Collections = z.array(
  z.object({ id: z.string(), 'cdx-api': z.string() }),
);
const Pages = z.object({ pages: z.number() });
const Capture = z.object({ url: z.string() });

const collections = await fetch('https://index.commoncrawl.org/collinfo.json', {
  headers,
});
const [newest] = Collections.parse(await collections.json());
if (newest === undefined) throw new Error('Common Crawl lists no index');
const api = newest['cdx-api'];

const query = new URLSearchParams({ url: '*.jo', output: 'json', fl: 'url' });
query.append('filter', '=status:200');
query.append('filter', '=mime:text/html');
const { pages } = Pages.parse(
  JSON.parse(
    await index(
      api,
      new URLSearchParams([...query, ['showNumPages', 'true']]),
      (body) => body.endsWith('}'),
    ),
  ),
);

// A product page's path names it, such as /product/<slug> or /p/<id>.
const productPath = /\/(?:products?|shop|store|item|p)\/[^/?#]+/i;
const preferred = /\/products?\//i;
// How much a URL looks like one product's page: a /product/ or /products/
// path, then no query, then a longer last segment, since a product's slug,
// such as 10m-high-speed-hdmi-cable, is longer than a list's, such as compare.
const likeness = ({ pathname, search }: URL) => ({
  preferred: preferred.test(pathname),
  plain: search === '',
  slug: pathname.replace(/\/$/, '').replace(/^.*\//, '').length,
});
const likelier = (url: URL, than: URL) => {
  const [a, b] = [likeness(url), likeness(than)];
  if (a.preferred !== b.preferred) return a.preferred;
  if (a.plain !== b.plain) return a.plain;
  return a.slug > b.slug;
};
// The website of a URL: www.<host> and <host> are one.
const website = ({ hostname }: URL) =>
  hostname.toLowerCase().replace(/^www\./, '');
const shopSite = ({ input }: Shop) => website(new URL(input));

const Excluded = z.array(z.object({ website: z.string(), reason: z.string() }));
const excluded = new Set(
  Excluded.parse(
    JSON.parse(
      await readFile(join(import.meta.dirname, 'excluded.json'), 'utf8'),
    ),
  ).map((exclusion) => exclusion.website),
);
const shopsPath = join(import.meta.dirname, '../src/shops.json');
const held = Shops.parse(JSON.parse(await readFile(shopsPath, 'utf8'))).filter(
  (shop) => !excluded.has(shopSite(shop)),
);
// The likeliest product page of each website.
const samples = new Map<string, URL>();
const failedPages: number[] = [];
for (const page of Array(pages).keys()) {
  const text = await index(
    api,
    new URLSearchParams([...query, ['page', String(page)]]),
    (body) => body.endsWith('\n'),
  ).catch((error: unknown) => {
    failedPages.push(page);
    console.error(
      `index page ${page}: ${Error.isError(error) ? error.message : String(error)}`,
    );
    return '';
  });
  for (const line of text.split('\n')) {
    if (line === '') continue;
    const url = URL.parse(Capture.parse(JSON.parse(line)).url);
    if (url === null || !productPath.test(url.pathname)) continue;
    const site = website(url);
    if (excluded.has(site)) continue;
    const sample = samples.get(site);
    if (sample === undefined || likelier(url, sample)) samples.set(site, url);
  }
  await delay(1_000, { clock: globalThis, signal: undefined });
}

const StoreProducts = z
  .array(
    z.object({
      id: z.number(),
      prices: z.object({ currency_code: z.string() }),
    }),
  )
  .min(1);

const get = (url: string) =>
  fetch(url, { headers, signal: AbortSignal.timeout(30_000) });

async function verify(host: string, sample: URL): Promise<Verdict> {
  // robots.txt names the origin that the host redirects to, such as www.
  const robotsResponse = await get(new URL('/robots.txt', sample).href);
  // A robots.txt that answers a server error disallows the whole site (RFC
  // 9309 2.3.1.4); Google reads a 429 the same way, and elt's crawler holds
  // such an origin. A 4xx allows it all.
  if (robotsResponse.status >= 500 || robotsResponse.status === 429)
    return {
      host,
      skipped: `robots.txt answers ${robotsResponse.status}`,
    };
  const origin = new URL(robotsResponse.url).origin;
  const rules = robotsParser(
    robotsResponse.url,
    robotsResponse.ok ? await robotsResponse.text() : '',
  );
  const allowed = (url: string) => rules.isAllowed(url, userAgent) !== false;

  const storeApi = `${origin}/wp-json/wc/store/v1/products`;
  if (allowed(storeApi)) {
    const response = await get(`${storeApi}?per_page=1`);
    if (response.ok && response.headers.get('content-type')?.includes('json')) {
      const products = StoreProducts.safeParse(
        // A body that is not JSON is no Store API.
        await response.json().catch((error: unknown) => {
          if (error instanceof SyntaxError) return null;
          throw error;
        }),
      );
      if (products.success)
        return {
          host,
          shop: { input: `${storeApi}?per_page=100`, kind: 'store-api' },
        };
    }
  }

  const { pathname, search } = sample;
  const page = new URL(pathname + search, origin).href;
  if (!allowed(page)) return { host, skipped: `robots.txt disallows ${page}` };
  const response = await get(page);
  if (!response.ok)
    return { host, skipped: `${page} answers ${response.status}` };
  const at = Date.parse(response.headers.get('date') ?? '');
  const product = WebProduct.read(
    await response.text(),
    response.url,
    Number.isNaN(at) ? Date.now() : at,
  );
  if (product === null)
    return {
      host,
      skipped: `no Store API and no schema.org Product on ${response.url}`,
    };
  return {
    host,
    shop: { input: `${new URL(response.url).origin}/`, kind: 'pages' },
  };
}

// One request at a time to each host; four hosts at once.
const hostsAtOnce = new SemaphoreSlim(4);
const verdicts = await Promise.all(
  [...samples].map(async ([host, sample]): Promise<Verdict> => {
    using _ = await hostsAtOnce.acquire({ signal: undefined });
    try {
      return await verify(host, sample);
    } catch (error) {
      // fetch fails with a TypeError whose cause names the network error,
      // and AbortSignal.timeout with a TimeoutError; any other error is a
      // fault of this program.
      if (error instanceof TypeError)
        return {
          host,
          skipped: `unreachable: ${Error.isError(error.cause) ? error.cause.message : error.message}`,
        };
      if (error instanceof DOMException && error.name === 'TimeoutError')
        return { host, skipped: `unreachable: ${error.message}` };
      throw error;
    }
  }),
);

const shops = new Map(held.map((shop) => [shopSite(shop), shop]));
const before = shops.size;
for (const verdict of verdicts)
  if ('shop' in verdict && !shops.has(shopSite(verdict.shop)))
    shops.set(shopSite(verdict.shop), verdict.shop);
const sorted = [...shops.values()].toSorted((a, b) =>
  a.input.localeCompare(b.input),
);
await writeFile(shopsPath, `${JSON.stringify(sorted, null, 2)}\n`);

const storeApiShops = sorted.filter((shop) => shop.kind === 'store-api');
const pagesShops = sorted.filter((shop) => shop.kind === 'pages');

console.log(
  `${newest.id}: ${pages - failedPages.length} of ${pages} index pages read`,
);
if (failedPages.length > 0)
  console.log(`index pages not read: ${failedPages.join(', ')}`);
console.log(`${samples.size} hosts with product-shaped URLs`);
console.log(`${sorted.length - before} shops added to the ${before} held`);
console.log(
  `${sorted.length} shops: ${storeApiShops.length} through the Store API, ${pagesShops.length} through their pages`,
);
for (const verdict of verdicts.toSorted((a, b) => a.host.localeCompare(b.host)))
  if ('skipped' in verdict)
    console.log(`skipped ${verdict.host}: ${verdict.skipped}`);
