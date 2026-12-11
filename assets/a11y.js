/* Services menu as an accessible disclosure button.
 * Click/Enter/Space toggles it, Escape closes it and returns focus to the button,
 * and it closes when focus or a click moves elsewhere. Mouse hover still opens it.
 */
document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('.dd').forEach(dd => {
    const btn = dd.querySelector('.dd-btn');
    if (!btn) return;
    dd.classList.add('dd-js');
    const set = open => { dd.classList.toggle('open', open); btn.setAttribute('aria-expanded', String(open)); };
    btn.addEventListener('click', () => { dd.classList.remove('dismissed'); set(!dd.classList.contains('open')); });
    dd.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      set(false); dd.classList.add('dismissed'); btn.focus();
    });
    dd.addEventListener('mouseleave', () => dd.classList.remove('dismissed'));
    dd.addEventListener('focusout', e => { if (!dd.contains(e.relatedTarget)) set(false); });
    document.addEventListener('click', e => { if (!dd.contains(e.target)) set(false); });
  });
});
