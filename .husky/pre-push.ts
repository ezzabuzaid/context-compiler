#!/usr/bin/env node
// .husky/pre-push is a link to this file. When the remote branch has commits
// that this one lacks, elt installs a newer @zukhruf than this repo (#7024,
// #7030), or npm has a newer stable Electron, a step commits the move and
// stops the push once, so the next push sends it. MergeUpstream is first, so
// the other two see what another checkout already moved. Git runs a hook at
// the top of the working tree.
//
// Build is left out: its snapshot refuses commits that build in the checkout.
// tsc there cannot name the types of packages that the snapshot links from
// outside its root (TS2883, zukhruf #8173).
import { MergeUpstream, prePush } from '@zukhruf/git-hooks';

import { FollowElt } from './follow-elt.ts';
import { NewestElectron } from './newest-electron.ts';

const root = process.cwd();
await prePush([
  new MergeUpstream(),
  new FollowElt({ root }),
  new NewestElectron({ root }),
]);
