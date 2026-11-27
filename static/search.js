"use strict";

const PAGE = 500;
const S = { tags: new Set(), terms: [], current: null };
const P = { path: null, total: 0, offset: 0, matches: [], mi: -1, query: "", selection: 0 };

const $ = id => document.getElementById(id);

// ---- search ------------------------------------------------------------------
function currentMode() {
  return document.querySelector("input[name=mode]:checked").value;
}

async function runSearch() {
  const params = new URLSearchParams();
  params.set("q", $("q").value);
  params.set("mode", currentMode());
  if ($("content").checked) params.set("content", "1");
  if ($("f-session").checked) params.set("session", "1");
  if ($("f-folder").value) params.set("folder", $("f-folder").value);
  if ($("f-from").value || $("f-to").value) {
    params.set("datekind", document.querySelector("input[name=f-datekind]:checked").value);
    params.set("from", $("f-from").value);
    params.set("to", $("f-to").value);
  }
  S.tags.forEach(t => params.append("tag", t));
  $("summary").textContent = "Searching\u2026";
  const res = await api("/api/search?" + params);
  S.terms = res.terms;
  renderResults(res);
}

function renderResults(res) {
  const box = $("results");
  const focusedPath = document.activeElement.closest(".result")?.dataset.path;
  box.replaceChildren();
  $("summary").textContent = `Showing ${res.files.length} out of ${res.total} files`
    + (res.truncated ? " (showing the first results only; narrow your search)" : "");
  res.files.forEach(f => {
    const card = el("div", undefined, "result");
    card.tabIndex = 0;
    card.setAttribute("role", "button");
    card.setAttribute("aria-pressed", String(P.path === f.path));
    if (P.path === f.path) card.classList.add("sel");
    card.dataset.path = f.path;
    card.appendChild(el("div", f.path, "r-name"));
    const meta = [fmtSize(f.size)];
    if (f.machine) meta.push(f.machine);
    if (f.maker) meta.push(f.maker);
    if (f.datetime) meta.push(f.datetime.replace("T", " "));
    card.appendChild(el("div", meta.join(" \u2022 "), "muted"));
    if (f.tags.length) { const d = el("div"); d.appendChild(tagSpans(f.tags)); card.appendChild(d); }
    if (f.description) card.appendChild(el("div", f.description, "muted"));
    (f.hits || []).forEach(h => {
      const line = el("div", undefined, "hit");
      line.appendChild(el("span", String(h.line), "n"));
      line.appendChild(highlight(h.text, S.terms));
      card.appendChild(line);
    });
    card.onclick = () => {
      card.focus({ preventScroll: true });
      const request = openFile(f, f.hits && f.hits.length ? f.hits[0].line : null);
      const selection = P.selection;
      request.catch(e => { if (P.selection === selection) fail(e); });
    };
    card.onkeydown = e => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        card.click();
      } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        const next = e.key === "ArrowUp" ? card.previousElementSibling : card.nextElementSibling;
        if (next) {
          next.click();
          next.scrollIntoView({ block: "nearest", inline: "nearest" });
        }
      }
    };
    box.appendChild(card);
  });
  if (focusedPath) {
    const focused = [...box.children].find(card => card.dataset.path === focusedPath);
    if (focused) focused.focus({ preventScroll: true });
  }
}

// Wrap case-insensitive occurrences of any term in <mark>; text is always inserted as text nodes.
function highlight(text, terms) {
  const frag = document.createDocumentFragment();
  const low = text.toLowerCase();
  const usable = terms.filter(Boolean);
  let i = 0;
  while (i < text.length) {
    let best = -1, bestLen = 0;
    for (const t of usable) {
      const k = low.indexOf(t.toLowerCase(), i);
      if (k !== -1 && (best === -1 || k < best)) { best = k; bestLen = t.length; }
    }
    if (best === -1) { frag.appendChild(document.createTextNode(text.slice(i))); break; }
    if (best > i) frag.appendChild(document.createTextNode(text.slice(i, best)));
    frag.appendChild(el("mark", text.slice(best, best + bestLen)));
    i = best + bestLen;
  }
  return frag;
}

async function loadTagFilters() {
  const { tags } = await api("/api/tags");
  const box = $("tag-filters");
  box.replaceChildren();
  tags.forEach(t => {
    const b = el("button", t.name, "tag filter");
    b.type = "button";
    if (S.tags.has(t.name)) b.classList.add("on");
    b.onclick = () => {
      if (S.tags.has(t.name)) S.tags.delete(t.name); else S.tags.add(t.name);
      b.classList.toggle("on");
      runSearch().catch(fail);
    };
    box.appendChild(b);
  });
}

// ---- editable metadata under the title -------------------------------------------
let pvPicker = null;

async function loadOptions() {
  const fill = (id, values) => {
    const dl = $(id);
    dl.replaceChildren();
    values.forEach(v => { const o = el("option"); o.value = v; dl.appendChild(o); });
  };
  const [tags, makers, files] = await Promise.all([api("/api/tags"), api("/api/makers"), api("/api/files")]);
  fill("tag-options", tags.tags.map(t => t.name));
  fill("maker-options", makers.makers);
  const seen = new Map();
  files.files.forEach(f => {
    [f.machine, f.path.includes("/") ? f.path.split("/")[0] : ""].forEach(n => {
      n = (n || "").trim();
      if (n && !seen.has(n.toLowerCase())) seen.set(n.toLowerCase(), n);
    });
  });
  fill("machine-options", [...seen.values()].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())));

  fillFolderFilter($("f-folder"), files.files);
}

function autosizeDesc() {
  const t = $("pv-desc");
  t.style.height = "auto";
  if (t.scrollHeight) t.style.height = t.scrollHeight + 2 + "px";
}
$("pv-desc").addEventListener("input", autosizeDesc);
$("pv-meta-box").addEventListener("toggle", autosizeDesc);

function showMeta(f) {
  $("pv-machine").value = f.machine || "";
  $("pv-maker").value = f.maker || "";
  $("pv-dt").value = f.datetime || "";
  $("pv-desc").value = f.description || "";
  autosizeDesc();
  pvPicker = tagPicker(f.tags || []);
  $("pv-tags").replaceChildren(pvPicker.node);
  $("pv-save-msg").textContent = "";
}

$("pv-delete").onclick = async () => {
  const path = P.path;
  if (!path || !confirmDelete(path)) return;
  const b = $("pv-delete");
  b.disabled = true;
  try {
    await api(fileUrl(path), { method: "DELETE" });
    if (P.path === path) {
      P.path = null;
      P.selection++;
      const player = $("pv-video-player");
      player.pause();
      player.removeAttribute("src");
      player.load();
      $("pv-pdf-frame").removeAttribute("src");
      $("pv-markdown-frame").removeAttribute("src");
      $("pv-img").removeAttribute("src");
      $("preview").hidden = true;
      $("preview-empty").hidden = false;
    }
    await Promise.all([loadOptions(), loadTagFilters(), runSearch()]);
    if (typeof updateBanners === "function") updateBanners();
  } catch (e) { fail(e); }
  finally { b.disabled = false; }
};

$("pv-save").onclick = async () => {
  if (!P.path) return;
  const msg = $("pv-save-msg");
  msg.className = "muted";
  msg.textContent = "Saving\u2026";
  try {
    const f = await api(fileUrl(P.path), { method: "PUT", json: {
      tags: pvPicker.get(), machine: $("pv-machine").value, maker: $("pv-maker").value,
      datetime: $("pv-dt").value, description: $("pv-desc").value } });
    const moved = f.path !== P.path;
    P.path = f.path;
    $("pv-name").textContent = f.path;
    showMeta(f);
    msg.textContent = moved ? "Saved. File moved to " + f.path + "." : "Saved.";
    await Promise.all([loadOptions(), loadTagFilters(), runSearch()]);
    if (moved) {
      if (P.kind === "image") {
        const url = "/api/image?path=" + encodeURIComponent(P.path);
        $("pv-img").src = url;
        $("pv-open").href = url;
      } else if (P.kind === "pdf") {
        const url = "/api/pdf?path=" + encodeURIComponent(P.path);
        $("pv-pdf-frame").src = url;
        $("pv-pdf-open").href = url;
      } else if (P.kind === "video") {
        const url = "/api/video?path=" + encodeURIComponent(P.path);
        $("pv-video-player").src = url;
        $("pv-video-open").href = url;
        $("pv-video-download").href = url;
      } else if (P.kind === "markdown") {
        $("pv-markdown-frame").src = "/api/markdown?path=" + encodeURIComponent(P.path);
        if (!$("pv-text").hidden) await loadWindow(P.offset);
      } else await loadWindow(P.offset);
    }
  } catch (e) {
    msg.className = "error";
    msg.textContent = e.message;
  }
};

// ---- preview ------------------------------------------------------------------
async function openFile(f, line) {
  P.path = f.path;
  const selection = ++P.selection;
  P.matches = []; P.mi = -1;
  const q = S.terms.length && $("content").checked ? S.terms[0] : "";
  P.query = q;
  document.querySelectorAll(".result").forEach(c => {
    const selected = c.dataset.path === f.path;
    c.classList.toggle("sel", selected);
    c.setAttribute("aria-pressed", String(selected));
  });
  $("preview-empty").hidden = true;
  $("preview").hidden = false;
  $("pv-name").textContent = f.path;
  showMeta(f);
  const isImage = f.kind === "image", isPdf = f.kind === "pdf";
  const isVideo = f.kind === "video", isMarkdown = f.kind === "markdown";
  P.kind = f.kind || "text";
  const player = $("pv-video-player");
  player.pause();
  player.removeAttribute("src");
  player.load();
  $("pv-text").hidden = isImage || isPdf || isVideo || (isMarkdown && !line);
  $("pv-image").hidden = !isImage;
  $("pv-pdf").hidden = !isPdf;
  $("pv-video").hidden = !isVideo;
  $("pv-markdown").hidden = !isMarkdown;
  $("pv-markdown-frame").hidden = !isMarkdown || !!line;
  if (!isMarkdown) $("pv-markdown-frame").removeAttribute("src");
  if (!isImage && !isPdf && !isVideo) $("pv-meta-box").open = true;
  if (!isPdf) $("pv-pdf-frame").removeAttribute("src");
  if (isVideo) {
    $("pv-meta-box").open = false;
    const url = "/api/video?path=" + encodeURIComponent(f.path);
    $("pv-video-error").hidden = true;
    player.src = url;
    $("pv-video-open").href = url;
    $("pv-video-download").href = url;
    $("pv-info").textContent = fmtSize(f.size) + " \u2022 video";
    return;
  }
  if (isPdf) {
    $("pv-meta-box").open = false;
    const url = "/api/pdf?path=" + encodeURIComponent(f.path);
    $("pv-pdf-frame").src = url;
    $("pv-pdf-open").href = url;
    $("pv-info").textContent = fmtSize(f.size) + " \u2022 PDF";
    return;
  }
  if (isImage) {
    $("pv-meta-box").open = false;
    const url = "/api/image?path=" + encodeURIComponent(f.path);
    const img = $("pv-img");
    img.className = "fit";
    img.alt = f.name;
    img.src = url;
    $("pv-open").href = url;
    $("pv-info").textContent = fmtSize(f.size) + " \u2022 image";
    img.onload = () => { $("pv-info").textContent = `${img.naturalWidth}\u00d7${img.naturalHeight} px \u2022 ${fmtSize(f.size)}`; };
    img.onerror = () => { $("pv-info").textContent = "This image could not be displayed."; };
    return;
  }
  if (isMarkdown) {
    $("pv-markdown-frame").src = "/api/markdown?path=" + encodeURIComponent(f.path);
    if (!line) {
      $("pv-info").textContent = fmtSize(f.size) + " \u2022 Markdown";
      return;
    }
  }
  $("pv-find").value = q;
  $("pv-matches").textContent = "";
  $("pv-lines").replaceChildren();
  $("pv-info").textContent = "Loading\u2026";
  $("pv-range").textContent = "";
  $("pv-pgprev").disabled = true;
  $("pv-pgnext").disabled = true;
  P.total = 0; P.offset = 0;
  await loadWindow(line ? Math.floor((line - 1) / PAGE) * PAGE : 0, line);
  if (q && P.selection === selection) await runFind(q, false);
}

async function loadWindow(offset, markLine) {
  const selection = P.selection;
  const url = `/api/preview?path=${encodeURIComponent(P.path)}&offset=${offset}&limit=${PAGE}`;
  const d = await api(url);
  if (P.selection !== selection) return;
  P.total = d.total; P.offset = d.offset;
  $("pv-info").textContent = `${d.total.toLocaleString()} lines \u2022 ${d.encoding}`;
  $("pv-range").textContent = d.total
    ? `Lines ${(d.offset + 1).toLocaleString()}\u2013${(d.offset + d.lines.length).toLocaleString()}` : "Empty file";
  $("pv-pgprev").disabled = d.offset === 0;
  $("pv-pgnext").disabled = d.offset + d.lines.length >= d.total;
  const box = $("pv-lines");
  box.replaceChildren();
  
  if (d.truncated) {
    const notice = el("div", undefined, "truncation-notice");
    const p = el("p");
    p.appendChild(document.createTextNode("This file has more than 500 lines. To view all content, "));
    const btn = el("button", "open it in your external editor");
    btn.type = "button";
    btn.className = "link-button";
    btn.onclick = () => $("pv-external").click();
    p.appendChild(btn);
    p.appendChild(document.createTextNode("."));
    notice.appendChild(p);
    box.appendChild(notice);
  }
  
  const cur = P.mi >= 0 ? P.matches[P.mi].line : markLine;
  let target = null;
  d.lines.forEach((text, i) => {
    const n = d.offset + i + 1;
    const row = el("div", undefined, "ln");
    row.appendChild(el("span", String(n), "n"));
    const t = el("span", undefined, "t");
    t.appendChild(P.query ? highlight(text, [P.query]) : document.createTextNode(text));
    row.appendChild(t);
    if (n === cur) { row.classList.add("cur"); target = row; }
    box.appendChild(row);
  });
  if (target) target.scrollIntoView({ block: "center" });
  else box.scrollTop = 0;
}

async function runFind(q, jump = true) {
  const selection = P.selection;
  P.query = q.trim();
  if (!P.query) { P.matches = []; P.mi = -1; $("pv-matches").textContent = ""; return loadWindow(P.offset); }
  const d = await api(`/api/preview/find?path=${encodeURIComponent(P.path)}&q=${encodeURIComponent(P.query)}`);
  if (P.selection !== selection) return;
  P.matches = d.matches;
  P.mi = d.matches.length ? 0 : -1;
  $("pv-matches").textContent = d.matches.length
    ? `1 of ${d.matches.length}${d.truncated ? "+" : ""}` : "No matches";
  if (P.matches.length) await gotoMatch(0);
  else if (jump) await loadWindow(P.offset);
}

async function gotoMatch(i) {
  if (!P.matches.length) return;
  P.mi = (i + P.matches.length) % P.matches.length;
  $("pv-matches").textContent = `${P.mi + 1} of ${P.matches.length}`;
  await gotoLine(P.matches[P.mi].line);
}

async function gotoLine(line) {
  line = Math.max(1, Math.min(line, Math.max(P.total, 1)));
  await loadWindow(Math.floor((line - 1) / PAGE) * PAGE, line);
}

// ---- wiring --------------------------------------------------------------------
$("preview-pane").addEventListener("click", e => {
  if (!P.path || e.target.closest("input, textarea, select, button, a, summary, video, iframe, [contenteditable]:not([contenteditable='false'])")) return;
  const box = !$("pv-text").hidden ? $("pv-lines") :
    !$("pv-image").hidden ? $("pv-image").querySelector(".image-scroll") :
    !$("pv-pdf").hidden ? $("pv-pdf-frame") :
    !$("pv-markdown").hidden ? $("pv-markdown-frame") : null;
  if (box) box.focus({ preventScroll: true });
});

$("search-form").onsubmit = e => { e.preventDefault(); runSearch().catch(fail); };
document.querySelectorAll("input[name=mode]").forEach(r => r.onchange = () => runSearch().catch(fail));
$("content").onchange = () => runSearch().catch(fail);
["f-folder", "f-session", "f-from", "f-to"].forEach(id => $(id).onchange = () => runSearch().catch(fail));
document.querySelectorAll("input[name=f-datekind]").forEach(r => r.onchange = () => {
  if ($("f-from").value || $("f-to").value) runSearch().catch(fail);
});
$("f-clear").onclick = () => {
  $("f-session").checked = false; $("f-from").value = ""; $("f-to").value = ""; $("f-folder").value = "";
  document.querySelector("input[name=f-datekind][value=upload]").checked = true;
  S.tags.clear();
  loadTagFilters().then(runSearch).catch(fail);
};

$("pv-external").onclick = async () => {
  if (!P.path) return;
  const b = $("pv-external");
  try {
    await api("/api/open-external", { method: "POST", json: { path: P.path } });
    b.textContent = "Opened \u2713";
    setTimeout(() => { b.textContent = "Open in external editor"; }, 2000);
  } catch (e) { alert(e.message); }
};

$("pv-fit").onclick = () => { $("pv-img").className = "fit"; };
$("pv-actual").onclick = () => { $("pv-img").className = ""; };
$("pv-video-player").onerror = () => { if (P.kind === "video") $("pv-video-error").hidden = false; };
$("pv-markdown-rendered").onclick = () => {
  $("pv-text").hidden = true;
  $("pv-markdown-frame").hidden = false;
  $("pv-markdown-frame").focus({ preventScroll: true });
};
$("pv-markdown-source").onclick = () => {
  $("pv-text").hidden = false;
  $("pv-markdown-frame").hidden = true;
  $("pv-find").value = P.query;
  loadWindow(0).catch(fail);
};
$("pv-find-btn").onclick = () => runFind($("pv-find").value).catch(fail);
$("pv-find").onkeydown = e => {
  if (e.key !== "Enter") return;
  e.preventDefault();
  if (P.query === $("pv-find").value.trim() && P.matches.length) gotoMatch(P.mi + 1).catch(fail);
  else runFind($("pv-find").value).catch(fail);
};
$("pv-next").onclick = () => gotoMatch(P.mi + 1).catch(fail);
$("pv-prev").onclick = () => gotoMatch(P.mi - 1).catch(fail);
$("pv-pgprev").onclick = () => { P.mi = -1; loadWindow(Math.max(0, P.offset - PAGE)).catch(fail); };
$("pv-pgnext").onclick = () => { P.mi = -1; loadWindow(P.offset + PAGE).catch(fail); };
$("pv-goto-btn").onclick = () => { const n = parseInt($("pv-goto").value, 10); if (n > 0) { P.mi = -1; gotoLine(n).catch(fail); } };
$("pv-goto").onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); $("pv-goto-btn").click(); } };

(async () => {
  const range = defaultRange();
  $("f-from").value = range.from; $("f-to").value = range.to;
  await loadTagFilters();
  await loadOptions();
  await runSearch();
  const open = new URLSearchParams(location.search).get("open");
  if (open) await openFile(await api(fileUrl(open)), null);
})().catch(fail);
