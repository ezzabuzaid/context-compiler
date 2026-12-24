import { Spinner } from '@zukhruf/shadcn';

import { useFirstRun, useImports, useSetupCount } from '../../feed-store.ts';

export function SetupHeadline() {
  const imports = useImports();
  const firstRun = useFirstRun();
  const count = useSetupCount();
  if (imports.kind === 'ended') return null;
  let headline: string;
  if (firstRun) headline = 'Get started';
  else if (count === undefined) return <Spinner />;
  else if (count === 0) headline = 'Ready';
  else headline = `${String(count)} to set up`;
  return <h2 className="text-xl font-semibold">{headline}</h2>;
}
