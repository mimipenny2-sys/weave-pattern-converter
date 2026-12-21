// Keep buttons outside live regions so message text and accessibility announcements stay intact.
(function (root) {
  'use strict';
  function update(target, message, pending = false) {
    target.toggleAttribute('data-pending', pending);
    target.textContent = message;
  }
  function ocr(target, { info, details }) {
    update(target, '');
    target.className = 'status';
    const content = document.createElement('div');
    content.className = 'ocr-feedback';
    for (const text of info) {
      const line = document.createElement('div');
      line.className = 'ocr-line';
      line.title = line.textContent = text;
      content.append(line);
    }
    if (details.length) {
      const button = document.createElement('button'),
        list = document.createElement('div');
      button.type = 'button';
      button.className = 'secondary';
      button.dataset.lockDuringBusy = '';
      list.id = 'ocr-issues';
      list.textContent = details.map((s) => '• ' + s).join('\n');
      button.setAttribute('aria-controls', list.id);
      function toggle(open) {
        list.hidden = !open;
        button.textContent = open ? '收合' : '詳細';
        button.setAttribute('aria-expanded', String(open));
      }
      toggle(false);
      button.onclick = () => toggle(list.hidden);
      content.append('需要確認 ' + details.length + ' 項 ', button, list);
    }
    target.append(content);
    target.scrollTop = 0;
  }
  function attach(target) {
    const row = document.createElement('div'),
      button = document.createElement('button');
    row.className = 'notice-row';
    button.type = 'button';
    button.className = 'notice-confirm';
    button.textContent = '確認';
    button.setAttribute('aria-describedby', target.id);
    target.before(row);
    row.append(target, button);
    button.onclick = () => {
      target.hidden = true;
      button.hidden = true;
    };
    // Existing error writers replace textContent even when repeating the same error.
    function sync(records) {
      if (records.some((record) => record.type === 'childList')) target.hidden = false;
      button.hidden =
        target.hidden ||
        !target.textContent ||
        target.hasAttribute('data-pending') ||
        target.style.display === 'none';
    }
    sync([]);
    new MutationObserver(sync).observe(target, {
      childList: true,
      attributeFilter: ['style', 'data-pending']
    });
  }
  for (const id of ['import-status', 'error', 'drawing-error', 'excel-import-status'])
    attach(document.getElementById(id));
  root.Weave.notices = Object.freeze({ update, ocr });
})(window);
