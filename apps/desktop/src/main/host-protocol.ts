import { extname, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { protocol, session } from 'electron';

export const hostOrigin = 'cc-host://app';

const headers = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; frame-ancestors 'none'",
  'Permissions-Policy':
    'camera=(), microphone=(), geolocation=(), clipboard-read=(), clipboard-write=(), display-capture=(), usb=(), serial=(), bluetooth=()',
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
};

// Serves the built page from renderer at cc-host://app, a secure origin of
// its own, instead of file://, which would give the page every local file.
export function serveHost(renderer: string): void {
  protocol.handle('cc-host', async (request) => {
    if (!request.url.startsWith(`${hostOrigin}/`))
      return new Response(null, { status: 404 });
    const { pathname } = new URL(request.url);
    // A path with no extension is a route of the page, such as / or
    // /connectors/mail: every file of the build has an extension, and the name
    // of a connector has no dot.
    const path =
      extname(pathname) === '' ? '/index.html' : decodeURIComponent(pathname);
    const file = resolve(renderer, `.${path}`);
    if (relative(renderer, file).startsWith('..'))
      return new Response(null, { status: 404 });
    // The page's session cancels every file:// request, so main reads the
    // file through a session of its own.
    const response = await session
      .fromPartition('host-files')
      .fetch(pathToFileURL(file).href);
    for (const [name, value] of Object.entries(headers))
      response.headers.set(name, value);
    return response;
  });
}
