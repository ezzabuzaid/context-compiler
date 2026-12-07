#!/usr/bin/env node
// .husky/pre-push is a link to this file. When elt installs a newer @zukhruf
// than this repo, FollowElt commits the move of every pin and the lockfile
// and stops the push once, so the next push sends it (#7024, #7030). Git runs
// a hook at the top of the working tree.
import { prePush } from '@zukhruf/git-hooks';

import { FollowElt } from './follow-elt.ts';

await prePush([new FollowElt({ root: process.cwd() })]);
