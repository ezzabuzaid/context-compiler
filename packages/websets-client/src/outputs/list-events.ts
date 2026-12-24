export type ListEvents = {
  data: (
    | {
        createdAt: string;
        cursor: string;
        data: {
          evaluations: (
            | { criterion: string; state: 'pending' }
            | { criterion: string; error: string; state: 'failed' }
            | {
                criterion: string;
                quote: string | null;
                reasoning: string;
                satisfied: 'yes' | 'no' | 'unclear';
                state: 'judged';
              }
          )[];
          fields: {
            [key: string]:
              | { state: 'pending' }
              | { error: string; state: 'failed' }
              | { quote: null | string; state: 'read'; value: any };
          };
          id: string;
          loadedAt: string;
          source: 'search' | 'page' | 'list';
          title: string | null;
          url: string;
        };
        previous: null;
        type: 'item.created' | 'item.removed';
      }
    | {
        createdAt: string;
        cursor: string;
        data: {
          evaluations: (
            | { criterion: string; state: 'pending' }
            | { criterion: string; error: string; state: 'failed' }
            | {
                criterion: string;
                quote: string | null;
                reasoning: string;
                satisfied: 'yes' | 'no' | 'unclear';
                state: 'judged';
              }
          )[];
          fields: {
            [key: string]:
              | { state: 'pending' }
              | { error: string; state: 'failed' }
              | { quote: null | string; state: 'read'; value: any };
          };
          id: string;
          loadedAt: string;
          source: 'search' | 'page' | 'list';
          title: string | null;
          url: string;
        };
        previous: { fields: { [key: string]: any } };
        type: 'item.updated';
      }
  )[];
  hasMore: boolean;
  nextCursor: string;
};
