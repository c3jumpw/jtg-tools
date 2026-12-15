/* GitHub Pages also serves this folder, at jtg-tools.mkcworkspace.com/frontrow-manager/,
 * but the Manager's sign-in and data live on Vercel. Send anyone who lands
 * there to the real address. */
(function () {
  var h = location.hostname;
  if (/^jtg-tools\./.test(h) || /\.github\.io$/.test(h)) {
    location.replace('https://frontrow-manager.mkcworkspace.com/' + location.hash);
  }
})();

/* The person's theme (My Profile → Theme), applied before the page paints so it
 * never flashes the default first. The server's choice replaces it once signed in. */
(function () {
  var t = '';
  try { t = localStorage.getItem('theme') || ''; } catch (e) { /* private mode */ }
  if (t === 'midnight' || t === 'sand') document.documentElement.setAttribute('data-theme', t);
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', t === 'midnight' ? '#0B1322' : t === 'sand' ? '#F3EEE6' : '#F3F6FA');
})();
