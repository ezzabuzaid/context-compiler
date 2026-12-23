import { type Outcome, type Push, Step, type Tree } from '@zukhruf/git-hooks';
import { Command } from '@zukhruf/process';

export const LOCKFILE = 'package-lock.json';

// A pre-push step that moves a dependency in the checkout itself, commits the
// manifests and the lockfile as a commit of their own, and stops the push one
// time, so the next push sends the move. NewestRelease of @zukhruf/git-hooks
// moves in a snapshot, where the links to ../elt do not resolve, so it skips
// this repo (#7024). A push that sends no commit counts as a push of HEAD's
// branch when that branch is level with its remote-tracking ref, so an
// up-to-date push moves too.
export abstract class CheckoutBump extends Step<Push> {
  protected readonly root: string;

  constructor({ root }: { readonly root: string }) {
    super();
    this.root = root;
  }

  // Moves the dependency when the pushed commit, whose files tree holds, is
  // behind.
  protected abstract bump(tree: Tree, branch: string): Promise<Outcome>;

  async run(push: Push): Promise<Outcome> {
    const branch = await push.checkedOut();
    if (branch === undefined) return this.skip('skipped: HEAD is on no branch');
    const branchName = branch.ref.replace(/^refs\/heads\//, '');
    // An up-to-date `git push` gives the hook no line (#9020). The rule and
    // its messages are NewestRelease's (zukhruf ADR 0007, #8381).
    if (push.updates.length === 0) {
      if (push.remote.name === push.remote.url)
        return this.skip(
          `skipped: the push sends no commit and names a URL, not a remote, so there is no remote-tracking ref of ${branchName}`,
        );
      const upstream = `${push.remote.name}/${branchName}`;
      const distance = await push.distanceFromUpstream(branch);
      if (distance === undefined)
        return this.skip(
          `skipped: the push sends no commit, and there is no ${upstream} to compare ${branchName} with`,
        );
      const commits = (count: number) =>
        `${count} ${count === 1 ? 'commit' : 'commits'}`;
      const sides = [
        ...(distance.ahead > 0 ? [`${commits(distance.ahead)} ahead of`] : []),
        ...(distance.behind > 0 ? [`${commits(distance.behind)} behind`] : []),
      ];
      if (sides.length > 0)
        return this.skip(
          `skipped: the push sends no commit, and ${branchName} is ${sides.join(' and ')} ${upstream}`,
        );
    } else if (
      !push.updates.some(
        (update) =>
          update.kind !== 'delete' &&
          update.localRef === branch.ref &&
          update.head === branch.sha,
      )
    )
      return this.skip(
        `skipped: the push does not send ${branchName} at HEAD (${branch.sha.slice(0, 7)})`,
      );
    return this.bump(await push.tree(branch.sha), branchName);
  }

  // The changes of `paths` that no commit holds, as git status prints them.
  protected async uncommitted(paths: readonly string[]) {
    const status = await this.#git(['status', '--porcelain', '--', ...paths]);
    return status === '' ? [] : status.split('\n');
  }

  // Commits `paths` and stops the push, which would not send the new commit.
  protected async commit(
    move: { readonly name: string; readonly version: string },
    message: string,
    paths: readonly string[],
  ) {
    const commit = await this.command('git', [
      'commit',
      '--quiet',
      '--message',
      message,
      '--',
      ...paths,
    ]);
    if (commit.exitCode !== 0)
      return this.fail(
        [
          `git commit failed after ${move.name} moved to ${move.version}:`,
          `${commit.stdout}${commit.stderr}`.trim(),
          `these files changed and are not committed: ${paths.join(', ')}`,
        ].join('\n'),
      );
    const sha = await this.#git(['rev-parse', '--short', 'HEAD']);
    return this.fail(
      `moved ${move.name} to ${move.version} in ${sha}; push again`,
    );
  }

  // Runs git in the checkout, and gives its output without the last newline.
  async #git(args: readonly string[]) {
    const result = await this.command('git', args);
    if (result.exitCode !== 0)
      throw new Error(`git ${args.join(' ')} failed: ${result.stderr.trim()}`);
    return result.stdout.trimEnd();
  }

  // Runs a command in the checkout, and gives its end and output. An end other
  // than exit code 0 is a result; a command that cannot start throws.
  protected command(file: string, args: readonly string[]) {
    return new Command(file, args, {
      cwd: this.root,
      env: process.env,
      clock: globalThis,
    }).run();
  }
}
