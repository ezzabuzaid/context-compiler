import { ItemTitle } from '@zukhruf/shadcn';
import { StatusIndicator } from '@zukhruf/ui';

export function JobOff() {
  return (
    <ItemTitle>
      <StatusIndicator status="off">Off</StatusIndicator>
    </ItemTitle>
  );
}
