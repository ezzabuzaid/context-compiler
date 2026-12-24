#!/usr/bin/env node
import {
  DependencyChecks,
  DockerfileInstallsFromLockfile,
  Format,
  InstallScriptsReviewed,
  LockfileSync,
  NoNumericPins,
  NoOutsideLinks,
  NpmrcPolicy,
  OneRuntimeCopy,
  Sync,
  preCommit,
} from '@zukhruf/git-hooks';

// OneRuntimeCopy leaves out zod, one of its defaults: the workspaces here and
// in ../elt pin different versions of zod, so npm installs several copies.
// NoOutsideLinks allows elt's packages, which are workspaces of this repo by
// design (AGENTS.md, "The library lives in elt").
await preCommit([
  new Sync(),
  new Format(),
  new NoNumericPins(),
  new NpmrcPolicy(),
  new LockfileSync(),
  new OneRuntimeCopy({ packages: ['react', 'react-dom'] }),
  new NoOutsideLinks({ allowed: ['@eltjs/*'] }),
  new InstallScriptsReviewed(),
  new DockerfileInstallsFromLockfile(),
  new DependencyChecks(),
]);
