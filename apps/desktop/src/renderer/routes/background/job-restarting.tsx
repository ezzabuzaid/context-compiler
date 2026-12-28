import { JobLook } from './job-look.tsx';

export function JobRestarting() {
  return <JobLook status="in-progress" title="Restarting…" />;
}
