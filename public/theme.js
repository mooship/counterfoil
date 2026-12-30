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

// What the library opens on is asked for beside the app and not after it, and server/ahead.ts
// hands over the answers. Only a device with the mark asks before the server has said that there
// is a session, as a refusal is an error in the console.
if (location.pathname === '/' && navigator.onLine) {
  let isMarked = false;
  let order = null;
  try {
    isMarked = localStorage.getItem('signed-in') === 'yes';
    order = localStorage.getItem('watched-order');
  } catch {
    // As it is without a choice.
  }
  // Another tab may sign out while this one is still loading, and what was answered before that
  // must not be drawn. The app takes over this channel (server/sign-out-channel.ts), so that
  // nothing said on it is missed in between.
  const early = { channel: new BroadcastChannel('counterfoil-session'), isSignedOut: false };
  early.channel.onmessage = () => {
    early.isSignedOut = true;
    delete window.ahead;
  };
  window.earlySignOut = early;

  const session = fetch('/api/auth/session').catch(() => undefined);
  const ahead = { '/api/auth/session': session };
  const path = '/api/stubs/search';
  const search = (body) =>
    fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
  for (const wanted of [
    { statuses: ['watching', 'paused'] },
    { statuses: ['watched'], order: order === 'rating' || order === 'name' ? order : 'latest' },
  ]) {
    const body = JSON.stringify(wanted);
    ahead[path + body] = (
      isMarked
        ? search(body)
        : session.then((answer) => (answer?.status === 200 ? search(body) : undefined))
    ).catch(() => undefined);
  }
  window.ahead = ahead;
}
