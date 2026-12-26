import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { ImportScope } from '@eltjs/source-apple-macos/import-scope';
import { categories } from '@eltjs/source-opensooq-web/categories';
import { listings } from '@eltjs/source-opensooq-web/listings';
import { WebSource } from '@eltjs/source-web-pages/web-source';
import type { Choice } from '@workspace/connector/choice';
import { Connector, type Selection } from '@workspace/connector/connector';

// The home page of OpenSooq Jordan, whose hidden menu links every category.
const home = 'https://jo.opensooq.com/en';

// A category under its top-level category, such as "Autos / Motorcycles".
const category: Choice['label'] = ({ name, group }) =>
  typeof group === 'string' ? `${group} / ${String(name)}` : String(name);

export default class OpenSooqConnector extends Connector {
  readonly datedBy = null;
  override readonly note =
    'OpenSooq has no Mac app, so the import reads jo.opensooq.com, the OpenSooq site for Jordan. Pick the categories to import; with none, the import loads the category list alone. A listing that was sold keeps its row, so some listings may no longer be for sale.';
  protected readonly choices: readonly Choice[] = [
    {
      stream: categories.name,
      scope: 'collectionIds',
      title: 'categories',
      none: 'nothing',
      id: ({ url }) => String(url),
      label: category,
    },
  ];
  protected readonly unscoped = [];
  protected readonly storeCopies = [];

  // The home page sends no ETag or Last-Modified, so a cache saves no download;
  // one file in the OS's temporary folder serves every listing of the choices.
  protected sources(scope: ImportScope): readonly [WebSource] {
    return [
      this.#web(
        scope,
        join(tmpdir(), 'context-compiler-opensooq', 'web-http.sqlite'),
      ),
    ];
  }

  protected override importSources(
    { scope }: Selection,
    directory: string,
  ): readonly [WebSource] {
    return [this.#web(scope, join(directory, 'web-http.sqlite'))];
  }

  // The listings of the chosen categories, beside the categories. With no
  // category chosen, the listings stream has no input and reads nothing.
  #web({ collectionIds }: ImportScope, cachePath: string): WebSource {
    return new WebSource({
      streams: [
        { stream: categories, inputs: [home] },
        { stream: listings, inputs: collectionIds ?? [] },
      ],
      cachePath,
    });
  }
}
