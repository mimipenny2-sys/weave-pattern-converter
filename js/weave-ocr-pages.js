(function (root) {
  'use strict';
  function order(files, signal) {
    const pages = files
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant', { numeric: true }));
    return new Promise((resolve) => {
      const popup = document.createElement('section');
      popup.className = 'help-box ocr-order';
      popup.popover = 'auto';
      popup.setAttribute('aria-label', '圖片辨識順序');
      document.body.append(popup);
      const detach = Weave.help.anchor(popup, document.querySelector('#media-file').parentElement);
      function finish(value) {
        popup.removeEventListener('beforetoggle', closing);
        signal.removeEventListener('abort', cancel);
        detach();
        popup.remove();
        resolve(value);
      }
      function cancel() {
        finish(null);
      }
      function closing(e) {
        if (e.newState === 'closed') cancel();
      }
      function button(parent, text, action, disabled = false) {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.lockDuringBusy = '';
        b.textContent = text;
        b.disabled = disabled;
        b.className = text === '開始辨識' ? '' : 'secondary';
        b.onclick = action;
        parent.append(b);
        return b;
      }
      function render() {
        const heading = document.createElement('strong');
        heading.textContent = '圖片辨識順序';
        popup.replaceChildren(heading);
        pages.forEach((file, i) => {
          const row = document.createElement('div'),
            name = document.createElement('span');
          name.textContent = i + 1 + '　' + file.name;
          row.append(name);
          function move(j) {
            [pages[i], pages[j]] = [pages[j], pages[i]];
            render();
          }
          button(row, '上移', () => move(i - 1), i === 0);
          button(row, '下移', () => move(i + 1), i === pages.length - 1);
          button(
            row,
            '移除',
            () => {
              pages.splice(i, 1);
              render();
            },
            pages.length === 1
          );
          popup.append(row);
        });
        const actions = document.createElement('div');
        button(actions, '取消', cancel);
        button(actions, '開始辨識', () => finish(pages));
        popup.append(actions);
      }
      render();
      signal.addEventListener('abort', cancel, { once: true });
      popup.addEventListener('beforetoggle', closing);
      popup.showPopover();
      popup.querySelector('button:enabled').focus({ preventScroll: true });
    });
  }
  root.Weave.ocrPages = Object.freeze({ order });
})(globalThis);
