import { BackgroundSyncCard } from '../background/background-sync-card.tsx';
import { ClosedApps } from '../closed-apps/closed-apps.tsx';
import { NotifyAfter } from '../notifications/notify-after.tsx';
import { AllGood } from './all-good.tsx';
import { FirstRun } from './first-run.tsx';
import { NeedsYou } from './needs/needs-you.tsx';
import { OverviewHeadline } from './overview-headline.tsx';

export function OverviewPage() {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-6">
      <OverviewHeadline />
      <FirstRun />
      <NeedsYou />
      <AllGood />
      <ClosedApps />
      <BackgroundSyncCard />
      <NotifyAfter />
    </div>
  );
}
