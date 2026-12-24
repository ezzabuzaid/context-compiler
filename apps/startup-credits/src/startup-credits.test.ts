import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';

import { TemporaryFiles } from '@zukhruf/fs';
import { Command } from '@zukhruf/process';
import { Msw } from '@zukhruf/testing/msw';
import { HttpResponse, http } from 'msw';
import { z } from 'zod';

const avinash = 'https://github.com/avinash201199/awesome-startup-credits';
const doanbactam = 'https://github.com/doanbactam/awesome-builder-programs';

// A page with its content type, or a permanent redirect to another address.
type Served = {
  readonly status: number;
  readonly type: string;
  readonly body: string;
};
type Page = Served | { readonly status: 301; readonly location: string };
const ok = (body: string): Served => ({
  status: 200,
  type: 'text/html; charset=utf-8',
  body,
});
const plain = (body: string): Served => ({
  status: 200,
  type: 'text/plain',
  body,
});

// A GitHub list as github.com renders it, trimmed from
// github.com/doanbactam/awesome-builder-programs on 2026-10-30: GitHub's own
// links in its header and file list, and the README table that links each
// program's own page.
const githubList = (
  path: string,
  rows: readonly (readonly [string, string, string])[],
) =>
  ok(`<!doctype html><html><head><title>GitHub - ${path}</title></head><body>
<header><a href="/">GitHub</a><a href="/login?return_to=${encodeURIComponent(path)}">Sign in</a></header>
<main><div role="grid"><a href="${path}/blob/main/LICENSE">LICENSE</a></div>
<article class="markdown-body entry-content container-lg" itemprop="text"><table>
<thead><tr><th>Program</th><th>Provider</th><th>Benefit</th></tr></thead><tbody>
${rows.map(([href, provider, benefit]) => `<tr><td><a href="${href}" rel="nofollow">${provider}</a></td><td>${provider}</td><td>${benefit}</td></tr>`).join('\n')}
</tbody></table></article></main></body></html>`);

// The two lists the app reads, with the given rows in the first.
const lists = (rows: readonly (readonly [string, string, string])[]) => ({
  [avinash]: githubList('/avinash201199/awesome-startup-credits', rows),
  [doanbactam]: githubList('/doanbactam/awesome-builder-programs', []),
});

// aws.amazon.com/startups/credits, trimmed on 2026-10-30, with its
// non-breaking spaces.
const awsProgram = (amount: string) =>
  ok(`<!doctype html><html><head><title>AWS Activate Credits – Up to $200K for Eligible Startups</title></head><body>
<nav><a href="/">AWS</a></nav><main><h1>AWS Activate Credits</h1>
<p>Move from prototype to production faster. Apply for up to&nbsp;${amount} in AWS Activate Credits, with additional credits available for AI startups ready to scale.&nbsp;</p>
<p>Up to $5,000&nbsp;USD in Activate Credits&nbsp;</p></main></body></html>`);

// microsoft.com/en-us/startups, trimmed on 2026-10-30.
const microsoftProgram =
  ok(`<!doctype html><html><head><title>Microsoft for Startups | Microsoft</title></head><body>
<main><h1>Microsoft for Startups</h1><p>Access cutting-edge AI models, developer tools, and <b>up to $150,000 in credits</b>, backed by Microsoft’s global customer network.</p></main></body></html>`);

// www.anthropic.com, trimmed on 2026-10-30: a home page that names no
// program.
const anthropicHome =
  ok(`<!doctype html><html><head><title>Home \\ Anthropic</title></head><body>
<main><h1>AI research and products that put safety at the frontier.</h1>
<p>Anthropic is a Public Benefit Corporation (PBC), a designation that requires us to balance the financial interests of shareholders with the benefit to the broader public.</p></main></body></html>`);

// openai.com/startups/ as it answers a crawler: a Cloudflare challenge.
const cloudflareChallenge: Served = {
  status: 403,
  type: 'text/html; charset=utf-8',
  body: '<!doctype html><html><head><title>Just a moment...</title></head><body></body></html>',
};

// One planned answer of the Codex Responses endpoint to one request about a
// page: the offers whose quote is in the request (invented ones are sent as
// they are), a raw text, an error status with the body the endpoint sends, a
// stream that starts the answer and then fails with this message, or no
// answer until the app stops.
type Answer =
  | {
      readonly offers: readonly Record<string, unknown>[];
      readonly invented?: readonly Record<string, unknown>[];
    }
  | { readonly text: string }
  | { readonly status: number; readonly body: Record<string, unknown> }
  | { readonly failed: string }
  | { readonly hold: true };

// The ChatGPT login of Codex in the app's CODEX_HOME: an access token that
// does not expire before 2100, so the provider asks for no refresh, and the
// account it names.
const account = '5ba1a5a2-6d1e-4c6a-9a51-2f7f0c1d2e3f';
const jwt = (claims: Record<string, unknown>) =>
  [{ alg: 'none', typ: 'JWT' }, claims, 'signature']
    .map((part) =>
      typeof part === 'string'
        ? part
        : Buffer.from(JSON.stringify(part)).toString('base64url'),
    )
    .join('.');
const token = jwt({
  exp: 4_102_444_800,
  'https://api.openai.com/auth': { chatgpt_account_id: account },
});
const codexLogin = JSON.stringify({
  auth_mode: 'chatgpt',
  OPENAI_API_KEY: null,
  tokens: {
    id_token: token,
    access_token: token,
    refresh_token: 'rt_test',
    account_id: account,
  },
  last_refresh: '2026-11-02T00:00:00Z',
});
// The OpenRouter key in the app's environment, which the decision model
// sends.
const openRouterKey = 'sk-or-v1-test-key';

// What OpenRouter's Decisions API answers for each page: the kind that Jev
// chooses, or an error in OpenRouter's error shape, as a 401 for a wrong key
// came on 2026-10-31, at every request about the page.
type Decision =
  | { readonly kind: string }
  | { readonly status: number; readonly message: string };

// A request to the Codex Responses endpoint, as the Codex provider sends it:
// the model and the prompt.
const codexRequestSchema = z.object({
  model: z.string(),
  input: z.array(
    z.object({
      role: z.string(),
      content: z.union([z.string(), z.array(z.object({ text: z.string() }))]),
    }),
  ),
});
// A request to OpenRouter's Decisions API, as the decision model sends it:
// the model, the state, which carries the page's URL and text, and the
// criteria of the question about its kind.
const decisionRequestSchema = z.object({
  model: z.string(),
  state: z.string(),
  questions: z.object({
    kind: z.object({ criteria: z.record(z.string(), z.unknown()) }),
  }),
});

// One request to the Codex Responses endpoint or to the Decisions API, as
// the internet hears it.
type Asked = {
  readonly page: string;
  readonly model: string;
  readonly authorization: string | null;
};

// What the internet records of the app's requests to a model.
type Heard = {
  readonly asked: Asked[];
  readonly decided: Asked[];
  readonly unplanned: string[];
};

const fold = (text: string) => text.replace(/\s+/gu, ' ').trim().toLowerCase();

// The internet as the app's process sees it in a test: GitHub and the
// companies' websites answer these pages, every robots.txt and sitemap.xml
// that a test does not give is missing, and any other request fails. The
// Codex Responses endpoint streams the next answer planned for each request
// about a page, in the events of a real GPT-6-Luna answer captured on
// 2026-11-02; OpenRouter's Decisions API answers each request about a page
// with its decision, in the shape of a real Jev 1.14 answer captured on
// 2026-10-31. Each request to a model is heard, and a request with no
// planned answer or decision is unplanned.
const internet = (
  pages: Readonly<Record<string, Page>>,
  model: Readonly<Record<string, readonly Answer[]>>,
  decisions: Readonly<Record<string, Decision>>,
  heard: Heard,
) => {
  const asked = new Map<string, number>();
  return [
    ...Object.entries(pages).map(([url, page]) =>
      http.get(url, () =>
        'location' in page
          ? new HttpResponse(null, {
              status: page.status,
              headers: { location: page.location },
            })
          : new HttpResponse(page.body, {
              status: page.status,
              headers: { 'content-type': page.type },
            }),
      ),
    ),
    http.get('*/robots.txt', () => new HttpResponse(null, { status: 404 })),
    http.get('*/sitemap.xml', () => new HttpResponse(null, { status: 404 })),
    http.post(
      'https://chatgpt.com/backend-api/codex/responses',
      async ({ request }) => {
        const body = codexRequestSchema.parse(await request.json());
        const prompt = body.input
          .filter(({ role }) => role === 'user')
          .flatMap(({ content }) =>
            typeof content === 'string'
              ? [content]
              : content.map(({ text }) => text),
          )
          .join('\n');
        const page = /^URL: (\S+)$/mu.exec(prompt)?.[1] ?? '';
        heard.asked.push({
          page,
          model: body.model,
          authorization: request.headers.get('authorization'),
        });
        const index = asked.get(page) ?? 0;
        asked.set(page, index + 1);
        const answer = model[page]?.[index];
        if (answer === undefined) {
          heard.unplanned.push(
            `unplanned model request ${index + 1} for ${page}`,
          );
          return HttpResponse.error();
        }
        if ('hold' in answer) return new Promise<never>(() => {});
        if ('status' in answer)
          return Response.json(answer.body, {
            status: answer.status,
            headers: { 'retry-after': '0' },
          });
        const text =
          'text' in answer
            ? answer.text
            : 'failed' in answer
              ? ''
              : JSON.stringify({
                  offers: [
                    ...answer.offers.filter(({ quote }) =>
                      fold(prompt).includes(fold(String(quote))),
                    ),
                    ...(answer.invented ?? []),
                  ],
                });
        const id = 'resp_09bbfa0984043937016ae822d27cf08191a424371743d31def';
        const item = {
          type: 'message',
          id: 'msg_09bbfa0984043937016ae822d2ead48191aafda124fab9deca',
          role: 'assistant',
          phase: 'final_answer',
        };
        const part = {
          type: 'output_text',
          text,
          annotations: [],
          logprobs: [],
        };
        const done = { ...item, status: 'completed', content: [part] };
        const response = (status: string, output: readonly unknown[]) => ({
          id,
          object: 'response',
          created_at: 1793598162,
          status,
          model: body.model,
          output,
          error: null,
          incomplete_details: null,
          service_tier: 'default',
        });
        const position = {
          item_id: item.id,
          output_index: 0,
          content_index: 0,
        };
        const started = [
          { type: 'response.created', response: response('in_progress', []) },
          {
            type: 'response.in_progress',
            response: response('in_progress', []),
          },
          {
            type: 'response.output_item.added',
            output_index: 0,
            item: { ...item, status: 'in_progress', content: [] },
          },
        ];
        // A response that fails after its answer started ends with
        // response.failed, in the shape of OpenAI's Responses API reference.
        const events =
          'failed' in answer
            ? [
                ...started,
                {
                  type: 'response.failed',
                  response: {
                    ...response('failed', []),
                    error: { code: 'server_error', message: answer.failed },
                  },
                },
              ]
            : [
                ...started,
                {
                  type: 'response.content_part.added',
                  ...position,
                  part: { ...part, text: '' },
                },
                {
                  type: 'response.output_text.delta',
                  ...position,
                  delta: text,
                  logprobs: [],
                },
                { type: 'response.output_text.done', ...position, text },
                { type: 'response.content_part.done', ...position, part },
                {
                  type: 'response.output_item.done',
                  output_index: 0,
                  item: done,
                },
                {
                  type: 'response.completed',
                  response: {
                    ...response('completed', [done]),
                    usage: {
                      input_tokens: 633,
                      input_tokens_details: { cached_tokens: 0 },
                      output_tokens: 65,
                      output_tokens_details: { reasoning_tokens: 0 },
                      total_tokens: 698,
                    },
                  },
                },
              ];
        return new HttpResponse(
          events
            .map(
              (event, sequence_number) =>
                `event: ${event.type}\ndata: ${JSON.stringify({ ...event, sequence_number })}\n\n`,
            )
            .join(''),
          { headers: { 'content-type': 'text/event-stream; charset=utf-8' } },
        );
      },
    ),
    http.post(
      'https://openrouter.ai/api/alpha/decisions',
      async ({ request }) => {
        const body = decisionRequestSchema.parse(await request.json());
        const page = /^URL: (\S+)$/mu.exec(body.state)?.[1] ?? '';
        heard.decided.push({
          page,
          model: body.model,
          authorization: request.headers.get('authorization'),
        });
        const decision = decisions[page];
        const criteria = Object.keys(body.questions.kind.criteria);
        if (
          decision === undefined ||
          ('kind' in decision && !criteria.includes(decision.kind))
        ) {
          heard.unplanned.push(`unplanned decision for ${page}`);
          return HttpResponse.error();
        }
        if ('status' in decision)
          return HttpResponse.json(
            { error: { message: decision.message, code: decision.status } },
            { status: decision.status, headers: { 'retry-after': '0' } },
          );
        return HttpResponse.json(
          {
            model: 'typesafe/jev-1.14-20261014',
            answers: {
              kind: {
                type: 'choice',
                choice: decision.kind,
                probabilities: Object.fromEntries(
                  criteria.map((kind) => [
                    kind,
                    kind === decision.kind ? 1 : 0,
                  ]),
                ),
                confidence: 1,
              },
            },
            usage: {
              input_tokens: 351,
              output_tokens: 31,
              cost: 0.000014742,
            },
            id: 'gen-dec-1793424713-wGFdCAJhdI68yDBeKJAj',
            provider: 'TypeSafe',
          },
          {
            headers: {
              'x-generation-id': 'gen-dec-1793424713-wGFdCAJhdI68yDBeKJAj',
              'x-provider-name': 'TypeSafe',
            },
          },
        );
      },
    ),
  ];
};

// The clock of the app's process runs ahead by the given milliseconds, since
// a test cannot wait a month for the pages to be due again. The
// interception's preload carries only the network, so the clock comes in a
// preload of its own.
const clock = (ahead: number) =>
  `data:text/javascript,${encodeURIComponent(`
const RealDate = Date;
globalThis.Date = class extends RealDate {
  constructor(...args) {
    if (args.length === 0) super(RealDate.now() + ${ahead});
    else super(...args);
  }
  static now() {
    return RealDate.now() + ${ahead};
  }
};
`)}`;

// What ends a run before the app exits or thirty seconds pass, checked on
// each line the app writes and each request it sends: until ends it when it holds; quietAfter ends it
// two seconds after the app's last line once it holds, so a line that the
// last answer causes is logged by then (the app checks its rows every
// second).
type Holds = (
  lines: readonly string[],
  asked: readonly Asked[],
  decided: readonly Asked[],
) => boolean;
type End = { readonly until: Holds } | { readonly quietAfter: Holds };

// Runs the app with its files in the data folder until end holds or it
// exits, then stops it as Ctrl-C does; an abort of the test's signal stops it
// too. Gives its lines, the URLs it requested, each request to the offer
// model (asked) and to the decision model (decided), how it ended, and
// stderr. A model request that the test did not plan fails the test.
async function running(
  data: string,
  {
    pages,
    model,
    decisions,
    ahead,
    signal: limit,
    ...end
  }: {
    readonly signal: AbortSignal;
    readonly pages: Readonly<Record<string, Page>>;
    readonly model: Readonly<Record<string, readonly Answer[]>>;
    readonly decisions: Readonly<Record<string, Decision>>;
    readonly ahead: number;
  } & End,
) {
  const lines: string[] = [];
  const requests: string[] = [];
  const asked: Asked[] = [];
  const decided: Asked[] = [];
  const unplanned: string[] = [];
  const errors: string[] = [];
  // Ctrl-C reaches the app once.
  const stopped = new AbortController();
  let quiet: NodeJS.Timeout | undefined;
  const check = () => {
    if ('until' in end) {
      if (end.until(lines, asked, decided)) stopped.abort();
    } else if (end.quietAfter(lines, asked, decided)) {
      clearTimeout(quiet);
      quiet = setTimeout(() => stopped.abort(), 2_000);
    }
  };
  await using interception = new Msw().intercept(
    ...internet(pages, model, decisions, { asked, decided, unplanned }),
  );
  interception.server.events.on(
    'request:start',
    ({ request }: { readonly request: Request }) => {
      requests.push(request.url);
      check();
    },
  );
  interception.server.events.on('request:end', check);
  await using folder = await new TemporaryFiles().directory('codex-');
  await writeFile(join(folder.path, 'auth.json'), codexLogin, { mode: 0o600 });
  // Only what the app needs, and none of the developer's logins:
  // XDG_DATA_HOME, the test's own folder, holds the app's files, CODEX_HOME
  // holds the test's ChatGPT login, which the Codex provider reads, and the
  // decision model sends OPENROUTER_API_KEY. NODE_OPTIONS carries the test
  // run's instrumentation, such as the --import carrier of a write-test
  // mutation proof, as in ipay's test; an unset variable is not passed.
  await using app = await new Command(
    process.execPath,
    [
      '--import',
      interception.preload.href,
      '--import',
      clock(ahead),
      join(import.meta.dirname, 'main.ts'),
    ],
    {
      env: {
        XDG_DATA_HOME: data,
        CODEX_HOME: folder.path,
        OPENROUTER_API_KEY: openRouterKey,
        NODE_OPTIONS: process.env.NODE_OPTIONS,
      },
      clock: globalThis,
    },
  ).start({ stdin: 'ignore', stderr: 'stream', signal: limit });
  stopped.signal.addEventListener(
    'abort',
    () => {
      app.signal('SIGINT');
    },
    { once: true },
  );
  const stdout = (async () => {
    for await (const line of app.lines()) {
      lines.push(line);
      check();
    }
  })();
  const stderr = (async () => {
    for await (const line of createInterface({ input: app.stderr }))
      errors.push(line);
  })();
  const [ended] = await Promise.all([app.ended, stdout, stderr]);
  clearTimeout(quiet);
  assert.deepEqual(unplanned, [], errors.join('\n'));
  return {
    lines,
    requests,
    asked,
    decided,
    end: ended,
    errors: errors.join('\n'),
  };
}

// Jev labels each of these pages program.
const programs = (...pages: readonly string[]) =>
  Object.fromEntries(pages.map((page) => [page, { kind: 'program' }]));

const has = (prefix: string) => (lines: readonly string[]) =>
  lines.some((line) => line.startsWith(prefix));

// True once the model was asked about the page the given number of times.
const askedAbout =
  (page: string, calls: number) =>
  (_lines: readonly string[], asked: readonly Asked[]) =>
    asked.filter((call) => call.page === page).length >= calls;

test('a 401 from the model ends the app with the reason, and logs no page as not extracted', async (t) => {
  await using data = await new TemporaryFiles().directory('credits-data-');
  // The body of a real 401 of the Codex Responses endpoint, captured on
  // 2026-11-02.
  const rejected: Answer = {
    status: 401,
    body: {
      detail:
        'Could not parse your authentication token. Please try signing in again.',
    },
  };
  const { lines, end, errors } = await running(data.path, {
    signal: t.signal,
    pages: {
      ...lists([
        ['https://aws.amazon.com/startups/credits', 'AWS', 'Up to $200,000'],
        [
          'https://www.microsoft.com/en-us/startups',
          'Microsoft',
          'Up to $150,000',
        ],
      ]),
      'https://aws.amazon.com/startups/credits': awsProgram('$200,000'),
      'https://www.microsoft.com/en-us/startups': microsoftProgram,
    },
    model: {
      'https://aws.amazon.com/startups/credits': [rejected],
      'https://www.microsoft.com/en-us/startups': [rejected],
    },
    until: () => false,
    decisions: programs(
      'https://aws.amazon.com/startups/credits',
      'https://www.microsoft.com/en-us/startups',
    ),
    ahead: 0,
  });

  assert.notEqual(end.exitCode, 0, `${lines.join('\n')}\n${errors}`);
  assert.match(errors, /Could not parse your authentication token/u);
  assert.deepEqual(
    lines.filter((line) => line.startsWith('could not extract')),
    [],
  );
});

test('a refresh that fails for another reason than the credential is logged, the app keeps running, and a later refresh reports the page', async (t) => {
  await using data = await new TemporaryFiles().directory('credits-data-');
  const aws = 'https://aws.amazon.com/startups/credits';
  const quote =
    'Apply for up to $200,000 in AWS Activate Credits, with additional credits available for AI startups ready to scale.';
  const { lines, asked, errors } = await running(data.path, {
    signal: t.signal,
    pages: {
      ...lists([[aws, 'AWS', 'Up to $200,000']]),
      [aws]: awsProgram('$200,000'),
    },
    model: {
      // A stream that fails after the answer started is no failure of the
      // page but of the program_offers refresh.
      [aws]: [
        { failed: 'The model failed to generate a response.' },
        {
          offers: [
            {
              quote,
              kind: 'credits',
              value: { amount: 200_000, currency: 'USD' },
              duration: null,
              who: null,
            },
          ],
        },
      ],
    },
    until: has('new program'),
    decisions: programs(aws),
    ahead: 0,
  });

  // The Codex provider of @deepagents/experimental 7.7.0 turns the stream's
  // error into new Error(String(error)), so the reason reads [object Object];
  // only the dataset is asserted.
  assert.deepEqual(
    lines.map((line) =>
      line.startsWith('could not refresh') ? line.split(':')[0] : line,
    ),
    [
      'could not refresh program_offers',
      `new program ${aws}: credits $200,000 ("${quote}")`,
    ],
    errors,
  );
  assert.equal(asked.length, 2);
});

test('a page whose model calls stay rate limited after the AI SDK retries is logged as could not extract once, also when it fails again after a restart, the other page still reports, and a later pass that succeeds reports the page', async (t) => {
  await using data = await new TemporaryFiles().directory('credits-data-');
  const aws = 'https://aws.amazon.com/startups/credits';
  const microsoft = 'https://www.microsoft.com/en-us/startups';
  const pages = {
    ...lists([
      [aws, 'AWS', 'Up to $200,000'],
      [microsoft, 'Microsoft', 'Up to $150,000'],
    ]),
    [aws]: awsProgram('$200,000'),
    [microsoft]: microsoftProgram,
  };
  // The body of the 429 that the Codex Responses endpoint sends when the
  // plan's limit is used up, as the Codex CLI parses it
  // (openai/codex codex-rs/codex-api/src/api_bridge.rs at 5a7353f040).
  const limited: Answer = {
    status: 429,
    body: {
      error: {
        type: 'usage_limit_reached',
        plan_type: 'pro',
        resets_at: 1_794_125_699,
        limit_window_minutes: 10_080,
      },
    },
  };
  // The Codex CLI retries a 503 server_is_overloaded.
  const overloaded: Answer = {
    status: 503,
    body: { error: { type: 'server_is_overloaded' } },
  };
  const awsOffers: Answer = {
    offers: [
      {
        quote:
          'Apply for up to $200,000 in AWS Activate Credits, with additional credits available for AI startups ready to scale.',
        kind: 'credits',
        value: { amount: 200_000, currency: 'USD' },
        duration: null,
        who: null,
      },
    ],
  };
  const first = await running(data.path, {
    signal: t.signal,
    pages,
    model: {
      // A first call and the AI SDK's two retries.
      [aws]: [limited, limited, limited],
      [microsoft]: [
        {
          offers: [
            {
              quote:
                'Access cutting-edge AI models, developer tools, and up to $150,000 in credits, backed by Microsoft’s global customer network.',
              kind: 'credits',
              value: { amount: 150_000, currency: 'USD' },
              duration: null,
              who: null,
            },
          ],
        },
      ],
    },
    until: (lines) =>
      has('could not extract')(lines) && has('new program')(lines),
    decisions: programs(aws, microsoft),
    ahead: 0,
  });
  assert.deepEqual(
    first.lines.toSorted(),
    [
      // The body has no message, so the provider gives the status text.
      `could not extract ${aws}: Too Many Requests`,
      `new program ${microsoft}: credits $150,000 ("Access cutting-edge AI models, developer tools, and up to $150,000 in credits, backed by Microsoft’s global customer network.")`,
    ],
    first.errors,
  );

  // A month later the failed page is asked again and fails for another
  // reason.
  const second = await running(data.path, {
    signal: t.signal,
    pages,
    model: { [aws]: [overloaded, overloaded, overloaded] },
    quietAfter: askedAbout(aws, 3),
    decisions: programs(aws, microsoft),
    ahead: 31 * 24 * 3_600_000,
  });
  assert.equal(second.asked.length, 3, second.errors);
  assert.deepEqual(second.lines, [], second.errors);

  const third = await running(data.path, {
    signal: t.signal,
    pages,
    model: { [aws]: [awsOffers] },
    until: has('new program'),
    decisions: programs(aws, microsoft),
    ahead: 62 * 24 * 3_600_000,
  });
  assert.deepEqual(
    third.lines,
    [
      `new program ${aws}: credits $200,000 ("Apply for up to $200,000 in AWS Activate Credits, with additional credits available for AI startups ready to scale.")`,
    ],
    third.errors,
  );
});

test('an answer that does not match the offer schema is logged as could not extract', async (t) => {
  await using data = await new TemporaryFiles().directory('credits-data-');
  const aws = 'https://aws.amazon.com/startups/credits';
  const { lines, errors } = await running(data.path, {
    signal: t.signal,
    pages: {
      ...lists([[aws, 'AWS', 'Up to $200,000']]),
      [aws]: awsProgram('$200,000'),
    },
    // An offer with no quote, as a model that skips the schema answers.
    model: { [aws]: [{ text: '{"offers":[{"kind":"credits"}]}' }] },
    until: has('could not extract'),
    decisions: programs(aws),
    ahead: 0,
  });

  assert.deepEqual(
    lines,
    [
      `could not extract ${aws}: No object generated: response did not match schema.`,
    ],
    errors,
  );
});

test('an offer whose quote is not in the page is not reported, and a program page whose quotes are all invented is logged as a new program with no offer found', async (t) => {
  await using data = await new TemporaryFiles().directory('credits-data-');
  const aws = 'https://aws.amazon.com/startups/credits';
  const microsoft = 'https://www.microsoft.com/en-us/startups';
  // What a small model answered on the first live run: its own prompt as
  // the quote.
  const echo = {
    quote:
      'For each offer, first copy the one sentence of the page text that states it, word for word, as quote',
    kind: 'support',
    who: null,
  };
  const { lines, errors } = await running(data.path, {
    signal: t.signal,
    pages: {
      ...lists([
        [aws, 'AWS', 'Up to $200,000'],
        [microsoft, 'Microsoft', 'Up to $150,000'],
      ]),
      [aws]: awsProgram('$200,000'),
      [microsoft]: microsoftProgram,
    },
    model: {
      [aws]: [
        {
          offers: [
            {
              quote: 'Up to $5,000 USD in Activate Credits',
              kind: 'credits',
              value: { amount: 5_000, currency: 'USD' },
              duration: null,
              who: null,
            },
          ],
          invented: [
            echo,
            {
              quote: 'Get up to $350k in credits',
              kind: 'credits',
              value: { amount: 350_000, currency: 'USD' },
              duration: null,
              who: null,
            },
          ],
        },
      ],
      [microsoft]: [{ offers: [], invented: [echo] }],
    },
    until: (lines) =>
      lines.filter((line) => line.startsWith('new program')).length === 2,
    decisions: programs(aws, microsoft),
    ahead: 0,
  });

  assert.deepEqual(
    lines.toSorted(),
    [
      `new program ${aws}: credits $5,000 ("Up to $5,000 USD in Activate Credits")`,
      `new program ${microsoft}: no offer found`,
    ],
    errors,
  );
});

test('an offer that the answer repeats, with the same kind and value or a value-less offer of an overlapping sentence, is reported once, and two different support offers both stay', async (t) => {
  await using data = await new TemporaryFiles().directory('credits-data-');
  const vercel = 'https://vercel.com/startups';
  const credits = (quote: string) => ({
    quote,
    kind: 'credits',
    value: { amount: 30_000, currency: 'USD' },
    duration: null,
    who: null,
  });
  const discount = (quote: string) => ({
    quote,
    kind: 'discount',
    percent: 50,
    duration: '12 months',
    who: null,
  });
  const support = (quote: string) => ({ quote, kind: 'support', who: null });
  const perks = (quote: string) => ({
    quote,
    kind: 'perks',
    value: null,
    who: null,
  });
  const { lines, errors } = await running(data.path, {
    signal: t.signal,
    pages: {
      ...lists([[vercel, 'Vercel', 'Up to $30,000']]),
      [vercel]:
        ok(`<!doctype html><html><head><title>Vercel for Startups</title></head><body>
<main><h1>Vercel for Startups</h1><h2>Up to $30,000 in credits</h2>
<p>Eligible teams get up to $30,000 in credits for their first year.</p>
<p>50% off Pro for 12 months.</p>
<p>Members also get 50% off Pro for 12 months when they upgrade.</p>
<p>Startup-focused support from our solutions engineers.</p>
<p>Office hours with our founders every month.</p>
<p>Partner deals from Stripe, Notion and Linear for every member.</p>
<p>$10,000 in credits for the Start tier.</p>
<p>$25,000 in credits for the Scale tier.</p></main></body></html>`),
    },
    model: {
      [vercel]: [
        {
          offers: [
            credits('Up to $30,000 in credits'),
            credits(
              'Eligible teams get up to $30,000 in credits for their first year.',
            ),
            discount('50% off Pro for 12 months.'),
            discount(
              'Members also get 50% off Pro for 12 months when they upgrade.',
            ),
            support('Startup-focused support from our solutions engineers.'),
            support('support from our solutions engineers'),
            support('Office hours with our founders every month.'),
            // Two quotes that share more than half of the shorter one, and
            // neither holds the other.
            perks('Partner deals from Stripe, Notion and Linear'),
            perks('Stripe, Notion and Linear for every member.'),
            // Two tiers: credits of other amounts are other offers.
            {
              quote: '$10,000 in credits for the Start tier.',
              kind: 'credits',
              value: { amount: 10_000, currency: 'USD' },
              duration: null,
              who: null,
            },
            {
              quote: '$25,000 in credits for the Scale tier.',
              kind: 'credits',
              value: { amount: 25_000, currency: 'USD' },
              duration: null,
              who: null,
            },
          ],
        },
      ],
    },
    until: has('new program'),
    decisions: programs(vercel),
    ahead: 0,
  });

  assert.deepEqual(
    lines,
    [
      `new program ${vercel}: credits $30,000 ("Up to $30,000 in credits"); discount 50% ("50% off Pro for 12 months."); support ("Startup-focused support from our solutions engineers."); support ("Office hours with our founders every month."); perks ("Partner deals from Stripe, Notion and Linear"); credits $10,000 ("$10,000 in credits for the Start tier."); credits $25,000 ("$25,000 in credits for the Scale tier.")`,
    ],
    errors,
  );
});

test('a program page is logged as a new program with the kind, value and quote of each offer, Jev 1.14 labels it through OpenRouter with the key, the offer model gets the whole page from GPT-6-Luna with the ChatGPT login, and no other page of GitHub is requested', async (t) => {
  await using data = await new TemporaryFiles().directory('credits-data-');
  const ovh = 'https://startup.ovhcloud.com/en/';
  // Questions and answers that put the last offer after the first 20,000
  // characters of the page text.
  const questions = Array.from(
    { length: 30 },
    (_, index) =>
      `<p>Question ${index + 1}: who can apply? ${'Startups that are less than five years old, that have raised less than ten million euros, and that build a digital product can apply to the program through one of our partners or directly on this page. '.repeat(4)}</p>`,
  ).join('\n');
  const { lines, requests, asked, decided, errors } = await running(data.path, {
    signal: t.signal,
    pages: {
      ...lists([[ovh, 'OVHcloud', 'Up to €100,000']]),
      [ovh]:
        ok(`<!doctype html><html><head><title>OVHcloud Startup Program</title></head><body>
<main><h1>OVHcloud Startup Program</h1>
<p>Get €10,000 of free cloud credits to launch your project.</p>
<h2>MEMBERS GET 50% OFF OVHCLOUD SUPPORT PLANS</h2>
${questions}
<p>Enjoy 12 months of free access to the Pro plan.</p></main></body></html>`),
    },
    model: {
      [ovh]: [
        {
          offers: [
            {
              quote:
                'Get €10,000 of free cloud credits to launch your project.',
              kind: 'credits',
              value: { amount: 10_000, currency: 'EUR' },
              duration: null,
              who: null,
            },
            {
              // The page text writes the heading in capitals.
              quote: 'Members get 50% off OVHcloud support plans',
              kind: 'discount',
              percent: 50,
              duration: null,
              who: null,
            },
            {
              quote: 'Enjoy 12 months of free access to the Pro plan.',
              kind: 'free_period',
              months: 12,
              who: null,
            },
          ],
        },
      ],
    },
    until: has('new program'),
    decisions: programs(ovh),
    ahead: 0,
  });

  assert.deepEqual(
    lines,
    [
      `new program ${ovh}: credits €10,000 ("Get €10,000 of free cloud credits to launch your project."); discount 50% ("Members get 50% off OVHcloud support plans"); free_period 12 months ("Enjoy 12 months of free access to the Pro plan.")`,
    ],
    errors,
  );
  assert.deepEqual(asked, [
    { page: ovh, model: 'gpt-6-luna', authorization: `Bearer ${token}` },
  ]);
  assert.deepEqual(decided, [
    {
      page: ovh,
      model: 'typesafe/jev-1.14',
      authorization: `Bearer ${openRouterKey}`,
    },
  ]);
  // Each list is a crawl of its own, which reads robots.txt itself and,
  // when robots.txt names no sitemap, guesses /sitemap.xml. The program is
  // reported while the crawl goes on, so the second list may not be read yet.
  const github = new Set([
    avinash,
    doanbactam,
    'https://github.com/robots.txt',
    'https://github.com/sitemap.xml',
  ]);
  assert.deepEqual(
    requests.filter(
      (url) => new URL(url).hostname === 'github.com' && !github.has(url),
    ),
    [],
  );
});

// The AWS page with a free period of the given months.
const awsWithSupport = (amount: string, months: number) =>
  ok(
    awsProgram(amount).body.replace(
      '</main>',
      `<p>Get AWS Business Support free for ${months} months.</p></main>`,
    ),
  );

// The offers of the AWS page as the model states them, with its amount and
// the months of its free period.
const awsOffers = (amount: number, quote: string, months: number): Answer => ({
  offers: [
    {
      quote,
      kind: 'credits',
      value: { amount, currency: 'USD' },
      duration: null,
      who: null,
    },
    {
      quote: 'Up to $5,000 USD in Activate Credits',
      kind: 'credits',
      value: { amount: 5_000, currency: 'USD' },
      duration: null,
      who: null,
    },
    {
      quote: `Get AWS Business Support free for ${months} months.`,
      kind: 'free_period',
      months,
      who: null,
    },
  ],
});
const microsoftOffers: Answer = {
  offers: [
    {
      quote: 'up to $150,000 in credits',
      kind: 'credits',
      value: { amount: 150_000, currency: 'USD' },
      duration: null,
      who: null,
    },
  ],
};

test('a program whose offers change is logged as offers changed after a restart, the restart logs nothing else, and only the changed page goes to the model', async (t) => {
  await using data = await new TemporaryFiles().directory('credits-data-');
  const aws = 'https://aws.amazon.com/startups/credits';
  const microsoft = 'https://www.microsoft.com/en-us/startups';
  const rows = [
    [aws, 'AWS', 'Up to $200,000'],
    [microsoft, 'Microsoft', 'Up to $150,000'],
  ] as const;
  const first = await running(data.path, {
    signal: t.signal,
    pages: {
      ...lists(rows),
      [aws]: awsWithSupport('$200,000', 6),
      [microsoft]: microsoftProgram,
    },
    model: {
      [aws]: [
        awsOffers(
          200_000,
          'Apply for up to $200,000 in AWS Activate Credits',
          6,
        ),
      ],
      [microsoft]: [microsoftOffers],
    },
    until: (lines) =>
      lines.filter((line) => line.startsWith('new program')).length === 2,
    decisions: programs(aws, microsoft),
    ahead: 0,
  });
  assert.equal(
    first.lines.filter((line) => line.startsWith('new program')).length,
    2,
    `${first.lines.join('\n')}\n${first.errors}`,
  );

  // A month later, when every page is due again. The model is planned for
  // the changed page only.
  const second = await running(data.path, {
    signal: t.signal,
    pages: {
      ...lists(rows),
      [aws]: awsWithSupport('$100,000', 3),
      [microsoft]: microsoftProgram,
    },
    model: {
      [aws]: [
        awsOffers(
          100_000,
          'Apply for up to $100,000 in AWS Activate Credits',
          3,
        ),
      ],
    },
    quietAfter: (lines, asked) =>
      has('offers changed')(lines) && askedAbout(aws, 1)(lines, asked),
    decisions: programs(aws, microsoft),
    ahead: 31 * 24 * 3_600_000,
  });

  assert.deepEqual(
    second.lines,
    [
      `offers changed ${aws}: credits $100,000, credits $5,000, free_period 3 months`,
    ],
    second.errors,
  );
  assert.deepEqual(
    second.asked.map(({ page }) => page),
    [aws],
  );
});

test('a page whose text changes outside its offers, and whose new answer quotes the same offers in other words, logs nothing after a restart', async (t) => {
  await using data = await new TemporaryFiles().directory('credits-data-');
  const microsoft = 'https://www.microsoft.com/en-us/startups';
  const rows = [[microsoft, 'Microsoft', 'Up to $150,000']] as const;
  const first = await running(data.path, {
    signal: t.signal,
    pages: { ...lists(rows), [microsoft]: microsoftProgram },
    model: { [microsoft]: [microsoftOffers] },
    until: has('new program'),
    decisions: programs(microsoft),
    ahead: 0,
  });
  assert.ok(has('new program')(first.lines), first.errors);

  const second = await running(data.path, {
    signal: t.signal,
    pages: {
      ...lists(rows),
      [microsoft]:
        ok(`<!doctype html><html><head><title>Microsoft for Startups | Microsoft</title></head><body>
<main><h1>Microsoft for Startups</h1><p>Access cutting-edge AI models, developer tools, and <b>up to $150,000 in credits</b>, backed by Microsoft’s global customer network.</p>
<p>Join more than 100,000 founders who build on Azure.</p></main></body></html>`),
    },
    model: {
      [microsoft]: [
        {
          offers: [
            {
              quote:
                'Access cutting-edge AI models, developer tools, and up to $150,000 in credits',
              kind: 'credits',
              value: { amount: 150_000, currency: 'USD' },
              duration: null,
              who: null,
            },
          ],
        },
      ],
    },
    quietAfter: askedAbout(microsoft, 1),
    decisions: programs(microsoft),
    ahead: 31 * 24 * 3_600_000,
  });

  assert.equal(second.asked.length, 1, second.errors);
  assert.deepEqual(second.lines, [], second.errors);
});

test('a page whose text changes, and whose new answer adds an offer with no value and quotes its free period in other words, logs nothing after a restart', async (t) => {
  await using data = await new TemporaryFiles().directory('credits-data-');
  const notion = 'https://www.notion.com/startups';
  const rows = [[notion, 'Notion', 'Free Plus plan']] as const;
  const page = (more: string) =>
    ok(`<!doctype html><html><head><title>Notion for Startups</title></head><body>
<main><h1>Notion for Startups</h1><p>Get up to $1,000 in Notion credits.</p>
<p>One year free of the Plus plan, with Notion AI included.</p>
<p>Startup office hours with our team every week.</p>${more}</main></body></html>`);
  const credits = {
    quote: 'Get up to $1,000 in Notion credits.',
    kind: 'credits',
    value: { amount: 1_000, currency: 'USD' },
    duration: null,
    who: null,
  };
  const first = await running(data.path, {
    signal: t.signal,
    pages: { ...lists(rows), [notion]: page('') },
    model: {
      [notion]: [
        {
          offers: [
            credits,
            {
              quote: 'One year free of the Plus plan, with Notion AI included.',
              kind: 'free_period',
              months: 12,
              who: null,
            },
          ],
        },
      ],
    },
    until: has('new program'),
    decisions: programs(notion),
    ahead: 0,
  });
  assert.deepEqual(
    first.lines,
    [
      `new program ${notion}: credits $1,000 ("Get up to $1,000 in Notion credits."); free_period 12 months ("One year free of the Plus plan, with Notion AI included.")`,
    ],
    first.errors,
  );

  // The new answer lists the offers in the other order, and adds a free
  // period that states no length.
  const second = await running(data.path, {
    signal: t.signal,
    pages: {
      ...lists(rows),
      [notion]: page(
        '<p>Over 10,000 startups build on Notion.</p><p>Members keep the Plus plan free for as long as they stay eligible.</p>',
      ),
    },
    model: {
      [notion]: [
        {
          offers: [
            {
              quote:
                'Members keep the Plus plan free for as long as they stay eligible.',
              kind: 'free_period',
              months: null,
              who: null,
            },
            {
              quote: 'Startup office hours with our team every week.',
              kind: 'support',
              who: null,
            },
            {
              quote: 'One year free of the Plus plan',
              kind: 'free_period',
              months: 12,
              who: null,
            },
            credits,
          ],
        },
      ],
    },
    quietAfter: askedAbout(notion, 1),
    decisions: programs(notion),
    ahead: 31 * 24 * 3_600_000,
  });

  assert.equal(second.asked.length, 1, second.errors);
  assert.deepEqual(second.lines, [], second.errors);
});

test('a page whose free period changes its months, and a page whose discount changes its percent, are each logged as offers changed after a restart', async (t) => {
  await using data = await new TemporaryFiles().directory('credits-data-');
  const linear = 'https://linear.app/startups';
  const mintlify = 'https://www.mintlify.com/startups';
  const rows = [
    [linear, 'Linear', 'Free Business plan'],
    [mintlify, 'Mintlify', 'Discount on Pro'],
  ] as const;
  const linearPage = (months: number) =>
    ok(`<!doctype html><html><head><title>Linear for Startups</title></head><body>
<main><h1>Linear for Startups</h1><p>Get $2,000 in Linear credits.</p>
<p>The Business plan is free for ${months} months.</p></main></body></html>`);
  const mintlifyPage = (percent: number) =>
    ok(`<!doctype html><html><head><title>Mintlify for Startups</title></head><body>
<main><h1>Mintlify for Startups</h1><p>${percent}% off Mintlify Pro for eligible startups.</p></main></body></html>`);
  const linearOffers = (months: number): Answer => ({
    offers: [
      {
        quote: 'Get $2,000 in Linear credits.',
        kind: 'credits',
        value: { amount: 2_000, currency: 'USD' },
        duration: null,
        who: null,
      },
      {
        quote: `The Business plan is free for ${months} months.`,
        kind: 'free_period',
        months,
        who: null,
      },
    ],
  });
  const mintlifyOffers = (percent: number): Answer => ({
    offers: [
      {
        quote: `${percent}% off Mintlify Pro for eligible startups.`,
        kind: 'discount',
        percent,
        duration: null,
        who: null,
      },
    ],
  });
  const first = await running(data.path, {
    signal: t.signal,
    pages: {
      ...lists(rows),
      [linear]: linearPage(6),
      [mintlify]: mintlifyPage(20),
    },
    model: { [linear]: [linearOffers(6)], [mintlify]: [mintlifyOffers(20)] },
    until: (lines) =>
      lines.filter((line) => line.startsWith('new program')).length === 2,
    decisions: programs(linear, mintlify),
    ahead: 0,
  });
  assert.equal(
    first.lines.filter((line) => line.startsWith('new program')).length,
    2,
    `${first.lines.join('\n')}\n${first.errors}`,
  );

  // A month later, when every page is due again.
  const second = await running(data.path, {
    signal: t.signal,
    pages: {
      ...lists(rows),
      [linear]: linearPage(3),
      [mintlify]: mintlifyPage(30),
    },
    model: { [linear]: [linearOffers(3)], [mintlify]: [mintlifyOffers(30)] },
    quietAfter: (lines, asked) =>
      lines.filter((line) => line.startsWith('offers changed')).length === 2 &&
      askedAbout(linear, 1)(lines, asked) &&
      askedAbout(mintlify, 1)(lines, asked),
    decisions: programs(linear, mintlify),
    ahead: 31 * 24 * 3_600_000,
  });

  assert.deepEqual(
    second.lines.toSorted(),
    [
      `offers changed ${linear}: credits $2,000, free_period 3 months`,
      `offers changed ${mintlify}: discount 30%`,
    ],
    second.errors,
  );
  assert.deepEqual(second.asked.map(({ page }) => page).toSorted(), [
    linear,
    mintlify,
  ]);
});

test('a fee waiver that the answer states as a 0% discount is logged as a discount with no percent, and a later answer that states it with no percent logs nothing after a restart', async (t) => {
  await using data = await new TemporaryFiles().directory('credits-data-');
  const openrouter = 'https://openrouter.ai/startup-program';
  const rows = [[openrouter, 'OpenRouter', 'Inference credits']] as const;
  // openrouter.ai/startup-program, trimmed on 2026-10-30.
  const page = (more: string) =>
    ok(`<!doctype html><html><head><title>Startup Program | OpenRouter</title></head><body>
<main><h1>OpenRouter for Startups</h1><p>One API. Every Model. Zero Lock-In.</p>
<p>Eligible startups get up to $5,000 in universal inference credits usable across leading frontier and open models with 0% processing fees.</p>${more}
<h2>What is the offer worth?</h2>
<p>Eligible startups can receive up to $5,000 in universal inference credits, usable across 600+ models available on OpenRouter, along with 0% processing fees for 12 months (including both platform fees and BYOK fees).</p></main></body></html>`);
  const credits = {
    quote:
      'Eligible startups get up to $5,000 in universal inference credits usable across leading frontier and open models with 0% processing fees.',
    kind: 'credits',
    value: { amount: 5_000, currency: 'USD' },
    duration: null,
    who: 'Eligible startups',
  };
  const waiver = {
    quote:
      'Eligible startups can receive up to $5,000 in universal inference credits, usable across 600+ models available on OpenRouter, along with 0% processing fees for 12 months (including both platform fees and BYOK fees).',
    kind: 'discount',
    duration: '12 months',
    who: 'Eligible startups',
    value: null,
  };
  // Haiku 5.5's answer for the page on both eval runs of 2026-10-31.
  const first = await running(data.path, {
    signal: t.signal,
    pages: { ...lists(rows), [openrouter]: page('') },
    model: { [openrouter]: [{ offers: [credits, { ...waiver, percent: 0 }] }] },
    until: has('new program'),
    decisions: programs(openrouter),
    ahead: 0,
  });
  assert.deepEqual(
    first.lines,
    [
      `new program ${openrouter}: credits $5,000 ("${credits.quote}"); discount ("${waiver.quote}")`,
    ],
    first.errors,
  );

  // A month later the page gains a sentence, and the new answer states the
  // waiver with no percent, as answers of the earlier prompt did on one of
  // two runs (#3481).
  const second = await running(data.path, {
    signal: t.signal,
    pages: {
      ...lists(rows),
      [openrouter]: page(
        '\n<p>Pay only for the tokens you use. No platform markup.</p>',
      ),
    },
    model: {
      [openrouter]: [{ offers: [credits, { ...waiver, percent: null }] }],
    },
    quietAfter: askedAbout(openrouter, 1),
    decisions: programs(openrouter),
    ahead: 31 * 24 * 3_600_000,
  });

  assert.equal(second.asked.length, 1, second.errors);
  assert.deepEqual(second.lines, [], second.errors);
});

test('a company page that refuses the crawl is logged as not read, with its address and answer, and its program is not logged as missing, as no page of it was read', async (t) => {
  await using data = await new TemporaryFiles().directory('credits-data-');
  const { lines, errors } = await running(data.path, {
    signal: t.signal,
    pages: {
      ...lists([['https://openai.com/startups/', 'OpenAI', 'API credits']]),
      'https://openai.com/startups/': cloudflareChallenge,
    },
    // Two seconds after the line, so a missing line would be logged by then.
    quietAfter: has('could not read'),
    decisions: {},
    ahead: 0,
    model: {},
  });

  assert.ok(
    lines.some((line) =>
      line.startsWith(
        'could not read https://openai.com/startups/: Request failed with status code 403',
      ),
    ),
    `${lines.join('\n')}\n${errors}`,
  );
  assert.deepEqual(
    lines.filter((line) => line.includes('no program page found')),
    [],
  );
});

test('stopping the app during a model call stores no failure, so the page is still reported when it fails after a restart', async (t) => {
  await using data = await new TemporaryFiles().directory('credits-data-');
  const aws = 'https://aws.amazon.com/startups/credits';
  const pages = {
    ...lists([[aws, 'AWS', 'Up to $200,000']]),
    [aws]: awsProgram('$200,000'),
  };
  const first = await running(data.path, {
    signal: t.signal,
    pages,
    model: { [aws]: [{ hold: true }] },
    until: (_lines, asked) => asked.length === 1,
    decisions: programs(aws),
    ahead: 0,
  });
  // The stop ends the app by its signal, as a Ctrl-C in a shell does.
  assert.deepEqual(first.end, { signal: 'SIGINT' }, first.errors);
  assert.deepEqual(first.lines, [], first.errors);

  // A failure that the stop stored would be the restart's baseline, and the
  // restart would log nothing for it.
  const failing: Answer = {
    status: 500,
    body: { error: { message: 'Internal server error', type: 'server_error' } },
  };
  const second = await running(data.path, {
    signal: t.signal,
    pages,
    model: { [aws]: [failing, failing, failing] },
    until: has('could not extract'),
    decisions: programs(aws),
    ahead: 31 * 24 * 3_600_000,
  });

  assert.deepEqual(
    second.lines,
    [`could not extract ${aws}: Internal server error`],
    second.errors,
  );
});

test('a page that Jev labels home or list is not sent to the offer model, and the program that the list names for it is logged as no program page found, a program page whose answer states no offer is logged as a new program with no offer found, and a later answer that states one is logged as offers changed', async (t) => {
  await using data = await new TemporaryFiles().directory('credits-data-');
  const anthropic = 'https://www.anthropic.com/';
  const directory = 'https://startupsmap.co.in/';
  const microsoft = 'https://www.microsoft.com/en-us/startups';
  const rows = [
    [anthropic, 'Anthropic Startup Program', 'API credits'],
    [directory, 'Startups Map', 'Programs in India'],
    [microsoft, 'Microsoft', 'Up to $150,000'],
  ] as const;
  const decisions = {
    [anthropic]: { kind: 'home' },
    [directory]: { kind: 'list' },
    ...programs(microsoft),
  };
  // startupsmap.co.in, trimmed on 2026-10-31: a directory of programs.
  const directoryPage =
    ok(`<!doctype html><html><head><title>Startups Map</title></head><body>
<main><h1>Startup programs in India</h1><p>Accelerators, incubators and credits for founders, by city.</p></main></body></html>`);
  const first = await running(data.path, {
    signal: t.signal,
    pages: {
      ...lists(rows),
      [anthropic]: anthropicHome,
      [directory]: directoryPage,
      [microsoft]: microsoftProgram,
    },
    model: { [microsoft]: [{ offers: [] }] },
    decisions,
    until: (lines) =>
      has('new program')(lines) &&
      lines.filter((line) => line.includes('no program page found')).length ===
        2,
    ahead: 0,
  });
  assert.deepEqual(
    first.lines.toSorted(),
    [
      `Anthropic Startup Program: no program page found (${anthropic} linked by ${avinash})`,
      `Startups Map: no program page found (${directory} linked by ${avinash})`,
      `new program ${microsoft}: no offer found`,
    ],
    first.errors,
  );
  assert.deepEqual(
    first.asked.map(({ page }) => page),
    [microsoft],
  );
  assert.deepEqual(first.decided.map(({ page }) => page).toSorted(), [
    directory,
    anthropic,
    microsoft,
  ]);

  // A month later the page gains a sentence and the new answer states the
  // credits.
  const second = await running(data.path, {
    signal: t.signal,
    pages: {
      ...lists(rows),
      [anthropic]: anthropicHome,
      [directory]: directoryPage,
      [microsoft]: ok(
        microsoftProgram.body.replace(
          '</main>',
          '<p>Join more than 100,000 founders who build on Azure.</p></main>',
        ),
      ),
    },
    model: { [microsoft]: [microsoftOffers] },
    decisions,
    until: has('offers changed'),
    ahead: 31 * 24 * 3_600_000,
  });
  assert.deepEqual(
    second.lines,
    [`offers changed ${microsoft}: credits $150,000`],
    second.errors,
  );
});

test('a page that Jev cannot label after the AI SDK retries is logged as could not label, and the other page still reports', async (t) => {
  await using data = await new TemporaryFiles().directory('credits-data-');
  const aws = 'https://aws.amazon.com/startups/credits';
  const microsoft = 'https://www.microsoft.com/en-us/startups';
  const { lines, decided, errors } = await running(data.path, {
    signal: t.signal,
    pages: {
      ...lists([
        [aws, 'AWS', 'Up to $200,000'],
        [microsoft, 'Microsoft', 'Up to $150,000'],
      ]),
      [aws]: awsProgram('$200,000'),
      [microsoft]: microsoftProgram,
    },
    model: { [microsoft]: [microsoftOffers] },
    decisions: {
      [aws]: { status: 429, message: 'Rate limit exceeded' },
      ...programs(microsoft),
    },
    until: (lines) =>
      has('could not label')(lines) && has('new program')(lines),
    ahead: 0,
  });

  assert.deepEqual(
    lines.toSorted(),
    [
      `could not label ${aws}: Rate limit exceeded`,
      `new program ${microsoft}: credits $150,000 ("up to $150,000 in credits")`,
    ],
    errors,
  );
  // A first call and the AI SDK's two retries.
  assert.equal(decided.filter(({ page }) => page === aws).length, 3);
});

test('a 401 from OpenRouter ends the app with the reason, and logs no page as not labelled', async (t) => {
  await using data = await new TemporaryFiles().directory('credits-data-');
  const aws = 'https://aws.amazon.com/startups/credits';
  const { lines, end, errors } = await running(data.path, {
    signal: t.signal,
    pages: {
      ...lists([[aws, 'AWS', 'Up to $200,000']]),
      [aws]: awsProgram('$200,000'),
    },
    model: {},
    // What OpenRouter answered a wrong key on 2026-10-31.
    decisions: { [aws]: { status: 401, message: 'User not found.' } },
    until: () => false,
    ahead: 0,
  });

  assert.notEqual(end.exitCode, 0, `${lines.join('\n')}\n${errors}`);
  assert.match(errors, /User not found\./u);
  assert.deepEqual(
    lines.filter((line) => line.startsWith('could not label')),
    [],
  );
});

test('a program that a list names and whose page Jev labels home is logged as no program page found, with its name, link and list', async (t) => {
  await using data = await new TemporaryFiles().directory('credits-data-');
  const anthropic = 'https://www.anthropic.com/';
  const { lines, errors } = await running(data.path, {
    signal: t.signal,
    pages: {
      ...lists([[anthropic, 'Anthropic Startup Program', 'API credits']]),
      [anthropic]: anthropicHome,
    },
    model: {},
    decisions: { [anthropic]: { kind: 'home' } },
    until: has('Anthropic Startup Program: no program page found'),
    ahead: 0,
  });

  assert.deepEqual(
    lines,
    [
      `Anthropic Startup Program: no program page found (${anthropic} linked by ${avinash})`,
    ],
    errors,
  );
});

// claude.com/programs/startups, trimmed on 2026-10-31.
const claudeProgram =
  ok(`<!doctype html><html><head><title>Claude for Startups</title></head><body>
<main><h1>Claude for Startups</h1><p>Access discounts and credits worth up to $45,000 from companies building with Claude.</p></main></body></html>`);
const claudeOffers: Answer = {
  offers: [
    {
      quote:
        'Access discounts and credits worth up to $45,000 from companies building with Claude.',
      kind: 'credits',
      value: { amount: 45_000, currency: 'USD' },
      duration: null,
      who: null,
    },
  ],
};

test('a program whose list links a page that gives no text, such as a page that only a script fills, is logged as no program page found once the crawl of the list is complete', async (t) => {
  await using data = await new TemporaryFiles().directory('credits-data-');
  const linear = 'https://linear.app/startups';
  // A page that a script renders, as Vite's index.html is: the crawler runs
  // no script, so the page holds no text to store or label.
  const shell =
    ok(`<!doctype html><html><head><title>Linear</title></head><body>
<div id="root"></div><script type="module" src="/assets/index.js"></script></body></html>`);
  const { lines, decided, errors } = await running(data.path, {
    signal: t.signal,
    pages: {
      ...lists([[linear, 'Linear', 'Free Business plan']]),
      [linear]: shell,
    },
    model: {},
    decisions: {},
    until: has('Linear: no program page found'),
    ahead: 0,
  });

  assert.deepEqual(
    lines,
    [`Linear: no program page found (${linear} linked by ${avinash})`],
    errors,
  );
  assert.deepEqual(decided, []);
});

test('a program whose name another list gives to a program page on another website is not logged as missing', async (t) => {
  await using data = await new TemporaryFiles().directory('credits-data-');
  const anthropic = 'https://www.anthropic.com/';
  const claude = 'https://claude.com/programs/startups';
  // Both lists as they link Anthropic's program on 2026-10-31.
  const { lines, errors } = await running(data.path, {
    signal: t.signal,
    pages: {
      [avinash]: githubList('/avinash201199/awesome-startup-credits', [
        [
          anthropic,
          'Anthropic Startup Program',
          '$25K–$100K+ Claude API credits',
        ],
      ]),
      [doanbactam]: githubList('/doanbactam/awesome-builder-programs', [
        [claude, 'Anthropic Startup Program', 'API credits'],
      ]),
      [anthropic]: anthropicHome,
      [claude]: claudeProgram,
    },
    model: { [claude]: [claudeOffers] },
    decisions: { [anthropic]: { kind: 'home' }, ...programs(claude) },
    // Two seconds after the new program, so a missing line would be logged
    // by then.
    quietAfter: has('new program'),
    ahead: 0,
  });

  assert.deepEqual(
    lines,
    [
      `new program ${claude}: credits $45,000 ("Access discounts and credits worth up to $45,000 from companies building with Claude.")`,
    ],
    errors,
  );
});

test('a program whose link shares its registrable domain with a program page is not logged as missing', async (t) => {
  await using data = await new TemporaryFiles().directory('credits-data-');
  const home = 'https://vercel.com/';
  const startups = 'https://vercel.com/startups';
  const { lines, errors } = await running(data.path, {
    signal: t.signal,
    pages: {
      ...lists([
        [home, 'Vercel', 'Credits + AI Accelerator'],
        [startups, 'Vercel Startups', 'Hosting credits'],
      ]),
      // vercel.com, trimmed on 2026-10-31: enough text for a page record.
      [home]:
        ok(`<!doctype html><html><head><title>Vercel: Build and deploy the best web experiences with the AI Cloud</title></head><body>
<main><h1>Build and deploy on the AI Cloud.</h1>
<p>Vercel provides the developer tools and cloud infrastructure to build, scale, and secure a faster, more personalized web.</p></main></body></html>`),
      [startups]:
        ok(`<!doctype html><html><head><title>Vercel for Startups</title></head><body>
<main><h1>Vercel for Startups</h1><p>Eligible teams get up to $30,000 in credits for their first year.</p></main></body></html>`),
    },
    model: {
      [startups]: [
        {
          offers: [
            {
              quote:
                'Eligible teams get up to $30,000 in credits for their first year.',
              kind: 'credits',
              value: { amount: 30_000, currency: 'USD' },
              duration: null,
              who: null,
            },
          ],
        },
      ],
    },
    decisions: { [home]: { kind: 'home' }, ...programs(startups) },
    quietAfter: has('new program'),
    ahead: 0,
  });

  assert.deepEqual(
    lines,
    [
      `new program ${startups}: credits $30,000 ("Eligible teams get up to $30,000 in credits for their first year.")`,
    ],
    errors,
  );
});

test('two pages that declare one canonical URL are each stored, so the program of each page finds its program page and neither is logged as missing', async (t) => {
  await using data = await new TemporaryFiles().directory('credits-data-');
  const canonical = 'https://mercury.com/startups';
  const slash = 'https://mercury.com/startups/';
  const other = 'https://mercury.io/startups';
  const mercuryProgram = (url: string) =>
    ok(`<!doctype html><html><head><title>Mercury for Startups</title>
<link rel="canonical" href="${canonical}"></head><body>
<main><h1>Mercury for Startups</h1><p>Startups that bank with Mercury get $500 when they deposit $10,000.</p><p>${url}</p></main></body></html>`);
  const { lines, errors } = await running(data.path, {
    signal: t.signal,
    pages: {
      ...lists([
        [slash, 'Mercury', 'Banking perks'],
        [other, 'Mercury IO', 'Banking perks'],
      ]),
      [slash]: mercuryProgram(slash),
      [other]: mercuryProgram(other),
    },
    model: {
      [canonical]: [
        {
          offers: [
            {
              quote:
                'Startups that bank with Mercury get $500 when they deposit $10,000.',
              kind: 'credits',
              value: { amount: 500, currency: 'USD' },
              duration: null,
              who: null,
            },
          ],
        },
      ],
    },
    decisions: programs(canonical),
    quietAfter: has('new program'),
    ahead: 0,
  });

  assert.deepEqual(
    lines,
    [
      `new program ${canonical}: credits $500 ("Startups that bank with Mercury get $500 when they deposit $10,000.")`,
    ],
    errors,
  );
});

test('a list that links one page twice names the page once in the program that is logged as missing', async (t) => {
  await using data = await new TemporaryFiles().directory('credits-data-');
  const anthropic = 'https://www.anthropic.com/';
  const { lines, errors } = await running(data.path, {
    signal: t.signal,
    pages: {
      ...lists([
        [anthropic, 'Anthropic Startup Program', 'API credits'],
        [anthropic, 'Anthropic', 'Claude API credits'],
      ]),
      [anthropic]: anthropicHome,
    },
    model: {},
    decisions: { [anthropic]: { kind: 'home' } },
    until: has('Anthropic Startup Program: no program page found'),
    ahead: 0,
  });

  assert.deepEqual(
    lines,
    [
      `Anthropic Startup Program: no program page found (${anthropic} linked by ${avinash})`,
    ],
    errors,
  );
});

test('a list that redirects to its new address, as a renamed GitHub repository does, still names its programs', async (t) => {
  await using data = await new TemporaryFiles().directory('credits-data-');
  const anthropic = 'https://www.anthropic.com/';
  const renamed = 'https://github.com/avinash201199/startup-credits';
  const { lines, errors } = await running(data.path, {
    signal: t.signal,
    pages: {
      [avinash]: { status: 301, location: renamed },
      [renamed]: githubList('/avinash201199/startup-credits', [
        [anthropic, 'Anthropic Startup Program', 'API credits'],
      ]),
      [doanbactam]: githubList('/doanbactam/awesome-builder-programs', []),
      [anthropic]: anthropicHome,
    },
    model: {},
    decisions: { [anthropic]: { kind: 'home' } },
    until: has('Anthropic Startup Program: no program page found'),
    ahead: 0,
  });

  assert.deepEqual(
    lines,
    [
      `Anthropic Startup Program: no program page found (${anthropic} linked by ${avinash})`,
    ],
    errors,
  );
});

// vercel.com, trimmed on 2026-10-31: its menu links the program and a page
// that is no program; its robots.txt names a sitemap.
const vercelHome =
  ok(`<!doctype html><html><head><title>Vercel: Build and deploy the best web experiences with the AI Cloud</title></head><body>
<nav><a href="/startups">Startups</a><a href="/pricing">Pricing</a></nav>
<main><h1>Build and deploy on the AI Cloud.</h1>
<p>Vercel provides the developer tools and cloud infrastructure to build, scale, and secure a faster, more personalized web.</p></main></body></html>`);
const vercelStartups =
  ok(`<!doctype html><html><head><title>Vercel for Startups</title></head><body>
<main><h1>Vercel for Startups</h1><p>Eligible teams get up to $30,000 in credits for their first year.</p></main></body></html>`);
const vercelCredits: Answer = {
  offers: [
    {
      quote:
        'Eligible teams get up to $30,000 in credits for their first year.',
      kind: 'credits',
      value: { amount: 30_000, currency: 'USD' },
      duration: null,
      who: null,
    },
  ],
};

test('a home page that a list links is searched one step, so the program page that its menu links is reported and the program is not missing, a link that matches no expand pattern is not requested, and a sitemap that its robots.txt names but that does not load is not logged', async (t) => {
  await using data = await new TemporaryFiles().directory('credits-data-');
  const home = 'https://vercel.com/';
  const startups = 'https://vercel.com/startups';
  const broken = 'https://vercel.com/broken-sitemap.xml';
  const { lines, requests, errors } = await running(data.path, {
    signal: t.signal,
    pages: {
      ...lists([[home, 'Vercel', 'Credits + AI Accelerator']]),
      [home]: vercelHome,
      [startups]: vercelStartups,
      'https://vercel.com/robots.txt': plain(
        `User-agent: *\nAllow: /\nSitemap: ${broken}\n`,
      ),
      [broken]: { status: 500, type: 'text/plain', body: 'Server error' },
    },
    model: { [startups]: [vercelCredits] },
    decisions: { [home]: { kind: 'home' }, ...programs(startups) },
    // The offers come after the pass, so its failures are logged by then;
    // two seconds more for a missing line.
    quietAfter: has('new program'),
    ahead: 0,
  });

  assert.deepEqual(
    lines,
    [
      `new program ${startups}: credits $30,000 ("Eligible teams get up to $30,000 in credits for their first year.")`,
    ],
    errors,
  );
  assert.ok(requests.includes(broken), errors);
  assert.ok(!requests.includes('https://vercel.com/pricing'), errors);
});

test('the search inside a linked website keeps a page whose last path segment names startups, such as /startups, /hubspot-for-startups-for-education or /startup-program/, and requests no page under a startup section, such as its blog or its events', async (t) => {
  await using data = await new TemporaryFiles().directory('credits-data-');
  const home = 'https://www.hubspot.com/';
  const startups = 'https://www.hubspot.com/startups';
  const education =
    'https://www.hubspot.com/hubspot-for-startups-for-education';
  const blog = 'https://www.hubspot.com/startups/blog';
  const events = 'https://www.hubspot.com/startups/community/events';
  const sitemap = 'https://www.hubspot.com/sitemap-startups.xml';
  const neo4j = 'https://neo4j.com/';
  const neo4jProgram = 'https://neo4j.com/startup-program/';
  const neo4jSitemap = 'https://neo4j.com/sitemap.xml';
  const offer =
    'Eligible startups get up to 90% off HubSpot software in year one.';
  const { lines, requests, errors } = await running(data.path, {
    signal: t.signal,
    pages: {
      ...lists([
        [home, 'HubSpot', 'Discount on HubSpot'],
        [neo4j, 'Neo4j', 'Startup program'],
      ]),
      [home]:
        ok(`<!doctype html><html><head><title>HubSpot | Software and Tools for your Business</title></head><body>
<main><h1>Grow better with HubSpot</h1><p>HubSpot is an AI-powered customer platform with the software, integrations and resources you need to connect marketing, sales and service.</p></main></body></html>`),
      'https://www.hubspot.com/robots.txt': plain(
        `User-agent: *\nAllow: /\nSitemap: ${sitemap}\n`,
      ),
      // The startup pages of the sitemap, as the acceptance test of
      // 2026-11-01 found them.
      [sitemap]: {
        status: 200,
        type: 'application/xml',
        body: `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${[startups, education, blog, events].map((url) => `<url><loc>${url}</loc></url>`).join('')}</urlset>`,
      },
      [startups]:
        ok(`<!doctype html><html><head><title>HubSpot for Startups</title></head><body>
<main><h1>HubSpot for Startups</h1><p>${offer}</p></main></body></html>`),
      [education]:
        ok(`<!doctype html><html><head><title>HubSpot for Startups for Education</title></head><body>
<main><h1>HubSpot for Startups for Education</h1><p>Universities and accelerators that teach entrepreneurship can bring HubSpot into their programs.</p></main></body></html>`),
      [blog]:
        ok(`<!doctype html><html><head><title>HubSpot for Startups Blog</title></head><body>
<main><h1>The HubSpot for Startups blog</h1><p>Stories, playbooks and advice for founders who build and scale a startup.</p></main></body></html>`),
      [events]:
        ok(`<!doctype html><html><head><title>Startup events | HubSpot</title></head><body>
<main><h1>Events for startups</h1><p>Meet other founders at HubSpot for Startups events around the world.</p></main></body></html>`),
      [neo4j]:
        ok(`<!doctype html><html><head><title>Neo4j Graph Database & Analytics</title></head><body>
<main><h1>The graph database for connected data</h1><p>Neo4j helps developers build intelligent applications on connected data.</p></main></body></html>`),
      'https://neo4j.com/robots.txt': plain(
        `User-agent: *\nAllow: /\nSitemap: ${neo4jSitemap}\n`,
      ),
      [neo4jSitemap]: {
        status: 200,
        type: 'application/xml',
        body: `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${neo4jProgram}</loc></url></urlset>`,
      },
      [neo4jProgram]:
        ok(`<!doctype html><html><head><title>Neo4j Startup Program</title></head><body>
<main><h1>Neo4j Startup Program</h1><p>Early-stage companies can build on Neo4j with help from our startup team.</p></main></body></html>`),
    },
    model: {
      [startups]: [
        {
          offers: [
            {
              quote: offer,
              kind: 'discount',
              percent: 90,
              duration: 'year one',
              who: 'Eligible startups',
              value: null,
            },
          ],
        },
      ],
      [education]: [{ offers: [] }],
      [neo4jProgram]: [{ offers: [] }],
    },
    decisions: {
      [home]: { kind: 'home' },
      [neo4j]: { kind: 'home' },
      ...programs(startups, education, neo4jProgram),
    },
    quietAfter: (lines) =>
      lines.filter((line) => line.startsWith('new program')).length === 3,
    ahead: 0,
  });

  assert.deepEqual(
    lines.toSorted(),
    [
      `new program ${neo4jProgram}: no offer found`,
      `new program ${education}: no offer found`,
      `new program ${startups}: discount 90% ("${offer}")`,
    ],
    errors,
  );
  assert.deepEqual(
    requests.filter((url) => url === blog || url === events),
    [],
  );
});

test("a partner's program page that a home page links on another website is reported, and does not stand for the program that the list names", async (t) => {
  await using data = await new TemporaryFiles().directory('credits-data-');
  const home = 'https://vercel.com/';
  // AWS's program page: the search inside a linked website keeps a page
  // whose last path segment names startups.
  const partner = 'https://aws.amazon.com/startups';
  const { lines, errors } = await running(data.path, {
    signal: t.signal,
    pages: {
      ...lists([[home, 'Vercel', 'Credits + AI Accelerator']]),
      [home]:
        ok(`<!doctype html><html><head><title>Vercel: Build and deploy the best web experiences with the AI Cloud</title></head><body>
<nav><a href="${partner}">AWS Activate credits for our customers</a></nav>
<main><h1>Build and deploy on the AI Cloud.</h1>
<p>Vercel provides the developer tools and cloud infrastructure to build, scale, and secure a faster, more personalized web.</p></main></body></html>`),
      [partner]: awsProgram('$200,000'),
    },
    model: {
      [partner]: [
        {
          offers: [
            {
              quote: 'Up to $5,000 USD in Activate Credits',
              kind: 'credits',
              value: { amount: 5_000, currency: 'USD' },
              duration: null,
              who: null,
            },
          ],
        },
      ],
    },
    decisions: { [home]: { kind: 'home' }, ...programs(partner) },
    quietAfter: (lines) =>
      has('new program')(lines) && has('Vercel: no program page found')(lines),
    ahead: 0,
  });

  assert.deepEqual(
    lines.toSorted(),
    [
      `Vercel: no program page found (${home} linked by ${avinash})`,
      `new program ${partner}: credits $5,000 ("Up to $5,000 USD in Activate Credits")`,
    ],
    errors,
  );
});

test('a program whose list link redirects to the company page that Jev labels home is logged as no program page found, with the link the list gives', async (t) => {
  await using data = await new TemporaryFiles().directory('credits-data-');
  const linked = 'https://anthropic.com/';
  const home = 'https://www.anthropic.com/';
  const { lines, errors } = await running(data.path, {
    signal: t.signal,
    pages: {
      ...lists([[linked, 'Anthropic Startup Program', 'API credits']]),
      [linked]: { status: 301, location: home },
      [home]: anthropicHome,
    },
    model: {},
    decisions: { [home]: { kind: 'home' } },
    until: has('Anthropic Startup Program: no program page found'),
    ahead: 0,
  });

  assert.deepEqual(
    lines,
    [
      `Anthropic Startup Program: no program page found (${linked} linked by ${avinash})`,
    ],
    errors,
  );
});

// A page in one language, as aws.amazon.com/de/training/startups/ declared
// its copies on 2026-11-02: in its head, an hreflang link for each copy that
// it names, itself included, and a language menu that links the copies.
const localized = (
  title: string,
  text: string,
  head: readonly (readonly [string, string])[],
  menu: readonly string[] = head.map(([, url]) => url),
) =>
  ok(`<!doctype html><html><head><title>${title}</title>
${head.map(([language, url]) => `<link rel="alternate" hreflang="${language}" href="${url}">`).join('\n')}
</head><body><nav>${menu.map((url) => `<a href="${url}">${url}</a>`).join('')}</nav>
<main><h1>${title}</h1><p>${text}</p></main></body></html>`);

const trainingOffer =
  'Startups can get up to $10,000 in AWS credits for training.';
const trainingCredits: Answer = {
  offers: [
    {
      quote: trainingOffer,
      kind: 'credits',
      value: { amount: 10_000, currency: 'USD' },
      duration: null,
      who: null,
    },
  ],
};

test('a page and its German copy, which each declare the other, go to Jev and to the offer model once, as the English copy, and the program is logged once', async (t) => {
  await using data = await new TemporaryFiles().directory('credits-data-');
  const english = 'https://aws.amazon.com/training/startups/';
  const german = 'https://aws.amazon.com/de/training/startups/';
  const copies = [
    ['en-us', english],
    ['de-de', german],
  ] as const;
  const { lines, requests, asked, decided, errors } = await running(data.path, {
    signal: t.signal,
    pages: {
      ...lists([[english, 'AWS Training', 'Credits for training']]),
      [english]: localized('AWS Training for Startups', trainingOffer, copies),
      [german]: localized(
        'AWS Schulungen für Startups',
        'Startups erhalten bis zu 10.000 USD in AWS-Gutschriften für Schulungen.',
        copies,
      ),
    },
    model: { [english]: [trainingCredits] },
    decisions: programs(english),
    quietAfter: has('new program'),
    ahead: 0,
  });

  assert.deepEqual(
    lines,
    [`new program ${english}: credits $10,000 ("${trainingOffer}")`],
    errors,
  );
  assert.ok(requests.includes(german), errors);
  assert.deepEqual(
    decided.map(({ page }) => page),
    [english],
  );
  assert.deepEqual(
    asked.map(({ page }) => page),
    [english],
  );
});

test('of the copies that declare each other, the x-default one goes to the models, else an English one, also when another URL is smaller, else the smallest URL, whatever order a page declares them in', async (t) => {
  await using data = await new TemporaryFiles().directory('credits-data-');
  const stripe = 'https://stripe.com/startups';
  const stripeCopies = [
    ['x-default', stripe],
    ['en-gb', 'https://stripe.com/gb/startups'],
    ['de', 'https://stripe.com/de/startups'],
  ] as const;
  const aws = 'https://aws.amazon.com/training/startups/';
  const awsCopies = [
    ['en-us', aws],
    ['de-de', 'https://aws.amazon.com/de/training/startups/'],
    ['ja-jp', 'https://aws.amazon.com/ja/training/startups/'],
  ] as const;
  const notion = 'https://www.notion.com/de-de/startups';
  const notionCopies = [
    ['ja-jp', 'https://www.notion.com/ja-jp/startups'],
    ['fr-fr', 'https://www.notion.com/fr-fr/startups'],
    ['de-de', notion],
  ] as const;
  const page = (copies: readonly (readonly [string, string])[]) =>
    Object.fromEntries(
      copies.map(([language, url]) => [
        url,
        localized(
          `Startups (${language})`,
          `Our startup program in ${language}.`,
          copies,
        ),
      ]),
    );
  const { lines, decided, errors } = await running(data.path, {
    signal: t.signal,
    pages: {
      ...lists([
        [stripe, 'Stripe', 'Discount'],
        [aws, 'AWS Training', 'Credits for training'],
        [notion, 'Notion', 'Free months'],
      ]),
      ...page(stripeCopies),
      ...page(awsCopies),
      ...page(notionCopies),
    },
    model: Object.fromEntries(
      [stripe, aws, notion].map((url) => [url, [{ offers: [] }]]),
    ),
    decisions: programs(stripe, aws, notion),
    quietAfter: (lines) =>
      lines.filter((line) => line.startsWith('new program')).length === 3,
    ahead: 0,
  });

  assert.deepEqual(
    lines.toSorted(),
    [
      `new program ${aws}: no offer found`,
      `new program ${stripe}: no offer found`,
      `new program ${notion}: no offer found`,
    ],
    errors,
  );
  assert.deepEqual(decided.map(({ page }) => page).toSorted(), [
    aws,
    stripe,
    notion,
  ]);
});

test("copies that a page's head and a sitemap's xhtml:link declare between them are one group, though neither declaration alone names both ways", async (t) => {
  await using data = await new TemporaryFiles().directory('credits-data-');
  const home = 'https://www.hubspot.com/';
  const english = 'https://www.hubspot.com/startups';
  const german = 'https://www.hubspot.com/de/startups';
  const sitemap = 'https://www.hubspot.com/sitemap-startups.xml';
  const { lines, requests, decided, errors } = await running(data.path, {
    signal: t.signal,
    pages: {
      ...lists([[home, 'HubSpot', 'Discount on HubSpot']]),
      [home]:
        ok(`<!doctype html><html><head><title>HubSpot | Software and Tools for your Business</title></head><body>
<main><h1>Grow better with HubSpot</h1><p>HubSpot is an AI-powered customer platform with the software, integrations and resources you need to connect marketing, sales and service.</p></main></body></html>`),
      'https://www.hubspot.com/robots.txt': plain(
        `User-agent: *\nAllow: /\nSitemap: ${sitemap}\n`,
      ),
      // The English page first, then its German copy, which only the
      // sitemap says is a copy of the English page.
      [sitemap]: {
        status: 200,
        type: 'application/xml',
        body: `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml"><url><loc>${english}</loc></url><url><loc>${german}</loc><xhtml:link rel="alternate" hreflang="en" href="${english}"/></url></urlset>`,
      },
      [english]: localized(
        'HubSpot for Startups',
        'Eligible startups get HubSpot software at a discount.',
        [
          ['en', english],
          ['de', german],
        ],
        [],
      ),
      [german]: localized(
        'HubSpot für Startups',
        'Berechtigte Startups erhalten HubSpot-Software mit Rabatt.',
        [],
      ),
    },
    model: { [english]: [{ offers: [] }] },
    decisions: { [home]: { kind: 'home' }, ...programs(english) },
    quietAfter: has('new program'),
    ahead: 0,
  });

  assert.deepEqual(lines, [`new program ${english}: no offer found`], errors);
  assert.ok(requests.includes(german), errors);
  assert.deepEqual(decided.map(({ page }) => page).toSorted(), [home, english]);
});

test('a copy that names a page which does not name it back is its own group, so both pages go to the models', async (t) => {
  await using data = await new TemporaryFiles().directory('credits-data-');
  const english = 'https://aws.amazon.com/training/startups/';
  const german = 'https://aws.amazon.com/de/training/startups/';
  const { lines, decided, errors } = await running(data.path, {
    signal: t.signal,
    pages: {
      ...lists([[english, 'AWS Training', 'Credits for training']]),
      [english]: localized(
        'AWS Training for Startups',
        trainingOffer,
        [['en-us', english]],
        [german],
      ),
      [german]: localized(
        'AWS Schulungen für Startups',
        'Startups erhalten bis zu 10.000 USD in AWS-Gutschriften für Schulungen.',
        [
          ['en-us', english],
          ['de-de', german],
        ],
      ),
    },
    model: { [english]: [trainingCredits], [german]: [{ offers: [] }] },
    decisions: programs(english, german),
    quietAfter: (lines) =>
      lines.filter((line) => line.startsWith('new program')).length === 2,
    ahead: 0,
  });

  assert.deepEqual(
    lines.toSorted(),
    [
      `new program ${german}: no offer found`,
      `new program ${english}: credits $10,000 ("${trainingOffer}")`,
    ],
    errors,
  );
  assert.deepEqual(decided.map(({ page }) => page).toSorted(), [
    german,
    english,
  ]);
});

test("a program whose list links a German copy takes the label of the copy's English page, so when Jev labels that page home the program is logged as no program page found", async (t) => {
  await using data = await new TemporaryFiles().directory('credits-data-');
  const english = 'https://aws.amazon.com/training/startups/';
  const german = 'https://aws.amazon.com/de/training/startups/';
  const copies = [
    ['en-us', english],
    ['de-de', german],
  ] as const;
  const { lines, errors } = await running(data.path, {
    signal: t.signal,
    pages: {
      ...lists([[german, 'AWS Training', 'Credits for training']]),
      [english]: localized(
        'AWS Training',
        'Learn to build on AWS with courses for every role.',
        copies,
      ),
      [german]: localized(
        'AWS Schulungen',
        'Lernen Sie, auf AWS zu bauen, mit Kursen für jede Rolle.',
        copies,
      ),
    },
    model: {},
    // The German copy stands alone until its English page is stored.
    decisions: { [english]: { kind: 'home' }, [german]: { kind: 'home' } },
    until: has('AWS Training: no program page found'),
    ahead: 0,
  });

  assert.deepEqual(
    lines,
    [`AWS Training: no program page found (${german} linked by ${avinash})`],
    errors,
  );
});

test("a program whose list links a German copy is not logged as missing while Jev cannot label the copy's English page", async (t) => {
  await using data = await new TemporaryFiles().directory('credits-data-');
  const english = 'https://aws.amazon.com/training/startups/';
  const german = 'https://aws.amazon.com/de/training/startups/';
  const copies = [
    ['en-us', english],
    ['de-de', german],
  ] as const;
  const { lines, errors } = await running(data.path, {
    signal: t.signal,
    pages: {
      ...lists([[german, 'AWS Training', 'Credits for training']]),
      [english]: localized('AWS Training for Startups', trainingOffer, copies),
      [german]: localized(
        'AWS Schulungen für Startups',
        'Startups erhalten bis zu 10.000 USD in AWS-Gutschriften für Schulungen.',
        copies,
      ),
    },
    model: {},
    decisions: {
      [english]: { status: 429, message: 'Rate limit exceeded' },
      [german]: { kind: 'home' },
    },
    quietAfter: has('could not label'),
    ahead: 0,
  });

  assert.deepEqual(
    lines,
    [`could not label ${english}: Rate limit exceeded`],
    errors,
  );
});

test('copies whose pages disagree on which one is x-default still send one page to the models, the smallest URL of those that any of them calls x-default', async (t) => {
  await using data = await new TemporaryFiles().directory('credits-data-');
  const global = 'https://www.figma.com/startups';
  const british = 'https://www.figma.com/gb/startups';
  const { lines, decided, errors } = await running(data.path, {
    signal: t.signal,
    pages: {
      ...lists([[british, 'Figma', 'Free seats']]),
      [global]: localized('Figma for Startups', 'Our startup program.', [
        ['x-default', global],
        ['en-gb', british],
      ]),
      [british]: localized('Figma for Startups (UK)', 'Our startup program.', [
        ['x-default', british],
        ['en', global],
      ]),
    },
    model: { [british]: [{ offers: [] }] },
    decisions: programs(british),
    quietAfter: has('new program'),
    ahead: 0,
  });

  assert.deepEqual(lines, [`new program ${british}: no offer found`], errors);
  assert.deepEqual(
    decided.map(({ page }) => page),
    [british],
  );
});
