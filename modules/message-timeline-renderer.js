/* Deterministic DOM ordering and day grouping for the active message timeline. */
(function (root) {
  'use strict';

  function create(deps) {
    const documentRef = deps?.document;
    if (!documentRef || typeof documentRef.createElement !== 'function') {
      throw new TypeError('MessageTimelineRenderer requires document');
    }

    function reconcile(area) {
      if (!area) return false;
      const rows = Array.from(area.querySelectorAll(':scope > .message'));
      rows.sort((a, b) => {
        const at = Date.parse(a.dataset.createdAt || '');
        const bt = Date.parse(b.dataset.createdAt || '');
        const timeDiff = (Number.isFinite(at) ? at : 0) - (Number.isFinite(bt) ? bt : 0);
        if (timeDiff) return timeDiff;
        return String(a.dataset.messageId || '').localeCompare(String(b.dataset.messageId || ''));
      });

      const existingDividers = new Map();
      Array.from(area.children).filter(node => node.classList.contains('day-divider')).forEach(node => {
        const day = node.dataset.day || node.textContent || '';
        if (!existingDividers.has(day)) existingDividers.set(day, node);
      });
      const fixed = Array.from(area.children)
        .filter(node => !node.classList.contains('message') && !node.classList.contains('day-divider'));
      const desired = [...fixed];
      let previousDay = null;
      for (const row of rows) {
        const day = row.dataset.day || '';
        if (day !== previousDay) {
          let divider = existingDividers.get(day);
          if (!divider) {
            divider = documentRef.createElement('div');
            divider.className = 'day-divider';
            divider.dataset.day = day;
            divider.textContent = day;
          }
          desired.push(divider);
          previousDay = day;
        }
        desired.push(row);
      }
      const current = Array.from(area.children);
      if (current.length === desired.length && current.every((node, index) => node === desired[index])) return false;
      area.replaceChildren(...desired);
      return true;
    }

    return Object.freeze({ reconcile });
  }

  root.BizmindMessageTimelineRenderer = Object.freeze({ create });
})(typeof window !== 'undefined' ? window : globalThis);
