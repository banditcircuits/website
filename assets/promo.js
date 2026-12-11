/* Holiday offer bar. Runs in <head> so a dismissed or expired bar never flashes.
 * Dismissal is remembered per browser. After Jan 31, 2027 (Pacific) the bar and
 * the in-page offer notes hide themselves.
 */
(() => {
  const KEY = 'bc-promo-holiday-2027';
  const END = Date.parse('2027-02-01T00:00:00-08:00');
  const root = document.documentElement;

  if (Date.now() >= END) root.classList.add('promo-ended');
  try { if (localStorage.getItem(KEY)) root.classList.add('promo-off'); } catch (e) {}

  document.addEventListener('click', e => {
    if (!e.target.closest('.promo-close')) return;
    root.classList.add('promo-off');
    try { localStorage.setItem(KEY, '1'); } catch (e) {}
  });
})();
