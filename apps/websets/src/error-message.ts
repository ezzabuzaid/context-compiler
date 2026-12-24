// Why something failed, from what it threw: any value can be thrown.
export const errorMessage = (thrown: unknown) =>
  Error.isError(thrown) ? thrown.message : String(thrown);
