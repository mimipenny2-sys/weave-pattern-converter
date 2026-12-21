// Import jobs own their input snapshot, cancellation and worker. Formal commits stay in app.js.
(function (root) {
  'use strict';
  function createController(document, callbacks) {
    const $ = (s) => document.querySelector(s),
      threading = $('#threading');
    const choice = $('#document-choice'),
      selector = $('#pattern-select');
    const core = root.Weave.core;
    const { normalize, normalizeBreaks, cycleOf, parse, formatRows, formatPattern } = core;
    let patterns = [],
      lastMediaFile = null,
      activeImport = null;
    function hasInvalidThread() {
      return patterns[selector.selectedIndex]?.invalidThread;
    }
    function escapeHtml(v) {
      return String(v).replace(
        /[&<>"']/g,
        (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
      );
    }
    function titleOf(text, fallback) {
      const lines = normalizeBreaks(text)
        .split('\n')
        .map((x) =>
          x
            .replace(/[^\u4e00-\u9fffA-Za-z0-9\s()_./-]/g, '')
            .replace(/\s*\d+\s*\/\s*\d+\s*$/, '')
            .trim()
        )
        .filter(
          (x) =>
            x &&
            !/^(?:穿紗|紋版|共\s*\d+\s*緯)/.test(x) &&
            /[\u4e00-\u9fffA-Za-z0-9]/.test(x) &&
            !/^(?:\d+\s*[.,，、;；／/]\s*)+\d+\.?$/.test(x)
        );
      return lines.at(-1) || fallback;
    }

    function needsThreadCorrection() {
      return (
        hasInvalidThread() &&
        threading.value.trim() !== '' &&
        !Weave.word.validThread(threading.value)
      );
    }

    function cleanOcr(raw) {
      let text = normalize(raw).replace(/\r\n?/g, '\n'),
        rows = [],
        warnings = [];
      const marker = text.search(/紋版\s*[：:]/);
      if (marker >= 0) text = text.slice(marker);
      for (let line of text.split('\n')) {
        line = line.trim();
        if (!line || /共\s*\d+\s*緯/.test(line)) continue;
        line = line
          .replace(/[Il|]/g, '1')
          .replace(/[Oo]/g, '0')
          .replace(/[，、,;；:：/\\\s]+/g, '.')
          .replace(/[^0-9.]/g, '')
          .replace(/\.{2,}/g, '.')
          .replace(/^\.|\.$/g, '');
        if (/^\d+$/.test(line) && line.length > 2) {
          warnings.push(`「${line}」可能遺失分隔點`);
          continue;
        }
        if (/^\d+(?:\.\d+)*$/.test(line)) rows.push(line);
      }
      return {
        text: rows.join('\n'),
        warnings: rows.length ? warnings : ['未能可靠辨識出紋版列。']
      };
    }
    function extractPatterns(raw, fallback, label = '') {
      const text = normalizeBreaks(normalize(raw)),
        matches = [...text.matchAll(/紋版\s*[：:]([\s\S]*?)共\s*(\d+)\s*緯\s*(?:一)?循環/g)],
        out = [];
      if (matches.length)
        matches.forEach((m, i) => {
          const rows = parse(m[1]),
            cycle = +m[2],
            before = text.slice(Math.max(0, m.index - 500), m.index);
          if (rows.length)
            out.push({
              title: `${titleOf(before, fallback)}${matches.length > 1 ? ` (${i + 1})` : ''}`,
              rows,
              cycle,
              weave: formatPattern(rows, cycle),
              threading: '',
              source: label
            });
        });
      else {
        const c = cleanOcr(text),
          rows = parse(c.text);
        if (rows.length)
          out.push({
            title: fallback,
            rows,
            weave: formatRows(rows),
            threading: '',
            source: label,
            warnings: c.warnings
          });
      }
      return out;
    }
    function dedupe(list) {
      return list.filter(
        (x, i, a) =>
          a.findIndex(
            (y) => y.title === x.title && y.weave === x.weave && y.threading === x.threading
          ) === i
      );
    }

    async function preprocess(blob, threshold = false) {
      try {
        const b = await createImageBitmap(blob),
          scale = Math.min(4, Math.max(1.4, 2200 / Math.max(b.width, b.height))),
          c = document.createElement('canvas');
        c.width = Math.round(b.width * scale);
        c.height = Math.round(b.height * scale);
        const x = c.getContext('2d');
        x.fillStyle = '#fff';
        x.fillRect(0, 0, c.width, c.height);
        x.filter = threshold ? 'grayscale(1) contrast(2.2)' : 'grayscale(1) contrast(1.6)';
        x.drawImage(b, 0, 0, c.width, c.height);
        if (threshold) {
          const d = x.getImageData(0, 0, c.width, c.height);
          for (let i = 0; i < d.data.length; i += 4) {
            const v = d.data[i] > 165 ? 255 : 0;
            d.data[i] = d.data[i + 1] = d.data[i + 2] = v;
          }
          x.putImageData(d, 0, 0);
        }
        b.close();
        return {
          width: c.width,
          height: c.height,
          blob: await new Promise((r) => c.toBlob((v) => r(v || blob), 'image/png'))
        };
      } catch (_) {
        return { blob };
      }
    }
    // Each import owns its cancellation, input snapshot, worker and completion.
    // Only the current job may update inputs, choices or status.
    function importAbort() {
      return new DOMException('已取消辨識', 'AbortError');
    }
    function assertImport(job) {
      const now = callbacks.getInput(),
        before = job.input;
      if (
        activeImport !== job ||
        job.controller.signal.aborted ||
        now.source !== before.source ||
        now.threading !== before.threading ||
        now.title !== before.title
      )
        throw importAbort();
    }
    async function waitImport(job, promise) {
      assertImport(job);
      const value = await promise;
      assertImport(job);
      return value;
    }
    function releaseImportWorker(job) {
      if (job.worker) {
        const worker = job.worker;
        job.worker = null;
        job.cleanup = Promise.resolve()
          .then(() => worker.terminate())
          .catch(() => {});
      }
      return job.cleanup || Promise.resolve();
    }
    function cancelImport(message = '辨識已取消。') {
      callbacks.cancelExcelDraftImport();
      const job = activeImport;
      if (!job) return;
      activeImport = null;
      job.controller.abort();
      void releaseImportWorker(job);
      $('#import-actions').hidden = true;
      root.Weave.notices.update($('#import-status'), message);
      $('#import-status').className = 'status';
    }
    function beginImport() {
      cancelImport();
      const job = {
        controller: new AbortController(),
        input: callbacks.getInput(),
        worker: null,
        cleanup: null
      };
      activeImport = job;
      $('#import-status').style.display = 'block';
      $('#import-status').className = 'status';
      $('#import-actions').hidden = false;
      return job;
    }
    function importStatus(job, message, ok = false, pending = false) {
      if (activeImport === job && !job.controller.signal.aborted) {
        root.Weave.notices.update($('#import-status'), message, pending);
        $('#import-status').className = ok ? 'status ok' : 'status';
      }
    }
    function finishImport(job) {
      if (activeImport === job) {
        activeImport = null;
        $('#import-actions').hidden = true;
      }
    }
    function failImport(job, e) {
      if (activeImport === job)
        importStatus(
          job,
          e.name === 'AbortError' ? '輸入已變更，辨識結果未套用。' : `辨識失敗：${e.message}`
        );
    }
    async function ocrWorker(job, progress) {
      const T = await waitImport(
        job,
        callbacks.loadScript(
          'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js',
          'Tesseract'
        )
      );
      const worker = await T.createWorker('eng', 1, {
        workerPath: 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/worker.min.js',
        corePath: 'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.0.0',
        langPath: 'https://tessdata.projectnaptha.com/4.0.0',
        logger: (m) => {
          if (
            activeImport === job &&
            !job.controller.signal.aborted &&
            m.status === 'recognizing text'
          )
            progress?.(Math.round((m.progress || 0) * 100));
        }
      });
      job.worker = worker;
      try {
        assertImport(job);
        return worker;
      } catch (e) {
        await releaseImportWorker(job);
        throw e;
      }
    }
    async function recognizePage(blob, worker, job) {
      const passes = [];
      for (const threshold of [false, true]) {
        const image = await waitImport(job, preprocess(blob, threshold));
        // Restore the original alphabet for each page. The enhanced pass alone reads brackets.
        const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz.,;:/\\ |';
        await waitImport(
          job,
          worker.setParameters({
            tessedit_char_whitelist: alphabet + (threshold ? '×()※_-' : ''),
            preserve_interword_spaces: '1'
          })
        );
        const { data } = await waitImport(
          job,
          worker.recognize(image.blob, {}, { text: true, blocks: true })
        );
        passes.push({
          ...data,
          width: image.width || data.width,
          height: image.height || data.height
        });
      }
      return Weave.ocrLayout.choose(...passes);
    }
    async function readPages(files, job, status) {
      let page = 1;
      const worker = await ocrWorker(job, (p) =>
        status(
          '正在辨識圖片：' +
            p +
            '%' +
            (files.length > 1 ? '（第 ' + page + '／' + files.length + ' 頁）' : '')
        )
      );
      const pages = [];
      for (const file of files) {
        try {
          const result = await recognizePage(file, worker, job);
          if (!result.records.length)
            throw Error(
              '未找到可辨識的紋版數字列。' + (result.missingLayout ? '缺少字詞座標。' : '')
            );
          pages.push(result);
        } catch (e) {
          assertImport(job);
          throw Error('第 ' + page + ' 頁：' + e.message);
        }
        page++;
      }
      return Weave.ocrLayout.merge(pages, files[0].name.replace(/\.[^.]+$/, ''), '圖片');
    }
    async function slideOrder(zip, job, warnings) {
      const fallback = Object.keys(zip.files)
        .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
        .sort((a, b) => parseInt(a.slice(16)) - parseInt(b.slice(16)));
      const presentation = zip.file('ppt/presentation.xml'),
        rels = zip.file('ppt/_rels/presentation.xml.rels');
      if (!presentation && !rels && fallback.length <= 1) return fallback;
      if (presentation && rels) {
        const read = async (f) =>
          new DOMParser().parseFromString(
            await waitImport(job, f.async('text')),
            'application/xml'
          );
        const ids = (await read(presentation)).getElementsByTagNameNS('*', 'sldId');
        const links = (await read(rels)).getElementsByTagNameNS('*', 'Relationship');
        const map = new Map(
          [...links].map((r) => [
            r.getAttribute('Id'),
            new URL(r.getAttribute('Target'), 'file:///ppt/presentation.xml').pathname.slice(1)
          ])
        );
        const names = [...ids].map((id) =>
          map.get([...id.attributes].find((a) => a.localName === 'id' && a.namespaceURI)?.value)
        );
        if (names.length && names.every((n) => fallback.includes(n))) return names;
      }
      warnings.push('無法確認投影片順序，依檔名排列。');
      return fallback;
    }
    async function extractPptx(file, status, job) {
      const JSZip = await waitImport(
        job,
        callbacks.loadScript('https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js', 'JSZip')
      );
      const bytes = await waitImport(job, file.arrayBuffer()),
        zip = await waitImport(job, JSZip.loadAsync(bytes));
      const out = [],
        warnings = [],
        names = await slideOrder(zip, job, warnings);
      let worker = null;
      for (let si = 0; si < names.length; si++) {
        const name = names[si],
          xml = await waitImport(job, zip.file(name).async('text'));
        const doc = new DOMParser().parseFromString(xml, 'application/xml'),
          text = [...doc.getElementsByTagNameNS('*', 'p')]
            .map((p) => [...p.getElementsByTagNameNS('*', 't')].map((t) => t.textContent).join(' '))
            .join('\n'),
          fallback = `投影片 ${si + 1}`;
        out.push(
          ...extractPatterns(text, titleOf(text.split(/紋版\s*[：:]/)[0], fallback), fallback)
        );
        const rel = zip.file(`ppt/slides/_rels/${name.split('/').pop()}.rels`),
          media = [];
        if (rel) {
          const rd = new DOMParser().parseFromString(
            await waitImport(job, rel.async('text')),
            'application/xml'
          );
          for (const r of rd.getElementsByTagNameNS('*', 'Relationship')) {
            const t = r.getAttribute('Target') || '';
            if (/\.\.(?:\/|\\)media\/.+\.(?:png|jpe?g|webp|bmp)$/i.test(t))
              media.push(t.replace(/^\.\.[/\\]/, 'ppt/').replace(/\\/g, '/'));
          }
        }
        for (let ii = 0; ii < media.length; ii++) {
          assertImport(job);
          status(`正在辨識投影片 ${si + 1} 圖片 ${ii + 1}/${media.length}…`);
          if (!worker)
            worker = await ocrWorker(job, (p) =>
              status(`正在辨識投影片 ${si + 1} 圖片 ${ii + 1}：${p}%`)
            );
          try {
            const f = zip.file(media[ii]);
            if (!f) throw Error('缺少圖片');
            out.push(
              Weave.ocrLayout.merge(
                [await recognizePage(await waitImport(job, f.async('blob')), worker, job)],
                fallback,
                fallback + ' 圖片 ' + (ii + 1)
              )
            );
          } catch (e) {
            assertImport(job);
            if (e.name === 'AbortError') throw e;
            warnings.push(`${fallback} 圖片 ${ii + 1}：${e.message}`);
          }
        }
      }
      assertImport(job);
      return { patterns: dedupe(out), warnings };
    }
    function patternInput(pattern) {
      return {
        source: pattern.weave,
        threading: pattern.threading || '',
        title: pattern.title || ''
      };
    }

    function applyPattern(i) {
      if (callbacks.isBusy() || !patterns[i]) return;
      callbacks.writeInputs(patternInput(patterns[i]));
      if (patterns[i].notice) root.Weave.notices.ocr($('#import-status'), patterns[i].notice);
      else if (patterns[i].warnings) documentStatus(patterns[i]);
      callbacks.onInputsChanged();
    }
    function setPatternChoices(list) {
      patterns = list;
      selector.innerHTML = list
        .map(
          (p, i) =>
            `<option value="${i}">${escapeHtml(p.title)}${p.source ? `－${escapeHtml(p.source)}` : ''}</option>`
        )
        .join('');
      choice.style.display = list.length > 1 ? 'block' : 'none';
    }
    function showPatterns(list) {
      setPatternChoices(list);
      applyPattern(0);
    }
    function isImageFile(file) {
      return (
        file.type.startsWith('image/') || /\.(?:png|jpe?g|webp|bmp|gif|tiff?)$/i.test(file.name)
      );
    }
    function fileImportSource(file) {
      if (isImageFile(file) || /\.pptx?$/i.test(file.name)) return 'media-source';
      if (/\.(?:txt|csv|doc)$/i.test(file.name) || file.type === 'text/plain') return 'word-source';
      return null;
    }
    function importFile(file, source = fileImportSource(file)) {
      if (callbacks.isBusy()) return;
      if (source === 'media-source') void importMedia(file);
      else if (source === 'word-source') void importDocument(file);
      else {
        const job = beginImport();
        failImport(
          job,
          new Error('不支援此檔案格式，請選擇 Word（.doc）、文字、PPT／PPTX 或圖片。')
        );
        finishImport(job);
      }
    }
    function imageCandidates(data) {
      const html = new DOMParser().parseFromString(data.getData('text/html') || '', 'text/html');
      const links = [...html.querySelectorAll('img')].map((img) => img.getAttribute('src') || '');
      links.push(
        ...(data.getData('text/uri-list') || '')
          .split(/\r?\n/)
          .filter((line) => !line.startsWith('#')),
        data.getData('text/plain') || ''
      );
      const unique = [
        ...new Set(
          links.map((s) => s.trim()).filter((s) => /^(?:https?:|data:image\/|blob:)/i.test(s))
        )
      ];
      return [
        ...unique.filter((s) => /^(?:data:|blob:)/i.test(s)),
        ...unique.filter((s) => /^https?:/i.test(s))
      ];
    }
    async function readImageSource(value, job) {
      let url;
      try {
        url = new URL(value);
      } catch (_) {
        throw new Error('請輸入完整的直接圖片網址（https:// 或 http://）。');
      }
      if (
        !['https:', 'http:', 'data:', 'blob:'].includes(url.protocol) ||
        url.username ||
        url.password
      )
        throw new Error('請使用不含帳號密碼的 http:// 或 https:// 直接圖片網址。');
      let blob;
      if (url.protocol === 'data:') {
        const match = value.match(/^data:(image\/[^;,]+)(;base64)?,([\s\S]*)$/i);
        if (!match) throw new Error('圖片內容無效或格式不支援。');
        try {
          const raw = match[2] ? atob(match[3]) : decodeURIComponent(match[3]);
          blob = new Blob([Uint8Array.from(raw, (c) => c.charCodeAt(0))], { type: match[1] });
        } catch (_) {
          throw new Error('圖片內容無效。');
        }
      } else {
        try {
          const response = await waitImport(
            job,
            fetch(url.href, { signal: job.controller.signal, mode: 'cors', credentials: 'omit' })
          );
          if (!response.ok) throw new Error(`圖片網址讀取失敗（HTTP ${response.status}）。`);
          blob = await waitImport(job, response.blob());
        } catch (e) {
          assertImport(job);
          if (e instanceof TypeError)
            throw new Error(
              '無法讀取圖片：網路連線失敗或來源網站不允許跨來源讀取（CORS）。請下載圖片後選擇檔案或拖入。'
            );
          throw e;
        }
      }
      assertImport(job);
      if (!blob.size) throw new Error('圖片內容為空。');
      let bitmap;
      try {
        bitmap = await createImageBitmap(blob);
      } catch (_) {
        assertImport(job);
        throw new Error(
          '取得的內容不是可支援的圖片，或圖片已損壞；請使用直接圖片網址，不支援一般網頁。'
        );
      }
      try {
        assertImport(job);
      } finally {
        bitmap.close();
      }
      // Decoding the actual bytes, rather than the suffix or server MIME, establishes support.
      return new File([blob], '網址圖片', {
        type: blob.type.startsWith('image/') ? blob.type : 'image/png'
      });
    }
    function importImageUrls(candidates) {
      return importMedia(null, async (job) => {
        let failure;
        for (const value of candidates) {
          try {
            return await readImageSource(value, job);
          } catch (e) {
            assertImport(job);
            failure = e;
          }
        }
        throw failure || new Error('請輸入直接圖片網址。');
      });
    }
    function bindPageDrop() {
      const overlay = $('#file-drop-overlay');
      let depth = 0;
      const reset = () => {
        depth = 0;
        overlay.hidden = true;
      };
      const accepts = (data) =>
        Array.from(data?.types || []).some((type) =>
          ['Files', 'text/uri-list', 'text/html', 'text/plain'].includes(type)
        );
      document.addEventListener('dragenter', (e) => {
        if (!accepts(e.dataTransfer)) return;
        e.preventDefault();
        depth++;
        overlay.hidden = false;
      });
      document.addEventListener('dragover', (e) => {
        if (!accepts(e.dataTransfer)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = callbacks.isBusy() ? 'none' : 'copy';
        overlay.hidden = false;
      });
      document.addEventListener('dragleave', (e) => {
        if (accepts(e.dataTransfer) && (--depth <= 0 || !e.relatedTarget)) reset();
      });
      document.addEventListener('drop', (e) => {
        reset();
        if (!accepts(e.dataTransfer)) return;
        const data = e.dataTransfer,
          files = Array.from(data.files),
          image = files.find(isImageFile),
          urls = image ? [] : imageCandidates(data);
        if (!files.length && !urls.length && !Array.from(data.types).includes('Files')) return;
        e.preventDefault();
        if (callbacks.isBusy()) return;
        const file = image || (!urls.length ? files[0] : null);
        const source = file ? fileImportSource(file) : urls.length ? 'url-source' : null;
        if (source) {
          selectImportSource(source);
          if (callbacks.getWorkspace() === 'text-panel') $('#input-panel').scrollTop = 0;
        }
        callbacks.resetResultScroll();
        if (image) importSelection(files.filter(isImageFile));
        else if (file) importFile(file, source);
        else if (urls.length) void importImageUrls(urls);
      });
      document.addEventListener('dragend', reset);
      window.addEventListener('blur', reset);
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') reset();
      });
    }
    function importSelection(files) {
      if (callbacks.isBusy() || !files.length) return;
      if (files.length === 1) return importFile(files[0]);
      if (!files.every(isImageFile)) {
        const job = beginImport();
        failImport(job, Error('多檔僅支援圖片，簡報請單獨選取。'));
        finishImport(job);
        return;
      }
      void importMedia(null, null, files);
    }
    async function importMedia(file, readSource, files) {
      if (callbacks.isBusy()) return;
      lastMediaFile = file;
      const job = beginImport(),
        status = (t) => importStatus(job, t, false, true);
      try {
        if (files) {
          status('請確認圖片辨識順序。');
          files = await Weave.ocrPages.order(files, job.controller.signal);
          assertImport(job);
          if (!files) {
            cancelImport();
            return;
          }
          file = files[0];
        }
        if (readSource) {
          status('正在讀取圖片網址…');
          file = await readSource(job);
          assertImport(job);
          lastMediaFile = file;
        }
        status('正在讀取檔案…');
        const fallback = file.name.replace(/\.[^.]+$/, ''),
          isImage =
            file.type.startsWith('image/') ||
            /\.(?:png|jpe?g|webp|bmp|gif|tiff?)$/i.test(file.name);
        let result;
        if (isImage)
          result = { patterns: [await readPages(files || [file], job, status)], warnings: [] };
        else if (/\.pptx$/i.test(file.name)) result = await extractPptx(file, status, job);
        else {
          const bytes = await waitImport(job, file.arrayBuffer()),
            raw = ['utf-16le', 'utf-8']
              .map((e) => {
                try {
                  return new TextDecoder(e).decode(bytes);
                } catch (_) {
                  return '';
                }
              })
              .sort((a, b) => parse(b).length - parse(a).length)[0];
          result = {
            patterns: extractPatterns(raw, fallback, '舊版 PPT 文字'),
            warnings: ['舊版 PPT 內嵌圖片無法可靠抽取，建議另存為 PPTX。']
          };
        }
        await releaseImportWorker(job);
        assertImport(job);
        if (!result.patterns.length)
          throw new Error(['未找到可辨識的紋版數字列', ...result.warnings].join('\n'));
        showPatterns(result.patterns);
        if (result.patterns[0].notice && !result.warnings.length) return;
        const warnings = [
          ...result.warnings,
          ...result.patterns.flatMap((p) => (p.notice ? [] : p.warnings || []))
        ];
        importStatus(
          job,
          `已辨識 ${result.patterns.length} 個紋版，請確認後再產生。${warnings.length ? `\n• ${warnings.join('\n• ')}` : ''}`,
          !warnings.length
        );
      } catch (e) {
        failImport(job, e);
      } finally {
        await releaseImportWorker(job);
        finishImport(job);
      }
    }
    function documentStatus(pattern, warning) {
      const status = $('#import-status');
      root.Weave.notices.update(status, Weave.word.message(pattern, warning));
      status.className = pattern?.warnings?.length || warning ? 'status' : 'status ok';
    }
    async function importDocument(file) {
      if (callbacks.isBusy()) return;
      const job = beginImport();
      try {
        importStatus(job, '正在讀取文件…', false, true);
        const bytes = await waitImport(job, file.arrayBuffer()),
          doc = /\.doc$/i.test(file.name);
        job.word = doc;
        const { patterns: found, warning } = Weave.word.extractWord(bytes, {
          doc,
          titleOf,
          dedupe
        });
        assertImport(job);
        let candidate;
        if (found.length) candidate = patternInput(found[0]);
        else {
          let text = new TextDecoder('utf-8').decode(bytes),
            utf16 = new TextDecoder('utf-16le')
              .decode(bytes)
              .replace(/[^\x20-\x7e\u4e00-\u9fff\r\n]/g, ' ');
          const scan = /\.doc$/i.test(file.name) ? core.parseDocumentFallback : parse;
          if (scan(utf16).length > scan(text).length) text = utf16;
          text = text.replace(/\0/g, '\n');
          candidate = {
            source: /\.doc$/i.test(file.name) ? formatPattern(scan(text), cycleOf(text)) : text,
            threading: '',
            title: ''
          };
        }
        if (doc && !found.length) {
          const recovered = Weave.word.fallbackDifference(candidate.source, warning);
          if (recovered) found.push(recovered);
        }
        if (found[0]?.differences?.length) {
          await waitImport(
            job,
            Weave.wordNotice.show($('#word-count-dialog'), found[0], {
              signal: job.controller.signal
            })
          );
        }
        if (found[0]?.invalidThread || (found[0]?.rows.length === 0 && found[0].warnings?.length)) {
          showPatterns(found);
          lastMediaFile = null;
          return;
        }
        if (!(await callbacks.generate(candidate, job))) {
          if (activeImport === job) {
            if (job.controller.signal.aborted) cancelImport();
            else importStatus(job, ['無法產生匯入的紋版。', warning].filter(Boolean).join('\n'));
          }
          return;
        }
        if (activeImport !== job) return;
        setPatternChoices(found);
        lastMediaFile = null;
        documentStatus(found[0], warning);
      } catch (e) {
        failImport(job, e);
      } finally {
        finishImport(job);
      }
    }
    async function cloudOcr() {
      if (callbacks.isBusy() || !window.WEAVE_OCR_ENDPOINT || !lastMediaFile) return;
      if (!confirm('這會將所選檔案傳送至已設定的外部辨識服務。是否繼續？')) return;
      const file = lastMediaFile,
        job = beginImport();
      try {
        importStatus(job, '正在使用雲端加強辨識…', false, true);
        const body = new FormData();
        body.append('file', file);
        const res = await waitImport(
          job,
          fetch(window.WEAVE_OCR_ENDPOINT, { method: 'POST', body, signal: job.controller.signal })
        );
        if (!res.ok) throw new Error(`服務回應 ${res.status}`);
        const data = await waitImport(job, res.json()),
          list = (data.patterns || []).map((p) => ({
            ...p,
            weave: p.weave || formatRows(p.rows || []),
            threading: p.threading || ''
          }));
        if (!list.length) throw new Error('服務未回傳紋版');
        assertImport(job);
        showPatterns(list);
        importStatus(job, `雲端辨識完成，共 ${list.length} 個紋版。`, true);
      } catch (e) {
        failImport(job, e);
      } finally {
        finishImport(job);
      }
    }

    const importSourceTabs = [...document.querySelectorAll('[data-import-source]')];
    function selectImportSource(id) {
      for (const button of importSourceTabs) {
        const active = button.dataset.importSource === id;
        button.setAttribute('aria-pressed', String(active));
        document.getElementById(button.dataset.importSource).hidden = !active;
      }
    }
    for (const tab of importSourceTabs)
      tab.onclick = () => selectImportSource(tab.dataset.importSource);
    $('#file').onchange = (e) => {
      if (e.target.files[0]) importFile(e.target.files[0]);
    };
    selector.onchange = () => {
      cancelImport('已切換紋版，先前辨識已取消。');
      const index = +selector.value;
      applyPattern(index);
      if (!callbacks.isBusy())
        void Weave.wordNotice.show($('#word-count-dialog'), patterns[index], { selection: true });
    };
    $('#media-file').onchange = (e) => {
      const files = Array.from(e.target.files);
      e.target.value = '';
      importSelection(files);
    };
    bindPageDrop();

    $('#import-image-url').onclick = () => void importImageUrls([$('#image-url').value.trim()]);
    $('#image-url').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        $('#import-image-url').click();
      }
    });
    $('#image-url').addEventListener('input', () =>
      cancelImport('圖片網址已變更，先前匯入已取消。')
    );
    $('#cancel-import').onclick = () => cancelImport();

    if (window.WEAVE_OCR_ENDPOINT) $('#cloud-ocr').hidden = false;
    $('#cloud-ocr').onclick = cloudOcr;

    function resetForProject() {
      cancelImport();
      patterns = [];
      lastMediaFile = null;
      selector.replaceChildren();
      choice.style.display = 'none';
      $('#import-status').textContent = '';
    }
    return Object.freeze({
      cancel: cancelImport,
      assertCurrent: assertImport,
      needsThreadCorrection,
      hasInvalidThread,
      resetForProject
    });
  }
  root.Weave.imports = Object.freeze({ createController });
})(globalThis);
