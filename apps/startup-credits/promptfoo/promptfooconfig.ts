import { join } from 'node:path';

import type { UnifiedConfig } from 'promptfoo';

import { ProgramOffers } from '../src/rules/program-offers.ts';
import { scorers } from './assertions/offers.ts';
import { answerKeyFile } from './dataset/answer-key.ts';
import { cache } from './dataset/pages.ts';

// The paths are absolute, so a config that spreads this one from another
// folder, as the eval's test does with its own answer key and cache, names
// the same provider and generator.
export default {
  description:
    "The offers that the app's ProgramOffers rule states on each test page",
  // The input of the harness is the page to read.
  prompts: ['{{url}}'],
  providers: [
    {
      id: `file://${join(import.meta.dirname, 'providers', 'program-offers.ts')}`,
      label: 'ProgramOffers',
    },
  ],
  tests: {
    path: `file://${join(import.meta.dirname, 'tests.ts')}:offers`,
    config: { answerKey: answerKeyFile, pages: cache },
  },
  // Each row's case is in its vars, so every row shares the assertions.
  defaultTest: {
    assert: scorers.assert(
      'valid',
      'perfect',
      'precision',
      'recall',
      'f1',
      'presence precision',
      'presence recall',
      'presence f1',
      'token f1',
      'items precision',
      'items recall',
      'items f1',
      'precision by field',
      'recall by field',
      'f1 by field',
      'presence precision by field',
      'presence recall by field',
      'presence f1 by field',
      'token f1 by field',
      'false alarms',
    ),
  },
  // As many calls at once as the app makes.
  evaluateOptions: { maxConcurrency: new ProgramOffers().concurrency },
} satisfies UnifiedConfig;
