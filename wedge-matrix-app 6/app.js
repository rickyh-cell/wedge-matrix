// Wedge Matrix PWA v7
// Adds: confidence indicator + logs/avg proximity per shot shown on recommendation cards.
// Ranking uses distance fit + historical proximity (feedback loop).

const baselineTemp = 20;
const tempCoeff = 0.0018;

// How much historical proximity influences ranking (meters). Higher = app favors your best-performing shots more.
const WEIGHT_PROX = 0.35;

const wedges = [
  { name: "PW", loft: 46, half: { carry: 80, roll: 6 }, three: { carry: 105, roll: 6 }, full: { carry: 120, roll: 6 } },
  { name: "GW", loft: 50, half: { carry: 72, roll: 6 }, three: { carry: 95, roll: 6 }, full: { carry: 110, roll: 6 } },
  { name: "SW", loft: 54, half: { carry: 65, roll: 6 }, three: { carry: 88, roll: 6 }, full: { carry: 100, roll: 6 } },
  { name: "LW", loft: 60, half: { carry: 55, roll: 5 }, three: { carry: 75, roll: 5 }, full: { carry: 90, roll: 5 } }
];

const swings = [
  { key: "half", label: "½" },
  { key: "three", label: "¾" },
  { key: "full", label: "Full" }
];

const STORAGE_STATE = "wedge-matrix-state-v1";
const STORAGE_LOGS  = "wedge-matrix-logs-v2";

let logs = loadLogs();
let selectedShot = null;

// DOM
const tempSlider = document.getElementById("tempSlider");
const tempValue  = document.getElementById("tempValue");
const lieSelect  = document.getElementById("lieSelect");
const conditionsNote = document.getElementById("conditionsNote");

const targetInput = document.getElementById("targetInput");
const findBtn     = document.getElementById("findBtn");
const targetCards = document.getElementById("targetCards");

const matrixTable = document.getElementById("matrixTable");

const logPanel    = document.getElementById("logPanel");
const logTitle    = document.getElementById("logTitle");
const logMeta     = document.getElementById("logMeta");
const proxInput   = document.getElementById("proxInput");
const outcomeSelect = document.getElementById("outcomeSelect");
const notesInput  = document.getElementById("notesInput");
const saveLogBtn  = document.getElementById("saveLogBtn");
const cancelLogBtn= document.getElementById("cancelLogBtn");

const statCount   = document.getElementById("statCount");
const statAvgProx = document.getElementById("statAvgProx");
const statBest    = document.getElementById("statBest");
const statsTable  = document.getElementById("statsTable");
const clearLogsBtn= document.getElementById("clearLogsBtn");


// Load saved wedge distances if present
loadState();

function roundHalf(x){ return Math.round(x * 2) / 2; }

function lieMultiplier(){
  const lie = parseFloat(lieSelect.value);
  return 1 + lie;
}

function adjustedCarry(baseCarry){
  const tempDelta = Number(tempSlider.value) - baselineTemp;
  const tempAdj = baseCarry * (tempDelta * tempCoeff);
  return (baseCarry + tempAdj) * lieMultiplier();
}

function getShotKey(wedgeIndex, swingKey){
  return `${wedgeIndex}:${swingKey}`;
}

function shotLogs(wedgeIndex, swingKey){
  const key = getShotKey(wedgeIndex, swingKey);
  return logs.filter(l => l.shotKey === key);
}

function avgProximityForShot(wedgeIndex, swingKey){
  const list = shotLogs(wedgeIndex, swingKey).map(l => l.proximity).filter(v => Number.isFinite(v));
  if(!list.length) return null;
  return list.reduce((a,b)=>a+b,0) / list.length;
}

function globalAvgProximity(){
  const prox = logs.map(l => l.proximity).filter(v => Number.isFinite(v));
  if(!prox.length) return 0;
  return prox.reduce((a,b)=>a+b,0) / prox.length;
}

function distanceBandBenchmark(targetMeters){
  // Scratch baseline proximity benchmarks (converted to meters).
  // Sources:
  // - 0–50 yards: avg proximity ~ 11 ft (scratch short-game)  → 3.35m
  // - 50–75 yards: 19'6" → 5.94m
  // - 75–100 yards: 22'3" → 6.78m
  // - 100–125 yards: 26'7" → 8.10m
  // - 125–150 yards: 34'5" → 10.49m
  //
  // These are used as a strokes-gained style proxy: your avg proximity vs scratch baseline for that distance band.
  const t = Number(targetMeters);
  if(!Number.isFinite(t)) return 7.0;

  // Yard → meter boundaries (approx):
  // 50y=45.72m, 75y=68.58m, 100y=91.44m, 125y=114.30m, 150y=137.16m
  if(t <= 45.72) return 3.35;  // 0–50y
  if(t <= 68.58) return 5.94;  // 50–75y
  if(t <= 91.44) return 6.78;  // 75–100y
  if(t <= 114.30) return 8.10; // 100–125y
  if(t <= 137.16) return 10.49;// 125–150y

  // For anything longer (rare for wedge matrix), extend gently
  return 11.50;
}

function confidenceFromPerformance(avgProx, targetMeters){
  // Performance-based confidence, derived from proximity relative to benchmark for that target band.
  // High: <= 90% of benchmark (you’re beating the benchmark)
  // Medium: <= 115% of benchmark
  // Low: > 115% of benchmark
  if(avgProx === null || !Number.isFinite(avgProx)) return "—";
  const bench = distanceBandBenchmark(targetMeters);
  if(avgProx <= bench * 0.90) return "High";
  if(avgProx <= bench * 1.15) return "Medium";
  return "Low";
}

function performanceVsBenchmark(avgProx, targetMeters){
  // Returns a readable comparison e.g. "6.1m vs 6.5m"
  if(avgProx === null || !Number.isFinite(avgProx)) return "—";
  const bench = distanceBandBenchmark(targetMeters);
  return `${avgProx.toFixed(1)}m vs ${bench.toFixed(1)}m`;
}

function dataReliabilityLabel(n){
  // Separate from confidence: how much data backs the rating
  if(n >= 10) return "Strong";
  if(n >= 5)  return "Good";
  if(n >= 1)  return "Light";
  return "—";
}

}

function updateConditionsUI(){
  tempValue.textContent = tempSlider.value;
  const lieLabel = lieSelect.options[lieSelect.selectedIndex].text;
  conditionsNote.textContent = `${lieLabel}`;
}


function editCell(wedgeIndex, swingKey){
  const w = wedges[wedgeIndex];
  const currentCarry = w[swingKey].carry;
  const currentRoll  = w[swingKey].roll;

  const carryStr = prompt(`${w.name} ${w.loft}° — ${swings.find(s=>s.key===swingKey).label} swing\nEnter CARRY (m):`, String(currentCarry));
  if(carryStr === null) return;

  const rollStr = prompt(`${w.name} ${w.loft}° — ${swings.find(s=>s.key===swingKey).label} swing\nEnter ROLLOUT (m):`, String(currentRoll));
  if(rollStr === null) return;

  const carry = Number(carryStr);
  const roll  = Number(rollStr);

  if(!Number.isFinite(carry) || !Number.isFinite(roll)){
    alert("Please enter valid numbers.");
    return;
  }

  w[swingKey].carry = carry;
  w[swingKey].roll  = roll;
  saveState();
  renderMatrix();

  // If there is an active target, refresh the recommendation cards to reflect updated numbers.
  if(Number.isFinite(Number(targetInput.value))){
    calculateBest();
  }
}

function renderMatrix(){
  matrixTable.innerHTML = "";

  const head = document.createElement("tr");
  head.innerHTML = "<th>Swing</th>" + wedges.map(w => `<th>${w.name} ${w.loft}°</th>`).join("");
  matrixTable.appendChild(head);

  swings.forEach(s => {
    const row = document.createElement("tr");
    row.innerHTML = `<td><strong>${s.label}</strong></td>`;

    wedges.forEach((w, wIndex) => {
      const baseCarry = Number(w[s.key].carry);
      const roll = Number(w[s.key].roll);

      const baseTotal = baseCarry + roll;

      const adjCarry = roundHalf(adjustedCarry(baseCarry));
      const adjTotal = roundHalf(adjCarry + roll);

      const td = document.createElement("td");
      td.innerHTML = `
        <div class="base">${baseCarry.toFixed(1)} / ${baseTotal.toFixed(1)}</div>
        <div class="adj">Adj: ${adjCarry.toFixed(1)} / ${adjTotal.toFixed(1)}</div>
      `;

      if(selectedShot && selectedShot.wedgeIndex === wIndex && selectedShot.swingKey === s.key){
        td.classList.add("highlight");
      }

      // Tap to edit base numbers (carry + rollout)
      td.addEventListener("click", () => editCell(wIndex, s.key));

      row.appendChild(td);
    });

    matrixTable.appendChild(row);
  });
}


function renderRecommendationCards(options, target){
  targetCards.innerHTML = "";

  options.forEach((o, idx) => {
    const card = document.createElement("div");
    card.className = "card" + (idx === 0 ? " best" : "");

    const diffSign = o.total - target;
    const diffText = `${Math.abs(diffSign).toFixed(1)}m ${diffSign >= 0 ? "long" : "short"}`;

    const n = o.logsCount;
    const conf = confidenceFromPerformance(o.avgProx, target);
    const avgText = (o.avgProx === null) ? "—" : `${o.avgProx.toFixed(1)}m`;
    const bench = distanceBandBenchmark(target);
    const rel = dataReliabilityLabel(n);

    card.innerHTML = `
      <div class="top">
        <div class="club">${wedges[o.wedgeIndex].name} ${wedges[o.wedgeIndex].loft}°</div>
        <div class="pill">${swings.find(s=>s.key===o.swingKey).label} swing</div>
      </div>
      <div class="card-meta">
        <span><strong>Confidence:</strong> ${conf}</span>
        <span><strong>Avg:</strong> ${avgText} <span class="muted">vs</span> ${bench.toFixed(1)}m</span>
        <span><strong>Data:</strong> ${n} • ${rel}</span>
      </div>
      <div class="metrics">
        <div class="metric">
          <div class="label">Total</div>
          <div class="value">${o.total.toFixed(1)}</div>
        </div>
      </div>
      <div class="footer">
        <span>${idx===0 ? "Best match" : "Alternative"}</span>
        <span class="badge">${diffText}</span>

      </div>
    `;

    card.addEventListener("click", () => {
      selectedShot = o;
      renderMatrix();
      openLogPanel(o);
    });

    targetCards.appendChild(card);
  });
}

function calculateBest(){
  const target = Number(targetInput.value);
  if(!Number.isFinite(target) || target <= 0){
    targetCards.innerHTML = "";
    targetCards.textContent = "Enter a valid target distance.";
    return;
  }

  const globalAvg = globalAvgProximity();

  const options = [];
  wedges.forEach((w, wIndex) => {
    swings.forEach(s => {
      const baseCarry = w[s.key].carry;
      const roll = w[s.key].roll;

      const carry = roundHalf(adjustedCarry(baseCarry));
      const total = roundHalf(carry + roll);
      const diff = Math.abs(total - target);

      const avgProx = avgProximityForShot(wIndex, s.key);
      const count = shotLogs(wIndex, s.key).length;

      // If no shot-specific history yet, fall back to global average (or 0 if no logs)
      const proxForScore = (avgProx === null ? globalAvg : avgProx);
      const score = diff + (proxForScore * WEIGHT_PROX);

      options.push({
        wedgeIndex: wIndex,
        swingKey: s.key,
        target,
        carry,
        total,
        diff,
        score,
        avgProx,
        logsCount: count
      });
    });
  });

  options.sort((a,b)=>a.score-b.score);
  renderRecommendationCards(options.slice(0,3), target);
}

function openLogPanel(shot){
  logPanel.style.display = "block";
  proxInput.value = "";
  outcomeSelect.value = "";
  notesInput.value = "";

  const w = wedges[shot.wedgeIndex];
  const sLabel = swings.find(s=>s.key===shot.swingKey).label;
  logTitle.textContent = `${w.name} ${w.loft}° — ${sLabel} swing`;

  const lieLabel = lieSelect.options[lieSelect.selectedIndex].text;
  logMeta.textContent = `Target ${shot.target.toFixed(1)}m • Expected total ${shot.total.toFixed(1)}m • ${tempSlider.value}°C • ${lieLabel}`;

  logPanel.scrollIntoView({behavior:"smooth", block:"start"});
}

function closeLogPanel(){
  logPanel.style.display = "none";
}

function saveLog(){
  if(!selectedShot){
    alert("Select a shot first.");
    return;
  }
  const proximity = Number(proxInput.value);
  if(!Number.isFinite(proximity) || proximity < 0){
    alert("Please enter a valid proximity (meters).");
    return;
  }

  const entry = {
    id: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2)),
    ts: new Date().toISOString(),
    shotKey: getShotKey(selectedShot.wedgeIndex, selectedShot.swingKey),
    wedgeIndex: selectedShot.wedgeIndex,
    swingKey: selectedShot.swingKey,
    target: selectedShot.target,
    expectedCarry: selectedShot.carry,
    expectedTotal: selectedShot.total,
    conditions: {
      tempC: Number(tempSlider.value),
      lie: lieSelect.options[lieSelect.selectedIndex].text,
      lieFactor: Number(lieSelect.value)
    },
    proximity,
    outcome: outcomeSelect.value || "",
    notes: notesInput.value || ""
  };

  logs.unshift(entry);
  logs = logs.slice(0, 200);
  persistLogs();

  renderStats();
  calculateBest();
  closeLogPanel();
}

function renderStats(){
  statCount.textContent = String(logs.length);

  const prox = logs.map(l => l.proximity).filter(v => Number.isFinite(v));
  if(prox.length){
    const avg = prox.reduce((a,b)=>a+b,0) / prox.length;
    statAvgProx.textContent = `${avg.toFixed(1)}m`;
  } else {
    statAvgProx.textContent = "—";
  }

  const rows = [];
  wedges.forEach((w, wIndex) => {
    swings.forEach(s => {
      const n = shotLogs(wIndex, s.key).length;
      const avg = avgProximityForShot(wIndex, s.key);
      rows.push({
        club: `${w.name} ${w.loft}°`,
        swing: s.label,
        n,
        avg
      });
    });
  });

  const best = rows
    .filter(r => r.n >= 3 && r.avg !== null)
    .sort((a,b)=>a.avg-b.avg)[0];

  statBest.textContent = best ? `${best.club} ${best.swing}` : "—";

  statsTable.innerHTML = "";
  const head = document.createElement("tr");
  head.innerHTML = "<th>Club</th><th>Swing</th><th>Logs</th><th>Avg prox</th><th>Data</th>";
  statsTable.appendChild(head);

  rows.forEach(r => {
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${r.club}</td>
      <td>${r.swing}</td>
      <td>${r.n}</td>
      <td>${r.avg === null ? "—" : r.avg.toFixed(1) + "m"}</td>
      <td>${dataReliabilityLabel(r.n)}</td>
    `;
    statsTable.appendChild(tr);
  });
}

function clearLogs(){
  if(!confirm("Clear all shot logs?")) return;
  logs = [];
  persistLogs();
  renderStats();
  calculateBest();
}

function persistLogs(){
  try{ localStorage.setItem(STORAGE_LOGS, JSON.stringify(logs)); }catch(e){}
}

function loadLogs(){
  try{
    const raw = localStorage.getItem(STORAGE_LOGS);
    if(!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  }catch(e){ return []; }
}

// Save/load wedge distances (optional for later editing UI)
function loadState(){
  try{
    const raw = localStorage.getItem(STORAGE_STATE);
    if(!raw) return;
    const parsed = JSON.parse(raw);
    if(parsed && parsed.wedges){
      for(let i=0;i<wedges.length;i++){
        const src = parsed.wedges[i];
        if(!src) continue;
        wedges[i].half = src.half || wedges[i].half;
        wedges[i].three= src.three|| wedges[i].three;
        wedges[i].full = src.full || wedges[i].full;
      }
    }
  }catch(e){}
}


function saveState(){
  try{
    localStorage.setItem(STORAGE_STATE, JSON.stringify({wedges}));
  }catch(e){}
}



// Events
[tempSlider, lieSelect].forEach(el => {
  el.addEventListener("input", () => {
    updateConditionsUI();
    renderMatrix();
  });
  el.addEventListener("change", () => {
    updateConditionsUI();
    renderMatrix();
  });
});

findBtn.addEventListener("click", calculateBest);
targetInput.addEventListener("keydown", (e)=>{ if(e.key==="Enter") calculateBest(); });

saveLogBtn.addEventListener("click", saveLog);
cancelLogBtn.addEventListener("click", closeLogPanel);
clearLogsBtn.addEventListener("click", clearLogs);

// Init
updateConditionsUI();
renderMatrix();
renderStats();
