import type { Command as Declaration } from 'commander';
import { z } from 'zod';

import type { Imports, Parsing } from '@workspace/imports';

import { Command, type Output } from './command.ts';

export class SpeechModelCommand extends Command {
  readonly name = 'speech-model';
  readonly summary =
    'Transcribe audio with a speech model installed on this Mac, or stop';

  readonly #parsing: Parsing;

  constructor(imports: Imports, signal: AbortSignal, parsing: Parsing) {
    super(imports, signal);
    this.#parsing = parsing;
  }

  protected configure(declaration: Declaration): void {
    declaration.argument(
      '<id>',
      "id of the model, such as 'Hugging Face:handy-computer/cohere-transcribe-arabic-07-2026-gguf@11a54d6:Q8_0', or off",
    );
  }

  protected async run(declaration: Declaration): Promise<Output> {
    const id = z.string().parse(declaration.processedArgs[0]);
    const model = id === 'off' ? null : id;
    await this.#parsing.configure(model, this.signal);
    return {
      data: { model },
      text: () =>
        model === null
          ? 'Audio is not transcribed.'
          : `Audio is transcribed with ${model}.`,
    };
  }
}
