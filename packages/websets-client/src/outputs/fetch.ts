export type Fetch = {
  errors: { reason: string; url: string }[];
  results: {
    fetchedAt: string;
    finalUrl: string;
    markdown: string;
    text: string;
    title?: string | null | undefined;
    url: string;
  }[];
};
