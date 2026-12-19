// Runs before the first paint so the start screen already has the chosen theme. A file, not inline: the
// Content-Security-Policy blocks inline scripts. Same key as src/utils/theme.ts.
try {
  document.documentElement.dataset.theme = localStorage.getItem('booost-theme') === 'dark' ? 'dark' : 'light'
} catch (_) { /* private mode: light */ }
