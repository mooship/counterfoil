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
