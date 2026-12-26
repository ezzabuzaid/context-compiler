// An error as the CLI words it: it can have several lines and a long path.
export function BannerError({ error }: { readonly error: string }) {
  return <div className="wrap-anywhere whitespace-pre-line">{error}</div>;
}
