import { TurnOffButton } from '../../components/turn-off-button.tsx';
import { Banner } from './banner.tsx';

export function NoDataBanner({
  connector,
  title,
}: {
  readonly connector: string;
  readonly title: string;
}) {
  return (
    <Banner
      variant="default"
      title={`${title} has no data on this Mac.`}
      action={<TurnOffButton connector={connector} variant="default" />}
    />
  );
}
