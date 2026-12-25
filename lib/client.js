(() => {
  // src/shared/view-schema.js
  var isSvg = (value) => typeof value === "string" && /^\s*<svg[\s>]/i.test(value);
  var isObject = (value) => !!value && typeof value === "object" && !Array.isArray(value);
  var isPrimitive = (value) => typeof value === "string" || typeof value === "number" || typeof value === "boolean";
  var VIEW_SCHEMA = [
    {
      kind: "draw",
      fields: "svg\uFF1B\u53EF\u9009 title\u3001alt",
      check: (o) => isSvg(o.svg) ? "" : "svg must be a string starting with <svg"
    },
    {
      kind: "steps",
      fields: "steps[]\uFF1B\u53EF\u9009 svg\uFF08\u5206\u5C42\u5199\u6CD5\uFF09\u6216\u6BCF\u4E2A step \u7684 svg\uFF08\u6BCF\u9875\u4E00\u5F20\u56FE\uFF09\u3001title\u3001alt\uFF1Bsteps[].say \u6216 md",
      check: (o) => {
        if (!Array.isArray(o.steps) || !o.steps.length) return "steps must be a non-empty array";
        if (!o.steps.every(isObject)) return "steps items must be objects";
        return isSvg(o.svg) || o.steps.every((step) => isSvg(step.svg)) ? "" : "steps needs an svg or every step svg starting with <svg";
      }
    },
    {
      kind: "compare",
      fields: "items[{ name }]\u3001rows[{ aspect, values[] }]\uFF1B\u53EF\u9009 bottom\u3001title",
      check: (o) => {
        const itemsOk = Array.isArray(o.items) && o.items.length >= 2 && o.items.every((it) => isObject(it) && typeof it.name === "string" && !!it.name.trim());
        const rowsOk = Array.isArray(o.rows) && o.rows.every((r) => isObject(r) && typeof r.aspect === "string" && Array.isArray(r.values));
        return itemsOk && rowsOk ? "" : "compare needs items (2 or more with names) and rows with aspect and values[]";
      }
    },
    {
      kind: "instance",
      fields: "code + marks[{ line, note }]\uFF0C\u6216 rows[{ label, value }]\uFF1B\u53EF\u9009 title\u3001lang",
      check: (o) => {
        const codeOk = typeof o.code === "string" && o.code.trim().length > 0;
        const rowsOk = Array.isArray(o.rows) && o.rows.length > 0 && o.rows.every((r) => isObject(r) && (typeof r.label === "string" || typeof r.label === "number") && isPrimitive(r.value));
        return codeOk || rowsOk ? "" : "instance needs a non-empty code string or a non-empty rows array";
      }
    },
    {
      kind: "formula",
      fields: "tex\uFF1B\u53EF\u9009 parts[{ sym, means }]\u3001read\u3001title",
      check: (o) => typeof o.tex === "string" && o.tex.trim().length > 0 ? "" : "formula needs a non-empty tex string"
    }
  ];
  var VIEW_KINDS = new Set(VIEW_SCHEMA.map((entry) => entry.kind));
  function viewIssue(o) {
    if (!isObject(o)) return "view block is not an object";
    const entry = VIEW_SCHEMA.find((item) => item.kind === o.kind);
    if (!entry) return "unknown view kind: " + JSON.stringify(o.kind);
    return entry.check(o) || "";
  }

  // src/shared/parse.js
  var isSvgString = (value) => typeof value === "string" && /^\s*<svg[\s>]/i.test(value);
  var isObject2 = (value) => !!value && typeof value === "object" && !Array.isArray(value);
  var isScalar = (value) => typeof value === "string" || typeof value === "number" || typeof value === "boolean";
  function tryParseObjectAt(src, start) {
    let depth = 0;
    let inStr = false;
    let escp = false;
    for (let i = start; i < src.length; i++) {
      const ch = src[i];
      if (inStr) {
        if (escp) escp = false;
        else if (ch === "\\") escp = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') {
        inStr = true;
        continue;
      }
      if (ch === "{" || ch === "[") {
        depth++;
        continue;
      }
      if (ch === "}" || ch === "]") {
        depth--;
        if (depth === 0) {
          if (ch !== "}") return { ok: false };
          try {
            const value = JSON.parse(src.slice(start, i + 1));
            if (value && typeof value === "object" && !Array.isArray(value)) return { ok: true, end: i + 1, value };
          } catch {
          }
          return { ok: false };
        }
        if (depth < 0) return { ok: false };
      }
    }
    return { unclosed: true };
  }
  var PROTOCOL_OBJECT_START = /^\{\s*"t"\s*:/;
  function scan(text) {
    const src = String(text ?? "");
    const objs = [];
    let tail = -1;
    let i = 0;
    while (i < src.length) {
      const start = src.indexOf("{", i);
      if (start < 0) break;
      const found = tryParseObjectAt(src, start);
      if (found.ok) {
        objs.push(found.value);
        i = found.end;
        tail = -1;
        continue;
      }
      if (found.unclosed && PROTOCOL_OBJECT_START.test(src.slice(start))) {
        tail = start;
        break;
      }
      i = start + 1;
    }
    return { objs, tail };
  }
  function repair(s) {
    const src = String(s ?? "");
    const stack = [];
    const cuts = [];
    let inStr = false;
    let escp = false;
    const closers = () => stack.slice().reverse().map((c) => c === "{" ? "}" : "]").join("");
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (inStr) {
        if (escp) escp = false;
        else if (ch === "\\") escp = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === "{" || ch === "[") stack.push(ch);
      else if (ch === "}" || ch === "]") {
        stack.pop();
        cuts.push([i + 1, closers()]);
      } else if (ch === ",") cuts.push([i, closers()]);
    }
    const tries = [inStr ? src.slice(0, escp ? -1 : void 0).replace(/\\u[0-9a-fA-F]{0,3}$/, "") + '"' + closers() : src + closers()];
    for (let k = cuts.length - 1; k >= 0 && tries.length < 6; k--) tries.push(src.slice(0, cuts[k][0]) + cuts[k][1]);
    for (const candidate of tries) {
      try {
        return JSON.parse(candidate);
      } catch {
      }
    }
    return null;
  }
  function viewBlockFrom(o) {
    const block = { t: "view", kind: o.kind };
    if (o.kind === "draw") {
      block.svg = o.svg;
      if (typeof o.title === "string" && o.title.trim()) block.title = o.title;
      if (typeof o.alt === "string" && o.alt.trim()) block.alt = o.alt;
      return block;
    }
    if (o.kind === "steps") {
      block.steps = o.steps.map((step) => {
        const clean = {};
        if (typeof step.say === "string" && step.say) clean.say = step.say;
        if (typeof step.md === "string" && step.md) clean.md = step.md;
        if (typeof step.svg === "string" && step.svg) clean.svg = step.svg;
        return clean;
      });
      if (isSvgString(o.svg)) block.svg = o.svg;
      if (typeof o.title === "string" && o.title.trim()) block.title = o.title;
      if (typeof o.alt === "string" && o.alt.trim()) block.alt = o.alt;
      return block;
    }
    if (o.kind === "compare") {
      block.items = o.items.map((it) => ({ name: String(it.name) }));
      block.rows = o.rows.map((r) => ({
        aspect: String(r.aspect),
        values: (Array.isArray(r.values) ? r.values : []).map((v) => isScalar(v) ? String(v) : "")
      }));
      if (typeof o.bottom === "string" && o.bottom) block.bottom = o.bottom;
      if (typeof o.title === "string" && o.title.trim()) block.title = o.title;
      return block;
    }
    if (o.kind === "instance") {
      if (typeof o.code === "string" && o.code.trim()) {
        block.code = o.code;
        if (typeof o.lang === "string" && o.lang) block.lang = o.lang;
        if (typeof o.title === "string" && o.title.trim()) block.title = o.title;
        if (Array.isArray(o.marks)) {
          const marks = o.marks.filter((m) => isObject2(m) && Number.isInteger(m.line)).map((m) => ({ line: m.line, note: String(m.note ?? "") }));
          if (marks.length) block.marks = marks;
        }
        return block;
      }
      block.rows = o.rows.map((r) => ({ label: String(r.label), value: String(r.value) }));
      if (typeof o.title === "string" && o.title.trim()) block.title = o.title;
      return block;
    }
    block.tex = o.tex;
    if (typeof o.title === "string" && o.title.trim()) block.title = o.title;
    if (typeof o.read === "string" && o.read) block.read = o.read;
    if (Array.isArray(o.parts)) {
      const parts = o.parts.filter((p) => isObject2(p)).map((p) => ({ sym: String(p.sym ?? ""), means: String(p.means ?? "") }));
      if (parts.length) block.parts = parts;
    }
    return block;
  }
  function blockFrom(o) {
    if (!isObject2(o)) return null;
    if (o.t === "text" && typeof o.md === "string" && o.md.trim()) return { t: "text", md: o.md };
    if (o.t === "view" && !viewIssue(o)) return viewBlockFrom(o);
    if (o.t === "saved" && typeof o.path === "string" && o.path.trim()) {
      return { t: "saved", path: String(o.path), note: String(o.note || "") };
    }
    return null;
  }
  function toBlocks(objs, raw = "") {
    const blocks = [];
    for (const o of Array.isArray(objs) ? objs : []) {
      const block = blockFrom(o);
      if (block) blocks.push(block);
    }
    if (!blocks.length && typeof raw === "string" && raw.trim()) blocks.push({ t: "text", md: raw.trim() });
    return blocks;
  }
  var SVG_LIMIT_BYTES = 12 * 1024;

  // src/shared/starters.js
  var STARTER_COUNT = 100;
  var STARTER_PICK = 3;
  function pickStarters(count = STARTER_COUNT, pick = STARTER_PICK, random = Math.random) {
    const pool = Array.from({ length: count }, (_, i) => i);
    const take = Math.min(pick, count);
    for (let i = 0; i < take; i++) {
      const j = i + Math.floor(random() * (count - i));
      const tmp = pool[i];
      pool[i] = pool[j];
      pool[j] = tmp;
    }
    return pool.slice(0, take);
  }

  // src/shared/svg-source.js
  var SVG_NS = "http://www.w3.org/2000/svg";
  function startTagEnd(source, lt) {
    let quote = "";
    for (let i = lt + 1; i < source.length; i++) {
      const c = source[i];
      if (quote) {
        if (c === quote) quote = "";
      } else if (c === '"' || c === "'") {
        quote = c;
      } else if (c === ">") {
        return i;
      }
    }
    return -1;
  }
  function svgWithNamespace(source) {
    const raw = String(source ?? "");
    const lt = raw.indexOf("<");
    if (lt < 0) return raw;
    const gt = startTagEnd(raw, lt);
    if (gt < 0) return raw;
    const open = raw.slice(lt, gt + 1);
    if (!/^<svg\b/i.test(open)) return raw;
    if (/\sxmlns\s*=/.test(open)) return raw;
    const injected = open.replace(/^<svg\b/i, `<svg xmlns="${SVG_NS}"`);
    return raw.slice(0, lt) + injected + raw.slice(gt + 1);
  }
  function dedupeSvgAttrs(source) {
    const raw = String(source ?? "");
    let out = "";
    let i = 0;
    while (i < raw.length) {
      const lt = raw.indexOf("<", i);
      if (lt < 0) {
        out += raw.slice(i);
        break;
      }
      out += raw.slice(i, lt);
      if (raw.startsWith("<!--", lt)) {
        const end = raw.indexOf("-->", lt + 4);
        const stop = end < 0 ? raw.length : end + 3;
        out += raw.slice(lt, stop);
        i = stop;
        continue;
      }
      if (raw.startsWith("<![CDATA[", lt)) {
        const end = raw.indexOf("]]>", lt + 9);
        const stop = end < 0 ? raw.length : end + 3;
        out += raw.slice(lt, stop);
        i = stop;
        continue;
      }
      const gt = startTagEnd(raw, lt);
      if (gt < 0) {
        out += raw.slice(lt);
        break;
      }
      const tag = raw.slice(lt, gt + 1);
      i = gt + 1;
      if (/^<\s*[!?/]/.test(tag)) {
        out += tag;
        continue;
      }
      const seen = /* @__PURE__ */ new Set();
      const attrRe = /\s([^\s=/>]+)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/g;
      let result = "";
      let last = 0;
      let m;
      while (m = attrRe.exec(tag)) {
        result += tag.slice(last, m.index);
        const name = m[1];
        if (!seen.has(name)) {
          seen.add(name);
          result += m[0];
        }
        last = m.index + m[0].length;
      }
      result += tag.slice(last);
      out += result;
    }
    return out;
  }
  var BANNED_STYLE_PROPS = /* @__PURE__ */ new Set([
    "position",
    "inset",
    "inset-block",
    "inset-block-start",
    "inset-block-end",
    "inset-inline",
    "inset-inline-start",
    "inset-inline-end",
    "top",
    "right",
    "bottom",
    "left",
    "z-index",
    "width",
    "height",
    "min-width",
    "min-height",
    "max-width",
    "max-height",
    "overflow",
    "overflow-x",
    "overflow-y",
    "background",
    "background-image",
    "background-position",
    "background-size",
    "background-repeat",
    "background-origin",
    "background-clip",
    "background-attachment",
    "content"
  ]);
  var BANNED_STYLE_VALUE = /@import|expression\s*\(|javascript\s*:|vbscript\s*:|behavior\s*:|-moz-binding|image-set\s*\(|cross-fade\s*\(|element\s*\(/i;
  function splitStyleDeclarations(src) {
    const out = [];
    let cur = "";
    let quote = "";
    let escaped = false;
    let depth = 0;
    for (const ch of src) {
      if (quote) {
        cur += ch;
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === quote) quote = "";
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        cur += ch;
        continue;
      }
      if (ch === "(") depth++;
      else if (ch === ")" && depth > 0) depth--;
      if (ch === ";" && depth === 0) {
        out.push(cur);
        cur = "";
        continue;
      }
      cur += ch;
    }
    if (cur.trim()) out.push(cur);
    return out;
  }
  function sanitizeSvgStyle(value) {
    const kept = [];
    for (const decl of splitStyleDeclarations(String(value ?? ""))) {
      const idx = decl.indexOf(":");
      if (idx < 0) continue;
      const prop = decl.slice(0, idx).trim().toLowerCase();
      const val = decl.slice(idx + 1).trim();
      if (!prop || !val) continue;
      if (BANNED_STYLE_PROPS.has(prop) || BANNED_STYLE_VALUE.test(decl)) continue;
      kept.push(prop + ":" + val);
    }
    return kept.join(";");
  }
  function rewriteStartTagAttrs(tag) {
    const nameMatch = /^<\s*[^\s/>]+/.exec(tag);
    if (!nameMatch) return tag;
    let out = nameMatch[0];
    let i = nameMatch[0].length;
    const end = tag.length - 1;
    while (i < end) {
      const ch = tag[i];
      if (/\s/.test(ch)) {
        out += ch;
        i++;
        continue;
      }
      if (ch === "/" && i === end - 1) {
        out += ch;
        i++;
        continue;
      }
      let j = i;
      while (j < end && !/[\s=/>]/.test(tag[j])) j++;
      if (j === i) {
        out += ch;
        i++;
        continue;
      }
      out += tag.slice(i, j);
      i = j;
      while (i < end && /\s/.test(tag[i])) {
        out += tag[i];
        i++;
      }
      if (tag[i] !== "=") continue;
      out += "=";
      i++;
      while (i < end && /\s/.test(tag[i])) {
        out += tag[i];
        i++;
      }
      if (tag[i] === '"' || tag[i] === "'") {
        const q = tag[i];
        out += q;
        i++;
        while (i < end) {
          out += tag[i];
          if (tag[i] === q) {
            i++;
            break;
          }
          i++;
        }
      } else {
        let k = i;
        while (k < end && !/[\s>]/.test(tag[k]) && !(tag[k] === "/" && k === end - 1)) k++;
        out += '"' + tag.slice(i, k) + '"';
        i = k;
      }
    }
    return out + tag.slice(end);
  }
  function quoteUnquotedSvgAttrs(source) {
    const raw = String(source ?? "");
    let out = "";
    let i = 0;
    while (i < raw.length) {
      const lt = raw.indexOf("<", i);
      if (lt < 0) {
        out += raw.slice(i);
        break;
      }
      out += raw.slice(i, lt);
      if (raw.startsWith("<!--", lt)) {
        const end = raw.indexOf("-->", lt + 4);
        const stop = end < 0 ? raw.length : end + 3;
        out += raw.slice(lt, stop);
        i = stop;
        continue;
      }
      if (raw.startsWith("<![CDATA[", lt)) {
        const end = raw.indexOf("]]>", lt + 9);
        const stop = end < 0 ? raw.length : end + 3;
        out += raw.slice(lt, stop);
        i = stop;
        continue;
      }
      const gt = startTagEnd(raw, lt);
      if (gt < 0) {
        out += raw.slice(lt);
        break;
      }
      const tag = raw.slice(lt, gt + 1);
      i = gt + 1;
      out += /^<\s*[!?/]/.test(tag) ? tag : rewriteStartTagAttrs(tag);
    }
    return out;
  }
  function repairSvgSource(source) {
    let out = String(source ?? "").replace(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[\da-fA-F]+);)/g, "&amp;");
    for (let i = 0; i < 5; i++) {
      const next = out.replace(/(style="[^"<>]*?)="([^"<>]*?)"([^<>]*?>)/g, (m, before, value, rest) => before + ":" + value + '"' + rest);
      if (next === out) break;
      out = next;
    }
    return dedupeSvgAttrs(quoteUnquotedSvgAttrs(out));
  }

  // src/shared/job-wait.js
  var JOB_WAIT_TIMEOUT = 15 * 60 * 1e3;
  var sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  function unwrap(response) {
    if (response === void 0 || response === null) throw new Error("The learning service returned no response");
    if (response.ok === false) throw new Error(response.error?.message || "The learning service refused the request");
    return response.value;
  }
  var TIMEOUT = /* @__PURE__ */ Symbol("job-wait-timeout");
  async function waitForJob(api, jobId, onTick, options = {}) {
    const timeoutMs = options.timeoutMs ?? JOB_WAIT_TIMEOUT;
    const pollIntervalMs = options.pollIntervalMs ?? 380;
    const maxPollFailures = options.maxPollFailures ?? 5;
    let timer = null;
    let expired = false;
    const timeoutPromise = new Promise((resolve) => {
      timer = setTimeout(() => {
        expired = true;
        resolve(TIMEOUT);
      }, Math.max(0, timeoutMs));
    });
    const clearTimer = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };
    const timedOut = async () => {
      try {
        await api().cancelJob({ jobId });
      } catch {
      }
      const err = new Error("Timed out waiting for the model");
      err.code = "timeout";
      return err;
    };
    const race = async (promise) => {
      const value = await Promise.race([promise, timeoutPromise]);
      if (value === TIMEOUT || expired) throw await timedOut();
      return value;
    };
    const terminal = (status, result, error) => {
      if (status === "done") return result;
      const err = new Error(error || "cancelled");
      err.code = error || "error";
      throw err;
    };
    let text = "";
    let statusKey = "thinking";
    let outcome = null;
    let handle = null;
    try {
      if (typeof api()?.watchJob === "function") {
        try {
          handle = api().watchJob({ jobId });
          const iterator = typeof handle?.[Symbol.asyncIterator] === "function" ? handle[Symbol.asyncIterator]() : handle;
          for (; ; ) {
            const step = await race(iterator.next());
            if (step.done) break;
            const frame = step.value;
            if (!frame || typeof frame !== "object") continue;
            if (frame.type === "open" && frame.job) {
              text = frame.job.text || "";
              statusKey = frame.job.statusKey || statusKey;
              if (onTick) onTick(frame.job);
              if (frame.job.status !== "running") {
                outcome = { status: frame.job.status, result: frame.job.result, error: frame.job.error };
                break;
              }
            } else if (frame.type === "delta") {
              if (frame.reset) text = frame.delta || "";
              else text = (text || "") + (frame.delta || "");
              statusKey = frame.statusKey || statusKey;
              if (onTick) onTick({ id: jobId, status: "running", text, statusKey, result: null, error: null });
            } else if (frame.type === "done") {
              outcome = { status: "done", result: frame.result, error: null };
              break;
            } else if (frame.type === "error") {
              outcome = { status: "error", result: null, error: frame.error };
              break;
            }
          }
        } catch (e) {
          if (e && e.code === "timeout") throw e;
        } finally {
          try {
            handle?.dispose?.();
          } catch {
          }
          handle = null;
        }
      }
      if (outcome) return terminal(outcome.status, outcome.result, outcome.error);
      let failures = 0;
      for (; ; ) {
        let job;
        try {
          job = unwrap(await race(api().pollJob({ jobId })));
          failures = 0;
        } catch (e) {
          if (e && e.code === "timeout") throw e;
          failures++;
          if (failures >= maxPollFailures) {
            try {
              await api().cancelJob({ jobId });
            } catch {
            }
            throw e;
          }
          await race(sleep(pollIntervalMs));
          continue;
        }
        text = job.text || text;
        statusKey = job.statusKey || statusKey;
        if (onTick) onTick(job);
        if (job.status !== "running") return terminal(job.status, job.result, job.error);
        await race(sleep(pollIntervalMs));
      }
    } finally {
      clearTimer();
    }
  }

  // src/shared/change-stream.js
  function nextChangeCursor(since, frame) {
    if (!frame || typeof frame !== "object") return since;
    if (frame.type === "change") return frame.seq;
    if (frame.type === "hello" && frame.reset === true) return frame.seq;
    return since;
  }
  function changeFrameNeedsTopicRefresh(frame) {
    return !!frame && typeof frame === "object" && frame.type === "hello" && frame.reset === true;
  }

  // src/shared/marks.js
  function plainText(text) {
    return String(text ?? "").replace(/\s+/g, " ").trim();
  }
  function nearestIndexOf(full, needle, target) {
    if (!needle) return -1;
    let best = -1;
    let bestDistance = Infinity;
    let from = 0;
    for (; ; ) {
      const idx = full.indexOf(needle, from);
      if (idx < 0) break;
      const distance = Math.abs(idx - target);
      if (distance < bestDistance) {
        best = idx;
        bestDistance = distance;
      }
      from = idx + 1;
    }
    return best;
  }
  function locateMark(full, mark) {
    if (!mark) return null;
    const text = String(full ?? "");
    let a = Number(mark.start);
    let b = Number(mark.end);
    if (!Number.isFinite(a) || !Number.isFinite(b) || a < 0 || b < a) return null;
    if (plainText(text.slice(a, b)) !== plainText(mark.text)) {
      const needle = String(mark.text ?? "");
      a = nearestIndexOf(text, needle, Number.isFinite(a) ? a : 0);
      if (a < 0) return null;
      b = a + needle.length;
    }
    return [a, b];
  }
  function trimRange(full, start, end) {
    let a = Math.min(start, end);
    let b = Math.max(start, end);
    while (a < b && /\s/.test(full[a])) a++;
    while (b > a && /\s/.test(full[b - 1])) b--;
    return [a, b];
  }
  function mergeMarks(marks, full, start, end) {
    let a = start;
    let b = end;
    const keep = [];
    for (const mark of Array.isArray(marks) ? marks : []) {
      const loc = locateMark(full, mark);
      if (!loc) {
        keep.push(mark);
        continue;
      }
      if (loc[1] < a || loc[0] > b) keep.push(mark);
      else {
        a = Math.min(a, loc[0]);
        b = Math.max(b, loc[1]);
      }
    }
    const next = keep.concat([{ start: a, end: b, text: full.slice(a, b) }]).sort((x, y) => x.start - y.start);
    return { start: a, end: b, marks: next };
  }

  // src/host/remote.js
  var REMOTE_PACKAGE = "dsh-vibe-learning";
  var REMOTE_NAMESPACE = "vibeLearning";
  var REMOTE_METHODS = [
    "home",
    "getTopic",
    "createTopic",
    "deleteTopic",
    "setTopicModel",
    "setTopicPermission",
    "getSettings",
    "setSettings",
    "ask",
    "pollJob",
    "cancelJob",
    "updateQA",
    "deleteNote",
    "listFiles",
    "readFile",
    "generateSelfTest",
    "submitSelfTest",
    "addToReview",
    "listDue",
    "rateReview",
    "setReviewActive",
    "consumeOpen"
  ];
  var REMOTE_STREAM_METHODS = [
    "watchJob",
    "watchChanges"
  ];
  var ALL_REMOTE_METHODS = Object.freeze([...REMOTE_METHODS, ...REMOTE_STREAM_METHODS]);
  var codec = (name, parse) => ({
    mode: "strict",
    typeSymbol: `${REMOTE_PACKAGE}#${name}`,
    create: () => ({ parse })
  });
  var RESULT_CODEC = codec("Result", (value) => value);
  var INPUT_CODEC = codec("Input", (value) => {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("vibeLearning input must be an object");
    }
    return value;
  });
  function descriptor(method, stream = false) {
    return {
      id: `${REMOTE_PACKAGE}#${REMOTE_NAMESPACE}/${method}`,
      service: REMOTE_NAMESPACE,
      namespace: REMOTE_NAMESPACE,
      method,
      invocation: { kind: "direct" },
      ...stream ? { mode: "stream", cancellation: { parameter: "signal" } } : {},
      result: RESULT_CODEC,
      parameters: [{ name: "input", wire: "input", source: "json", codec: INPUT_CODEC }]
    };
  }
  var REMOTE_DESCRIPTORS = Object.freeze([
    ...REMOTE_METHODS.map((method) => descriptor(method, false)),
    ...REMOTE_STREAM_METHODS.map((method) => descriptor(method, true))
  ]);
  function createClientRemoteContribution() {
    return { package: REMOTE_PACKAGE, descriptors: REMOTE_DESCRIPTORS };
  }

  // src/client/dictionary.js
  var zh = {
    nav: "\u5B66\u4E60",
    title: "Vibe Learning",
    "home.placeholder": "\u60F3\u5B66\u4EC0\u4E48\uFF1F",
    "home.send": "\u5F00\u59CB",
    "home.myLearning": "\u6211\u7684\u5B66\u4E60",
    "home.models": "\u601D\u7EF4\u6A21\u578B",
    "home.preparing": "\u6B63\u5728\u51C6\u5907",
    "home.prepError": "\u51C6\u5907\u5931\u8D25",
    "home.questionCount": "{n} \u4E2A\u95EE\u9898",
    "home.reviewDue": "\u4ECA\u5929\u56DE\u6765\u770B\u770B",
    "home.reviewIntro": "\u6709\u51E0\u9053\u9898\u5230\u65F6\u95F4\u4E86\u3002\u5148\u81EA\u5DF1\u56DE\u5FC6\uFF0C\u518D\u770B\u7B54\u6848\u3002",
    "home.startReview": "\u5F00\u59CB\u590D\u4E60",
    "home.delete": "\u5220\u9664",
    "home.confirmDelete": "\u786E\u5B9A\u5220\u9664",
    "home.deleting": "\u6B63\u5728\u5220\u9664",
    "home.deleteFailed": "\u6CA1\u5220\u6389\uFF0C\u518D\u8BD5\u4E00\u6B21\u3002",
    "home.starter.0": "\u590D\u5229\u662F\u600E\u4E48\u8BA9\u94B1\u8D8A\u6EDA\u8D8A\u591A\u7684\uFF1F",
    "home.starter.1": "\u4E3A\u4EC0\u4E48 23 \u4E2A\u4EBA\u91CC\u5C31\u6709\u4E00\u534A\u591A\u7684\u53EF\u80FD\u6709\u4EBA\u540C\u4E00\u5929\u751F\u65E5\uFF1F",
    "home.starter.2": "\u4E3A\u4EC0\u4E48 0.999\u2026 \u7B49\u4E8E 1\uFF1F",
    "home.starter.3": "\u4E3A\u4EC0\u4E48\u8D1F\u8D1F\u5F97\u6B63\uFF1F",
    "home.starter.4": "\u4E00\u5F20\u7EB8\u5BF9\u6298 42 \u6B21\u4E3A\u4EC0\u4E48\u80FD\u8D85\u8FC7\u5730\u6708\u8DDD\u79BB\uFF1F",
    "home.starter.5": "\u4E3A\u4EC0\u4E48\u8D28\u6570\u6709\u65E0\u7A77\u591A\u4E2A\uFF1F",
    "home.starter.6": "\u4E3A\u4EC0\u4E48\u5706\u7684\u9762\u79EF\u662F \u03C0r\xB2\uFF1F",
    "home.starter.7": "\u5728\u5E73\u9762\u4E0A\uFF0C\u4E3A\u4EC0\u4E48\u4E09\u89D2\u5F62\u7684\u5185\u89D2\u548C\u662F 180\xB0\uFF1F",
    "home.starter.8": "\u4E3A\u4EC0\u4E48 0 \u7684\u9636\u4E58\u7B49\u4E8E 1\uFF1F",
    "home.starter.9": "\u4E3A\u4EC0\u4E48\u8FDE\u7EED\u5341\u6B21\u6CA1\u4E2D\u5956\uFF0C\u4E0B\u4E00\u6B21\u4E2D\u5956\u7684\u6982\u7387\u4E5F\u4E0D\u4F1A\u53D8\u5927\uFF1F",
    "home.starter.10": "\u4E3A\u4EC0\u4E48\u629B\u786C\u5E01\u629B\u5F97\u8D8A\u591A\uFF0C\u6B63\u9762\u6240\u5360\u7684\u6BD4\u4F8B\u8D8A\u63A5\u8FD1\u4E00\u534A\uFF1F",
    "home.starter.11": "\u4E3A\u4EC0\u4E48 \u22121 \u4E5F\u80FD\u5F00\u5E73\u65B9\uFF1F",
    "home.starter.12": "\u98DE\u673A\u4E3A\u4EC0\u4E48\u80FD\u98DE\u8D77\u6765\uFF1F",
    "home.starter.13": "\u4E3A\u4EC0\u4E48\u5929\u7A7A\u662F\u84DD\u8272\u7684\uFF1F",
    "home.starter.14": "\u4E3A\u4EC0\u4E48\u4F1A\u6709\u56DB\u5B63\uFF1F",
    "home.starter.15": "\u4E3A\u4EC0\u4E48\u4F1A\u6709\u6F6E\u6C50\uFF1F",
    "home.starter.16": "\u4FDD\u6E29\u676F\u4E3A\u4EC0\u4E48\u80FD\u4FDD\u6E29\uFF1F",
    "home.starter.17": "\u51B0\u5757\u4E3A\u4EC0\u4E48\u4F1A\u6D6E\u5728\u6C34\u4E0A\uFF1F",
    "home.starter.18": "\u4E3A\u4EC0\u4E48\u70ED\u7684\u4E1C\u897F\u4F1A\u81EA\u5DF1\u53D8\u51C9\uFF0C\u51C9\u7684\u4E1C\u897F\u4E0D\u4F1A\u81EA\u5DF1\u53D8\u70ED\uFF1F",
    "home.starter.19": "\u4E3A\u4EC0\u4E48\u536B\u661F\u4E0D\u4F1A\u6389\u4E0B\u6765\uFF1F",
    "home.starter.20": "\u4E3A\u4EC0\u4E48\u706B\u7BAD\u5728\u771F\u7A7A\u91CC\u4E5F\u80FD\u5F80\u524D\u98DE\uFF1F",
    "home.starter.21": "\u4E3A\u4EC0\u4E48\u5438\u7BA1\u80FD\u628A\u996E\u6599\u5438\u4E0A\u6765\uFF1F",
    "home.starter.22": "\u4E3A\u4EC0\u4E48\u51AC\u5929\u6478\u94C1\u6BD4\u6478\u6728\u5934\u51C9\uFF1F",
    "home.starter.23": "\u4E3A\u4EC0\u4E48\u9640\u87BA\u8F6C\u8D77\u6765\u5C31\u4E0D\u5012\uFF1F",
    "home.starter.24": "\u4E3A\u4EC0\u4E48\u5F69\u8679\u662F\u5F2F\u7684\uFF1F",
    "home.starter.25": "\u4E3A\u4EC0\u4E48\u6C34\u70E7\u5F00\u4EE5\u540E\u6E29\u5EA6\u5C31\u4E0D\u518D\u5347\u9AD8\uFF1F",
    "home.starter.26": "\u4E3A\u4EC0\u4E48\u661F\u661F\u4F1A\u4E00\u95EA\u4E00\u95EA\uFF1F",
    "home.starter.27": "\u80A5\u7682\u4E3A\u4EC0\u4E48\u80FD\u6D17\u6389\u6CB9\uFF1F",
    "home.starter.28": "\u76D0\u4E3A\u4EC0\u4E48\u80FD\u8BA9\u51B0\u5316\u5F97\u66F4\u5FEB\uFF1F",
    "home.starter.29": "\u94C1\u4E3A\u4EC0\u4E48\u4F1A\u751F\u9508\uFF1F",
    "home.starter.30": "\u5207\u6D0B\u8471\u4E3A\u4EC0\u4E48\u4F1A\u6D41\u6CEA\uFF1F",
    "home.starter.31": "\u4E3A\u4EC0\u4E48\u6C34\u80FD\u706D\u706B\uFF1F",
    "home.starter.32": "\u4E3A\u4EC0\u4E48\u4E0D\u9508\u94A2\u4E0D\u5BB9\u6613\u751F\u9508\uFF1F",
    "home.starter.33": "\u4E3A\u4EC0\u4E48\u94BB\u77F3\u548C\u94C5\u7B14\u82AF\u90FD\u662F\u78B3\uFF0C\u5374\u4E00\u4E2A\u786C\u4E00\u4E2A\u8F6F\uFF1F",
    "home.starter.34": "\u4E3A\u4EC0\u4E48\u7535\u6C60\u4F1A\u6CA1\u7535\uFF1F",
    "home.starter.35": "\u4E3A\u4EC0\u4E48\u7EAF\u6C34\u4E0D\u5BFC\u7535\uFF0C\u81EA\u6765\u6C34\u5374\u5BFC\u7535\uFF1F",
    "home.starter.36": "\u4E3A\u4EC0\u4E48\u6CB9\u548C\u6C34\u6DF7\u4E0D\u5230\u4E00\u8D77\uFF1F",
    "home.starter.37": "\u4E3A\u4EC0\u4E48\u6708\u4EAE\u603B\u662F\u540C\u4E00\u9762\u671D\u7740\u5730\u7403\uFF1F",
    "home.starter.38": "\u4E3A\u4EC0\u4E48\u767D\u5929\u770B\u4E0D\u5230\u661F\u661F\uFF1F",
    "home.starter.39": "\u4E3A\u4EC0\u4E48\u6052\u661F\u4F1A\u53D1\u5149\uFF1F",
    "home.starter.40": "\u4E3A\u4EC0\u4E48\u884C\u661F\u90FD\u662F\u5706\u7684\uFF1F",
    "home.starter.41": "\u4E3A\u4EC0\u4E48\u9ED1\u6D1E\u8FDE\u5149\u90FD\u9003\u4E0D\u51FA\u6765\uFF1F",
    "home.starter.42": "\u4E3A\u4EC0\u4E48\u591C\u7A7A\u662F\u9ED1\u7684\uFF1F",
    "home.starter.43": "\u4E3A\u4EC0\u4E48\u5929\u4F1A\u4E0B\u96E8\uFF1F",
    "home.starter.44": "\u4E3A\u4EC0\u4E48\u4F1A\u522E\u98CE\uFF1F",
    "home.starter.45": "\u6D77\u6C34\u4E3A\u4EC0\u4E48\u662F\u54B8\u7684\uFF1F",
    "home.starter.46": "\u4E3A\u4EC0\u4E48\u4F1A\u6709\u4E91\uFF1F",
    "home.starter.47": "\u4E3A\u4EC0\u4E48\u706B\u5C71\u4F1A\u55B7\u53D1\uFF1F",
    "home.starter.48": "\u4E3A\u4EC0\u4E48\u4F1A\u6709\u5730\u9707\uFF1F",
    "home.starter.49": "\u4E3A\u4EC0\u4E48\u5730\u7403\u4F1A\u6709\u78C1\u573A\uFF1F",
    "home.starter.50": "\u4E3A\u4EC0\u4E48\u5148\u770B\u5230\u95EA\u7535\u3001\u540E\u542C\u5230\u96F7\u58F0\uFF1F",
    "home.starter.51": "\u53F6\u5B50\u4E3A\u4EC0\u4E48\u662F\u7EFF\u8272\u7684\uFF1F",
    "home.starter.52": "\u75AB\u82D7\u4E3A\u4EC0\u4E48\u80FD\u9632\u75C5\uFF1F",
    "home.starter.53": "\u4E3A\u4EC0\u4E48\u51B7\u7684\u65F6\u5019\u4F1A\u53D1\u6296\uFF1F",
    "home.starter.54": "\u4E00\u68F5\u5927\u6811\u7684\u6728\u5934\u662F\u4ECE\u54EA\u513F\u6765\u7684\uFF1F",
    "home.starter.55": "\u4E3A\u4EC0\u4E48\u5FC3\u810F\u80FD\u81EA\u5DF1\u4E00\u76F4\u8DF3\uFF1F",
    "home.starter.56": "\u4E3A\u4EC0\u4E48\u4F24\u53E3\u4F1A\u81EA\u5DF1\u6B62\u8840\u3001\u957F\u597D\uFF1F",
    "home.starter.57": "\u4E3A\u4EC0\u4E48\u8840\u6DB2\u662F\u7EA2\u8272\u7684\uFF1F",
    "home.starter.58": "\u4E3A\u4EC0\u4E48\u6652\u4E86\u592A\u9633\u76AE\u80A4\u4F1A\u53D8\u9ED1\uFF1F",
    "home.starter.59": "\u4E3A\u4EC0\u4E48\u5207\u5F00\u7684\u82F9\u679C\u4F1A\u53D8\u9ED1\uFF1F",
    "home.starter.60": "\u4E3A\u4EC0\u4E48\u9C7C\u5728\u6C34\u91CC\u80FD\u547C\u5438\uFF1F",
    "home.starter.61": "\u4E3A\u4EC0\u4E48\u6297\u751F\u7D20\u6CBB\u4E0D\u597D\u611F\u5192\uFF1F",
    "home.starter.62": "\u4E3A\u4EC0\u4E48\u690D\u7269\u4F1A\u671D\u7740\u5149\u957F\uFF1F",
    "home.starter.63": "\u4E3A\u4EC0\u4E48\u611F\u5192\u4E86\u4F1A\u53D1\u70E7\uFF1F",
    "home.starter.64": "\u4E3A\u4EC0\u4E48\u81EA\u5DF1\u6320\u81EA\u5DF1\u4E0D\u75D2\uFF0C\u522B\u4EBA\u6320\u5C31\u75D2\uFF1F",
    "home.starter.65": "\u5927\u6A21\u578B\u662F\u600E\u4E48\u4E00\u4E2A\u5B57\u4E00\u4E2A\u5B57\u5199\u51FA\u56DE\u7B54\u7684\uFF1F",
    "home.starter.66": "\u7535\u8111\u4E3A\u4EC0\u4E48\u53EA\u7528 0 \u548C 1\uFF1F",
    "home.starter.67": "\u4E3A\u4EC0\u4E48\u7F51\u4E0A\u8F6C\u8D26\u522B\u4EBA\u6539\u4E0D\u4E86\uFF1F",
    "home.starter.68": "\u641C\u7D22\u5F15\u64CE\u4E3A\u4EC0\u4E48\u80FD\u4E00\u4E0B\u5B50\u627E\u5230\u7F51\u9875\uFF1F",
    "home.starter.69": "\u6587\u4EF6\u538B\u7F29\u4E3A\u4EC0\u4E48\u80FD\u8BA9\u5B83\u53D8\u5C0F\uFF1F",
    "home.starter.70": "\u4E3A\u4EC0\u4E48 0.1 + 0.2 \u5728\u7535\u8111\u91CC\u4E0D\u7B49\u4E8E 0.3\uFF1F",
    "home.starter.71": "\u4E3A\u4EC0\u4E48\u5BC6\u7801\u4E0D\u80FD\u76F4\u63A5\u5B58\u539F\u6587\uFF1F",
    "home.starter.72": "\u4E3A\u4EC0\u4E48\u7535\u8111\u5220\u6389\u7684\u6587\u4EF6\u8FD8\u80FD\u627E\u56DE\u6765\uFF1F",
    "home.starter.73": "\u4E3A\u4EC0\u4E48\u54C8\u5E0C\u8868\u67E5\u4E1C\u897F\u90A3\u4E48\u5FEB\uFF1F",
    "home.starter.74": "\u4E3A\u4EC0\u4E48\u540C\u4E00\u4E2A\u7F51\u9875\u7B2C\u4E8C\u6B21\u6253\u5F00\u66F4\u5FEB\uFF1F",
    "home.starter.75": "\u4E3A\u4EC0\u4E48\u9AD8\u538B\u7535\u8981\u7528\u90A3\u4E48\u9AD8\u7684\u7535\u538B\u6765\u9001\u7535\uFF1F",
    "home.starter.76": "\u4E3A\u4EC0\u4E48\u98DE\u673A\u7A97\u6237\u662F\u5706\u89D2\u7684\uFF1F",
    "home.starter.77": "\u4E3A\u4EC0\u4E48\u51B0\u7BB1\u80FD\u628A\u91CC\u9762\u7684\u70ED\u642C\u5230\u5916\u9762\uFF1F",
    "home.starter.78": "\u4E3A\u4EC0\u4E48\u8F6E\u80CE\u4E0A\u6709\u82B1\u7EB9\uFF1F",
    "home.starter.79": "\u4E3A\u4EC0\u4E48\u6469\u5929\u5927\u697C\u80FD\u5728\u5927\u98CE\u4E2D\u7AD9\u7740\uFF1F",
    "home.starter.80": "\u4E3A\u4EC0\u4E48\u6865\u6881\u8981\u7559\u4F38\u7F29\u7F1D\uFF1F",
    "home.starter.81": "\u4E3A\u4EC0\u4E48\u4FDD\u9669\u516C\u53F8\u80FD\u8D5A\u94B1\uFF1F",
    "home.starter.82": "\u4E3A\u4EC0\u4E48\u94F6\u884C\u6700\u6015\u5927\u5BB6\u4E00\u8D77\u53D6\u94B1\uFF1F",
    "home.starter.83": "\u4E3A\u4EC0\u4E48\u5206\u5DE5\u80FD\u8BA9\u6240\u6709\u4EBA\u66F4\u5BCC\uFF1F",
    "home.starter.84": "\u4E3A\u4EC0\u4E48\u540C\u6837\u7684\u5496\u5561\u5728\u673A\u573A\u6BD4\u8857\u8FB9\u8D35\u5F88\u591A\uFF1F",
    "home.starter.85": "\u4E3A\u4EC0\u4E48\u5546\u5BB6\u7231\u641E\u300C\u7B2C\u4E8C\u4EF6\u534A\u4EF7\u300D\uFF1F",
    "home.starter.86": "\u4E3A\u4EC0\u4E48\u592E\u884C\u52A0\u606F\u80FD\u538B\u4F4F\u7269\u4EF7\uFF1F",
    "home.starter.87": "\u4E3A\u4EC0\u4E48\u9EC4\u725B\u80FD\u8D5A\u5230\u94B1\uFF1F",
    "home.starter.88": "\u4E3A\u4EC0\u4E48\u7ADE\u62CD\u8D62\u4E86\u7684\u4EBA\u5E38\u89C9\u5F97\u4E8F\u4E86\uFF1F",
    "home.starter.89": "\u4E3A\u4EC0\u4E48\u9694\u51E0\u5929\u590D\u4E60\u4E00\u6B21\u53CD\u800C\u8BB0\u5F97\u66F4\u7262\uFF1F",
    "home.starter.90": "\u4E3A\u4EC0\u4E48\u6211\u4EEC\u4F1A\u62D6\u5EF6\uFF1F",
    "home.starter.91": "\u4E3A\u4EC0\u4E48\u6211\u4EEC\u66F4\u5BB9\u6613\u8BB0\u4F4F\u5F00\u5934\u548C\u7ED3\u5C3E\uFF1F",
    "home.starter.92": "\u4E3A\u4EC0\u4E48\u8D8A\u4E0D\u60F3\u53BB\u60F3\u67D0\u4EF6\u4E8B\uFF0C\u5B83\u8D8A\u4F1A\u5192\u51FA\u6765\uFF1F",
    "home.starter.93": "\u4E3A\u4EC0\u4E48\u6211\u4EEC\u603B\u89C9\u5F97\u81EA\u5DF1\u662F\u5BF9\u7684\uFF1F",
    "home.starter.94": "\u4E3A\u4EC0\u4E48\u4EBA\u8D8A\u591A\uFF0C\u8D8A\u6CA1\u4EBA\u51FA\u624B\u5E2E\u5FD9\uFF1F",
    "home.starter.95": "\u4E3A\u4EC0\u4E48\u6709\u4E9B\u548C\u5F26\u542C\u8D77\u6765\u597D\u542C\uFF1F",
    "home.starter.96": "\u4E3A\u4EC0\u4E48\u542C\u81EA\u5DF1\u7684\u5F55\u97F3\u4F1A\u89C9\u5F97\u96BE\u542C\uFF1F",
    "home.starter.97": "\u4E3A\u4EC0\u4E48\u65E9\u671F\u6587\u660E\u5927\u591A\u53D1\u6E90\u5728\u5927\u6CB3\u65C1\u8FB9\uFF1F",
    "home.starter.98": "\u4E3A\u4EC0\u4E48\u5B69\u5B50\u5B66\u8BF4\u8BDD\u6BD4\u5927\u4EBA\u5B66\u5916\u8BED\u5BB9\u6613\uFF1F",
    "home.starter.99": "\u4E3A\u4EC0\u4E48\u6211\u4EEC\u89C9\u5F97\u5BF9\u79F0\u7684\u8138\u597D\u770B\uFF1F",
    "common.backHome": "\u8FD4\u56DE\u5B66\u4E60\u9996\u9875",
    "common.back": "\u8FD4\u56DE",
    "common.close": "\u5173\u95ED",
    "common.cancel": "\u53D6\u6D88",
    "common.save": "\u4FDD\u5B58",
    "common.saving": "\u4FDD\u5B58\u4E2D\u2026",
    "common.saved": "\u5DF2\u4FDD\u5B58",
    "common.loading": "\u52A0\u8F7D\u4E2D\u2026",
    "common.retry": "\u91CD\u8BD5",
    "common.stop": "\u505C\u6B62",
    "common.send": "\u53D1\u9001",
    "common.delete": "\u5220\u9664",
    "common.confirmDelete": "\u786E\u5B9A\u5220\u9664",
    "common.failed": "\u64CD\u4F5C\u5931\u8D25\u3002",
    "common.loadFailed": "\u52A0\u8F7D\u5931\u8D25\u3002",
    "common.networkError": "\u8FDE\u4E0D\u4E0A\u5B66\u4E60\u670D\u52A1\u3002",
    "common.jobFailed": "\u56DE\u7B54\u5931\u8D25\u3002",
    "common.cancelled": "\u5DF2\u505C\u6B62\u3002",
    "common.today": "\u4ECA\u5929",
    "common.none": "\u65E0",
    "common.crash": "\u8FD9\u90E8\u5206\u5185\u5BB9\u663E\u793A\u4E0D\u51FA\u6765\u3002",
    "topic.placeholder": "\u60F3\u5230\u4EC0\u4E48\u5C31\u95EE",
    "topic.placeholderRetell": "\u7528\u81EA\u5DF1\u7684\u8BDD\u8BB2\u8BB2",
    "topic.placeholderNote": "\u8FFD\u95EE\u2026",
    "topic.noteDraft": "\u60F3\u95EE\u8FD9\u6BB5\u4EC0\u4E48\uFF1F",
    "topic.toc": "\u76EE\u5F55",
    "topic.retellGroup": "\u590D\u8FF0",
    "topic.backToRoot": "\u56DE\u5230\u5F00\u5934\u90A3\u4E00\u9875",
    "topic.ask": "\u95EE",
    "topic.mark": "\u6807\u8BB0",
    "topic.unmark": "\u53D6\u6D88\u6807\u8BB0",
    "topic.newNote": "\u95EE\u8FD9\u6BB5",
    "topic.noteOpen": "\u70B9\u4E00\u4E0B\u5C55\u5F00\u6210\u6574\u9875",
    "topic.rail": "\u7B14\u8BB0",
    "topic.savedFiles": "\u5DF2\u5B58\u5165\u8D44\u6599\uFF1A{name}",
    "topic.auto": "\u81EA\u52A8",
    "topic.lineNote": "\u7B2C {n} \u884C\uFF1A{note}",
    "topic.selfTest": "\u81EA\u6D4B",
    "topic.retell": "\u590D\u8FF0",
    "topic.keep": "\u6536\u8FDB\u601D\u7EF4\u6A21\u578B",
    "topic.kept": "\u5DF2\u6536\u8FDB\u601D\u7EF4\u6A21\u578B",
    "topic.addReview": "\u52A0\u5165\u590D\u4E60",
    "topic.inReview": "\u5DF2\u52A0\u5165\u590D\u4E60",
    "topic.retellHint": "\u7528\u81EA\u5DF1\u7684\u8BDD\u8BB2\u8BB2\u8FD9\u4E2A\u56DE\u7B54\u91CC\u7684\u6A21\u578B\uFF1BAI \u4F1A\u628A\u5B83\u753B\u51FA\u6765\u5E76\u7EA0\u6B63\u3002",
    "topic.retellSource": "\u770B\u539F\u56DE\u7B54",
    "topic.retellOf": "\u590D\u8FF0\u300C{q}\u300D",
    "topic.retellTitle": "\u590D\u8FF0",
    "topic.retellStart": "\u6211\u6765\u8BB2\u8BB2\uFF1A",
    "topic.answerInterrupted": "\u56DE\u7B54\u4E2D\u65AD\u4E86\uFF0C\u4E0A\u9762\u662F\u6536\u5230\u7684\u90E8\u5206\u3002",
    "topic.files": "\u8D44\u6599",
    "topic.noFiles": "\u8FD8\u6CA1\u6709\u4FDD\u5B58\u7684\u8D44\u6599\u3002",
    "topic.settings": "\u8BBE\u7F6E",
    "settings.defaultsHint": "\u8FD9\u91CC\u7684\u9ED8\u8BA4\u8BBE\u7F6E\u53EA\u7528\u4E8E\u4E4B\u540E\u65B0\u5EFA\u7684\u4E3B\u9898\uFF1B\u5DF2\u6709\u4E3B\u9898\u4ECD\u4EE5\u5404\u81EA\u300C\u8BBE\u7F6E\u300D\u91CC\u7684\u4E3A\u51C6\u3002",
    "settings.saved": "\u9ED8\u8BA4\u8BBE\u7F6E\u5DF2\u4FDD\u5B58\u3002",
    "topic.model": "\u6A21\u578B",
    "topic.modelDefault": "\u8DDF\u968F DSH \u9ED8\u8BA4",
    "topic.effort": "\u63A8\u7406\u5F3A\u5EA6",
    "topic.provider": "\u63D0\u4F9B\u65B9",
    "topic.permission": "\u8BFB\u53D6\u6743\u9650",
    "topic.permissionHint": "\u53EA\u5F71\u54CD\u8FD9\u4E2A\u5B66\u4E60\u4E3B\u9898\u7684\u540E\u7EED\u56DE\u7B54\u3002\u6388\u6743\u968F\u65F6\u53EF\u4EE5\u64A4\u9500\u3002",
    "topic.perm.project": "\u4EC5\u672C\u9879\u76EE\u8D44\u6599",
    "topic.perm.folders": "\u6307\u5B9A\u6587\u4EF6\u5939",
    "topic.perm.computer": "\u6574\u53F0\u7535\u8111\uFF08\u4ECD\u5C4F\u853D\u5BC6\u94A5\u4E0E DSH \u51ED\u636E\uFF09",
    "topic.addFolder": "\u6DFB\u52A0\u6587\u4EF6\u5939",
    "topic.folderPlaceholder": "\u6587\u4EF6\u5939\u8DEF\u5F84",
    "topic.remove": "\u79FB\u9664",
    "topic.permissionSaved": "\u6743\u9650\u5DF2\u4FDD\u5B58\u3002",
    "topic.sources": "\u6765\u6E90",
    "topic.map": "\u5730\u56FE",
    "topic.mapEmpty": "\u8FD8\u6CA1\u6709\u95EE\u9898\u3002",
    "topic.color": "\u989C\u8272",
    "topic.noColor": "\u4E0D\u6807\u8272",
    "topic.color.red": "\u7EA2\u8272",
    "topic.color.orange": "\u6A59\u8272",
    "topic.color.yellow": "\u9EC4\u8272",
    "topic.color.green": "\u7EFF\u8272",
    "topic.color.teal": "\u9752\u8272",
    "topic.color.blue": "\u84DD\u8272",
    "topic.color.purple": "\u7D2B\u8272",
    "topic.color.pink": "\u7C89\u8272",
    "topic.color.gray": "\u7070\u8272",
    "topic.selfTestTitle": "\u81EA\u6D4B",
    "topic.selfTestIntro": "\u6839\u636E\u8FD9\u4E2A\u56DE\u7B54\u751F\u6210 2\u20134 \u9053\u9898\u3002",
    "topic.submitTest": "\u63D0\u4EA4",
    "topic.grading": "\u6B63\u5728\u6279\u6539\u2026",
    "topic.correct": "\u7B54\u5BF9\u4E86",
    "topic.incorrect": "\u7B54\u9519\u4E86",
    "topic.correctAnswer": "\u6B63\u786E\u7B54\u6848",
    "topic.yourAnswer": "\u4F60\u7684\u7B54\u6848",
    "topic.modelAnswer": "\u53C2\u8003\u7B54\u6848",
    "topic.quizFailed": "\u6CA1\u80FD\u751F\u6210\u81EA\u6D4B\u9898\u3002",
    "topic.quizChoose": "\u9009\u4E00\u4E2A",
    "topic.quizShort": "\u5199\u4E00\u4E24\u53E5",
    "topic.quizAgain": "\u518D\u8003\u4E00\u6B21",
    "topic.quizClose": "\u6536\u8D77",
    "topic.quizSubmitted": "\u81EA\u6D4B\u5DF2\u6279\u6539\u3002\u9519\u9898\u5DF2\u7ECF\u52A0\u5165\u590D\u4E60\u3002",
    "topic.quizNoWrong": "\u90FD\u7B54\u5BF9\u4E86\u3002",
    "topic.quizNeedAnswer": "\u8BF7\u5148\u56DE\u7B54\u6240\u6709\u9898\u76EE\u3002",
    "topic.retellCreate": "\u5F00\u4E00\u9875\u590D\u8FF0",
    "topic.jobThinking": "\u5728\u60F3",
    "topic.jobWriting": "\u5728\u5199",
    "topic.jobResearching": "\u5728\u67E5\u8D44\u6599",
    "topic.jobPreparing": "\u6B63\u5728\u51C6\u5907\u8FD9\u4E2A\u4E3B\u9898",
    "topic.prepFailed": "\u4E3B\u9898\u51C6\u5907\u5931\u8D25\uFF1A",
    "topic.noTopic": "\u627E\u4E0D\u5230\u8FD9\u4E2A\u5B66\u4E60\u4E3B\u9898\u3002",
    "topic.settingsSaved": "\u5DF2\u4FDD\u5B58\u3002",
    "topic.modelUnavailable": "\u5F53\u524D\u6CA1\u6709\u53EF\u7528\u7684 DSH \u6A21\u578B\u914D\u7F6E\u3002",
    "topic.modelUnavailableOption": "\u5DF2\u914D\u7F6E\uFF08\u5F53\u524D\u4E0D\u53EF\u7528\uFF09",
    "topic.fileOpenFailed": "\u6253\u4E0D\u5F00\u8FD9\u4E2A\u6587\u4EF6\u3002",
    "topic.fileTooLarge": "\u6587\u4EF6\u592A\u5927\u3002",
    "topic.retellExisting": "\u590D\u8FF0\u8FD9\u4E2A\u56DE\u7B54",
    "topic.backToSource": "\u56DE\u5230\u539F\u6587",
    "topic.backToRetell": "\u56DE\u5230\u590D\u8FF0",
    "topic.noSource": "\u539F\u6765\u7684\u56DE\u7B54\u627E\u4E0D\u5230\u4E86\u3002",
    "topic.relatedTo": "\u51FA\u81EA\u300C{q}\u300D",
    "review.title": "\u4ECA\u5929\u56DE\u6765\u770B\u770B",
    "review.intro": "\u5148\u81EA\u5DF1\u56DE\u5FC6\uFF0C\u518D\u663E\u793A\u7B54\u6848\u3002",
    "review.nothingDue": "\u73B0\u5728\u6CA1\u6709\u5230\u671F\u7684\u590D\u4E60\u3002",
    "review.showAnswer": "\u663E\u793A\u7B54\u6848",
    "review.hideAnswer": "\u6536\u8D77\u7B54\u6848",
    "review.again": "\u5FD8\u8BB0",
    "review.hard": "\u6A21\u7CCA",
    "review.good": "\u8BB0\u5F97",
    "review.done": "\u8FD9\u7EC4\u590D\u4E60\u5B8C\u4E86\u3002",
    "review.nextBatch": "\u518D\u6765\u51E0\u9053",
    "review.source": "\u6765\u81EA\u300C{title}\u300D",
    "review.loadFailed": "\u6CA1\u80FD\u8BFB\u53D6\u590D\u4E60\u5185\u5BB9\u3002",
    "review.back": "\u56DE\u5230\u5B66\u4E60\u9996\u9875",
    "review.progress": "\u7B2C {n} \u9053",
    "review.ratingHint": "\u9009\u4E00\u4E2A\uFF1A\u5FD8\u8BB0 / \u6A21\u7CCA / \u8BB0\u5F97",
    "review.answerHint": "\u60F3\u4E0D\u8D77\u6765\u4E5F\u6CA1\u5173\u7CFB\uFF0C\u5148\u663E\u793A\u7B54\u6848\u3002",
    "review.shortPrompt": "\u5148\u5728\u5FC3\u91CC\u56DE\u5FC6\u4E00\u4E0B\uFF0C\u518D\u663E\u793A\u7B54\u6848\u3002",
    "review.pause": "\u6682\u505C",
    "review.resume": "\u6062\u590D",
    "review.paused": "\u5DF2\u6682\u505C {n}",
    "review.showPaused": "\u5DF2\u6682\u505C\u7684\u590D\u4E60",
    "review.hidePaused": "\u8FD4\u56DE\u590D\u4E60",
    "review.noPaused": "\u6CA1\u6709\u5DF2\u6682\u505C\u7684\u590D\u4E60\u9879\u3002",
    "review.pausedHint": "\u8FD9\u4E9B\u590D\u4E60\u9879\u5DF2\u6682\u505C\uFF0C\u5230\u671F\u4E5F\u4E0D\u4F1A\u63D0\u9192\u3002",
    "toast.reviewAdded": "\u5DF2\u52A0\u5165\u590D\u4E60\u3002",
    "toast.reviewScheduled": "\u5DF2\u5B89\u6392\u590D\u4E60\u3002",
    "toast.copied": "\u5DF2\u590D\u5236\u3002",
    "toast.linkCopied": "\u94FE\u63A5\u5DF2\u590D\u5236\u3002",
    "toast.keepOn": "\u5DF2\u6536\u8FDB\u601D\u7EF4\u6A21\u578B\u3002",
    "toast.keepOff": "\u5DF2\u79FB\u51FA\u601D\u7EF4\u6A21\u578B\u3002",
    "toast.noteDeleted": "\u5907\u6CE8\u5DF2\u5220\u9664\u3002",
    "toast.modelSaved": "\u6A21\u578B\u5DF2\u4FDD\u5B58\u3002",
    "toast.permissionSaved": "\u6743\u9650\u5DF2\u4FDD\u5B58\u3002",
    "toast.marked": "\u5DF2\u6807\u8BB0\u3002",
    "toast.unmarked": "\u5DF2\u53D6\u6D88\u6807\u8BB0\u3002",
    "toast.copiedLink": "\u5DF2\u590D\u5236\u94FE\u63A5\u3002",
    "sidebar.dot": "\u6709\u5F85\u590D\u4E60\u5185\u5BB9"
  };
  var en = {
    nav: "Learning",
    title: "Vibe Learning",
    "home.placeholder": "What do you want to learn?",
    "home.send": "Start",
    "home.myLearning": "My learning",
    "home.models": "Mental models",
    "home.preparing": "Preparing",
    "home.prepError": "Preparation failed",
    "home.questionCount": "{n} questions",
    "home.reviewDue": "Revisit today",
    "home.reviewIntro": "A few questions are due. Recall first, then reveal the answer.",
    "home.startReview": "Start review",
    "home.delete": "Delete",
    "home.confirmDelete": "Confirm delete",
    "home.deleting": "Deleting",
    "home.deleteFailed": "Could not delete. Try again.",
    "home.starter.0": "How does compound interest make money grow?",
    "home.starter.1": "Why is there a better than 50% chance that two people in a group of 23 share a birthday?",
    "home.starter.2": "Why does 0.999\u2026 equal 1?",
    "home.starter.3": "Why is a negative times a negative positive?",
    "home.starter.4": "Why does a sheet of paper folded 42 times reach beyond the Moon?",
    "home.starter.5": "Why are there infinitely many prime numbers?",
    "home.starter.6": "Why is the area of a circle \u03C0r\xB2?",
    "home.starter.7": "Why do the angles of a triangle add up to 180\xB0?",
    "home.starter.8": "Why does 0! equal 1?",
    "home.starter.9": "Why doesn't a ticket become more likely to win after ten losses in a row?",
    "home.starter.10": "Why does the proportion of heads get closer to one half the more times you flip a coin?",
    "home.starter.11": "Why can you take the square root of \u22121?",
    "home.starter.12": "Why can airplanes fly?",
    "home.starter.13": "Why is the sky blue?",
    "home.starter.14": "Why do we have seasons?",
    "home.starter.15": "Why do we have tides?",
    "home.starter.16": "Why can a thermos keep things hot or cold?",
    "home.starter.17": "Why does ice float on water?",
    "home.starter.18": "Why do hot things cool down on their own, while cold things don't warm up on their own?",
    "home.starter.19": "Why doesn't a satellite fall down?",
    "home.starter.20": "Why can a rocket fly in a vacuum?",
    "home.starter.21": "Why can you drink through a straw?",
    "home.starter.22": "Why does metal feel colder than wood in winter?",
    "home.starter.23": "Why does a spinning top stay upright?",
    "home.starter.24": "Why is a rainbow curved?",
    "home.starter.25": "Why does boiling water stop getting hotter?",
    "home.starter.26": "Why do stars twinkle?",
    "home.starter.27": "Why does soap wash away oil?",
    "home.starter.28": "Why does salt make ice melt faster?",
    "home.starter.29": "Why does iron rust?",
    "home.starter.30": "Why do onions make you cry?",
    "home.starter.31": "Why does water put out fire?",
    "home.starter.32": "Why doesn't stainless steel rust?",
    "home.starter.33": "Why are diamond and pencil lead both carbon, yet one is hard and the other soft?",
    "home.starter.34": "Why does a battery run out?",
    "home.starter.35": "Why doesn't pure water conduct electricity while tap water does?",
    "home.starter.36": "Why don't oil and water mix?",
    "home.starter.37": "Why does the Moon always show the same face to Earth?",
    "home.starter.38": "Why can't we see stars during the day?",
    "home.starter.39": "Why do stars shine?",
    "home.starter.40": "Why are planets round?",
    "home.starter.41": "Why can't even light escape a black hole?",
    "home.starter.42": "Why is the night sky dark?",
    "home.starter.43": "Why does it rain?",
    "home.starter.44": "Why does the wind blow?",
    "home.starter.45": "Why is the sea salty?",
    "home.starter.46": "Why are there clouds?",
    "home.starter.47": "Why do volcanoes erupt?",
    "home.starter.48": "Why are there earthquakes?",
    "home.starter.49": "Why does Earth have a magnetic field?",
    "home.starter.50": "Why do you see lightning before you hear thunder?",
    "home.starter.51": "Why are leaves green?",
    "home.starter.52": "Why do vaccines prevent disease?",
    "home.starter.53": "Why do you shiver when you're cold?",
    "home.starter.54": "Where does the wood in a big tree come from?",
    "home.starter.55": "Why does the heart keep beating on its own?",
    "home.starter.56": "Why does a wound stop bleeding and heal on its own?",
    "home.starter.57": "Why is blood red?",
    "home.starter.58": "Why does skin darken in the sun?",
    "home.starter.59": "Why does a cut apple turn brown?",
    "home.starter.60": "Why can fish breathe in water?",
    "home.starter.61": "Why don't antibiotics cure a cold?",
    "home.starter.62": "Why do plants grow toward the light?",
    "home.starter.63": "Why do you get a fever when you catch a cold?",
    "home.starter.64": "Why can't you tickle yourself, though someone else can?",
    "home.starter.65": "How does a language model write an answer token by token?",
    "home.starter.66": "Why do computers use only 0 and 1?",
    "home.starter.67": "Why can't anyone tamper with an online bank transfer?",
    "home.starter.68": "How does a search engine find a page in an instant?",
    "home.starter.69": "Why does file compression make a file smaller?",
    "home.starter.70": "Why doesn't 0.1 + 0.2 equal 0.3 on a computer?",
    "home.starter.71": "Why shouldn't passwords be stored as plain text?",
    "home.starter.72": "Why can a deleted file still be recovered?",
    "home.starter.73": "Why is a hash table so fast at lookups?",
    "home.starter.74": "Why does the same web page load faster the second time?",
    "home.starter.75": "Why do power lines use such high voltages?",
    "home.starter.76": "Why are airplane windows rounded?",
    "home.starter.77": "How does a refrigerator move heat from the inside to the outside?",
    "home.starter.78": "Why do tires have tread?",
    "home.starter.79": "Why can a skyscraper stand in a strong wind?",
    "home.starter.80": "Why do bridges have expansion joints?",
    "home.starter.81": "Why can an insurance company make money?",
    "home.starter.82": "Why is a bank so afraid of everyone withdrawing at once?",
    "home.starter.83": "Why can the division of labor make everyone richer?",
    "home.starter.84": "Why is the same coffee so much more expensive at the airport than on the street?",
    "home.starter.85": "Why do stores love \u201Cbuy one, get the second one half off\u201D?",
    "home.starter.86": "Why can a central bank's rate hike bring prices down?",
    "home.starter.87": "Why can ticket scalpers make money?",
    "home.starter.88": "Why does the winner of an auction often feel cheated?",
    "home.starter.89": "Why does reviewing every few days make it stick better?",
    "home.starter.90": "Why do we procrastinate?",
    "home.starter.91": "Why do we remember the beginning and the end better than the middle?",
    "home.starter.92": "Why does the thing you try not to think about keep popping into your head?",
    "home.starter.93": "Why do we always think we're right?",
    "home.starter.94": "Why is no one helping when there are more people around?",
    "home.starter.95": "Why do some chords sound good?",
    "home.starter.96": "Why does your own recorded voice sound bad?",
    "home.starter.97": "Why did early civilizations mostly arise along big rivers?",
    "home.starter.98": "Why do children learn to speak more easily than adults learn a foreign language?",
    "home.starter.99": "Why do we find symmetrical faces attractive?",
    "common.backHome": "Back to learning home",
    "common.back": "Back",
    "common.close": "Close",
    "common.cancel": "Cancel",
    "common.save": "Save",
    "common.saving": "Saving\u2026",
    "common.saved": "Saved",
    "common.loading": "Loading\u2026",
    "common.retry": "Retry",
    "common.stop": "Stop",
    "common.send": "Send",
    "common.delete": "Delete",
    "common.confirmDelete": "Confirm delete",
    "common.failed": "Something went wrong.",
    "common.loadFailed": "Could not load.",
    "common.networkError": "Could not reach the learning service.",
    "common.jobFailed": "The answer failed.",
    "common.cancelled": "Stopped.",
    "common.today": "Today",
    "common.none": "None",
    "common.crash": "This part could not be displayed.",
    "topic.placeholder": "Ask anything",
    "topic.placeholderRetell": "Explain it in your own words",
    "topic.placeholderNote": "Ask a follow-up\u2026",
    "topic.noteDraft": "What would you like to ask about this?",
    "topic.toc": "Contents",
    "topic.retellGroup": "Retells",
    "topic.backToRoot": "Back to the first page",
    "topic.ask": "Ask",
    "topic.mark": "Highlight",
    "topic.unmark": "Remove highlight",
    "topic.newNote": "Ask about this",
    "topic.noteOpen": "Click to open the full page",
    "topic.rail": "Notes",
    "topic.savedFiles": "Saved to files: {name}",
    "topic.auto": "Auto",
    "topic.lineNote": "Line {n}: {note}",
    "topic.selfTest": "Self-test",
    "topic.retell": "Retell",
    "topic.keep": "Keep as mental model",
    "topic.kept": "Kept as mental model",
    "topic.addReview": "Add to review",
    "topic.inReview": "In review",
    "topic.retellHint": "Explain the model in your own words; AI will draw it and correct it.",
    "topic.retellSource": "View original answer",
    "topic.retellOf": "Retell \u201C{q}\u201D",
    "topic.retellTitle": "Retell",
    "topic.retellStart": "Here is how I understand it: ",
    "topic.answerInterrupted": "The answer was interrupted; only the received part is shown.",
    "topic.files": "Resources",
    "topic.noFiles": "No saved resources yet.",
    "topic.settings": "Settings",
    "settings.defaultsHint": "These defaults apply to topics created afterwards; existing topics keep their own Settings.",
    "settings.saved": "Defaults saved.",
    "topic.model": "Model",
    "topic.modelDefault": "Follow DSH default",
    "topic.effort": "Reasoning effort",
    "topic.provider": "Provider",
    "topic.permission": "Read access",
    "topic.permissionHint": "Only affects later answers in this topic. You can revoke it at any time.",
    "topic.perm.project": "Topic materials only",
    "topic.perm.folders": "Selected folders",
    "topic.perm.computer": "Whole computer (secrets and DSH credentials stay blocked)",
    "topic.addFolder": "Add folder",
    "topic.folderPlaceholder": "Folder path",
    "topic.remove": "Remove",
    "topic.permissionSaved": "Permissions saved.",
    "topic.sources": "Sources",
    "topic.map": "Map",
    "topic.mapEmpty": "No questions yet.",
    "topic.color": "Color",
    "topic.noColor": "No color",
    "topic.color.red": "red",
    "topic.color.orange": "orange",
    "topic.color.yellow": "yellow",
    "topic.color.green": "green",
    "topic.color.teal": "teal",
    "topic.color.blue": "blue",
    "topic.color.purple": "purple",
    "topic.color.pink": "pink",
    "topic.color.gray": "gray",
    "topic.selfTestTitle": "Self-test",
    "topic.selfTestIntro": "Generate 2\u20134 questions from this answer.",
    "topic.submitTest": "Submit",
    "topic.grading": "Grading\u2026",
    "topic.correct": "Correct",
    "topic.incorrect": "Not quite",
    "topic.correctAnswer": "Correct answer",
    "topic.yourAnswer": "Your answer",
    "topic.modelAnswer": "Model answer",
    "topic.quizFailed": "Could not generate a self-test.",
    "topic.quizChoose": "Choose one",
    "topic.quizShort": "Write a sentence or two",
    "topic.quizAgain": "Try another test",
    "topic.quizClose": "Close",
    "topic.quizSubmitted": "Self-test graded. Missed questions were added to review.",
    "topic.quizNoWrong": "All correct.",
    "topic.quizNeedAnswer": "Please answer every question first.",
    "topic.retellCreate": "Open a retell page",
    "topic.jobThinking": "Thinking",
    "topic.jobWriting": "Writing",
    "topic.jobResearching": "Researching",
    "topic.jobPreparing": "Preparing this topic",
    "topic.prepFailed": "Topic preparation failed: ",
    "topic.noTopic": "This learning topic could not be found.",
    "topic.settingsSaved": "Saved.",
    "topic.modelUnavailable": "No DSH model is configured right now.",
    "topic.modelUnavailableOption": "Configured (currently unavailable)",
    "topic.fileOpenFailed": "Could not open this file.",
    "topic.fileTooLarge": "The file is too large.",
    "topic.retellExisting": "Retell this answer",
    "topic.backToSource": "Back to original answer",
    "topic.backToRetell": "Back to retell",
    "topic.noSource": "The original answer could not be found.",
    "topic.relatedTo": "From \u201C{q}\u201D",
    "review.title": "Revisit today",
    "review.intro": "Recall first, then reveal the answer.",
    "review.nothingDue": "Nothing is due right now.",
    "review.showAnswer": "Show answer",
    "review.hideAnswer": "Hide answer",
    "review.again": "Again",
    "review.hard": "Hard",
    "review.good": "Good",
    "review.done": "This set is done.",
    "review.nextBatch": "A few more",
    "review.source": "From \u201C{title}\u201D",
    "review.loadFailed": "Could not load review items.",
    "review.back": "Back to learning home",
    "review.progress": "Question {n}",
    "review.ratingHint": "Choose: Again / Hard / Good",
    "review.answerHint": "It is fine not to remember \u2014 reveal the answer first.",
    "review.shortPrompt": "Try to recall it in your head, then reveal the answer.",
    "review.pause": "Pause",
    "review.resume": "Resume",
    "review.paused": "Paused ({n})",
    "review.showPaused": "Paused reviews",
    "review.hidePaused": "Back to review",
    "review.noPaused": "No paused review items.",
    "review.pausedHint": "These items are paused and will not be reminded when due.",
    "toast.reviewAdded": "Added to review.",
    "toast.reviewScheduled": "Scheduled for review.",
    "toast.copied": "Copied.",
    "toast.linkCopied": "Link copied.",
    "toast.keepOn": "Kept as a mental model.",
    "toast.keepOff": "Removed from mental models.",
    "toast.noteDeleted": "Note deleted.",
    "toast.modelSaved": "Model saved.",
    "toast.permissionSaved": "Permissions saved.",
    "toast.marked": "Highlighted.",
    "toast.unmarked": "Highlight removed.",
    "toast.copiedLink": "Link copied.",
    "sidebar.dot": "Review items are due"
  };

  // src/client/index.jsx
  window.__ModuleLoader__.load({
    id: "@ozongo/dsh-vibe-learning",
    factory(require2) {
      const React = require2("react");
      const { useState, useEffect, useRef, useMemo, useCallback, useSyncExternalStore, Fragment } = React;
      const h = React.createElement;
      const NS = "vibeLearning";
      let tr = (key) => key;
      const stepMemory = /* @__PURE__ */ new Map();
      const cls = (...parts) => parts.filter(Boolean).join(" ");
      const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      const plain = plainText;
      const short = (text, n) => {
        const t = plain(text);
        return t.length > n ? t.slice(0, n) + "\u2026" : t;
      };
      const arr = (value) => Array.isArray(value) ? value : [];
      const safeUrl = (url) => /^https?:\/\//i.test(String(url ?? "")) ? String(url) : "";
      function ago(iso, t) {
        const value = Date.parse(iso);
        if (!value) return "";
        const sec = (Date.now() - value) / 1e3;
        if (sec < 60) return t("common.today");
        if (sec < 3600) return Math.floor(sec / 60) + "m";
        if (sec < 86400) return Math.floor(sec / 3600) + "h";
        if (sec < 172800) return "1d";
        const d = new Date(value);
        return `${d.getMonth() + 1}/${d.getDate()}`;
      }
      const FALLBACK_HOME_POLL_MS = 2500;
      const FALLBACK_PREPARING_POLL_MS = 3e3;
      function pageQAs(topic, thread) {
        const id = thread || "";
        return arr(topic?.qas).filter((qa) => (qa.thread || "") === id);
      }
      function qaById(topic, id) {
        return arr(topic?.qas).find((qa) => qa.id === id) || null;
      }
      function anchorOf(topic, thread) {
        if (!thread) return null;
        const q = arr(topic?.qas).find((x) => x.thread === thread && x.anchor);
        return q ? q.anchor : null;
      }
      function retellOf(topic, thread) {
        if (!thread || thread === "~r") return null;
        const q = arr(topic?.qas).find((x) => x.thread === thread && x.retell);
        return q ? q.retell : null;
      }
      function parentOf(topic, thread) {
        if (!thread || thread === "~r") return "";
        if (retellOf(topic, thread)) return "~r";
        const an = anchorOf(topic, thread);
        const src = an && qaById(topic, an.qa);
        return src ? src.thread || "" : "";
      }
      function pathTo(topic, thread) {
        const out = [];
        for (let x = thread, n = 0; x && n < 50; n++) {
          out.unshift(x);
          x = parentOf(topic, x);
        }
        return out;
      }
      function retellPages(topic) {
        const seen = /* @__PURE__ */ new Set();
        const out = [];
        for (const qa of arr(topic?.qas)) {
          if (qa.retell && qa.thread && !seen.has(qa.thread)) {
            seen.add(qa.thread);
            out.push(qa.thread);
          }
        }
        return out;
      }
      function pageLabel(topic, thread) {
        if (!thread) return topic?.title || "";
        if (thread === "~r") return tr("topic.retellGroup");
        const r = retellOf(topic, thread);
        if (r) {
          const src = qaById(topic, r.qa);
          return src ? src.q : "";
        }
        const an = anchorOf(topic, thread);
        return an ? plain(an.text) : "";
      }
      function notesOn(topic, qaId) {
        const seen = /* @__PURE__ */ new Set();
        const out = [];
        for (const qa of arr(topic?.qas)) {
          if (qa.anchor && qa.anchor.qa === qaId && qa.thread && !seen.has(qa.thread)) {
            seen.add(qa.thread);
            out.push({ thread: qa.thread, anchor: qa.anchor });
          }
        }
        return out.sort((a, b) => Number(a.anchor.start) - Number(b.anchor.start));
      }
      function allPages(topic) {
        const root = { thread: "", kind: "root", label: topic?.title || "", qas: pageQAs(topic, "") };
        const threads = [];
        const seen = /* @__PURE__ */ new Set();
        for (const qa of arr(topic?.qas)) {
          const thread = qa.thread || "";
          if (!thread || seen.has(thread)) continue;
          seen.add(thread);
          threads.push(thread);
        }
        const notes = threads.filter((t) => !retellOf(topic, t)).map((thread) => ({
          thread,
          kind: "note",
          label: pageLabel(topic, thread),
          qas: pageQAs(topic, thread)
        }));
        const retells = threads.filter((t) => retellOf(topic, t)).map((thread) => ({
          thread,
          kind: "retell",
          label: pageLabel(topic, thread),
          qas: pageQAs(topic, thread)
        }));
        return [root, ...notes, ...retells];
      }
      let svgSeq = 0;
      function parseSvgDocument(source) {
        if (typeof DOMParser === "undefined") return null;
        let doc;
        try {
          doc = new DOMParser().parseFromString(source, "image/svg+xml");
        } catch {
          return null;
        }
        if (!doc || doc.querySelector("parsererror")) return null;
        const svg = doc.documentElement;
        if (!svg || svg.localName !== "svg") return null;
        return doc;
      }
      function sanitizeSvg(source) {
        const raw = String(source ?? "");
        if (!/^\s*<svg[\s>]/i.test(raw) || typeof DOMParser === "undefined") return "";
        let doc = parseSvgDocument(svgWithNamespace(raw));
        if (!doc) doc = parseSvgDocument(svgWithNamespace(repairSvgSource(raw)));
        if (!doc) return "";
        const svg = doc.documentElement;
        const banned = /* @__PURE__ */ new Set([
          "script",
          "style",
          "foreignobject",
          "image",
          "a",
          "iframe",
          "object",
          "embed",
          "audio",
          "video",
          "link",
          "meta",
          "base",
          "form",
          "input",
          "button",
          "textarea",
          "select",
          "option",
          "template",
          "portal",
          "frame",
          "frameset",
          "applet"
        ]);
        const bannedAttrs = /* @__PURE__ */ new Set([
          "src",
          "srcset",
          "srcdoc",
          "formaction",
          "action",
          "background",
          "poster",
          "dynsrc",
          "lowsrc",
          "ping",
          "xml:base"
        ]);
        const prefix = "vl" + ++svgSeq + "-";
        const idMap = /* @__PURE__ */ new Map();
        const all = [svg, ...svg.querySelectorAll("*")];
        for (const el of all) {
          if (!el.hasAttribute("id")) continue;
          const old = el.getAttribute("id");
          if (!old) continue;
          const next = prefix + old;
          idMap.set(old, next);
          el.setAttribute("id", next);
        }
        const rewrite = (value) => {
          let next = value.trim();
          next = next.replace(/url\(\s*['"]?#([^'")\s]+)['"]?\s*\)/gi, (m, id) => idMap.has(id) ? `url(#${idMap.get(id)})` : m);
          next = next.replace(/^#([^\s]+)$/, (m, id) => idMap.has(id) ? `#${idMap.get(id)}` : m);
          return next;
        };
        for (const el of all) {
          if (el !== svg && el.namespaceURI !== "http://www.w3.org/2000/svg" && el.namespaceURI !== "http://www.w3.org/1999/xlink") {
            el.remove();
            continue;
          }
          const tag = String(el.localName || "").toLowerCase();
          if (banned.has(tag)) {
            el.remove();
            continue;
          }
          for (const attr of [...el.attributes]) {
            const name = attr.name.toLowerCase();
            let value = String(attr.value ?? "");
            if (name.startsWith("on") || bannedAttrs.has(name)) {
              el.removeAttribute(attr.name);
              continue;
            }
            if (name === "style") {
              const cleaned = sanitizeSvgStyle(value);
              if (!cleaned) {
                el.removeAttribute(attr.name);
                continue;
              }
              value = cleaned;
              el.setAttribute(attr.name, value);
            }
            if ((name === "href" || name === "xlink:href") && !value.trim().startsWith("#")) {
              el.removeAttribute(attr.name);
              continue;
            }
            if (/(?:^|[\s('":])(?:javascript|data|vbscript)\s*:/i.test(value)) {
              el.removeAttribute(attr.name);
              continue;
            }
            if (/url\(\s*['"]?(?!#)/i.test(value)) {
              el.removeAttribute(attr.name);
              continue;
            }
            if (/expression\s*\(/i.test(value)) {
              el.removeAttribute(attr.name);
              continue;
            }
            if (value.includes("#")) el.setAttribute(attr.name, rewrite(value));
          }
        }
        svg.removeAttribute("width");
        svg.removeAttribute("height");
        svg.setAttribute("preserveAspectRatio", svg.getAttribute("preserveAspectRatio") || "xMidYMid meet");
        svg.setAttribute("role", "img");
        return new XMLSerializer().serializeToString(svg);
      }
      function renderInline(text, keyPrefix = "i") {
        const source = String(text ?? "");
        const parts = [];
        const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)]+\)|\*[^*\n]+\*)/g;
        let last = 0;
        let match;
        let i = 0;
        while (match = pattern.exec(source)) {
          if (match.index > last) parts.push(source.slice(last, match.index));
          const token = match[0];
          if (token.startsWith("**")) {
            parts.push(h("strong", { key: `${keyPrefix}-b-${i++}` }, token.slice(2, -2)));
          } else if (token.startsWith("`")) {
            parts.push(h("code", { key: `${keyPrefix}-c-${i++}`, className: "vl-inline-code" }, token.slice(1, -1)));
          } else if (token.startsWith("[")) {
            const m = /^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/.exec(token);
            parts.push(h("a", { key: `${keyPrefix}-a-${i++}`, href: m ? m[2] : "#", target: "_blank", rel: "noopener noreferrer" }, m ? m[1] : token));
          } else {
            parts.push(h("em", { key: `${keyPrefix}-i-${i++}` }, token.slice(1, -1)));
          }
          last = match.index + token.length;
        }
        if (last < source.length) parts.push(source.slice(last));
        return parts;
      }
      function renderMarkdown(md, keyPrefix = "m") {
        const source = String(md ?? "").replace(/\r\n/g, "\n");
        const out = [];
        const chunks = source.split(/```/);
        for (let c = 0; c < chunks.length; c++) {
          const chunk = chunks[c];
          if (!chunk) continue;
          if (c % 2 === 1) {
            const firstBreak = chunk.indexOf("\n");
            const code = firstBreak >= 0 ? chunk.slice(firstBreak + 1) : chunk;
            out.push(h("pre", { key: `${keyPrefix}-code-${c}`, className: "vl-code-block" }, h("code", null, code.replace(/\n$/, ""))));
            continue;
          }
          const paragraphs = chunk.split(/\n{2,}/);
          for (let p = 0; p < paragraphs.length; p++) {
            const para = paragraphs[p].trim();
            if (!para) continue;
            const lines = para.split("\n");
            const heading = /^(#{1,4})\s+(.*)$/.exec(lines[0]);
            if (heading && lines.length === 1) {
              const level = Math.min(4, heading[1].length) + 2;
              out.push(h("h" + level, { key: `${keyPrefix}-h-${c}-${p}`, className: "vl-md-heading" }, renderInline(heading[2], `${keyPrefix}-h-${c}-${p}`)));
            } else if (lines.every((line) => /^\s*[-*]\s+/.test(line))) {
              out.push(h(
                "ul",
                { key: `${keyPrefix}-ul-${c}-${p}`, className: "vl-md-list" },
                lines.map((line, li) => h("li", { key: li }, renderInline(line.replace(/^\s*[-*]\s+/, ""), `${keyPrefix}-li-${c}-${p}-${li}`)))
              ));
            } else {
              const children = [];
              lines.forEach((line, li) => {
                if (li) children.push(h("br", { key: `${keyPrefix}-br-${c}-${p}-${li}` }));
                children.push(...renderInline(line, `${keyPrefix}-t-${c}-${p}-${li}`));
              });
              out.push(h("p", { key: `${keyPrefix}-p-${c}-${p}`, className: "vl-md-p" }, children));
            }
          }
        }
        return out;
      }
      const CSS = `
.vl-root {
  --vl-bg: var(--dsw-alias-bg-base, #ffffff);
  --vl-surface: var(--dsw-alias-bg-layer-1, #ffffff);
  --vl-surface-2: var(--dsw-alias-bg-layer-2, #f5f6f8);
  --vl-border: var(--dsw-alias-border-l1, #e2e5ea);
  --vl-border-2: var(--dsw-alias-border-l2, #cdd2da);
  --vl-text: var(--dsw-alias-label-primary, #1f2328);
  --vl-text-2: var(--dsw-alias-label-secondary, #6b7280);
  --vl-accent: var(--dsw-alias-brand-primary, #4d6bfe);
  --vl-accent-soft: color-mix(in srgb, var(--vl-accent) 12%, var(--vl-surface));
  --vl-soft: color-mix(in srgb, var(--vl-text) 5%, var(--vl-surface));
  --vl-ok: var(--dsw-alias-state-success-primary, #15803d);
  --vl-warn: var(--dsw-alias-state-warn-primary, #b45309);
  --vl-error: var(--dsw-alias-state-error-primary, #b91c1c);
  /* Palette aliases the answer prompt lets figures use (style="fill:var(--accent)"). */
  --ink: var(--vl-text);
  --ink-2: var(--vl-text-2);
  --ink-3: color-mix(in srgb, var(--vl-text-2) 72%, var(--vl-surface));
  --rule: var(--vl-border);
  --sheet: var(--vl-surface);
  --paper: var(--vl-surface-2);
  --code-bg: var(--vl-soft);
  --accent: var(--vl-accent);
  --accent-soft: var(--vl-accent-soft);
  --marker: color-mix(in srgb, #f5c84c 42%, var(--vl-surface));
  --ok: var(--vl-ok);
  --r-causes: #d97706;
  --r-contrast: #dc2626;
  color: var(--vl-text);
  background: var(--vl-bg);
  height: 100%;
  min-height: 0;
  overflow: auto;
  padding: calc(var(--dsh-frame-top-clearance, 24px) + 12px) 24px 48px;
  font: 14px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  box-sizing: border-box;
  container-type: inline-size;
}
.vl-root *, .vl-root *::before, .vl-root *::after { box-sizing: border-box; }
.vl-root :where(button, textarea, input, select) { font: inherit; color: inherit; }
.vl-root button { cursor: pointer; }
.vl-root [hidden] { display: none !important; }
.vl-shell { max-width: 1240px; margin: 0 auto; }
.vl-btn {
  border: 1px solid var(--vl-border); background: var(--vl-surface); color: var(--vl-text);
  border-radius: 8px; padding: 5px 10px; line-height: 1.35; font-size: 12.5px;
  transition: border-color .12s, background .12s, color .12s;
}
.vl-btn:hover { border-color: var(--vl-border-2); background: var(--vl-soft); }
.vl-btn:disabled { opacity: .5; cursor: default; }
.vl-root .vl-btn.primary { background: var(--vl-accent); border-color: var(--vl-accent); color: var(--vl-bg); }
.vl-root .vl-btn.primary:hover { filter: brightness(.95); }
.vl-btn.ghost { background: transparent; border-color: transparent; color: var(--vl-text-2); }
.vl-btn.ghost:hover { background: var(--vl-soft); color: var(--vl-text); }
.vl-btn.danger { color: var(--vl-error); }
.vl-btn.small { padding: 3px 8px; font-size: 12px; }
.vl-input, .vl-textarea, .vl-select {
  border: 1px solid var(--vl-border); background: var(--vl-surface); color: var(--vl-text);
  border-radius: 8px; padding: 7px 10px; outline: none; width: 100%;
}
.vl-input:focus, .vl-textarea:focus, .vl-select:focus { border-color: var(--vl-accent); box-shadow: 0 0 0 2px color-mix(in srgb, var(--vl-accent) 18%, transparent); }
.vl-textarea { resize: vertical; min-height: 40px; }
.vl-muted { color: var(--vl-text-2); }
.vl-small { font-size: 12px; }
.vl-error { color: var(--vl-error); }
.vl-row { display: flex; align-items: center; gap: 8px; }
.vl-wrap { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.vl-grow { flex: 1; min-width: 0; }
.vl-hidden { display: none !important; }
.vl-home { max-width: 900px; margin: 0 auto; padding-top: 4vh; }
.vl-home-title { font-size: 28px; line-height: 1.25; margin: 0 0 20px; text-align: center; font-weight: 600; letter-spacing: .01em; }
.vl-home-head { position: relative; }
.vl-home-settings { position: absolute; right: 0; top: 6px; }
.vl-home-ask { display: flex; align-items: flex-end; gap: 8px; border: 1px solid var(--vl-border); border-radius: 18px; background: var(--vl-surface); padding: 8px 8px 8px 18px; box-shadow: 0 1px 2px rgba(0,0,0,.03), 0 8px 28px rgba(0,0,0,.05); }
.vl-home-ask:focus-within { border-color: color-mix(in srgb, var(--vl-accent) 55%, var(--vl-border)); box-shadow: 0 0 0 3px color-mix(in srgb, var(--vl-accent) 12%, transparent), 0 8px 28px rgba(0,0,0,.05); }
.vl-home-ask textarea { flex: 1; min-width: 0; border: 0; background: transparent; resize: none; padding: 7px 0; font-size: 17px; line-height: 1.5; max-height: 180px; outline: none; }
.vl-root .vl-round-send { flex: none; display: grid; place-items: center; width: 38px; height: 38px; border: 0; border-radius: 50%; background: var(--vl-accent); color: var(--vl-bg); padding: 0; }
.vl-root .vl-round-send:disabled { background: color-mix(in srgb, var(--vl-text-2) 30%, var(--vl-surface)); color: var(--vl-surface); cursor: default; }
.vl-home-starters { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
.vl-starter { border: 1px solid var(--vl-border); border-radius: 999px; background: var(--vl-surface); padding: 7px 14px; font-size: 13px; color: var(--vl-text-2); }
.vl-starter:hover { border-color: var(--vl-accent); color: var(--vl-text); }
.vl-section-title { font-size: 12px; font-weight: 500; color: var(--vl-text-2); margin: 32px 2px 10px; }
.vl-home-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 14px; }
.vl-card { position: relative; border: 1px solid var(--vl-border); border-radius: 14px; background: var(--vl-surface); padding: 14px 16px; display: flex; flex-direction: column; gap: 5px; min-height: 108px; }
.vl-card.clickable { cursor: pointer; }
.vl-card.clickable:hover { border-color: color-mix(in srgb, var(--vl-accent) 40%, var(--vl-border)); box-shadow: 0 8px 24px rgba(0,0,0,.05); }
.vl-card-title { font-size: 15px; font-weight: 600; line-height: 1.4; }
.vl-card-text { font-size: 13px; color: var(--vl-text-2); line-height: 1.5; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; min-height: 20px; }
.vl-card-meta { font-size: 12px; color: var(--vl-text-2); margin-top: auto; padding-right: 48px; }
.vl-card-delete { position: absolute; right: 10px; bottom: 10px; border: 0; background: var(--vl-surface); color: var(--vl-text-2); font-size: 12px; padding: 2px 5px; border-radius: 5px; }
.vl-card-delete:hover, .vl-card-delete.arm { color: var(--vl-error); }
.vl-review-banner { margin-top: 24px; border: 1px solid color-mix(in srgb, var(--vl-accent) 35%, var(--vl-border)); background: var(--vl-accent-soft); border-radius: 14px; padding: 14px 16px; display: flex; align-items: center; gap: 14px; }
.vl-review-banner b { font-size: 15px; display: block; }
.vl-review-banner p { margin: 2px 0 0; color: var(--vl-text-2); font-size: 12.5px; }
.vl-model-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 12px; }
.vl-model-card { border: 1px solid var(--vl-border); border-radius: 14px; background: var(--vl-surface); padding: 12px 14px; cursor: pointer; display: flex; flex-direction: column; gap: 6px; }
.vl-model-card:hover { border-color: color-mix(in srgb, var(--vl-accent) 40%, var(--vl-border)); }
.vl-model-card svg { display: block; width: 100%; height: auto; max-height: 220px; }
.vl-model-card b { font-size: 13.5px; }
.vl-model-card span { font-size: 12px; color: var(--vl-text-2); }
.vl-topic-topbar { position: sticky; top: 0; z-index: 30; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 16px; padding: 8px 0; background: var(--vl-bg); }
.vl-topic-header { position: sticky; top: 0; z-index: 30; margin-bottom: 16px; background: var(--vl-bg); }
.vl-topic-header .vl-topic-topbar { position: static; margin-bottom: 0; }
.vl-topic-panel { max-height: 55vh; overflow: auto; margin-bottom: 4px; }
.vl-topic-title { font-size: 16px; font-weight: 600; border: 0; background: transparent; padding: 4px 6px; border-radius: 6px; text-align: left; }
.vl-topic-title:hover { background: var(--vl-soft); }
.vl-topic-actions { margin-left: auto; display: flex; flex-wrap: wrap; gap: 6px; }
.vl-banner { border: 1px solid var(--vl-border); background: var(--vl-soft); border-radius: 10px; padding: 9px 12px; font-size: 12.5px; margin-bottom: 12px; color: var(--vl-text-2); }
.vl-banner.error { color: var(--vl-error); border-color: color-mix(in srgb, var(--vl-error) 30%, var(--vl-border)); }
.vl-topic-grid { display: grid; grid-template-columns: 190px minmax(0, 1fr) 290px; gap: 22px; align-items: start; }
.vl-toc { position: sticky; top: 58px; max-height: calc(100vh - 120px); overflow: auto; padding-right: 4px; }
.vl-toc-title { margin: 0 0 8px; font-size: 12px; color: var(--vl-text-2); }
.vl-toc-list, .vl-toc-list ul { list-style: none; margin: 0; padding: 0; }
.vl-toc-list ul { margin-left: 12px; border-left: 1px solid var(--vl-border); padding-left: 6px; }
.vl-toc-item { display: block; width: 100%; text-align: left; border: 0; background: transparent; color: var(--vl-text-2); padding: 5px 8px; border-radius: 6px; font-size: 12.5px; line-height: 1.4; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.vl-toc-item:hover { background: var(--vl-soft); color: var(--vl-text); }
.vl-toc-item.now { background: var(--vl-accent-soft); color: var(--vl-accent); }
.vl-toc-item.root { font-weight: 600; color: var(--vl-text); }
.vl-toc-dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; margin-left: 6px; vertical-align: middle; }
.vl-main { min-width: 0; }
.vl-main-box { border: 1px solid var(--vl-border); border-radius: 14px; background: var(--vl-surface); padding: 20px 22px; }
.vl-page-head { margin-bottom: 16px; }
.vl-page-quote { border-left: 3px solid var(--vl-accent); padding: 6px 0 6px 12px; color: var(--vl-text-2); font-size: 13px; }
.vl-page-head h1 { font-size: 18px; margin: 0 0 6px; line-height: 1.35; }
.vl-color-select { position: relative; display: inline-block; }
.vl-root .vl-color-btn { display: inline-flex; align-items: center; gap: 6px; border: 1px solid var(--vl-border); background: var(--vl-surface); color: var(--vl-text); border-radius: 8px; padding: 3px 8px; font-size: 12px; line-height: 1.4; }
.vl-root .vl-color-btn:hover { border-color: var(--vl-border-2); background: var(--vl-soft); }
.vl-color-swatch { flex: none; width: 12px; height: 12px; border-radius: 50%; box-shadow: inset 0 0 0 1px rgba(0,0,0,.16); }
.vl-color-swatch.none { background: transparent; box-shadow: inset 0 0 0 1px var(--vl-border-2); }
.vl-color-caret { color: var(--vl-text-2); font-size: 10px; }
.vl-color-menu { position: absolute; top: calc(100% + 4px); left: 0; z-index: 35; min-width: 132px; padding: 4px; border: 1px solid var(--vl-border); border-radius: 9px; background: var(--vl-surface); box-shadow: 0 10px 28px rgba(0,0,0,.18); display: flex; flex-direction: column; gap: 2px; }
.vl-root .vl-color-option { display: flex; align-items: center; gap: 7px; width: 100%; border: 0; background: transparent; color: var(--vl-text); padding: 5px 8px; border-radius: 6px; font-size: 12.5px; text-align: left; white-space: nowrap; }
.vl-root .vl-color-option:hover { background: var(--vl-soft); }
.vl-root .vl-color-option.on { background: var(--vl-accent-soft); color: var(--vl-accent); }
.vl-qa { padding: 16px 0; border-top: 1px solid var(--vl-border); }
.vl-qa:first-of-type { border-top: 0; }
.vl-question { font-weight: 600; margin-bottom: 10px; line-height: 1.55; }
.vl-answer { position: relative; }
.vl-qa-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.vl-answer-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.vl-md-p { margin: 0 0 8px; }
.vl-md-p:last-child { margin-bottom: 0; }
.vl-md-heading { margin: 10px 0 6px; font-size: 15px; }
.vl-md-list { margin: 4px 0 8px; padding-left: 22px; }
.vl-inline-code { background: var(--vl-soft); padding: 1px 4px; border-radius: 4px; font-family: ui-monospace, Consolas, monospace; font-size: 12.5px; }
.vl-code-block { background: var(--vl-soft); padding: 10px 12px; border-radius: 8px; overflow: auto; font-size: 12.5px; }
.vl-view { margin: 10px 0 12px; border: 1px solid var(--vl-border); border-radius: 10px; padding: 10px 12px; background: var(--vl-surface); }
.vl-view-title { font-size: 12px; color: var(--vl-text-2); margin-bottom: 6px; }
.vl-svg-wrap svg { display: block; width: 100%; height: auto; max-height: 620px; overflow: visible; fill: var(--vl-text); font-family: inherit; }
.vl-svg-wrap { overflow: auto; }
.vl-steps-bar { display: flex; align-items: center; gap: 8px; margin-top: 8px; }
.vl-steps-dots { display: flex; gap: 4px; flex: 1; justify-content: center; }
.vl-step-dot { width: 6px; height: 6px; border-radius: 50%; border: 0; padding: 0; background: var(--vl-border-2); }
.vl-step-dot.on { background: var(--vl-accent); }
.vl-step-caption { font-size: 13px; color: var(--vl-text-2); margin-bottom: 6px; }
.vl-step-off { display: none !important; }
.vl-step-said { opacity: .38; }
.vl-compare { width: 100%; border-collapse: collapse; font-size: 12.5px; }
.vl-compare th, .vl-compare td { border: 1px solid var(--vl-border); padding: 6px 8px; text-align: left; vertical-align: top; }
.vl-compare th { background: var(--vl-soft); font-weight: 600; }
.vl-instance-code { margin: 0; background: var(--vl-soft); padding: 10px 12px; border-radius: 8px; overflow: auto; font-size: 12.5px; line-height: 1.55; }
.vl-instance-line { display: block; }
.vl-instance-line.mk { background: var(--vl-accent-soft); }
.vl-instance-line i { display: inline-block; width: 22px; color: var(--vl-text-2); font-style: normal; user-select: none; }
.vl-instance-notes { margin: 6px 0 0; padding-left: 22px; font-size: 12.5px; color: var(--vl-text-2); }
.vl-formula { font-family: ui-monospace, Consolas, monospace; font-size: 15px; background: var(--vl-soft); padding: 10px 12px; border-radius: 8px; text-align: center; }
.vl-parts { margin: 6px 0 0; font-size: 12.5px; }
.vl-parts div { display: flex; gap: 8px; }
.vl-parts dt { font-weight: 600; min-width: 24px; }
.vl-parts dd { margin: 0; color: var(--vl-text-2); }
.vl-saved-btn { display: inline-flex; flex-direction: column; align-items: flex-start; border: 1px solid var(--vl-border); background: var(--vl-soft); border-radius: 8px; padding: 6px 10px; margin: 5px 0; font-size: 12.5px; }
.vl-saved-btn small { color: var(--vl-text-2); }
.vl-keep-btn { position: absolute; right: 6px; top: 6px; border: 1px solid var(--vl-border); background: var(--vl-surface); border-radius: 7px; font-size: 11.5px; padding: 3px 7px; color: var(--vl-text-2); }
.vl-keep-btn.on { color: var(--vl-accent); border-color: var(--vl-accent); }
.vl-figure-host { position: relative; }
.vl-hl { background: color-mix(in srgb, var(--vl-warn) 35%, transparent); color: inherit; border-radius: 2px; cursor: pointer; }
.vl-cm { text-decoration: underline; text-decoration-color: var(--vl-accent); text-underline-offset: 3px; cursor: pointer; }
.vl-cm.on { background: var(--vl-accent-soft); }
.vl-rail { position: relative; min-width: 0; }
.vl-rail-title { margin: 0 0 4px; font-size: 12px; color: var(--vl-text-2); }
.vl-note-card { position: absolute; left: 0; top: 0; width: 100%; border: 1px solid var(--vl-border); border-radius: 10px; background: var(--vl-surface); padding: 10px 12px; font-size: 12.5px; cursor: pointer; transition: top .18s ease, border-color .12s; }
.vl-note-card.on { border-color: var(--vl-accent); box-shadow: 0 0 0 2px color-mix(in srgb, var(--vl-accent) 12%, transparent); }
.vl-note-quote { color: var(--vl-text-2); border-left: 2px solid var(--vl-border-2); padding-left: 8px; margin-bottom: 6px; white-space: pre-wrap; }
.vl-note-answer { margin: 6px 0; }
.vl-note-body { max-height: 250px; overflow: hidden; }
.vl-note-card.on .vl-note-body { max-height: none; }
.vl-cq { font-weight: 600; margin: 8px 0 3px; }
.vl-ca { display: flex; flex-direction: column; gap: 8px; }
.vl-note-input { min-height: 34px; }
.vl-note-card:not(.on) .vl-note-input { display: none; }
.vl-note-foot { display: flex; align-items: center; gap: 6px; margin-top: 6px; }
.vl-composer { margin-top: 18px; border: 1px solid var(--vl-border); border-radius: 14px; background: var(--vl-surface); padding: 8px 8px 8px 14px; display: flex; align-items: flex-end; gap: 8px; }
.vl-composer textarea { flex: 1; min-width: 0; border: 0; background: transparent; resize: none; padding: 5px 0; line-height: 1.5; max-height: 160px; outline: none; }
.vl-status { color: var(--vl-text-2); font-size: 12px; margin: 6px 2px 0; }
.vl-pending { opacity: .9; }
.vl-pending .vl-status { margin-top: 8px; }
.vl-empty { text-align: center; padding: 28px 12px 10px; }
.vl-empty h1 { font-size: 22px; margin: 0 0 6px; }
.vl-empty p { margin: 0 auto 14px; max-width: 600px; color: var(--vl-text-2); }
.vl-starter-list { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; }
.vl-settings { border: 1px solid var(--vl-border); border-radius: 12px; background: var(--vl-surface); padding: 12px 14px; margin-bottom: 14px; display: flex; flex-direction: column; gap: 12px; }
.vl-settings h3 { margin: 0; font-size: 14px; }
.vl-settings-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.vl-settings-row label { font-size: 12px; color: var(--vl-text-2); }
.vl-settings-row select, .vl-settings-row input { min-width: 140px; width: auto; }
.vl-file-list { display: flex; flex-direction: column; gap: 4px; }
.vl-file-btn { display: flex; justify-content: space-between; gap: 8px; text-align: left; border: 1px solid var(--vl-border); background: var(--vl-soft); border-radius: 7px; padding: 6px 8px; font-size: 12.5px; }
.vl-modal-mask { position: fixed; inset: 0; z-index: 50; background: rgba(0,0,0,.38); display: grid; place-items: center; padding: 24px; }
.vl-modal { width: min(960px, 96vw); max-height: 86vh; overflow: auto; background: var(--vl-surface); border: 1px solid var(--vl-border); border-radius: 14px; padding: 16px 18px; box-shadow: 0 20px 60px rgba(0,0,0,.25); }
.vl-modal-head { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; }
.vl-modal-head h2 { margin: 0; font-size: 16px; flex: 1; }
.vl-map-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 10px; }
.vl-map-card { border: 1px solid var(--vl-border); border-radius: 10px; padding: 9px 10px; background: var(--vl-surface); }
.vl-map-card b { display: block; font-size: 12.5px; margin-bottom: 4px; color: var(--vl-text-2); }
.vl-map-q { display: block; width: 100%; text-align: left; border: 0; background: transparent; padding: 4px 5px; border-radius: 5px; font-size: 12px; color: var(--vl-text); }
.vl-map-q:hover { background: var(--vl-soft); }
.vl-mapview { position: fixed; inset: 0; z-index: 60; background: var(--vl-bg); display: flex; flex-direction: column; }
.vl-map-head { display: flex; align-items: center; gap: 12px; padding: 10px 20px; border-bottom: 1px solid var(--vl-border); background: var(--vl-surface); }
.vl-map-head b { flex: 1; font-size: 14px; }
.vl-map-scroll { flex: 1; min-height: 0; overflow: auto; padding: 28px 32px 40px; }
.vl-map-scroll.vl-panning, .vl-map-scroll.vl-panning * { cursor: grabbing; user-select: none; }
.vl-mm { position: relative; }
.vl-mm svg { position: absolute; left: 0; top: 0; overflow: visible; pointer-events: none; }
.vl-mm path { fill: none; stroke: var(--vl-border-2); stroke-width: 1.4; }
.vl-mm path.vl-pm { stroke-dasharray: 3 3; }
.vl-mblock { position: absolute; display: flex; flex-direction: column; background: var(--vl-surface); border: 1.5px solid var(--vl-border); border-radius: 10px; overflow: hidden; }
.vl-mblock.vl-mcur { box-shadow: 0 0 0 2px var(--vl-accent); }
.vl-mb-h, .vl-mb-q { flex: none; display: flex; align-items: center; width: 100%; border: 0; background: none; text-align: left; color: var(--vl-text); }
.vl-mb-h span, .vl-mb-q span { overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow-wrap: anywhere; }
.vl-mb-h { padding: 4px 14px; font-size: 12px; line-height: 1.4; color: var(--vl-text-2); border-bottom: 1px solid var(--vl-border); }
.vl-mb-q { padding: 4px 12px; font-size: 13px; line-height: 1.4; }
.vl-mb-q + .vl-mb-q { border-top: 1px solid var(--vl-border); }
.vl-mb-h:hover, .vl-mb-q:hover { background: var(--vl-soft); }
.vl-mn { position: absolute; display: flex; align-items: center; text-align: left; border: 1.5px solid var(--vl-border); background: var(--vl-surface); border-radius: 9px; padding: 4px 10px; font-size: 13px; line-height: 1.4; color: var(--vl-text); }
.vl-mn span { overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.vl-mn:hover { border-color: var(--vl-accent); }
.vl-mmark { border: 0; border-radius: 3px; background: var(--marker); color: var(--vl-text); font-size: 12.5px; }
.vl-review-page { max-width: 820px; margin: 0 auto; }
.vl-review-card { border: 1px solid var(--vl-border); border-radius: 14px; background: var(--vl-surface); padding: 18px 20px; }
.vl-review-q { font-size: 17px; font-weight: 600; line-height: 1.5; margin: 8px 0 14px; }
.vl-review-answer { border-top: 1px solid var(--vl-border); margin-top: 14px; padding-top: 14px; }
.vl-review-rating { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
.vl-toast { position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); z-index: 80; background: var(--vl-text); color: var(--vl-bg); border-radius: 999px; padding: 8px 16px; font-size: 12.5px; box-shadow: 0 8px 30px rgba(0,0,0,.25); }
.vl-toolbar { position: fixed; z-index: 70; display: flex; gap: 4px; background: var(--vl-surface); border: 1px solid var(--vl-border-2); border-radius: 8px; padding: 4px; box-shadow: 0 8px 24px rgba(0,0,0,.18); }
.vl-toolbar button { border: 0; background: transparent; padding: 5px 8px; border-radius: 5px; font-size: 12px; }
.vl-toolbar button:hover { background: var(--vl-soft); }
.vl-quiz { margin-top: 12px; border: 1px solid var(--vl-border); border-radius: 10px; background: var(--vl-soft); padding: 12px; }
.vl-quiz h4 { margin: 0 0 4px; font-size: 13px; }
.vl-quiz-q { margin: 10px 0 4px; font-weight: 600; font-size: 13px; }
.vl-quiz-choice { display: flex; gap: 6px; align-items: flex-start; margin: 4px 0; font-size: 12.5px; }
.vl-quiz-feedback { margin-top: 6px; font-size: 12.5px; border-left: 3px solid var(--vl-border-2); padding-left: 8px; }
.vl-quiz-feedback.ok { border-color: var(--vl-ok); }
.vl-quiz-feedback.bad { border-color: var(--vl-error); }
.vl-quiz textarea { min-height: 48px; }
.vl-sidebar-dot { display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: var(--dsw-alias-brand-primary, #4d6bfe); margin-left: 4px; vertical-align: middle; }
@container (max-width: 1050px) {
  .vl-topic-grid { grid-template-columns: 170px minmax(0, 1fr); }
  .vl-rail { grid-column: 2; position: static; }
  .vl-note-card { position: static; width: auto; margin-bottom: 10px; }
}
@container (max-width: 760px) {
  .vl-topic-grid { grid-template-columns: minmax(0, 1fr); }
  .vl-toc { display: none; }
  .vl-rail { grid-column: 1; }
  .vl-main-box { padding: 14px; }
}
@media (prefers-reduced-motion: reduce) {
  .vl-root * { transition: none !important; animation: none !important; scroll-behavior: auto !important; }
}
`;
      function installStyles() {
        const id = "vl-styles";
        let el = document.getElementById(id);
        if (!el) {
          el = document.createElement("style");
          el.id = id;
          el.textContent = CSS;
          document.head.appendChild(el);
        }
        return () => {
          if (el && el.parentNode) el.parentNode.removeChild(el);
        };
      }
      function StepsBlock({ block, onOpenFile, keepable, onKeep, kept, stepKey }) {
        const steps = arr(block.steps);
        const [index, setIndex] = useState(() => {
          const remembered = stepKey ? stepMemory.get(stepKey) : void 0;
          return Number.isInteger(remembered) ? remembered : 0;
        });
        const rootRef = useRef(null);
        const layer = typeof block.svg === "string";
        const safe = useMemo(() => layer ? sanitizeSvg(block.svg) : "", [block.svg]);
        const total = Math.max(1, steps.length);
        const current = Math.max(0, Math.min(total - 1, index));
        const currentStep = steps[current] || {};
        const stepSafe = useMemo(
          () => !layer && typeof currentStep.svg === "string" ? sanitizeSvg(currentStep.svg) : "",
          [layer, currentStep.svg]
        );
        const setStep = (n) => {
          const v = Math.max(0, Math.min(total - 1, n));
          if (stepKey) stepMemory.set(stepKey, v);
          setIndex(v);
        };
        useEffect(() => {
          const root = rootRef.current;
          if (!root || !layer) return;
          root.querySelectorAll("[data-step]").forEach((el) => {
            const m = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(el.getAttribute("data-step") || "");
            if (!m) return;
            const start = Number(m[1]);
            const end = m[2] == null ? Infinity : Number(m[2]);
            el.classList.toggle("vl-step-off", current + 1 < start || current + 1 > end);
          });
          root.querySelectorAll("[data-say]").forEach((el) => {
            const n = Number.parseInt(el.getAttribute("data-say") || "", 10);
            if (!n) return;
            el.classList.toggle("vl-step-off", current + 1 < n);
            el.classList.toggle("vl-step-said", current + 1 > n);
          });
        }, [current, safe, layer]);
        const hasCaption = steps.some((step) => step && typeof step.md === "string" && step.md.trim());
        return h(
          "div",
          { className: "vl-view vl-steps" },
          block.title ? h("div", { className: "vl-view-title" }, block.title) : null,
          hasCaption && currentStep.md ? h("div", { className: "vl-step-caption" }, renderMarkdown(currentStep.md, "step")) : null,
          layer ? h("div", { className: "vl-svg-wrap", ref: rootRef, dangerouslySetInnerHTML: { __html: safe } }) : stepSafe ? h("div", { className: "vl-svg-wrap", dangerouslySetInnerHTML: { __html: stepSafe } }) : null,
          h(
            "div",
            { className: "vl-steps-bar" },
            h("button", { type: "button", className: "vl-btn small", disabled: current === 0, onClick: () => setStep(current - 1) }, "\u2190"),
            h(
              "div",
              { className: "vl-steps-dots" },
              Array.from({ length: total }, (_, i) => h("button", {
                key: i,
                type: "button",
                className: cls("vl-step-dot", i === current && "on"),
                "aria-label": String(i + 1),
                onClick: () => setStep(i)
              }))
            ),
            h("button", { type: "button", className: "vl-btn small", disabled: current >= total - 1, onClick: () => setStep(current + 1) }, "\u2192")
          ),
          keepable ? h("button", { type: "button", className: cls("vl-keep-btn", kept && "on"), onClick: onKeep }, kept ? "\u2605" : "\u2606") : null
        );
      }
      function CompareBlock({ block }) {
        const items = arr(block.items).slice(0, 4);
        const rows = arr(block.rows).slice(0, 8);
        return h(
          "div",
          { className: "vl-view" },
          block.title ? h("div", { className: "vl-view-title" }, block.title) : null,
          h(
            "table",
            { className: "vl-compare" },
            h("thead", null, h("tr", null, h("th", null, ""), items.map((it, i) => h("th", { key: i }, it.name)))),
            h("tbody", null, rows.map((r, i) => h(
              "tr",
              { key: i },
              h("th", null, r.aspect),
              items.map((_, j) => h("td", { key: j }, arr(r.values)[j] ?? ""))
            )))
          ),
          block.bottom ? h("p", { className: "vl-md-p", style: { marginTop: 8 } }, block.bottom) : null
        );
      }
      function InstanceBlock({ block }) {
        if (typeof block.code === "string" && block.code.trim()) {
          const lines = block.code.replace(/\n$/, "").split("\n").slice(0, 60);
          const marks = new Map(arr(block.marks).filter((m) => Number.isInteger(m.line)).map((m, i) => [m.line, i + 1]));
          return h(
            "div",
            { className: "vl-view" },
            block.title ? h("div", { className: "vl-view-title" }, block.title) : null,
            h("pre", { className: "vl-instance-code" }, lines.map((line, i) => h(
              "span",
              { key: i, className: cls("vl-instance-line", marks.has(i + 1) && "mk") },
              h("i", null, String(i + 1)),
              line,
              marks.has(i + 1) ? " " + marks.get(i + 1) : ""
            ))),
            arr(block.marks).length ? h("ol", { className: "vl-instance-notes" }, arr(block.marks).map((m, i) => h("li", { key: i }, tr("topic.lineNote", { n: m.line, note: m.note || "" })))) : null
          );
        }
        return h(
          "div",
          { className: "vl-view" },
          block.title ? h("div", { className: "vl-view-title" }, block.title) : null,
          h("dl", { className: "vl-parts" }, arr(block.rows).slice(0, 12).map((r, i) => h("div", { key: i }, h("dt", null, r.label), h("dd", null, r.value))))
        );
      }
      function FormulaBlock({ block }) {
        return h(
          "div",
          { className: "vl-view" },
          block.title ? h("div", { className: "vl-view-title" }, block.title) : null,
          h("div", { className: "vl-formula" }, String(block.tex || "")),
          arr(block.parts).length ? h("dl", { className: "vl-parts" }, arr(block.parts).map((p, i) => h("div", { key: i }, h("dt", null, p.sym), h("dd", null, p.means)))) : null,
          block.read ? h("p", { className: "vl-md-p", style: { marginTop: 8 } }, block.read) : null
        );
      }
      class VlErrorBoundary extends React.Component {
        constructor(props) {
          super(props);
          this.state = { error: null };
        }
        static getDerivedStateFromError(error) {
          return { error };
        }
        componentDidCatch(error) {
          try {
            console.error("[vibe-learning] render failed", error);
          } catch {
          }
        }
        render() {
          if (this.state.error) {
            const tt = this.props.t || tr;
            return h(
              "div",
              { className: "vl-error vl-crash" },
              h("span", null, tt("common.crash")),
              h("button", { type: "button", className: "vl-btn small", onClick: () => this.setState({ error: null }) }, tt("common.retry"))
            );
          }
          return this.props.children;
        }
      }
      function ViewBlock({ block, onOpenFile, keepable, onKeep, stepKey }) {
        const drawSafe = useMemo(() => block && block.kind === "draw" ? sanitizeSvg(block.svg) : "", [block && block.kind, block && block.svg]);
        if (block.kind === "draw") {
          const kept = !!block.kept;
          return h(
            "div",
            { className: "vl-view vl-figure-host" },
            block.title ? h("div", { className: "vl-view-title" }, block.title) : null,
            h("div", { className: "vl-svg-wrap", dangerouslySetInnerHTML: { __html: drawSafe } }),
            keepable ? h("button", { type: "button", className: cls("vl-keep-btn", kept && "on"), onClick: onKeep }, kept ? "\u2605" : "\u2606") : null
          );
        }
        if (block.kind === "steps") return h(StepsBlock, { block, onOpenFile, keepable: false, onKeep, kept: false, stepKey });
        if (block.kind === "compare") return h(CompareBlock, { block });
        if (block.kind === "instance") return h(InstanceBlock, { block });
        if (block.kind === "formula") return h(FormulaBlock, { block });
        return null;
      }
      function Blocks({ blocks, onOpenFile, keepable = false, onKeep = () => {
      }, stepKey = "" }) {
        return arr(blocks).map((block, i) => {
          if (!block) return null;
          if (block.t === "text") return h("div", { key: i, className: "vl-md" }, renderMarkdown(block.md, "b" + i));
          if (block.t === "view") return h(
            VlErrorBoundary,
            { key: i, t: tr },
            h(ViewBlock, {
              block,
              onOpenFile,
              keepable,
              onKeep: () => onKeep(i),
              stepKey: stepKey ? stepKey + ":" + i : ""
            })
          );
          if (block.t === "saved") {
            const name = String(block.path || "").replace(/^\.?\/?files\//, "");
            return h(
              "button",
              { key: i, type: "button", className: "vl-saved-btn", onClick: () => onOpenFile(name) },
              tr("topic.savedFiles", { name }),
              block.note ? h("small", null, block.note) : null
            );
          }
          return null;
        });
      }
      function partialBlocks(text) {
        const { objs, tail } = scan(text);
        const blocks = toBlocks(objs, "");
        if (tail >= 0) {
          const o = repair(text.slice(tail));
          if (o && typeof o === "object") {
            if (o.t === "text" && typeof o.md === "string" && o.md.trim()) blocks.push({ t: "text", md: o.md });
            else if (o.t === "view") {
              const extra = toBlocks([o], "");
              if (extra.length) blocks.push(...extra);
            }
          }
        }
        return blocks;
      }
      function ModelCard({ model, onOpen, t }) {
        const svg = useMemo(() => sanitizeSvg(model.svg), [model.svg]);
        return h(
          "div",
          { className: "vl-model-card", role: "button", tabIndex: 0, onClick: onOpen, onKeyDown: (e) => {
            if (e.key === "Enter") onOpen();
          } },
          h("div", { className: "vl-svg-wrap", dangerouslySetInnerHTML: { __html: svg } }),
          h("b", null, model.title || t("home.models")),
          h("span", null, [model.topicTitle, ago(model.at, t)].filter(Boolean).join(" \xB7 "))
        );
      }
      function HomeSettingsDialog({ t, deps, onClose }) {
        const [catalog, setCatalog] = useState(null);
        const [loaded, setLoaded] = useState(false);
        const [provider, setProvider] = useState("");
        const [modelId, setModelId] = useState("");
        const [effort, setEffort] = useState("");
        const [mode, setMode] = useState("project");
        const [folders, setFolders] = useState([]);
        const [folderInput, setFolderInput] = useState("");
        const [busy, setBusy] = useState(false);
        const [saved, setSaved] = useState(false);
        const [error, setError] = useState("");
        useEffect(() => {
          let alive = true;
          let catalogRequest;
          try {
            catalogRequest = deps.modelsApi().catalog().then((response) => unwrap(response)).catch(() => ({ groups: [] }));
          } catch {
            catalogRequest = Promise.resolve({ groups: [] });
          }
          Promise.all([deps.call("getSettings").catch(() => null), catalogRequest]).then(([settings, cat]) => {
            if (!alive) return;
            setCatalog(cat || { groups: [] });
            if (settings) {
              setProvider(settings.defaultModel?.provider || "");
              setModelId(settings.defaultModel?.model || "");
              setEffort(settings.defaultModel?.reasoningEffort || "");
              setMode(settings.defaultPermission?.mode || "project");
              setFolders(arr(settings.defaultPermission?.folders));
            }
            setLoaded(true);
          });
          return () => {
            alive = false;
          };
        }, [deps]);
        const groups = arr(catalog?.groups);
        const group = groups.find((g) => g.id === provider);
        const models = arr(group?.models);
        const modelInfo = models.find((m) => m.id === modelId);
        const efforts = arr(modelInfo?.reasoning?.efforts);
        const providerMissing = !!provider && !groups.some((g) => g.id === provider);
        const modelMissing = !!modelId && !models.some((m) => m.id === modelId);
        const effortMissing = !!effort && !efforts.some((e) => e.id === effort);
        const chooseProvider = (value) => {
          setProvider(value);
          setSaved(false);
          if (!value) {
            setModelId("");
            setEffort("");
            return;
          }
          const g = groups.find((x) => x.id === value);
          const first = g?.models?.[0];
          setModelId(first?.id || "");
          setEffort(first?.reasoning?.defaultEffort || "");
        };
        const addFolder = (value) => {
          const v = String(value ?? "").trim();
          if (!v) return;
          setFolders((prev) => prev.includes(v) ? prev : [...prev, v]);
          setFolderInput("");
        };
        const pickFolder = async () => {
          try {
            const picked = await deps.pickDirectory?.();
            if (picked) addFolder(picked);
          } catch {
          }
        };
        const save = async () => {
          setBusy(true);
          setSaved(false);
          setError("");
          try {
            const defaultModel = provider && modelId ? { provider, model: modelId, ...effort ? { reasoningEffort: effort } : {} } : null;
            await deps.call("setSettings", { defaultModel, defaultPermission: { mode, folders } });
            setSaved(true);
          } catch (e) {
            setError(e?.message || t("common.failed"));
          }
          setBusy(false);
        };
        return h(
          "div",
          { className: "vl-modal-mask", onClick: onClose },
          h(
            "div",
            { className: "vl-modal", role: "dialog", "aria-modal": "true", "aria-label": t("topic.settings"), style: { width: "min(640px, 96vw)" }, onClick: (e) => e.stopPropagation() },
            h(
              "div",
              { className: "vl-modal-head" },
              h("h2", null, t("topic.settings")),
              h("button", { type: "button", className: "vl-btn small", onClick: onClose }, t("common.close"))
            ),
            !loaded ? h("p", { className: "vl-status" }, t("common.loading")) : h(
              Fragment,
              null,
              h("p", { className: "vl-small vl-muted", style: { marginTop: 0 } }, t("settings.defaultsHint")),
              h(
                "div",
                { className: "vl-settings-row" },
                h("label", null, t("topic.model")),
                h(
                  "select",
                  { className: "vl-select", value: provider, onChange: (e) => chooseProvider(e.target.value) },
                  h("option", { value: "" }, t("topic.modelDefault")),
                  providerMissing ? h("option", { key: "__missing_provider", value: provider }, provider + " \u2014 " + t("topic.modelUnavailableOption")) : null,
                  groups.map((g) => h("option", { key: g.id, value: g.id }, g.name || g.id))
                ),
                provider ? h(
                  "select",
                  { className: "vl-select", value: modelId, onChange: (e) => {
                    setModelId(e.target.value);
                    setEffort("");
                    setSaved(false);
                  } },
                  modelMissing ? h("option", { key: "__missing_model", value: modelId }, modelId + " \u2014 " + t("topic.modelUnavailableOption")) : null,
                  models.map((m) => h("option", { key: m.id, value: m.id }, m.name || m.id))
                ) : null,
                provider ? h(
                  "select",
                  { className: "vl-select", value: effort, onChange: (e) => {
                    setEffort(e.target.value);
                    setSaved(false);
                  } },
                  h("option", { value: "" }, t("topic.auto")),
                  effortMissing ? h("option", { key: "__missing_effort", value: effort }, effort + " \u2014 " + t("topic.modelUnavailableOption")) : null,
                  efforts.map((e) => h("option", { key: e.id, value: e.id }, e.name || e.id))
                ) : null
              ),
              h(
                "div",
                { className: "vl-settings-row", style: { marginTop: 8 } },
                h("label", null, t("topic.permission")),
                h(
                  "select",
                  { className: "vl-select", value: mode, onChange: (e) => {
                    setMode(e.target.value);
                    setSaved(false);
                  } },
                  h("option", { value: "project" }, t("topic.perm.project")),
                  h("option", { value: "folders" }, t("topic.perm.folders")),
                  h("option", { value: "computer" }, t("topic.perm.computer"))
                )
              ),
              mode === "folders" ? h(
                "div",
                { style: { marginTop: 8 } },
                folders.length ? h("div", { className: "vl-wrap", style: { marginBottom: 6 } }, folders.map((folder) => h(
                  "span",
                  { key: folder, className: "vl-btn small" },
                  folder,
                  h("button", { type: "button", className: "vl-btn small ghost", style: { padding: "0 3px", marginLeft: 4 }, onClick: () => {
                    setFolders((prev) => prev.filter((x) => x !== folder));
                    setSaved(false);
                  } }, "\xD7")
                ))) : null,
                h(
                  "div",
                  { className: "vl-row" },
                  h("input", { className: "vl-input", value: folderInput, placeholder: t("topic.folderPlaceholder"), onChange: (e) => setFolderInput(e.target.value), onKeyDown: (e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addFolder(folderInput);
                    }
                  } }),
                  h("button", { type: "button", className: "vl-btn small", onClick: () => addFolder(folderInput) }, t("topic.addFolder")),
                  deps.pickDirectory ? h("button", { type: "button", className: "vl-btn small", onClick: pickFolder }, "\u2026") : null
                )
              ) : null,
              error ? h("p", { className: "vl-error" }, error) : null,
              h(
                "div",
                { className: "vl-row", style: { marginTop: 12 } },
                h("button", { type: "button", className: "vl-btn primary", disabled: busy, onClick: save }, busy ? t("common.saving") : t("common.save")),
                saved ? h("span", { className: "vl-small vl-muted" }, t("settings.saved")) : null
              )
            )
          )
        );
      }
      function HomeView({ deps, t, snap, store }) {
        const data = snap.homeData;
        const [q, setQ] = useState("");
        const [starterIds] = useState(() => pickStarters());
        const [busy, setBusy] = useState(false);
        const [error, setError] = useState("");
        const [settingsOpen, setSettingsOpen] = useState(false);
        const [delArm, setDelArm] = useState("");
        const [deleting, setDeleting] = useState("");
        const delTimer = useRef(0);
        const areaRef = useRef(null);
        useEffect(() => {
          if (!data) deps.refreshHome();
        }, [data, deps]);
        useEffect(() => {
          const el = areaRef.current;
          if (!el) return;
          el.style.height = "auto";
          el.style.height = Math.min(180, el.scrollHeight + 2) + "px";
        }, [q]);
        const topics = data?.topics ?? [];
        const models = data?.models ?? [];
        const due = data?.dueCount ?? 0;
        const start = async (text) => {
          const value = String(text ?? "").trim();
          if (!value || busy) return;
          setBusy(true);
          setError("");
          try {
            const res = await deps.call("createTopic", { q: value });
            setQ("");
            store.set({ route: { kind: "topic", topicId: res.topicId, page: "", focusQa: "", ask: value } });
            deps.refreshHome();
          } catch (e) {
            setError(e?.message || t("common.failed"));
            setBusy(false);
          }
        };
        const armDelete = (id) => {
          window.clearTimeout(delTimer.current);
          setDelArm(id);
          if (id) delTimer.current = window.setTimeout(() => setDelArm(""), 5e3);
        };
        const deleteTopic = async (id) => {
          if (delArm !== id) {
            armDelete(id);
            return;
          }
          armDelete("");
          setDeleting(id);
          setError("");
          try {
            await deps.call("deleteTopic", { topicId: id });
            await deps.refreshHome();
          } catch (e) {
            setError(e?.message || t("home.deleteFailed"));
          }
          setDeleting("");
        };
        return h(
          "div",
          { className: "vl-home" },
          h(
            "div",
            { className: "vl-home-head" },
            h("h1", { className: "vl-home-title" }, t("title")),
            h("button", { type: "button", className: "vl-btn small vl-home-settings", onClick: () => setSettingsOpen(true) }, t("topic.settings"))
          ),
          h(
            "form",
            { className: "vl-home-ask", onSubmit: (e) => {
              e.preventDefault();
              start(q);
            } },
            h("textarea", {
              ref: areaRef,
              rows: 1,
              value: q,
              placeholder: t("home.placeholder"),
              "aria-label": t("home.placeholder"),
              onChange: (e) => setQ(e.target.value),
              onKeyDown: (e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
                  e.preventDefault();
                  start(q);
                }
              }
            }),
            h("button", { type: "submit", className: "vl-round-send", disabled: busy || !q.trim(), "aria-label": t("home.send") }, busy ? "\u2026" : "\u2191")
          ),
          h(
            "div",
            { className: "vl-home-starters" },
            starterIds.map((i) => h("button", {
              key: i,
              type: "button",
              className: "vl-starter",
              disabled: busy,
              onClick: () => {
                setQ(t("home.starter." + i));
                areaRef.current?.focus();
              }
            }, t("home.starter." + i)))
          ),
          error ? h("p", { className: "vl-error", style: { margin: "10px 4px 0" } }, error) : null,
          due > 0 ? h(
            "div",
            { className: "vl-review-banner" },
            h(
              "div",
              { className: "vl-grow" },
              h("b", null, t("home.reviewDue")),
              h("p", null, t("home.reviewIntro"))
            ),
            h("button", { type: "button", className: "vl-btn primary", onClick: () => store.set({ route: { kind: "review" } }) }, t("home.startReview"))
          ) : null,
          topics.length ? h(
            Fragment,
            null,
            h("p", { className: "vl-section-title" }, t("home.myLearning")),
            h("div", { className: "vl-home-grid" }, topics.map((topic) => h(
              "div",
              {
                key: topic.id,
                className: "vl-card clickable",
                role: "button",
                tabIndex: 0,
                onClick: () => store.set({ route: { kind: "topic", topicId: topic.id, page: "", focusQa: "" } }),
                onKeyDown: (e) => {
                  if (e.key === "Enter" && e.target === e.currentTarget) store.set({ route: { kind: "topic", topicId: topic.id, page: "", focusQa: "" } });
                }
              },
              h("div", { className: "vl-card-title" }, topic.title),
              h("div", { className: "vl-card-text" }, topic.preparing ? t("home.preparing") : topic.prepError ? t("home.prepError") + " \xB7 " + topic.scope : topic.last || topic.scope),
              h("div", { className: "vl-card-meta" }, [
                topic.count ? t("home.questionCount", { n: topic.count }) : "",
                topic.preparing ? t("home.preparing") : "",
                ago(topic.at, t)
              ].filter(Boolean).join(" \xB7 ")),
              h("button", {
                type: "button",
                className: cls("vl-card-delete", delArm === topic.id && "arm"),
                disabled: deleting === topic.id,
                onClick: (e) => {
                  e.stopPropagation();
                  deleteTopic(topic.id);
                }
              }, deleting === topic.id ? t("home.deleting") : delArm === topic.id ? t("home.confirmDelete") : t("home.delete"))
            )))
          ) : null,
          models.length ? h(
            Fragment,
            null,
            h("p", { className: "vl-section-title" }, t("home.models")),
            h("div", { className: "vl-model-grid" }, models.map((m, i) => h(ModelCard, {
              key: m.topicId + ":" + m.qaId + ":" + m.index,
              model: m,
              t,
              onOpen: () => store.set({ route: { kind: "topic", topicId: m.topicId, page: m.thread || "", focusQa: m.qaId } })
            })))
          ) : null,
          settingsOpen ? h(HomeSettingsDialog, { t, deps, onClose: () => setSettingsOpen(false) }) : null
        );
      }
      const SVG_NS2 = "http://www.w3.org/2000/svg";
      function textOffset(root, node, offset) {
        const r = document.createRange();
        r.setStart(root, 0);
        r.setEnd(node, offset);
        return r.toString().length;
      }
      const locate = locateMark;
      function wrapRange(root, start, end, make) {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        const nodes = [];
        for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n);
        let pos = 0;
        for (const node of nodes) {
          const len = node.data.length;
          const a = Math.max(start, pos) - pos;
          const b = Math.min(end, pos + len) - pos;
          pos += len;
          if (b <= a || !node.data.slice(a, b).trim()) continue;
          let target = node;
          if (a > 0) target = target.splitText(a);
          if (b - a < target.data.length) target.splitText(b - a);
          const wrapper = make(target.parentNode.namespaceURI === SVG_NS2);
          target.parentNode.insertBefore(wrapper, target);
          wrapper.appendChild(target);
        }
      }
      function clearDecorations(root) {
        if (!root) return;
        root.querySelectorAll(".vl-hl, .vl-cm").forEach((el) => {
          const parent = el.parentNode;
          if (!parent) return;
          while (el.firstChild) parent.insertBefore(el.firstChild, el);
          parent.removeChild(el);
        });
        root.normalize();
      }
      function applyDecorations(root, qa, notes, activeNote, includeAnchors = true) {
        if (!root) return;
        clearDecorations(root);
        const full = root.textContent;
        arr(qa?.marks).forEach((mark, i) => {
          const loc = locate(full, mark);
          if (!loc) return;
          wrapRange(root, loc[0], loc[1], (svg) => {
            const el = svg ? document.createElementNS(SVG_NS2, "tspan") : document.createElement("mark");
            el.setAttribute("class", "vl-hl");
            el.dataset.mark = String(i);
            el.dataset.in = "a";
            return el;
          });
        });
        if (includeAnchors) {
          for (const n of notes) {
            const loc = locate(full, n.anchor);
            if (!loc) continue;
            wrapRange(root, loc[0], loc[1], (svg) => {
              const el = svg ? document.createElementNS(SVG_NS2, "tspan") : document.createElement("span");
              el.setAttribute("class", "vl-cm" + (activeNote === n.thread ? " on" : ""));
              el.dataset.thread = n.thread;
              return el;
            });
          }
        }
      }
      function selectionInfo() {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
        const range = sel.getRangeAt(0);
        const at = (node) => {
          const el = node.nodeType === 1 ? node : node.parentElement;
          return el && el.closest(".vl-answer, .vl-question");
        };
        const startRoot = at(range.startContainer);
        if (!startRoot || startRoot !== at(range.endContainer)) return null;
        const qaEl = startRoot.closest("[data-qa-id]");
        if (!qaEl) return null;
        const text = sel.toString();
        if (!text.trim()) return null;
        return {
          qaId: qaEl.dataset.qaId,
          in: startRoot.classList.contains("vl-question") ? "q" : "a",
          start: textOffset(startRoot, range.startContainer, range.startOffset),
          end: textOffset(startRoot, range.endContainer, range.endOffset),
          full: startRoot.textContent,
          rect: range.getBoundingClientRect()
        };
      }
      function SelfTestPanel({ open, qa, topic, t, deps, onRefresh, onToast, onClose }) {
        const [quiz, setQuiz] = useState(null);
        const [answers, setAnswers] = useState({});
        const [results, setResults] = useState(null);
        const [loading, setLoading] = useState(false);
        const [error, setError] = useState("");
        const [statusKey, setStatusKey] = useState("thinking");
        const [grading, setGrading] = useState(false);
        const startedRef = useRef(false);
        const generate = useCallback(async () => {
          setLoading(true);
          setError("");
          setQuiz(null);
          setResults(null);
          setAnswers({});
          setStatusKey("thinking");
          try {
            const res = await deps.call("generateSelfTest", { topicId: topic.id, qaId: qa.id });
            const out = await waitForJob(deps.api, res.jobId, (job) => {
              if (job.statusKey) setStatusKey(job.statusKey);
            });
            setQuiz(out.quiz);
          } catch (e) {
            setError(t("topic.quizFailed"));
          }
          setLoading(false);
        }, [deps, topic.id, qa.id, t]);
        useEffect(() => {
          if (!open) {
            startedRef.current = false;
            return;
          }
          if (!startedRef.current && !quiz && !loading) {
            startedRef.current = true;
            generate();
          }
        }, [open, quiz, loading, generate]);
        const submit = async () => {
          if (!quiz) return;
          for (const q of quiz.questions) {
            if (!String(answers[q.id] ?? "").trim()) {
              onToast(t("topic.quizNeedAnswer"));
              return;
            }
          }
          setGrading(true);
          setError("");
          try {
            const res = await deps.call("submitSelfTest", { topicId: topic.id, quizId: quiz.id, answers });
            const out = await waitForJob(deps.api, res.jobId, (job) => {
              if (job.statusKey) setStatusKey(job.statusKey);
            });
            setResults(out.results);
            setQuiz(out.quiz);
            const allCorrect = arr(out.results).length > 0 && arr(out.results).every((r) => r.correct === true);
            onToast(allCorrect ? t("topic.quizNoWrong") : t("topic.quizSubmitted"));
            await onRefresh();
          } catch (e) {
            setError(e?.message || t("common.failed"));
          }
          setGrading(false);
        };
        if (!open) return null;
        return h(
          "div",
          { className: "vl-quiz" },
          h(
            "div",
            { className: "vl-row" },
            h("h4", { className: "vl-grow" }, t("topic.selfTestTitle")),
            h("button", { type: "button", className: "vl-btn small ghost", onClick: onClose }, t("topic.quizClose"))
          ),
          h("p", { className: "vl-small vl-muted", style: { margin: "2px 0 0" } }, t("topic.selfTestIntro")),
          loading ? h("p", { className: "vl-status" }, t("topic.job" + (statusKey === "writing" ? "Writing" : statusKey === "researching" ? "Researching" : "Thinking")) + "\u2026") : null,
          error ? h(
            "div",
            { className: "vl-row" },
            h("p", { className: "vl-error vl-grow" }, error),
            !loading && !quiz ? h("button", { type: "button", className: "vl-btn small", onClick: generate }, t("common.retry")) : null
          ) : null,
          quiz ? h(
            "div",
            null,
            quiz.questions.map((q) => {
              const result = results?.find((r) => r.id === q.id);
              return h(
                "div",
                { key: q.id },
                h("div", { className: "vl-quiz-q" }, q.prompt),
                q.kind === "choice" ? h("div", null, arr(q.choices).map((choice) => h(
                  "label",
                  { key: choice.id, className: "vl-quiz-choice" },
                  h("input", {
                    type: "radio",
                    name: `${quiz.id}-${q.id}`,
                    checked: answers[q.id] === choice.id,
                    disabled: !!results,
                    onChange: () => setAnswers((prev) => ({ ...prev, [q.id]: choice.id }))
                  }),
                  h("span", null, choice.text)
                ))) : h("textarea", {
                  className: "vl-textarea",
                  placeholder: t("topic.quizShort"),
                  value: answers[q.id] || "",
                  disabled: !!results,
                  onChange: (e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))
                }),
                result ? h(
                  "div",
                  { className: cls("vl-quiz-feedback", result.correct ? "ok" : "bad") },
                  h("b", null, result.correct ? t("topic.correct") : t("topic.incorrect")),
                  " ",
                  result.feedback || "",
                  !result.correct && q.kind === "short" ? h("div", { className: "vl-small vl-muted" }, t("topic.modelAnswer") + ": " + q.answer) : null,
                  !result.correct && q.kind === "choice" ? h("div", { className: "vl-small vl-muted" }, t("topic.correctAnswer") + ": " + (arr(q.choices).find((c) => c.id === q.answer)?.text || q.answer)) : null
                ) : null
              );
            }),
            !results ? h("button", { type: "button", className: "vl-btn primary", disabled: grading, onClick: submit }, grading ? t("topic.grading") : t("topic.submitTest")) : null,
            results ? h("button", { type: "button", className: "vl-btn small", style: { marginTop: 10 }, onClick: generate }, t("topic.quizAgain")) : null
          ) : null
        );
      }
      function QAArticle({ qa, topic, t, deps, activeNote, isRetellPage, focus, focusMark, focusToken, draftAnchor, onRefresh, onToast, onOpenFile }) {
        const qRef = useRef(null);
        const aRef = useRef(null);
        const hostRef = useRef(null);
        const [quizOpen, setQuizOpen] = useState(false);
        const notes = useMemo(() => {
          const list = notesOn(topic, qa.id);
          if (draftAnchor && draftAnchor.anchor && !list.some((n) => n.thread === draftAnchor.thread)) {
            list.push({ thread: draftAnchor.thread, anchor: draftAnchor.anchor });
          }
          return list;
        }, [topic, qa.id, draftAnchor]);
        const hasReview = Object.values(topic.reviewItems || {}).some((item) => item && item.kind === "answer" && item.qaId === qa.id && item.active !== false);
        useEffect(() => {
          const qEl = qRef.current;
          if (qEl) {
            clearDecorations(qEl);
            const full = qEl.textContent;
            arr(qa.qmarks).forEach((mark, i) => {
              const loc = locate(full, mark);
              if (!loc) return;
              wrapRange(qEl, loc[0], loc[1], () => {
                const el = document.createElement("mark");
                el.setAttribute("class", "vl-hl");
                el.dataset.mark = String(i);
                el.dataset.in = "q";
                return el;
              });
            });
          }
          applyDecorations(aRef.current, qa, notes, activeNote, true);
        }, [qa, topic, activeNote, notes]);
        useEffect(() => {
          if (!focus || !hostRef.current) return;
          const timer = window.setTimeout(() => {
            let target = null;
            if (focusMark != null) target = hostRef.current.querySelector('.vl-hl[data-mark="' + focusMark.mark + '"][data-in="' + focusMark.in + '"]');
            if (target) target.scrollIntoView({ block: "center", behavior: "smooth" });
            else hostRef.current.scrollIntoView({ block: "start", behavior: "smooth" });
          }, 80);
          return () => window.clearTimeout(timer);
        }, [focus, focusMark, focusToken]);
        const toggleKeep = async (blockIndex) => {
          const blocks = arr(qa.blocks).map((block, i) => {
            if (i !== blockIndex) return block;
            if (block.kept) {
              const { kept, ...rest } = block;
              return rest;
            }
            return { ...block, kept: (/* @__PURE__ */ new Date()).toISOString() };
          });
          try {
            await deps.call("updateQA", { topicId: topic.id, qaId: qa.id, patch: { blocks } });
            onToast(qa.blocks[blockIndex]?.kept ? t("toast.keepOff") : t("toast.keepOn"));
            await onRefresh();
          } catch (e) {
            onToast(e?.message || t("common.failed"));
          }
        };
        const addReview = async () => {
          try {
            await deps.call("addToReview", { topicId: topic.id, qaId: qa.id });
            onToast(t("toast.reviewAdded"));
            await onRefresh();
            deps.refreshHome();
          } catch (e) {
            onToast(e?.message || t("common.failed"));
          }
        };
        return h(
          "article",
          { className: "vl-qa", "data-qa-id": qa.id, ref: hostRef },
          h("div", { className: "vl-question", ref: qRef }, qa.q),
          h(
            "div",
            { className: "vl-answer", ref: aRef },
            h(Blocks, {
              blocks: qa.blocks,
              onOpenFile,
              keepable: !!isRetellPage,
              onKeep: toggleKeep,
              stepKey: qa.id
            }),
            qa.interrupted ? h("p", { className: "vl-small vl-muted" }, t("topic.answerInterrupted")) : null
          ),
          h(
            "div",
            { className: "vl-answer-actions" },
            !isRetellPage ? h("button", { type: "button", className: "vl-btn small", onClick: () => deps.openRetell(qa.id) }, t("topic.retell")) : null,
            h("button", { type: "button", className: "vl-btn small", onClick: () => setQuizOpen((v) => !v) }, t("topic.selfTest")),
            !isRetellPage ? h("button", { type: "button", className: "vl-btn small", disabled: hasReview, onClick: addReview }, hasReview ? t("topic.inReview") : t("topic.addReview")) : null
          ),
          h(SelfTestPanel, { open: quizOpen, qa, topic, t, deps, onRefresh, onToast, onClose: () => setQuizOpen(false) })
        );
      }
      function SettingsPanel({ topic, t, deps, onRefresh, onToast }) {
        const [catalog, setCatalog] = useState(null);
        const [provider, setProvider] = useState(topic.model?.provider || "");
        const [modelId, setModelId] = useState(topic.model?.model || "");
        const [effort, setEffort] = useState(topic.model?.reasoningEffort || "");
        const [mode, setMode] = useState(topic.permission?.mode || "project");
        const [folders, setFolders] = useState(arr(topic.permission?.folders));
        const [folderInput, setFolderInput] = useState("");
        const [busy, setBusy] = useState("");
        const modelKey = [topic.model?.provider || "", topic.model?.model || "", topic.model?.reasoningEffort || ""].join("\0");
        const permKey = [topic.permission?.mode || "", JSON.stringify(arr(topic.permission?.folders))].join("\0");
        useEffect(() => {
          setProvider(topic.model?.provider || "");
          setModelId(topic.model?.model || "");
          setEffort(topic.model?.reasoningEffort || "");
          setMode(topic.permission?.mode || "project");
          setFolders(arr(topic.permission?.folders));
        }, [topic.id, modelKey, permKey]);
        useEffect(() => {
          let alive = true;
          deps.modelsApi().catalog().then((response) => {
            if (!alive) return;
            try {
              setCatalog(unwrap(response));
            } catch {
              setCatalog({ groups: [] });
            }
          }).catch(() => {
            if (alive) setCatalog({ groups: [] });
          });
          return () => {
            alive = false;
          };
        }, [deps]);
        const groups = arr(catalog?.groups);
        const group = groups.find((g) => g.id === provider);
        const models = arr(group?.models);
        const modelInfo = models.find((m) => m.id === modelId);
        const efforts = arr(modelInfo?.reasoning?.efforts);
        const providerMissing = !!provider && !groups.some((g) => g.id === provider);
        const modelMissing = !!modelId && !models.some((m) => m.id === modelId);
        const effortMissing = !!effort && !efforts.some((e) => e.id === effort);
        const chooseProvider = (value) => {
          setProvider(value);
          if (!value) {
            setModelId("");
            setEffort("");
            return;
          }
          const g = groups.find((x) => x.id === value);
          const first = g?.models?.[0];
          setModelId(first?.id || "");
          setEffort(first?.reasoning?.defaultEffort || "");
        };
        const saveModel = async () => {
          setBusy("model");
          try {
            const next = provider && modelId ? { provider, model: modelId, ...effort ? { reasoningEffort: effort } : {} } : null;
            await deps.call("setTopicModel", { topicId: topic.id, model: next });
            onToast(t("toast.modelSaved"));
            await onRefresh();
          } catch (e) {
            onToast(e?.message || t("common.failed"));
          }
          setBusy("");
        };
        const savePermission = async () => {
          setBusy("permission");
          try {
            await deps.call("setTopicPermission", { topicId: topic.id, mode, folders });
            onToast(t("toast.permissionSaved"));
            await onRefresh();
          } catch (e) {
            onToast(e?.message || t("common.failed"));
          }
          setBusy("");
        };
        const addFolder = (value) => {
          const v = String(value ?? "").trim();
          if (!v) return;
          setFolders((prev) => prev.includes(v) ? prev : [...prev, v]);
          setFolderInput("");
        };
        const pickFolder = async () => {
          try {
            const picked = await deps.pickDirectory?.();
            if (picked) addFolder(picked);
          } catch {
          }
        };
        return h(
          "div",
          { className: "vl-settings" },
          h("h3", null, t("topic.settings")),
          h(
            "div",
            { className: "vl-settings-row" },
            h("label", null, t("topic.model")),
            h(
              "select",
              { className: "vl-select", value: provider, onChange: (e) => chooseProvider(e.target.value) },
              h("option", { value: "" }, t("topic.modelDefault")),
              providerMissing ? h("option", { key: "__missing_provider", value: provider }, provider + " \u2014 " + t("topic.modelUnavailableOption")) : null,
              groups.map((g) => h("option", { key: g.id, value: g.id }, g.name || g.id))
            ),
            provider ? h(
              "select",
              { className: "vl-select", value: modelId, onChange: (e) => {
                setModelId(e.target.value);
                setEffort("");
              } },
              modelMissing ? h("option", { key: "__missing_model", value: modelId }, modelId + " \u2014 " + t("topic.modelUnavailableOption")) : null,
              models.map((m) => h("option", { key: m.id, value: m.id }, m.name || m.id))
            ) : null,
            provider ? h(
              "select",
              { className: "vl-select", value: effort, onChange: (e) => setEffort(e.target.value) },
              h("option", { value: "" }, t("topic.auto")),
              effortMissing ? h("option", { key: "__missing_effort", value: effort }, effort + " \u2014 " + t("topic.modelUnavailableOption")) : null,
              efforts.map((e) => h("option", { key: e.id, value: e.id }, e.name || e.id))
            ) : null,
            h("button", { type: "button", className: "vl-btn small", disabled: busy === "model", onClick: saveModel }, busy === "model" ? t("common.saving") : t("common.save"))
          ),
          h(
            "div",
            { className: "vl-settings-row" },
            h("label", null, t("topic.permission")),
            h(
              "select",
              { className: "vl-select", value: mode, onChange: (e) => setMode(e.target.value) },
              h("option", { value: "project" }, t("topic.perm.project")),
              h("option", { value: "folders" }, t("topic.perm.folders")),
              h("option", { value: "computer" }, t("topic.perm.computer"))
            ),
            h("button", { type: "button", className: "vl-btn small", disabled: busy === "permission", onClick: savePermission }, busy === "permission" ? t("common.saving") : t("common.save"))
          ),
          h("p", { className: "vl-small vl-muted", style: { margin: 0 } }, t("topic.permissionHint")),
          mode === "folders" ? h(
            "div",
            null,
            folders.length ? h("div", { className: "vl-wrap", style: { marginBottom: 6 } }, folders.map((folder) => h(
              "span",
              { key: folder, className: "vl-btn small" },
              folder,
              h("button", { type: "button", className: "vl-btn small ghost", style: { padding: "0 3px", marginLeft: 4 }, onClick: () => setFolders((prev) => prev.filter((x) => x !== folder)) }, "\xD7")
            ))) : null,
            h(
              "div",
              { className: "vl-row" },
              h("input", { className: "vl-input", value: folderInput, placeholder: t("topic.folderPlaceholder"), onChange: (e) => setFolderInput(e.target.value), onKeyDown: (e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addFolder(folderInput);
                }
              } }),
              h("button", { type: "button", className: "vl-btn small", onClick: () => addFolder(folderInput) }, t("topic.addFolder")),
              deps.pickDirectory ? h("button", { type: "button", className: "vl-btn small", onClick: pickFolder }, "\u2026") : null
            )
          ) : null,
          arr(topic.sources).length ? h(
            "div",
            null,
            h("label", { className: "vl-small vl-muted" }, t("topic.sources")),
            h("div", { className: "vl-file-list", style: { marginTop: 4 } }, arr(topic.sources).map((source, i) => h(
              "div",
              { key: i, className: "vl-small" },
              source.url ? h("a", { href: safeUrl(source.url), target: "_blank", rel: "noopener noreferrer" }, source.url) : h("span", null, source.path),
              source.note ? " \u2014 " + source.note : ""
            )))
          ) : null
        );
      }
      function FilesPanel({ open, topic, t, deps, onOpenFile }) {
        const [files, setFiles] = useState(null);
        const [error, setError] = useState("");
        useEffect(() => {
          if (!open) return;
          let alive = true;
          deps.call("listFiles", { topicId: topic.id }).then((res) => {
            if (alive) {
              setFiles(res.files || []);
              setError("");
            }
          }).catch((e) => {
            if (alive) setError(e?.message || t("common.loadFailed"));
          });
          return () => {
            alive = false;
          };
        }, [open, topic.id, topic.updatedAt, deps, t]);
        if (!open) return null;
        return h(
          "div",
          { className: "vl-settings" },
          h("h3", null, t("topic.files")),
          error ? h("p", { className: "vl-error" }, error) : null,
          files === null ? h("p", { className: "vl-status" }, t("common.loading")) : files.length ? h("div", { className: "vl-file-list" }, files.map((file) => h(
            "button",
            { key: file.name, type: "button", className: "vl-file-btn", onClick: () => onOpenFile(file.name) },
            h("span", null, file.name),
            h("span", { className: "vl-muted" }, Math.max(1, Math.round(file.size / 1024)) + " KB")
          ))) : h("p", { className: "vl-small vl-muted", style: { margin: 0 } }, t("topic.noFiles"))
        );
      }
      function MapModal({ open, topic, t, currentPage = "", onClose, onNavigate }) {
        const scrollRef = useRef(null);
        const panRef = useRef(null);
        useEffect(() => {
          if (!open) return;
          const onKey = (e) => {
            if (e.key === "Escape") onClose?.();
          };
          window.addEventListener("keydown", onKey);
          return () => window.removeEventListener("keydown", onKey);
        }, [open, onClose]);
        if (!open) return null;
        const BW = 240;
        const GX = 48;
        const HH = 40;
        const RH = 46;
        const MW = 170;
        const MH = 30;
        const GY = 14;
        const R = 8;
        const colX = (d) => d * (BW + GX);
        let width = BW;
        const blocks = [];
        const marks = [];
        const pathDs = [];
        const block = (thread, d, top) => {
          const qs = pageQAs(topic, thread);
          const x = colX(d);
          width = Math.max(width, x + BW);
          const an = thread ? anchorOf(topic, thread) : null;
          blocks.push({ thread, x, top, qs, an });
          let cursor = top;
          qs.forEach((q, i) => {
            const kids = [];
            arr(q.qmarks).forEach((m, j) => kids.push({ mark: m, i: j, w: "q", at: Number(m.start) || 0 }));
            arr(q.marks).forEach((m, j) => kids.push({ mark: m, i: j, w: "a", at: Number(m.start) || 0 }));
            notesOn(topic, q.id).filter((n) => pageQAs(topic, n.thread).length).forEach((n) => kids.push({ t: n.thread, at: Number(n.anchor.start) || 0 }));
            kids.sort((p1, p2) => p1.at - p2.at);
            if (!kids.length) return;
            const mid = top + HH + i * RH + RH / 2;
            const kx = colX(d + 1);
            const tx = x + BW + GX / 2;
            const ys = [];
            for (const k of kids) {
              const off = k.mark ? MH / 2 : HH / 2;
              const kt = Math.max(cursor, mid - off);
              let bottom;
              if (k.mark) {
                marks.push({ key: q.id + ":" + k.w + ":" + k.i, thread, qa: q.id, mark: k.i, w: k.w, text: k.mark.text, x: kx, top: kt });
                width = Math.max(width, kx + MW);
                bottom = kt + MH;
              } else bottom = block(k.t, d + 1, kt);
              ys.push({ y: kt + off, k });
              cursor = bottom + GY;
            }
            const last = ys[ys.length - 1].y;
            pathDs.push("M" + (x + BW) + " " + mid + " H" + tx + (last > mid ? " V" + (last - R) : ""));
            for (const { y, k } of ys) {
              pathDs.push({
                mark: !!k.mark,
                d: (y > mid ? "M" + tx + " " + (y - R) + " Q" + tx + " " + y + "," + (tx + R) + " " + y : "M" + tx + " " + y) + " H" + kx
              });
            }
          });
          return Math.max(top + HH + qs.length * RH, cursor - GY);
        };
        const height = block("", 0, 0);
        const hasQas = arr(topic.qas).length > 0;
        const colorOfThread = (thread) => {
          const q = pageQAs(topic, thread).find((x) => x.color);
          return q && q.color ? (PALETTE.find((p) => p.key === q.color) || {}).color || "" : "";
        };
        return h(
          "div",
          { className: "vl-mapview" },
          h(
            "div",
            { className: "vl-map-head" },
            h("b", null, t("topic.map")),
            h("button", { type: "button", className: "vl-btn small", onClick: onClose }, t("common.close"))
          ),
          h(
            "div",
            {
              className: "vl-map-scroll",
              ref: scrollRef,
              onContextMenu: (e) => e.preventDefault(),
              onPointerDown: (e) => {
                if (e.button !== 2) return;
                e.preventDefault();
                const sc = scrollRef.current;
                if (!sc) return;
                panRef.current = { x: e.clientX, y: e.clientY, left: sc.scrollLeft, top: sc.scrollTop };
                sc.classList.add("vl-panning");
                try {
                  sc.setPointerCapture(e.pointerId);
                } catch {
                }
              },
              onPointerMove: (e) => {
                const p = panRef.current;
                if (!p) return;
                const sc = scrollRef.current;
                if (!sc) return;
                sc.scrollLeft = p.left - (e.clientX - p.x);
                sc.scrollTop = p.top - (e.clientY - p.y);
              },
              onPointerUp: () => {
                panRef.current = null;
                scrollRef.current?.classList.remove("vl-panning");
              },
              onPointerCancel: () => {
                panRef.current = null;
                scrollRef.current?.classList.remove("vl-panning");
              },
              onLostPointerCapture: () => {
                panRef.current = null;
                scrollRef.current?.classList.remove("vl-panning");
              }
            },
            hasQas ? h(
              "div",
              { className: "vl-mm", style: { width: width + "px", height: height + "px" } },
              h(
                "svg",
                { width, height, "aria-hidden": true },
                pathDs.map((p, i) => h("path", { key: i, d: typeof p === "string" ? p : p.d, className: typeof p === "object" && p.mark ? "vl-pm" : void 0 }))
              ),
              blocks.map((b) => {
                const color = colorOfThread(b.thread);
                return h(
                  "div",
                  {
                    key: "b:" + (b.thread || "root") + ":" + b.top,
                    className: cls("vl-mblock", !b.thread && "vl-mroot", b.thread === currentPage && "vl-mcur"),
                    style: { left: b.x + "px", top: b.top + "px", width: BW + "px", ...color ? { borderColor: color, background: "color-mix(in srgb, " + color + " 18%, var(--vl-surface))" } : {} }
                  },
                  h("button", {
                    type: "button",
                    className: "vl-mb-h",
                    title: b.thread ? b.an ? b.an.text : "" : topic.title,
                    style: { height: HH + "px" },
                    onClick: () => onNavigate(b.thread, "")
                  }, h("span", null, b.thread ? "\u300C" + plain(b.an ? b.an.text : "") + "\u300D" : topic.title)),
                  b.qs.map((q) => h("button", {
                    key: q.id,
                    type: "button",
                    className: "vl-mb-q",
                    title: q.q,
                    style: { height: RH + "px" },
                    onClick: () => onNavigate(b.thread, q.id)
                  }, h("span", null, q.q)))
                );
              }),
              marks.map((m) => h("button", {
                key: "m:" + m.key,
                type: "button",
                className: "vl-mn vl-mmark",
                title: m.text,
                style: { left: m.x + "px", top: m.top + "px", width: MW + "px", height: MH + "px" },
                onClick: () => onNavigate(m.thread, m.qa, { mark: m.mark, in: m.w })
              }, h("span", null, short(m.text, 40))))
            ) : h("p", { className: "vl-small vl-muted" }, t("topic.mapEmpty"))
          )
        );
      }
      const PALETTE = [
        { key: "red", color: "#fca5a5" },
        { key: "orange", color: "#fdba74" },
        { key: "yellow", color: "#fde68a" },
        { key: "green", color: "#86efac" },
        { key: "teal", color: "#5eead4" },
        { key: "blue", color: "#93c5fd" },
        { key: "purple", color: "#c4b5fd" },
        { key: "pink", color: "#f9a8d4" },
        { key: "gray", color: "#cbd5e1" }
      ];
      function ColorSelect({ value, onChange, t }) {
        const [open, setOpen] = useState(false);
        const rootRef = useRef(null);
        useEffect(() => {
          if (!open) return;
          const onDown = (e) => {
            if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false);
          };
          const onKey = (e) => {
            if (e.key === "Escape") setOpen(false);
          };
          document.addEventListener("mousedown", onDown, true);
          document.addEventListener("keydown", onKey);
          return () => {
            document.removeEventListener("mousedown", onDown, true);
            document.removeEventListener("keydown", onKey);
          };
        }, [open]);
        const current = PALETTE.find((p) => p.key === value) || null;
        const pick = (key) => {
          setOpen(false);
          if (key !== (value || "")) onChange(key);
        };
        const label = current ? t("topic.color." + current.key) : t("topic.noColor");
        return h(
          "div",
          { className: "vl-color-select", ref: rootRef },
          h(
            "button",
            {
              type: "button",
              className: "vl-color-btn",
              "aria-haspopup": "listbox",
              "aria-expanded": open,
              "aria-label": t("topic.color") + ": " + label,
              onClick: () => setOpen((v) => !v)
            },
            h("span", { className: cls("vl-color-swatch", !current && "none"), style: current ? { background: current.color } : void 0 }),
            h("span", { className: "vl-color-label" }, label),
            h("span", { className: "vl-color-caret", "aria-hidden": true }, "\u25BE")
          ),
          open ? h(
            "div",
            { className: "vl-color-menu", role: "listbox", "aria-label": t("topic.color") },
            h(
              "button",
              {
                type: "button",
                role: "option",
                "aria-selected": !current,
                className: cls("vl-color-option", !current && "on"),
                onClick: () => pick("")
              },
              h("span", { className: "vl-color-swatch none" }),
              h("span", null, t("topic.noColor"))
            ),
            PALETTE.map((p) => h(
              "button",
              {
                key: p.key,
                type: "button",
                role: "option",
                "aria-selected": value === p.key,
                className: cls("vl-color-option", value === p.key && "on"),
                onClick: () => pick(p.key)
              },
              h("span", { className: "vl-color-swatch", style: { background: p.color } }),
              h("span", null, t("topic.color." + p.key))
            ))
          ) : null
        );
      }
      function NoteCard({ note, qas, pending, active, isDraft, t, onOpen, onActivate, onDelete, onAsk, onCancel, onOpenFile }) {
        const [arm, setArm] = useState(false);
        const [follow, setFollow] = useState("");
        const [sending, setSending] = useState(false);
        const timer = useRef(0);
        useEffect(() => () => window.clearTimeout(timer.current), []);
        const askDelete = () => {
          if (arm) {
            setArm(false);
            onDelete();
          } else {
            setArm(true);
            window.clearTimeout(timer.current);
            timer.current = window.setTimeout(() => setArm(false), 4e3);
          }
        };
        const send = async () => {
          const text = follow.trim();
          if (!text || pending || sending) return;
          setSending(true);
          try {
            const ok = await onAsk(text);
            if (ok !== false) setFollow("");
          } catch {
          } finally {
            setSending(false);
          }
        };
        const bodyClick = (e) => {
          if (e.target.closest && e.target.closest("textarea,button,select,a,input")) return;
          onActivate?.();
          if (qas.length) onOpen();
        };
        const body = qas.map((qa) => h(
          "div",
          { key: qa.id },
          h("div", { className: "vl-cq" }, qa.q),
          h("div", { className: "vl-ca" }, h(Blocks, { blocks: qa.blocks, onOpenFile, stepKey: qa.id }))
        ));
        const pendingBody = pending ? h(
          "div",
          null,
          h("div", { className: "vl-cq" }, pending.question),
          h("div", { className: "vl-ca" }, h(Blocks, { blocks: partialBlocks(pending.text || ""), onOpenFile })),
          h("p", { className: "vl-status" }, t("topic.job" + (pending.statusKey === "writing" ? "Writing" : pending.statusKey === "researching" ? "Researching" : "Thinking")) + "\u2026")
        ) : null;
        const hasBody = qas.length > 0 || !!pending;
        return h(
          "div",
          {
            className: cls("vl-note-card", active && "on"),
            "data-note-thread": note.thread,
            title: qas.length ? t("topic.noteOpen") : void 0,
            onClick: bodyClick
          },
          h("div", { className: "vl-note-quote" }, note.anchor.text),
          hasBody ? h("div", { className: "vl-note-body" }, body, pendingBody) : null,
          pending ? null : h("textarea", {
            className: "vl-textarea vl-note-input",
            rows: 2,
            placeholder: t("topic.placeholderNote"),
            value: follow,
            disabled: sending,
            onChange: (e) => setFollow(e.target.value),
            onKeyDown: (e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
                e.preventDefault();
                send();
              }
            }
          }),
          h(
            "div",
            { className: "vl-note-foot" },
            !pending ? h("button", { type: "button", className: "vl-btn small primary vl-note-send", disabled: !follow.trim() || sending, onClick: send }, t("common.send")) : null,
            isDraft && !pending ? h("button", { type: "button", className: "vl-btn small ghost", onClick: onCancel }, t("common.cancel")) : null,
            !isDraft ? h("button", { type: "button", className: cls("vl-btn small ghost", arm && "danger"), onClick: askDelete }, arm ? t("common.confirmDelete") : t("common.delete")) : null
          )
        );
      }
      function notePages(topic, thread) {
        const out = [thread];
        for (let i = 0; i < out.length; i++) {
          for (const qa of pageQAs(topic, out[i])) {
            for (const n of notesOn(topic, qa.id)) if (!out.includes(n.thread)) out.push(n.thread);
          }
        }
        return out;
      }
      function TopicView({ topicId, initialPage = "", initialFocus = "", initialAsk = "", deps, t, store }) {
        const [topic, setTopic] = useState(null);
        const [loading, setLoading] = useState(true);
        const [error, setError] = useState("");
        const [page, setPageState] = useState(initialPage || "");
        const [focusQa, setFocusQa] = useState(initialFocus || "");
        const [focusMark, setFocusMark] = useState(null);
        const [focusSeq, setFocusSeq] = useState(0);
        const [pending, setPending] = useState(null);
        const [input, setInput] = useState("");
        const [retellDraft, setRetellDraft] = useState(null);
        const [draft, setDraft] = useState(null);
        const [activeNote, setActiveNote] = useState(null);
        const [settingsOpen, setSettingsOpen] = useState(false);
        const [filesOpen, setFilesOpen] = useState(false);
        const [mapOpen, setMapOpen] = useState(false);
        const [fileModal, setFileModal] = useState(null);
        const [toolbar, setToolbar] = useState(null);
        const [toast, setToast] = useState("");
        const [noteDelArm, setNoteDelArm] = useState("");
        const toastTimer = useRef(0);
        const noteDelTimer = useRef(0);
        const mainRef = useRef(null);
        const railRef = useRef(null);
        const composerRef = useRef(null);
        const pageRef = useRef(page);
        pageRef.current = page;
        const pendingRef = useRef(pending);
        pendingRef.current = pending;
        const initialAskRef = useRef(false);
        const cancelRequestedRef = useRef(false);
        const refreshSeq = useRef(0);
        const activeTopicRef = useRef(topicId);
        activeTopicRef.current = topicId;
        const showToast = useCallback((message) => {
          setToast(message);
          window.clearTimeout(toastTimer.current);
          toastTimer.current = window.setTimeout(() => setToast(""), 3200);
        }, []);
        const refreshTopic = useCallback(async () => {
          const seq = ++refreshSeq.current;
          try {
            const res = await deps.call("getTopic", { topicId });
            if (seq !== refreshSeq.current || activeTopicRef.current !== topicId) return;
            setTopic(res.topic);
            setError("");
          } catch (e) {
            if (seq !== refreshSeq.current || activeTopicRef.current !== topicId) return;
            setError(e?.message || t("common.loadFailed"));
          }
        }, [deps, topicId, t]);
        useEffect(() => {
          let alive = true;
          const seq = ++refreshSeq.current;
          setLoading(true);
          deps.call("getTopic", { topicId }).then((res) => {
            if (!alive || seq !== refreshSeq.current || activeTopicRef.current !== topicId) return;
            setTopic(res.topic);
            setError("");
            setLoading(false);
          }).catch((e) => {
            if (!alive || seq !== refreshSeq.current) return;
            setError(e?.message || t("common.loadFailed"));
            setLoading(false);
          });
          return () => {
            alive = false;
          };
        }, [topicId, deps, t]);
        useEffect(() => {
          setPageState(initialPage || "");
          setFocusQa(initialFocus || "");
          setActiveNote(null);
          setRetellDraft(null);
          setDraft(null);
          setToolbar(null);
        }, [topicId, initialPage, initialFocus]);
        useEffect(() => {
          if (typeof deps.subscribeTopic !== "function") return void 0;
          return deps.subscribeTopic((changedTopicId) => {
            if (!changedTopicId || changedTopicId === topicId) refreshTopic();
          });
        }, [deps, topicId, refreshTopic]);
        useEffect(() => {
          if (!topic?.preparing || deps.hasChangeStream) return;
          const timer = window.setInterval(() => {
            refreshTopic();
          }, FALLBACK_PREPARING_POLL_MS);
          return () => window.clearInterval(timer);
        }, [topic?.preparing, refreshTopic, deps.hasChangeStream]);
        useEffect(() => {
          setToolbar(null);
          const root = mainRef.current?.closest?.(".vl-root");
          if (root) root.scrollTop = 0;
        }, [page]);
        useEffect(() => {
          const el = composerRef.current;
          if (!el) return;
          el.style.height = "auto";
          el.style.height = Math.min(160, el.scrollHeight + 2) + "px";
        }, [input]);
        useEffect(() => {
          const root = mainRef.current?.closest?.(".vl-root");
          if (!root) return;
          const onScroll = () => setToolbar(null);
          root.addEventListener("scroll", onScroll, { passive: true });
          return () => root.removeEventListener("scroll", onScroll);
        }, [topicId, topic?.id]);
        useEffect(() => {
          if (!fileModal) return;
          const onKey = (e) => {
            if (e.key === "Escape") setFileModal(null);
          };
          window.addEventListener("keydown", onKey);
          return () => window.removeEventListener("keydown", onKey);
        }, [fileModal]);
        useEffect(() => {
          setNoteDelArm("");
          window.clearTimeout(noteDelTimer.current);
        }, [page]);
        useEffect(() => () => window.clearTimeout(noteDelTimer.current), []);
        const retellFor = useCallback((thread) => {
          const stored = retellOf(topic, thread);
          if (stored) return stored;
          if (retellDraft && retellDraft.thread === thread) return retellDraft.retell;
          return null;
        }, [topic, retellDraft]);
        const anchorFor = useCallback((thread) => {
          const stored = anchorOf(topic, thread);
          if (stored) return stored;
          if (draft && draft.thread === thread) return draft.anchor;
          return null;
        }, [topic, draft]);
        const parentFor = useCallback((thread) => {
          if (!thread || thread === "~r") return "";
          if (retellFor(thread)) return "~r";
          const an = anchorFor(thread);
          const src = an && qaById(topic, an.qa);
          return src ? src.thread || "" : "";
        }, [topic, retellFor, anchorFor]);
        const pathFor = useCallback((thread) => {
          const out = [];
          for (let x = thread, n = 0; x && n < 50; n++) {
            out.unshift(x);
            x = parentFor(x);
          }
          return out;
        }, [parentFor]);
        const labelFor = useCallback((thread) => {
          if (!thread) return topic?.title || "";
          if (thread === "~r") return t("topic.retellGroup");
          const r = retellFor(thread);
          if (r) {
            const src = qaById(topic, r.qa);
            return src ? src.q : t("topic.retellTitle");
          }
          const an = anchorFor(thread);
          return an ? plain(an.text) : "";
        }, [topic, retellFor, anchorFor, t]);
        const navigateTo = useCallback((thread, focus = "", mark = null) => {
          setPageState(thread || "");
          setFocusQa(focus || "");
          setFocusMark(mark || null);
          setFocusSeq((n) => n + 1);
          setNoteDelArm("");
          window.clearTimeout(noteDelTimer.current);
          setActiveNote(null);
          setToolbar(null);
        }, []);
        useEffect(() => {
          const rail = railRef.current;
          const main = mainRef.current;
          if (!rail || !main) return;
          const cards = Array.from(rail.querySelectorAll("[data-note-thread]"));
          if (!cards.length) {
            rail.style.minHeight = "";
            return;
          }
          if (getComputedStyle(cards[0]).position !== "absolute") {
            rail.style.minHeight = "";
            return;
          }
          const base = rail.getBoundingClientRect().top;
          const cse = window.CSS && window.CSS.escape ? window.CSS.escape : (v) => v;
          const items = cards.map((c) => {
            const th = c.getAttribute("data-note-thread") || "";
            let a = null;
            try {
              a = main.querySelector('.vl-cm[data-thread="' + cse(th) + '"]');
            } catch {
            }
            return { c, want: a ? a.getBoundingClientRect().top - base - 8 : 0, h: c.offsetHeight };
          }).sort((a, b) => a.want - b.want);
          const pos = items.map((x) => x.want);
          const k = items.findIndex((x) => x.c.classList.contains("on"));
          if (k >= 0) for (let i = k - 1; i >= 0; i--) pos[i] = Math.min(pos[i], pos[i + 1] - items[i].h - 10);
          for (let i = 0; i < items.length; i++) pos[i] = Math.max(pos[i], i ? pos[i - 1] + items[i - 1].h + 10 : 0);
          items.forEach((x, i) => {
            x.c.style.top = Math.round(pos[i]) + "px";
          });
          const last = items.length - 1;
          rail.style.minHeight = Math.ceil(pos[last] + items[last].h + 24) + "px";
        });
        const openRetell = useCallback((qaId) => {
          const existing = arr(topic?.qas).find((q) => q.retell && q.retell.qa === qaId && q.thread);
          if (existing) {
            navigateTo(existing.thread);
            return;
          }
          if (retellDraft && retellDraft.retell?.qa === qaId) {
            navigateTo(retellDraft.thread);
            return;
          }
          const thread = newId();
          setRetellDraft({ thread, retell: { qa: qaId } });
          navigateTo(thread);
          window.setTimeout(() => composerRef.current?.focus(), 60);
        }, [topic, retellDraft, navigateTo]);
        const submitQuestion = useCallback(async (rawText, opts = {}) => {
          const question = String(rawText ?? "").trim();
          if (!question || pendingRef.current) return false;
          const thread = opts.thread != null ? opts.thread : pageRef.current;
          if (thread === "~r") return false;
          const anchor = opts.anchor || anchorFor(thread) || null;
          const retell = opts.retell || retellFor(thread) || null;
          setToolbar(null);
          setError("");
          if (!opts.fromCard) setInput("");
          if (!opts.fromCard && opts.thread && opts.thread !== pageRef.current) navigateTo(thread);
          const initial = { question, thread, anchor, retell, jobId: "", text: "", statusKey: "thinking" };
          cancelRequestedRef.current = false;
          setPending(initial);
          try {
            const res = await deps.call("ask", { topicId, question, thread, anchor, retell, card: !!opts.card });
            setPending((prev) => prev ? { ...prev, jobId: res.jobId } : prev);
            if (cancelRequestedRef.current) {
              cancelRequestedRef.current = false;
              try {
                await deps.call("cancelJob", { jobId: res.jobId });
              } catch {
              }
            }
            const out = await waitForJob(deps.api, res.jobId, (job) => {
              setPending((prev) => prev ? { ...prev, text: job.text || "", statusKey: job.statusKey || prev.statusKey } : prev);
            });
            setPending(null);
            setDraft((prev) => prev && prev.thread === thread ? null : prev);
            setRetellDraft((prev) => prev && prev.thread === thread ? null : prev);
            await refreshTopic();
            deps.refreshHome();
            if (!opts.fromCard && out?.qaId) setFocusQa(out.qaId);
            return true;
          } catch (e) {
            cancelRequestedRef.current = false;
            const code = e?.code || e?.message || "";
            const cancelled = code === "cancelled";
            setPending(null);
            if (!cancelled) {
              setError(e?.message || t("common.jobFailed"));
              if (!opts.fromCard) setInput((prev) => prev || question);
            }
            showToast(cancelled ? t("common.cancelled") : e?.message || t("common.jobFailed"));
            return false;
          }
        }, [deps, topicId, retellFor, anchorFor, navigateTo, refreshTopic, showToast, t]);
        useEffect(() => {
          if (!initialAsk || !topic || initialAskRef.current) return;
          initialAskRef.current = true;
          const asked = arr(topic.qas).some((q) => !q.thread && !q.retell && !q.anchor && q.q === initialAsk);
          if (!asked) submitQuestion(initialAsk);
        }, [initialAsk, topic, submitQuestion]);
        const stopPending = async () => {
          const jobId = pending?.jobId;
          if (!jobId) {
            cancelRequestedRef.current = true;
            return;
          }
          try {
            await deps.call("cancelJob", { jobId });
          } catch {
          }
        };
        const openFile = useCallback(async (name) => {
          try {
            const res = await deps.call("readFile", { topicId, name });
            setFileModal({ name: res.file.name, text: res.file.text });
          } catch (e) {
            showToast(e?.message || t("topic.fileOpenFailed"));
          }
        }, [deps, topicId, showToast, t]);
        const setPageColor = async (value) => {
          if (!page) return;
          const head = pageQAs(topic, page).find((q) => q.anchor || q.retell);
          if (!head) return;
          try {
            await deps.call("updateQA", { topicId, qaId: head.id, patch: { color: value || null } });
            await refreshTopic();
          } catch (e) {
            showToast(e?.message || t("common.failed"));
          }
        };
        const deleteCurrentNote = async (thread) => {
          const pages = notePages(topic, thread);
          const ids = [];
          for (const p of pages) for (const qa of pageQAs(topic, p)) ids.push(qa.id);
          try {
            await deps.call("deleteNote", { topicId, ids });
            const parent = parentFor(thread);
            navigateTo(parent === "~r" ? "" : parent);
            await refreshTopic();
            deps.refreshHome();
            showToast(t("toast.noteDeleted"));
          } catch (e) {
            showToast(e?.message || t("common.failed"));
          }
        };
        const currentQAs = topic ? pageQAs(topic, page) : [];
        const currentRetell = retellFor(page);
        const currentAnchor = anchorFor(page);
        const currentHead = currentQAs.find((q) => q.anchor || q.retell) || null;
        const isRetell = !!currentRetell;
        const checkSelection = useCallback(() => {
          const info = selectionInfo();
          if (!info) {
            setToolbar(null);
            return;
          }
          const [a, b] = trimRange(info.full, info.start, info.end);
          if (b <= a) {
            setToolbar(null);
            return;
          }
          const qa = qaById(topic, info.qaId);
          if (!qa) {
            setToolbar(null);
            return;
          }
          const marks = arr(info.in === "q" ? qa.qmarks : qa.marks);
          let markIndex = -1;
          let canMerge = false;
          for (let i = 0; i < marks.length; i++) {
            const loc = locate(info.full, marks[i]);
            if (loc && !(loc[1] <= a || loc[0] >= b)) {
              if (markIndex < 0) markIndex = i;
              if (!(loc[0] === a && loc[1] === b)) canMerge = true;
            }
          }
          const rect = info.rect;
          setToolbar({
            info: { ...info, start: a, end: b, text: info.full.slice(a, b) },
            markIndex,
            canMerge,
            top: Math.max(8, rect.top - 44),
            left: Math.max(8, Math.min(window.innerWidth - 220, rect.left + rect.width / 2 - 80))
          });
        }, [topic]);
        const onMainMouseUp = (e) => {
          if (e.target.closest && e.target.closest(".vl-toolbar")) return;
          window.setTimeout(() => {
            if (selectionInfo()) checkSelection();
            else {
              const markEl = e.target.closest && e.target.closest(".vl-hl");
              if (markEl) {
                const qaEl = markEl.closest("[data-qa-id]");
                const qa = qaEl && qaById(topic, qaEl.dataset.qaId);
                if (!qa) return;
                const inQ = markEl.dataset.in === "q";
                const marks = arr(inQ ? qa.qmarks : qa.marks);
                const index = Number(markEl.dataset.mark);
                const mark = marks[index];
                if (!mark) return;
                const full = (inQ ? qaEl.querySelector(".vl-question") : qaEl.querySelector(".vl-answer"))?.textContent || "";
                const rect = markEl.getBoundingClientRect();
                setToolbar({
                  info: { qaId: qa.id, in: inQ ? "q" : "a", start: mark.start, end: mark.end, full, text: mark.text },
                  markIndex: index,
                  top: Math.max(8, rect.top - 44),
                  left: Math.max(8, Math.min(window.innerWidth - 220, rect.left + rect.width / 2 - 80))
                });
              } else {
                setToolbar(null);
              }
            }
          }, 0);
        };
        const onMainClick = (e) => {
          if (e.target.closest && e.target.closest(".vl-toolbar")) return;
          const cm = e.target.closest && e.target.closest(".vl-cm");
          if (cm && window.getSelection()?.isCollapsed) {
            setActiveNote(cm.dataset.thread);
            return;
          }
          if (!window.getSelection()?.isCollapsed) return;
          setToolbar(null);
        };
        const toolbarAction = async (action) => {
          const bar = toolbar;
          setToolbar(null);
          window.getSelection()?.removeAllRanges();
          if (!bar) return;
          const { info, markIndex } = bar;
          const qa = qaById(topic, info.qaId);
          if (!qa) return;
          if (action === "note") {
            if (info.in !== "a") return;
            const thread = newId();
            setDraft({ thread, anchor: { qa: info.qaId, start: info.start, end: info.end, text: info.text } });
            setActiveNote(thread);
            return;
          }
          const key = info.in === "q" ? "qmarks" : "marks";
          if (action === "unmark") {
            if (markIndex < 0) return;
            const next = arr(qa[key]).filter((_, i) => i !== markIndex);
            try {
              await deps.call("updateQA", { topicId, qaId: qa.id, patch: { [key]: next } });
              await refreshTopic();
              showToast(t("toast.unmarked"));
            } catch (e) {
              showToast(e?.message || t("common.failed"));
            }
            return;
          }
          if (action === "mark") {
            const next = mergeMarks(arr(qa[key]), info.full, info.start, info.end).marks;
            try {
              await deps.call("updateQA", { topicId, qaId: qa.id, patch: { [key]: next } });
              await refreshTopic();
              showToast(t("toast.marked"));
            } catch (e) {
              showToast(e?.message || t("common.failed"));
            }
          }
        };
        if (loading && !topic) {
          return h("div", { className: "vl-home" }, h("p", { className: "vl-muted" }, t("common.loading")));
        }
        if (!topic) {
          return h(
            "div",
            { className: "vl-home" },
            h("p", { className: "vl-error" }, error || t("topic.noTopic")),
            h("button", { type: "button", className: "vl-btn", onClick: () => store.set({ route: { kind: "home" } }) }, t("common.backHome"))
          );
        }
        const notesForPage = currentQAs.flatMap((qa) => notesOn(topic, qa.id));
        const railNotes = notesForPage.slice();
        if (draft && draft.anchor && currentQAs.some((qa) => qa.id === draft.anchor.qa) && !railNotes.some((n) => n.thread === draft.thread)) {
          railNotes.push({ thread: draft.thread, anchor: draft.anchor });
        }
        const tocKids = (thread) => {
          if (thread === "~r") return retellPages(topic);
          const out = [];
          for (const qa of pageQAs(topic, thread)) {
            for (const n of notesOn(topic, qa.id)) if (!out.includes(n.thread)) out.push(n.thread);
          }
          return out;
        };
        const tocItem = (thread, isGroup = false) => {
          const kids = tocKids(thread);
          const label = thread === "" ? topic.title : thread === "~r" ? t("topic.retellGroup") : labelFor(thread);
          const head = thread ? pageQAs(topic, thread).find((q) => q.anchor || q.retell) : null;
          const color = head?.color ? PALETTE.find((p) => p.key === head.color)?.color : "";
          return h(
            "li",
            { key: thread || "root" },
            thread === "~r" ? h("div", { className: "vl-toc-item root", style: { cursor: "default" } }, label) : h("button", {
              type: "button",
              className: cls("vl-toc-item", !thread && "root", page === thread && "now"),
              onClick: () => navigateTo(thread),
              title: label
            }, h("span", null, short(label, 28)), color ? h("span", { className: "vl-toc-dot", style: { background: color } }) : null),
            kids.length ? h("ul", null, kids.map((k) => tocItem(k))) : null
          );
        };
        const rootStarters = !page && !currentQAs.length && !pending ? arr(topic.starters).filter(Boolean) : [];
        const pageTitle = !page ? topic.title : isRetell ? t("topic.retellOf", { q: short(qaById(topic, currentRetell.qa)?.q || "", 60) }) : currentAnchor ? short(currentAnchor.text, 80) : labelFor(page);
        const placeholder = isRetell ? t("topic.placeholderRetell") : t("topic.placeholder");
        const composerDisabled = !!pending || page === "~r";
        const pendingHere = pending && (pending.thread || "") === page;
        return h(
          "div",
          { className: "vl-shell" },
          h(
            "div",
            { className: "vl-topic-header" },
            h(
              "div",
              { className: "vl-topic-topbar" },
              h("button", { type: "button", className: "vl-btn ghost", onClick: () => store.set({ route: { kind: "home" } }) }, "\u2190 " + t("nav")),
              h("button", { type: "button", className: "vl-topic-title", onClick: () => navigateTo("") }, topic.title),
              h(
                "div",
                { className: "vl-topic-actions" },
                h("button", { type: "button", className: "vl-btn small", onClick: () => setMapOpen(true) }, t("topic.map")),
                h("button", { type: "button", className: "vl-btn small", onClick: () => setFilesOpen((v) => !v) }, t("topic.files")),
                h("button", { type: "button", className: "vl-btn small", onClick: () => setSettingsOpen((v) => !v) }, t("topic.settings"))
              )
            ),
            filesOpen ? h("div", { className: "vl-topic-panel" }, h(FilesPanel, { open: true, topic, t, deps, onOpenFile: openFile })) : null,
            settingsOpen ? h("div", { className: "vl-topic-panel" }, h(SettingsPanel, { topic, t, deps, onRefresh: refreshTopic, onToast: showToast })) : null
          ),
          topic.preparing ? h("div", { className: "vl-banner" }, t("topic.jobPreparing") + "\u2026") : null,
          topic.prepError ? h("div", { className: "vl-banner error" }, t("topic.prepFailed") + topic.prepError) : null,
          error ? h("div", { className: "vl-banner error" }, error) : null,
          h(
            "div",
            { className: "vl-topic-grid" },
            h(
              "nav",
              { className: "vl-toc", "aria-label": t("topic.toc") },
              h("p", { className: "vl-toc-title" }, t("topic.toc")),
              h(
                "ul",
                { className: "vl-toc-list" },
                tocItem(""),
                retellPages(topic).length ? tocItem("~r", true) : null
              )
            ),
            h(
              "main",
              { className: "vl-main", ref: mainRef, onMouseUp: onMainMouseUp, onKeyUp: (e) => {
                if (e.shiftKey) checkSelection();
              }, onClick: onMainClick },
              h(
                "div",
                { className: "vl-main-box" },
                page ? h(
                  "div",
                  { className: "vl-page-head" },
                  isRetell ? h(
                    Fragment,
                    null,
                    h("h1", null, pageTitle),
                    h(
                      "p",
                      { className: "vl-small vl-muted" },
                      qaById(topic, currentRetell.qa) ? h("button", { type: "button", className: "vl-btn small", onClick: () => {
                        const src = qaById(topic, currentRetell.qa);
                        navigateTo(src.thread || "", src.id);
                      } }, t("topic.retellSource")) : t("topic.noSource")
                    )
                  ) : h(
                    Fragment,
                    null,
                    h("div", { className: "vl-page-quote" }, currentAnchor?.text || ""),
                    h(
                      "p",
                      { className: "vl-small vl-muted vl-wrap" },
                      (() => {
                        const src = currentAnchor && qaById(topic, currentAnchor.qa);
                        return src ? h("button", { type: "button", className: "vl-btn small", onClick: () => navigateTo(src.thread || "", src.id) }, t("topic.relatedTo", { q: short(src.q, 40) })) : null;
                      })(),
                      currentHead ? h(ColorSelect, { key: page, value: currentHead.color || "", onChange: setPageColor, t }) : null,
                      currentHead ? h("button", {
                        type: "button",
                        className: "vl-btn small danger",
                        onClick: () => {
                          if (noteDelArm === page) {
                            setNoteDelArm("");
                            window.clearTimeout(noteDelTimer.current);
                            deleteCurrentNote(page);
                          } else {
                            setNoteDelArm(page);
                            window.clearTimeout(noteDelTimer.current);
                            noteDelTimer.current = window.setTimeout(() => setNoteDelArm(""), 5e3);
                          }
                        }
                      }, noteDelArm === page ? t("common.confirmDelete") : t("common.delete")) : null
                    )
                  )
                ) : null,
                !page && !currentQAs.length && !pendingHere ? h(
                  "div",
                  { className: "vl-empty" },
                  h("h1", null, topic.title),
                  topic.scope ? h("p", null, topic.scope) : null,
                  rootStarters.length ? h("div", { className: "vl-starter-list" }, rootStarters.map((starter, i) => h("button", { key: i, type: "button", className: "vl-starter", onClick: () => {
                    setInput(starter);
                    composerRef.current?.focus();
                  } }, starter))) : null
                ) : null,
                currentQAs.map((qa) => h(QAArticle, {
                  key: qa.id,
                  qa,
                  topic,
                  t,
                  deps: {
                    ...deps,
                    openRetell
                  },
                  activeNote,
                  isRetellPage: isRetell,
                  focus: focusQa === qa.id,
                  focusMark: focusQa === qa.id ? focusMark : null,
                  focusToken: focusSeq,
                  draftAnchor: draft && draft.anchor && draft.anchor.qa === qa.id ? draft : null,
                  onRefresh: refreshTopic,
                  onToast: showToast,
                  onOpenFile: openFile
                })),
                pendingHere ? h(
                  "article",
                  { className: "vl-qa vl-pending" },
                  h("div", { className: "vl-question" }, pending.question),
                  h(
                    "div",
                    { className: "vl-answer" },
                    h(Blocks, { blocks: partialBlocks(pending.text || ""), onOpenFile: openFile }),
                    h("p", { className: "vl-status" }, t("topic.job" + (pending.statusKey === "writing" ? "Writing" : pending.statusKey === "researching" ? "Researching" : "Thinking")) + "\u2026")
                  )
                ) : null,
                h(
                  "div",
                  { className: "vl-composer" },
                  h("textarea", {
                    ref: composerRef,
                    rows: 1,
                    value: input,
                    placeholder,
                    disabled: composerDisabled,
                    onChange: (e) => setInput(e.target.value),
                    onKeyDown: (e) => {
                      if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
                        e.preventDefault();
                        submitQuestion(input);
                      }
                    }
                  }),
                  pending ? h("button", { type: "button", className: "vl-btn", onClick: stopPending }, t("common.stop")) : h("button", { type: "button", className: "vl-round-send", disabled: composerDisabled || !input.trim(), "aria-label": t("common.send"), onClick: () => submitQuestion(input) }, "\u2191")
                )
              )
            ),
            h(
              "aside",
              { className: "vl-rail", ref: railRef, "aria-label": t("topic.rail") },
              railNotes.map((note) => {
                const isDraftNote = !!(draft && draft.thread === note.thread);
                const qas = pageQAs(topic, note.thread);
                return h(NoteCard, {
                  key: note.thread,
                  note,
                  qas,
                  pending: pending && pending.thread === note.thread ? pending : null,
                  active: activeNote === note.thread || isDraftNote,
                  isDraft: isDraftNote,
                  t,
                  onOpen: () => navigateTo(note.thread),
                  onActivate: () => setActiveNote(note.thread),
                  onDelete: () => deleteCurrentNote(note.thread),
                  onAsk: (text) => submitQuestion(text, {
                    thread: note.thread,
                    ...qas.length ? {} : { anchor: note.anchor },
                    card: true,
                    fromCard: true
                  }),
                  onCancel: () => {
                    setDraft(null);
                    setActiveNote(null);
                  },
                  onOpenFile: openFile
                });
              })
            )
          ),
          h(MapModal, { open: mapOpen, topic, t, currentPage: page, onClose: () => setMapOpen(false), onNavigate: (thread, qa, mark) => {
            setMapOpen(false);
            navigateTo(thread, qa || "", mark || null);
          } }),
          toolbar ? h(
            "div",
            { className: "vl-toolbar", style: { top: toolbar.top, left: toolbar.left }, onMouseDown: (e) => e.preventDefault() },
            toolbar.info.in === "a" ? h("button", { type: "button", onClick: () => toolbarAction("note") }, t("topic.newNote")) : null,
            toolbar.markIndex >= 0 ? h("button", { type: "button", onClick: () => toolbarAction("unmark") }, t("topic.unmark")) : null,
            toolbar.markIndex < 0 || toolbar.canMerge ? h("button", { type: "button", onClick: () => toolbarAction("mark") }, t("topic.mark")) : null
          ) : null,
          fileModal ? h(
            "div",
            { className: "vl-modal-mask", onClick: () => setFileModal(null) },
            h(
              "div",
              { className: "vl-modal", onClick: (e) => e.stopPropagation() },
              h(
                "div",
                { className: "vl-modal-head" },
                h("h2", null, fileModal.name),
                h("button", { type: "button", className: "vl-btn small", onClick: () => setFileModal(null) }, t("common.close"))
              ),
              /\.(md|markdown)$/i.test(fileModal.name) ? h("div", { className: "vl-md" }, renderMarkdown(fileModal.text, "file")) : h("pre", { className: "vl-code-block" }, fileModal.text)
            )
          ) : null,
          toast ? h("div", { className: "vl-toast", role: "status" }, toast) : null
        );
      }
      function ReviewView({ deps, t, store }) {
        const [data, setData] = useState(null);
        const [pausedData, setPausedData] = useState(null);
        const [showPaused, setShowPaused] = useState(false);
        const [index, setIndex] = useState(0);
        const [revealed, setRevealed] = useState(false);
        const [loading, setLoading] = useState(true);
        const [error, setError] = useState("");
        const [ratingBusy, setRatingBusy] = useState(false);
        const [done, setDone] = useState(false);
        const [fileModal, setFileModal] = useState(null);
        const loadSeq = useRef(0);
        const load = useCallback(async () => {
          const seq = ++loadSeq.current;
          setLoading(true);
          setError("");
          setDone(false);
          setIndex(0);
          setRevealed(false);
          try {
            const [res, paused] = await Promise.all([
              deps.call("listDue", { limit: 5 }),
              deps.call("listDue", { limit: 50, paused: true }).catch(() => null)
            ]);
            if (seq !== loadSeq.current) return;
            setData(res);
            if (paused) setPausedData(paused);
          } catch (e) {
            if (seq !== loadSeq.current) return;
            setError(e?.message || t("review.loadFailed"));
          } finally {
            if (seq === loadSeq.current) setLoading(false);
          }
        }, [deps, t]);
        useEffect(() => {
          load();
        }, [load]);
        useEffect(() => {
          if (!fileModal) return;
          const onKey = (e) => {
            if (e.key === "Escape") setFileModal(null);
          };
          window.addEventListener("keydown", onKey);
          return () => window.removeEventListener("keydown", onKey);
        }, [fileModal]);
        const items = arr(data?.items);
        const item = items[index] || null;
        const answerQA = item?.kind === "answer" ? data?.qas?.[item.qaId] : null;
        const pausedItems = arr(pausedData?.items);
        const pausedCount = pausedData?.pausedCount ?? pausedItems.length;
        const rate = async (rating) => {
          if (!item || ratingBusy) return;
          setRatingBusy(true);
          try {
            await deps.call("rateReview", { itemId: item.id, rating, expectedDueAt: item.dueAt });
            deps.refreshHome();
            if (index + 1 < items.length) {
              setIndex(index + 1);
              setRevealed(false);
            } else {
              setDone(true);
              await load();
              setDone(true);
            }
          } catch (e) {
            setError(e?.message || t("common.failed"));
          }
          setRatingBusy(false);
        };
        const pauseCurrent = async () => {
          if (!item || ratingBusy) return;
          setRatingBusy(true);
          setError("");
          try {
            await deps.call("setReviewActive", { itemId: item.id, active: false });
            deps.refreshHome();
            await load();
          } catch (e) {
            setError(e?.message || t("common.failed"));
          }
          setRatingBusy(false);
        };
        const resumeItem = async (itemId) => {
          if (ratingBusy) return;
          setRatingBusy(true);
          setError("");
          try {
            await deps.call("setReviewActive", { itemId, active: true });
            deps.refreshHome();
            await load();
          } catch (e) {
            setError(e?.message || t("common.failed"));
          }
          setRatingBusy(false);
        };
        const openFile = async (name) => {
          if (!item) return;
          try {
            const res = await deps.call("readFile", { topicId: item.topicId, name });
            setFileModal({ name: res.file.name, text: res.file.text });
          } catch (e) {
            setError(e?.message || t("topic.fileOpenFailed"));
          }
        };
        if (loading && !data) return h("div", { className: "vl-review-page" }, h("p", { className: "vl-muted" }, t("common.loading")));
        return h(
          "div",
          { className: "vl-review-page" },
          h(
            "div",
            { className: "vl-topic-topbar" },
            h("button", { type: "button", className: "vl-btn ghost", onClick: () => store.set({ route: { kind: "home" } }) }, "\u2190 " + t("nav")),
            h("div", { className: "vl-topic-title" }, t("review.title")),
            h(
              "button",
              { type: "button", className: "vl-btn small", onClick: () => {
                setShowPaused((v) => !v);
                setRevealed(false);
              } },
              showPaused ? t("review.hidePaused") : t("review.showPaused") + (pausedCount ? " (" + pausedCount + ")" : "")
            ),
            h("button", { type: "button", className: "vl-btn small", disabled: loading || ratingBusy, onClick: load }, t("common.retry"))
          ),
          error ? h("div", { className: "vl-banner error" }, error) : null,
          loading ? h("p", { className: "vl-status" }, t("common.loading")) : null,
          showPaused ? h(
            "div",
            { className: "vl-review-card" },
            pausedItems.length ? h(
              Fragment,
              null,
              h("p", { className: "vl-small vl-muted" }, t("review.pausedHint")),
              pausedItems.map((p) => h(
                "div",
                { key: p.id, className: "vl-row", style: { padding: "8px 0", borderBottom: "1px solid var(--vl-border)" } },
                h("span", { className: "vl-grow" }, p.prompt),
                h("button", { type: "button", className: "vl-btn small", disabled: ratingBusy, onClick: () => resumeItem(p.id) }, t("review.resume"))
              ))
            ) : h("p", { className: "vl-md-p" }, t("review.noPaused"))
          ) : null,
          !showPaused && done && !items.length ? h(
            "div",
            { className: "vl-review-card" },
            h("p", { className: "vl-md-p" }, t("review.done")),
            h("p", { className: "vl-small vl-muted" }, t("review.nothingDue")),
            h("button", { type: "button", className: "vl-btn primary", onClick: () => store.set({ route: { kind: "home" } }) }, t("review.back"))
          ) : null,
          !showPaused && done && items.length ? h(
            "div",
            { className: "vl-review-card" },
            h("p", { className: "vl-md-p" }, t("review.done")),
            h("button", { type: "button", className: "vl-btn primary", onClick: load }, t("review.nextBatch"))
          ) : null,
          !showPaused && !done && !item ? h(
            "div",
            { className: "vl-review-card" },
            h("p", { className: "vl-md-p" }, t("review.nothingDue")),
            h("button", { type: "button", className: "vl-btn primary", onClick: () => store.set({ route: { kind: "home" } }) }, t("review.back"))
          ) : null,
          !showPaused && !done && item ? h(
            "div",
            { className: "vl-review-card" },
            h(
              "div",
              { className: "vl-row" },
              h("span", { className: "vl-small vl-muted vl-grow" }, t("review.source", { title: item.topicTitle })),
              h("span", { className: "vl-small vl-muted" }, t("review.progress", { n: index + 1 }))
            ),
            h("div", { className: "vl-review-q" }, item.prompt),
            !revealed ? h(
              "div",
              null,
              item.kind === "question" && arr(item.choices).length ? h("ul", { className: "vl-review-choices" }, arr(item.choices).map((c) => h("li", { key: c.id }, c.text))) : null,
              h("p", { className: "vl-small vl-muted" }, t("review.answerHint")),
              h("button", { type: "button", className: "vl-btn primary", onClick: () => setRevealed(true) }, t("review.showAnswer"))
            ) : h(
              "div",
              null,
              h(
                "div",
                { className: "vl-review-answer" },
                item.kind === "answer" && answerQA ? h(Blocks, { blocks: answerQA.blocks, onOpenFile: openFile }) : item.kind === "question" ? h(
                  Fragment,
                  null,
                  h("div", { className: "vl-small vl-muted" }, t("topic.modelAnswer")),
                  h("div", { className: "vl-md" }, item.choices?.length ? renderMarkdown(arr(item.choices).find((c) => c.id === item.answer)?.text || item.answer || "", "review") : renderMarkdown(item.answer || "", "review")),
                  item.explanation ? h("p", { className: "vl-small vl-muted" }, item.explanation) : null
                ) : null
              ),
              h(
                "div",
                { className: "vl-review-rating" },
                h("button", { type: "button", className: "vl-btn", disabled: ratingBusy, onClick: () => rate("again") }, t("review.again")),
                h("button", { type: "button", className: "vl-btn", disabled: ratingBusy, onClick: () => rate("hard") }, t("review.hard")),
                h("button", { type: "button", className: "vl-btn primary", disabled: ratingBusy, onClick: () => rate("good") }, t("review.good"))
              )
            ),
            h(
              "div",
              { className: "vl-row", style: { marginTop: 12 } },
              h("span", { className: "vl-grow" }),
              h("button", { type: "button", className: "vl-btn small ghost", disabled: ratingBusy, onClick: pauseCurrent }, t("review.pause"))
            )
          ) : null,
          fileModal ? h(
            "div",
            { className: "vl-modal-mask", onClick: () => setFileModal(null) },
            h(
              "div",
              { className: "vl-modal", onClick: (e) => e.stopPropagation() },
              h(
                "div",
                { className: "vl-modal-head" },
                h("h2", null, fileModal.name),
                h("button", { type: "button", className: "vl-btn small", onClick: () => setFileModal(null) }, t("common.close"))
              ),
              /\.(md|markdown)$/i.test(fileModal.name) ? h("div", { className: "vl-md" }, renderMarkdown(fileModal.text, "rfile")) : h("pre", { className: "vl-code-block" }, fileModal.text)
            )
          ) : null
        );
      }
      function useUiStore(store) {
        return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
      }
      function SidebarIcon({ size = 16 }) {
        return h(
          "svg",
          { viewBox: "0 0 24 24", width: size, height: size, fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true },
          h("path", { d: "M4.5 5.5A2.5 2.5 0 0 1 7 3h12.5v15.5H7A2.5 2.5 0 0 0 4.5 21z" }),
          h("path", { d: "M4.5 5.5v13.8" }),
          h("path", { d: "M8.5 7.5h7M8.5 11h7M8.5 14.5h4.5" })
        );
      }
      function SidebarDot({ wide, t: slotT }) {
        const snap = useUiStore(window.__vlStore);
        if (!snap.dueCount) return null;
        return h("span", { className: "vl-sidebar-dot", title: slotT ? slotT("sidebar.dot") : void 0, "aria-label": slotT ? slotT("sidebar.dot") : void 0 });
      }
      function MainPanel({ t: slotT, deps, store }) {
        const snap = useUiStore(store);
        const t = typeof slotT === "function" ? slotT : (key) => key;
        const route = snap.route || { kind: "home" };
        let content;
        if (route.kind === "topic") {
          content = h(TopicView, {
            key: route.topicId,
            topicId: route.topicId,
            initialPage: route.page || "",
            initialFocus: route.focusQa || "",
            initialAsk: route.ask || "",
            deps,
            t,
            store
          });
        } else if (route.kind === "review") content = h(ReviewView, { deps, t, store });
        else content = h(HomeView, { deps, t, snap, store });
        return h(
          "div",
          { className: "vl-root" },
          h(VlErrorBoundary, { key: (route.kind || "home") + ":" + (route.topicId || ""), t }, content)
        );
      }
      function createUiStore() {
        let state = {
          route: { kind: "home" },
          homeData: null,
          dueCount: 0,
          lastOpenSeq: 0
        };
        const listeners = /* @__PURE__ */ new Set();
        return {
          getSnapshot: () => state,
          subscribe: (fn) => {
            listeners.add(fn);
            return () => {
              listeners.delete(fn);
            };
          },
          set: (patch) => {
            state = { ...state, ...patch };
            for (const fn of [...listeners]) fn();
          }
        };
      }
      async function apply(ctx) {
        const t = ctx.locale.bind(NS);
        tr = t;
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), "vibe-learning: dictionaries");
        ctx.effect(() => installStyles(), "vibe-learning: styles");
        const store = createUiStore();
        window.__vlStore = store;
        const unmountRemote = await ctx.remote.$mount(createClientRemoteContribution());
        const ui = ctx.inject([`remote.${REMOTE_NAMESPACE}`, "remote.models", "slots", "locale", "layout"], (child) => {
          const api = () => child.remote[REMOTE_NAMESPACE];
          const modelsApi = () => child.remote.models;
          const call = async (method, input = {}) => {
            const fn = api()?.[method];
            if (typeof fn !== "function") throw new Error("Learning service is not ready");
            return unwrap(await fn(input));
          };
          const topicListeners = /* @__PURE__ */ new Set();
          const subscribeTopic = (fn) => {
            topicListeners.add(fn);
            return () => {
              topicListeners.delete(fn);
            };
          };
          const notifyTopic = (topicId) => {
            for (const fn of [...topicListeners]) {
              try {
                fn(topicId || "");
              } catch {
              }
            }
          };
          let refreshing = false;
          let refreshQueued = false;
          const refreshHome = async () => {
            if (refreshing) {
              refreshQueued = true;
              return;
            }
            refreshing = true;
            try {
              const data = await call("home");
              const pending = data?.pendingOpen;
              const current = store.getSnapshot();
              const patch = { homeData: data, dueCount: data?.dueCount ?? 0 };
              if (pending && pending.seq && pending.seq !== current.lastOpenSeq) {
                patch.lastOpenSeq = pending.seq;
                patch.route = pending.topicId ? { kind: "topic", topicId: pending.topicId, page: "", focusQa: "", ask: pending.ask || "" } : { kind: "home" };
                try {
                  child.layout?.selectPanel?.("vibe-learning");
                } catch {
                }
                try {
                  await call("consumeOpen", { seq: pending.seq });
                } catch {
                }
              }
              store.set(patch);
            } catch {
            } finally {
              refreshing = false;
              if (refreshQueued) {
                refreshQueued = false;
                refreshHome();
              }
            }
          };
          const ws = child.get?.("uiWorkspace");
          const pickDirectory = ws && typeof ws.pickDirectory === "function" ? () => ws.pickDirectory() : void 0;
          const hasChangeStream = typeof api()?.watchChanges === "function";
          const deps = {
            api,
            modelsApi,
            call,
            refreshHome,
            pickDirectory,
            subscribeTopic,
            hasChangeStream
          };
          const offPanel = child.slots.inject("main", () => child.slots.register({
            name: "main",
            key: "vibe-learning",
            locale: NS
          }, (props) => h(MainPanel, { ...props, deps, store, t: props.t || t })));
          const offRow = child.slots.inject("sidebar.panellist", () => child.slots.register({
            name: "sidebar.panellist",
            id: "vibe-learning",
            order: 2,
            label: () => t("nav"),
            locale: NS
          }, SidebarIcon));
          const offTrail = child.slots.inject("sidebar.panellist.trailing", () => child.slots.register({
            name: "sidebar.panellist.trailing",
            id: "vibe-learning",
            order: 2,
            locale: NS
          }, SidebarDot));
          refreshHome();
          let alive = true;
          let changeHandle = null;
          let fallbackTimer = 0;
          if (hasChangeStream) {
            ;
            (async () => {
              let since = null;
              let failures = 0;
              while (alive) {
                try {
                  changeHandle = api().watchChanges(since == null ? {} : { since });
                  for await (const frame of changeHandle) {
                    if (!alive) {
                      try {
                        changeHandle?.dispose?.();
                      } catch {
                      }
                      break;
                    }
                    if (!frame || typeof frame !== "object") continue;
                    if (frame.type === "hello") {
                      failures = 0;
                      if (changeFrameNeedsTopicRefresh(frame)) {
                        since = nextChangeCursor(since, frame);
                        refreshHome();
                        notifyTopic("");
                      }
                    } else if (frame.type === "change") {
                      since = nextChangeCursor(since, frame);
                      if (frame.scope === "home") refreshHome();
                      notifyTopic(frame.topicId || "");
                    }
                  }
                } catch {
                }
                if (!alive) break;
                failures++;
                if (failures >= 3) {
                  try {
                    await refreshHome();
                  } catch {
                  }
                  notifyTopic("");
                }
                await sleep(Math.min(8e3, 800 * failures));
              }
            })().catch(() => {
            });
          } else {
            fallbackTimer = window.setInterval(() => {
              refreshHome();
            }, FALLBACK_HOME_POLL_MS);
          }
          return () => {
            alive = false;
            if (fallbackTimer) window.clearInterval(fallbackTimer);
            try {
              changeHandle?.dispose?.();
            } catch {
            }
            topicListeners.clear();
            offTrail();
            offRow();
            offPanel();
            if (window.__vlStore === store) {
              try {
                delete window.__vlStore;
              } catch {
                window.__vlStore = void 0;
              }
            }
          };
        });
        try {
          await ui;
        } catch (error) {
          await ui.dispose();
          await unmountRemote();
          if (window.__vlStore === store) {
            try {
              delete window.__vlStore;
            } catch {
              window.__vlStore = void 0;
            }
          }
          throw error;
        }
        return async () => {
          await ui.dispose();
          await unmountRemote();
        };
      }
      const inject = ["slots", "locale", "remote", "layout"];
      return { apply, inject, name: "dsh-vibe-learning" };
    }
  });
})();
