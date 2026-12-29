// Sets the chosen theme before the first paint, which the content policy allows only from a file.
// theme.ts writes the choice.
try {
  const theme = localStorage.getItem('theme');
  if (theme === 'light' || theme === 'dark') {
    document.documentElement.setAttribute('data-theme', theme);
    for (const meta of document.querySelectorAll('[name=theme-color]'))
      meta.media = meta.dataset.scheme === theme ? 'all' : 'not all';
  }
} catch {
  // A browser that keeps nothing follows the system.
}

// On a device that was signed in, the outline of the frame stands until the app is there
// (global.css.ts). server/device.ts writes the mark.
try {
  if (localStorage.getItem('signed-in') === 'yes' && location.pathname === '/' && navigator.onLine)
    document.documentElement.setAttribute('data-outline', '');
} catch {
  // No mark, no outline.
}
