import type { Imports, Parsing, StatusLine } from '@workspace/imports';
import { Settings } from '@workspace/settings';

import { SetupFact } from './setup-fact.ts';

type VoiceNotesLine = Extract<StatusLine, { type: 'voice-notes' }>;
type VoiceNotes = VoiceNotesLine['voiceNotes'];
type SpeechModel = Extract<VoiceNotes, { kind: 'on' }>['chosen'];

// The speech models on this Mac and the chosen one. Each read searches this
// Mac again, since nothing tells of a model that was added or removed.
export class VoiceNotesFact extends SetupFact {
  readonly #parsing: Parsing;

  constructor(imports: Imports, parsing: Parsing) {
    super(imports);
    this.#parsing = parsing;
  }

  async read(signal: AbortSignal): Promise<VoiceNotesLine> {
    const { models } = await this.#parsing.models.list(signal);
    // Opened after the search, which can take seconds, so the line has a
    // choice that was made meanwhile.
    using settings = new Settings(this.imports.root);
    return {
      type: 'voice-notes',
      voiceNotes: describe(
        this.imports.connectors
          .filter(({ voiceNotes }) => voiceNotes)
          .map(({ name }) => name),
        models.map(({ id, title, source }) => ({ id, title, source })),
        settings.transcription.model(),
      ),
    };
  }
}

function describe(
  connectors: readonly string[],
  models: readonly SpeechModel[],
  chosen: string | null,
): VoiceNotes {
  if (chosen === null) {
    const [first, ...rest] = models;
    return first === undefined
      ? { kind: 'no-model', connectors }
      : { kind: 'off', connectors, models: [first, ...rest] };
  }
  const model = models.find(({ id }) => id === chosen);
  return model === undefined
    ? { kind: 'chosen-missing', connectors, chosen, models }
    : {
        kind: 'on',
        connectors,
        chosen: model,
        others: models.filter((other) => other !== model),
      };
}
