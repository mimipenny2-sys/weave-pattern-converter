// Pure OCR geometry and interpretation. No DOM, files or worker state.
(function (root) {
  'use strict';
  const { normalize, parse, formatRows } = root.Weave.core;
  const MAX_REPEAT = 1000,
    MAX_ROWS = 100000;
  const median = (a) => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)] || 1;
  const raw = (words) => words.map((w) => w.text).join(' ');
  const digits = (s) =>
    normalize(s)
      .replace(/[，、,;；:：/\\\s]+/g, '.')
      .replace(/\.{2,}/g, '.')
      .replace(/^\.|\.$/g, '');
  const numeric = (s) => /^\d+(?:\.\d+)*$/.test(s);
  function geometry(data) {
    const blocks = data.blocks || [];
    const parts = blocks.flatMap((b, i) =>
      (b.paragraphs || []).flatMap((p) =>
        (p.lines || []).flatMap((l) => (l.words || []).map((w) => ({ ...w, block: i })))
      )
    );
    const words = (parts.length ? parts : data.words || [])
      .filter((w) => w.text?.trim() && w.bbox?.x1 > w.bbox?.x0 && w.bbox.y1 > w.bbox.y0)
      .map((w) => ({
        ...w,
        ...w.bbox,
        y: (w.bbox.y0 + w.bbox.y1) / 2,
        text: normalize(w.text.trim())
      }));
    const h = median(words.map((w) => w.y1 - w.y0));
    const width = data.width || words.reduce((m, w) => Math.max(m, w.x1), 1);
    const height = data.height || words.reduce((m, w) => Math.max(m, w.y1), 1);
    const lines = [];
    for (const word of words.sort((a, b) => a.y - b.y)) {
      let line = lines.at(-1);
      if (!line || word.y - line.y > h * .65) {
        line = { y: word.y, words: [] };
        lines.push(line);
      }
      line.words.push(word);
    }
    for (const line of lines) line.words.sort((a, b) => a.x0 - b.x0);
    return { lines, h, width, height, blocks };
  }
  // Require repeated, aligned starts on both sides. A distant multiplier is not a column.
  function columns(lines, h, width) {
    const candidates = [];
    for (const { words, y } of lines) {
      for (let i = 1; i < words.length; i++) {
        const a = words[i - 1],
          b = words[i];
        if (
          b.x0 < width * .35 ||
          b.x0 > width * .86 ||
          b.x0 - a.x1 < Math.max(1.6 * h, width * .035)
        )
          continue;
        if (
          !/\d/.test(raw(words.slice(0, i))) ||
          !repeatLine(b.text, [b], h) ||
          /[x×X]\s*$/.test(a.text)
        )
          continue;
        if (i === words.length - 1 && /^\d+$/.test(b.text) && words[0].x0 > width * .25) continue;
        candidates.push({ x: b.x0, y, first: words[0].x0 });
      }
    }
    const groups = [];
    for (const c of candidates.sort((a, b) => a.x - b.x)) {
      let group = groups.at(-1);
      if (!group || c.x - group[0].x > 2 * h) {
        group = [];
        groups.push(group);
      }
      group.push(c);
    }
    const best = groups.sort((a, b) => b.length - a.length)[0] || [];
    const stable =
      best.length >= 2 &&
      Math.max(...best.map((c) => c.first)) - Math.min(...best.map((c) => c.first)) < 4 * h;
    return {
      split: stable ? best[0].x - h * .55 : 0,
      top: stable ? Math.min(...best.map((c) => c.y)) : 0,
      suspect: !stable && best.length > 0
    };
  }
  // A short stroke between a numeric prefix and the multiplier may look like "m".
  function repeatLine(text, words, h) {
    const tag = text.match(/[×xX]\s*(\d+)\s*$/);
    const marker = tag ? tag.index : text.search(/[×xX]/);
    let base = text,
      n = 1,
      issue = '';
    if (marker >= 0) {
      base = text
        .slice(0, marker)
        .trim()
        .replace(/(?:[^\s\d\u3400-\u9fff]\s*){1,2}$/u, '')
        .trim();
      if (tag && +tag[1] >= 1 && +tag[1] <= MAX_REPEAT) n = +tag[1];
      else issue = '倍數無法判讀或超過 ' + MAX_REPEAT + '，保留一緯';
    } else if (/[-—–_─]+\s*\d*\s*$/.test(text)) {
      base = text.replace(/[-—–_─]+\s*\d*\s*$/, '');
      issue = '疑似漏辨乘號，保留一緯';
    } else if (
      words.length > 1 &&
      /^\d+$/.test(words.at(-1).text) &&
      words.at(-1).x0 - words.at(-2).x1 > 3 * h
    ) {
      base = raw(words.slice(0, -1));
      issue = '右方數字可能是倍數，未展開';
    }
    const line = digits(base);
    if (!numeric(line) || /^\d{3,}$/.test(line)) return null;
    return { line, n, marked: marker >= 0, issue };
  }
  // Count every exclusion, but only flag numeric body rows that could be real picks.
  function flagNumeric(list, col, row, text) {
    if (/^[\d.\s]+$/.test(text) && /\d/.test(text)) list.push({ col, row, text });
  }
  function inspect(data) {
    const { lines, h, width, height } = geometry(data);
    const records = [],
      warnings = [],
      thread = [],
      repeats = [],
      unclear = [];
    let page = null,
      skipped = 0;
    const marked = new Set();
    for (const line of lines)
      for (const w of line.words) if (w.text.includes('※') && w.block != null) marked.add(w.block);
    const body = [];
    for (const line of lines) {
      if (line.words.some((w) => w.text.includes('※') || marked.has(w.block))) {
        line.words = line.words.filter((w) => !marked.has(w.block) && w.block != null);
        if (!line.words.length) {
          skipped++;
          continue;
        }
      }
      const text = raw(line.words),
        corner = text.match(/(\d+)\s*\/\s*(\d+)$/);
      if (
        corner &&
        line.words.at(-1).x0 > width * .65 &&
        (line.y < height * .2 || line.y > height * .78)
      ) {
        if (line.y < height * .2) page = corner.slice(1).map(Number);
        while (line.words.length && raw(line.words).length > corner.index) line.words.pop();
        if (!line.words.length) {
          skipped++;
          continue;
        }
      }
      if (/^(?:[a-z]{2,}[\s.-]*\d|共\s*\d+\s*緯|接右列|接下頁|紋版|穿紗)/i.test(raw(line.words))) {
        skipped++;
        continue;
      }
      body.push(line);
    }
    const wide = (words) => words[0].x0 < width * .32 && words.at(-1).x1 > width * .68;
    const long = (words) => wide(words) && (raw(words).match(/\d+/g) || []).length >= 6;
    const potential = body.filter(
      ({ words }) => !(long(words) && words.some((w) => w.x1 - w.x0 > width * .48))
    );
    const { split, top, suspect } = columns(potential, h, width);
    const cols = split ? [[], []] : [[]],
      excluded = [],
      lineNumbers = cols.map(() => 0);
    let lastY = 0;
    for (const { words, y } of body) {
      const text = raw(words);
      if (split && y < top - h * .65) {
        if (long(words) || thread.length) {
          // Only a separately located arrow/total can be detached from the last numeric row.
          const stop = words.findIndex((w) => /^[➔→➡➜⇒共]/.test(w.text));
          const part = stop < 0 ? text : raw(words.slice(0, stop));
          const tags = part.match(/[×xX]\s*\d+/g) || [];
          repeats.push(...tags.map((s) => '×' + s.slice(1).trim()));
          const clean = digits(part.replace(/[×xX]\s*\d+/g, ' ').replace(/[()（）]/g, ' '));
          const possibleTotal = thread.length && /^\d+(?:[.,]\d+)*\s+\d{2,}$/.test(part);
          if (
            !possibleTotal &&
            numeric(clean) &&
            !/[➔→➡➜⇒共條]/.test(part) &&
            (!tags.length || /\d[.,，、]\d/.test(part))
          ) {
            thread.push(clean);
          } else if (!tags.length && /\d/.test(part)) {
            unclear.push(text);
          } else if (!tags.length && !/[()（）]/.test(text)) skipped++;
          continue;
        }
        if (/^\d{3,}/.test(text) || y < top - 3 * h) {
          skipped++;
          continue;
        }
      }
      if (lastY && y > height * .84 && y - lastY > 3 * h) {
        skipped++;
        for (let i = 0; i < cols.length; i++) {
          const part = words.filter((w) => !split || Number(w.x0 >= split) === i);
          if (part.length) flagNumeric(excluded, i, ++lineNumbers[i], raw(part));
        }
        continue;
      }
      lastY = y;
      for (let i = 0; i < cols.length; i++) {
        const part = words.filter((w) => !split || Number(w.x0 >= split) === i);
        if (part.length) cols[i].push({ words: part, y, row: ++lineNumbers[i] });
      }
    }
    if (!lines.length) {
      for (const text of normalize(data.text || '').split(/\r?\n/))
        if (text.trim()) cols[0].push({ words: [{ text: text.trim() }] });
    }
    for (const [col, items] of cols.entries()) {
      const label = split ? (col ? '右欄' : '左欄') : '單欄';
      const multi = items.filter((item) => /\d[.,，、]\d/.test(raw(item.words)));
      const start = median(multi.map((item) => item.words[0].x0));
      const lastMulti = items.indexOf(multi.at(-1));
      for (const [i, { words, y, row = i + 1 }] of items.entries()) {
        const text = raw(words),
          where = label + '第 ' + row + ' 行';
        const edge = i === items.length - 1 || items[i + 1].y - y > 2.5 * h;
        const isolated =
          split &&
          multi.length >= 2 &&
          (i > lastMulti || edge || Math.abs(words[0].x0 - start) > 2 * h);
        if (
          /※|↓|接下頁|接右列|共\s*\d+\s*緯/.test(text) ||
          (isolated && /^\d+$/.test(text)) ||
          ((split || (i > 0 && y - items[i - 1].y > 2 * h)) && edge && /^[1I|l]$/.test(text))
        ) {
          skipped++;
          flagNumeric(excluded, col, row, text);
          continue;
        }
        const entry = repeatLine(text, words, h);
        if (!entry || (/(^|\.)\d{3,}(\.|$)/.test(entry.line) && (!i || y < height * .18))) {
          if (/^[×xX]\s*[\d?]*$/.test(text))
            warnings.push(where + '「' + text + '」倍數無法歸屬，未展開');
          else {
            skipped++;
            flagNumeric(excluded, col, row, text);
          }
          continue;
        }
        records.push({ ...entry, col, row, label, text, where, isolated });
      }
    }
    return {
      records,
      warnings,
      excluded,
      doubleColumn: !!split,
      page,
      skipped,
      threading: thread.join('.'),
      repeats,
      unclear,
      missingLayout: !lines.length || suspect,
      hasNote: marked.size > 0
    };
  }
  function choose(first, second) {
    const a = inspect(first),
      b = inspect(second);
    // Prefer readable multipliers. A missing mark in the other pass cannot veto one.
    const score = (p) => p.records.filter((r) => r.marked && !r.issue).length;
    const preferB =
      score(b) !== score(a)
        ? score(b) > score(a)
        : b.records.some((r) => r.marked) || b.hasNote || b.records.length > a.records.length;
    const selected = preferB ? b : a;
    const threadSource = b.threading ? b : a;
    return {
      ...selected,
      page: b.page || a.page,
      threading: threadSource.threading,
      repeats: b.repeats.length ? b.repeats : a.repeats,
      unclear: threadSource.unclear
    };
  }
  function merge(pages, title, source) {
    if (pages.reduce((n, p) => n + p.records.length, 0) > MAX_ROWS)
      throw Error('原始緯數超過 ' + MAX_ROWS + '，未套用。');
    const summary = [],
      details = [],
      rows = [];
    const threading = pages
      .map((p) => p.threading)
      .filter(Boolean)
      .join('.');
    const threads = threading ? threading.split('.') : [],
      max = threads.reduce((m, s) => Math.max(m, +s), 0);
    let skipped = 0;
    const groups = pages.map((p, i) => {
      skipped += p.skipped;
      const excluded = p.excluded.slice();
      const records = p.records.filter((r) => {
        // Do not constrain ordinary dotted rows by possibly incomplete threading.
        if (
          /^\d+\s+\d+$/.test(r.text) &&
          (r.isolated || (max && r.text.split(/\s+/).some((v) => +v > max)))
        ) {
          skipped++;
          flagNumeric(excluded, r.col, r.row, r.text);
          return false;
        }
        return true;
      });
      if (!records.length)
        throw Error(
          '第 ' +
            (i + 1) +
            ' 頁未找到可辨識的紋版數字列。' +
            (p.missingLayout ? '缺少字詞座標。' : '')
        );
      return { records, excluded };
    });
    const original = groups.reduce((n, g) => n + g.records.length, 0);

    let remaining = MAX_ROWS - original;
    for (const [index, p] of pages.entries()) {
      const label = '第 ' + (index + 1) + ' 頁';
      if (p.page && (p.page[0] !== index + 1 || p.page[1] !== pages.length))
        details.push(label + '讀到頁碼 ' + p.page.join('/') + '，請確認頁序或缺頁。');
      details.push(...p.warnings.map((w) => label + w));
      for (const { col, row, text } of groups[index].excluded.sort(
        (a, b) => a.col - b.col || a.row - b.row
      )) {
        const side = p.doubleColumn ? (col ? '右欄' : '左欄') : '單欄';
        details.push(label + side + '第 ' + row + ' 行『' + text + '』未收入');
      }
      const counts = new Map();
      for (const r of groups[index].records) {
        let n = r.n;
        if (r.issue) details.push(label + r.where + '「' + r.text + '」' + r.issue + '。');
        if (n - 1 > remaining) {
          details.push(
            label + r.where + '「' + r.text + '」展開將超過 ' + MAX_ROWS + ' 緯，保留一緯。'
          );
          n = 1;
        }
        remaining -= n - 1;
        counts.set(r.label, (counts.get(r.label) || 0) + n);
        const row = parse(r.line)[0];
        for (let j = 0; j < n; j++) rows.push(row.slice());
      }
      summary.push(label + ' ' + [...counts.values()].join('＋'));
    }
    const repeats = pages.flatMap((p) => p.repeats),
      unclear = pages.flatMap((p) => p.unclear);
    const info = [
      '已辨識 ' +
        rows.length +
        ' 緯' +
        (original !== rows.length ? '（展開前 ' + original + ' 緯）' : '') +
        '，' +
        summary.join('、')
    ];
    let note = threads.length ? '穿紗 ' + threads.length + ' 條已填入' : '穿紗未填入';
    if (repeats.length) {
      note += '，偵測到 ' + repeats.join(' ') + ' 未展開，請自行補充';
      details.push('穿紗 ' + repeats.join(' ') + ' 的括線範圍不明，請對照原圖補上重複段。');
    } else if (threads.length) {
      note += '，括線倍數不會自動展開，請對照原圖';
    }
    if (unclear.length) {
      note += '，最後一行請自行確認';
      details.push('穿紗「' + unclear.join('、') + '」無法分離數字與說明，未填入這一行。');
    }
    if (pages.some((p) => p.missingLayout)) {
      note += '，缺少字詞座標或欄界不明';
      details.push('無法確認穿紗範圍，請核對分欄與穿紗。');
    }
    info.push(note);
    if (skipped) info.push('已略過 ' + skipped + ' 行非紋版內容');
    return {
      title,
      source,
      rows,
      weave: formatRows(rows),
      threading,
      notice: { info, details },
      warnings: [...info, ...details]
    };
  }
  root.Weave.ocrLayout = Object.freeze({ choose, merge, MAX_ROWS, MAX_REPEAT });
})(globalThis);
