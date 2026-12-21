/* Data-only functions. No DOM, dialogs, or mutable application state. */
(function (root) {
  'use strict';

  const normalize = (text) =>
    String(text).replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
  const normalizeBreaks = (text) =>
    String(text)
      .replace(/\r\n?/g, '\n')
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '\n');
  const separators = /[.,，、;；／/]+/g;
  const matrix = (height, width) => Array.from({ length: height }, () => new Uint8Array(width));
  const clone = (data) => data.map((row) => new Uint8Array(row));
  const frame = () => new Promise((resolve) => setTimeout(resolve, 0));

  function cycleOf(text) {
    const value = normalize(text);
    const match =
      value.match(/共\s*(\d+)\s*緯\s*(?:一)?循環/) || value.match(/(\d+)\s*緯\s*(?:一)?循環/);
    return match ? Number(match[1]) : 0;
  }

  function patternSection(text) {
    const start = text.search(/紋版\s*[：:]/);
    if (start < 0) return text;
    const after = text.slice(start).replace(/^.*?紋版\s*[：:]\s*/s, '');
    const end = after.search(/共\s*\d+\s*緯\s*(?:一)?循環/);
    return end < 0 ? after : after.slice(0, end);
  }

  function parse(text) {
    const rows = [];
    for (const line of normalizeBreaks(patternSection(normalize(text))).split('\n')) {
      const clean = line
        .trim()
        .replace(/\s*([.,，、;；／/])\s*/g, '$1')
        .replace(separators, '.')
        .replace(/^\.+|\.+$/g, '');
      if (!clean) continue;
      if (/^(?:0|空白)$/.test(clean)) rows.push([]);
      else if (/^\d+(?:\.\d+)*$/.test(clean)) rows.push(clean.split('.').map(Number));
    }
    return rows;
  }

  function parseThread(text) {
    const value = normalize(text).replace(/(\d+)\s*[～~-]\s*(\d+)/g, (_, a, b) => {
      a = Number(a);
      b = Number(b);
      const step = a <= b ? 1 : -1;
      return Array.from({ length: Math.abs(b - a) + 1 }, (_, i) => a + i * step).join('.');
    });
    return [...value.matchAll(/\d+/g)].map((match) => Number(match[0]));
  }

  // Binary .doc files without recognizable sections contain incidental digits.
  // Keep the old conservative scan for that fallback, then emit clean rows.
  function parseDocumentFallback(text) {
    return patternSection(normalize(text))
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map((line) => {
        const value = line.trim();
        if (!value) return null;
        if (/^(?:0|空白)$/.test(value)) return [];
        if (!/^\d+(?:\s*[.,，、;；／/]\s*\d+)*\.?$/.test(value)) return null;
        return [...value.matchAll(/\d+/g)].map((match) => Number(match[0]));
      })
      .filter((row) => row !== null);
  }

  const formatRows = (rows) => rows.map((row) => (row.length ? row.join('.') : '0')).join('\n');
  const formatPattern = (rows, cycle = 0) =>
    `${formatRows(rows)}${cycle ? `\n\n共${cycle}緯一循環` : ''}`;
  const canonicalRows = (rows) => rows.map((row) => [...new Set(row)].sort((a, b) => a - b));

  // Preserve the original width only for semantically unchanged current input.
  // Callers may also supply a width when reconstructing an existing model.
  function prepareInput(input, { shaftCount = 0 } = {}) {
    const rows = parse(input.source);
    if (!rows.length) throw new Error('找不到紋版數字；請確認每一緯的數字各自放在一行。');
    const sequence = parseThread(input.threading);
    let n = shaftCount;
    for (const row of rows) for (const mark of row) n = Math.max(n, mark);
    for (const shaft of sequence) n = Math.max(n, shaft);
    if (!Number.isSafeInteger(n) || n < 1) throw new Error('紋版不可全部為空白且未指定穿紗。');
    const thread = sequence.length ? sequence : Array.from({ length: n }, (_, i) => i + 1);
    for (const row of rows)
      for (const mark of row) {
        if (!Number.isSafeInteger(mark) || mark < 1 || mark > n)
          throw new Error(`格號必須介於 1 到 ${n}。`);
      }
    for (const shaft of thread) {
      if (!Number.isSafeInteger(shaft) || shaft < 1 || shaft > n)
        throw new Error(`穿紗數字必須介於 1 到 ${n}。`);
    }
    return { rows, n, thread, title: input.title || '', cycle: cycleOf(input.source) };
  }

  function matchesModel(input, model) {
    if (!model) return false;
    try {
      const parsed = prepareInput(input, { shaftCount: model.n });
      return (
        parsed.n === model.n &&
        parsed.cycle === model.cycle &&
        JSON.stringify(parsed.thread) === JSON.stringify(model.thread) &&
        JSON.stringify(canonicalRows(parsed.rows)) === JSON.stringify(canonicalRows(model.rows))
      );
    } catch (_) {
      return false;
    }
  }

  function checkCancelled(signal) {
    if (signal?.aborted) {
      const error = new Error('已取消建立紋版。');
      error.name = 'AbortError';
      throw error;
    }
  }

  async function buildModel(prepared, { signal, onProgress } = {}) {
    const { rows, n, thread, title, cycle } = prepared;
    checkCancelled(signal);
    const shaftMatrix = matrix(rows.length, n),
      actualMatrix = matrix(rows.length, thread.length);
    for (let r = 0; r < rows.length; r++) {
      for (const mark of rows[r]) shaftMatrix[r][mark - 1] = 1;
      for (let c = 0; c < thread.length; c++) actualMatrix[r][c] = shaftMatrix[r][thread[c] - 1];
      if (r % 32 === 0 || r === rows.length - 1) {
        onProgress?.(Math.round(((r + 1) / rows.length) * 100));
        await frame();
        checkCancelled(signal);
      }
    }
    return {
      rows: rows.map((row) => [...row]),
      n,
      thread: [...thread],
      shaftMatrix,
      actualMatrix,
      title,
      cycle
    };
  }

  async function flipModel(model, { signal, onProgress } = {}) {
    checkCancelled(signal);
    const height = model.rows.length;
    const shaftMatrix = matrix(height, model.n),
      actualMatrix = matrix(height, model.thread.length),
      rows = [];
    for (let r = 0; r < height; r++) {
      const sourceRow = height - 1 - r,
        marks = [];
      for (let c = 0; c < model.n; c++) {
        shaftMatrix[r][c] = model.shaftMatrix[sourceRow][c] ? 0 : 1;
        if (shaftMatrix[r][c]) marks.push(c + 1);
      }
      for (let c = 0; c < model.thread.length; c++)
        actualMatrix[r][c] = shaftMatrix[r][model.thread[c] - 1];
      rows.push(marks);
      if (r % 32 === 0 || r === height - 1) {
        onProgress?.(Math.round(((r + 1) / height) * 100));
        await frame();
        checkCancelled(signal);
      }
    }
    return {
      rows,
      n: model.n,
      thread: [...model.thread],
      shaftMatrix,
      actualMatrix,
      title: model.title,
      cycle: model.cycle
    };
  }

  function countMarks(data) {
    let count = 0;
    for (const row of data) for (const value of row) count += value;
    return count;
  }

  async function reorderModel(model, order, { signal, onProgress } = {}) {
    checkCancelled(signal);
    if (
      !Array.isArray(order) ||
      order.length !== model.n ||
      new Set(order).size !== model.n ||
      order.some((n) => !Number.isInteger(n) || n < 1 || n > model.n)
    ) {
      throw new Error('軸順序必須完整包含每個軸一次。');
    }
    const inverse = Array(model.n + 1);
    order.forEach((old, i) => (inverse[old] = i + 1));
    const rows = [];
    for (let r = 0; r < model.shaftMatrix.length; r++) {
      const marks = [];
      order.forEach((old, i) => {
        if (model.shaftMatrix[r][old - 1]) marks.push(i + 1);
      });
      rows.push(marks);
      if (r % 32 === 0) {
        await frame();
        checkCancelled(signal);
      }
    }
    return buildModel(
      {
        rows,
        n: model.n,
        thread: model.thread.map((old) => inverse[old]),
        title: model.title,
        cycle: model.cycle
      },
      { signal, onProgress }
    );
  }

  // Exact column signatures, packed into 16-bit words to bound temporary storage.
  // Formal generation keeps its existing blank-column group. Inspection omits it.
  function* patternColumnGroups(data, skipBlank) {
    const height = data.length,
      width = data[0].length;
    const thread = new Uint32Array(width),
      representatives = [],
      ids = new Map();
    let work = 0;
    for (let c = 0; c < width; c++) {
      const words = [];
      let bits = 0,
        active = false;
      for (let r = 0; r < height; r++) {
        if (data[r][c]) {
          bits |= 1 << r % 16;
          active = true;
        }
        if (r % 16 === 15 || r === height - 1) {
          words.push(String.fromCharCode(bits));
          bits = 0;
        }
        if (++work >= 32768) {
          work = 0;
          yield;
        }
      }
      if (active || !skipBlank) {
        const signature = words.join('');
        if (!ids.has(signature)) {
          ids.set(signature, ids.size + 1);
          representatives.push(c);
        }
        thread[c] = ids.get(signature);
      }
    }
    return { thread, representatives };
  }

  function groupPatternColumns(data) {
    const grouping = patternColumnGroups(data, false);
    let step;
    do {
      step = grouping.next();
    } while (!step.done);
    return step.value;
  }

  async function analyzePattern(data, { signal, onProgress } = {}) {
    const height = data?.length,
      width = data?.[0]?.length;
    if (
      !Number.isSafeInteger(height) ||
      !Number.isSafeInteger(width) ||
      height < 1 ||
      width < 1 ||
      height * width > 4000000
    ) {
      throw Error('檢查花穿需有完整草稿，最多支援 4,000,000 格。');
    }
    checkCancelled(signal);
    for (let r = 0; r < height; r++) {
      if (data[r].length !== width || data[r].some((v) => v !== 0 && v !== 1)) {
        throw Error('草稿組織資料無效，無法檢查花穿。');
      }
      if (r && r % 16384 === 0) {
        await frame();
        checkCancelled(signal);
      }
    }
    const grouping = patternColumnGroups(data, true);
    let step,
      blocks = 0;
    do {
      checkCancelled(signal);
      step = grouping.next();
      if (!step.done) {
        onProgress?.(Math.min(90, Math.floor(((++blocks * 32768) / (width * height)) * 90)));
        await frame();
      }
    } while (!step.done);
    const { thread, representatives } = step.value;
    const n = representatives.length;
    const indexing = indexThread(thread, n);
    let indexed = indexing.next();
    while (!indexed.done) {
      await frame();
      checkCancelled(signal);
      indexed = indexing.next();
    }
    const { offsets, positions } = indexed.value;
    checkCancelled(signal);
    onProgress?.(100);
    return { width, height, n, thread, offsets, positions };
  }

  function* indexThread(thread, n) {
    // Compressed Shaft -> column positions, without a DOM node or array per warp.
    const offsets = new Uint32Array(n + 1);
    for (const shaft of thread) if (shaft) offsets[shaft]++;
    for (let i = 1; i <= n; i++) offsets[i] += offsets[i - 1];
    const positions = new Uint32Array(offsets[n]),
      next = offsets.slice(0, n);
    for (let c = 0; c < thread.length; c++) {
      const shaft = thread[c];
      if (shaft) positions[next[shaft - 1]++] = c;
      if (c && c % 32768 === 0) yield;
    }
    return { n, offsets, positions };
  }

  function shaftUsage(thread, n) {
    const index = indexThread(thread, n);
    let step = index.next();
    while (!step.done) step = index.next();
    return step.value;
  }

  // Count every actual weft row in each shaft column, independent of threading/cycle.
  function countShaftMarks(model) {
    const counts = Array(model.n).fill(0);
    for (const row of model.shaftMatrix) {
      for (let c = 0; c < model.n; c++) if (row[c]) counts[c]++;
    }
    return counts;
  }

  root.Weave = root.Weave || {};
  root.Weave.core = Object.freeze({
    normalize,
    normalizeBreaks,
    cycleOf,
    patternSection,
    parse,
    parseThread,
    parseDocumentFallback,
    formatRows,
    formatPattern,
    matrix,
    clone,
    frame,
    prepareInput,
    matchesModel,
    buildModel,
    flipModel,
    reorderModel,
    countMarks,
    countShaftMarks,
    shaftUsage,
    groupPatternColumns,
    analyzePattern
  });
})(globalThis);
