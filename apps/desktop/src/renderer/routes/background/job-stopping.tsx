import { ItemTitle } from '@zukhruf/shadcn';
import { StatusIndicator } from '@zukhruf/ui';

export function JobStopping() {
  return (
    <ItemTitle>
      <StatusIndicator status="in-progress" role="status">
        Stopping…
      </StatusIndicator>
    </ItemTitle>
  );
}
