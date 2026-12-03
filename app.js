"use strict";

// ==================== Datos fijos del horario ====================
const GROUPS = [
  { label: "Primaria (5.° y 6.°)",        start: "08:00", end: "09:30", display: "8:00 – 9:30 a. m." },
  { label: "Secundaria menor (1.°-3.°)",  start: "09:40", end: "11:10", display: "9:40 – 11:10 a. m." },
  { label: "Secundaria mayor (4.° y 5.°)", start: "14:00", end: "15:30", display: "2:00 – 3:30 p. m." },
];
const SEATS_PER_SESSION = 10;
const WHATSAPP_NUMBER = "51930608256";
const CYCLE_START = { y: 2027, m: 0, d: 12 }; // 12 de enero de 2027
const CYCLE_END   = { y: 2027, m: 1, d: 25 }; // 25 de febrero de 2027

// ==================== Fechas del ciclo ====================
// Devuelve un array de Date (hora local) con solo martes (2),
// miércoles (3) y jueves (4) entre el inicio y el fin del ciclo.
function generateClassDays() {
  const days = [];
  const cur = new Date(CYCLE_START.y, CYCLE_START.m, CYCLE_START.d);
  const end = new Date(CYCLE_END.y, CYCLE_END.m, CYCLE_END.d);
  while (cur <= end) {
    const wd = cur.getDay();
    if (wd === 2 || wd === 3 || wd === 4) days.push(new Date(cur));
    cur.setDate(cur.getDate() + 1);
  }
  return days;
}

function courseFor(date) {
  // Martes y miércoles: Matemática. Jueves: Comunicación.
  return date.getDay() === 4 ? "Comunicación" : "Matemática";
}

function toISODate(date) {
  const p = (n) => String(n).padStart(2, "0");
  return date.getFullYear() + "-" + p(date.getMonth() + 1) + "-" + p(date.getDate());
}

const fmtDay = new Intl.DateTimeFormat("es", { weekday: "long", day: "numeric", month: "long" });
const fmtFull = new Intl.DateTimeFormat("es", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

const CLASS_DAYS = generateClassDays();
// El ciclo tiene 3 días por semana: se agrupa de 3 en 3.
const WEEKS = [];
for (let i = 0; i < CLASS_DAYS.length; i += 3) WEEKS.push(CLASS_DAYS.slice(i, i + 3));

// ==================== Configuración / Supabase ====================
const cfg = window.APP_CONFIG || {};
function isConfigured() {
  const url = String(cfg.SUPABASE_URL || "");
  const key = String(cfg.SUPABASE_ANON_KEY || "");
  if (url.indexOf("PEGA_AQUI") !== -1 || key.indexOf("PEGA_AQUI") !== -1) return false;
  if (url.indexOf("https://") !== 0) return false;
  if (key.length < 20) return false;
  return true;
}

let supabaseClient = null;
if (isConfigured() && window.supabase) {
  supabaseClient = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
}

const warningEl = document.getElementById("configWarning");
if (!isConfigured()) {
  warningEl.textContent =
    "⚠️ Esta página todavía NO está conectada a la base de datos: falta pegar la dirección y la clave de Supabase en el archivo config.js (ver README.md). Mientras tanto, las matrículas NO se pueden guardar.";
  warningEl.classList.add("visible");
}

// ==================== Vista por semanas ====================
let currentWeek = 0;
const counts = {}; // "fecha|grupo" -> cantidad de asientos ocupados

async function loadWeekCounts() {
  if (!supabaseClient || !WEEKS[currentWeek]) return;
  const dates = WEEKS[currentWeek].map(toISODate);
  const { data, error } = await supabaseClient
    .from("enrollments")
    .select("class_date, group_label")
    .in("class_date", dates);
  if (error || !data) return;
  data.forEach((row) => {
    const k = row.class_date + "|" + row.group_label;
    counts[k] = (counts[k] || 0) + 1;
  });
}

function renderWeek() {
  const week = WEEKS[currentWeek];
  document.getElementById("weekLabel").textContent =
    "Semana " + (currentWeek + 1) + " de " + WEEKS.length;
  document.getElementById("prevWeek").disabled = currentWeek === 0;
  document.getElementById("nextWeek").disabled = currentWeek === WEEKS.length - 1;

  const wrap = document.getElementById("days");
  wrap.innerHTML = "";
  week.forEach((date) => {
    const card = document.createElement("section");
    card.className = "day";
    const course = courseFor(date);
    let html =
      "<h2>" + fmtDay.format(date).split(",")[0] + "</h2>" +
      '<div class="date">' + fmtFull.format(date) + "</div>";
    GROUPS.forEach((g, idx) => {
      if (idx === 2) html += '<div class="lunch">Almuerzo: 1:00 – 2:00 p. m.</div>';
      const k = toISODate(date) + "|" + g.label;
      const taken = counts[k] || 0;
      const countText = supabaseClient ? taken + " de " + SEATS_PER_SESSION + " asientos ocupados" : SEATS_PER_SESSION + " asientos";
      html +=
        '<button type="button" class="block" data-idx="' + idx + '">' +
        '<span class="time">' + g.display + "</span>" +
        '<span class="group" style="display:block">' + g.label + "</span>" +
        '<span class="meta"><span class="chip ' + (course === "Matemática" ? "math" : "comm") + '">' + course + "</span>" +
        '<span class="seats-count">' + countText + "</span></span>" +
        "</button>";
    });
    card.innerHTML = html;
    card.querySelectorAll(".block").forEach((btn) => {
      btn.addEventListener("click", () => openSeats(date, GROUPS[Number(btn.dataset.idx)]));
    });
    wrap.appendChild(card);
  });
}

document.getElementById("prevWeek").addEventListener("click", async () => {
  if (currentWeek > 0) { currentWeek--; renderWeek(); await loadWeekCounts(); renderWeek(); }
});
document.getElementById("nextWeek").addEventListener("click", async () => {
  if (currentWeek < WEEKS.length - 1) { currentWeek++; renderWeek(); await loadWeekCounts(); renderWeek(); }
});

// ==================== Modal de asientos y matrícula ====================
const overlay = document.getElementById("overlay");
const seatGrid = document.getElementById("seatGrid");
const seatsLoading = document.getElementById("seatsLoading");
const modalMsg = document.getElementById("modalMsg");
const waBtn = document.getElementById("waBtn");
const enrollBtn = document.getElementById("enrollBtn");
let currentSession = null; // { date, group }
let selectedSeat = null;
let occupied = {}; // seat_number -> student_name

async function openSeats(date, group) {
  currentSession = { date: new Date(date), group };
  selectedSeat = null;
  occupied = {};
  document.getElementById("studentName").value = "";
  document.getElementById("grade").value = "";
  modalMsg.textContent = "";
  modalMsg.className = "msg";
  waBtn.classList.remove("visible");
  document.getElementById("modalTitle").textContent = group.label;
  document.getElementById("modalSub").textContent =
    fmtFull.format(date) + " · " + group.display + " · " + courseFor(date);
  overlay.classList.add("open");
  await refreshSeats();
}

async function refreshSeats() {
  seatGrid.innerHTML = "";
  if (!supabaseClient) {
    seatsLoading.textContent = "Falta conectar la base de datos (ver el aviso de arriba). No se puede matricular todavía.";
    enrollBtn.disabled = true;
    return;
  }
  enrollBtn.disabled = false;
  seatsLoading.textContent = "Cargando asientos…";
  const { data, error } = await supabaseClient
    .from("enrollments")
    .select("seat_number, student_name")
    .eq("class_date", toISODate(currentSession.date))
    .eq("group_label", currentSession.group.label)
    .order("seat_number");
  seatsLoading.textContent = "";
  if (error) {
    modalMsg.textContent = "No se pudieron cargar los asientos. Revisa tu conexión a internet e inténtalo de nuevo.";
    modalMsg.className = "msg error";
    return;
  }
  occupied = {};
  (data || []).forEach((r) => { occupied[r.seat_number] = r.student_name; });
  drawSeats();
}

function drawSeats() {
  seatGrid.innerHTML = "";
  for (let n = 1; n <= SEATS_PER_SESSION; n++) {
    const b = document.createElement("button");
    b.type = "button";
    const name = occupied[n];
    if (name) {
      b.className = "seat taken";
      b.disabled = true;
      b.innerHTML = "Asiento " + n + "<small>" + escapeHtml(name) + "</small>";
    } else {
      b.className = "seat" + (selectedSeat === n ? " selected" : "");
      b.innerHTML = "Asiento " + n + "<small>Libre</small>";
      b.addEventListener("click", () => { selectedSeat = n; drawSeats(); });
    }
    seatGrid.appendChild(b);
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

document.getElementById("closeModal").addEventListener("click", () => overlay.classList.remove("open"));
overlay.addEventListener("click", (e) => { if (e.target === overlay) overlay.classList.remove("open"); });

document.getElementById("enrollForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  modalMsg.textContent = "";
  modalMsg.className = "msg";
  waBtn.classList.remove("visible");

  if (!supabaseClient) {
    modalMsg.textContent = "Todavía no se puede guardar: falta conectar la base de datos (config.js).";
    modalMsg.className = "msg error";
    return;
  }
  const studentName = document.getElementById("studentName").value.trim();
  const grade = document.getElementById("grade").value;
  if (!selectedSeat) { modalMsg.textContent = "Primero elige un asiento libre."; modalMsg.className = "msg error"; return; }
  if (!studentName) { modalMsg.textContent = "Escribe el nombre completo del alumno."; modalMsg.className = "msg error"; return; }
  if (!grade) { modalMsg.textContent = "Elige el grado del alumno."; modalMsg.className = "msg error"; return; }

  enrollBtn.disabled = true;
  enrollBtn.textContent = "Guardando…";
  const { date, group } = currentSession;
  const course = courseFor(date);
  const { error } = await supabaseClient.from("enrollments").insert({
    class_date: toISODate(date),
    group_label: group.label,
    block_start: group.start,
    course: course,
    seat_number: selectedSeat,
    student_name: studentName,
    grade: grade,
  });
  enrollBtn.disabled = false;
  enrollBtn.textContent = "Matricular";

  if (error) {
    const taken = error.code === "23505" || /duplicate|unique/i.test(error.message || "");
    modalMsg.textContent = taken
      ? "Ese asiento ya fue tomado por otro padre. Elige otro asiento libre."
      : "No se pudo guardar la matrícula. Inténtalo de nuevo.";
    modalMsg.className = "msg error";
    if (taken) { selectedSeat = null; await refreshSeats(); }
    return;
  }

  // Guardado correcto: preparar la confirmación por WhatsApp.
  const text =
    "Hola, acabo de matricular a mi hijo/a.\n" +
    "Alumno: " + studentName + "\n" +
    "Grado: " + grade + "\n" +
    "Grupo: " + group.label + "\n" +
    "Curso: " + course + "\n" +
    "Día: " + fmtFull.format(date) + "\n" +
    "Horario: " + group.display + "\n" +
    "Asiento: " + selectedSeat;
  waBtn.href = "https://wa.me/" + WHATSAPP_NUMBER + "?text=" + encodeURIComponent(text);
  waBtn.classList.add("visible");
  modalMsg.textContent = "¡Matrícula guardada! Ahora toca el botón verde para enviar la confirmación por WhatsApp.";
  modalMsg.className = "msg ok";

  const k = toISODate(date) + "|" + group.label;
  counts[k] = (counts[k] || 0) + 1;
  await refreshSeats();
  renderWeek();
});

// ==================== Inicio ====================
renderWeek();
loadWeekCounts().then(renderWeek);

// Disponible para pruebas rápidas en consola / scripts.
window.__horarioVacacional = { generateClassDays, GROUPS, WEEKS };
