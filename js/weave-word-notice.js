/* Word import and selection share a notice, never a yes/no decision. */
(function (root) {
  'use strict';
  function show(dialog, pattern, { selection = false, signal } = {}) {
    if (!pattern?.differences?.length || signal?.aborted) return;
    dialog.querySelector('#word-count-message').textContent = pattern.differences.join('\n');
    const note = dialog.querySelector('#word-count-note');
    const reminder = '圖依讀到的內容產生，請手動確認';
    note.textContent =
      pattern.invalidThread || !pattern.rows.length
        ? '請先修正輸入，再產生紋版圖。'
        : selection
          ? '切換紋版只更新文字，不會自動產圖。' + reminder
          : reminder;
    return new Promise((resolve) => {
      const abort = () => dialog.close();
      dialog.addEventListener(
        'close',
        () => {
          signal?.removeEventListener('abort', abort);
          resolve();
        },
        { once: true }
      );
      signal?.addEventListener('abort', abort, { once: true });
      dialog.showModal();
    });
  }
  root.Weave.wordNotice = Object.freeze({ show });
})(globalThis);
