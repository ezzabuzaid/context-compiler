// Where a text states something: offsets in UTF-16 units, end exclusive.
export type Span = { readonly start: number; readonly end: number };

// The text in lower case with each run of white space as one space. For each
// UTF-16 unit it keeps, the span of the original character, since spans count
// offsets in UTF-16 units.
function folded(text: string) {
  let value = '';
  const spans: Span[] = [];
  let index = 0;
  for (const character of text) {
    const space = /\s/u.test(character);
    if (!space || (value !== '' && !value.endsWith(' '))) {
      const kept = space ? ' ' : character.toLowerCase();
      value += kept;
      for (let unit = 0; unit < kept.length; unit++)
        spans.push({ start: index, end: index + character.length });
    }
    index += character.length;
  }
  return { value, spans };
}

// Where a quote occurs in the text, ignoring case and the kind and number of
// spaces: a text writes headings in capitals, many pages use non-breaking
// spaces, and a model writes a line break as a space.
export function ground(text: string, quote: string): Span | null {
  const needle = folded(quote).value.trim();
  if (needle === '') return null;
  const page = folded(text);
  const at = page.value.indexOf(needle);
  // A needle that is not in the page is at -1, where there is no span.
  const first = page.spans[at];
  const last = page.spans[at + needle.length - 1];
  if (first === undefined || last === undefined) return null;
  return { start: first.start, end: last.end };
}
