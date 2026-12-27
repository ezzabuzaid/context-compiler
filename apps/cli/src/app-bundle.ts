import type { Helper } from '@workspace/imports';

// What Context Compiler.app is to macOS: the build names the bundle with it,
// scripts/sign-app.sh signs it with the same identifier, and the app gives it to
// launchd, so that Login Items and privacy settings list the background watch
// under the app. The bundle's executable is the Electron app; the CLI is a
// second program beside it in Contents/MacOS.
export const appBundle = {
  identifier: 'com.ezzabuzaid.context-compiler',
  name: 'Context Compiler',
  cli: 'context-compiler',
} as const;

// The name of each helper in Context Compiler.app's Contents/Helpers. Vision
// keys its compiled-model cache by the executable's name, so elt's own
// vision-worker, signed differently, would evict the app's model under the
// same name and fail its next load (#3868).
export const bundledHelpers: Record<Helper, string> = {
  'vision-worker': 'context-compiler-vision-worker',
  'transcribe-local': 'transcribe-local',
  'eventkit-helper': 'eventkit-helper',
  'power-events': 'zukhruf-power-events',
};
