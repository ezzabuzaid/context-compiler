export type ListDatasets = {
  data: {
    createdAt: string;
    criteria: { description: string }[];
    fields: (
      | {
          description: string;
          format: 'number' | 'text' | 'date' | 'url';
          name: string;
        }
      | {
          description: string;
          format: 'options';
          name: string;
          options: string[];
        }
    )[];
    id: string;
    lists: string[];
    pages: string[];
    progress: {
      evaluations: { failed: number; judged: number; pending: number };
      items: number;
      pages: number;
      search:
        | { state: 'none' }
        | { state: 'pending' }
        | { at: string; state: 'done' }
        | { at: string; error: string; state: 'failed' };
      seeds: {
        crawl:
          | { state: 'pending' | 'read' }
          | { failedAt: string; reason: string; state: 'failed' };
        rank: number;
        url: string;
      }[];
    };
    search?: { count: number; query: string };
    title: string;
  }[];
};
