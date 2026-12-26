import {
  Catalog,
  type ChangeSignal,
  type ExtractionCoverage,
  Source,
  type SourceMessage,
  Stream,
  type Upstream,
} from '@eltjs/elt';
import type { Choice } from '@workspace/connector/choice';
import { Connector } from '@workspace/connector/connector';

// Its stream attachments gives the view notes_inline_attachments, which the
// stream inlineAttachments of Notes gives too.
class AttachmentsSource extends Source {
  readonly identity = 'attachments';
  protected readonly catalog = new Catalog([
    new Stream({
      name: 'attachments',
      jsonSchema: {
        type: 'object',
        description: 'One attachment.',
        properties: { id: { type: 'string', description: 'What names it.' } },
      },
      primaryKey: ['id'],
      sourceDefinedCursor: true,
      supportedSyncModes: ['full_refresh', 'incremental'],
    }),
  ]);

  coverage(): ExtractionCoverage {
    return { description: 'every attachment', selection: {} };
  }

  async upstream(): Promise<Upstream> {
    return { kind: 'live' };
  }

  protected async open() {
    return new AsyncDisposableStack();
  }

  changeSignals(): ChangeSignal[] {
    return [];
  }

  protected async *extract(): AsyncGenerator<SourceMessage> {}
}

export default class NotesInlineConnector extends Connector {
  readonly datedBy = null;
  protected readonly choices: readonly Choice[] = [];
  protected readonly unscoped = [];
  protected readonly storeCopies = [];

  protected sources(): readonly [Source] {
    return [new AttachmentsSource()];
  }
}
