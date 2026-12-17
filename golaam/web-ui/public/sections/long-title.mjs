// A heading that may be a whole pasted prompt (board "Titles, panel, theme", 2026-11-26, item 1):
// a run's title is the person's own words, and a pasted abstract filled Activity's heading and
// Research's opened report (246 px wide, 736 px tall). The heading carries class "long-title"
// (style.css: 3 lines) and data-long-title="<key>"; "Show all" opens the rest, "Show less" closes
// it, and only a heading that was really cut gets the button. Lists cut their rows to 2 lines in
// CSS alone (.activity-row-title, .task-card-title).

/**
 * After a redraw: give each cut heading under `root` its button. `open` is the caller's Set of the
 * keys someone opened, kept across redraws (Activity redraws every few seconds).
 */
export function fitLongTitles(root, open) {
  for (const el of root.querySelectorAll('[data-long-title]')) {
    const key = el.dataset.longTitle;
    el.classList.toggle('is-open', open.has(key));
    let btn = el.nextElementSibling?.classList.contains('long-title-more') ? el.nextElementSibling : null;
    if (!open.has(key) && el.scrollHeight <= el.clientHeight + 1) { btn?.remove(); continue; }
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'link-btn long-title-more';
      btn.addEventListener('click', event => {
        event.stopPropagation();
        if (open.has(key)) open.delete(key); else open.add(key);
        fitLongTitles(el.parentElement, open);
      });
      el.after(btn);
    }
    btn.textContent = open.has(key) ? 'Show less' : 'Show all';
    btn.setAttribute('aria-expanded', String(open.has(key)));
  }
}
