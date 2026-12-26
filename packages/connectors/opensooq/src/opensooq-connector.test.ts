import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { SemaphoreSlim } from '@zukhruf/async';
import { TemporaryFiles } from '@zukhruf/fs';
import { Msw } from '@zukhruf/testing/msw';
import { Postgres } from '@zukhruf/testing/postgres';
import { HttpResponse, http } from 'msw';
import postgres from 'postgres';

import { postgresSession, warehouse } from '@eltjs/elt-postgresql';
import { MacOSDocumentParser } from '@eltjs/source-apple-macos/macos-document-parser';
import { Settings, openSettingsDatabase } from '@workspace/settings';

import manifest from '../package.json' with { type: 'json' };
import OpenSooqConnector from './opensooq-connector.ts';

const msw = new Msw();

// This package's folder, which holds its manifest.
const folder = fileURLToPath(new URL('..', import.meta.url));

// The warehouses of the tests, each a database cloned from a template where
// elt-postgresql's warehouse declaration is applied, as the CLI applies it
// before a pass (#6879).
const warehouses = new Postgres({ environment: process.env }).template({
  key: warehouse.statements.join(';\n'),
  build: async ({ connectionString }) => {
    await using sql = postgres(connectionString, {
      max: 1,
      onnotice: () => {},
    });
    await warehouse.apply(postgresSession(sql), { rows: 'replace' });
  },
});

// The rows a query gives in the warehouse at url, on a session of its own.
async function query(
  url: string,
  text: string,
): Promise<Record<string, unknown>[]> {
  await using sql = postgres(url, { max: 1, onnotice: () => {} });
  return (await sql.unsafe(text)).map((row) =>
    Object.fromEntries(Object.entries(row)),
  );
}

function connector(url: string): OpenSooqConnector {
  // OpenSooq reads nothing through EventKit.
  return new OpenSooqConnector(
    {
      warehouse: url,
      clock: globalThis,
      documentParser: new MacOSDocumentParser(),
      home: '',
      env: {},
      eventKitHelper: '',
      admission: new SemaphoreSlim(1),
    },
    { ...manifest.contextCompiler, group: 'web', folder },
  );
}

// A trimmed copy of the hidden menu of https://jo.opensooq.com/en on 2026-10-30.
const menu =
  '<div class="hidden" aria-hidden="true" id="megaMenuRaw"><a href="/en/cars">Autos</a><a href="/en/cars/motorcycles">Motorcycles</a><a href="/en/property">Property</a><a href="/en/property/apartments-for-rent">Apartments for Rent</a></div>';

// A trimmed copy of a listing object that a live listing page embedded on 2026-10-26.
function listing(id: string, name: string, price: string) {
  return {
    '@context': 'https://schema.org',
    '@type': 'Motorcycle',
    name,
    sku: Number(id),
    url: `http://jo.opensooq.com/en/search/${id}`,
    image: {
      '@type': 'ImageObject',
      contentUrl: `https://opensooq-imagesv2.os-cdn.com/previews/700x0/${id}.webp`,
      contentLocation: 'Amman, Jordan',
      datePublished: '25-10-2026',
    },
    offers: {
      '@type': 'Offer',
      availability: 'https://schema.org/InStock',
      price,
      priceCurrency: 'JOD',
    },
  };
}

// OpenSooq Jordan as the import sees it: the home page with its menu, two
// categories with one listing each, and no robots.txt. The interception's
// requests hold every request the import sends, to any host; a request to
// another host is an error.
function openSooq() {
  const listings: Record<string, ReturnType<typeof listing>> = {
    '287909010': listing('287909010', 'TARO RANGER 401cc', '1500'),
    '287909020': listing('287909020', 'Apartment in Abdoun', '450'),
  };
  const categories: Record<string, string> = {
    '/en/cars/motorcycles': '287909010',
    '/en/property/apartments-for-rent': '287909020',
  };
  return msw.intercept(
    http.get('https://jo.opensooq.com/*', ({ request }) => {
      const { pathname } = new URL(request.url);
      if (pathname === '/robots.txt')
        return new HttpResponse(null, { status: 404 });
      if (pathname === '/en')
        return HttpResponse.html(
          `<html><body><nav><a href="/en/cars">Autos</a></nav>${menu}</body></html>`,
        );
      const id = categories[pathname];
      if (id !== undefined)
        return HttpResponse.html(
          `<html><body><main><a href="/en/search/${id}">Listing</a></main></body></html>`,
        );
      const object = listings[pathname.replace('/en/search/', '')];
      if (object !== undefined)
        return HttpResponse.html(
          `<html><head><script type="application/ld+json">${JSON.stringify(object)}</script></head><body></body></html>`,
        );
      return new HttpResponse(null, { status: 404 });
    }),
  );
}

test('an import with no category chosen loads the categories alone, and requests no category page', async (t) => {
  await using scratch = await new TemporaryFiles().directory('opensooq-');
  await using database = await warehouses.database({ signal: t.signal });
  await using wire = openSooq();
  const opensooq = connector(database.connectionString);
  {
    using database = openSettingsDatabase(join(scratch.path, 'Imports'));
    Settings.declaration.apply(database, { rows: 'keep' });
  }
  using settings = new Settings(join(scratch.path, 'Imports'));
  const selection = {
    connector: opensooq.name,
    scope: {},
    includeAttachments: false,
  };
  settings.select([selection], {
    facts: () => opensooq,
  });

  const outcome = await opensooq.import(settings, selection, t.signal);

  assert.deepEqual(outcome, { status: 'imported' });
  assert.equal(settings.connectionFailure(selection), undefined);
  const [categories] = await query(
    database.connectionString,
    'SELECT count(*)::int AS count FROM marts.opensooq_opensooq_categories',
  );
  assert.ok(Number(categories?.count) > 0);
  assert.deepEqual(
    await query(
      database.connectionString,
      'SELECT count(*)::int AS count FROM marts.opensooq_opensooq_listings',
    ),
    [{ count: 0 }],
  );
  assert.deepEqual(
    [
      ...new Set(wire.requests.map((request) => new URL(request.url).pathname)),
    ].sort(),
    ['/en', '/robots.txt'],
  );
});

test('setup offers the categories of OpenSooq Jordan, each under its top-level category', async (t) => {
  await using _wire = openSooq();

  // Listing choices loads nothing, so no warehouse answers at this address.
  const [categories] = await connector(
    'postgres://localhost/unused',
  ).listChoices(t.signal);

  assert.deepEqual(categories?.options, [
    { id: 'https://jo.opensooq.com/en/cars', label: 'Autos' },
    {
      id: 'https://jo.opensooq.com/en/cars/motorcycles',
      label: 'Autos / Motorcycles',
    },
    { id: 'https://jo.opensooq.com/en/property', label: 'Property' },
    {
      id: 'https://jo.opensooq.com/en/property/apartments-for-rent',
      label: 'Property / Apartments for Rent',
    },
  ]);
});

test('an import of the categories chosen in setup loads their listings and the categories, from jo.opensooq.com alone', async (t) => {
  await using scratch = await new TemporaryFiles().directory('opensooq-');
  await using database = await warehouses.database({ signal: t.signal });
  await using wire = openSooq();
  const opensooq = connector(database.connectionString);
  const [categories] = await opensooq.listChoices(t.signal);
  const chosen = (categories?.options ?? [])
    .filter(({ label }) => label.includes(' / '))
    .map(({ id }) => id);
  {
    using database = openSettingsDatabase(join(scratch.path, 'Imports'));
    Settings.declaration.apply(database, { rows: 'keep' });
  }
  using settings = new Settings(join(scratch.path, 'Imports'));
  const selection = {
    connector: opensooq.name,
    scope: { collectionIds: chosen },
    includeAttachments: false,
  };
  settings.select([selection], {
    facts: () => opensooq,
  });

  const outcome = await opensooq.import(settings, selection, t.signal);

  assert.deepEqual(outcome, { status: 'imported' });
  assert.deepEqual(
    await query(
      database.connectionString,
      'SELECT status FROM marts.sync_attempts',
    ),
    [{ status: 'succeeded' }],
  );
  assert.deepEqual(
    await query(
      database.connectionString,
      'SELECT "inputUrl", title, price, currency FROM marts.opensooq_opensooq_listings ORDER BY id',
    ),
    [
      {
        inputUrl: 'https://jo.opensooq.com/en/cars/motorcycles',
        title: 'TARO RANGER 401cc',
        price: 1500,
        currency: 'JOD',
      },
      {
        inputUrl: 'https://jo.opensooq.com/en/property/apartments-for-rent',
        title: 'Apartment in Abdoun',
        price: 450,
        currency: 'JOD',
      },
    ],
  );
  assert.deepEqual(
    await query(
      database.connectionString,
      'SELECT count(*)::int AS count FROM marts.opensooq_opensooq_categories',
    ),
    [{ count: 4 }],
  );
  assert.deepEqual(
    [...new Set(wire.requests.map((request) => new URL(request.url).host))],
    ['jo.opensooq.com'],
  );
  assert.deepEqual(
    [
      ...new Set(
        wire.requests.map((request) => request.headers.get('user-agent')),
      ),
    ],
    [null],
  );
  // The HTTP cache is the import's own, so it goes with the import.
  assert.ok(existsSync(join(settings.directory(selection), 'web-http.sqlite')));
});

test('an import of a category that is no URL cannot load, and is cleared all the same, so a right category loads', async (t) => {
  await using scratch = await new TemporaryFiles().directory('opensooq-');
  await using database = await warehouses.database({ signal: t.signal });
  const opensooq = connector(database.connectionString);
  const root = join(scratch.path, 'Imports');
  {
    using database = openSettingsDatabase(root);
    Settings.declaration.apply(database, { rows: 'keep' });
  }
  using settings = new Settings(root);
  const of = (category: string) => ({
    connector: opensooq.name,
    scope: { collectionIds: [category] },
    includeAttachments: true,
  });
  const select = (category: string) =>
    settings.select([of(category)], { facts: () => opensooq });
  const right = 'https://jo.opensooq.com/en/cars/motorcycles';
  await using _wire = openSooq();
  select('autos');
  const refused = await opensooq.import(settings, of('autos'), t.signal);
  select(right);

  await opensooq.clear(t.signal);
  settings.replaced.cleared(of('autos'));
  await opensooq.import(settings, of(right), t.signal);

  assert.strictEqual(refused.status, 'unconnected');
  assert.match(String(refused.error), /autos is not an http or https URL/);
  assert.deepEqual(
    await query(
      database.connectionString,
      'SELECT count(*)::int AS count FROM marts.opensooq_opensooq_listings',
    ),
    [{ count: 1 }],
  );
});

test('a clear of an import of chosen categories removes the listings too, with no request to the site', async (t) => {
  await using scratch = await new TemporaryFiles().directory('opensooq-');
  await using database = await warehouses.database({ signal: t.signal });
  const opensooq = connector(database.connectionString);
  const root = join(scratch.path, 'Imports');
  {
    using database = openSettingsDatabase(root);
    Settings.declaration.apply(database, { rows: 'keep' });
  }
  using settings = new Settings(root);
  const selection = {
    connector: opensooq.name,
    scope: { collectionIds: ['https://jo.opensooq.com/en/cars/motorcycles'] },
    includeAttachments: true,
  };
  settings.select([selection], { facts: () => opensooq });
  const rows = () =>
    query(
      database.connectionString,
      `SELECT (SELECT count(*)::int FROM marts.opensooq_opensooq_listings) AS listings,
         (SELECT count(*)::int FROM marts.opensooq_opensooq_categories) AS categories`,
    );
  {
    await using _wire = openSooq();
    await opensooq.import(settings, selection, t.signal);
  }
  const loaded = await rows();

  await using wire = openSooq();
  await opensooq.clear(t.signal);
  const cleared = { rows: await rows(), requests: wire.requests.length };
  await opensooq.import(settings, selection, t.signal);

  assert.deepEqual(loaded, [{ listings: 1, categories: 4 }]);
  assert.deepEqual(cleared, {
    rows: [{ listings: 0, categories: 0 }],
    requests: 0,
  });
  assert.deepEqual(await rows(), loaded);
});
