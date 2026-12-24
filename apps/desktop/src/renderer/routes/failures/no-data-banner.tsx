import { Alert, AlertDescription, AlertTitle } from '@zukhruf/shadcn';
import { TriangleAlert } from 'lucide-react';

import { TurnOffButton } from '../../components/turn-off-button.tsx';

export function NoDataBanner({
  connector,
  title,
}: {
  readonly connector: string;
  readonly title: string;
}) {
  return (
    <Alert>
      <TriangleAlert />
      <AlertTitle>{title} has no data on this Mac.</AlertTitle>
      <AlertDescription>
        <div className="flex flex-col items-start gap-2">
          <TurnOffButton connector={connector} />
        </div>
      </AlertDescription>
    </Alert>
  );
}
