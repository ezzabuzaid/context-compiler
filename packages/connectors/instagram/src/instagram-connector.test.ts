import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { SemaphoreSlim } from '@zukhruf/async';
import { TemporaryFiles } from '@zukhruf/fs';
import {
  Fixed,
  LeaderFirst,
  NoEviction,
  Pool,
  PoolWorkers,
} from '@zukhruf/pool';
import { Command, ExitError } from '@zukhruf/process';
import { Msw } from '@zukhruf/testing/msw';
import { Postgres } from '@zukhruf/testing/postgres';
import { HttpResponse, http } from 'msw';
import postgres from 'postgres';

import { type DocumentParser, Pipeline } from '@eltjs/elt';
import {
  PostgresSyncHistory,
  postgresSession,
  warehouse,
} from '@eltjs/elt-postgresql';
import { ScratchMac } from '@eltjs/sdk-chromium-cookies/testing';
import { ImageFormat } from '@eltjs/source-apple-macos/image-format';
import { MacOSDocumentParser } from '@eltjs/source-apple-macos/macos-document-parser';
import { VisionWorker } from '@eltjs/source-apple-macos/vision';
import { visionKind } from '@eltjs/source-apple-macos/vision-kind';

import manifest from '../package.json' with { type: 'json' };
import InstagramConnector from './instagram-connector.ts';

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

// Listing choices and declaring an import load nothing, so no warehouse
// answers at this address.
const unused = 'postgres://localhost/unused';

function connector(
  documentParser: DocumentParser,
  home: string,
  url: string,
): InstagramConnector {
  // Instagram reads nothing through EventKit.
  return new InstagramConnector(
    {
      warehouse: url,
      clock: globalThis,
      home,
      env: {},
      documentParser,
      eventKitHelper: '',
      admission: new SemaphoreSlim(1),
    },
    { ...manifest.contextCompiler, group: 'web', folder },
  );
}

const session = {
  sessionid: '1691%3Asession',
  csrftoken: 'csrf-token',
  ds_user_id: '1691',
};

// A Mac whose Dia is signed in to Instagram.
async function signedInMac() {
  const mac = await ScratchMac.create();
  const password = randomUUID();
  mac.safeStorage('Dia Safe Storage', 'Dia', password);
  mac.cookies(
    'Dia/User Data/Default',
    password,
    Object.entries(session).map(([name, value]) => ({
      host: '.instagram.com',
      name,
      value,
      days: 300,
    })),
    // The connector checks the expiry against the real clock, so the cookies
    // are of a year that clock does not reach.
    new Date('2999-01-01T00:00:00Z'),
  );
  return mac;
}

// A PNG of the given line of text, drawn by AppKit, or a blank one; copied
// from the Messages source's test.
async function renderedText(path: string, text: string | null) {
  const run = await new Command(
    '/usr/bin/osascript',
    [
      '-l',
      'JavaScript',
      '-e',
      `ObjC.import('AppKit');
    const image = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(null, 640, 160, 8, 4, true, false, $.NSDeviceRGBColorSpace, 0, 0);
    const context = $.NSGraphicsContext.graphicsContextWithBitmapImageRep(image);
    $.NSGraphicsContext.saveGraphicsState;
    $.NSGraphicsContext.setCurrentContext(context);
    $.NSColor.whiteColor.setFill;
    $.NSRectFill($.NSMakeRect(0, 0, 640, 160));
    const text = ${JSON.stringify(text)};
    if (text !== null) {
      const attributes = $.NSMutableDictionary.alloc.init;
      attributes.setObjectForKey($.NSFont.systemFontOfSize(40), $.NSFontAttributeName);
      attributes.setObjectForKey($.NSColor.blackColor, $.NSForegroundColorAttributeName);
      $(text).drawAtPointWithAttributes($.NSMakePoint(20, 60), attributes);
    }
    context.flushGraphics;
    $.NSGraphicsContext.restoreGraphicsState;
    image.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $()).writeToFileAtomically(${JSON.stringify(path)}, true);`,
    ],
    { env: process.env, clock: globalThis },
  ).run();
  if (run.exitCode !== 0) throw new ExitError('osascript', run);
}

const cdn = 'https://scontent.cdninstagram.com';
const image = (id: string) => ({
  url: `${cdn}/v/t51.2885-15/${id}_n.jpg?oh=signature`,
  width: 640,
  height: 160,
});
const images = (id: string) => ({ candidates: [image(id)] });

const hive = { pk: '44555906095', username: 'hivefitnationgym' };
const tokens = `<html><script>s.handle({"define":[["DTSGInitialData",[],{"token":"dtsg-token"},258],["LSD",[],{"token":"lsd-token"},323]]})</script></html>`;

/**
 * instagram.com and its image CDN, stubbed below fetch with msw, for a
 * signed-in session that follows Hive and one other account: Hive's grid
 * holds one carousel whose slides are the images given. Lists Hive does not
 * have answer empty, as Instagram answers them; anything else fails the test.
 */
function instagram(slides: ReadonlyMap<string, Buffer>) {
  const page = (edges: unknown[]) => ({
    edges,
    page_info: { end_cursor: null, has_next_page: false },
  });
  const carousel = {
    pk: '4000396333676604349',
    code: 'DeEQ0U9kau9',
    taken_at: 1791104426,
    media_type: 8,
    product_type: 'carousel_container',
    image_versions2: images([...slides.keys()][0] ?? ''),
    video_versions: null,
    accessibility_caption: null,
    caption: {
      text: 'Our October schedules are now available.',
      created_at: 1791104429,
    },
    caption_is_edited: false,
    like_count: 54,
    comment_count: 0,
    like_and_view_counts_disabled: false,
    timeline_pinned_user_ids: [hive.pk],
    user: hive,
    coauthor_producers: [],
    usertags: null,
    location: null,
    carousel_media: [...slides.keys()].map((id) => ({
      pk: id,
      media_type: 1,
      image_versions2: images(id),
      video_versions: null,
      accessibility_caption: null,
    })),
  };
  const answers: Record<string, () => unknown> = {
    PolarisProfilePageContentQuery: () => ({
      data: {
        user: {
          ...hive,
          full_name: 'Hive Fit Nation',
          biography: '',
          external_url: null,
          bio_links: [],
          category: 'Gym/Physical Fitness Center',
          is_private: false,
          is_verified: false,
          is_business: true,
          follower_count: 9100,
          following_count: 3,
          media_count: 1,
          total_clips_count: 0,
          city_name: 'Amman',
          address_street: null,
          hd_profile_pic_url_info: { url: image('avatar').url },
        },
      },
    }),
    PolarisProfilePostsTabContentQuery_connection: () => ({
      data: {
        xdt_api__v1__feed__user_timeline_graphql_connection: page([
          { node: carousel },
        ]),
      },
    }),
    PolarisProfileReelsTabContentQuery_connection: () => ({
      data: { fetch__XDTUserDict: { clips_connection: page([]) } },
    }),
    PolarisProfileRepostsTabContentQuery: () => ({
      data: {
        fetch__XDTUserDict: {
          user_reposts_timeline: {
            repost_grid_items: [],
            repost_more_available: false,
            repost_next_max_id: null,
          },
        },
      },
    }),
    PolarisProfileTaggedTabContentQuery_connection: () => ({
      data: { xdt_api__v1__usertags__user_id__feed_connection: page([]) },
    }),
    PolarisProfileStoryHighlightsTrayContentQuery: () => ({
      data: { highlights: { edges: [] } },
    }),
    PolarisStoriesV3HighlightsPageQuery: () => ({
      data: { xdt_api__v1__feed__reels_media__connection: page([]) },
    }),
  };
  const signed = (request: Request) =>
    (request.headers.get('cookie') ?? '').includes(
      `sessionid=${session.sessionid}`,
    );
  return msw.intercept(
    http.get('https://www.instagram.com/', ({ request }) =>
      signed(request)
        ? new HttpResponse(tokens, { headers: { 'content-type': 'text/html' } })
        : new HttpResponse(null, { status: 403 }),
    ),
    http.get(
      `https://www.instagram.com/api/v1/friendships/${session.ds_user_id}/following/`,
      ({ request }) =>
        signed(request)
          ? Response.json({
              users: [
                {
                  ...hive,
                  full_name: 'Hive Fit Nation',
                  is_private: false,
                  is_verified: false,
                  profile_pic_url: image('avatar').url,
                },
                {
                  pk: '555',
                  username: 'propertyplus.jo',
                  full_name: '',
                  is_private: false,
                  is_verified: false,
                  profile_pic_url: image('pp').url,
                },
              ],
              has_more: false,
              status: 'ok',
            })
          : new HttpResponse(null, { status: 403 }),
    ),
    http.post(
      'https://www.instagram.com/graphql/query',
      async ({ request }) => {
        const form = new URLSearchParams(await request.text());
        const answer = answers[form.get('fb_api_req_friendly_name') ?? ''];
        if (
          !signed(request) ||
          form.get('fb_dtsg') !== 'dtsg-token' ||
          answer === undefined
        )
          return new HttpResponse(null, { status: 403 });
        return Response.json(answer());
      },
    ),
    http.get(`${cdn}/*`, ({ request }) => {
      const id = /\/([^/]+)_n\.jpg$/.exec(new URL(request.url).pathname)?.[1];
      const bytes = id === undefined ? undefined : slides.get(id);
      return bytes === undefined
        ? new HttpResponse(null, { status: 404 })
        : new HttpResponse(bytes, { headers: { 'content-type': 'image/png' } });
    }),
  );
}

test('setup offers the accounts the browser’s Instagram account follows, by username and name', async (t) => {
  await using mac = await signedInMac();
  await using _wire = instagram(new Map());

  const [profiles] = await connector(
    new MacOSDocumentParser(),
    mac.path,
    unused,
  ).listChoices(t.signal);

  assert.deepEqual(profiles?.options, [
    { id: '44555906095', label: 'hivefitnationgym (Hive Fit Nation)' },
    { id: '555', label: 'propertyplus.jo' },
  ]);
});

test('an everything import keeps each followed profile once across overlapping pages', async (t) => {
  await using mac = await signedInMac();
  await using imports = await new TemporaryFiles().directory(
    'instagram-partitions-',
  );
  const repeated = {
    pk: '6720734023',
    username: 'repeated',
    full_name: 'Before rename',
    is_private: false,
    is_verified: false,
    profile_pic_url: image('repeated').url,
  };
  // Instagram controls which accounts repeat in its live following pages.
  // Replay that overlap over HTTP, including a repeat within one page;
  // the browser session, connector and validation are real.
  // A page containing only repeats must not hide the final page's account.
  const pages = new Map([
    [null, { users: [repeated, repeated], has_more: true, next_max_id: '50' }],
    [
      '50',
      {
        users: [{ ...repeated, full_name: 'After rename' }],
        has_more: true,
        next_max_id: '100',
      },
    ],
    [
      '100',
      {
        users: [{ ...repeated, ...hive, full_name: 'Hive Fit Nation' }],
        has_more: false,
      },
    ],
  ]);
  await using _wire = msw.intercept(
    http.get(
      'https://www.instagram.com/',
      () =>
        new HttpResponse(tokens, { headers: { 'content-type': 'text/html' } }),
    ),
    http.get(
      `https://www.instagram.com/api/v1/friendships/${session.ds_user_id}/following/`,
      ({ request }) => {
        const page = pages.get(new URL(request.url).searchParams.get('max_id'));
        assert.ok(page, 'the connector must follow the returned cursor');
        return HttpResponse.json({ ...page, status: 'ok' });
      },
    ),
  );
  const instagramConnector = connector(
    new MacOSDocumentParser(),
    mac.path,
    unused,
  );

  await using wiring = await instagramConnector.connections(
    imports.path,
    {
      connector: instagramConnector.name,
      scope: {},
      includeAttachments: false,
    },
    t.signal,
  );
  const {
    connections: [connection],
  } = wiring;
  const catalog = await connection.source.discover({ signal: t.signal });
  const { unconfigured } = connection.configure(catalog);
  const [profiles] = await instagramConnector.listChoices(t.signal);

  assert.deepEqual(unconfigured, []);
  assert.deepEqual(
    connection.source.coverage(catalog.get('profiles')).selection,
    { profileIds: ['6720734023', '44555906095'] },
  );
  assert.deepEqual(profiles?.options, [
    { id: '6720734023', label: 'repeated (After rename)' },
    { id: '44555906095', label: 'hivefitnationgym (Hive Fit Nation)' },
  ]);
});

test('an import that keeps attachments, as setup does by default, makes the text on a timetable slide searchable', async (t) => {
  await using database = await warehouses.database({ signal: t.signal });
  await using vision = await new TemporaryFiles().directory(
    'instagram-vision-',
  );
  // The Vision pool on a store of the test's own: a Pool sends the reads and
  // a PoolWorkers offers the worker.
  await using _vision = new PoolWorkers({
    kind: visionKind,
    store: join(vision.path, 'store.sqlite'),
    clock: globalThis,
    size: new Fixed(1),
    startup: new LeaderFirst(),
    eviction: new NoEviction(),
    create: () =>
      new VisionWorker(
        fileURLToPath(
          import.meta.resolve('@eltjs/source-apple-macos/vision-worker'),
        ),
        { env: process.env, clock: globalThis },
      ),
  });
  await using ocr = new Pool({
    kind: visionKind,
    store: join(vision.path, 'store.sqlite'),
    clock: globalThis,
  });
  await using mac = await signedInMac();
  const slides = new Map<string, Buffer>();
  for (const [id, text] of [
    ['40003963336766043490', 'BodyPump 06:30 Hasan'],
    ['40003963336766043491', null],
  ] as const) {
    const path = join(mac.path, `${id}.png`);
    await renderedText(path, text);
    slides.set(id, readFileSync(path));
  }
  await using _wire = instagram(slides);
  await using imports = await new TemporaryFiles().directory(
    'instagram-import-',
  );
  const instagramConnector = connector(
    new MacOSDocumentParser([new ImageFormat(ocr)]),
    mac.path,
    database.connectionString,
  );
  await using wiring = await instagramConnector.connections(
    imports.path,
    {
      connector: instagramConnector.name,
      scope: { collectionIds: [hive.pk] },
      includeAttachments: true,
    },
    t.signal,
  );
  const {
    connections: [connection],
    derived,
  } = wiring;
  const history = new PostgresSyncHistory({ url: database.connectionString });

  await new Pipeline({
    clock: globalThis,
    admission: new SemaphoreSlim(1),
    history,
    connections: [connection],
    derived,
  }).run();

  await using sql = postgres(database.connectionString, {
    max: 1,
    onnotice: () => {},
  });
  const found = await sql`
    SELECT p.code, m.position, t.status, t.content
    FROM marts.instagram_media m
    JOIN marts.instagram_posts p
      ON p.id = m."postId" AND p."profileId" = m."profileId"
    JOIN marts.instagram_attachment_text t ON t.ref = m."attachmentRef"
    ORDER BY m.position`;
  assert.equal(found.length, 2);
  assert.equal(found[0]?.code, 'DeEQ0U9kau9');
  assert.equal(found[0].status, 'computed');
  assert.match(String(found[0].content), /BodyPump 06:30 Hasan/);
  assert.equal(found[1]?.status, 'empty');
});

test('a clear removes what an everything import loaded after the browser signed out of Instagram, with no request to it', async (t) => {
  await using database = await warehouses.database({ signal: t.signal });
  await using imports = await new TemporaryFiles().directory(
    'instagram-clear-',
  );
  const followed = async () => {
    await using sql = postgres(database.connectionString, {
      max: 1,
      onnotice: () => {},
    });
    const [row] = await sql<{ readonly count: number }[]>`
      SELECT count(*)::int AS count FROM marts.instagram_following`;
    return row?.count;
  };
  {
    await using mac = await signedInMac();
    await using _wire = instagram(new Map());
    const signedIn = connector(
      new MacOSDocumentParser(),
      mac.path,
      database.connectionString,
    );
    await using wiring = await signedIn.connections(
      imports.path,
      { connector: signedIn.name, scope: {}, includeAttachments: false },
      t.signal,
    );
    const {
      connections: [connection],
    } = wiring;
    await new Pipeline({
      clock: globalThis,
      admission: new SemaphoreSlim(1),
      history: new PostgresSyncHistory({ url: database.connectionString }),
      connections: [connection],
    }).run();
  }
  const loaded = await followed();
  await using wire = instagram(new Map());

  await connector(
    new MacOSDocumentParser(),
    imports.path,
    database.connectionString,
  ).clear(t.signal);

  assert.equal(loaded, 2);
  assert.equal(await followed(), 0);
  assert.equal(wire.requests.length, 0);
});
