export type ListMonitorEvents = {
  data: (
    | {
        createdAt: string;
        cursor: string;
        data: { diff: string; url: string };
        type: 'page.changed';
      }
    | {
        createdAt: string;
        cursor: string;
        data: { urls: string[] };
        type: 'search.found';
      }
  )[];
  hasMore: boolean;
  nextCursor: string;
};
