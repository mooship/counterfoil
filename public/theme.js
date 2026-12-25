// Sets the chosen theme before the first paint. A file of its own, loaded before the rest,
// because the content policy allows no script inside the page. theme.ts writes the choice.
try {
  const theme = localStorage.getItem('theme');
  if (theme === 'light' || theme === 'dark') {
    document.documentElement.setAttribute('data-theme', theme);
  }
} catch {
  // A browser that keeps nothing follows the system.
}
