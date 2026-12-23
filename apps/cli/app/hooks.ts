// Serves the CLI's JavaScript from the assets of its signed single executable,
// Contents/MacOS/context-compiler, at file URLs under Contents/Resources/app/
// where no file exists. Code that a program of the user could edit never runs
// with the app's privacy access: the executable's signature covers every
// module it loads from here.
//
// The same text runs as the executable's CommonJS main and, through the
// --import of its execArgv, as an ES module in each worker thread, which does
// not inherit the hooks of the thread that started it. So it reaches Node
// through process.getBuiltinModule, which both forms have.
const { getAsset, getAssetKeys } = process.getBuiltinModule('node:sea');
const { registerHooks } = process.getBuiltinModule('node:module');
const { dirname, join } = process.getBuiltinModule('node:path');
const { fileURLToPath, pathToFileURL } = process.getBuiltinModule('node:url');

const folder = join(dirname(process.execPath), '../Resources/app/');
const root = pathToFileURL(folder).href;
const modules = new Set(getAssetKeys());

// The asset an app URL names, or undefined for a URL outside the app.
function asset(url: URL): string | undefined {
  if (!url.href.startsWith(root)) return undefined;
  const key = fileURLToPath(url).slice(folder.length);
  return modules.has(key) ? key : undefined;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    // The default resolver looks for the file on disk, which an app URL lacks.
    const { parentURL } = context;
    const url = specifier.startsWith(root)
      ? new URL(specifier)
      : /^\.\.?\//.test(specifier) && parentURL?.startsWith(root)
        ? new URL(specifier, parentURL)
        : undefined;
    if (url === undefined || asset(url) === undefined)
      return nextResolve(specifier, context);
    return { url: url.href, format: 'module', shortCircuit: true };
  },
  load(url, context, nextLoad) {
    const key = asset(new URL(url));
    if (key === undefined) return nextLoad(url, context);
    return {
      format: 'module',
      source: getAsset(key, 'utf8'),
      shortCircuit: true,
    };
  },
});
