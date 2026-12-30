const MAX_PERIODS = 48;
const CODES = ["CON", "LATE", "MED", "EARLY"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const state = {
  project: blankProject(),
  trades: [],
};

const history = { past: [], future: [], armed: true };
let dirty = false;
let applyingHistory = false;
let projectFileHandle = null;
let viewingSample = false;
let currentSession = null;

const PROJECT_FILE_TYPES = [{
  description: "Trade hour project",
  accept: { "application/json": [".json"] },
}];

function defaultStartDate() {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  return `${now.getFullYear()}-${month}-01`;
}

function blankProject() {
  return { name: "", sf: 0, duration: 12, unit: "MONTHS", startDate: defaultStartDate() };
}

function blankTrade() {
  return {
    name: "",
    code: "MED",
    tradeDays: "",
    start: "",
    duration: "",
    actual: Array(MAX_PERIODS).fill(null),
  };
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function periodCount() {
  const duration = Math.round(num(state.project.duration));
  return Math.min(MAX_PERIODS, Math.max(1, duration || 1));
}

function curveValue(code, x) {
  if (x <= 0 || x > 1) return 0;
  switch (code) {
    case "LATE":
      return -3.245 * x ** 6 + 10.651 * x ** 5 - 13.166 * x ** 4 + 6.8197 * x ** 3 - 1.1273 * x ** 2 + 0.0761 * x + 0.0021;
    case "EARLY":
      return 5.336 * x ** 6 - 19.878 * x ** 5 + 28.965 * x ** 4 - 19.833 * x ** 3 + 5.7017 * x ** 2 - 0.2944 * x + 0.008;
    case "MED":
      return 1.2603 * x ** 4 - 2.5412 * x ** 3 + 1.3466 * x ** 2 - 0.0576 * x + 0.0047;
    case "CON":
      return 1;
    default:
      return 0;
  }
}

function estimateTrade(trade, periods) {
  const days = num(trade.tradeDays);
  const start = Math.round(num(trade.start));
  const duration = Math.round(num(trade.duration));
  const code = String(trade.code || "").toUpperCase();
  const values = Array(periods).fill(0);
  if (!days || !start || !duration || !CODES.includes(code)) return values;

  const raw = Array(periods).fill(0);
  for (let i = 0; i < periods; i += 1) {
    const period = i + 1;
    if (period < start || period >= start + duration) continue;
    const step = period - start + 1;
    const x = step / duration;
    raw[i] = code === "CON" ? days / duration : curveValue(code, x) * days * (24 / duration);
  }

  if (code === "CON") return raw;
  const sum = raw.reduce((total, value) => total + value, 0);
  if (sum <= 0) return values;
  return raw.map((value) => (value * days) / sum);
}

function exampleTrade() {
  const weeks = state.project.unit === "WEEKS";
  const preferredTime = weeks ? 12 : 4;
  return {
    name: "Foundations",
    tradeDays: "9600",
    start: "1",
    duration: String(Math.min(preferredTime, periodCount())),
    code: "MED",
  };
}

function exampleActuals() {
  return estimateTrade(exampleTrade(), periodCount()).map((value) => Math.round(value));
}

function periodHasStarted(index) {
  const start = periodStarts()[index];
  if (!start) return index === 0;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return start <= today;
}

function addMonths(date, months) {
  const next = new Date(date.getTime());
  const day = next.getDate();
  next.setMonth(next.getMonth() + months);
  if (next.getDate() < day) next.setDate(0);
  return next;
}

function parseStartDate() {
  if (!state.project.startDate) return null;
  const [year, month, day] = state.project.startDate.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function periodStarts() {
  const periods = periodCount();
  const start = parseStartDate();
  if (!start) return Array(periods).fill(null);
  const dates = [];
  let current = start;
  for (let i = 0; i < periods; i += 1) {
    dates.push(current);
    current = state.project.unit === "WEEKS"
      ? new Date(current.getFullYear(), current.getMonth(), current.getDate() + 7)
      : addMonths(current, 1);
  }
  return dates;
}

function periodLabels() {
  return periodStarts().map((date) => {
    if (!date) return "";
    const year = String(date.getFullYear()).slice(-2);
    if (state.project.unit === "WEEKS") return `${MONTHS[date.getMonth()]} ${date.getDate()}`;
    return `${MONTHS[date.getMonth()]} '${year}`;
  });
}

function currentPeriodIndex() {
  const starts = periodStarts();
  if (!starts[0]) return -1;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  for (let i = 0; i < starts.length; i += 1) {
    const next = i + 1 < starts.length
      ? starts[i + 1]
      : (state.project.unit === "WEEKS"
        ? new Date(starts[i].getFullYear(), starts[i].getMonth(), starts[i].getDate() + 7)
        : addMonths(starts[i], 1));
    if (today >= starts[i] && today < next) return i;
  }
  return -1;
}

function formatNumber(value, digits = 0) {
  if (!Number.isFinite(value)) return "—";
  return value.toLocaleString(undefined, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function formatLongDate(value) {
  if (!value) return "—";
  const [year, month, day] = value.split("-").map(Number);
  return `${MONTHS[month - 1]} ${day}, ${year}`;
}

function density(totalDays) {
  const sf = num(state.project.sf);
  const duration = num(state.project.duration);
  if (!sf || !duration || !totalDays) return 0;
  if (state.project.unit === "WEEKS") return sf / ((totalDays * 8) / (duration * 40));
  return duration * (sf / (0.046243 * totalDays));
}

function compute() {
  const periods = periodCount();
  const estimates = state.trades.map((trade) => estimateTrade(trade, periods));
  const estByPeriod = Array(periods).fill(0);
  const actByPeriod = Array(periods).fill(0);
  let lastActualPeriod = -1;

  estimates.forEach((row) => {
    row.forEach((value, index) => { estByPeriod[index] += value; });
  });

  state.trades.forEach((trade) => {
    for (let i = 0; i < periods; i += 1) {
      const value = trade.actual[i];
      if (value === null || value === "" || value === undefined) continue;
      actByPeriod[i] += num(value);
      lastActualPeriod = Math.max(lastActualPeriod, i);
    }
  });

  const estCum = [];
  const actCum = [];
  let estRun = 0;
  let actRun = 0;
  for (let i = 0; i < periods; i += 1) {
    estRun += estByPeriod[i];
    actRun += actByPeriod[i];
    estCum.push(estRun);
    actCum.push(i <= lastActualPeriod ? actRun : null);
  }

  const estTotal = estRun;
  const actTotal = actRun;
  const sf = num(state.project.sf);
  const variance = actTotal - estTotal;
  const variancePct = estTotal ? (variance / estTotal) * 100 : null;

  return {
    periods,
    estimates,
    estByPeriod,
    actByPeriod,
    estCum,
    actCum,
    estTotal,
    actTotal,
    lastActualPeriod,
    variance,
    variancePct,
    thEst: sf ? estTotal / sf : 0,
    thAct: sf ? actTotal / sf : 0,
    densityEst: density(estTotal),
    densityAct: density(actTotal),
    currentPeriod: currentPeriodIndex(),
  };
}

function readProjectForm() {
  state.project.name = document.getElementById("proj-name").value.trim();
  state.project.sf = num(document.getElementById("proj-sf").value);
  state.project.duration = Math.min(MAX_PERIODS, Math.max(1, Math.round(num(document.getElementById("proj-duration").value) || 1)));
  state.project.unit = document.getElementById("proj-unit").value;
  state.project.startDate = document.getElementById("proj-start").value;
  document.getElementById("proj-duration").value = state.project.duration;
}

function writeProjectForm() {
  document.getElementById("proj-name").value = state.project.name || "";
  document.getElementById("proj-sf").value = state.project.sf || "";
  document.getElementById("proj-duration").value = state.project.duration || 1;
  document.getElementById("proj-unit").value = state.project.unit === "WEEKS" ? "WEEKS" : "MONTHS";
  document.getElementById("proj-start").value = state.project.startDate || "";
}

function renderOverview() {
  document.getElementById("project-title").textContent = state.project.name || "Untitled project";
  const unit = state.project.unit === "WEEKS" ? "weeks" : "months";
  document.getElementById("overview-facts").innerHTML = `
    <div><dt>Project S.F.</dt><dd>${state.project.sf ? `${formatNumber(state.project.sf, 0)} SF` : "—"}</dd></div>
    <div><dt>Duration</dt><dd>${state.project.duration || "—"} ${unit}</dd></div>
    <div><dt>Start date</dt><dd>${formatLongDate(state.project.startDate)}</dd></div>
  `;
}

function renderMetrics(result) {
  const varianceText = result.variancePct == null
    ? "—"
    : `${result.variance > 0 ? "+" : ""}${formatNumber(result.variancePct, 1)}%`;
  const items = [
    ["Estimated labor", formatNumber(result.estTotal, 0), "Trade hours"],
    ["Actual labor", formatNumber(result.actTotal, 0), "Trade hours"],
    ["Variance", `${result.variance > 0 ? "+" : ""}${formatNumber(result.variance, 0)}`, varianceText],
    ["TH / SF est", formatNumber(result.thEst, 2), "From estimated total"],
    ["TH / SF act", formatNumber(result.thAct, 2), "From actual total"],
    ["Density est", formatNumber(result.densityEst, 0), "From estimated total"],
    ["Density act", formatNumber(result.densityAct, 0), "From actual total"],
    ["Current period", result.currentPeriod >= 0 ? periodLabels()[result.currentPeriod] : "—", result.currentPeriod >= 0 ? `Period ${result.currentPeriod + 1}` : "Outside schedule"],
  ];
  document.getElementById("metrics").innerHTML = items.map(([label, value, note]) => (
    `<article class="metric"><span>${label}</span><strong>${value}</strong><em>${note}</em></article>`
  )).join("");
}

function currentClass(index, current) {
  return index === current ? " current" : "";
}

function renderGrid(result) {
  const labels = periodLabels();
  const table = document.getElementById("trade-grid");
  const head = [
    `<th class="freeze freeze-name">Trade</th>`,
    `<th class="freeze freeze-code">Code</th>`,
    `<th class="freeze freeze-days">Trade hours</th>`,
    `<th class="freeze freeze-start">Start</th>`,
    `<th class="freeze freeze-time">Time</th>`,
    `<th class="freeze freeze-kind"></th>`,
    ...labels.map((label, index) => `<th class="${currentClass(index, result.currentPeriod).trim()}">${label}</th>`),
    `<th>Total</th>`,
    `<th>TH / SF</th>`,
    `<th></th>`,
  ].join("");

  const body = state.trades.map((trade, tradeIndex) => {
    const est = result.estimates[tradeIndex];
    const estTotal = est.reduce((sum, value) => sum + value, 0);
    const actTotal = trade.actual.slice(0, result.periods).reduce((sum, value) => sum + num(value), 0);
    const sf = num(state.project.sf);
    const estCells = est.map((value, index) => (
      `<td class="calc${currentClass(index, result.currentPeriod)}">${value ? formatNumber(value, 0) : ""}</td>`
    )).join("");
    const example = tradeIndex === 0;
    const exampleValues = example ? exampleTrade() : null;
    const exampleHours = example ? exampleActuals() : [];
    const actCells = Array.from({ length: result.periods }, (_, periodIndex) => {
      const value = trade.actual[periodIndex];
      const shown = value === null || value === undefined ? "" : value;
      const exampleHour = exampleHours[periodIndex];
      const placeholder = example && periodHasStarted(periodIndex) && exampleHour
        ? ` placeholder="${exampleHour}"`
        : "";
      return `<td class="period editable${currentClass(periodIndex, result.currentPeriod)}"><input data-trade="${tradeIndex}" data-period="${periodIndex}" data-field="actual" type="number" step="any" value="${shown}"${placeholder} /></td>`;
    }).join("");

    return `
      <tr class="est" data-trade-row="${tradeIndex}">
        <td class="freeze freeze-name editable" rowspan="2"><input data-trade="${tradeIndex}" data-field="name" type="text" value="${escapeAttr(trade.name)}"${example ? ` placeholder="${exampleValues.name}"` : ""} /></td>
        <td class="freeze freeze-code editable"><select data-trade="${tradeIndex}" data-field="code">${CODES.map((code) => `<option ${trade.code === code ? "selected" : ""}>${code}</option>`).join("")}</select></td>
        <td class="freeze freeze-days num editable"><input data-trade="${tradeIndex}" data-field="tradeDays" type="number" step="any" value="${trade.tradeDays}"${example ? ` placeholder="${exampleValues.tradeDays}"` : ""} /></td>
        <td class="freeze freeze-start num editable"><input data-trade="${tradeIndex}" data-field="start" type="number" step="1" value="${trade.start}"${example ? ` placeholder="${exampleValues.start}"` : ""} /></td>
        <td class="freeze freeze-time num editable"><input data-trade="${tradeIndex}" data-field="duration" type="number" step="1" value="${trade.duration}"${example ? ` placeholder="${exampleValues.duration}"` : ""} /></td>
        <td class="freeze freeze-kind">EST</td>
        ${estCells}
        <td class="calc" data-total="est">${formatNumber(estTotal, 0)}</td>
        <td class="calc" data-unit="est">${sf ? formatNumber(estTotal / sf, 3) : ""}</td>
        <td rowspan="2"><button type="button" class="remove" data-remove="${tradeIndex}">Remove</button></td>
      </tr>
      <tr class="act">
        <td class="freeze freeze-code"></td>
        <td class="freeze freeze-days"></td>
        <td class="freeze freeze-start"></td>
        <td class="freeze freeze-time"></td>
        <td class="freeze freeze-kind">ACT</td>
        ${actCells}
        <td class="calc" data-total="act">${actTotal ? formatNumber(actTotal, 0) : ""}</td>
        <td class="calc" data-unit="act">${sf && actTotal ? formatNumber(actTotal / sf, 3) : ""}</td>
      </tr>
    `;
  }).join("");

  table.innerHTML = `<thead><tr>${head}</tr></thead><tbody>${body}</tbody>`;
}

function renderTotals(result) {
  const labels = periodLabels();
  const rows = [
    ["Estimated", result.estByPeriod, 0],
    ["Actual", result.actByPeriod, 0],
    ["Est cumulative", result.estCum, 0],
    ["Act cumulative", result.actCum.map((value) => value ?? ""), 0],
  ];
  const head = `<tr><th class="freeze freeze-name">Total</th>${labels.map((label, index) => `<th class="${currentClass(index, result.currentPeriod).trim()}">${label}</th>`).join("")}<th>Total</th></tr>`;
  const body = rows.map(([label, values]) => {
    const cells = values.map((value, index) => {
      if (value === "" || value === null) return `<td class="calc${currentClass(index, result.currentPeriod)}"></td>`;
      return `<td class="calc${currentClass(index, result.currentPeriod)}">${formatNumber(value, 0)}</td>`;
    }).join("");
    const total = label === "Estimated" ? formatNumber(result.estTotal, 0) : label === "Actual" ? formatNumber(result.actTotal, 0) : "";
    return `<tr class="total"><td class="freeze freeze-name">${label}</td>${cells}<td class="calc">${total}</td></tr>`;
  }).join("");
  document.getElementById("totals-grid").innerHTML = `<thead>${head}</thead><tbody>${body}</tbody>`;
}

function drawChart(canvasId, labels, estSeries, actSeries, currentPeriod) {
  const canvas = document.getElementById(canvasId);
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth || 640;
  const height = 348;
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  const ctx = canvas.getContext("2d");
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const pad = { top: 22, right: 22, bottom: 58, left: 78 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const values = [...estSeries, ...actSeries.filter((value) => value != null)];
  const max = Math.max(1, ...values);
  const xFor = (index) => pad.left + (labels.length <= 1 ? plotW / 2 : (index / (labels.length - 1)) * plotW);
  const yFor = (value) => pad.top + plotH - (value / max) * plotH;

  if (currentPeriod >= 0) {
    const x = xFor(currentPeriod);
    ctx.fillStyle = "#eff6ff";
    ctx.fillRect(x - 8, pad.top, 16, plotH);
  }

  ctx.strokeStyle = "#e2e8f0";
  ctx.fillStyle = "#64748b";
  ctx.font = "11px Inter, sans-serif";
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i += 1) {
    const value = (max / 4) * i;
    const y = yFor(value);
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(width - pad.right, y);
    ctx.stroke();
    ctx.textAlign = "right";
    ctx.fillText(formatNumber(value, 0), pad.left - 8, y + 4);
  }

  ctx.save();
  ctx.translate(16, pad.top + plotH / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textAlign = "center";
  ctx.fillStyle = "#475569";
  ctx.font = "12px Inter, sans-serif";
  ctx.fillText("Trade hours", 0, 0);
  ctx.restore();

  ctx.fillStyle = "#64748b";
  ctx.font = "11px Inter, sans-serif";
  const labelStep = Math.max(1, Math.ceil(labels.length / Math.max(6, Math.floor(plotW / 22))));
  labels.forEach((label, index) => {
    if (index % labelStep !== 0) return;
    const x = xFor(index);
    ctx.save();
    ctx.translate(x, pad.top + plotH + 12);
    ctx.rotate(-Math.PI / 3.4);
    ctx.textAlign = "right";
    ctx.fillText(String(label), 0, 0);
    ctx.restore();
  });

  function stroke(series, color) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    let started = false;
    series.forEach((value, index) => {
      if (value == null) {
        started = false;
        return;
      }
      const x = xFor(index);
      const y = yFor(value);
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
    });
    ctx.stroke();
  }

  stroke(estSeries, "#2563eb");
  stroke(actSeries, "#64748b");

  ctx.textAlign = "left";
  ctx.font = "11px Inter, sans-serif";
  ctx.fillStyle = "#2563eb";
  ctx.fillRect(pad.left, 6, 10, 10);
  ctx.fillStyle = "#1e293b";
  ctx.fillText("Estimated", pad.left + 14, 15);
  ctx.fillStyle = "#64748b";
  ctx.fillRect(pad.left + 88, 6, 10, 10);
  ctx.fillStyle = "#1e293b";
  ctx.fillText("Actual", pad.left + 102, 15);
}

function renderCharts(result) {
  const labels = periodLabels();
  drawChart("chart-period", labels, result.estByPeriod, result.actByPeriod.map((value, index) => (
    index <= result.lastActualPeriod ? value : null
  )), result.currentPeriod);
  drawChart("chart-cumulative", labels, result.estCum, result.actCum, result.currentPeriod);
}

function updateCalculatedCells(result) {
  const rows = document.querySelectorAll("#trade-grid tbody tr.est");
  rows.forEach((estRow, tradeIndex) => {
    const actRow = estRow.nextElementSibling;
    const est = result.estimates[tradeIndex] || [];
    const estCells = estRow.querySelectorAll("td.calc");
    est.forEach((value, index) => {
      if (estCells[index]) estCells[index].textContent = value ? formatNumber(value, 0) : "";
    });
    const estTotal = est.reduce((sum, value) => sum + value, 0);
    const actTotal = state.trades[tradeIndex].actual.slice(0, result.periods).reduce((sum, value) => sum + num(value), 0);
    const sf = num(state.project.sf);
    estRow.querySelector("[data-total='est']").textContent = formatNumber(estTotal, 0);
    estRow.querySelector("[data-unit='est']").textContent = sf ? formatNumber(estTotal / sf, 3) : "";
    actRow.querySelector("[data-total='act']").textContent = actTotal ? formatNumber(actTotal, 0) : "";
    actRow.querySelector("[data-unit='act']").textContent = sf && actTotal ? formatNumber(actTotal / sf, 3) : "";
  });
}

function scrollWrapToCurrentPeriod(wrap) {
  if (!wrap) return;
  wrap.scrollLeft = 0;
  const currentPeriod = currentPeriodIndex();
  if (currentPeriod < 0) return;

  const table = wrap.querySelector("table");
  const header = table?.querySelector("thead th.current");
  const firstPeriod = [...(table?.querySelectorAll("thead th") || [])].find((th) => !th.classList.contains("freeze"));
  if (!header || !firstPeriod) return;

  const frozen = firstPeriod.offsetLeft;
  const viewLeft = wrap.scrollLeft + frozen;
  const viewRight = wrap.scrollLeft + wrap.clientWidth;
  const headerLeft = header.offsetLeft;
  const headerRight = headerLeft + header.offsetWidth;
  if (headerLeft >= viewLeft - 1 && headerRight <= viewRight + 1) return;

  wrap.scrollLeft = Math.max(0, headerLeft - frozen);
}

function scrollTablesToCurrentPeriod() {
  scrollWrapToCurrentPeriod(document.querySelector(".schedule-wrap"));
  scrollWrapToCurrentPeriod(document.querySelector(".totals-wrap"));
}

function refresh({ rebuildGrid = false } = {}) {
  const result = compute();
  renderOverview();
  renderMetrics(result);
  if (rebuildGrid) renderGrid(result);
  else updateCalculatedCells(result);
  renderTotals(result);
  renderCharts(result);
  updateSaveState();
}

function escapeAttr(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;");
}

function currentProjectFile() {
  return {
    version: 1,
    project: clone(state.project),
    trades: state.trades.map((trade) => ({
      name: trade.name,
      code: trade.code,
      tradeDays: trade.tradeDays === "" ? "" : num(trade.tradeDays),
      start: trade.start === "" ? "" : num(trade.start),
      duration: trade.duration === "" ? "" : num(trade.duration),
      actual: trade.actual,
    })),
  };
}

function snapshot() {
  return JSON.stringify(currentProjectFile());
}

function pushHistory() {
  if (applyingHistory) return;
  history.past.push(snapshot());
  if (history.past.length > 60) history.past.shift();
  history.future = [];
  history.armed = false;
}

function armHistory() {
  history.armed = true;
}

function restoreSnapshot(raw) {
  applyingHistory = true;
  loadProject(JSON.parse(raw), { keepHistory: true, markClean: false });
  applyingHistory = false;
  setDirty(true);
}

function undo() {
  if (!history.past.length) return;
  history.future.push(snapshot());
  restoreSnapshot(history.past.pop());
  armHistory();
}

function redo() {
  if (!history.future.length) return;
  history.past.push(snapshot());
  restoreSnapshot(history.future.pop());
  armHistory();
}

function setDirty(value) {
  dirty = value;
  updateSaveState();
}

function updateSaveState() {
  const el = document.getElementById("save-state");
  if (viewingSample) {
    el.hidden = true;
    el.textContent = "";
    el.classList.remove("dirty");
    updateNewButton();
    return;
  }
  el.hidden = false;
  el.textContent = dirty ? "Unsaved changes" : "Saved";
  el.classList.toggle("dirty", dirty);
  updateNewButton();
}

function tradeHasWork(trade) {
  if (String(trade?.name || "").trim()) return true;
  if (trade?.tradeDays !== "" && trade?.tradeDays != null) return true;
  if (trade?.start !== "" && trade?.start != null) return true;
  if (trade?.duration !== "" && trade?.duration != null) return true;
  if (String(trade?.code || "MED").toUpperCase() !== "MED") return true;
  return (trade?.actual || []).some((value) => value !== null && value !== "" && value !== undefined);
}

function projectFileHasWork(file) {
  const project = file?.project || {};
  const blank = blankProject();
  if (String(project.name || "").trim()) return true;
  if (num(project.sf)) return true;
  if (Math.min(MAX_PERIODS, Math.max(1, Math.round(num(project.duration) || 1))) !== blank.duration) return true;
  if ((String(project.unit || "MONTHS").toUpperCase() === "WEEKS" ? "WEEKS" : "MONTHS") !== blank.unit) return true;
  if ((project.startDate || "") !== blank.startDate) return true;
  const trades = file?.trades || [];
  if (trades.length !== 6) return true;
  return trades.some(tradeHasWork);
}

function currentHasWork() {
  if (viewingSample) return Boolean(currentSession?.projectFile && projectFileHasWork(currentSession.projectFile));
  return projectFileHasWork(currentProjectFile());
}

function updateNewButton() {
  document.getElementById("btn-new").textContent = currentHasWork() ? "Current" : "New";
}

function stashCurrentSession() {
  readProjectForm();
  currentSession = {
    projectFile: currentProjectFile(),
    dirty,
    projectFileHandle,
  };
}

function startNewProject() {
  viewingSample = false;
  projectFileHandle = null;
  loadProject({ project: blankProject(), trades: Array.from({ length: 6 }, blankTrade) });
  currentSession = {
    projectFile: currentProjectFile(),
    dirty: false,
    projectFileHandle: null,
  };
  updateNewButton();
}

function restoreCurrentSession() {
  if (!currentSession?.projectFile) {
    startNewProject();
    return;
  }
  viewingSample = false;
  projectFileHandle = currentSession.projectFileHandle;
  loadProject(currentSession.projectFile, { markClean: !currentSession.dirty });
  setDirty(currentSession.dirty);
  updateNewButton();
}

function leaveSampleMode() {
  viewingSample = false;
  currentSession = null;
  updateNewButton();
  updateSaveState();
}

function loadProject(project, { keepHistory = false, markClean = true } = {}) {
  state.project = {
    name: project.project?.name || "",
    sf: num(project.project?.sf),
    duration: Math.min(MAX_PERIODS, Math.max(1, Math.round(num(project.project?.duration) || 1))),
    unit: String(project.project?.unit || "MONTHS").toUpperCase() === "WEEKS" ? "WEEKS" : "MONTHS",
    startDate: project.project?.startDate || "",
  };
  state.trades = (project.trades || []).map((trade) => {
    const actual = Array(MAX_PERIODS).fill(null);
    (trade.actual || []).forEach((value, index) => {
      if (index < MAX_PERIODS && value !== null && value !== "") actual[index] = num(value);
    });
    return {
      name: trade.name || "",
      code: CODES.includes(String(trade.code || "").toUpperCase()) ? String(trade.code).toUpperCase() : "MED",
      tradeDays: trade.tradeDays ?? "",
      start: trade.start ?? "",
      duration: trade.duration ?? "",
      actual,
    };
  });
  if (!state.trades.length) state.trades = Array.from({ length: 6 }, blankTrade);
  if (!keepHistory) {
    history.past = [];
    history.future = [];
  }
  armHistory();
  writeProjectForm();
  refresh({ rebuildGrid: true });
  if (!keepHistory) scrollTablesToCurrentPeriod();
  if (markClean) setDirty(false);
}

function download(filename, blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function safeName() {
  return (state.project.name || "trade-hour-project").replace(/[^\w.-]+/g, "-");
}

function canUseProjectFiles() {
  return Boolean(window.isSecureContext && window.showSaveFilePicker && window.showOpenFilePicker);
}

function projectJson() {
  return JSON.stringify(currentProjectFile(), null, 2);
}

async function ensureWritePermission(handle) {
  const options = { mode: "readwrite" };
  if (typeof handle.queryPermission === "function" && (await handle.queryPermission(options)) === "granted") {
    return true;
  }
  if (typeof handle.requestPermission === "function") {
    return (await handle.requestPermission(options)) === "granted";
  }
  return true;
}

async function writeProjectHandle(handle, contents) {
  if (!(await ensureWritePermission(handle))) {
    throw new Error("Write permission was not granted.");
  }
  const writable = await handle.createWritable();
  await writable.write(contents);
  await writable.close();
}

async function saveProject() {
  readProjectForm();
  const contents = projectJson();
  const filename = `${safeName()}.json`;

  if (canUseProjectFiles()) {
    try {
      if (!projectFileHandle) {
        projectFileHandle = await window.showSaveFilePicker({
          suggestedName: filename,
          types: PROJECT_FILE_TYPES,
        });
      }
      await writeProjectHandle(projectFileHandle, contents);
      setDirty(false);
      return;
    } catch (error) {
      if (error?.name === "AbortError") return;
      projectFileHandle = null;
      alert("The project file could not be saved. Try Save project again.");
      return;
    }
  }

  download(filename, new Blob([contents], { type: "application/json" }));
  setDirty(false);
}

async function openProjectFile() {
  if (canUseProjectFiles()) {
    try {
      const [handle] = await window.showOpenFilePicker({
        multiple: false,
        mode: "readwrite",
        types: PROJECT_FILE_TYPES,
      });
      const file = await handle.getFile();
      loadProject(JSON.parse(await file.text()));
      projectFileHandle = handle;
      leaveSampleMode();
    } catch (error) {
      if (error?.name === "AbortError") return;
      alert("That file could not be opened as a trade hour project.");
    }
    return;
  }
  document.getElementById("file-open").click();
}

function xmlEscape(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function excelCell(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return `<Cell><Data ss:Type="Number">${value}</Data></Cell>`;
  }
  return `<Cell><Data ss:Type="String">${xmlEscape(value)}</Data></Cell>`;
}

function exportExcel() {
  readProjectForm();
  const result = compute();
  const labels = periodLabels();
  const rows = [];
  rows.push(["Trade Hour Tracking", state.project.name]);
  rows.push(["Project SF", state.project.sf, "Duration", state.project.duration, state.project.unit, "Start", state.project.startDate]);
  rows.push(["Estimated", result.estTotal, "Actual", result.actTotal, "Variance", result.variance, "Variance %", result.variancePct ?? ""]);
  rows.push([]);
  rows.push(["Trade", "Code", "Trade hours", "Start", "Time", "Row", ...labels, "Total"]);

  state.trades.forEach((trade, index) => {
    const est = result.estimates[index];
    const act = trade.actual.slice(0, result.periods).map((value) => (value == null ? "" : value));
    rows.push([trade.name, trade.code, trade.tradeDays, trade.start, trade.duration, "EST", ...est.map((value) => Math.round(value)), Math.round(est.reduce((sum, value) => sum + value, 0))]);
    rows.push(["", "", "", "", "", "ACT", ...act, act.reduce((sum, value) => sum + num(value), 0)]);
  });

  rows.push([]);
  rows.push(["Estimated", "", "", "", "", "", ...result.estByPeriod.map((value) => Math.round(value)), Math.round(result.estTotal)]);
  rows.push(["Actual", "", "", "", "", "", ...result.actByPeriod, Math.round(result.actTotal)]);

  const xmlRows = rows.map((row) => `<Row>${row.map(excelCell).join("")}</Row>`).join("");
  const xml = `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
  <Worksheet ss:Name="Trade Hours"><Table>${xmlRows}</Table></Worksheet>
</Workbook>`;
  download(`${safeName()}.xls`, new Blob([xml], { type: "application/vnd.ms-excel" }));
}

function openPanel() {
  document.getElementById("side-title").textContent = "Work codes";
  document.getElementById("side-panel").hidden = false;
  document.getElementById("panel-backdrop").hidden = false;
}

function closePanel() {
  document.getElementById("side-panel").hidden = true;
  document.getElementById("panel-backdrop").hidden = true;
}

function noteEdit() {
  if (history.armed) pushHistory();
  setDirty(true);
}

function bind() {
  document.getElementById("project-form").addEventListener("focusin", () => {
    if (history.armed) pushHistory();
  });
  document.getElementById("project-form").addEventListener("input", () => {
    const previousPeriods = periodCount();
    const previousUnit = state.project.unit;
    const previousStart = state.project.startDate;
    readProjectForm();
    setDirty(true);
    refresh({
      rebuildGrid: periodCount() !== previousPeriods
        || state.project.unit !== previousUnit
        || state.project.startDate !== previousStart,
    });
  });
  document.getElementById("project-form").addEventListener("focusout", armHistory);

  document.getElementById("trade-grid").addEventListener("focusin", (event) => {
    if (event.target.matches("input, select") && history.armed) pushHistory();
  });
  document.getElementById("trade-grid").addEventListener("input", (event) => {
    const target = event.target;
    const tradeIndex = Number(target.dataset.trade);
    if (!Number.isInteger(tradeIndex)) return;
    const trade = state.trades[tradeIndex];
    const field = target.dataset.field;
    if (field === "actual") {
      trade.actual[Number(target.dataset.period)] = target.value === "" ? null : num(target.value);
    } else if (field === "name" || field === "code") {
      trade[field] = field === "code" ? target.value.toUpperCase() : target.value;
    } else {
      trade[field] = target.value;
    }
    setDirty(true);
    refresh();
  });
  document.getElementById("trade-grid").addEventListener("focusout", armHistory);

  document.getElementById("trade-grid").addEventListener("click", (event) => {
    const button = event.target.closest("[data-remove]");
    if (!button) return;
    pushHistory();
    state.trades.splice(Number(button.dataset.remove), 1);
    if (!state.trades.length) state.trades.push(blankTrade());
    setDirty(true);
    armHistory();
    refresh({ rebuildGrid: true });
  });

  document.getElementById("btn-add-trade").addEventListener("click", () => {
    pushHistory();
    state.trades.push(blankTrade());
    setDirty(true);
    armHistory();
    refresh({ rebuildGrid: true });
    const wrap = document.querySelector(".schedule-wrap");
    const lastTrade = [...document.querySelectorAll("#trade-grid tbody tr.est")].at(-1);
    if (wrap) wrap.scrollTop = wrap.scrollHeight;
    lastTrade?.scrollIntoView({ block: "nearest", inline: "nearest" });
    lastTrade?.querySelector('input[data-field="name"]')?.focus();
  });

  document.getElementById("btn-new").addEventListener("click", () => {
    if (viewingSample) {
      if (currentHasWork()) restoreCurrentSession();
      else startNewProject();
      return;
    }
    if (currentHasWork()) return;
    startNewProject();
  });
  document.getElementById("btn-sample").addEventListener("click", () => {
    if (!viewingSample) stashCurrentSession();
    viewingSample = true;
    projectFileHandle = null;
    loadProject(window.SAMPLE_PROJECT);
    updateNewButton();
  });
  document.getElementById("btn-save").addEventListener("click", () => {
    saveProject();
  });
  document.getElementById("btn-export").addEventListener("click", exportExcel);
  document.getElementById("btn-codes-inline").addEventListener("click", () => openPanel());
  document.getElementById("btn-close-panel").addEventListener("click", closePanel);
  document.getElementById("panel-backdrop").addEventListener("click", closePanel);

  document.getElementById("btn-open").addEventListener("click", () => {
    openProjectFile();
  });
  document.getElementById("file-open").addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      loadProject(JSON.parse(await file.text()));
      projectFileHandle = null;
      leaveSampleMode();
    } catch (error) {
      alert("That file could not be opened as a trade hour project.");
    }
    event.target.value = "";
  });

  window.addEventListener("keydown", (event) => {
    const key = event.key.toLowerCase();
    if (!(event.metaKey || event.ctrlKey)) return;
    if (key === "z" && event.shiftKey) {
      event.preventDefault();
      redo();
    } else if (key === "z") {
      event.preventDefault();
      undo();
    } else if (key === "y") {
      event.preventDefault();
      redo();
    }
  });

  window.addEventListener("beforeunload", (event) => {
    if (!dirty) return;
    event.preventDefault();
    event.returnValue = "";
  });

  window.addEventListener("resize", () => refresh());
}

bind();
loadProject({ project: blankProject(), trades: Array.from({ length: 6 }, blankTrade) });
updateNewButton();
