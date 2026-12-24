export type CreateMonitor201 = {
  createdAt: string;
  cron: string;
  id: string;
  lastRun:
    | null
    | { at: string; state: 'done' }
    | { at: string; error: string; state: 'failed' };
  name: string;
  target:
    | { page: string }
    | { search: { count: number; query: string } }
    | { dataset: string };
};
