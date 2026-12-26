// An error in words, also of a warehouse that cannot be reached: Node gives a
// host name whose every address refused an AggregateError with no message of
// its own.
export function inWords(error: unknown): string {
  if (error instanceof AggregateError && error.message === '')
    return error.errors.map(inWords).join('; ');
  return Error.isError(error) ? error.message : String(error);
}
