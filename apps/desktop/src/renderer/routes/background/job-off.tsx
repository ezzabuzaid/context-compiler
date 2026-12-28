import { JobLook } from './job-look.tsx';

export function JobOff() {
  return (
    <JobLook status="off" title="Off">
      Connectors sync only when you press Sync
    </JobLook>
  );
}
