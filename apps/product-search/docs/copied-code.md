# Code copied into this app

The Rule of Three counts places, not packages. Code that a second place needs is copied, and it is extracted only when a third place needs it. A fix in one copy is made in the other copies too, and the commit names each file.

## How robots-parser is loaded

**elt `packages/sdks/web/crawler/src/robots-rules.ts` → `seeds/discover.ts`, without `RobotsRules`.**
robots-parser 3.0.1 is CommonJS, and its `index.d.ts` declares `export default` over `module.exports = function`. A namespace import gives the parser as `default` at run time, and a type guard gives it the parser's type. The crawler wraps the parser in `RobotsRules`, which also reads Cloudflare's `Content-Signal`; the seed discovery asks robots.txt only whether a URL is allowed, so it has no such class. A third place extracts it (backlog #6472).
