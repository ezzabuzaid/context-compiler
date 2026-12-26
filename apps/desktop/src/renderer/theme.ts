// The kit's dark theme is a class, and it does not read what macOS uses.
const dark = matchMedia('(prefers-color-scheme: dark)');

function show(): void {
  document.documentElement.classList.toggle('dark', dark.matches);
}

// Shows the theme of macOS, now and after each change of it.
export function followTheme(): void {
  show();
  dark.addEventListener('change', show);
}
