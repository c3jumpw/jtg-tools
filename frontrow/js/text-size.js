/* The text size this person chose on this device (Settings), set before the page paints. */
(function () {
  var size = '';
  try { size = localStorage.getItem('fr_text') || ''; } catch (e) { /* private mode */ }
  if (size === 'large' || size === 'largest') document.documentElement.setAttribute('data-text', size);
})();
