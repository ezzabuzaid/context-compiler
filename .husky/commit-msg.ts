#!/usr/bin/env node
import {
  NoAttributionTrailer,
  NoBreakingChange,
  NxReleaseScope,
  commitMsg,
} from '@zukhruf/git-hooks';

// ReleaseType, FixTest and ConsumerItems are left out: they judge the files of
// published packages, and this repo publishes none, so they always pass.
await commitMsg([
  new NxReleaseScope(),
  new NoBreakingChange(),
  new NoAttributionTrailer(),
]);
