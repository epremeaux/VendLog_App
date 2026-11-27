"use strict";

const state = { files: [], current: null, tags: [], selected: new Set(), sessionStart: "" };
const F = { text: "", tags: new Set(), folder: "", session: false, kind: "upload", ...defaultRange() };

// ---- filtering -------------------------------------------------------------

// Upload time is stored once at upload; files added before that existed fall back to the file's modified time.
function uploadDay(f) {
  const d = new Date(f.uploaded || f.modified);
  return isNaN(d) ? "" : localDate(d);
}

function recordedDay(f) { return (f.datetime || "").slice(0, 10); }

function matchesFilters(f) {
  if (F.folder && topFolder(f.path).toLowerCase() !== F.folder.toLowerCase()) return false;
  if (F.session && !(f.uploaded && f.uploaded >= state.sessionStart)) return false;
  if (F.text) {
    const hay = [f.path, f.machine, f.maker, f.description, ...f.tags].join("\n").toLowerCase();
    if (!F.text.toLowerCase().split(/\s+/).filter(Boolean).every(t => hay.includes(t))) return false;
  }
  if (F.tags.size) {
    const have = new Set(f.tags.map(t => t.toLowerCase()));
    for (const t of F.tags) if (!have.has(t.toLowerCase())) return false;
  }
  if (F.from || F.to) {
    const day = F.kind === "upload" ? uploadDay(f) : recordedDay(f);
    if (!day || (F.from && day < F.from) || (F.to && day > F.to)) return false;
  }
  return true;
}

const visibleFiles = () => state.files.filter(matchesFilters);

function applyFilters() {
  const shown = new Set(visibleFiles().map(f => f.path));
  state.selected = new Set([...state.selected].filter(p => shown.has(p)));  // never act on files you cannot see
  renderList();
}

function renderFilterTags() {
  const box = document.getElementById("f-tags");
  box.replaceChildren();
  const names = new Set(state.tags.map(t => t.name));
  F.tags.forEach(t => { if (!names.has(t)) F.tags.delete(t); });
  state.tags.forEach(t => {
    const b = el("button", t.name, "tag filter");
    b.type = "button";
    if (F.tags.has(t.name)) b.classList.add("on");
    b.onclick = () => {
      if (F.tags.has(t.name)) F.tags.delete(t.name); else F.tags.add(t.name);
      b.classList.toggle("on");
      applyFilters();
    };
    box.appendChild(b);
  });
}

(function wireFilters() {
  const $ = id => document.getElementById(id);
  $("f-from").value = F.from; $("f-to").value = F.to;
  $("f-text").oninput = e => { F.text = e.target.value.trim(); applyFilters(); };
  $("f-folder").onchange = e => { F.folder = e.target.value; applyFilters(); };
  $("f-session").onchange = e => { F.session = e.target.checked; applyFilters(); };
  $("f-from").onchange = e => { F.from = e.target.value; applyFilters(); };
  $("f-to").onchange = e => { F.to = e.target.value; applyFilters(); };
  document.querySelectorAll("input[name=f-datekind]").forEach(r => r.onchange = () => { F.kind = r.value; applyFilters(); });
  $("f-clear").onclick = () => {
    F.text = ""; F.tags.clear(); F.folder = ""; F.session = false; F.from = F.to = ""; F.kind = "upload";
    $("f-text").value = ""; $("f-folder").value = ""; $("f-session").checked = false; $("f-from").value = ""; $("f-to").value = "";
    document.querySelector("input[name=f-datekind][value=upload]").checked = true;
    renderFilterTags();
    applyFilters();
  };
})();

// ---- file list -----------------------------------------------------------
function renderList() {
  const tbody = document.querySelector("#files tbody");
  tbody.replaceChildren();
  const shown = visibleFiles();
  document.getElementById("empty").hidden = state.files.length > 0;
  document.getElementById("no-match").hidden = !(state.files.length && !shown.length);
  document.getElementById("f-summary").textContent = `Showing ${shown.length} out of ${state.files.length} files`;
  shown.forEach(f => {
    const tr = el("tr");
    if (state.current && state.current.path === f.path) tr.className = "sel";
    const cb = el("input");
    cb.type = "checkbox";
    cb.checked = state.selected.has(f.path);
    cb.onclick = e => e.stopPropagation();
    cb.onchange = () => {
      if (cb.checked) state.selected.add(f.path); else state.selected.delete(f.path);
      updateBulkBar();
    };
    const cbTd = el("td");
    cbTd.appendChild(cb);
    tr.appendChild(cbTd);
    tr.appendChild(el("td", f.path));
    tr.appendChild(el("td", fmtSize(f.size)));
    tr.appendChild(el("td", f.datetime ? f.datetime.replace("T", " ") : "-"));
    const td = el("td");
    td.appendChild(tagSpans(f.tags));
    tr.appendChild(td);
    tr.onclick = () => select(f);
    tbody.appendChild(tr);
  });
  updateBulkBar();
}

async function loadFiles() {
  const res = await api("/api/files");
  state.files = res.files;
  state.sessionStart = res.session_start || "";
  const present = new Set(state.files.map(f => f.path));
  state.selected = new Set([...state.selected].filter(p => present.has(p)));
  if (state.current) state.current = state.files.find(f => f.path === state.current.path) || null;
  const folder = document.getElementById("f-folder");
  fillFolderFilter(folder, state.files);
  F.folder = folder.value;
  applyFilters();
  renderDetail();
  renderExisting();
}

// Distinct machine names and machine folders already in use (case-insensitive).
function renderExisting() {
  const sel = document.getElementById("machine-options");
  const seen = new Map();
  state.files.forEach(f => {
    const parts = f.path.split("/");
    [f.machine, parts.length > 1 ? parts[0] : ""].forEach(n => {
      n = (n || "").trim();
      if (n && !seen.has(n.toLowerCase())) seen.set(n.toLowerCase(), n);
    });
  });
  const names = [...seen.values()].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  sel.replaceChildren();
  names.forEach(n => { const o = el("option"); o.value = n; sel.appendChild(o); });
  state.existing = names;
  updateUploadUi();
}

const simplify = s => s.toLowerCase().replace(/[^a-z0-9]/g, "");

// Existing names that look like `name` but are spelled differently.
function nearDuplicates(name) {
  const key = simplify(name);
  if (!key) return [];
  const have = state.existing || [];
  if (have.includes(name)) return [];
  return have.filter(n => simplify(n) === key);
}

function select(f) {
  state.current = f;
  renderList();
  renderDetail();
}

function renderSmallPreview(f, box) {
  const url = endpoint => `/api/${endpoint}?path=${encodeURIComponent(f.path)}`;
  if (f.kind === "image") {
    const img = el("img");
    img.alt = f.name;
    img.onerror = () => { box.replaceChildren(el("p", "This image could not be displayed.", "error")); };
    img.src = url("image");
    box.appendChild(img);
  } else if (f.kind === "pdf" || f.kind === "markdown") {
    const frame = el("iframe");
    frame.title = f.kind === "pdf" ? "PDF preview" : "Formatted Markdown preview";
    if (f.kind === "markdown") frame.setAttribute("sandbox", "");
    frame.src = url(f.kind);
    box.appendChild(frame);
  } else if (f.kind === "video") {
    const video = el("video");
    video.controls = true;
    video.preload = "metadata";
    video.onerror = () => { box.appendChild(el("p", "This video could not be played by your browser.", "error")); };
    video.src = url("video");
    box.appendChild(video);
  } else {
    box.textContent = "Loading preview\u2026";
    api(url("preview") + "&offset=0&limit=100").then(d => {
      const text = el("pre");
      text.textContent = d.lines.join("\n") || (d.total ? "" : "Empty file");
      box.replaceChildren(text);
      if (d.total > d.lines.length) box.appendChild(el("p", "Showing the first 100 lines. Open in viewer to see more.", "muted"));
    }).catch(e => {
      box.replaceChildren(el("p", "Could not load preview: " + e.message, "error"));
    });
  }
}

// ---- detail / editing ----------------------------------------------------
// field() and tagPicker() live in common.js.

function renderDetail() {
  const pane = document.getElementById("detail-pane");
  const f = state.current;
  if (!f) { pane.replaceChildren(el("p", "Select a file.", "muted")); return; }
  pane.replaceChildren(el("h2", f.name));
  const nameInput = el("input"); nameInput.value = f.name;
  const renameRow = el("div", undefined, "row");
  renameRow.append(nameInput, button("Rename file", async () => {
    const n = nameInput.value.trim();
    if (!n || n === f.name) return;
    try {
      state.current = await api("/api/rename", { method: "POST", json: { path: f.path, name: n } });
      state.selected.delete(f.path);
      await loadFiles();
    } catch (e) { fail(e); }
  }));
  pane.appendChild(renameRow);
  const viewLink = el("a", "Open in viewer \u2192");
  viewLink.href = "/search?open=" + encodeURIComponent(f.path);
  pane.appendChild(viewLink);
  pane.appendChild(el("p", `${f.path} \u2022 ${fmtSize(f.size)} \u2022 modified ${f.modified}`, "muted"));
  if (f.error) pane.appendChild(el("p", "Warning: " + f.error, "error"));

  const machine = el("input"); machine.value = f.machine || "";
  machine.setAttribute("list", "machine-options"); machine.autocomplete = "off";
  const machineField = field("Machine", machine);
  const hint = el("span", "Changing this moves the file to logs/<machine>/ when you save.", "muted");
  hint.style.fontWeight = "normal";
  machineField.appendChild(hint);
  const maker = el("input"); maker.value = f.maker || ""; maker.setAttribute("list", "maker-options");
  maker.autocomplete = "off";
  const when = el("input"); when.value = f.datetime || ""; when.placeholder = "2026-03-01T14:22:00+09:00";
  const desc = el("textarea"); desc.rows = 3; desc.value = f.description || "";
  pane.append(machineField, field("Machine maker", maker), field("Date/time", when), field("Description", desc));
  const autosize = () => { desc.style.height = "auto"; desc.style.height = desc.scrollHeight + 2 + "px"; };
  desc.style.overflow = "hidden"; desc.style.resize = "vertical";
  desc.addEventListener("input", autosize);
  autosize();

  const picker = tagPicker(f.tags);
  pane.append(el("h3", "Tags"), picker.node);

  const actions = el("div", undefined, "row actions");
  actions.append(
    button("Save", async () => {
      try {
        state.current = await api(fileUrl(f.path), { method: "PUT", json: {
          tags: picker.get(), machine: machine.value, maker: maker.value, datetime: when.value, description: desc.value } });
        await loadFiles();
        await loadMakers();
        await loadTags();
      } catch (e) { fail(e); }
    }, "primary"),
    button("Delete file", async () => {
      if (!confirmDelete(f.path)) return;
      try {
        await api(fileUrl(f.path), { method: "DELETE" });
        state.selected.delete(f.path);
        state.current = null;
        await loadFiles();
        await loadTags();
      } catch (e) { fail(e); }
    }, "danger"),
  );
  pane.appendChild(actions);
  pane.appendChild(el("h3", "Preview"));
  const preview = el("div", undefined, "small-preview");
  pane.appendChild(preview);
  renderSmallPreview(f, preview);
}

// ---- bulk tagging of selected files ------------------------------------------
const bulkAdd = tagPicker([], "Tags to add");
const bulkRemove = tagPicker([], "Tags to remove");
document.getElementById("bulk-add").appendChild(bulkAdd.node);
document.getElementById("bulk-remove").appendChild(bulkRemove.node);

function updateBulkBar() {
  const n = state.selected.size;
  document.getElementById("bulk-bar").hidden = n === 0;
  document.getElementById("bulk-count").textContent = `${n} file(s) selected`;
  const all = document.getElementById("select-all");
  const shown = visibleFiles();
  all.checked = n > 0 && n === shown.length;
  all.indeterminate = n > 0 && n < shown.length;
}

document.getElementById("select-all").onchange = e => {
  state.selected = new Set(e.target.checked ? visibleFiles().map(f => f.path) : []);
  renderList();
};
document.getElementById("bulk-clear").onclick = () => { state.selected.clear(); renderList(); };
document.getElementById("bulk-apply").onclick = async () => {
  const add = bulkAdd.get(), remove = bulkRemove.get();
  if (!add.length && !remove.length) { alert("Choose tags to add or remove."); return; }
  const paths = [...state.selected];
  const what = [add.length ? "add: " + add.join(", ") : "", remove.length ? "remove: " + remove.join(", ") : ""]
    .filter(Boolean).join("; ");
  if (!confirm(`Apply to ${paths.length} file(s)?\n${what}`)) return;
  try {
    await api("/api/bulk-tags", { method: "POST", json: { paths, add, remove } });
    bulkAdd.clear(); bulkRemove.clear();
    await loadFiles(); await loadTags();
  } catch (e) { fail(e); }
};

const bulkMachine = document.getElementById("bulk-machine");
bulkMachine.oninput = bulkMachine.onchange = () => {
  const near = nearDuplicates(bulkMachine.value.trim());
  const w = document.getElementById("bulk-dup");
  w.hidden = !near.length;
  w.textContent = near.length ? `Warning: looks like the existing "${near.join('", "')}". Pick it from the list to avoid a similar folder.` : "";
};
document.getElementById("bulk-move").onclick = async () => {
  const machine = bulkMachine.value.trim();
  if (!machine) { alert("Enter a machine name."); return; }
  const paths = [...state.selected];
  const near = nearDuplicates(machine);
  if (near.length && !confirm(`"${machine}" looks like the existing "${near.join('", "')}".\nUse a separate new folder anyway?`)) return;
  if (!confirm(`Move ${paths.length} file(s) to logs/${machine}/ and set their Machine to "${machine}"?`)) return;
  try {
    const res = await api("/api/bulk-move", { method: "POST", json: { paths, machine } });
    state.selected = new Set(res.files.map(f => f.path));
    state.current = null;
    bulkMachine.value = "";
    await loadFiles();
  } catch (e) { fail(e); }
};

// ---- upload ----------------------------------------------------------------
function uploadPrefix() {
  return document.getElementById("up-custom").value.trim();
}

function updateUploadUi() {
  const dup = document.getElementById("up-dup");
  const p = uploadPrefix();
  const m = document.getElementById("up-machine").value.trim();
  const near = nearDuplicates(m);
  dup.hidden = !near.length;
  dup.textContent = near.length
    ? `Warning: "${m}" looks like the existing "${near.join('", "')}". Pick it from the Machine list to avoid creating a similar folder.`
    : "";
  document.getElementById("up-folder").textContent = m
    ? `Files will be stored in the folder logs/${m}/ (this is separate from the filename prefix).`
    : "Enter a machine name to store files in logs/<machine>/. Without one, files go in logs/. (Separate from the filename prefix.)";
  document.getElementById("up-preview").textContent =
    p ? `Example: ${p}_<filename>` : "Files keep their original names.";
}

const upTags = tagPicker([], "Tags to apply to uploaded files");
document.getElementById("up-tags").appendChild(upTags.node);

async function upload(input) {
  if (!input.files.length) return;
  const maxFileBytes = Number(input.dataset.maxFileBytes);
  const files = [...input.files];
  const oversized = files.filter(file => file.size > maxFileBytes);
  const allowed = files.filter(file => file.size <= maxFileBytes);
  const rejected = document.getElementById("up-rejected");
  rejected.replaceChildren();
  rejected.hidden = !oversized.length;
  if (oversized.length) {
    rejected.appendChild(el("div", "Not uploaded: these files exceed the 50 MB limit."));
    const list = el("ul");
    oversized.forEach(file => list.appendChild(el("li", `${file.name} (${fmtSize(file.size)})`)));
    rejected.appendChild(list);
    if (!allowed.length) { input.value = ""; return; }
    if (!confirm(`${oversized.length} file(s) exceed the 50 MB limit and will not be uploaded.\n`
                 + `Upload the remaining ${allowed.length} file(s)?`)) {
      input.value = "";
      return;
    }
  }
  const prefix = uploadPrefix();
  const near = nearDuplicates(document.getElementById("up-machine").value.trim());
  if (near.length && !confirm(`The machine name looks like the existing "${near.join('", "')}".\nUpload anyway and create a separate folder?`)) {
    input.value = "";
    return;
  }
  const batches = [];
  for (const file of allowed) {
    let batch = batches[batches.length - 1];
    if (!batch || batch.size + file.size > 400_000_000) {
      batch = { files: [], size: 0 };
      batches.push(batch);
    }
    batch.files.push(file);
    batch.size += file.size;
  }
  const machine = document.getElementById("up-machine").value.trim();
  const tags = JSON.stringify(upTags.get());
  const captured = document.getElementById("up-date").value;
  const maker = document.getElementById("up-maker").value.trim();
  const errors = [];
  let saved = 0;
  try {
    for (const batch of batches) {
      const fd = new FormData();
      fd.append("prefix", prefix);
      fd.append("machine", machine);
      fd.append("tags", tags);
      fd.append("captured", captured);
      fd.append("maker", maker);
      batch.files.forEach(file => fd.append("files", file));
      const res = await api("/api/files", { method: "POST", body: fd });
      errors.push(...res.errors);
      if (!saved && res.saved.length) state.current = res.saved[0];
      saved += res.saved.length;
    }
  } catch (e) {
    alert(`Upload interrupted after ${saved} file(s) were saved: ${e.message}\nCheck the file list before retrying.`);
  } finally {
    if (errors.length) alert("Not uploaded:\n" + errors.map(e => `${e.name}: ${e.error}`).join("\n"));
    input.value = "";
    await loadFiles().catch(fail);
    await loadMakers().catch(fail);
  }
}

["up-machine", "up-custom"].forEach(id => {
  const n = document.getElementById(id);
  n.oninput = n.onchange = updateUploadUi;
});
updateUploadUi();

async function loadMakers() {
  const dl = document.getElementById("maker-options");
  dl.replaceChildren();
  (await api("/api/makers")).makers.forEach(m => { const o = el("option"); o.value = m; dl.appendChild(o); });
}

// ---- tag manager -----------------------------------------------------------
async function loadTags() {
  state.tags = (await api("/api/tags")).tags;
  renderFilterTags();
  applyFilters();  // a renamed or deleted tag may have dropped out of the active filter
  const dl = document.getElementById("tag-options");
  dl.replaceChildren();
  state.tags.forEach(t => { const o = el("option"); o.value = t.name; dl.appendChild(o); });
  const body = document.querySelector("#tag-table tbody");
  body.replaceChildren();
  state.tags.forEach(t => {
    const tr = el("tr");
    tr.appendChild(el("td", t.name));
    tr.appendChild(el("td", String(t.count)));
    const td = el("td");
    td.append(
      button("Rename", async () => {
        const n = prompt(`Rename "${t.name}" everywhere to:`, t.name);
        if (n === null || n.trim() === "" || n === t.name) return;
        try {
          await api("/api/tags/rename", { method: "POST", json: { old: t.name, new: n } });
          await loadFiles(); await loadTags();
        } catch (e) { fail(e); }
      }),
      button("Delete", async () => {
        if (!confirm(`Remove tag "${t.name}" from ${t.count} file(s)?`)) return;
        try {
          await api("/api/tags/delete", { method: "POST", json: { name: t.name } });
          await loadFiles(); await loadTags();
        } catch (e) { fail(e); }
      }, "danger"),
    );
    tr.appendChild(td);
    body.appendChild(tr);
  });
}

document.getElementById("upload-input").onchange = e => upload(e.target);
document.getElementById("new-tag-btn").onclick = async () => {
  const input = document.getElementById("new-tag");
  if (!input.value.trim()) return;
  try {
    await api("/api/tags", { method: "POST", json: { name: input.value } });
    input.value = "";
    await loadTags();
  } catch (e) { fail(e); }
};

Promise.all([loadFiles(), loadTags(), loadMakers()]).catch(fail);
