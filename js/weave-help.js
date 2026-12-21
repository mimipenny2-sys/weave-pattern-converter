(function (root) {
  'use strict';
  const $ = (s) => document.querySelector(s);
  for (const file of document.querySelectorAll('.drop-file input')) {
    const label = file.previousElementSibling,
      initial = label.textContent;
    file.addEventListener('change', () => {
      label.title = label.textContent =
        file.files.length > 1 ? file.files.length + ' 張圖片' : file.files[0]?.name || initial;
    });
  }
  function anchor(popup, button) {
    function place() {
      const b = button.getBoundingClientRect(),
        w = popup.offsetWidth,
        h = popup.offsetHeight;
      popup.style.left = Math.max(6, Math.min(innerWidth - w - 6, b.left)) + 'px';
      popup.style.top =
        Math.max(
          6,
          Math.min(
            innerHeight - h - 6,
            b.bottom + h + 6 <= innerHeight ? b.bottom + 5 : b.top - h - 5
          )
        ) + 'px';
    }
    popup.addEventListener('beforetoggle', (event) => {
      if (event.newState !== 'open') return;
      for (const part of popup.querySelectorAll('[data-source]'))
        part.hidden = document.getElementById(part.dataset.source).hidden;
      requestAnimationFrame(place);
    });
    popup.addEventListener('toggle', () => {
      if (popup.matches(':popover-open')) place();
    });
    const resize = () => {
      if (popup.matches(':popover-open')) place();
    };
    root.addEventListener('resize', resize);
    return () => root.removeEventListener('resize', resize);
  }
  for (const button of document.querySelectorAll('.help'))
    anchor(button.popoverTargetElement, button);
  const status = $('#project-save-status'),
    brief = $('#brief'),
    close = $('#dismiss-project');
  let timer;
  function project(text, kind) {
    clearTimeout(timer);
    status.dataset.kind = kind;
    close.hidden = kind !== 'error';
    (kind === 'brief' ? brief : $('.project-notice')).prepend(status);
    status.textContent = text;
    if (kind === 'brief')
      timer = setTimeout(() => {
        status.textContent = '';
      }, 4000);
  }
  close.onclick = () => project('', '');
  root.Weave.help = { project, anchor };
})(window);
