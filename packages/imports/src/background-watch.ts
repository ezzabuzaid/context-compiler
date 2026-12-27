import { hash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { readFileSync, statSync } from 'node:fs';
import { constants, userInfo } from 'node:os';
import { resolve } from 'node:path';

import type { WallClock } from '@zukhruf/async';
import {
  type AbsolutePath,
  type LastExit,
  Launchd,
  type Service,
  ServiceNotFoundError,
  isAbsolutePath,
} from '@zukhruf/launchd';
import type { Client } from '@zukhruf/tcc';

import {
  PassFinished,
  PassUnrecorded,
  passChannels,
  passStatus,
} from '@eltjs/elt';
import { Settings } from '@workspace/settings';

import type { Installation, Job } from './installation.ts';
import type { BackgroundSync } from './lines/background-sync.ts';

// What sync watch reads from its environment. launchd passes on none of the
// starting shell's, so the job gets these as the start saw them: the home
// the apps' stores and this store sit under, and the configuration folder
// that holds the Google client of Calendar's attachments and its session.
const inherited = ['HOME', 'XDG_CONFIG_HOME'];

// Where elt tells how a pass ended, or that a connection gave none.
const passEnds = [
  passChannels.finish,
  passChannels.unrecorded,
  passChannels.failure,
];

// The launchd job that keeps sync watch running for one store with no
// terminal: launchd starts it at login and again whenever it dies. Each store
// has its own job, so a store chosen with --directory never replaces
// another's. macOS charges what the job reads to the program it runs, not to
// a terminal, so that program needs the access the terminal app had.
export class BackgroundWatch {
  readonly #root: AbsolutePath;
  readonly #label: string;
  // Where the job's own errors go; its passes show in status.
  readonly log: AbsolutePath;
  // The program the job runs, which needs the access the terminal app had.
  readonly grantee: Client;
  // Whether this process is the job, which has nobody at the screen.
  readonly runsHere: boolean;
  readonly #job: Job;
  readonly #clock: WallClock;
  readonly #env: NodeJS.ProcessEnv;
  // What the watch in this process tells of itself.
  readonly #watch = new EventEmitter<{ idle: [] }>();

  // env: the whole environment of this process.
  constructor(
    directory: string,
    installation: Installation,
    clock: WallClock,
    env: NodeJS.ProcessEnv,
  ) {
    const root = resolve(directory);
    if (!isAbsolutePath(root))
      throw new Error(`${root} is not an absolute path.`);
    this.#root = root;
    this.#label = `com.ezzabuzaid.context-compiler.sync-watch.${hash('sha256', root).slice(0, 16)}`;
    // launchd names the job it starts in XPC_SERVICE_NAME.
    this.runsHere = env.XPC_SERVICE_NAME === this.#label;
    this.log = `${root}/sync-watch.log`;
    this.grantee = installation.grantee;
    this.#job = installation.job(['--directory', root, 'sync', 'watch']);
    this.#clock = clock;
    this.#env = env;
  }

  // The job runs in this process: records so in the settings, and later that
  // the run is healthy, once a pass ended or it is idle, until disposed. How the
  // pass ended does not matter, as when the warehouse is away: the job works,
  // and its connector's state says what failed. Only a stopped pass does not
  // count: a crash of the watch stops those in flight too. A record that cannot
  // be written, as on a full disk, is a warning, and the job goes on. launchd
  // loads the job anew at a login, so no run from before it counts.
  began(): Disposable {
    const run = {
      pid: process.pid,
      startedAt: new Date(this.#clock.Date.now()).toISOString(),
    };
    record(() => {
      using settings = new Settings(this.#root);
      settings.watchRuns.forgetBefore(loginTime());
      settings.watchRuns.started(run);
    });
    void this.#lastRunFailed().then((failed) =>
      record(() => {
        using settings = new Settings(this.#root);
        settings.watchRuns.judged(run, { failed });
      }),
    );
    const hear = (message: unknown) => {
      if (!wasStopped(message)) healthy();
    };
    const end = () => {
      for (const channel of passEnds) channel.unsubscribe(hear);
      this.#watch.off('idle', healthy);
    };
    const healthy = () => {
      record(() => {
        using settings = new Settings(this.#root);
        settings.watchRuns.healthy(run);
        end();
      });
    };
    for (const channel of passEnds) channel.subscribe(hear);
    this.#watch.on('idle', healthy);
    return { [Symbol.dispose]: end };
  }

  // The watch in this process has no connector to watch, or no warehouse to load
  // into, so no pass comes to show that the job is healthy. A watch that is not
  // the job records nothing.
  idle(): void {
    this.#watch.emit('idle');
  }

  // Only launchd knows how the run before this one ended. No signal stops the
  // question: a program that throws right after its start would leave it open
  // each time. When launchd cannot be asked, what the start recorded stays.
  async #lastRunFailed(): Promise<boolean> {
    try {
      const job = await this.#service().state();
      return job.state !== 'not loaded' && isFailure(job.lastExit);
    } catch (error) {
      warn(error);
      return true;
    }
  }

  // How the job is. launchd says whether it runs and how its last run ended;
  // only the job itself can say since when it runs, and which starts failed.
  // One failed start is no crash loop, so the run after it, once it reports,
  // is running. A run counts the one before it as failed until it asked
  // launchd, so the answer here decides. A run from before the login is none of
  // the job as launchd has it loaded now, so its times say nothing: a program
  // that dies before it records itself then shows how it ended, with no time.
  async state(signal: AbortSignal): Promise<BackgroundSync> {
    const job = await this.#service().state({ signal });
    if (job.state === 'not loaded') return { kind: 'off' };
    using settings = new Settings(this.#root);
    const newest = settings.watchRuns.newest();
    const run =
      newest !== undefined && new Date(newest.startedAt) >= loginTime()
        ? newest
        : undefined;
    const { log } = this;
    const { lastExit } = job;
    const reported = job.state === 'running' && job.pid === run?.pid;
    if (reported && !(run.kind === 'crashing' && isFailure(lastExit)))
      return { kind: 'running', since: run.startedAt };
    if (run !== undefined && run.kind !== 'healthy' && isFailure(lastExit))
      return {
        kind: 'crashing',
        since: run.kind === 'starting' ? run.startedAt : run.failingSince,
        lastExit,
        log,
      };
    return {
      kind: 'starting',
      lastExit: lastExit.kind === 'never exited' ? null : lastExit,
      log,
    };
  }

  // Runs the job now and at each login, in place of a changed one started
  // before; an unchanged job that launchd runs stays as it is. A start that
  // fails may have ended the job before it, so that is told too, as no change
  // that the user made.
  async start(signal: AbortSignal): Promise<void> {
    using settings = new Settings(this.#root);
    try {
      const { file } = await this.#agents().install(
        {
          Label: this.#label,
          ...this.#job,
          EnvironmentVariables: Object.fromEntries(
            inherited.flatMap((name) => {
              const value = this.#env[name];
              return value === undefined ? [] : [[name, value]];
            }),
          ),
          KeepAlive: true,
          // macOS gives a job 5 s to end, and then kills it. A stop records
          // each pass in flight as cancelled, which took up to 7 s with Mail
          // and Calendar; a killed one stays recorded as running.
          ExitTimeOut: 30,
          StandardErrorPath: this.log,
        },
        { signal },
      );
      // An install writes the job's file only when the job changed, and before
      // launchd runs it, so a run from before the file is the old job's.
      record(() => {
        settings.watchRuns.forgetBefore(statSync(file).mtime);
      });
    } catch (error) {
      settings.tell({ kind: 'run' });
      throw error;
    }
    settings.tell({ kind: 'background' });
  }

  // Ends the job's process and runs it again, as after a change of the
  // access its node has. A restart that fails may have ended the process, so
  // that is told too, as in start.
  async restart(signal: AbortSignal): Promise<void> {
    using settings = new Settings(this.#root);
    try {
      const pid = await this.#service().kickstart({ kill: true, signal });
      record(() => settings.watchRuns.restarted(pid));
    } catch (error) {
      settings.tell({ kind: 'run' });
      if (error instanceof ServiceNotFoundError)
        throw new Error(
          'No background watch runs for this store. Run sync watch start.',
          { cause: error },
        );
      throw error;
    }
  }

  // Ends the job and removes it, so nothing runs it at login, and forgets its
  // runs: a later start has no failed one before it. A stop that fails may
  // have ended the job, as when its file cannot be removed, so that is told
  // too, as in start. It takes no signal: once launchd was asked to end the job,
  // only the removal of the file keeps it from coming back at the next login.
  async stop(): Promise<void> {
    using settings = new Settings(this.#root);
    try {
      await this.#service().uninstall();
    } catch (error) {
      settings.tell({ kind: 'run' });
      throw error;
    }
    record(() => settings.watchRuns.stopped());
  }

  #service(): Service {
    return this.#agents().service(this.#label);
  }

  // This user's agents, looked up only once something asks about the job.
  #agents() {
    return Launchd.agents({ clock: this.#clock });
  }
}

// A run that launchd ended on request, as at a logout, did not fail.
function isFailure(
  exit: LastExit,
): exit is Exclude<LastExit, { readonly kind: 'never exited' }> {
  return (
    exit.kind !== 'never exited' &&
    !(exit.kind === 'signal' && exit.signal === constants.signals.SIGTERM)
  );
}

// When this user logged in at the screen, which is when launchd made the domain
// of the job. launchd tells no time, and who(1) tells the minute, while a login
// can follow a logout within one. So this reads what who reads: the struct utmpx
// records of <utmpx.h>, where loginwindow records a login before launchd starts
// any agent of it. With no such record, launchd has no domain that runs the job.
function loginTime(): Date {
  const records = readFileSync('/var/run/utmpx');
  const { username } = userInfo();
  const size = 628;
  const userProcess = 7;
  const text = (start: number, length: number) =>
    records.toString('utf8', start, start + length).replace(/\0.*$/s, '');
  const logins: number[] = [];
  for (let at = 0; at + size <= records.length; at += size) {
    const user = text(at, 256);
    const line = text(at + 260, 32);
    const type = records.readInt16LE(at + 296);
    if (user !== username || line !== 'console' || type !== userProcess)
      continue;
    const seconds = records.readUInt32LE(at + 300);
    const microseconds = records.readInt32LE(at + 304);
    logins.push(seconds * 1000 + Math.floor(microseconds / 1000));
  }
  return new Date(Math.max(0, ...logins));
}

// Whether a pass ended because it was stopped.
function wasStopped(message: unknown): boolean {
  if (message instanceof PassFinished)
    return passStatus(message.outcomes) === 'cancelled';
  return (
    message instanceof PassUnrecorded &&
    message.end.kind === 'read' &&
    passStatus(message.end.outcomes) === 'cancelled'
  );
}

function record<T>(write: () => T): T | undefined {
  try {
    return write();
  } catch (error) {
    warn(error);
    return undefined;
  }
}

function warn(error: unknown): void {
  process.emitWarning('The run of the watch could not be recorded', {
    type: 'WatchRunWarning',
    code: 'CONTEXT_COMPILER_WATCH_RUN',
    detail: Error.isError(error) ? error.message : String(error),
  });
}
