import { homedir } from 'node:os';
import { join } from 'node:path';

import { PipeEndpoint } from '@zukhruf/pipes';

const contextCompiler = join(
  homedir(),
  'Library',
  'Application Support',
  'Context Compiler',
);

// The imports live in the one Postgres warehouse on devbox (#7423), which any
// tailnet node reads as agent_reader.
export const warehouse =
  'postgres://agent_reader@devbox.tailf1764a.ts.net:5432/context_compiler';
export const stateFolder = join(contextCompiler, 'Notification Router');
export const sessionsFolder = join(homedir(), '.claude', 'sessions');
export const endpoint = new PipeEndpoint('notification-router', {
  prefix: 'context-compiler',
});
