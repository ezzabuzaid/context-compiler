import type { Desktop } from '../src/contract/desktop.ts';

// What the tests and desktop:state call in the page. src/renderer/main.tsx
// declares the same for the page's own code, which a test does not import.
declare global {
  interface Window {
    readonly desktop: Desktop;
  }
}
