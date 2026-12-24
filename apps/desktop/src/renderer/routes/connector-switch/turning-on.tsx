import { StatusIndicator } from '@zukhruf/ui';

export function TurningOn() {
  return (
    <StatusIndicator status="in-progress" role="status">
      Turning on…
    </StatusIndicator>
  );
}
