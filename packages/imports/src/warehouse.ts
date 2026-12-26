// The one database every import loads into, which the host names and deploys.
export type Warehouse = {
  readonly url: string;
  // Makes the warehouse's objects. The destination only checks them; the host
  // applies them before the first pass and again after each upgrade
  // (elt-postgresql ADR 0014). So the commands that deploy call this, as a
  // migration runs before the new code: warehouse apply, sync, sync watch start
  // and restart, and a setup or a deletion before it clears.
  declare(): Promise<void>;
};
