// Excel import, clipboard content and XLSX export.
(function (root) {
  'use strict';
  const MAX_CELLS = 4000000;
  function dimensions(h, w) {
    if (
      !Number.isInteger(h) ||
      !Number.isInteger(w) ||
      h < 1 ||
      w < 1 ||
      h > 1048576 ||
      w > 16384 ||
      h * w > MAX_CELLS
    )
      throw Error('Excel 組織尺寸超限：最多 4,000,000 格、16,384 欄及 1,048,576 列。');
  }
  function validate(data) {
    const h = data?.length,
      w = data?.[0]?.length;
    dimensions(h, w);
    if (data.some((row) => row.length !== w || Array.from(row).some((v) => v !== 0 && v !== 1)))
      throw Error('Excel 組織資料無效。');
    return data;
  }
  function isDark(color) {
    return color !== null && color.toUpperCase() !== '#FFFFFF';
  }
  function toDraft(visual) {
    validate(visual);
    return [...visual].reverse().map((row) => Uint8Array.from(row));
  }
  function simulationRows(data, type) {
    return (type === 'back' ? [...data] : [...data].reverse()).map((row) =>
      Array.from(row, (v) => (type === 'back' ? (v ? 0 : 1) : v ? 1 : 0))
    );
  }
  // Side mask: left=1, right=2, top=4, bottom=8. Do not merge cells.
  function borderMask(
    rows,
    r,
    c,
    bounds = { top: 0, left: 0, bottom: rows.length - 1, right: rows[0].length - 1 }
  ) {
    const on = !!rows[r][c];
    return on
      ? 3 |
          (r === bounds.top || !rows[r - 1][c] ? 4 : 0) |
          (r === bounds.bottom || !rows[r + 1][c] ? 8 : 0)
      : 12 |
          (c === bounds.left || rows[r][c - 1] ? 1 : 0) |
          (c === bounds.right || rows[r][c + 1] ? 2 : 0);
  }
  function cssColor(raw, doc = document) {
    if (!raw || raw === 'transparent') return null;
    if (/var\(|url\(|gradient\(|currentcolor|inherit|initial|unset|revert/i.test(raw))
      throw Error('無法可靠辨識 Excel 背景色。');
    const node = doc.createElement('span');
    node.style.backgroundColor = raw;
    if (!node.style.backgroundColor) throw Error('無法可靠辨識 Excel 背景色。');
    node.hidden = true;
    doc.body.append(node);
    const value = doc.defaultView.getComputedStyle(node).backgroundColor;
    node.remove();
    const m = value.match(
      /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/
    );
    if (!m) throw Error('不支援此 Excel 色彩空間。');
    const a = m[4] === undefined ? 1 : Number(m[4]);
    if (a === 0) return null;
    if (a !== 1) throw Error('不支援半透明 Excel 填色。');
    return (
      '#' +
      m
        .slice(1, 4)
        .map((v) => Math.round(+v).toString(16).padStart(2, '0'))
        .join('')
        .toUpperCase()
    );
  }
  function parseHtml(html) {
    const missing = () => {
      throw Error('無法讀取 Excel 儲存格填色資訊，請確認複製的是 Excel 儲存格範圍。');
    };
    if (!html?.trim()) missing();
    if (html.length > 32000000) throw Error('Excel 剪貼簿內容過大，請改用 XLSX 檔案讀取。');
    const doc = new DOMParser().parseFromString(html, 'text/html'),
      tables = [...doc.querySelectorAll('table')];
    if (tables.length !== 1 || doc.querySelector('link[rel~=stylesheet]')) missing();
    const rows = [...tables[0].rows],
      w = rows[0]?.cells.length;
    dimensions(rows.length, w);
    if (
      rows.some(
        (r) => r.cells.length !== w || [...r.cells].some((c) => c.rowSpan !== 1 || c.colSpan !== 1)
      )
    )
      throw Error('Excel 貼上只支援未合併的矩形範圍。');
    const excel = /Excel\.Sheet|urn:schemas-microsoft-com:office:excel|\bmso-/i.test(html),
      rules = [],
      classes = new Set();
    let order = 0;
    for (const el of doc.querySelectorAll('style')) {
      if (/@import|@media|@supports|@layer/i.test(el.textContent))
        throw Error('不支援此 Excel 條件式或外部樣式。');
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(el.textContent.replace(/<!--|-->/g, ''));
      for (const rule of sheet.cssRules) {
        if (rule.type !== CSSRule.STYLE_RULE) continue;
        for (const m of rule.selectorText.matchAll(/\.([\w-]+)/g)) classes.add(m[1]);
        for (const s0 of rule.selectorText.split(',')) {
          const s = s0.trim();
          if (
            !/^(?:(?:html|body|table|tbody|thead|tfoot|tr|td|th|\*)(?:\.[\w-]+)*|(?:\.[\w-]+)+)(?:\s+(?:(?:table|tbody|thead|tfoot|tr|td|th)(?:\.[\w-]+)*|(?:\.[\w-]+)+))*$/i.test(
              s
            )
          ) {
            if (rule.style.background || rule.style.backgroundColor)
              throw Error('不支援此 Excel 背景選擇器。');
            continue;
          }
          rules.push({
            s,
            style: rule.style,
            score:
              (s.match(/\./g) || []).length * 100 +
              (s.match(/(?:^|\s)(?:html|body|table|tbody|thead|tfoot|tr|td|th)\b/g) || []).length,
            order: order++
          });
        }
      }
    }
    const cache = new Map(),
      colors = new Map();
    function background(el) {
      if (cache.has(el)) return cache.get(el);
      let best = null;
      function consider(style, score, sequence) {
        if (style.backgroundImage && !['none', 'initial'].includes(style.backgroundImage))
          throw Error('不支援 Excel 背景圖片或漸層。');
        const value = style.backgroundColor;
        if (!value) return;
        const important = style.getPropertyPriority('background-color') === 'important' ? 1 : 0;
        if (
          !best ||
          important > best.important ||
          (important === best.important &&
            (score > best.score || (score === best.score && sequence >= best.sequence)))
        )
          best = { value, important, score, sequence };
      }
      if ([...el.classList].some((c) => !classes.has(c))) missing();
      if (el.hasAttribute('bgcolor')) {
        const style = document.createElement('span').style;
        style.backgroundColor = el.getAttribute('bgcolor');
        if (!style.backgroundColor) missing();
        consider(style, -1, -1);
      }
      for (const rule of rules)
        if (el.matches(rule.s)) consider(rule.style, rule.score, rule.order);
      consider(el.style, 100000, order);
      let color = null;
      if (best) {
        if (!colors.has(best.value)) colors.set(best.value, cssColor(best.value));
        color = colors.get(best.value);
      }
      cache.set(el, color);
      return color;
    }
    const visual = rows.map((row) =>
      Array.from(row.cells, (cell) => {
        let color = null;
        for (let el = cell; el && el.nodeType === 1; el = el.parentElement) {
          color = background(el);
          if (color !== null) break;
        }
        if (
          color === null &&
          !(excel && rules.some((rule) => rule.style.length && cell.matches(rule.s)))
        )
          missing();
        return isDark(color) ? 1 : 0;
      })
    );
    return toDraft(visual);
  }
  const children = (e, name) => (e ? [...e.children].filter((c) => c.localName === name) : []);
  const first = (e, name) => children(e, name)[0];
  function xml(text) {
    if (/<!DOCTYPE/i.test(text)) throw Error('XLSX XML 格式無效。');
    const d = new DOMParser().parseFromString(text, 'application/xml');
    if (d.querySelector('parsererror')) throw Error('XLSX XML 無法解析。');
    return d;
  }
  function address(ref) {
    const m = /^([A-Z]{1,3})([1-9]\d*)$/.exec(ref || '');
    if (!m) throw Error('XLSX 儲存格位置無效。');
    let c = 0;
    for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64;
    const r = +m[2];
    if (c > 16384 || r > 1048576) throw Error('XLSX 儲存格位置超限。');
    return { r: r - 1, c: c - 1 };
  }
  function relationPath(base, target) {
    if (!target || /[?#\\]|^[a-z]+:/i.test(target)) throw Error('XLSX 關聯格式無效。');
    const parts = (
        target.startsWith('/') ? target.slice(1) : base.slice(0, base.lastIndexOf('/') + 1) + target
      ).split('/'),
      out = [];
    for (const p of parts) {
      if (p === '..') {
        if (!out.length) throw Error('XLSX 關聯路徑無效。');
        out.pop();
      } else if (p && p !== '.') out.push(p);
    }
    return out.join('/');
  }
  async function openWorkbook(bytes, JSZip) {
    if (bytes.byteLength > 50000000) throw Error('XLSX 檔案超過 50 MB 讀取上限。');
    const zip = await JSZip.loadAsync(bytes);
    let total = 0;
    for (const entry of Object.values(zip.files)) {
      total += entry._data?.uncompressedSize || 0;
    }
    if (total > 150000000) throw Error('XLSX 解壓縮內容過大。');
    async function read(name, optional = false) {
      const f = zip.file(name);
      if (!f) {
        if (optional) return null;
        throw Error('XLSX 缺少必要檔案：' + name);
      }
      const text = await f.async('string');
      if (text.length > 100000000) throw Error('XLSX 工作表內容過大。');
      return xml(text);
    }
    const wbPath = 'xl/workbook.xml',
      wb = await read(wbPath),
      rels = await read('xl/_rels/workbook.xml.rels');
    const relations = children(rels.documentElement, 'Relationship');
    const rel = (id) => relations.find((r) => r.getAttribute('Id') === id);
    function target(r) {
      if (!r || r.getAttribute('TargetMode') === 'External') throw Error('XLSX 不支援外部工作表。');
      return relationPath(wbPath, r.getAttribute('Target'));
    }
    const sheets = children(first(wb.documentElement, 'sheets'), 'sheet').map((s) => {
      const id = [...s.attributes].find((a) => a.localName === 'id')?.value,
        r = rel(id);
      if (!r?.getAttribute('Type').endsWith('/worksheet'))
        throw Error('XLSX 含不支援的工作表類型。');
      return { name: s.getAttribute('name'), path: target(r) };
    });
    if (!sheets.length) throw Error('XLSX 沒有工作表。');
    const styleRel = relations.find((r) => r.getAttribute('Type').endsWith('/styles')),
      themeRel = relations.find((r) => r.getAttribute('Type').endsWith('/theme'));
    const styles = styleRel ? await read(target(styleRel)) : null,
      theme = themeRel ? await read(target(themeRel)) : null;
    const fills = children(first(styles?.documentElement, 'fills'), 'fill'),
      xfs = children(first(styles?.documentElement, 'cellXfs'), 'xf'),
      bases = children(first(styles?.documentElement, 'cellStyleXfs'), 'xf');
    const scheme = theme ? [...theme.getElementsByTagNameNS('*', 'clrScheme')][0] : null;
    const themeNames = [
      'lt1',
      'dk1',
      'lt2',
      'dk2',
      'accent1',
      'accent2',
      'accent3',
      'accent4',
      'accent5',
      'accent6',
      'hlink',
      'folHlink'
    ];
    const palette =
      '000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF 000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF 800000 008000 000080 808000 800080 008080 C0C0C0 808080 9999FF 993366 FFFFCC CCFFFF 660066 FF8080 0066CC CCCCFF 000080 FF00FF FFFF00 00FFFF 800080 800000 008080 0000FF 00CCFF CCFFFF CCFFCC FFFF99 99CCFF FF99CC CC99FF FFCC99 3366FF 33CCCC 99CC00 FFCC00 FF9900 FF6600 666699 969696 003366 339966 003300 333300 993300 993366 333399 333333'.split(
        ' '
      );
    const indexed = children(
      first(first(styles?.documentElement, 'colors'), 'indexedColors'),
      'rgbColor'
    );
    function rgb(node) {
      if (!node) throw Error('XLSX 填色缺少顏色。');
      let value;
      if (node.hasAttribute('rgb')) value = node.getAttribute('rgb');
      else if (node.hasAttribute('theme')) {
        const t = first(scheme, themeNames[+node.getAttribute('theme')])?.firstElementChild;
        value = t?.getAttribute(t.localName === 'sysClr' ? 'lastClr' : 'val');
      } else if (node.hasAttribute('indexed')) {
        const i = +node.getAttribute('indexed');
        value = indexed.length ? indexed[i]?.getAttribute('rgb') : palette[i];
      }
      if (!/^(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value || ''))
        throw Error('無法可靠讀取 XLSX 填色（自動色或未定義色彩）。');
      value = value.slice(-6).toUpperCase();
      const tint = node.hasAttribute('tint') ? +node.getAttribute('tint') : 0;
      if (!Number.isFinite(tint) || tint < -1 || tint > 1) throw Error('XLSX 色彩 tint 無效。');
      // OOXML tint changes HLS luminance, then rounds the displayed RGB channels.
      const [r, g, b] = [0, 2, 4].map((i) => parseInt(value.slice(i, i + 2), 16) / 255),
        max = Math.max(r, g, b),
        min = Math.min(r, g, b),
        delta = max - min,
        l = (max + min) / 2;
      let hue = 0,
        saturation = 0;
      if (delta) {
        saturation = delta / (1 - Math.abs(2 * l - 1));
        hue =
          ((max === r ? (g - b) / delta : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4) *
            60 +
            360) %
          360;
      }
      const lum = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint,
        chroma = (1 - Math.abs(2 * lum - 1)) * saturation,
        x = chroma * (1 - Math.abs(((hue / 60) % 2) - 1)),
        m = lum - chroma / 2;
      const channels =
        hue < 60
          ? [chroma, x, 0]
          : hue < 120
            ? [x, chroma, 0]
            : hue < 180
              ? [0, chroma, x]
              : hue < 240
                ? [0, x, chroma]
                : hue < 300
                  ? [x, 0, chroma]
                  : [chroma, 0, x];
      return (
        '#' +
        channels
          .map((c) =>
            Math.max(0, Math.min(255, Math.round((c + m) * 255)))
              .toString(16)
              .padStart(2, '0')
          )
          .join('')
          .toUpperCase()
      );
    }
    const fillCache = new Map();
    function styleDark(index) {
      if (fillCache.has(index)) return fillCache.get(index);
      if (!styles) {
        if (index !== 0) throw Error('XLSX 缺少儲存格樣式。');
        return false;
      }
      const xf = xfs[index];
      if (!xf) throw Error('XLSX 樣式索引無效。');
      const baseId = +(xf.getAttribute('xfId') || 0),
        base = bases[baseId];
      if (xf.hasAttribute('xfId') && !base) throw Error('XLSX 基礎樣式索引無效。');
      const fillId = ['0', 'false'].includes(xf.getAttribute('applyFill'))
          ? +(base?.getAttribute('fillId') || 0)
          : +(xf.getAttribute('fillId') || base?.getAttribute('fillId') || 0),
        fill = fills[fillId];
      if (!fill) throw Error('XLSX 填色索引無效。');
      if (first(fill, 'gradientFill')) throw Error('XLSX 漸層填色暫不支援，請改為實色填滿。');
      const pattern = first(fill, 'patternFill'),
        type = pattern?.getAttribute('patternType') || 'none';
      let dark = false;
      if (type !== 'none') {
        if (type !== 'solid') throw Error('XLSX 圖樣填色暫不支援，請改為實色填滿。');
        dark = isDark(rgb(first(pattern, 'fgColor')));
      }
      fillCache.set(index, dark);
      return dark;
    }
    async function readSheet(index) {
      if (!Number.isInteger(index) || !sheets[index]) throw Error('請選擇有效的工作表。');
      const d = await read(sheets[index].path),
        sheet = d.documentElement;
      if (
        [...d.getElementsByTagNameNS('*', 'conditionalFormatting')].length ||
        [...d.getElementsByTagNameNS('*', 'tableParts')].length
      )
        throw Error(
          '此工作表含條件式格式或表格樣式，無法可靠判定顯示填色；請轉成一般實色儲存格後讀取。'
        );
      if (children(first(sheet, 'mergeCells'), 'mergeCell').length)
        throw Error('XLSX 組織不支援合併儲存格。');
      const cols = children(first(sheet, 'cols'), 'col').map((c) => ({
        min: +c.getAttribute('min') - 1,
        max: +c.getAttribute('max') - 1,
        s: +(c.getAttribute('style') || 0)
      }));
      if (
        cols.some(
          (c) =>
            c.min < 0 ||
            c.max < c.min ||
            c.max >= 16384 ||
            !Number.isInteger(c.min) ||
            !Number.isInteger(c.max)
        )
      )
        throw Error('XLSX 欄設定無效。');
      // Colored whole-row/column defaults extend to sheet bounds; fail before allocating a false cropped range.
      if (cols.some((c) => styleDark(c.s)))
        throw Error('XLSX 整欄填色無法判定有限組織範圍，請只填選定儲存格。');
      const points = [],
        seen = new Set(),
        seenRows = new Set();
      let minR = Infinity,
        maxR = -1,
        minC = Infinity,
        maxC = -1;
      for (const row of children(first(sheet, 'sheetData'), 'row')) {
        const rowNumber = +row.getAttribute('r');
        if (
          !Number.isInteger(rowNumber) ||
          rowNumber < 1 ||
          rowNumber > 1048576 ||
          seenRows.has(rowNumber)
        )
          throw Error('XLSX 緯列位置無效。');
        seenRows.add(rowNumber);
        const rowStyle = ['1', 'true'].includes(row.getAttribute('customFormat'))
          ? +(row.getAttribute('s') || 0)
          : 0;
        if (styleDark(rowStyle))
          throw Error('XLSX 整列填色無法判定有限組織範圍，請只填選定儲存格。');
        for (const cell of children(row, 'c')) {
          const q = address(cell.getAttribute('r')),
            key = q.r + ':' + q.c;
          if (q.r !== rowNumber - 1 || seen.has(key))
            throw Error('XLSX 有重複或不一致的儲存格位置。');
          seen.add(key);
          if (seen.size > MAX_CELLS)
            throw Error('XLSX 工作表實際儲存格超過 4,000,000 格讀取上限。');
          const s = cell.hasAttribute('s')
            ? +cell.getAttribute('s')
            : rowStyle || cols.findLast((c) => q.c >= c.min && q.c <= c.max)?.s || 0;
          if (!styleDark(s)) continue;
          points.push(q);
          minR = Math.min(minR, q.r);
          maxR = Math.max(maxR, q.r);
          minC = Math.min(minC, q.c);
          maxC = Math.max(maxC, q.c);
          dimensions(maxR - minR + 1, maxC - minC + 1);
        }
      }
      if (!points.length) throw Error('找不到任何非白色填色的組織格，無法建立草稿。');
      const h = maxR - minR + 1,
        w = maxC - minC + 1;
      dimensions(h, w);
      const visual = Array.from({ length: h }, () => new Uint8Array(w));
      for (const q of points) visual[q.r - minR][q.c - minC] = 1;
      return toDraft(visual);
    }
    return Object.freeze({ sheets: sheets.map((s) => ({ name: s.name })), readSheet });
  }

  const EXCEL_STYLE = Object.freeze({
    mark: '203764',
    border: '000000',
    cssBorder: '1px solid',
    xlsxBorder: 'thin'
  });

  function simulationCss(rows, r, c) {
    const mask = borderMask(rows, r, c);
    return ['left', 'right', 'top', 'bottom']
      .map(
        (side, i) =>
          'border-' +
          side +
          ':' +
          (mask & (1 << i) ? EXCEL_STYLE.cssBorder + ' #' + EXCEL_STYLE.border : 'none') +
          ';'
      )
      .join('');
  }
  function simulationStyles() {
    const sides = ['left', 'right', 'top', 'bottom'];
    const borders = Array.from(
      { length: 16 },
      (_, mask) =>
        '<border>' +
        sides
          .map((side, i) =>
            mask & (1 << i)
              ? `<${side} style="thin"><color rgb="FF000000"/></${side}>`
              : `<${side}/>`
          )
          .join('') +
        '</border>'
    ).join('');
    const xfs = Array.from(
      { length: 32 },
      (_, i) =>
        `<xf numFmtId="0" fontId="0" fillId="${i >= 16 ? 2 : 0}" borderId="${2 + (i % 16)}" xfId="0" applyFill="1" applyBorder="1"/>`
    ).join('');
    return { borders, xfs };
  }
  function colName(n) {
    let s = '';
    while (n) {
      n--;
      s = String.fromCharCode(65 + (n % 26)) + s;
      n = Math.floor(n / 26);
    }
    return s;
  }

  function buildClipboardContent(data, type = null) {
    const rows = type ? simulationRows(data, type) : [...data].reverse();
    const plain = rows.map((r) => Array.from(r, (v) => (v ? '■' : '')).join('\t')).join('\n');
    const html =
      '<table style="border-collapse:collapse">' +
      rows
        .map(
          (r, ri) =>
            '<tr>' +
            Array.from(
              r,
              (v, ci) =>
                `<td style="width:18px;height:18px;${type ? simulationCss(rows, ri, ci) : `border:${EXCEL_STYLE.cssBorder} #${EXCEL_STYLE.border};`}background:${v ? '#' + EXCEL_STYLE.mark : '#fff'}">&nbsp;</td>`
            ).join('') +
            '</tr>'
        )
        .join('') +
      '</table>';
    return { html, plain };
  }

  // Store ZIP entries in insertion order, without compression.
  function zipStore(files) {
    const enc = new TextEncoder(),
      table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
    const crc = (data) => {
        let c = 0xffffffff;
        for (const b of data) c = table[(c ^ b) & 255] ^ (c >>> 8);
        return (c ^ 0xffffffff) >>> 0;
      },
      u16 = (v, a, o) => {
        a[o] = v & 255;
        a[o + 1] = (v >>> 8) & 255;
      },
      u32 = (v, a, o) => {
        u16(v, a, o);
        u16(v >>> 16, a, o + 2);
      };
    const parts = [],
      central = [];
    let offset = 0;
    for (const [fileName, value] of files) {
      const name = enc.encode(fileName),
        data = typeof value === 'string' ? enc.encode(value) : value,
        sum = crc(data),
        local = new Uint8Array(30 + name.length);
      u32(0x04034b50, local, 0);
      u16(20, local, 4);
      u32(sum, local, 14);
      u32(data.length, local, 18);
      u32(data.length, local, 22);
      u16(name.length, local, 26);
      local.set(name, 30);
      parts.push(local, data);
      const dir = new Uint8Array(46 + name.length);
      u32(0x02014b50, dir, 0);
      u16(20, dir, 4);
      u16(20, dir, 6);
      u32(sum, dir, 16);
      u32(data.length, dir, 20);
      u32(data.length, dir, 24);
      u16(name.length, dir, 28);
      u32(offset, dir, 42);
      dir.set(name, 46);
      central.push(dir);
      offset += local.length + data.length;
    }
    const centralSize = central.reduce((n, p) => n + p.length, 0),
      end = new Uint8Array(22);
    u32(0x06054b50, end, 0);
    u16(files.length, end, 8);
    u16(files.length, end, 10);
    u32(centralSize, end, 12);
    u32(offset, end, 16);
    return new Blob([...parts, ...central, end], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
  }

  function buildXlsx(data, type = null) {
    const visual = type ? simulationRows(data, type) : null,
      groupStyles = type ? simulationStyles() : null;
    const files = [],
      zip = { file: (n, v) => files.push([n, v]) },
      rows = data.length,
      cols = data[0]?.length || 0,
      sheets = [];
    let index = 0;
    for (let r0 = 0; r0 < rows; r0 += 1048576)
      for (let c0 = 0; c0 < cols; c0 += 16384) {
        index++;
        const rc = Math.min(1048576, rows - r0),
          cc = Math.min(16384, cols - c0),
          parts = [
            `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:${colName(cc)}${rc}"/><sheetFormatPr defaultRowHeight="12"/><cols><col min="1" max="${cc}" width="2.5" customWidth="1"/></cols><sheetData>`
          ];
        for (let vr = 0; vr < rc; vr++) {
          const row = visual ? visual[r0 + vr] : data[rows - 1 - (r0 + vr)],
            cells = [];
          for (let c = 0; c < cc; c++)
            cells.push(
              `<c r="${colName(c + 1)}${vr + 1}" s="${visual ? 3 + (row[c0 + c] ? 16 : 0) + borderMask(visual, r0 + vr, c0 + c, { top: r0, left: c0, bottom: r0 + rc - 1, right: c0 + cc - 1 }) : row[c0 + c] ? 1 : 2}"/>`
            );
          if (cells.length)
            parts.push(`<row r="${vr + 1}" ht="12" customHeight="1">${cells.join('')}</row>`);
        }
        parts.push('</sheetData></worksheet>');
        zip.file(`xl/worksheets/sheet${index}.xml`, parts.join(''));
        sheets.push(index);
      }
    zip.file(
      '[Content_Types].xml',
      `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((i) => `<Override PartName="/xl/worksheets/sheet${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`
    );
    zip.file(
      '_rels/.rels',
      '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'
    );
    zip.file(
      'xl/workbook.xml',
      `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((i) => `<sheet name="紋版_${i}" sheetId="${i}" r:id="rId${i}"/>`).join('')}</sheets></workbook>`
    );
    zip.file(
      'xl/_rels/workbook.xml.rels',
      `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((i) => `<Relationship Id="rId${i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i}.xml"/>`).join('')}<Relationship Id="styles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`
    );
    zip.file(
      'xl/styles.xml',
      `<?xml version="1.0"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF${EXCEL_STYLE.mark}"/></patternFill></fill></fills><borders count="${type ? 18 : 2}"><border/><border>${['left', 'right', 'top', 'bottom'].map((side) => `<${side} style="${EXCEL_STYLE.xlsxBorder}"><color rgb="FF${EXCEL_STYLE.border}"/></${side}>`).join('')}</border>${groupStyles?.borders || ''}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${type ? 35 : 3}"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="0" fillId="2" borderId="1" xfId="0" applyFill="1" applyBorder="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/>${groupStyles?.xfs || ''}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
    );
    return zipStore(files);
  }

  root.Weave.excel = Object.freeze({
    validate,
    isDark,
    toDraft,
    simulationRows,
    borderMask,
    parseHtml,
    openWorkbook,
    buildClipboardContent,
    buildXlsx,
    MAX_CELLS
  });
})(globalThis);
