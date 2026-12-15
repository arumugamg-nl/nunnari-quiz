import {
  auth, db, googleSignIn, signOut, onAuthStateChanged, doc, getDoc, setDoc, updateDoc,
  collection, query, where, getDocs, serverTimestamp, arrayUnion,
} from "./fb.js";
import { APP } from "./config.js";
import { shuffle, el } from "./util.js";

const $ = id => document.getElementById(id);
const VIEWS = ["vLogin", "vProfile", "vList", "vRules", "vQuiz", "vDone"];
function show(v) {
  VIEWS.forEach(x => ($(x).style.display = x === v ? (x === "vQuiz" ? "grid" : "block") : "none"));
  $("topbar").style.display = v === "vQuiz" ? "none" : "flex";
}

let user = null, profile = null, settings = { domains: [] };
// quiz state
let quiz = null, items = [], attemptRef = null, attempt = null;
let order = [], answers = {}, cur = 0, warnings = 0;
let deadline = 0, clockOffset = 0, timerInt = null, saveInt = null;
let dirty = false, ended = false, proctorOn = false, lastViolation = 0;

$("courseName").textContent = APP.course;
$("pDept").append(el("option", { value: "" }, "Select…"), ...APP.departments.map(d => el("option", { value: d }, d)));

// ---------------- sign in ----------------
$("btnIn").onclick = async () => {
  $("loginErr").textContent = "";
  try { await googleSignIn(settings.domains[0]); }
  catch (e) { if (e.code !== "auth/popup-closed-by-user") $("loginErr").textContent = "Sign-in failed: " + e.message; }
};
const doSignOut = () => signOut(auth).then(() => location.reload());
$("btnOut").onclick = doSignOut;
$("btnDoneOut").onclick = doSignOut;

onAuthStateChanged(auth, async u => {
  user = u;
  if (!u) { $("btnOut").classList.add("hidden"); $("whoName").textContent = ""; show("vLogin"); return; }
  $("btnOut").classList.remove("hidden");
  $("whoName").textContent = u.email;
  try {
    const s = await getDoc(doc(db, "settings", "app"));
    if (s.exists()) settings = { domains: [], ...s.data() };
  } catch (e) { /* no settings yet */ }
  const dom = (u.email.split("@")[1] || "").toLowerCase();
  if (settings.domains.length && !settings.domains.includes(dom)) {
    await signOut(auth);
    show("vLogin");
    $("loginErr").textContent = `Please sign in with your college account (@${settings.domains.join(" or @")}).`;
    return;
  }
  await loadProfile();
});

// ---------------- profile ----------------
async function loadProfile() {
  const ps = await getDoc(doc(db, "students", user.uid));
  if (ps.exists()) { profile = ps.data(); return listQuizzes(); }
  // Trainer may have uploaded a student list
  try {
    const r = await getDoc(doc(db, "roster", user.email.toLowerCase()));
    if (r.exists()) {
      const d = r.data();
      profile = { email: user.email.toLowerCase(), name: d.name, roll: d.roll, dept: d.dept, createdAt: serverTimestamp() };
      await setDoc(doc(db, "students", user.uid), profile);
      return listQuizzes();
    }
  } catch (e) { /* ignore */ }
  $("pName").value = user.displayName || "";
  show("vProfile");
}
$("btnSaveProfile").onclick = async () => {
  const name = $("pName").value.trim(), roll = $("pRoll").value.trim(), dept = $("pDept").value;
  if (!name || !roll || !dept) { $("pErr").textContent = "Please fill all three fields."; return; }
  profile = { email: user.email.toLowerCase(), name, roll, dept, createdAt: serverTimestamp() };
  try { await setDoc(doc(db, "students", user.uid), profile); listQuizzes(); }
  catch (e) { $("pErr").textContent = "Could not save: " + e.message; }
};

// ---------------- quiz list ----------------
$("btnReload").onclick = () => listQuizzes();
async function listQuizzes() {
  show("vList");
  const box = $("quizList");
  box.replaceChildren(el("p", { class: "muted" }, "Loading…"));
  const qs = await getDocs(query(collection(db, "quizzes"), where("status", "==", "open")));
  const rows = [];
  for (const q of qs.docs) {
    const d = q.data();
    const a = await getDoc(doc(db, "attempts", `${q.id}_${user.uid}`));
    const st = a.exists() ? a.data().status : null;
    let action;
    if (!st) action = el("button", { class: "btn", onclick: () => openRules(q.id, d, false) }, "Start");
    else if (st === "in_progress") action = el("button", { class: "btn amber", onclick: () => openRules(q.id, d, true) }, "Continue");
    else action = el("span", { class: "badge submitted" }, "Completed");
    rows.push(el("div", { class: "quizrow" },
      el("div", {}, el("b", {}, d.title), el("div", { class: "muted", style: "font-size:14px" }, `${d.count} questions • ${d.durationMin} minutes`)),
      action));
  }
  box.replaceChildren(...(rows.length ? rows : [el("p", {}, "No quiz is open right now.")]));
}

// ---------------- rules ----------------
let pending = null;
function openRules(id, d, resume) {
  pending = { id, d, resume };
  $("rTitle").textContent = d.title;
  $("rMeta").textContent = `${d.count} questions • ${d.durationMin} minutes • ${profile.name} (${profile.roll}, ${profile.dept})`;
  $("rResume").textContent = resume ? "You have already started this quiz. Your saved answers and remaining time will be restored." : "";
  $("rAgree").checked = false; $("btnStart").disabled = true; $("rErr").textContent = "";
  show("vRules");
}
$("rAgree").onchange = e => ($("btnStart").disabled = !e.target.checked);
$("btnBack").onclick = () => listQuizzes();
$("btnStart").onclick = async () => {
  $("btnStart").disabled = true;
  try { await document.documentElement.requestFullscreen(); } catch (e) { /* continue; leaving FS is still detected */ }
  try { await startQuiz(pending.id, pending.d); }
  catch (e) {
    console.error(e);
    if (document.fullscreenElement) document.exitFullscreen();
    show("vRules"); $("rErr").textContent = "Could not start: " + e.message; $("btnStart").disabled = false;
  }
};

// ---------------- start / resume ----------------
async function startQuiz(id, d) {
  quiz = { id, ...d };
  const content = await getDoc(doc(db, "quizzes", id, "content", "questions"));
  if (!content.exists()) throw new Error("Quiz questions not found.");
  const byId = Object.fromEntries(content.data().items.map(x => [x.id, x]));
  attemptRef = doc(db, "attempts", `${id}_${user.uid}`);
  let snap = await getDoc(attemptRef);
  if (!snap.exists()) {
    const ids = shuffle(Object.keys(byId));
    const optOrder = {};
    ids.forEach(q => (optOrder[q] = shuffle(byId[q].o.map((_, i) => i))));
    await setDoc(attemptRef, {
      uid: user.uid, email: profile.email, name: profile.name, roll: profile.roll, dept: profile.dept,
      quizId: id, quizTitle: d.title, durationMin: d.durationMin, extraMin: 0, total: ids.length,
      startedAt: serverTimestamp(), lastSaved: serverTimestamp(),
      order: ids, optOrder, answers: {}, warnings: 0, violations: [], status: "in_progress",
    });
  } else if (snap.data().status === "in_progress") {
    // resuming: stamp the server time so the timer is exact
    try { await updateDoc(attemptRef, { lastSaved: serverTimestamp() }); }
    catch (e) { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); finishView("timeout"); return; }
  }
  snap = await getDoc(attemptRef);
  attempt = snap.data();
  if (attempt.status !== "in_progress") { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); finishView(attempt.status); return; }
  const started = attempt.startedAt.toMillis();
  const lastSaved = attempt.lastSaved ? attempt.lastSaved.toMillis() : started;
  clockOffset = lastSaved - Date.now();          // server time ≈ local time + offset
  if (!isFinite(clockOffset) || Math.abs(clockOffset) > 6 * 3600e3) clockOffset = 0;
  deadline = started + (attempt.durationMin + (attempt.extraMin || 0)) * 60e3;

  order = attempt.order.map(q => ({ ...byId[q], perm: attempt.optOrder[q] }));
  answers = { ...(attempt.answers || {}) };
  // merge answers kept locally (in case the last autosave did not happen)
  try {
    const local = JSON.parse(localStorage.getItem("ans_" + attemptRef.id) || "{}");
    Object.assign(answers, local);
  } catch (e) { /* ignore */ }
  warnings = attempt.warnings || 0;
  cur = 0; ended = false; dirty = true;
  buildGrid(); render(); updateWarn();
  show("vQuiz");
  $("qTitle").textContent = d.title;
  timerInt = setInterval(tick, 1000); tick();
  // at most ~30 autosaves per attempt, so long quizzes stay inside the free plan
  saveInt = setInterval(() => save(false), Math.max(APP.autosaveSeconds, attempt.durationMin * 2) * 1000);
  setTimeout(() => { proctorOn = true; }, 1500);
}

// ---------------- render ----------------
function buildGrid() {
  $("qGrid").replaceChildren(...order.map((_, i) => el("button", { onclick: () => go(i) }, i + 1)));
}
function go(i) { cur = Math.max(0, Math.min(order.length - 1, i)); render(); }
function render() {
  const q = order[cur];
  const L = "ABCDEF";
  $("qBody").replaceChildren(...[
    el("div", { class: "qnum" }, `Question ${cur + 1} of ${order.length}`),
    el("div", { class: "qtext" }, q.q),
    q.d ? el("div", { class: "qdesc" }, q.d) : null,
    ...q.perm.map((orig, k) => el("div", {
      class: "opt" + (answers[q.id] === orig ? " sel" : ""),
      onclick: () => { answers[q.id] = orig; dirty = true; keepLocal(); render(); },
    }, el("span", { class: "L" }, L[k]), el("span", {}, q.o[orig]))),
  ].filter(Boolean));
  [...$("qGrid").children].forEach((b, i) => {
    b.className = (answers[order[i].id] !== undefined ? "ans" : "") + (i === cur ? " cur" : "");
  });
  const n = Object.keys(answers).length;
  $("qProgress").textContent = `${n} of ${order.length} answered`;
  $("btnPrev").disabled = cur === 0;
  $("btnNext").textContent = cur === order.length - 1 ? "Review & submit" : "Next →";
}
$("btnPrev").onclick = () => go(cur - 1);
$("btnNext").onclick = () => (cur === order.length - 1 ? askSubmit() : go(cur + 1));
$("btnSubmit").onclick = () => askSubmit();

function keepLocal() { try { localStorage.setItem("ans_" + attemptRef.id, JSON.stringify(answers)); } catch (e) { /* ignore */ } }
function updateWarn() {
  $("qWarn").textContent = `Warnings: ${warnings} / ${APP.maxWarnings}`;
  $("qWarn").className = "warnpill" + (warnings ? " w" + Math.min(warnings, 2) : "");
}

// ---------------- timer & saving ----------------
function tick() {
  const left = deadline - (Date.now() + clockOffset);
  if (left <= 0) { $("qTimer").textContent = "00:00"; finish("timeout"); return; }
  const m = Math.floor(left / 60000), s = Math.floor((left % 60000) / 1000);
  $("qTimer").textContent = `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  $("qTimer").classList.toggle("low", left < 5 * 60e3);
}
async function save(force) {
  if (ended || (!dirty && !force)) return;
  dirty = false;
  try { await updateDoc(attemptRef, { answers, lastSaved: serverTimestamp() }); }
  catch (e) { dirty = true; console.warn("save failed", e); }
}

// ---------------- submit ----------------
function askSubmit() {
  const left = order.length - Object.keys(answers).length;
  modal("info", "Submit your quiz?",
    left ? `You have ${left} unanswered question${left > 1 ? "s" : ""}. You cannot change your answers after submitting.` : "All questions are answered. You cannot change your answers after submitting.",
    [["Go back", "ghost", closeModal], ["Submit", "pink", () => { closeModal(); finish("submitted"); }]]);
}
async function finish(status, extra = {}) {
  if (ended) return;
  ended = true; proctorOn = false;
  clearInterval(timerInt); clearInterval(saveInt);
  modal("info", "Submitting…", "Please wait, do not close this window.", []);
  const data = { answers, status, submittedAt: serverTimestamp(), lastSaved: serverTimestamp(), ...extra };
  for (let i = 0; i < 5; i++) {
    try { await updateDoc(attemptRef, data); break; }
    catch (e) {
      console.warn("submit failed", e);
      if (i === 4) { modal("", "Could not submit", "Check the internet connection and tell your trainer. Your answers are kept on this computer; sign in again to retry.", []); return; }
      await new Promise(r => setTimeout(r, 2000 * (i + 1)));
    }
  }
  try { localStorage.removeItem("ans_" + attemptRef.id); } catch (e) { /* ignore */ }
  closeModal();
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  finishView(status);
}
function finishView(status) {
  show("vDone");
  if (status === "terminated") {
    $("dTitle").textContent = "Quiz ended";
    $("dMsg").textContent = `Your quiz was ended because the rules were broken ${APP.maxWarnings + 1} times. The answers you gave were submitted. If this was a mistake, speak to your trainer.`;
  } else {
    $("dTitle").textContent = `Thank you, ${profile.name.split(" ")[0]}!`;
    $("dMsg").textContent = status === "timeout" ? "Time is up. Your answers have been submitted." : "Your answers have been submitted.";
  }
  let n = 20;
  $("dOut").textContent = `You will be signed out in ${n} seconds.`;
  const t = setInterval(() => { n--; $("dOut").textContent = `You will be signed out in ${n} seconds.`; if (n <= 0) { clearInterval(t); doSignOut(); } }, 1000);
}

// ---------------- proctoring ----------------
const REASONS = {
  tab: "You switched tabs or minimised the window.",
  blur: "You clicked outside the quiz window (Alt+Tab or another app).",
  fs: "You left full screen.",
  copy: "Copying or pasting is not allowed.",
  keys: "That keyboard shortcut is not allowed.",
  shot: "Screenshots are not allowed.",
};
async function violation(type) {
  if (!proctorOn || ended) return;
  const now = Date.now();
  if (now - lastViolation < 3000) return;   // one action often fires several events; count it once
  lastViolation = now;
  warnings++;
  updateWarn();
  const v = { type, at: new Date().toISOString(), n: warnings };
  if (warnings > APP.maxWarnings) {
    finish("terminated", { warnings, violations: arrayUnion(v) });
    return;
  }
  updateDoc(attemptRef, { warnings, violations: arrayUnion(v), answers, lastSaved: serverTimestamp() })
    .then(() => (dirty = false)).catch(e => console.warn(e));
  const left = APP.maxWarnings - warnings + 1;
  modal("", `Warning ${warnings} of ${APP.maxWarnings}`,
    `${REASONS[type]} ${left === 1 ? "One more rule break will END your quiz." : `${left} more rule breaks will end your quiz.`}`,
    [["I understand – return to the quiz", "", async () => {
      closeModal();
      try { if (!document.fullscreenElement) await document.documentElement.requestFullscreen(); } catch (e) { /* ignore */ }
      lastViolation = Date.now();
    }]]);
}
document.addEventListener("visibilitychange", () => { if (document.hidden) violation("tab"); });
window.addEventListener("blur", () => violation("blur"));
document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement) violation("fs"); });
["copy", "cut", "paste"].forEach(ev => document.addEventListener(ev, e => { if (proctorOn) { e.preventDefault(); violation("copy"); } }));
document.addEventListener("contextmenu", e => { if (proctorOn) e.preventDefault(); });
document.addEventListener("selectstart", e => { if (proctorOn) e.preventDefault(); });
document.addEventListener("dragstart", e => { if (proctorOn) e.preventDefault(); });
document.addEventListener("keydown", e => {
  if (!proctorOn) return;
  const k = (e.key || "").toLowerCase(), ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && ["c", "x", "v", "p", "u"].includes(k)) { e.preventDefault(); violation(k === "p" || k === "u" ? "keys" : "copy"); return; }
  if (k === "f12" || (ctrl && e.shiftKey && ["i", "j", "c", "k"].includes(k))) { e.preventDefault(); violation("keys"); return; }
  if (ctrl && ["a", "s", "f", "r", "g"].includes(k)) { e.preventDefault(); return; }
  if (k === "f5" || k === "f3") { e.preventDefault(); return; }
  if (k === "printscreen") { e.preventDefault(); violation("shot"); }
}, true);
document.addEventListener("keyup", e => {
  if (proctorOn && (e.key || "").toLowerCase() === "printscreen") {
    try { navigator.clipboard.writeText(""); } catch (x) { /* ignore */ }
    violation("shot");
  }
}, true);

// ---------------- modal ----------------
function modal(kind, title, msg, buttons) {
  $("mdl").className = "modal " + kind;
  $("mdl").replaceChildren(el("h2", {}, title), el("p", {}, msg),
    el("div", { style: "display:flex;gap:10px;justify-content:center;margin-top:18px" },
      ...buttons.map(([t, c, fn]) => el("button", { class: "btn " + c, onclick: fn }, t))));
  $("ovl").classList.remove("hidden");
}
function closeModal() { $("ovl").classList.add("hidden"); }
