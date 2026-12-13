// What Context Compiler.app is to macOS: the build signs and names the bundle
// with it, and the app gives it to launchd, so that Login Items and privacy
// settings list the background watch under the app.
export const appBundle = {
  identifier: 'com.ezzabuzaid.context-compiler',
  name: 'Context Compiler',
  executable: 'context-compiler',
  team: 'WM5KTF36L4',
} as const;
