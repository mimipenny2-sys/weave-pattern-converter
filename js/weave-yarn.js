/* Yarn arrangements are independent of the organization and drawing draft. */
(function (root) {
  'use strict';
  const copy = (value) => JSON.parse(JSON.stringify(value));
  let serial = 0;
  let restoredIds = new Set();
  function uid(prefix) {
    let id;
    do {
      id = prefix + ++serial;
    } while (restoredIds.has(id));
    return id;
  }
  const empty = () => ({ schemaVersion: 1, cells: [], groups: [] });
  function positive(value, label) {
    if (!/^[1-9]\d*$/.test(String(value)) || !Number.isSafeInteger(Number(value)))
      throw Error(label + '必須是正整數，且不得超過安全整數範圍。');
    return Number(value);
  }
  function structure(data) {
    if (
      !data ||
      data.schemaVersion !== 1 ||
      !Array.isArray(data.cells) ||
      !Array.isArray(data.groups)
    )
      throw Error('排列資料格式錯誤。');
    const ids = new Set(),
      groups = new Map();
    for (const g of data.groups) {
      if (!g || typeof g.id !== 'string' || !g.id || groups.has(g.id))
        throw Error('循環識別碼重複或無效。');
      groups.set(g.id, g);
    }
    const closed = new Set(),
      used = new Set();
    let previous = null;
    for (const c of data.cells) {
      if (
        !c ||
        typeof c.id !== 'string' ||
        !c.id ||
        ids.has(c.id) ||
        typeof c.yarnCode !== 'string' ||
        !(c.groupId === null || groups.has(c.groupId))
      )
        throw Error('排列格子格式錯誤。');
      ids.add(c.id);
      if (c.groupId) used.add(c.groupId);
      if (c.groupId !== previous) {
        if (previous) closed.add(previous);
        if (c.groupId && closed.has(c.groupId)) throw Error('循環必須連續，且不可巢狀。');
        previous = c.groupId;
      }
    }
    for (const g of data.groups) if (!used.has(g.id)) throw Error('循環不可為空。');
    return data;
  }
  function validate(data) {
    structure(data);
    let total = 0;
    const repeats = new Map(data.groups.map((g) => [g.id, positive(g.repeat, '循環次數')]));
    for (const c of data.cells) {
      if (!c.yarnCode.trim()) throw Error('請輸入每格的紗種縮寫。');
      const contribution = positive(c.count, '紗線條數') * (c.groupId ? repeats.get(c.groupId) : 1);
      total += contribution;
      if (!Number.isSafeInteger(contribution) || !Number.isSafeInteger(total))
        throw Error('完整循環總條數超過安全整數範圍。');
    }
    return total;
  }
  function normalized(data) {
    validate(data);
    const next = copy(data);
    next.cells.forEach((c) => {
      c.yarnCode = c.yarnCode.trim();
      c.count = Number(c.count);
    });
    next.groups.forEach((g) => (g.repeat = Number(g.repeat)));
    return next;
  }
  function* iterate(data) {
    validate(data);
    const repeats = new Map(data.groups.map((g) => [g.id, Number(g.repeat)]));
    for (let i = 0; i < data.cells.length; ) {
      const first = i,
        group = data.cells[i].groupId;
      let end = i + 1;
      if (group) while (end < data.cells.length && data.cells[end].groupId === group) end++;
      for (let n = 0; n < (group ? repeats.get(group) : 1); n++)
        for (let j = first; j < end; j++)
          for (let k = 0; k < Number(data.cells[j].count); k++)
            yield { yarnCode: data.cells[j].yarnCode.trim(), cellId: data.cells[j].id };
      i = end;
    }
  }
  // Large arrangements remain valid; use the iterator instead of allocating huge arrays.
  function expand(data, { maxItems = 4000000 } = {}) {
    const total = validate(data);
    positive(maxItems, '展開容量');
    if (total > maxItems) throw Error('逐根陣列超過展開容量，請改用 iterate() 分段讀取。');
    return Array.from(iterate(data));
  }
  function clean(data) {
    data.groups = data.groups.filter((g) => data.cells.some((c) => c.groupId === g.id));
    return data;
  }
  function edit(data, action) {
    const next = copy(structure(data));
    action(next);
    clean(next);
    structure(next);
    return next;
  }
  function insert(data, index, groupId = null, values = {}) {
    return edit(data, (d) => {
      if (!Number.isInteger(index) || index < 0 || index > d.cells.length)
        throw Error('插入位置無效。');
      if (groupId) {
        if (
          !d.groups.some((g) => g.id === groupId) ||
          !(d.cells[index]?.groupId === groupId || d.cells[index - 1]?.groupId === groupId)
        )
          throw Error('請選擇循環內的插入位置。');
      } else if (
        index > 0 &&
        index < d.cells.length &&
        d.cells[index - 1].groupId &&
        d.cells[index - 1].groupId === d.cells[index].groupId
      )
        throw Error('循環內不可插入一般格，請移到循環外緣。');
      d.cells.splice(index, 0, { id: uid('cell-'), yarnCode: '', count: 1, ...values, groupId });
    });
  }
  function remove(data, id) {
    return edit(data, (d) => {
      const i = d.cells.findIndex((c) => c.id === id);
      if (i < 0) throw Error('找不到排列格。');
      d.cells.splice(i, 1);
    });
  }
  function group(data, start, end, repeat = 2) {
    return edit(data, (d) => {
      if (
        !Number.isInteger(start) ||
        !Number.isInteger(end) ||
        start < 0 ||
        end >= d.cells.length ||
        start > end ||
        d.cells.slice(start, end + 1).some((c) => c.groupId)
      )
        throw Error('請框選連續的一般格子，不可跨越既有循環。');
      const id = uid('group-');
      d.groups.push({ id, repeat: positive(repeat, '循環次數') });
      d.cells.slice(start, end + 1).forEach((c) => (c.groupId = id));
    });
  }
  function ungroup(data, id) {
    return edit(data, (d) => {
      if (!d.groups.some((g) => g.id === id)) throw Error('找不到循環。');
      d.cells.forEach((c) => {
        if (c.groupId === id) c.groupId = null;
      });
    });
  }
  function range(data, id, start, end) {
    return edit(data, (d) => {
      if (
        !d.groups.some((g) => g.id === id) ||
        !Number.isInteger(start) ||
        !Number.isInteger(end) ||
        start < 0 ||
        end >= d.cells.length ||
        start > end ||
        d.cells.slice(start, end + 1).some((c) => c.groupId && c.groupId !== id)
      )
        throw Error('循環邊界不可跨越另一循環，也不可為空。');
      d.cells.forEach((c, i) => {
        if (c.groupId === id) c.groupId = null;
        if (i >= start && i <= end) c.groupId = id;
      });
    });
  }
  // index is a gap in the original list; groupId identifies the explicit drop zone.
  function move(data, id, index, groupId = null) {
    structure(data);
    const old = data.cells.findIndex((c) => c.id === id);
    if (old < 0 || !Number.isInteger(index) || index < 0 || index > data.cells.length)
      throw Error('拖曳位置無效。');
    const cell = data.cells[old];
    if (cell.groupId && groupId && cell.groupId !== groupId)
      throw Error('本階段不支援兩組循環間直接移動格子。');
    const temp = copy(data),
      moved = temp.cells.splice(old, 1)[0],
      at = index - (old < index ? 1 : 0);
    // Keep a sole source group until insertion if reordering inside itself.
    if (groupId === cell.groupId && groupId && !temp.cells.some((c) => c.groupId === groupId)) {
      temp.cells.splice(at, 0, moved);
      return structure(temp);
    }
    clean(temp);
    return insert(temp, at, groupId, moved);
  }
  function createStore() {
    let states = {
      warp: { draft: empty(), applied: empty() },
      weft: { draft: empty(), applied: empty() }
    };
    function state(axis) {
      if (!Object.hasOwn(states, axis)) throw Error('排列方向無效。');
      return states[axis];
    }
    function snapshot(axis) {
      const s = state(axis);
      return {
        draft: copy(s.draft),
        applied: copy(s.applied),
        dirty: JSON.stringify(s.draft) !== JSON.stringify(s.applied)
      };
    }
    function hasArrangement() {
      return AXES.some(
        (axis) => states[axis].draft.cells.length > 0 || states[axis].applied.cells.length > 0
      );
    }
    return Object.freeze({
      snapshot,
      hasArrangement,
      swapStates(next) {
        const previous = states;
        states = next;
        return previous;
      },
      setDraft(axis, data) {
        state(axis).draft = copy(structure(data));
        return snapshot(axis);
      },
      apply(axis) {
        const s = state(axis),
          next = normalized(s.draft);
        s.applied = copy(next);
        s.draft = copy(next);
        return copy(next);
      },
      getApplied(axis) {
        return copy(state(axis).applied);
      },
      iterateApplied(axis) {
        return iterate(copy(state(axis).applied));
      },
      expandApplied(axis, options) {
        return expand(copy(state(axis).applied), options);
      }
    });
  }

  // 2B: colors and per-thread overrides are separate from the 2A arrangement.
  const AXES = ['warp', 'weft'],
    MAX_ANALYSIS = 4000000,
    MAX_EDITOR_CELLS = 20000;
  const colorOf = (value) => {
    if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value))
      throw Error('請使用有效的六位色碼。');
    return value.toLowerCase();
  };
  function defaultColor(code) {
    const defaults = { T: '#4d83d1', CD: '#e994ba' };
    if (Object.hasOwn(defaults, code)) return defaults[code];
    let hash = 0;
    for (const c of code) hash = (Math.imul(hash, 31) + c.codePointAt(0)) >>> 0;
    const swatches = ['#80bca3', '#d8b36a', '#a99bd4', '#85bbc9', '#de9a7b', '#a9b879'];
    return swatches[hash % swatches.length];
  }
  function compileArrangement(data) {
    const total = validate(data),
      segments = [],
      repeats = new Map(data.groups.map((g) => [g.id, Number(g.repeat)]));
    let offset = 0;
    for (let i = 0; i < data.cells.length; ) {
      const id = data.cells[i].groupId,
        cells = [];
      let sum = 0;
      do {
        const c = data.cells[i++];
        sum += Number(c.count);
        cells.push({ end: sum, code: c.yarnCode.trim() });
      } while (id && i < data.cells.length && data.cells[i].groupId === id);
      const repeat = id ? repeats.get(id) : 1;
      offset += sum * repeat;
      segments.push({ end: offset, unit: sum, cells });
    }
    function find(items, pos) {
      let lo = 0,
        hi = items.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (items[mid].end > pos) hi = mid;
        else lo = mid + 1;
      }
      return lo;
    }
    function at(index) {
      if (!total) return null;
      const position = index % total,
        n = find(segments, position),
        s = segments[n],
        within = (position - (n ? segments[n - 1].end : 0)) % s.unit;
      return s.cells[find(s.cells, within)].code;
    }
    return { total, at };
  }
  function smallestPeriod(sequence) {
    if (!sequence.length) return 0;
    const pi = new Uint32Array(sequence.length);
    for (let i = 1; i < sequence.length; i++) {
      let j = pi[i - 1];
      while (j && sequence[i] !== sequence[j]) j = pi[j - 1];
      if (sequence[i] === sequence[j]) j++;
      pi[i] = j;
    }
    const period = sequence.length - pi.at(-1);
    return sequence.length % period === 0 ? period : sequence.length;
  }
  function analyzeLocal(sequence) {
    const runs = [];
    for (const code of sequence) {
      const last = runs.at(-1);
      if (last?.yarnCode === code) last.count++;
      else runs.push({ yarnCode: code, count: 1 });
    }
    const data = empty();
    let budget = 8000000;
    const same = (a, b) => {
      budget--;
      return a.yarnCode === b.yarnCode && a.count === b.count;
    };
    // Stable left-to-right maximal saving; ties prefer the shorter period. A bounded
    // search may retain plain runs, but never changes a code, count, color or order.
    for (let i = 0; i < runs.length; ) {
      let best = null;
      for (let p = 1; p <= Math.min(128, Math.floor((runs.length - i) / 2)) && budget > 0; p++) {
        let end = i + p;
        while (end < runs.length && budget > 0 && same(runs[end], runs[i + ((end - i) % p)])) end++;
        const repeat = Math.floor((end - i) / p),
          saving = p * (repeat - 1);
        if (repeat >= 2 && (!best || saving > best.saving)) best = { period: p, repeat, saving };
      }
      const count = best ? best.period : 1,
        gid = best ? uid('group-') : null;
      if (best) data.groups.push({ id: gid, repeat: best.repeat });
      for (let j = 0; j < count; j++)
        data.cells.push({ id: uid('cell-'), ...runs[i + j], groupId: gid });
      if (data.cells.length > MAX_EDITOR_CELLS)
        throw Error('更新結果超過 20,000 個排列格，暫不套用；原始排列與單根修改保留。');
      i += best ? best.period * best.repeat : 1;
    }
    validate(data);
    return data;
  }
  function createFabricState(store = createStore()) {
    let axes = Object.fromEntries(
      AXES.map((a) => [
        a,
        {
          catalog: new Map(),
          overrides: new Map(),
          length: 0,
          revision: 0,
          version: 0,
          compiled: compileArrangement(store.getApplied(a))
        }
      ])
    );
    function state(axis) {
      if (!Object.hasOwn(axes, axis)) throw Error('排列方向無效。');
      return axes[axis];
    }
    function ensure(axis, code) {
      code = String(code).trim();
      if (!code) throw Error('請輸入紗種代號。');
      const s = state(axis);
      if (!s.catalog.has(code))
        s.catalog.set(code, { code, sourceCode: code, color: defaultColor(code) });
      return s.catalog.get(code);
    }
    function syncCodes(axis) {
      const s = state(axis);
      for (const c of [...store.snapshot(axis).draft.cells, ...store.getApplied(axis).cells])
        if (c.yarnCode.trim()) ensure(axis, c.yarnCode);
      for (const code of s.overrides.values()) ensure(axis, code);
    }
    function thread(axis, index) {
      const s = state(axis);
      if (!Number.isSafeInteger(index) || index < 0 || index >= s.length) return null;
      const code = s.overrides.get(index) || s.compiled.at(index);
      return code ? copy(ensure(axis, code)) : null;
    }
    function touch(axis) {
      state(axis).version++;
    }
    function setColor(axis, code, color) {
      const normalizedColor = colorOf(color),
        entry = ensure(axis, code);
      if (entry.color !== normalizedColor) {
        entry.color = normalizedColor;
        touch(axis);
      }
      return copy(entry);
    }
    function setThread(axis, index, code, color) {
      const s = state(axis);
      if (!Number.isSafeInteger(index) || index < 0 || index >= s.length)
        throw Error('紗線位置已超出畫布。');
      color = colorOf(color);
      syncCodes(axis);
      const chosen = ensure(axis, code),
        sourceCode = chosen.sourceCode;
      let target = chosen;
      if (chosen.color !== color) {
        target = [...s.catalog.values()].find(
          (e) => e.sourceCode === sourceCode && e.color === color
        );
        if (!target) {
          let suffix = 2;
          while (s.catalog.has(sourceCode + suffix)) suffix++;
          const derived = sourceCode + suffix;
          target = { code: derived, sourceCode, color };
          s.catalog.set(derived, target);
        }
      }
      if (target.code === s.compiled.at(index)) s.overrides.delete(index);
      else s.overrides.set(index, target.code);
      touch(axis);
      return copy(target);
    }
    function confirm(axis) {
      const s = state(axis),
        data = store.apply(axis);
      s.compiled = compileArrangement(data);
      s.overrides.clear();
      s.revision++;
      touch(axis);
      syncCodes(axis);
      return data;
    }
    function resize(width, height) {
      for (const [axis, length] of [
        ['warp', width],
        ['weft', height]
      ]) {
        if (!Number.isSafeInteger(length) || length < 0) throw Error('畫布尺寸無效。');
        const s = state(axis);
        if (s.length !== length) {
          s.length = length;
          for (const index of s.overrides.keys()) if (index >= length) s.overrides.delete(index);
          touch(axis);
        }
      }
    }
    function snapshot() {
      return Object.fromEntries(
        AXES.map((axis) => {
          const s = state(axis);
          return [axis, { revision: s.revision, length: s.length, entries: [...s.overrides] }];
        })
      );
    }
    function restoreSize(saved, width, height) {
      for (const [axis, length] of [
        ['warp', width],
        ['weft', height]
      ]) {
        const s = state(axis),
          previous = s.length,
          record = saved?.[axis];
        // Only restore cropped positions. Later edits inside the surviving canvas stay
        // intact, and a confirm/update/clear invalidates earlier yarn snapshots.
        if (record && record.revision === s.revision && length > previous)
          for (const [i, code] of record.entries)
            if (i >= previous && i < length) s.overrides.set(i, code);
      }
      resize(width, height);
    }
    async function prepareUpdate(axis, mode, { signal, onProgress = () => {} } = {}) {
      if (!['canvas', 'auto'].includes(mode)) throw Error('請選擇排列更新方式。');
      const s = state(axis),
        length = s.length,
        original = s.compiled,
        version = s.version,
        draftToken = JSON.stringify(store.snapshot(axis).draft),
        overrides = new Map(s.overrides);
      if (!length) throw Error('請先建立繪製畫布。');
      const analysisLength =
        mode === 'auto' && original.total
          ? Math.ceil(length / original.total) * original.total
          : length;
      if (!Number.isSafeInteger(analysisLength) || analysisLength > MAX_ANALYSIS)
        throw Error('分析範圍超過 4,000,000 根，請縮小畫布或改用「依照畫布」；原始資料保持不變。');
      const sequence = new Array(analysisLength);
      const check = () => {
        if (signal?.aborted) throw new DOMException('已取消更新', 'AbortError');
        if (s.version !== version || JSON.stringify(store.snapshot(axis).draft) !== draftToken)
          throw Error('更新期間紗線或畫布已變更，請重新更新。');
      };
      check();
      for (let i = 0; i < analysisLength; i++) {
        sequence[i] = (i < length && overrides.get(i)) || original.at(i);
        if (!sequence[i]) throw Error('畫布仍有未設定的紗線，請先設定排列或補齊逐根資料。');
        if (i && i % 16384 === 0) {
          onProgress(Math.floor((i / analysisLength) * 70));
          await new Promise((r) => root.setTimeout(r, 0));
          check();
        }
      }
      let period = analysisLength;
      if (mode === 'auto') {
        // Keep a valid original complete period (8.3); conflicting repeated positions
        // require a genuinely new minimum period of the padded analysis range.
        const old = original.total;
        let valid = !!old;
        for (let i = old; i < analysisLength && valid; i++)
          if (sequence[i] !== sequence[i % old]) valid = false;
        period = valid ? old : smallestPeriod(sequence);
      }
      onProgress(80);
      await new Promise((r) => root.setTimeout(r, 0));
      check();
      const arrangement = analyzeLocal(sequence.slice(0, period));
      check();
      // Verify the exact expansion before a transaction can be committed.
      let i = 0;
      for (const item of iterate(arrangement))
        if (item.yarnCode !== sequence[i++]) throw Error('排列整理驗證失敗，未套用結果。');
      if (i !== period) throw Error('完整循環長度驗證失敗。');
      onProgress(100);
      return { axis, arrangement, version, draftToken, analysisLength, cycleLength: period };
    }
    function commitUpdates(prepared) {
      for (const p of prepared) {
        const s = state(p.axis);
        if (
          s.version !== p.version ||
          JSON.stringify(store.snapshot(p.axis).draft) !== p.draftToken
        )
          throw Error('待更新資料已變更，未套用排列。');
        validate(p.arrangement);
      }
      for (const p of prepared) {
        store.setDraft(p.axis, p.arrangement);
        confirm(p.axis);
      }
    }
    function prepareCommit(prepared) {
      let previousAxes, previousStore;
      return {
        apply() {
          const nextAxes = {},
            nextStore = {};
          for (const axis of AXES) {
            const { draft, applied } = store.snapshot(axis);
            nextStore[axis] = { draft, applied };
            const s = state(axis);
            nextAxes[axis] = {
              ...s,
              catalog: new Map([...s.catalog].map(([code, entry]) => [code, copy(entry)])),
              overrides: new Map(s.overrides)
            };
          }
          previousAxes = axes;
          previousStore = store.swapStates(nextStore);
          axes = nextAxes;
          commitUpdates(prepared);
        },
        rollback() {
          if (previousStore) {
            store.swapStates(previousStore);
            axes = previousAxes;
            previousStore = null;
          }
        }
      };
    }
    function clear() {
      for (const axis of AXES) {
        store.setDraft(axis, empty());
        confirm(axis);
        state(axis).catalog.clear();
      }
    }
    function prepareRestore(data) {
      const nextStore = {},
        nextAxes = {},
        ids = new Set();
      for (const axis of AXES) {
        const { applied, draft, catalog, overrides, length } = data[axis];
        nextStore[axis] = { applied, draft };
        nextAxes[axis] = {
          catalog,
          overrides,
          length,
          revision: 0,
          version: 0,
          compiled: compileArrangement(applied)
        };
        for (const arrangement of [applied, draft]) {
          for (const cell of arrangement.cells) ids.add(cell.id);
          for (const group of arrangement.groups) ids.add(group.id);
        }
      }
      const previousAxes = axes,
        previousIds = restoredIds;
      let previousStore;
      return {
        apply() {
          previousStore = store.swapStates(nextStore);
          axes = nextAxes;
          restoredIds = ids;
        },
        rollback() {
          if (previousStore) {
            store.swapStates(previousStore);
            axes = previousAxes;
            restoredIds = previousIds;
          }
        }
      };
    }
    function projectSnapshot(axis, draftBeforeGesture) {
      const s = state(axis),
        { applied, draft } = store.snapshot(axis);
      return {
        applied,
        draft: draftBeforeGesture ? copy(draftBeforeGesture) : draft,
        catalog: [...s.catalog.values()].map(copy),
        overrides: [...s.overrides].map(([index, code]) => ({ index, code }))
      };
    }
    return Object.freeze({
      store,
      thread,
      setThread,
      setColor,
      confirm,
      resize,
      snapshot,
      restoreSize,
      prepareUpdate,
      commitUpdates,
      prepareCommit,
      clear,
      touch,
      projectSnapshot,
      prepareRestore,
      cancelCodes(axis, previous) {
        const known = new Set(previous),
          catalog = state(axis).catalog;
        for (const code of catalog.keys()) if (!known.has(code)) catalog.delete(code);
      },
      catalog(axis) {
        syncCodes(axis);
        return [...state(axis).catalog.values()].map(copy);
      },
      usedCodes(axis) {
        syncCodes(axis);
        const s = state(axis);
        return [
          ...new Set(
            [
              ...store.snapshot(axis).draft.cells.map((c) => c.yarnCode.trim()),
              ...store.getApplied(axis).cells.map((c) => c.yarnCode),
              ...s.overrides.values()
            ].filter(Boolean)
          )
        ].map((code) => copy(ensure(axis, code)));
      },
      pending(axis) {
        return axis
          ? state(axis).overrides.size
          : AXES.reduce((n, a) => n + state(a).overrides.size, 0);
      },
      hasOutside(width, height) {
        return (
          [...state('warp').overrides.keys()].some((i) => i >= width) ||
          [...state('weft').overrides.keys()].some((i) => i >= height)
        );
      }
    });
  }

  function createController(
    doc,
    {
      onArrangement = () => {},
      onApply = () => {},
      onChange = () => {},
      onProjectChange = () => {},
      isBusy = () => false
    } = {}
  ) {
    const host = doc.querySelector('#yarn-editor'),
      store = createStore(),
      fabric = createFabricState(store);
    let busy = false,
      axis = 'warp',
      selection = null,
      gesture = null;
    let drawing = false;
    const pendingText = (n) => '畫布 ' + n + ' 根待更新' + (drawing ? '' : '，請到繪製紋版頁更新');
    const $ = (s) => host.querySelector(s),
      rows = {},
      message = doc.querySelector('#yarn-message');
    const draft = () => store.snapshot(axis).draft;
    let insertContextId = null;
    function single(d = draft()) {
      return selection && selection[0] === selection[1] ? d.cells[selection[0]] : null;
    }
    function selectedGroup(d = draft()) {
      if (!selection) return null;
      const cells = d.cells.slice(selection[0], selection[1] + 1),
        id = cells[0]?.groupId;
      return id && cells.every((c) => c.groupId === id) ? id : null;
    }
    function selectionTools(d = draft()) {
      const c = single(d),
        context = c?.groupId || null;
      if (insertContextId !== c?.id) {
        $('#yarn-insert-scope').value = 'inside';
        insertContextId = c?.id || null;
      }
      for (const id of ['yarn-insert-before', 'yarn-insert-after', 'yarn-delete'])
        $('#' + id).disabled = !c;
      $('#yarn-insert-context').hidden = !context;
      $('#yarn-ungroup').disabled = !selectedGroup(d);
      $('#yarn-group').disabled =
        !selection || d.cells.slice(selection[0], selection[1] + 1).some((c) => c.groupId);
      const outside = context && $('#yarn-insert-scope').value === 'outside';
      $('#yarn-insert-before').title = outside
        ? '在整組循環外側前方新增一般格'
        : '在選取格前方新增' + (context ? '循環內格子' : '格子');
      $('#yarn-insert-after').title = outside
        ? '在整組循環外側後方新增一般格'
        : '在選取格後方新增' + (context ? '循環內格子' : '格子');
    }
    let anchor = null;
    function selectCell(index, extend = false) {
      if (busy || isBusy()) return;
      if (!extend || anchor === null || anchor >= draft().cells.length) anchor = index;
      selection = [Math.min(anchor, index), Math.max(anchor, index)];
      paintSelection();
    }
    function editField(input) {
      if (busy || isBusy() || !input) return;
      input.focus({ preventScroll: true });
      input.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      input.select();
    }
    function focusCell(index) {
      editField(
        rows[axis].grid.querySelector(
          '.yarn-cell[data-index="' + index + '"] [data-field=yarnCode]'
        )
      );
    }
    function bindField(input, wrap) {
      let original, knownCodes;
      input.tabIndex = -1;
      input.addEventListener('focus', () => {
        original = draft().cells[+wrap.dataset.index][input.dataset.field];
        knownCodes =
          input.dataset.field === 'yarnCode' ? fabric.catalog(axis).map((c) => c.code) : null;
        input.classList.add('editing');
        input.select();
      });
      input.addEventListener('blur', () => {
        input.classList.remove('editing');
        knownCodes = null;
        input.scrollLeft = 0;
      });
      input.addEventListener('keydown', (e) => {
        if (e.isComposing) return;
        if (e.key === 'Tab') {
          const fields = [...rows[axis].grid.querySelectorAll('[data-field]')];
          const next = fields[fields.indexOf(input) + (e.shiftKey ? -1 : 1)];
          if (next) {
            e.preventDefault();
            editField(next);
          } else if (e.shiftKey) wrap.focus();
          return;
        }
        if (e.key !== 'Enter' && e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        if (e.key === 'Escape') {
          const data = draft();
          const target = data.cells.find((c) => c.id === input.dataset.id);
          if (target) {
            target[input.dataset.field] = original;
            input.value = original;
            if (knownCodes) {
              input.title = original;
              fabric.cancelCodes(axis, knownCodes);
            }
            store.setDraft(axis, data);
            fabric.touch(axis);
            tell('');
            refreshColors();
            status();
            onProjectChange();
          }
        }
        wrap.focus({ preventScroll: true });
      });
    }
    function tell(text) {
      message.textContent = text;
    }
    function attempt(action, { selectIndex = null, selectRange = null, focus = false } = {}) {
      if (busy || isBusy()) return false;
      try {
        store.setDraft(axis, action(draft()));
        anchor = selectIndex;
        selection =
          selectRange ||
          (selectIndex !== null && selectIndex >= 0 ? [selectIndex, selectIndex] : null);
        tell('');
        render(axis);
        onProjectChange();
        if (focus && selection) focusCell(selection[0]);
        return true;
      } catch (e) {
        tell(e.message);
        return false;
      }
    }
    function node(tag, cls, text) {
      const e = doc.createElement(tag);
      if (tag === 'input' || tag === 'button') e.dataset.lockDuringBusy = '';
      if (cls) e.className = cls;
      if (text !== undefined) e.textContent = text;
      return e;
    }
    function button(text, action, cls = 'secondary') {
      const b = node('button', cls, text);
      b.type = 'button';
      b.onclick = action;
      return b;
    }
    function slot(index, groupId) {
      const e = node('span', 'yarn-slot');
      e.dataset.index = index;
      e.dataset.group = groupId || '';
      e.title = groupId ? '拖到此處：加入循環' : '拖到此處：一般排列';
      e.setAttribute('aria-label', e.title);
      return e;
    }
    function paintSelection() {
      for (const [key, row] of Object.entries(rows)) {
        row.root.classList.toggle('active', key === axis);
        row.label.setAttribute('aria-pressed', String(key === axis));
      }
      host.querySelectorAll('.yarn-cell').forEach((e) => {
        const selected =
          rows[axis].grid.contains(e) &&
          !!selection &&
          +e.dataset.index >= selection[0] &&
          +e.dataset.index <= selection[1];
        e.classList.toggle('selected', selected);
        e.setAttribute('aria-pressed', String(selected));
      });
      selectionTools();
    }
    function cell(c, index) {
      const wrap = node('div', 'yarn-cell');
      wrap.dataset.index = index;
      wrap.dataset.cell = c.id;
      wrap.dataset.select = index;
      wrap.tabIndex = 0;
      wrap.setAttribute('role', 'button');
      wrap.setAttribute('aria-keyshortcuts', 'Space Enter F2');
      wrap.onkeydown = (e) => {
        if (e.target !== wrap || busy || isBusy()) return;
        if (e.key === ' ') {
          e.preventDefault();
          selectCell(index);
        }
        if (e.key === 'Enter' || e.key === 'F2') {
          e.preventDefault();
          editField(code);
        }
      };
      const code = node('input');
      code.type = 'text';
      code.value = c.yarnCode;
      code.title = c.yarnCode;
      code.setAttribute('aria-label', '第 ' + (index + 1) + ' 格紗種縮寫');
      code.placeholder = '縮寫';
      code.dataset.field = 'yarnCode';
      code.dataset.id = c.id;
      const count = node('input');
      count.type = 'number';
      count.min = '1';
      count.step = '1';
      count.value = c.count;
      count.setAttribute('aria-label', '第 ' + (index + 1) + ' 格條數');
      count.dataset.field = 'count';
      count.dataset.id = c.id;
      bindField(code, wrap);
      bindField(count, wrap);
      wrap.append(code, count);
      return wrap;
    }
    function boundary(id, side) {
      const e = button('', () => {});
      e.innerHTML =
        '<svg width="8" height="12" viewBox="0 0 8 12" fill="none" stroke="currentColor" stroke-linejoin="round" aria-hidden="true"><path d="M1 6h6M3 3.5.8 6 3 8.5M5 3.5 7.2 6 5 8.5"/></svg>';
      e.className = 'yarn-boundary ' + side;
      e.dataset.boundary = id;
      e.dataset.side = side;
      e.title = '拖曳調整循環' + (side === 'left' ? '左' : '右') + '邊界（完整格吸附）';
      e.setAttribute('aria-label', e.title);
      return e;
    }
    function render(onlyAxis) {
      onArrangement(store.hasArrangement());
      for (const key of AXES) if (!onlyAxis || key === onlyAxis) rows[key].render();
      paintSelection();
      refreshOverview();
    }
    host.addEventListener('input', (event) => {
      const e = event.target;
      if (busy || isBusy()) return;
      if (e.dataset.field === 'yarnCode') e.title = e.value;
      if (e.dataset.yarnColor) {
        const entry = fabric.setColor(axis, e.dataset.yarnColor, e.value);
        e.parentElement.title =
          entry.code +
          ' ' +
          entry.color.toUpperCase() +
          (entry.sourceCode !== entry.code ? ' · 來源：' + entry.sourceCode : '');
        refreshColors();
        onChange({ applied: true });
        return;
      }
      const d = draft();
      if (e.dataset.field) {
        const c = d.cells.find((c) => c.id === e.dataset.id);
        c[e.dataset.field] = e.value;
      } else if (e.dataset.repeat) d.groups.find((g) => g.id === e.dataset.repeat).repeat = e.value;
      else return;
      store.setDraft(axis, d);
      fabric.touch(axis);
      refreshColors();
      onProjectChange();
      tell('');
      status();
      try {
        if (e.type === 'number') positive(e.value, e.dataset.repeat ? '循環次數' : '紗線條數');
        else if (!e.value.trim()) throw Error('請輸入紗種縮寫。');
        e.removeAttribute('aria-invalid');
      } catch (_) {
        e.setAttribute('aria-invalid', 'true');
      }
    });
    host.addEventListener('focusin', (event) => {
      const e = event.target;
      if (e.dataset.field) {
        const index = draft().cells.findIndex((c) => c.id === e.dataset.id);
        if (index >= 0) {
          selection = [index, index];
          paintSelection();
        }
      } else if (e.dataset.repeat) {
        const d = draft(),
          indices = d.cells.flatMap((c, i) => (c.groupId === e.dataset.repeat ? [i] : []));
        selection = [indices[0], indices.at(-1)];
        paintSelection();
      }
    });
    $('#yarn-add').onclick = () => {
      const index = draft().cells.length;
      attempt((d) => insert(d, index), { selectIndex: index, focus: true });
    };
    function insertSelected(after) {
      const d = draft(),
        c = single(d);
      if (!c) return;
      let at = selection[0] + (after ? 1 : 0),
        groupId = c.groupId;
      if (groupId && $('#yarn-insert-scope').value === 'outside') {
        const members = d.cells.flatMap((c, i) => (c.groupId === groupId ? [i] : []));
        at = after ? members.at(-1) + 1 : members[0];
        groupId = null;
      }
      attempt((data) => insert(data, at, groupId), { selectIndex: at, focus: true });
    }
    $('#yarn-insert-before').onclick = () => insertSelected(false);
    $('#yarn-insert-after').onclick = () => insertSelected(true);
    $('#yarn-insert-scope').onchange = () => selectionTools();
    $('#yarn-delete').onclick = () => {
      const d = draft(),
        c = single(d);
      if (c)
        attempt((data) => remove(data, c.id), {
          selectIndex: Math.min(selection[0], d.cells.length - 2)
        });
    };
    $('#yarn-group').onclick = () => {
      if (selection && !$('#yarn-group').disabled) {
        const range = selection.slice();
        attempt((d) => group(d, ...range), { selectRange: range });
      }
    };
    $('#yarn-ungroup').onclick = () => {
      const id = selectedGroup();
      if (id) attempt((d) => ungroup(d, id), { selectRange: selection?.slice() });
    };
    function atPoint(x, y) {
      const e = doc.elementFromPoint(x, y)?.closest('.yarn-cell');
      return e && rows[axis].grid.contains(e) ? Number(e.dataset.index) : null;
    }
    function cancelGesture() {
      if (!gesture) return;
      const g = gesture;
      gesture = null;
      rows[axis].grid.classList.remove('sorting');
      if (g.before) store.setDraft(axis, g.before);
      selection = g.selection;
      render();
    }
    function activate(direction) {
      if (direction === axis || busy || isBusy() || gesture?.moved) return;
      cancelGesture();
      axis = direction;
      anchor = null;
      selection = null;
      insertContextId = null;
      tell('');
      paintSelection();
    }
    function status() {
      rows[axis].status();
      selectionTools();
    }
    doc.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        cancelGesture();
        anchor = null;
        selection = null;
        paintSelection();
        rows[axis].clearDrop();
      }
    });
    doc.defaultView.addEventListener('blur', cancelGesture);

    function bindRow(axis) {
      const root = host.querySelector('[data-row="' + axis + '"]');
      const $ = (selector) => root.querySelector(axis === 'warp' ? selector : selector + '-weft');
      const grid = $('#yarn-grid'),
        scroller = $('#yarn-scroll'),
        label = root.querySelector('[data-yarn-axis]');
      label.onclick = () => activate(axis);
      for (const type of ['pointerdown', 'focusin', 'input', 'click', 'dragstart']) {
        root.addEventListener(
          type,
          (e) => {
            if (e.target.closest('.yarn-scroll-buttons')) return;
            activate(axis);
          },
          true
        );
      }
      function updateScrollButtons() {
        const max = scroller.scrollWidth - scroller.clientWidth;
        root.querySelector('.yarn-scroll-buttons').hidden = max <= 1;
        $('#yarn-scroll-prev').disabled = scroller.scrollLeft <= 1;
        $('#yarn-scroll-next').disabled = scroller.scrollLeft >= max - 1;
      }

      function status() {
        const s = store.snapshot(axis);
        $('#yarn-dirty').textContent = s.dirty ? '尚未套用' : '已套用';
        $('#yarn-dirty').dataset.dirty = String(s.dirty);
        try {
          $('#yarn-total').textContent = validate(s.draft).toLocaleString() + ' 根';
          $('#yarn-confirm').disabled = false;
          root.querySelectorAll('[aria-invalid]').forEach((e) => e.removeAttribute('aria-invalid'));
        } catch (e) {
          $('#yarn-total').textContent = '待修正';
          $('#yarn-dirty').textContent = '待修正';
          $('#yarn-confirm').disabled = true;
          if (root.classList.contains("active")) tell(e.message);
        }
        $('#yarn-applied-total').textContent = validate(s.applied).toLocaleString() + ' 根';
        $('#yarn-applied-summary').hidden = !s.dirty;
        root.querySelector('.yarn-summary').title =
          $('#yarn-applied-summary').textContent + ' ' + $('#yarn-canvas-status').textContent;
      }

      function colors() {
        const list = $('#yarn-usage'),
          palette = new Map();
        list.replaceChildren();
        for (const entry of fabric.usedCodes(axis)) {
          palette.set(entry.code, entry.color);
          const label = node('label', 'yarn-usage-item'),
            swatch = node('input'),
            name = node('span', '', entry.code);
          swatch.type = 'color';
          swatch.value = entry.color;
          swatch.dataset.yarnColor = entry.code;
          swatch.setAttribute(
            'aria-label',
            (axis === 'warp' ? '經排 ' : '緯排 ') + entry.code + ' 顏色'
          );
          label.title =
            entry.code +
            ' ' +
            entry.color.toUpperCase() +
            (entry.sourceCode !== entry.code ? ' · 來源：' + entry.sourceCode : '');
          label.append(swatch, name);
          list.append(label);
        }
        for (const item of grid.querySelectorAll('.yarn-cell')) {
          const code = item.querySelector('[data-field=yarnCode]'),
            count = item.querySelector('[data-field=count]');
          item.style.setProperty('--chip', palette.get(code.value.trim()) || 'transparent');
          let error = '';
          for (const input of [code, count]) {
            try {
              if (input === count) positive(input.value, '紗線條數');
              else if (!input.value.trim()) throw Error('請輸入紗種縮寫。');
              input.removeAttribute('aria-invalid');
            } catch (err) {
              input.setAttribute('aria-invalid', 'true');
              error = err.message;
            }
          }
          item.title = error || code.value + ' × ' + count.value;
          item.setAttribute('aria-label', '第 ' + (+item.dataset.index + 1) + ' 格 ' + item.title);
        }
        if (!list.children.length) list.append(node('span', 'hint', '尚無用紗。'));
        $('#yarn-update').hidden = !drawing;
        const pending = fabric.pending(axis);
        $('#yarn-canvas-status').textContent = pending ? pendingText(pending) : '';
        $('#yarn-canvas-status').hidden = !pending;
        root.querySelector('.yarn-summary').title =
          $('#yarn-applied-summary').textContent + ' ' + $('#yarn-canvas-status').textContent;
      }

      function renderRow() {
        const scroll = scroller.scrollLeft,
          d = store.snapshot(axis).draft;
        grid.replaceChildren();
        for (let i = 0; i < d.cells.length; ) {
          const c = d.cells[i];
          grid.append(slot(i, null));
          if (!c.groupId) {
            grid.append(cell(c, i));
            i++;
            continue;
          }
          const g = d.groups.find((g) => g.id === c.groupId),
            outer = node('div', 'yarn-group');
          outer.dataset.group = g.id;
          const heading = node('div', 'yarn-group-heading'),
            label = node('label', '', '×'),
            repeat = node('input');
          repeat.type = 'number';
          repeat.min = '1';
          repeat.step = '1';
          repeat.value = g.repeat;
          repeat.dataset.repeat = g.id;
          repeat.setAttribute('aria-label', '循環重複次數');
          label.append(repeat);
          heading.append(label);
          const contents = node('div', 'yarn-group-cells');
          contents.append(boundary(g.id, 'left'));
          while (i < d.cells.length && d.cells[i].groupId === g.id) {
            contents.append(slot(i, g.id), cell(d.cells[i], i));
            i++;
          }
          contents.append(slot(i, g.id), boundary(g.id, 'right'));
          outer.append(heading, contents);
          outer.addEventListener('click', (e) => {
            if (e.target === outer || e.target === heading) repeat.focus({ preventScroll: true });
          });
          grid.append(outer);
        }
        grid.append(slot(d.cells.length, null));
        if (!d.cells.length) grid.append(node('p', 'hint', '尚無排列，請新增格子。'));

        status();
        colors();
        scroller.scrollLeft = scroll;
        doc.defaultView.requestAnimationFrame(updateScrollButtons);
      }
      for (const [id, direction] of [
        ['yarn-scroll-prev', -1],
        ['yarn-scroll-next', 1]
      ])
        $('#' + id).onclick = () =>
          scroller.scrollBy({
            left: direction * Math.max(120, scroller.clientWidth * .75),
            behavior: 'smooth'
          });
      scroller.addEventListener('scroll', updateScrollButtons, { passive: true });
      scroller.addEventListener(
        'wheel',
        (e) => {
          if (
            e.ctrlKey ||
            e.metaKey ||
            (e.target === doc.activeElement && e.target.matches('input'))
          )
            return;
          const delta = e.deltaX || e.deltaY;
          if (!delta) return;
          const old = scroller.scrollLeft;
          scroller.scrollLeft +=
            delta * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? scroller.clientWidth : 1);
          if (scroller.scrollLeft !== old) e.preventDefault();
        },
        { passive: false }
      );
      if (doc.defaultView.ResizeObserver)
        new doc.defaultView.ResizeObserver(updateScrollButtons).observe(scroller);
      else doc.defaultView.addEventListener('resize', updateScrollButtons);
      $('#yarn-confirm').onclick = () => {
        if (busy || isBusy()) return;
        try {
          const data = fabric.confirm(axis);
          tell('');
          render(axis);
          applied(axis, data);
          changed({ applied: true });
        } catch (e) {
          tell(e.message);
          status();
        }
      };

      $('#yarn-update').onclick = async () => {
        try {
          const transaction = await prepareDirections([axis]);
          if (transaction) {
            transaction.commit();
            tell('');
          }
        } catch (e) {
          tell(e.message);
        }
      };

      grid.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || busy || isBusy() || gesture || e.target.closest('input')) return;
        const edge = e.target.closest('[data-boundary]'),
          item = e.target.closest('.yarn-cell');
        if (!edge && !item) return;
        e.preventDefault();
        if (edge) {
          const d = draft(),
            indices = d.cells.flatMap((c, i) => (c.groupId === edge.dataset.boundary ? [i] : []));
          gesture = {
            kind: 'range',
            id: edge.dataset.boundary,
            side: edge.dataset.side,
            start: indices[0],
            end: indices.at(-1),
            before: d,
            selection
          };
          scroller.setPointerCapture(e.pointerId);
        } else {
          item.focus({ preventScroll: true });
          gesture = {
            kind: 'cell',
            id: item.dataset.cell,
            x: e.clientX,
            y: e.clientY,
            selection,
            item,
            extend: e.shiftKey
          };
          item.setPointerCapture(e.pointerId);
        }
        gesture.pointer = e.pointerId;
      });
      grid.addEventListener('dblclick', (e) => {
        const item = e.target.closest('.yarn-cell');
        if (!item || e.shiftKey || e.target.matches('input') || busy || isBusy()) return;
        const count = item.querySelector('[data-field=count]');
        editField(
          e.clientY >= count.getBoundingClientRect().top
            ? count
            : item.querySelector('[data-field=yarnCode]')
        );
      });
      function insertion(x, y) {
        const target = doc.elementFromPoint(x, y);
        if (!target || !scroller.contains(target)) return null;
        const tail = grid.lastElementChild;
        if (x >= tail.getBoundingClientRect().left) return tail;
        const group = target.closest('.yarn-group');
        if (group) {
          const bounds = group.querySelector('.yarn-group-cells').getBoundingClientRect();
          if (x < bounds.left) return group.previousElementSibling;
          if (x >= bounds.right) return group.nextElementSibling;
        }
        const item = target.closest('.yarn-cell');
        if (!item) return target.closest('.yarn-slot');
        const b = item.getBoundingClientRect();
        return x < b.left + b.width / 2 ? item.previousElementSibling : item.nextElementSibling;
      }
      scroller.addEventListener('pointermove', (e) => {
        if (!gesture || e.pointerId !== gesture.pointer) return;
        const g = gesture;
        if (g.kind === 'cell' && !g.moved) {
          if (g.extend || Math.hypot(e.clientX - g.x, e.clientY - g.y) <= 5) return;
          g.moved = true;
          grid.classList.add('sorting');
        }
        const rect = scroller.getBoundingClientRect();
        if (e.clientX < rect.left + 24) scroller.scrollLeft -= 16;
        if (e.clientX > rect.right - 24) scroller.scrollLeft += 16;
        if (g.kind === 'cell') {
          clearDrop();
          insertion(e.clientX, e.clientY)?.classList.add('drop-target');
          return;
        }
        const i = atPoint(e.clientX, e.clientY);
        if (i === null) return;
        const d = g.before;
        let start = g.start,
          end = g.end;
        if (g.side === 'left') {
          let min = 0;
          for (let j = 0; j < g.start; j++)
            if (d.cells[j].groupId && d.cells[j].groupId !== g.id) min = j + 1;
          start = Math.max(min, Math.min(i, end));
        } else {
          let max = d.cells.length - 1;
          for (let j = g.end + 1; j < d.cells.length; j++)
            if (d.cells[j].groupId && d.cells[j].groupId !== g.id) {
              max = j - 1;
              break;
            }
          end = Math.min(max, Math.max(i, start));
        }
        try {
          store.setDraft(axis, range(d, g.id, start, end));
          render(axis);
        } catch (err) {
          tell(err.message);
        }
      });
      scroller.addEventListener('pointerup', (e) => {
        if (!gesture || gesture.pointer !== e.pointerId) return;
        const g = gesture;
        gesture = null;
        if (g.kind === 'range') {
          onProjectChange();
          status();
          return;
        }
        const target = g.moved ? insertion(e.clientX, e.clientY) : null;
        grid.classList.remove('sorting');
        clearDrop();
        if (!g.moved) {
          selectCell(+g.item.dataset.index, g.extend);
          return;
        }
        if (target)
          attempt((d) => move(d, g.id, +target.dataset.index, target.dataset.group || null));
      });
      scroller.addEventListener('pointercancel', cancelGesture);
      scroller.addEventListener('lostpointercapture', () => {
        if (gesture) cancelGesture();
      });
      function clearDrop() {
        grid.querySelector('.drop-target')?.classList.remove('drop-target');
      }
      return { root, label, grid, scroller, status, colors, render: renderRow, clearDrop };
    }
    for (const direction of AXES) rows[direction] = bindRow(direction);
    function refreshOverview() {
      const summary = $('#yarn-overview');
      summary.replaceChildren(
        ...AXES.map((direction) => {
          const { draft, dirty } = store.snapshot(direction);
          let total;
          try {
            total = validate(draft).toLocaleString() + ' 根';
          } catch {
            total = '待修正';
          }
          const pending = fabric.pending(direction);
          return node(
            'span',
            '',
            (direction === 'warp' ? '經排 ' : '緯排 ') +
              total +
              ' · ' +
              (dirty ? '尚未套用' : '已套用') +
              (pending ? ' · ' + pending + ' 根待更新' : '')
          );
        })
      );
      if (!drawing && fabric.pending())
        summary.append(node('span', 'yarn-update-hint', '請到繪製紋版頁更新'));
    }
    function refreshColors() {
      if (!$('#yarn-overview').hidden) refreshOverview();
      for (const row of Object.values(rows)) row.colors();
    }
    function changed(change) {
      refreshColors();
      onChange(change);
    }
    function applied(axis, data) {
      onApply({ axis, arrangement: copy(data), total: validate(data) });
    }
    const updateDialog = doc.querySelector('#yarn-update-dialog');
    async function chooseUpdate(direction) {
      const label = direction === 'warp' ? '經排' : '緯排',
        s = store.snapshot(direction),
        info = fabric.snapshot()[direction];
      doc.querySelector('#yarn-update-title').textContent = '更新' + label + '排列';
      doc.querySelector('#yarn-update-description').textContent =
        '畫布 ' +
        info.length +
        ' 根；原始完整循環 ' +
        validate(s.applied) +
        ' 根。更新會同步該方向已確認排列及畫布，清除該方向逐根覆寫。' +
        (s.dirty ? ' 將取代此方向尚未確認的排列編輯。' : '');
      const progress = doc.querySelector('#yarn-update-progress');
      progress.textContent = '請選擇完整循環的處理方式。';
      const form = updateDialog.querySelector('form'),
        buttons = [...form.querySelectorAll('[data-update-mode]')];
      let controller = null;
      updateDialog.showModal();
      return await new Promise((resolve) => {
        let done = false;
        const finish = (result) => {
          if (done) return;
          done = true;
          controller?.abort();
          form.removeEventListener('submit', submit);
          updateDialog.removeEventListener('cancel', cancel);
          updateDialog.close();
          buttons.forEach((b) => (b.disabled = false));
          resolve(result);
        };
        const cancel = (e) => {
          e.preventDefault();
          finish(null);
        };
        const submit = async (e) => {
          e.preventDefault();
          const mode = e.submitter?.dataset.updateMode;
          if (!mode) {
            finish(null);
            return;
          }
          if (controller) return;
          controller = new AbortController();
          buttons.forEach((b) => (b.disabled = true));
          try {
            const p = await fabric.prepareUpdate(direction, mode, {
              signal: controller.signal,
              onProgress: (n) => (progress.textContent = '分析中 ' + n + '%…')
            });
            finish(p);
          } catch (error) {
            if (error.name !== 'AbortError') progress.textContent = error.message;
            controller = null;
            buttons.forEach((b) => (b.disabled = false));
          }
        };
        form.addEventListener('submit', submit);
        updateDialog.addEventListener('cancel', cancel);
      });
    }
    async function prepareDirections(directions, forGeneration = false) {
      if (busy || isBusy()) return false;
      busy = true;
      try {
        const prepared = [];
        for (const direction of directions) {
          const p = await chooseUpdate(direction);
          if (!p) return false;
          prepared.push(p);
        }
        const notify = () => {
          for (const p of prepared) applied(p.axis, store.getApplied(p.axis));
        };
        if (!forGeneration)
          return {
            commit() {
              fabric.commitUpdates(prepared);
              selection = null;
              render();
              notify();
              changed({ applied: true });
            }
          };
        const update = fabric.prepareCommit(prepared),
          previousSelection = selection;
        let refreshStarted = false;
        return {
          apply: () => update.apply(),
          refresh() {
            refreshStarted = true;
            selection = null;
            render();
          },
          rollback() {
            update.rollback();
            if (refreshStarted) {
              selection = previousSelection;
              render();
            }
          },
          notify
        };
      } finally {
        busy = false;
      }
    }
    $('#yarn-clear').onclick = () => {
      if (busy || isBusy()) return;
      if (
        !doc.defaultView.confirm(
          '確定同時清空經排、緯排、顏色與全部單根修改？正式紋版、穿紗、草稿組織及提醒標記會保留。'
        )
      )
        return;
      fabric.clear();
      selection = null;
      render();
      for (const direction of AXES) applied(direction, store.getApplied(direction));
      changed({ applied: true });
      tell('經緯紗線設定已清空。');
    };
    async function editThread(direction, index) {
      if (busy || isBusy()) return;
      const dialog = doc.querySelector('#yarn-thread-dialog'),
        input = doc.querySelector('#yarn-thread-code'),
        color = doc.querySelector('#yarn-thread-color'),
        error = doc.querySelector('#yarn-thread-error');
      const existing = fabric.thread(direction, index);
      doc.querySelector('#yarn-thread-title').textContent =
        (direction === 'warp' ? '經' : '緯') + '紗第 ' + (index + 1) + ' 根';
      input.value = existing?.code || '';
      color.value = existing?.color || defaultColor('');
      error.textContent = '';
      const onCode = () => {
        const code = input.value.trim(),
          entry = fabric.catalog(direction).find((e) => e.code === code);
        color.value = entry?.color || defaultColor(code);
      };
      input.addEventListener('input', onCode);
      dialog.showModal();
      await new Promise((resolve) => {
        const form = dialog.querySelector('form');
        const finish = () => {
          form.removeEventListener('submit', submit);
          dialog.removeEventListener('cancel', cancel);
          input.removeEventListener('input', onCode);
          dialog.close();
          resolve();
        };
        const cancel = (e) => {
          e.preventDefault();
          finish();
        };
        const submit = (e) => {
          e.preventDefault();
          if (e.submitter?.value !== 'save') {
            finish();
            return;
          }
          try {
            const result = fabric.setThread(direction, index, input.value, color.value);
            finish();
            changed();
            tell('已修改單根紗線為 ' + result.code + '，尚未更新紗線排列。');
          } catch (e) {
            error.textContent = e.message;
          }
        };
        form.addEventListener('submit', submit);
        dialog.addEventListener('cancel', cancel);
      });
    }
    async function prepareGenerate() {
      if (!fabric.pending()) return null;
      if (
        !doc.defaultView.confirm(
          '繪製區有尚未更新的單根紗線修改，是否先更新紗線排列？選「否」仍會生成組織，並保留這些修改。'
        )
      )
        return null;
      return prepareDirections(
        AXES.filter((a) => fabric.pending(a)),
        true
      );
    }

    render();
    function prepareRestore(data) {
      const transaction = fabric.prepareRestore(data);
      const previous = {
        axis,
        selection,
        gesture,
        anchor,
        scroll: AXES.map((key) => rows[key].scroller.scrollLeft),
        message: message.textContent
      };
      return {
        apply() {
          transaction.apply();
          axis = 'warp';
          selection = null;
          gesture = null;
          anchor = null;
          for (const row of Object.values(rows)) row.scroller.scrollLeft = 0;
          tell('');
          render();
        },
        rollback() {
          transaction.rollback();
          ({ axis, selection, gesture, anchor } = previous);
          tell(previous.message);
          render();
          AXES.forEach((key, i) => (rows[key].scroller.scrollLeft = previous.scroll[i]));
        }
      };
    }
    // Project export takes a detached snapshot, including unconfirmed editor data.
    return Object.freeze({
      getApplied: store.getApplied,
      iterateApplied: store.iterateApplied,
      expandApplied: store.expandApplied,
      setDrawing(value) {
        drawing = value;
        refreshColors();
      },
      thread: fabric.thread,
      editThread,
      prepareGenerate,
      refreshOverview,
      isBusy: () => busy,
      resize(width, height) {
        fabric.resize(width, height);
        refreshColors();
      },
      snapshot: fabric.snapshot,
      restoreSize(saved, width, height) {
        fabric.restoreSize(saved, width, height);
        refreshColors();
      },
      hasOutside: fabric.hasOutside,
      catalog: fabric.catalog,
      pending: fabric.pending,
      prepareRestore,
      projectSnapshot: () =>
        Object.fromEntries(
          AXES.map((direction) => [
            direction,
            fabric.projectSnapshot(direction, direction === axis ? gesture?.before : null)
          ])
        )
    });
  }
  root.Weave = root.Weave || {};
  root.Weave.yarn = Object.freeze({
    empty,
    validate,
    validateStructure: structure,
    iterate,
    expand,
    insert,
    remove,
    group,
    ungroup,
    range,
    move,
    createStore,
    createController,
    defaultColor,
    compileArrangement,
    smallestPeriod,
    analyzeLocal,
    createFabricState
  });
})(globalThis);
