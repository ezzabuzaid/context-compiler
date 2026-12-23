#!/usr/bin/env node
// .husky/pre-push is a link to this file. When elt installs a newer @zukhruf
// than this repo (#7024, #7030), or npm has a newer stable Electron, a step
// commits the move and stops the push once, so the next push sends it. Git
// runs a hook at the top of the working tree.
import { prePush } from '@zukhruf/git-hooks';

import { FollowElt } from './follow-elt.ts';
import { NewestElectron } from './newest-electron.ts';

const root = process.cwd();
await prePush([new FollowElt({ root }), new NewestElectron({ root })]);
