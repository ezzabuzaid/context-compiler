import { Alert, AlertDescription, AlertTitle } from '@zukhruf/shadcn';
import { TriangleAlert } from 'lucide-react';

import { TurnOffButton } from '../../components/turn-off-button.tsx';
import { BannerAction } from './banner-action.tsx';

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
        <BannerAction>
          <TurnOffButton connector={connector} />
        </BannerAction>
      </AlertDescription>
    </Alert>
  );
}
