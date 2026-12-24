import type { Instant } from '../../contract/instant.ts';
import { moment } from '../../contract/moment.ts';

export function Moment({ at }: { readonly at: Instant }) {
  return <time dateTime={at}>{moment(at)}</time>;
}
