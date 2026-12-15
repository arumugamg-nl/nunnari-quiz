import {
  auth, db, googleSignIn, signOut, onAuthStateChanged, doc, getDoc, setDoc, updateDoc, deleteDoc,
  collection, query, where, getDocs, onSnapshot, serverTimestamp, writeBatch,
} from "./fb.js";
import { APP } from "./config.js";
import { el, fmtTime, quizFromCSV, parseCSV, toCSV, download } from "./util.js";

const $ = id => document.getElementById(id);
let me = null, quizzes = [], parsed = null, roster = null;

// ---------------- auth ----------------
$("btnIn").onclick = async () => {
  $("loginErr").textContent = "";
  try { await googleSignIn(); } catch (e) { if (e.code !== "auth/popup-closed-by-user") $("loginErr").textContent = e.message; }
};
$("btnOut").onclick = () => signOut(auth).then(() => location.reload());

onAuthStateChanged(auth, async u => {
  me = u;
  if (!u) { $("aLogin").style.display = "block"; $("aMain").style.display = "none"; return; }
  $("whoName").textContent = u.email; $("btnOut").classList.remove("hidden");
  try { await getDocs(collection(db, "admins")); }   // only trainers are allowed to read this
  catch (e) {
    $("aLogin").style.display = "block";
    $("loginErr").textContent = `${u.email} is not a trainer account. Ask the admin to add you.`;
    return;
  }
  $("aLogin").style.display = "none"; $("aMain").style.display = "block";
  $("deptList").textContent = APP.departments.join(", ");
  $("mDept").append(...APP.departments.map(d => el("option", { value: d }, d)));
  [$("aDept"), $("sDept")].forEach(sel => sel.append(...APP.departments.map(d => el("option", { value: d }, d))));
  $("aDept").prepend(el("option", { value: "" }, "Select…")); $("aDept").value = "";
  // Only the owner (the email in the database rules) can read this; trainers can't, so they don't see settings.
  let owner = false;
  try { await getDoc(doc(db, "private", "owner")); owner = true; } catch (e) { owner = false; }
  $("tabSettings").classList.toggle("hidden", !owner);
  loadQuizzes(); if (owner) loadSettings();
});

// ---------------- tabs ----------------
$("tabs").addEventListener("click", e => {
  const t = e.target.dataset.t; if (!t) return;
  [...$("tabs").children].forEach(b => b.classList.toggle("on", b.dataset.t === t));
  ["tQuizzes", "tMonitor", "tStudents", "tSettings"].forEach(x => ($(x).style.display = x === t ? "block" : "none"));
  if (t === "tMonitor") loadMonitor();
});

// ---------------- quizzes ----------------
$("nFile").onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  parsed = quizFromCSV(await f.text());
  const info = $("nInfo");
  if (parsed.error) { info.className = "err"; info.textContent = parsed.error; $("btnCreate").disabled = true; return; }
  info.className = parsed.problems.length ? "err" : "ok";
  info.replaceChildren(`${parsed.items.length} questions ready.`,
    ...parsed.problems.slice(0, 10).map(p => el("div", {}, "Skipped: " + p)));
  if (!$("nTitle").value) $("nTitle").value = f.name.replace(/\.csv$/i, "").replace(/[_-]+/g, " ");
  $("btnCreate").disabled = !parsed.items.length;
};
$("btnCreate").onclick = async () => {
  const title = $("nTitle").value.trim(), dur = parseInt($("nDur").value, 10);
  if (!title || !(dur > 0)) { alertBox("Please give a title and a time limit."); return; }
  if (JSON.stringify(parsed.items).length > 900000) { alertBox("This quiz is too large for one upload. Split it into two quizzes."); return; }
  $("btnCreate").disabled = true;
  const id = "qz" + Date.now().toString(36);
  const b = writeBatch(db);
  b.set(doc(db, "quizzes", id), { title, durationMin: dur, count: parsed.items.length, status: "closed", createdAt: serverTimestamp(), createdBy: me.email });
  b.set(doc(db, "quizzes", id, "content", "questions"), { items: parsed.items });
  b.set(doc(db, "keys", id), { answers: parsed.key });
  try {
    await b.commit();
    $("nTitle").value = ""; $("nFile").value = ""; $("nInfo").textContent = ""; parsed = null;
    loadQuizzes();
  } catch (e) { alertBox("Could not create the quiz: " + e.message); $("btnCreate").disabled = false; }
};

async function loadQuizzes() {
  const s = await getDocs(collection(db, "quizzes"));
  quizzes = s.docs.map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
  const t = el("table", {}, el("tr", {}, ...["Title", "Questions", "Time", "Status", ""].map(h => el("th", {}, h))));
  quizzes.forEach(q => t.append(el("tr", {},
    el("td", {}, el("b", {}, q.title)), el("td", {}, q.count), el("td", {}, q.durationMin + " min"),
    el("td", {}, el("span", { class: "badge " + q.status }, q.status === "open" ? "Open" : "Closed")),
    el("td", { style: "white-space:nowrap" },
      q.status === "open"
        ? el("button", { class: "btn amber sm", onclick: () => setStatus(q, "closed") }, "Close")
        : el("button", { class: "btn sm", onclick: () => setStatus(q, "open") }, "Open"), " ",
      el("button", { class: "btn cyan sm", onclick: () => { $("mQuiz").value = q.id; $("tabs").querySelector('[data-t="tMonitor"]').click(); } }, "Monitor"), " ",
      el("button", { class: "btn ghost sm", onclick: () => editTime(q) }, "Change time"), " ",
      el("button", { class: "btn red sm", onclick: () => delQuiz(q) }, "Delete")))));
  $("quizTable").replaceChildren(quizzes.length ? t : el("p", { class: "muted" }, "No quizzes yet."));
  const sel = $("mQuiz"), keep = sel.value;
  sel.replaceChildren(...quizzes.map(q => el("option", { value: q.id }, q.title)));
  if (keep) sel.value = keep;
}
async function setStatus(q, status) { await updateDoc(doc(db, "quizzes", q.id), { status }); loadQuizzes(); }
function editTime(q) {
  promptBox(`Time limit for "${q.title}" (minutes). Applies to students who start after this change.`, q.durationMin, async v => {
    const n = parseInt(v, 10); if (!(n > 0)) return;
    await updateDoc(doc(db, "quizzes", q.id), { durationMin: n }); loadQuizzes();
  });
}
function delQuiz(q) {
  confirmBox(`Delete "${q.title}"? Its questions and answer key are removed. Download the results first.`, async () => {
    await deleteDoc(doc(db, "quizzes", q.id, "content", "questions"));
    await deleteDoc(doc(db, "keys", q.id));
    await deleteDoc(doc(db, "quizzes", q.id));
    loadQuizzes();
  });
}

// ---------------- monitor & results ----------------
let unsub = null, rows = [], key = {}, curQuiz = null;
$("mQuiz").onchange = () => loadMonitor();
$("mDept").onchange = () => drawMonitor();
$("btnRefresh").onclick = () => loadMonitor();
$("mLive").onchange = () => loadMonitor();
$("btnExport").onclick = () => exportResults();

async function loadMonitor() {
  if (unsub) { unsub(); unsub = null; }
  const id = $("mQuiz").value; if (!id) return;
  curQuiz = quizzes.find(q => q.id === id);
  const k = await getDoc(doc(db, "keys", id));
  key = k.exists() ? k.data().answers : {};
  const qy = query(collection(db, "attempts"), where("quizId", "==", id));
  if ($("mLive").checked) {
    unsub = onSnapshot(qy, s => { rows = s.docs.map(d => ({ id: d.id, ...d.data() })); drawMonitor(); });
  } else {
    const s = await getDocs(qy); rows = s.docs.map(d => ({ id: d.id, ...d.data() })); drawMonitor();
  }
}
function score(a) {
  let s = 0; for (const [q, v] of Object.entries(a.answers || {})) if (key[q] === v) s++; return s;
}
function statusOf(a) {
  if (a.status !== "in_progress") return a.status;
  const end = a.startedAt?.toMillis?.() + (a.durationMin + (a.extraMin || 0)) * 60e3;
  return end && Date.now() > end + 60e3 ? "timeout" : "in_progress";
}
const LABEL = { in_progress: "In progress", submitted: "Submitted", terminated: "Ended (3rd violation)", timeout: "Time over" };
const VTEXT = { tab: "Switched tab", blur: "Left window", fs: "Left full screen", copy: "Copy/paste", keys: "Blocked shortcut", shot: "Screenshot key" };

function drawMonitor() {
  const dept = $("mDept").value;
  const list = rows.filter(a => !dept || a.dept === dept).sort((a, b) => (a.dept + a.roll).localeCompare(b.dept + b.roll));
  const total = curQuiz?.count || 0;
  const done = list.filter(a => a.status !== "in_progress");
  const avg = done.length ? (done.reduce((s, a) => s + score(a), 0) / done.length) : 0;
  const cnt = st => list.filter(a => statusOf(a) === st).length;
  $("mStats").replaceChildren(
    ...[["Started", list.length], ["In progress", cnt("in_progress")], ["Submitted", cnt("submitted")],
      ["Ended by violations", cnt("terminated")], ["Time over", cnt("timeout")],
      ["Average score", done.length ? `${avg.toFixed(1)} / ${total}` : "–"]]
      .map(([l, v]) => el("div", { class: "stat" }, el("b", {}, v), l)));
  const t = $("mTable");
  t.replaceChildren(el("tr", {}, ...["#", "Name", "Roll no.", "Department", "Status", "Answered", "Score", "Warnings", "Started", "Submitted", ""].map(h => el("th", {}, h))));
  list.forEach((a, i) => {
    const st = statusOf(a);
    const v = (a.violations || []).map(x => `${VTEXT[x.type] || x.type} at ${new Date(x.at).toLocaleTimeString("en-IN")}`).join("\n");
    t.append(el("tr", {},
      el("td", {}, i + 1), el("td", {}, el("b", {}, a.name), el("div", { class: "muted", style: "font-size:12px" }, a.email)),
      el("td", {}, a.roll), el("td", {}, a.dept),
      el("td", {}, el("span", { class: "badge " + st }, LABEL[st] || st)),
      el("td", {}, `${Object.keys(a.answers || {}).length} / ${a.total || total}`),
      el("td", {}, a.status === "in_progress" ? "–" : el("b", {}, `${score(a)} / ${a.total || total}`)),
      el("td", { title: v }, a.warnings || 0, v ? el("div", { class: "muted", style: "font-size:12px;white-space:pre-line" }, v) : null),
      el("td", {}, fmtTime(a.startedAt)), el("td", {}, fmtTime(a.submittedAt)),
      el("td", { style: "white-space:nowrap" },
        st !== "in_progress" ? el("button", { class: "btn sm", onclick: () => reinstate(a) }, "Let continue") : null, " ",
        el("button", { class: "btn red sm", onclick: () => retake(a) }, "Reset (retake)"))));
  });
  if (!list.length) t.append(el("tr", {}, el("td", { colspan: 11, class: "muted" }, "No attempts yet.")));
}
function reinstate(a) {
  promptBox(`Let ${a.name} continue with the same answers? Warnings go back to 0. Extra minutes to add (use this if their time has run out):`, 0, async v => {
    const extra = Math.max(0, parseInt(v, 10) || 0);
    const used = (Date.now() - a.startedAt.toMillis()) / 60e3;
    const needed = Math.max(0, Math.ceil(used - a.durationMin - (a.extraMin || 0)));
    await updateDoc(doc(db, "attempts", a.id), {
      status: "in_progress", warnings: 0, extraMin: (a.extraMin || 0) + extra + (extra ? needed : 0), submittedAt: null,
    });
    if (!$("mLive").checked) loadMonitor();
  });
}
function retake(a) {
  confirmBox(`Delete ${a.name}'s attempt so they can start this quiz again from the beginning? Their current answers are lost.`, async () => {
    await deleteDoc(doc(db, "attempts", a.id)); if (!$("mLive").checked) loadMonitor();
  });
}
function exportResults() {
  if (!curQuiz) return;
  const total = curQuiz.count;
  const out = [["Name", "Email", "Roll no.", "Department", "Status", "Score", "Out of", "Percent", "Answered", "Warnings", "Violations", "Started", "Submitted"]];
  rows.slice().sort((a, b) => (a.dept + a.roll).localeCompare(b.dept + b.roll)).forEach(a => {
    const s = score(a), n = a.total || total;
    out.push([a.name, a.email, a.roll, a.dept, LABEL[statusOf(a)] || a.status, s, n, n ? Math.round((s / n) * 100) : 0,
      Object.keys(a.answers || {}).length, a.warnings || 0,
      (a.violations || []).map(x => `${VTEXT[x.type] || x.type} ${new Date(x.at).toLocaleTimeString("en-IN")}`).join("; "),
      fmtTime(a.startedAt), fmtTime(a.submittedAt)]);
  });
  download(`${curQuiz.title.replace(/[^\w -]+/g, "").trim()} - results.csv`, toCSV(out));
}

// ---------------- students ----------------
// The student list ("roster") decides who can sign in. Document id = email.
$("btnAddStudent").onclick = async () => {
  const d = { email: $("aEmail").value.trim().toLowerCase(), name: $("aName").value.trim(), roll: $("aRoll").value.trim(), dept: $("aDept").value };
  const msg = $("aMsg");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.email) || !d.name || !d.roll || !d.dept) { msg.className = "err"; msg.textContent = "Fill in a valid email, name, roll number and department."; return; }
  try {
    await setDoc(doc(db, "roster", d.email), { ...d, addedBy: me.email, at: serverTimestamp() });
    msg.className = "ok"; msg.textContent = `${d.name} added. They can sign in now.`;
    ["aEmail", "aName", "aRoll"].forEach(x => ($(x).value = ""));
    if (students.length) loadStudents();
  } catch (e) { msg.className = "err"; msg.textContent = "Could not add: " + e.message; }
};
$("sFile").onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  const r = parseCSV(await f.text());
  const head = (r[0] || []).map(h => h.trim().toLowerCase());
  const ix = n => head.findIndex(h => h.startsWith(n));
  const iE = ix("email"), iN = ix("name"), iR = ix("roll"), iD = ix("dep");
  if (iE < 0 || iN < 0 || iR < 0 || iD < 0) { $("sInfo").className = "err"; $("sInfo").textContent = "Columns needed: email, name, roll, department"; return; }
  const bad = [];
  roster = r.slice(1).map((x, n) => {
    const d = { email: (x[iE] || "").trim().toLowerCase(), name: (x[iN] || "").trim(), roll: (x[iR] || "").trim(), dept: (x[iD] || "").trim() };
    if (!d.email.includes("@") || !d.name) { bad.push(`Row ${n + 2}: missing email or name (skipped)`); return null; }
    if (!APP.departments.includes(d.dept)) bad.push(`Row ${n + 2}: department "${d.dept}" is not in the list`);
    return d;
  }).filter(Boolean);
  $("sInfo").className = bad.length ? "err" : "ok";
  $("sInfo").replaceChildren(`${roster.length} students ready.`, ...bad.slice(0, 10).map(b => el("div", {}, b)));
  $("btnRoster").disabled = !roster.length;
};
$("btnRoster").onclick = async () => {
  $("btnRoster").disabled = true;
  for (let i = 0; i < roster.length; i += 400) {
    const b = writeBatch(db);
    roster.slice(i, i + 400).forEach(d => b.set(doc(db, "roster", d.email), { ...d, addedBy: me.email, at: serverTimestamp() }));
    await b.commit();
  }
  $("sInfo").className = "ok"; $("sInfo").textContent = `Uploaded ${roster.length} students. They can sign in now.`;
  $("sFile").value = "";
  if (students.length) loadStudents();
};
let students = [], signedIn = {};
$("btnLoadStudents").onclick = () => loadStudents();
$("sSearch").oninput = () => drawStudents();
$("sDept").onchange = () => drawStudents();
async function loadStudents() {
  const [r, s] = await Promise.all([getDocs(collection(db, "roster")), getDocs(collection(db, "students"))]);
  signedIn = {};
  s.docs.forEach(d => { const x = d.data(); if (x.email) (signedIn[x.email] = signedIn[x.email] || []).push({ uid: d.id, last: x.lastLogin }); });
  students = r.docs.map(d => ({ ...d.data(), email: d.id })).sort((a, b) => (a.dept + a.roll).localeCompare(b.dept + b.roll));
  drawStudents();
}
function filtered() {
  const q = $("sSearch").value.trim().toLowerCase(), dep = $("sDept").value;
  return students.filter(x => (!dep || x.dept === dep) && (!q || `${x.name} ${x.roll} ${x.email}`.toLowerCase().includes(q)));
}
function drawStudents() {
  const list = filtered();
  $("sCount").textContent = `${students.length} students on the list • ${students.filter(x => signedIn[x.email]).length} have signed in` + (list.length !== students.length ? ` • showing ${list.length}` : "");
  $("sTable").replaceChildren(el("tr", {}, ...["#", "Name", "Roll no.", "Department", "Email", "Signed in", ""].map(h => el("th", {}, h))),
    ...list.map((x, i) => el("tr", {}, el("td", {}, i + 1), el("td", {}, x.name), el("td", {}, x.roll), el("td", {}, x.dept), el("td", {}, x.email),
      el("td", {}, signedIn[x.email] ? el("span", { class: "badge submitted" }, "Yes") : el("span", { class: "badge" }, "Not yet")),
      el("td", {}, el("button", { class: "btn red sm", onclick: () => removeStudent(x) }, "Remove")))));
}
function removeStudent(x) {
  confirmBox(`Remove ${x.name} (${x.email})? They will no longer be able to sign in. Their past quiz results are kept.`, async () => {
    await deleteDoc(doc(db, "roster", x.email));
    for (const s of signedIn[x.email] || []) await deleteDoc(doc(db, "students", s.uid));
    students = students.filter(s => s.email !== x.email); delete signedIn[x.email]; drawStudents();
  });
}
$("btnExportStudents").onclick = () => {
  if (!students.length) { alertBox("Click Load list first."); return; }
  download("students.csv", toCSV([["email", "name", "roll", "department", "signed in"], ...students.map(x => [x.email, x.name, x.roll, x.dept, signedIn[x.email] ? "Yes" : "No"])]));
};

// ---------------- settings ----------------
async function loadSettings() {
  const s = await getDoc(doc(db, "settings", "app"));
  $("setDomains").value = s.exists() ? (s.data().domains || []).join(", ") : "";
  const a = await getDocs(collection(db, "admins"));
  $("trainerList").replaceChildren(...(a.docs.length ? a.docs.map(d => el("div", { class: "quizrow", style: "background:var(--ice)" },
    el("span", {}, d.id), el("button", { class: "btn red sm", onclick: () => confirmBox(`Remove ${d.id}?`, async () => { await deleteDoc(doc(db, "admins", d.id)); loadSettings(); }) }, "Remove")))
    : [el("p", { class: "muted" }, "No other trainers yet. The owner account in the database rules always has access.")]));
}
$("btnSaveDomains").onclick = async () => {
  const domains = $("setDomains").value.split(",").map(x => x.trim().toLowerCase().replace(/^@/, "")).filter(Boolean);
  await setDoc(doc(db, "settings", "app"), { domains }, { merge: true });
  $("setMsg").className = "ok"; $("setMsg").textContent = "Saved.";
};
$("btnAddTrainer").onclick = async () => {
  const e = $("tEmail").value.trim().toLowerCase(); if (!e.includes("@")) return;
  await setDoc(doc(db, "admins", e), { addedBy: me.email, at: serverTimestamp() });
  $("tEmail").value = ""; loadSettings();
};

// ---------------- dialogs ----------------
function box(msg, buttons, input) {
  $("mdl").replaceChildren(el("p", { style: "font-size:16px" }, msg), input || "",
    el("div", { style: "display:flex;gap:10px;justify-content:center;margin-top:18px" }, ...buttons));
  $("ovl").classList.remove("hidden");
}
const close = () => $("ovl").classList.add("hidden");
function alertBox(msg) { box(msg, [el("button", { class: "btn", onclick: close }, "OK")]); }
function confirmBox(msg, fn) {
  box(msg, [el("button", { class: "btn ghost", onclick: close }, "Cancel"), el("button", { class: "btn red", onclick: () => { close(); fn(); } }, "Yes")]);
}
function promptBox(msg, val, fn) {
  const inp = el("input", { type: "number", value: val, min: 0 });
  box(msg, [el("button", { class: "btn ghost", onclick: close }, "Cancel"), el("button", { class: "btn", onclick: () => { close(); fn(inp.value); } }, "Save")], inp);
}
