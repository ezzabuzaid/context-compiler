import type { Instant } from '../../../contract/instant.ts';
import { Moment } from '../../components/moment.tsx';
import { JobLook } from './job-look.tsx';

export function JobRunning({ since }: { readonly since: Instant }) {
  return (
    <JobLook status="success" title="Running">
      Since <Moment at={since} /> · syncs each connector when its data changes
    </JobLook>
  );
}
