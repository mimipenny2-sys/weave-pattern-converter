/* Offline Word 97–2003 reader. No DOM or application state. */
(function (root) {
  'use strict';
  const { normalize, normalizeBreaks, parse, parseThread, formatPattern } = root.Weave.core;
  const fallback = '無法解析 Word 結構，已用舊方式讀取，請逐項核對';
  function check(ok) {
    if (!ok) throw Error('無效的 Word 結構');
  }
  function slice(b, start, size) {
    check(start >= 0 && size >= 0 && start + size <= b.length);
    return b.subarray(start, start + size);
  }
  function u16(b, i) {
    return b[i] | (b[i + 1] << 8);
  }
  function u32(b, i) {
    check(i >= 0 && i + 4 <= b.length);
    return (u16(b, i) | (u16(b, i + 2) << 16)) >>> 0;
  }
  const unicode = new TextDecoder('utf-16le');
  function compound(bytes) {
    const b = new Uint8Array(bytes),
      end = 0xfffffffe,
      free = 0xffffffff;
    check([208, 207, 17, 224, 161, 177, 26, 225].every((v, i) => b[i] === v));
    const size = 2 ** u16(b, 30),
      count = Math.floor(b.length / size) - 1;
    check([512, 4096].includes(size) && u16(b, 32) === 6 && u16(b, 28) === 65534);
    const sector = (id) => slice(b, (id + 1) * size, size);
    const fat = [],
      seen = new Set();
    function collect(block, offset) {
      for (let i = offset; i < block.length - 4 * (offset === 0); i += 4) {
        const id = u32(block, i);
        if (id !== free) {
          check(!seen.has(id));
          seen.add(id);
          fat.push(sector(id));
        }
      }
    }
    collect(slice(b, 0, 512), 76);
    let next = u32(b, 68);
    for (let i = 0; i < u32(b, 72); i++) {
      check(!seen.has(next));
      seen.add(next);
      const block = sector(next);
      collect(block, 0);
      next = u32(block, size - 4);
    }
    check(fat.length === u32(b, 44));
    function chain(id, length, mini = false) {
      const blocks = [],
        used = new Set(),
        step = mini ? 64 : size;
      while (id !== end) {
        check(!used.has(id) && blocks.length < count * (size / step));
        used.add(id);
        blocks.push(mini ? slice(pool, id * 64, 64) : sector(id));
        const table = mini ? miniFat : fat[Math.floor((id * 4) / size)];
        check(table);
        id = u32(table, mini ? id * 4 : (id * 4) % size);
      }
      const total = blocks.length * step;
      check(length === undefined || length <= total);
      const result = new Uint8Array(total);
      blocks.forEach((block, i) => result.set(block, i * step));
      return result.subarray(0, length);
    }
    const dir = chain(u32(b, 48)),
      entries = new Map();
    for (let i = 0; i + 128 <= dir.length; i += 128) {
      if (dir[i + 66] !== 2) continue;
      const len = u16(dir, i + 64);
      check(len >= 2 && len <= 64);
      entries.set(unicode.decode(slice(dir, i, len - 2)), i);
    }
    let pool, miniFat;
    return (name) => {
      const i = entries.get(name);
      check(i !== undefined);
      const length = u32(dir, i + 120),
        mini = length < u32(b, 56);
      if (mini && !pool) {
        pool = chain(u32(dir, 116), u32(dir, 120));
        miniFat = chain(u32(b, 60), u32(b, 64) * size);
      }
      return chain(u32(dir, i + 116), length, mini);
    };
  }
  function body(bytes) {
    const stream = compound(bytes),
      word = stream('WordDocument'),
      flags = u16(word, 10);
    check(u16(word, 0) === 0xa5ec && u16(word, 2) >= 0xc1 && !(flags & 0x8100));
    const table = stream(flags & 512 ? '1Table' : '0Table');
    const longs = 34 + 2 * u16(word, 32),
      length = u32(word, longs + 14);
    const fields = longs + 2 + 4 * u16(word, longs);
    check(u16(word, fields) > 33 && length > 0);
    const pair = fields + 2 + 33 * 8,
      clx = slice(table, u32(word, pair), u32(word, pair + 4));
    let pos = 0;
    while (clx[pos] === 1) pos += 3 + u16(clx, pos + 1);
    check(clx[pos] === 2);
    const plc = slice(clx, pos + 5, u32(clx, pos + 1)),
      pieces = (plc.length - 4) / 12;
    check(Number.isInteger(pieces) && pieces > 0 && u32(plc, 0) === 0 && length <= word.length);
    const text = [],
      compressed = new TextDecoder('windows-1252');
    let cp = 0;
    for (let i = 0; i < pieces && cp < length; i++) {
      const limit = Math.min(length, u32(plc, 4 * i + 4)),
        fc = u32(plc, 4 * (pieces + 1) + 8 * i + 2);
      check(limit > cp);
      const single = !!(fc & 0x40000000),
        start = (fc & 0x3fffffff) / (single ? 2 : 1);
      check(Number.isInteger(start));
      text.push(
        (single ? compressed : unicode).decode(slice(word, start, (limit - cp) * (single ? 1 : 2)))
      );
      cp = limit;
    }
    check(cp === length);
    return text.join('');
  }

  const threadLine =
    /^(?:\d+(?:\s*[～~-]\s*\d+)?)(?:(?:\s*[.,，、;；／/]\s*|\s+)\d+(?:\s*[～~-]\s*\d+)?)*[.]?\s*(?:順穿)?$/;
  function validThread(value) {
    const lines = normalize(value).trim().split(/\r?\n/);
    return lines.every(
      (line) =>
        threadLine.test(line.trim()) &&
        [...line.matchAll(/(\d+)\s*[～~-]\s*(\d+)/g)].every((m) => Math.abs(+m[1] - m[2]) < 1000000)
    );
  }
  function countDifferences(weft, rows, warp, threads) {
    const differences = [];
    if (weft !== undefined && weft !== rows)
      differences.push('紋版（緯）：標示 ' + weft + '、讀到 ' + rows);
    if (warp !== undefined && warp !== threads)
      differences.push('穿紗（經）：標示 ' + warp + '、讀到 ' + threads);
    return differences;
  }
  function fallbackDifference(source, warning) {
    const marked = root.Weave.core.cycleOf(source);
    const rows = parse(source);
    if (marked && rows.length !== marked)
      return wordPattern('', rows, marked, { threading: '' }, warning ? [warning] : []);
  }
  function wordPattern(title, rows, marked, thread, warnings) {
    const cycle = marked ?? 0;
    const differences = countDifferences(marked, rows.length, thread.marked, thread.count);
    return {
      title,
      rows,
      cycle,
      threading: thread.threading,
      invalidThread: thread.invalidThread,
      weave: formatPattern(rows, cycle),
      differences,
      warnings: [...warnings, ...differences]
    };
  }
  function threading(before, warnings) {
    const edge = before.includes('左右布邊');
    if (edge) warnings.push('文件另有布邊穿紗');
    const headings = [...before.matchAll(/穿紗[ \t]*(?:[：:]|(?=\n|$))/g)];
    if (!headings.length) return { threading: '' };
    const last = headings.at(-1);
    const raw = before
      .slice(last.index + last[0].length)
      .split(/(?:緯排|經排|穿筘)\s*[：:]/)[0]
      .trim();
    if (raw.includes('左右布邊')) {
      warnings.push('未辨識到布身穿紗，請手動輸入。');
      return { threading: '', invalidThread: true };
    }
    const lines = [];
    let marked,
      invalid = false;
    for (let line of raw.split('\n')) {
      line = line
        .split('※')[0]
        .trim()
        .replace(/^[（(]需同經排對應[）)]/, '')
        .trim();
      if (!line || /^(?:[（(]|×\s*\d+)$/.test(line)) continue;
      const note = normalize(line).match(/[（(]?\s*共\s*(\d+)\s*[條根]\s*(?:一)?循環[）)]?/);
      if (note) {
        marked = +note[1];
        line = (line.slice(0, note.index) + line.slice(note.index + note[0].length)).trim();
      }
      if (!line) continue;
      if (!validThread(line)) invalid = true;
      lines.push(line);
    }
    if (invalid || !lines.length) {
      warnings.push('穿紗無法完整辨識，請修正後再產生：\n' + raw);
      return { threading: raw, invalidThread: true };
    }
    const seq = parseThread(lines.join('\n'));
    return { threading: seq.join('.'), marked, count: seq.length };
  }
  function patternRows(bodyText, warnings) {
    const rows = [];
    let page = false;
    for (const original of normalizeBreaks(bodyText).split('\n')) {
      const line = original.trim();
      if (!line) continue;
      if (page && /^.+\s+\d+\s*\/\s*\d+$/.test(line)) {
        page = false;
        continue;
      }
      page = line === '接下頁';
      if (page || /^(?:接右列|[（(]|[（(]需同緯排對應[）)])$/.test(line)) continue;
      const parsed = line.includes('紋版')
        ? []
        : parse(line.replace(/\s*[➔(（]\s*雙緯入\s*[）)]?$/, ''));
      if (parsed.length) rows.push(...parsed);
      else warnings.push('未辨識紋版行：' + line);
    }
    return rows;
  }
  const cycleMark = /共\s*([0-9０-９]+)\s*緯\s*(?:一)?循環/;
  function sections(value, titleOf) {
    const text = value.replace(/\x08/g, '').split('\f').map(normalizeBreaks).join('\f'),
      out = [];
    const headers = [...text.matchAll(/紋版[ \t]*[：:]/g)];
    let start = 0;
    for (const [index, header] of headers.entries()) {
      const before = text.slice(start, header.index),
        warnings = [];
      const bodyStart = header.index + header[0].length;
      // A later pattern's cycle and threading always belong to that later pattern.
      const next = headers[index + 1]?.index ?? text.length;
      const region = text.slice(bodyStart, next);
      const metadata = region.search(/(?:^|[\n\f])[ \t]*(?:經排|穿紗|緯排)[ \t]*[：:]/);
      const segment = metadata < 0 ? region : region.slice(0, metadata);
      const mark = cycleMark.exec(segment);
      let end = mark?.index ?? segment.length;
      if (!mark && index + 1 < headers.length) {
        // A page break followed by a title may introduce the next document.
        const title = /\f[ \t]*[^\d\s][^\n\f]*\s*$/.exec(segment);
        if (title) end = title.index;
      }
      start = bodyStart + end + (mark?.[0].length || 0);
      const title = titleOf(before.split(/(?:經排|穿紗|緯排)\s*[：:]/)[0], '紋版 ' + (index + 1));
      const thread = threading(before, warnings);
      const rows = patternRows(segment.slice(0, end), warnings);
      out.push(wordPattern(title, rows, mark ? +normalize(mark[1]) : undefined, thread, warnings));
    }
    return out;
  }
  function legacy(bytes, titleOf, dedupe, doc = false) {
    const out = [];
    for (const enc of ['utf-16le', 'big5', 'utf-8']) {
      let text;
      try {
        text = normalizeBreaks(new TextDecoder(enc).decode(bytes));
      } catch {
        continue;
      }
      // Retain the old encoding scan, but apply the same safeguards to recovered DOC sections.
      if (doc) {
        for (const p of sections(text, titleOf)) out.push(p);
        continue;
      }
      for (const m of text.matchAll(/紋版\s*[：:]([\s\S]*?)共\s*(\d+)\s*緯\s*(?:一)?循環/g)) {
        const rows = parse(m[1]),
          cycle = +m[2];
        if (!rows.length) continue;
        const before = text.slice(0, m.index),
          tm = before.lastIndexOf('穿紗');
        const last = [...before.matchAll(/共\s*\d+\s*緯\s*(?:一)?循環/g)].at(-1);
        const blockStart = last ? last.index + last[0].length : Math.max(0, before.length - 1500);
        const first = before.slice(blockStart).search(/(?:經排|穿紗|緯排|紋版)\s*[：:]/);
        const title = titleOf(
          before.slice(blockStart, first < 0 ? before.length : blockStart + first),
          '紋版 ' + (out.length + 1)
        );
        const threadText =
          tm < 0
            ? ''
            : before
                .slice(tm + 2)
                .replace(/^\s*[：:]\s*/, '')
                .split(/\n\s*\n|紋版\s*[：:]|緯排\s*[：:]/)[0];
        out.push({
          title,
          rows,
          cycle,
          threading: parseThread(threadText).join('.'),
          weave: formatPattern(rows, cycle)
        });
      }
    }
    return dedupe(out);
  }
  function extractWord(bytes, { doc, titleOf, dedupe }) {
    if (!doc) return { patterns: legacy(bytes, titleOf, dedupe) };
    let text;
    try {
      text = body(bytes);
    } catch {
      const patterns = legacy(bytes, titleOf, dedupe, true);
      // Some old .doc exports are plain text with no 紋版 heading.
      if (!patterns.length) {
        for (const encoding of ['utf-8', 'utf-16le', 'big5']) {
          let raw;
          try {
            raw = new TextDecoder(encoding, { fatal: true }).decode(bytes);
          } catch {
            continue;
          }
          if (/[\x00-\x07]/.test(raw) || !/雙緯入/.test(raw)) continue;
          patterns.push(...sections('紋版：\n' + raw, titleOf));
          break;
        }
      }
      for (const pattern of patterns) pattern.warnings.unshift(fallback);
      return { patterns, warning: fallback };
    }
    const patterns = sections(text, titleOf);
    if (!patterns.length) {
      // Unlabelled DOC input must still use the main story, never numeric bytes from other streams.
      const warnings = [],
        story = normalizeBreaks(text.replace(/\x08/g, ''));
      const mark = cycleMark.exec(story);
      const rows = patternRows(story.slice(0, mark?.index), warnings);
      const thread = threading(normalizeBreaks(text).split(/紋版\s*[：:]/)[0], warnings);
      patterns.push(
        wordPattern('', rows, mark ? +normalize(mark[1]) : undefined, thread, warnings)
      );
    }
    return { patterns };
  }
  function message(pattern, warning) {
    const notes = pattern?.warnings ?? (warning ? [warning] : []);
    return ['文件讀取完成。', ...notes].join('\n');
  }
  root.Weave.word = Object.freeze({ extractWord, validThread, message, fallbackDifference });
})(globalThis);
