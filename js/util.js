// Small helpers shared by both pages.

// CSV parser that handles quotes, commas and line breaks inside quotes, and a BOM.
export function parseCSV(text) {
  text = text.replace(/^﻿/, "");
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(v => v.trim() !== ""));
}

export function toCSV(rows) {
  const esc = v => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return "﻿" + rows.map(r => r.map(esc).join(",")).join("\r\n");
}

export function download(name, text) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
}

export function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v !== false && v !== null && v !== undefined) e.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.append(k.nodeType ? k : String(k));
  return e;
}

export function fmtTime(ts) {
  if (!ts) return "";
  const d = ts.toDate ? ts.toDate() : new Date(ts);
  return d.toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

// Turns the quiz CSV (same format as the quiz files) into questions + answer key.
// Header: * Question, Description, * Option 1, * Option 2, Option 3, Option 4, * Answer (option number)
export function quizFromCSV(text) {
  const rows = parseCSV(text);
  if (!rows.length) return { error: "The file is empty." };
  const head = rows[0].map(h => h.replace(/\*/g, "").trim().toLowerCase());
  const col = name => head.findIndex(h => h.startsWith(name));
  const iQ = col("question"), iD = col("description"), iA = col("answer");
  const iO = [1, 2, 3, 4].map(n => col("option " + n));
  if (iQ < 0 || iA < 0 || iO[0] < 0 || iO[1] < 0) return { error: "Header not recognised. Use the quiz template columns." };
  const items = [], key = {}, problems = [];
  rows.slice(1).forEach((r, n) => {
    const line = n + 2;
    const q = (r[iQ] || "").trim();
    const opts = iO.map(i => (i >= 0 ? (r[i] || "").trim() : "")).filter(Boolean);
    const ans = parseInt((r[iA] || "").trim(), 10);
    if (!q) { problems.push(`Row ${line}: question is empty`); return; }
    if (opts.length < 2) { problems.push(`Row ${line}: needs at least 2 options`); return; }
    if (!(ans >= 1 && ans <= opts.length)) { problems.push(`Row ${line}: answer must be an option number from 1 to ${opts.length}`); return; }
    const id = "q" + (items.length + 1);
    items.push({ id, q, d: iD >= 0 ? (r[iD] || "").trim() : "", o: opts });
    key[id] = ans - 1;
  });
  return { items, key, problems };
}
