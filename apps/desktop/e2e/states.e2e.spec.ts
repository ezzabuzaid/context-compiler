import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import type { TestContext } from 'node:test';

import { TemporaryFiles, isErrno } from '@zukhruf/fs';
import { describe, test } from '@zukhruf/parameterized-test';
import axe from 'axe-core';
import pixelmatch from 'pixelmatch';
import { type Page, _electron } from 'playwright';
import sharp from 'sharp';
import { z } from 'zod';

import { now } from '../states/connectors.ts';
import type { State } from '../states/state.ts';
import { states } from '../states/states.ts';

const appFolder = resolve(import.meta.dirname, '..');
const electronApp = resolve(
  z.string().parse(createRequire(import.meta.url)('electron')),
  '../../..',
);
// The approved screenshots, made on macOS with the light theme, the only one
// the app has.
const baselines = join(import.meta.dirname, 'baselines/darwin');
// The screenshots that differ from them, outside git.
const outputs = join(appFolder, 'outputs/states');

// What axe says of the text in each destructive Alert, zukhruf #9840. Once its
// fix is installed, the states that show such an Alert fail: delete it then.
const destructiveAlert = '[data-slot="alert"].text-destructive';
const knownContrast =
  'insufficient color contrast of 4.49 (foreground color: #ea1a23, background color: #ffffff';

// Runs body against the built app in its own HOME and profile, with the
// stand-in CLI playing the state, once the page shows it. hidden-electron.sh
// keeps it off the screen. The app is no child of the test: the test's deadline
// kills it by its pid.
async function withState(
  t: TestContext,
  name: string,
  { route, search, press, shows }: State,
  body: (page: Page) => Promise<void>,
): Promise<void> {
  await using home = await new TemporaryFiles().directory('cc-state-', {
    parent: '/tmp',
    files: { 'cli/state': name },
  });
  await using main = await _electron.launch({
    executablePath: join(appFolder, 'scripts/hidden-electron.sh'),
    args: [
      appFolder,
      `--user-data-dir=${join(home.path, 'user-data')}`,
      // The pixels do not depend on the display the Mac has.
      '--force-device-scale-factor=2',
      '--force-color-profile=srgb',
    ],
    // The page writes each time in the time zone of the Mac.
    timezoneId: 'UTC',
    env: {
      HOME: home.path,
      PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
      ELECTRON_APP: electronApp,
      ELECTRON_RENDERER_URL: '',
      CONTEXT_COMPILER_CLI: JSON.stringify([
        process.execPath,
        join(appFolder, 'states/cli.ts'),
        '--folder',
        join(home.path, 'cli'),
      ]),
    },
  });
  let stderr = '';
  main.process().stderr?.on('data', (chunk) => {
    stderr += String(chunk);
  });
  const pid = await main.evaluate(() => process.pid);
  const kill = () => {
    try {
      process.kill(pid, 'SIGKILL');
    } catch (error) {
      if (!isErrno(error, 'ESRCH')) throw error;
    }
  };
  t.signal.addEventListener('abort', kill, { once: true });
  try {
    const page = await main.firstWindow();
    await page.clock.setFixedTime(now);
    await page.goto(new URL(route, page.url()).href);
    if (search !== undefined) await page.getByRole('searchbox').fill(search);
    for (const button of press)
      await page
        .getByRole('button', { name: button, exact: true })
        .or(page.getByRole('switch', { name: button, exact: true }))
        .click();
    await page
      .getByRole(shows.role, { name: shows.name })
      .or(page.getByRole(shows.role).filter({ hasText: shows.name }))
      .first()
      .waitFor();
    await body(page);
  } catch (error) {
    t.diagnostic(`Electron's stderr:\n${stderr}`);
    throw error;
  } finally {
    t.signal.removeEventListener('abort', kill);
  }
}

// axe's findings on the page: rule, element and what axe says of it. Text in the color
// of its background is one too: axe asks a person to look at it, as an
// incomplete check with the key equalRatio, and never calls it a violation.
// The known finding is apart, and only in a destructive Alert is it known.
async function accessibilityFindings(
  page: Page,
): Promise<{ readonly findings: string[]; readonly known: boolean }> {
  const { violations, incomplete } = await page.evaluate<axe.AxeResults>(
    `${axe.source}\naxe.run()`,
  );
  const equalRatio = z.object({ messageKey: z.literal('equalRatio') });
  const found = [
    ...violations,
    ...incomplete.map((rule) => ({
      ...rule,
      nodes: rule.nodes.filter(({ any }) =>
        any.some(({ data }) => equalRatio.safeParse(data).success),
      ),
    })),
  ].flatMap(({ id, nodes }) =>
    nodes.map(({ target, any, all, none }) => ({
      element: target.join(' '),
      text: `${id} ${target.join(' ')}: ${[...any, ...all, ...none].map(({ message }) => message).join(' ')}`,
    })),
  );
  const inAlert = await page.evaluate(
    ({ elements, alert }) =>
      elements.map((element) =>
        Boolean(document.querySelector(element)?.closest(alert)),
      ),
    {
      elements: found.map(({ element }) => element),
      alert: destructiveAlert,
    },
  );
  const isKnown = found.map(
    ({ text }, index) =>
      inAlert[index] === true && text.includes(knownContrast),
  );
  return {
    findings: found
      .filter((_finding, index) => isKnown[index] !== true)
      .map(({ text }) => text),
    known: isKnown.includes(true),
  };
}

async function pixels(png: Buffer) {
  return sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
}

// Undefined when no pixel of the screenshot differs from the state's baseline,
// and otherwise what differs and how to approve it.
async function screenshotDifference(
  name: string,
  screenshot: Buffer,
): Promise<string | undefined> {
  const file = `${name}.png`;
  const actual = join(outputs, 'actual', file);
  const diff = join(outputs, 'diff', file);
  // desktop:approve takes only what the last run left.
  await Promise.all([actual, diff].map((path) => rm(path, { force: true })));
  const approve = `Look at ${actual}. If the page should look so, run npx nx run desktop:approve --name=${name}`;
  await mkdir(join(outputs, 'actual'), { recursive: true });
  let baseline: Buffer;
  try {
    baseline = await readFile(join(baselines, file));
  } catch (error) {
    if (!isErrno(error, 'ENOENT')) throw error;
    await writeFile(actual, screenshot);
    return `The state ${name} has no baseline. ${approve}`;
  }
  const [before, after] = await Promise.all([
    pixels(baseline),
    pixels(screenshot),
  ]);
  const { width, height } = before.info;
  if (width !== after.info.width || height !== after.info.height) {
    await writeFile(actual, screenshot);
    return `The page is ${after.info.width}x${after.info.height}, and its baseline ${width}x${height}. ${approve}`;
  }
  const difference = Buffer.alloc(before.data.length);
  const count = pixelmatch(before.data, after.data, difference, width, height, {
    threshold: 0,
    includeAA: true,
  });
  if (count === 0) return undefined;
  await mkdir(join(outputs, 'diff'), { recursive: true });
  await Promise.all([
    writeFile(actual, screenshot),
    sharp(difference, { raw: { width, height, channels: 4 } })
      .png()
      .toFile(diff),
  ]);
  return `${count} pixels differ from the baseline; ${diff} marks them. ${approve}`;
}

// Each test starts its own app with its own HOME and profile.
describe('the page in each named state', { concurrency: true }, () => {
  void test.each([...states], ([name, state]) =>
    test(name, async (t) => {
      // Arrange
      await withState(t, name, state, async (page) => {
        // Act
        const screenshot = await page.screenshot({
          animations: 'disabled',
          caret: 'hide',
          scale: 'css',
        });
        const difference = await screenshotDifference(name, screenshot);
        const { findings, known } = await accessibilityFindings(page);
        const alerts = await page.locator(destructiveAlert).count();

        // Assert
        assert.deepEqual(
          { findings, known, difference },
          { findings: [], known: alerts > 0, difference: undefined },
        );
      });
    }),
  );

  test('every baseline belongs to a state', async () => {
    // Act
    const files = await readdir(baselines);

    // Assert
    assert.deepEqual(
      files.sort(),
      [...states.keys()].map((name) => `${name}.png`).sort(),
    );
  });
});
