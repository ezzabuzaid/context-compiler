import { Alert, AlertTitle } from '@zukhruf/shadcn';
import { TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';

import { AlertRow } from '../../components/alert-row.tsx';

// The one look of a failure of a connector. The named banners are built on it.
// Without children the title says all of it.
export function Banner({
  variant,
  title,
  action,
  children,
}: {
  readonly variant: 'default' | 'destructive';
  readonly title: string;
  readonly action: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <Alert variant={variant} className="items-center *:[svg]:translate-y-0">
      <TriangleAlert />
      <AlertRow action={action}>
        <AlertTitle>{title}</AlertTitle>
        {children}
      </AlertRow>
    </Alert>
  );
}
