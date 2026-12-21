/* Versioned project snapshots for export and future loading. */
(function (root) {
  'use strict';

  const FORMAT = 'weave-project';
  const VERSION = 1;
  const DEFAULT_NAME = '未命名專案';
  const DEFAULT_DRAWING_SETTINGS = {
    threadMode: 'straight',
    tool: 'toggle',
    inspection: false,
    markColor: '#ffff00',
    marksVisible: true,
    canvasLocked: false
  };

  function requireField(valid, label) {
    if (!valid) throw Error(label + '格式錯誤。');
  }
  const record = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
  const text = (value) => typeof value === 'string';
  const integer = (value, min, max = Number.MAX_SAFE_INTEGER) =>
    Number.isSafeInteger(value) && value >= min && value <= max;
  const color = (value) => text(value) && /^#[0-9a-f]{6}$/i.test(value);
  const code = (value) => text(value) && value.length > 0 && value === value.trim();
  const numericText = (value) =>
    text(value) &&
    (value === '' ||
      (/^-?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value) && Number.isFinite(Number(value))));

  function validateInput(input, label) {
    requireField(
      record(input) && text(input.source) && text(input.threading) && text(input.title),
      label
    );
  }

  function validateFormal(formal) {
    if (formal === null) return null;
    requireField(
      record(formal) &&
        integer(formal.width, 1) &&
        integer(formal.height, 1) &&
        integer(formal.shaftCount, 1),
      '正式紋版尺寸'
    );
    const { width, height, shaftCount, rows, thread, title = '', cycle = 0 } = formal;
    requireField(text(title) && integer(cycle, 0), '正式紋版標題或循環');
    requireField(Array.isArray(thread) && thread.length === width, '正式穿紗長度');
    for (const shaft of thread) requireField(integer(shaft, 1, shaftCount), '正式穿紗軸號');
    requireField(Array.isArray(rows) && rows.length === height, '正式組織列數');
    for (const row of rows) {
      requireField(Array.isArray(row), '正式組織列');
      for (const shaft of row) requireField(integer(shaft, 1, shaftCount), '正式組織軸號');
    }
    const input = formal.input ?? {
      source: root.Weave.core.formatPattern(rows, cycle),
      threading: thread.join('.'),
      title
    };
    validateInput(input, '正式提交文字');
    return { ...formal, title, cycle, input };
  }

  function validateDrawing(drawing) {
    requireField(record(drawing), '繪製區');
    const { width, height, rows, marks = [] } = drawing;
    if (rows === null) {
      requireField(width === 0 && height === 0, '空白草稿尺寸');
    } else {
      requireField(
        integer(width, 1) && integer(height, 1) && Number.isSafeInteger(width * height),
        '草稿尺寸'
      );
      requireField(Array.isArray(rows) && rows.length === height, '草稿列數');
      for (const row of rows)
        requireField(text(row) && row.length === width && !/[^01]/.test(row), '草稿組織格');
    }
    requireField(Array.isArray(marks), '提醒標記');
    const marked = new Set();
    for (const mark of marks) {
      requireField(
        record(mark) &&
          integer(mark.row, 0, height - 1) &&
          integer(mark.column, 0, width - 1) &&
          color(mark.color),
        '提醒標記位置或顏色'
      );
      const key = mark.row + ':' + mark.column;
      requireField(!marked.has(key), '提醒標記重複位置');
      marked.add(key);
    }
    const sizeInput = drawing.sizeInput ?? {
      warp: String(width || 12),
      weft: String(height || 12)
    };
    requireField(
      record(sizeInput) && numericText(sizeInput.warp) && numericText(sizeInput.weft),
      '待套用畫布尺寸'
    );
    requireField(drawing.settings === undefined || record(drawing.settings), '繪製設定');
    const settings = { ...DEFAULT_DRAWING_SETTINGS, ...drawing.settings };
    requireField(
      ['straight', 'pattern'].includes(settings.threadMode) &&
        ['toggle', 'paint', 'erase'].includes(settings.tool),
      '穿紗或繪製模式'
    );
    requireField(
      typeof settings.inspection === 'boolean' &&
        typeof settings.marksVisible === 'boolean' &&
        color(settings.markColor),
      '標記或檢查設定'
    );
    requireField(typeof settings.canvasLocked === 'boolean', '畫布鎖定狀態');
    return { ...drawing, marks, sizeInput, settings };
  }

  function arrangementData(data) {
    // Preserve editor values and their types. Field order in an input JSON is immaterial.
    return {
      schemaVersion: data.schemaVersion,
      cells: data.cells.map(({ id, yarnCode, count, groupId }) => ({
        id,
        yarnCode,
        count,
        groupId
      })),
      groups: data.groups.map(({ id, repeat }) => ({ id, repeat }))
    };
  }

  function arrangementLength(data, draft) {
    const yarn = root.Weave.yarn;
    yarn.validateStructure(data);
    const quantity = (value) => integer(value, 1) || (draft && numericText(value));
    for (const cell of data.cells) {
      requireField(quantity(cell.count), '紗線條數');
      if (!draft) requireField(code(cell.yarnCode), '已套用紗種代號');
    }
    for (const group of data.groups) requireField(quantity(group.repeat), '局部循環次數');
    if (!draft) return yarn.validate(data);
    // Incomplete editor input is saved verbatim. A null length denotes an unfinished arrangement.
    try {
      return yarn.validate(data);
    } catch {
      return null;
    }
  }

  function validateYarn(direction, length, label) {
    requireField(record(direction), label);
    const { applied, draft, catalog, overrides, dirty } = direction;
    requireField(
      arrangementLength(applied, false) === applied.cycleLength,
      label + '已套用完整循環長度'
    );
    requireField(arrangementLength(draft, true) === draft.cycleLength, label + '草稿完整循環長度');
    const different =
      JSON.stringify(arrangementData(applied)) !== JSON.stringify(arrangementData(draft));
    requireField(dirty === different, label + '未套用狀態');

    requireField(Array.isArray(catalog), label + '色表');
    const entries = new Map();
    for (const item of catalog) {
      requireField(
        record(item) &&
          code(item.code) &&
          code(item.sourceCode) &&
          color(item.color) &&
          !entries.has(item.code),
        label + '紗種或顏色'
      );
      entries.set(item.code, item);
    }
    for (const item of catalog)
      requireField(
        entries.get(item.sourceCode)?.sourceCode === item.sourceCode,
        label + '衍生紗種來源'
      );
    for (const arrangement of [applied, draft]) {
      for (const cell of arrangement.cells) {
        const name = cell.yarnCode.trim();
        requireField(!name || entries.has(name), label + '排列紗種色表');
      }
    }
    requireField(Array.isArray(overrides), label + '單根修改');
    const positions = new Set();
    for (const item of overrides) {
      requireField(
        record(item) &&
          integer(item.index, 0, length - 1) &&
          entries.has(item.code) &&
          !positions.has(item.index),
        label + '單根修改位置或代號'
      );
      positions.add(item.index);
    }
  }

  function validate(data) {
    requireField(record(data) && data.format === FORMAT, '專案識別');
    requireField(data.schemaVersion === VERSION, '專案版本');
    requireField(
      record(data.project) && text(data.project.name) && !!data.project.name.trim(),
      '專案名稱'
    );
    validateInput(data.inputs, '目前編輯文字');
    const formal = validateFormal(data.formal);
    const drawing = validateDrawing(data.drawing);
    requireField(record(data.yarn), '紗線資料');
    validateYarn(data.yarn.warp, drawing.width, '經排');
    validateYarn(data.yarn.weft, drawing.height, '緯排');
    return { ...data, formal, drawing };
  }

  function projectFilename(name) {
    const clean = name
      .replace(/[<>:"/\\|?*／＼\u0000-\u001f\u007f]/g, '_')
      .replace(/^[. ]+|[. ]+$/g, '');
    const encoder = new TextEncoder();
    let stem = '',
      bytes = 0;
    for (const char of clean) {
      bytes += encoder.encode(char).length;
      if (bytes > 240 || stem.length >= 240) break;
      stem += char;
    }
    stem = stem.replace(/[. ]+$/g, '') || DEFAULT_NAME;
    if (/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(stem)) stem = '_' + stem;
    return stem + '.json';
  }

  function emptyProject() {
    const direction = () => ({
      applied: root.Weave.yarn.empty(),
      draft: root.Weave.yarn.empty(),
      catalog: new Map(),
      overrides: new Map(),
      length: 0
    });
    return {
      name: DEFAULT_NAME,
      inputs: { source: '', threading: '', title: '' },
      model: null,
      formalInput: null,
      drawing: {
        width: 0,
        height: 0,
        matrix: null,
        marks: new Map(),
        sizeInput: { warp: '12', weft: '12' },
        settings: { ...DEFAULT_DRAWING_SETTINGS }
      },
      yarn: { warp: direction(), weft: direction() }
    };
  }

  function formalData(current, formalInput) {
    if (!current) return null;
    return {
      width: current.thread.length,
      height: current.rows.length,
      shaftCount: current.n,
      title: current.title,
      cycle: current.cycle,
      rows: current.rows,
      thread: current.thread,
      input: formalInput
    };
  }

  // IDs describe group membership within one arrangement and have no content of their own.
  function comparableArrangement({ cells, groups }) {
    const repeats = new Map(groups.map(({ id, repeat }) => [id, repeat]));
    return cells.map(({ yarnCode, count, groupId }, index) => [
      yarnCode,
      count,
      groupId === null
        ? null
        : cells[index - 1]?.groupId === groupId
          ? false
          : [repeats.get(groupId)]
    ]);
  }

  function contentKey(part, data) {
    if (part === 'yarn') {
      data = ['warp', 'weft'].map((axis) => {
        const { applied, draft, catalog, overrides } = data[axis];
        return [
          comparableArrangement(applied),
          comparableArrangement(draft),
          catalog,
          [...overrides].sort((a, b) => a.index - b.index)
        ];
      });
    } else if (part === 'drawing') {
      data = {
        ...data,
        marks: [...data.marks].sort((a, b) => a.row - b.row || a.column - b.column)
      };
    }
    return JSON.stringify(data);
  }

  function serialize({ name = DEFAULT_NAME, inputs, current, formalInput, drawing, yarn }) {
    const formal = formalData(current, formalInput);
    const directions = {};
    for (const axis of ['warp', 'weft']) {
      const { applied, draft, catalog, overrides } = yarn[axis];
      const appliedData = arrangementData(applied),
        draftData = arrangementData(draft);
      directions[axis] = {
        applied: { ...appliedData, cycleLength: arrangementLength(appliedData, false) },
        draft: { ...draftData, cycleLength: arrangementLength(draftData, true) },
        dirty: JSON.stringify(appliedData) !== JSON.stringify(draftData),
        catalog,
        overrides
      };
    }
    const data = validateLoadableProject({
      format: FORMAT,
      schemaVersion: VERSION,
      project: { name },
      inputs,
      formal,
      drawing,
      yarn: directions
    });
    const json = JSON.stringify(data, null, 2) + '\n';
    checkFileSize(new TextEncoder().encode(json).byteLength);
    checkJsonBudget(json);
    return { filename: projectFilename(data.project.name), json };
  }

  // Apply the same cell and editor limits used by canvas resizing and yarn analysis.
  const MAX_FILE_BYTES = 64 * 1024 * 1024;
  const MAX_CELLS = 4000000;
  const MAX_ROWS = 1048576;
  const MAX_EDITOR_CELLS = 20000;

  function checkJsonBudget(source) {
    let quoted = false,
      escaped = false,
      depth = 0,
      containers = 0,
      separators = 0;
    for (let i = 0; i < source.length; i++) {
      const ch = source[i];
      if (quoted) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') quoted = false;
      } else if (ch === '"') {
        quoted = true;
      } else if (ch === '{' || ch === '[') {
        depth++;
        if (depth > 16) throw Error('專案資料巢狀深度超過上限。');
        if (++containers > 1500000) throw Error('專案資料物件及陣列數量超過上限。');
      } else if (ch === '}' || ch === ']') {
        depth--;
      } else if (ch === ',' && ++separators > 8000000) {
        throw Error('專案資料項目數量超過上限。');
      }
    }
  }

  function inspectJson(value) {
    if (!value || typeof value !== 'object') return;
    for (const key in value) {
      if (!Object.hasOwn(value, key)) continue;
      requireField(
        key !== '__proto__' && key !== 'constructor' && key !== 'prototype',
        '專案物件鍵'
      );
      inspectJson(value[key]);
    }
  }

  function checkLoadLimits(data) {
    const { formal, drawing, yarn } = data;
    if (
      formal &&
      (formal.height > MAX_ROWS ||
        formal.width * formal.height > MAX_CELLS ||
        formal.shaftCount * formal.height > MAX_CELLS)
    ) {
      throw Error('正式紋版超過可讀取的尺寸上限。');
    }
    if (drawing && (drawing.height > MAX_ROWS || drawing.width * drawing.height > MAX_CELLS)) {
      throw Error('繪製草稿超過 4,000,000 格或列數上限。');
    }
    for (const axis of ['warp', 'weft']) {
      for (const kind of ['applied', 'draft']) {
        const arrangement = yarn?.[axis]?.[kind];
        if (
          arrangement?.cells?.length > MAX_EDITOR_CELLS ||
          arrangement?.groups?.length > MAX_EDITOR_CELLS
        ) {
          throw Error('紗線排列超過 20,000 格或群組上限。');
        }
      }
    }
  }

  function checkFileSize(bytes) {
    if (bytes > MAX_FILE_BYTES) throw Error('專案檔超過 64 MiB。');
  }

  function validateLoadableProject(data) {
    inspectJson(data);
    checkLoadLimits(data);
    return validate(data);
  }

  async function prepareOpen(file) {
    if (!/\.json$/i.test(file.name)) throw Error('請選擇 .json 專案檔。');
    checkFileSize(file.size);
    let source;
    try {
      source = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    } catch {
      throw Error('無法讀取專案檔案，請確認是 UTF-8。');
    }
    checkJsonBudget(source);
    let data;
    try {
      data = JSON.parse(source);
    } catch {
      throw Error('無法解析專案檔案，請確認是有效的 UTF-8 JSON。');
    }
    requireField(record(data) && data.format === FORMAT, '專案識別');
    if (data.schemaVersion !== VERSION) throw Error('不支援此專案格式版本。');
    const { project, inputs, formal, drawing, yarn } = validateLoadableProject(data);
    const model = formal
      ? await root.Weave.core.buildModel({
          n: formal.shaftCount,
          rows: formal.rows,
          thread: formal.thread,
          title: formal.title,
          cycle: formal.cycle
        })
      : null;
    const matrix =
      drawing.rows?.map((row) => {
        const result = new Uint8Array(row.length);
        for (let i = 0; i < row.length; i++) result[i] = row.charCodeAt(i) - 48;
        return result;
      }) ?? null;
    const directions = {};
    for (const axis of ['warp', 'weft']) {
      const { applied, draft, catalog, overrides } = yarn[axis];
      directions[axis] = {
        applied: arrangementData(applied),
        draft: arrangementData(draft),
        catalog: new Map(
          catalog.map(({ code, sourceCode, color }) => [code, { code, sourceCode, color }])
        ),
        overrides: new Map(overrides.map(({ index, code }) => [index, code])),
        length: axis === 'warp' ? drawing.width : drawing.height
      };
    }
    return {
      name: project.name,
      inputs,
      model,
      formalInput: formal?.input ?? null,
      yarn: directions,
      drawing: {
        width: drawing.width,
        height: drawing.height,
        matrix,
        sizeInput: drawing.sizeInput,
        settings: drawing.settings,
        marks: new Map(drawing.marks.map(({ row, column, color }) => [row + ':' + column, color]))
      }
    };
  }

  root.Weave = root.Weave || {};
  root.Weave.project = Object.freeze({
    validate,
    serialize,
    prepareOpen,
    emptyProject,
    formalData,
    contentKey
  });
})(globalThis);
