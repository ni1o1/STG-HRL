/* Hex Grid EV Dispatching Dashboard */

const FONT_UI = 'Arial, "PingFang SC", "Microsoft YaHei", sans-serif';

const STATE_COLORS = [
  "#94a3b8", // 0 Idle
  "#1f4e79", // 1 Pickup
  "#1b6e3a", // 2 Serving
  "#6d28d9", // 3 Cruising
  "#b45309", // 4 ToCharge
  "#b91c1c", // 5 Queuing
  "#0e7490", // 6 Charging
];

const ZONE_FILL = {
  A: "#f2f7fc",
  B: "#fdf8ee",
  M: "#f8f8f8",
  D: "#f3ecff",
};

const ZONE_TEXT = {
  A: "#1f4e79",
  B: "#92400e",
  M: "#555555",
  D: "#6d28d9",
};

const ZONE_CN_SHORT = { A: "Home", B: "CBD", M: "Link", D: "Hub" };
const ZONE_CN_FULL = { A: "Residential", B: "Central business district", M: "Connecting corridor", D: "Transport hub" };
const ZONE_STROKE = { A: "#b9d5ee", B: "#ebd19a", M: "#dcdedf", D: "#d8c4f8" };

const currentDataset = "shenzhen";
const fleetTabs = document.getElementById("fleetTabs");
const defaultFleet = 10000;
const fleetSizes = [2000,4000,5000,6000,8000,10000,12000,14000,15000,16000,18000,20000];
const fleetLabel = n => n.toLocaleString("en-US");
for (const n of fleetSizes) {
  const tab=document.createElement("button");
  tab.type="button";
  tab.id="fleet-"+n;
  tab.dataset.fleet=String(n);
  tab.textContent=fleetLabel(n);
  tab.setAttribute("role","tab");
  tab.setAttribute("aria-controls","fleetPanel");
  fleetTabs.append(tab);
}

function revealFleetTab(tab) {
  const bar=fleetTabs.getBoundingClientRect();
  const box=tab.getBoundingClientRect();
  if (box.left<bar.left+2 || box.right>bar.right-2) {
    fleetTabs.scrollLeft+=(box.left+box.right-bar.left-bar.right)/2;
  }
}

function selectFleetTab(n) {
  const active=document.getElementById("fleet-"+n);
  for (const tab of fleetTabs.children) {
    tab.setAttribute("aria-selected",String(tab===active));
    tab.tabIndex=tab===active ? 0 : -1;
  }
  document.getElementById("fleetPanel").setAttribute("aria-labelledby",active.id);
  revealFleetTab(active);
}

function initFleetTabs() {
  selectFleetTab(defaultFleet);
  fleetTabs.addEventListener("click", event=>{
    const tab=event.target.closest("[data-fleet]");
    if (tab && !loadingFleet) loadFleet(Number(tab.dataset.fleet));
  });
  fleetTabs.addEventListener("keydown", event=>{
    const buttons=Array.from(fleetTabs.children);
    const index=buttons.indexOf(event.target);
    if (index<0 || loadingFleet) return;
    const target={ArrowLeft:(index+buttons.length-1)%buttons.length,
      ArrowRight:(index+1)%buttons.length,Home:0,End:buttons.length-1}[event.key];
    if (target===undefined) return;
    event.preventDefault();
    buttons[target].focus({preventScroll:true});
    revealFleetTab(buttons[target]);
  });
  new ResizeObserver(()=>{
    const active=fleetTabs.querySelector('[aria-selected="true"]');
    if (active) revealFleetTab(active);
  }).observe(fleetTabs);
}

let referenceData = null;
let loadingFleet = false;
const fleetPath = n => n===defaultFleet ? "" : n+"/";
let showVehicles = true;
let showStations = true;
const hiddenVehicleStates = new Set();
let appData = null;
let frameCache = {};
let currentPolicyId = null;
let currentFrames = null;
let playMinute = 0;
let playing = true;
let scrubbing = false;
let hexColorMode = "demand";
let expandAll = false;
let activeTab = "tab2";
let lastTickMs = null;

const gridCanvas = document.getElementById("gridCanvas");
const commandTab = document.getElementById("layerCommands");
let lastCityLayer = hexColorMode;
const channels = document.getElementById("cmdChannels");
const hexModeTabs = document.getElementById("hexModeTabs");
let totalDemandPerNode = [];
let totalDemandMax = 1;
let channel = 0;
const loadStatus=document.getElementById("loadStatus");
let pendingPolicy=null;
function showLoadStatus(message, loading=true) {
  loadStatus.classList.toggle("loading",loading);
  loadStatus.replaceChildren(message);
  loadStatus.hidden=false;
}
function hideLoadStatus() {
  loadStatus.hidden=true;
  loadStatus.classList.remove("loading");
}
const playBtn = document.getElementById("playBtn");
const speedTabs = document.getElementById("speedTabs");
let speed = 10;
const timeSlider = document.getElementById("timeSlider");
const timeReadout = document.getElementById("timeReadout");
const expandAllBtn = document.getElementById("expandAllBtn");

// Keep the dataset labels intact and typeset the shared representation in the UI.
function spokenPolicy(name) {
  return name.replaceAll("H_global", "H global");
}

function policyLabel(name) {
  if (!name.includes("H_global")) return document.createTextNode(name);
  const label = document.createElement("span");
  label.className = "policy-math";
  label.setAttribute("aria-label", spokenPolicy(name));
  const formula = document.getElementById("hGlobalFormula");
  name.split("H_global").forEach((part, i) => {
    if (i) label.append(formula.content.cloneNode(true));
    label.append(part);
  });
  return label;
}

function showActivePolicy(meta) {
  document.getElementById("activePolicy").replaceChildren(policyLabel(meta.policy_name.split(" (")[0]));
}

function formatSimTime(totalMin) {
  const day = Math.floor(totalMin / 1440) + 1;
  const mod = totalMin % 1440;
  const hh = String(Math.floor(mod / 60)).padStart(2, "0");
  const mm = String(mod % 60).padStart(2, "0");
  return dayLabel(day)+` · ${hh}:${mm}`;
}

function setupHiDPI(canvas, cssW, cssH) {
  const dpr = Math.max(2, window.devicePixelRatio || 1);
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(100, Math.round(cssW || rect.width || canvas.clientWidth || canvas.parentElement?.clientWidth || 240));
  const h = Math.max(80, Math.round(cssH || rect.height || canvas.clientHeight || 148));
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

// The snapshot contains positions in hundredths of a map unit.
const tooltip = document.getElementById("mapTooltip");
let hoverPoint = null;
gridCanvas.addEventListener("pointermove", e => {
  hoverPoint = [e.offsetX, e.offsetY];
  if (!playing) renderGridFrame();
});
gridCanvas.addEventListener("pointerleave", () => {
  hoverPoint = null;
  tooltip.hidden = true;
});

const CMD_RAMPS = [
  { name: "Acceptance score", stops: [[240,246,255],[96,165,250],[31,78,121]], css: "linear-gradient(to right,#f0f6ff,#60a5fa,#1f4e79)" },
  { name: "Charging score", stops: [[236,254,255],[34,211,238],[14,116,144]], css: "linear-gradient(to right,#ecfeff,#22d3ee,#0e7490)" },
  { name: "Repositioning score", stops: [[245,243,255],[167,139,250],[109,40,217]], css: "linear-gradient(to right,#f5f3ff,#a78bfa,#6d28d9)" },
  { name: "Regional pressure", stops: [[255,245,245],[248,113,113],[185,28,28]], css: "linear-gradient(to right,#fff5f5,#f87171,#b91c1c)" },
];
const MODE_RAMPS = {
  // AAAI Figure 3 RdBu diverging palette: surplus (#B2182B) -> balanced (#F7F7F7) -> deficit (#2166AC)
  balance: { stops: [[178,24,43],[247,247,247],[33,102,172]], css: "linear-gradient(to right,#b2182b,#f7f7f7,#2166ac)" },
  demand: { stops: [[248,250,252],[243,155,127],[230,75,53]], css: "linear-gradient(to right,#f8fafc,#f39b7f,#e64b35)" },
  total_demand: { stops: [[240,247,255],[77,187,213],[60,84,136]], css: "linear-gradient(to right,#f0f7ff,#4dbbd5,#3c5488)" },
  station_occ: { stops: [[240,249,255],[243,155,127],[230,75,53]], css: "linear-gradient(to right,#f0f9ff,#f39b7f,#e64b35)" },
  station_queue: { stops: [[241,245,249],[243,155,127],[178,24,43]], css: "linear-gradient(to right,#f1f5f9,#f39b7f,#b2182b)" },
};

function rampColor(stops, value) {
  const k = Math.max(0, Math.min(2, value * 2));
  const i = k < 1 ? 0 : 1;
  const rgb = stops[i].map((v,j) => Math.round(v+(stops[i+1][j]-v)*(k-i)));
  return "rgb("+rgb.join(",")+")";
}

function heatColor(value) {
  return rampColor(MODE_RAMPS.balance.stops, value);
}

function commandMap(frame, nextFrame, frac = 0) {
  const values = frame?.command_map ?? frame?.cmd ?? frame?.C;
  const nNodes = appData?.manifest?.grid?.node_xy?.length;
  if (!Array.isArray(values) || values.length !== nNodes ||
      !values.every(row => Array.isArray(row) && row.length === 4 && row.every(Number.isFinite))) {
    return null;
  }
  const nextVals = nextFrame?.command_map ?? nextFrame?.cmd ?? nextFrame?.C;
  const hasNext = Array.isArray(nextVals) && nextVals.length === nNodes;
  let maxRaw = 0;
  for (let i = 0; i < nNodes; i++) {
    for (let c = 0; c < 4; c++) if (values[i][c] > maxRaw) maxRaw = values[i][c];
  }
  const scale = maxRaw > 1.01 ? 100 : 1;
  return values.map((row, i) => row.map((v, c) => {
    const v0 = v / scale;
    const v1 = hasNext ? (nextVals[i][c] / scale) : v0;
    return Math.max(0, Math.min(1, v0 + (v1 - v0) * frac));
  }));
}

function computeTotalDemand(framePayload) {
  const nNodes = appData?.manifest?.grid?.node_xy?.length || 37;
  if (appData.manifest.region_orders) {
    totalDemandPerNode = appData.manifest.region_orders;
    totalDemandMax = Math.max(...totalDemandPerNode);
    return;
  }
  const totals = new Array(nNodes).fill(0);
  const frames = framePayload?.frames || [];
  const stride = frames.length > 1 ? frames[1].t - frames[0].t : 3;
  const factor = stride / 20;
  for (const fr of frames) {
    const dm = fr.dm;
    if (!dm) continue;
    for (let i = 0; i < nNodes; i++) totals[i] += (dm[i] || 0) * factor;
  }
  totalDemandPerNode = totals.map(v => Math.round(v));
  totalDemandMax = Math.max(10, ...totalDemandPerNode);
}

function bindLayerTabs(group, select) {
  for (const tab of group.children) tab.setAttribute("aria-controls", "mapView");
  group.addEventListener("click", e => {
    const tab = e.target.closest('[role="tab"]');
    if (!tab || tab.disabled) return;
    select(tab);
    updateScale();
    renderGridFrame();
  });
  group.addEventListener("keydown", e => {
    const tabs = [...group.querySelectorAll("button:enabled:not([hidden])")];
    const i = tabs.indexOf(e.target);
    const next = {ArrowLeft: (i + tabs.length - 1) % tabs.length,
                  ArrowRight: (i + 1) % tabs.length, Home: 0, End: tabs.length - 1}[e.key];
    if (next === undefined || i < 0) return;
    e.preventDefault();
    tabs[next].focus();
    tabs[next].click();
  });
}

const scaleEditor = document.getElementById("scaleEditor");
const scaleButton = document.getElementById("mapKey");
const scaleMin = document.getElementById("scaleMin");
const scaleMax = document.getElementById("scaleMax");
const scaleApply = document.getElementById("scaleApply");
const scaleHint = document.getElementById("scaleHint");
const scaleStorage = "taxi-dashboard.mapScales";
let customScales = {};
let scaleDraft = null;
const scaleFormat = new Intl.NumberFormat("en-US",{maximumFractionDigits:3,useGrouping:false});
try {
  const saved=JSON.parse(localStorage.getItem(scaleStorage));
  if (saved && typeof saved==="object" && !Array.isArray(saved)) customScales=saved;
} catch {}

function scaleSpec() {
  switch(hexColorMode) {
    case "balance": return {key:"balance",defaults:[-20,20],diverging:true};
    case "station_occ": return {key:"station_occ",defaults:[0,100],percent:true};
    case "station_queue": return {key:"station_queue",defaults:[0,15]};
    case "commands": return currentFrames?.regional_values
      ? {key:"valueCNY",defaults:[0,currentFrames.value_scale || 120]}
      : {key:"valuePct",defaults:[0,100],percent:true};
    default: return {key:"demand",defaults:[0,30]};
  }
}
function validScale(spec,pair) {
  if (!Array.isArray(pair) || pair.length!==2 || !pair.every(Number.isFinite)) return false;
  const [low,high]=pair;
  return high>low && (spec.diverging ? low<0 && high>0 : low>=0) &&
    (!spec.percent || high<=100);
}
function activeScale(spec) {
  if (scaleDraft?.key===spec.key) return scaleDraft.values;
  return validScale(spec,customScales[spec.key]) ? customScales[spec.key] : spec.defaults;
}
function scalePosition(value,low,high) {
  // Keep a zero supply gap white even when the two endpoints are asymmetric.
  if (low<0) return .5 + .5*value/(value<0 ? -low : high);
  return (value-low)/(high-low);
}
function scaleLabels(spec) {
  const [low,high]=activeScale(spec);
  const fmt=v=>scaleFormat.format(v)+(spec.percent ? "%" : "");
  if (spec.diverging) return [
    isZh() ? "余 "+fmt(-low)+"+" : fmt(-low)+"+ extra",tr("Even"),
    isZh() ? "缺 "+fmt(high)+"+" : fmt(high)+"+ short"
  ];
  return [(low>0 ? "≤" : "")+fmt(low),fmt(low+(high-low)/2),fmt(high)+(spec.percent && high===100 ? "" : "+")];
}
function positionScaleEditor(opening=false) {
  if (opening!==true && !scaleEditor.matches(":popover-open")) return;
  let box=scaleButton.getBoundingClientRect();
  if (opening===true && innerHeight-box.bottom<238) {
    scaleButton.scrollIntoView({block:"center",inline:"nearest",behavior:"instant"});
    box=scaleButton.getBoundingClientRect();
  }
  const top=box.bottom+8;
  const width=scaleEditor.offsetWidth || Math.min(280,innerWidth-24);
  scaleEditor.style.left=Math.max(10,Math.min(box.left,document.documentElement.clientWidth-width-10))+"px";
  scaleEditor.style.top=top+"px";
  scaleEditor.style.maxHeight=Math.max(0,innerHeight-top-10)+"px";
}
function showRangeHint(spec,ok) {
  const zh=isZh();
  scaleApply.disabled=!ok;
  scaleHint.classList.toggle("invalid",!ok);
  if (!ok) {
    scaleHint.textContent=spec.diverging
      ? (zh?"最小值须小于 0，最大值须大于 0。":"Choose a negative minimum and a positive maximum.")
      : spec.percent ? (zh?"请满足 0 ≤ 最小值 < 最大值 ≤ 100。":"Use 0 ≤ minimum < maximum ≤ 100.")
      : (zh?"最小值须非负，且小于最大值。":"Use 0 ≤ minimum < maximum.");
  } else {
    scaleHint.textContent=spec.diverging ? (zh?"负值表示车辆富余，正值表示车辆短缺。":"Negative values indicate surplus taxis, positive values a shortage.")
      : (zh?"超出范围的数值使用两端的颜色。":"Values outside the range use the endpoint colors.");
  }
}
function previewScale() {
  const spec=scaleSpec();
  const values=[scaleMin.valueAsNumber,scaleMax.valueAsNumber];
  const ok=validScale(spec,values);
  showRangeHint(spec,ok);
  if (ok) {
    scaleDraft={key:spec.key,values};
    updateScale();
    renderGridFrame();
  }
  positionScaleEditor();
}
function commitScale(reset) {
  const key=scaleSpec().key;
  if (reset) delete customScales[key];
  else {
    const values=[scaleMin.valueAsNumber,scaleMax.valueAsNumber];
    if (!validScale(scaleSpec(),values)) return;
    customScales[key]=values;
  }
  try {localStorage.setItem(scaleStorage,JSON.stringify(customScales));} catch {}
  scaleEditor.hidePopover();
}
scaleEditor.addEventListener("beforetoggle",event=>{
  scaleDraft=null;
  if (event.newState==="open") {
    positionScaleEditor(true);
    const spec=scaleSpec();
    const [low,high]=activeScale(spec);
    scaleMin.value=low;
    scaleMax.value=high;
    document.getElementById("scaleMetric").textContent=document.getElementById("scaleTitle").textContent;
    showRangeHint(spec,true);
  } else {
    updateScale();
    renderGridFrame();
  }
});
scaleEditor.addEventListener("toggle",positionScaleEditor);
scaleEditor.addEventListener("input",previewScale);
scaleEditor.addEventListener("submit",event=>{event.preventDefault();commitScale(false);});
document.getElementById("scaleReset").addEventListener("click",()=>commitScale(true));
document.getElementById("scaleCancel").addEventListener("click",()=>scaleEditor.hidePopover());
window.addEventListener("resize",positionScaleEditor);
window.addEventListener("scroll",positionScaleEditor,true);


function updateScale() {
  const showCommands = hexColorMode === "commands";
  const regional = currentDataset === "shenzhen";
  commandTab.textContent = regional ? tr("Regional opportunity value") : tr("Policy");
  channels.hidden = regional || !showCommands;
  const labelsForMap = [];
  for (const btn of [...hexModeTabs.children, ...channels.children]) {
    const selected = btn.dataset.hexMode === hexColorMode ||
      (!regional && showCommands && btn.dataset.channel === String(channel));
    btn.classList.toggle("active", selected);
    btn.setAttribute("aria-selected", String(selected));
    btn.tabIndex = selected ? 0 : -1;
    if (selected) labelsForMap.push(btn.id);
  }
  document.getElementById("mapView").setAttribute("aria-labelledby", labelsForMap.join(" "));
  const mapKey = document.getElementById("mapKey");
  const scaleBar = document.getElementById("scaleBar");
  if (!showCommands && hexColorMode === "zone") {
    mapKey.hidden = true;
    return;
  }
  mapKey.hidden = false;
  const spec=scaleSpec();
  const [low,mid,high]=scaleLabels(spec);
  const title={
    balance:tr("Open requests − idle taxis"),
    demand:tr("Requests (10 min)"),
    station_occ:tr("Charger occupancy"),
    station_queue:tr("Taxis in queue"),
    valueCNY:tr("Opportunity value (CNY)"),
    valuePct:tr("Relative value (%)")
  }[spec.key];
  const css=showCommands ? CMD_RAMPS[0].css : MODE_RAMPS[hexColorMode].css;
  const labels=[title,low,mid,high];
  mapKey.toggleAttribute("data-custom",validScale(spec,customScales[spec.key]));
  mapKey.setAttribute("aria-label",tr("Adjust color scale")+" · "+title+" · "+low+" · "+high);
  ["scaleTitle","scaleLow","scaleMid","scaleHigh"].forEach((id,i) => {
    document.getElementById(id).textContent = tr(labels[i]);
  });
  if (scaleBar) scaleBar.style.background = css;
}

function idleCounts(vehicles, nodes) {
  const counts = new Array(nodes.length).fill(0);
  for (const [vx,vy,state] of vehicles) {
    if (state !== 0) continue;
    let best = Infinity, node = 0;
    nodes.forEach(([nx,ny],i) => {
      const dist = (nx-vx/100)**2 + (ny-vy/100)**2;
      if (dist < best) { best=dist; node=i; }
    });
    counts[node]++;
  }
  return counts;
}

function drawFlatHex(ctx, cx, cy, rad) {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const ang = (Math.PI / 180) * (60 * i);
    const px = cx + rad * Math.cos(ang);
    const py = cy + rad * Math.sin(ang);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

/* Replay display settings */
const effects = {}; // Read defaults from the form on initialization and reset.
function initDisplaySettings() {
  const form = document.getElementById("displaySettings");
  function update() {
    effects.trails=form.elements.trails.checked;
    for(const name of ["duration","opacity","size"]) {
      const control=form.elements[name];
      effects[name]=control.valueAsNumber;
      form.querySelector('output[for="'+control.id+'"]').textContent=control.value+tr(control.dataset.unit);
      control.disabled=name!=="size" && !effects.trails;
    }
    document.querySelectorAll(".size-key i").forEach(dot=>{
      const diameter=2*dotRadius(Number(dot.dataset.soc))+"px";
      dot.style.width=diameter;
      dot.style.height=diameter;
    });
    renderGridFrame();
  }
  form.addEventListener("input",update);
  form.addEventListener("reset",()=>requestAnimationFrame(update));
  update();
}

// Find the last recorded sample at or before the requested time. The last interval
// may be shorter than the others, and older exports can report a stale stride.
function frameIndexAt(frames,minute) {
  let lo=0, hi=frames.length;
  while (lo+1<hi) {
    const mid=(lo+hi)>>>1;
    if (frames[mid].t<=minute) lo=mid;
    else hi=mid;
  }
  return lo;
}

function vehiclePoint(frames,i,minute,toScreen,radius) {
  const idx=frameIndexAt(frames,minute);
  const f=frames[idx], next=frames[idx+1] || f;
  const [x,y]=f.v[i], [nx,ny]=next.v[i];
  const u=next===f ? 0 : Math.max(0, Math.min(1,(minute-f.t)/(next.t-f.t)));
  const [px,py]=toScreen((x+(nx-x)*u)/100,(y+(ny-y)*u)/100);
  const angle=i*2.39996;
  const offset=(3+(i%6)*2.2)*Math.min(1,radius/26);
  return [px+Math.cos(angle)*offset,py+Math.sin(angle)*offset];
}

function paintTrails(ctx,frames,vehicles,positions,toScreen,radius) {
  if(!effects.trails || !effects.opacity || !playMinute) return;
  const start=Math.max(0,playMinute-effects.duration);
  const times=[];
  for(let k=frameIndexAt(frames,playMinute); k>=0 && frames[k].t>start; k--) {
    if(frames[k].t<playMinute) times.push(frames[k].t);
  }
  times.push(start);
  ctx.save();
  ctx.lineCap="round";
  ctx.lineWidth=effects.size*.4;
  vehicles.forEach((vehicle,i)=>{
    if (hiddenVehicleStates.has(vehicle[2])) return;
    let end=playMinute;
    let [x,y]=positions[i];
    for(const t of times) {
      const [tx,ty]=vehiclePoint(frames,i,t,toScreen,radius);
      if(Math.hypot(x-tx,y-ty)>.1) {
        const color=STATE_COLORS[vehicle[2]];
        const gradient=ctx.createLinearGradient(tx,ty,x,y);
        const alpha=time=>Math.round(255*effects.opacity/100*Math.max(0,1-(playMinute-time)/effects.duration)).toString(16).padStart(2,"0");
        gradient.addColorStop(0,color+alpha(t));
        gradient.addColorStop(1,color+alpha(end));
        ctx.strokeStyle=gradient;
        ctx.beginPath();ctx.moveTo(tx,ty);ctx.lineTo(x,y);ctx.stroke();
      }
      x=tx;y=ty;end=t;
    }
  });
  ctx.restore();
}

const stateNames = ["Idle","Pickup","Occupied","Cruise","To plug","Queue","Charge"];
const vehiclePanel = document.getElementById("vehicleInfo");
const fleetPanel = document.getElementById("fleetInfo");
const pathRange = document.getElementById("pathRange");
let selectedVehicle = null;
let displayedVehicles = [];
let vehicleDrawOrder = [];
let pressedVehicle = null;
let detailFrame = null;
let detailId = null;

// Use the same slot in each snapshot as the replay animation, numbered from 1.
function vehicleLabel(id) {
  return tr("Taxi ") + String(id+1).padStart(3,"0");
}
function dotRadius(soc) {
  // Keep depleted vehicles visible while making differences near full charge clearer.
  const fraction=Math.min(100,Math.max(0,soc))/100;
  return 1.25 + (effects.size-1.25)*Math.pow(fraction,1.55);
}
function hitVehicle(x,y,touch=false) {
  let nearest=null, distance=Infinity;
  // Hit-test the visible dots from front to back before using the touch margin.
  for (let n=vehicleDrawOrder.length-1;n>=0;n--) {
    const i=vehicleDrawOrder[n];
    const [px,py,r]=displayedVehicles[i];
    const d=Math.hypot(px-x,py-y);
    if(d<=r) return i;
    if(d <= Math.max(r+2,touch ? 13 : 6) && d<distance) {
      nearest=i;
      distance=d;
    }
  }
  return nearest;
}
function selectVehicle(id) {
  selectedVehicle=id;
  vehiclePanel.hidden=id===null;
  fleetPanel.hidden=id!==null;
  hoverPoint=null;
  tooltip.hidden=true;
  renderGridFrame();
}
gridCanvas.addEventListener("pointerdown", e=>{
  if(e.button===0) pressedVehicle=hitVehicle(e.offsetX,e.offsetY,e.pointerType==="touch");
});
gridCanvas.addEventListener("click",e=>{
  const id=pressedVehicle ?? hitVehicle(e.offsetX,e.offsetY);
  pressedVehicle=null;
  selectVehicle(id===selectedVehicle ? null : id);
});
gridCanvas.addEventListener("pointercancel",()=>{pressedVehicle=null;});
document.getElementById("clearVehicle").onclick=()=>selectVehicle(null);
for (const [name,step] of [["prevVehicle",-1],["nextVehicle",1]]) {
  document.getElementById(name).onclick=()=>{
    const n=displayedVehicles.length;
    if(n) selectVehicle((selectedVehicle+step+n)%n);
  };
}
document.addEventListener("keydown",e=>{
  if(e.key==="Escape" && selectedVehicle!==null && !document.querySelector(":popover-open"))
    selectVehicle(null);
});
pathRange.addEventListener("change",renderGridFrame);

function updateVehiclePanel(frame,nextFrame,frac,minute,id) {
  if(minute===detailFrame && id===detailId) return;
  detailFrame=minute;
  detailId=id;
  const [, , state, soc0]=frame.v[id];
  const soc1=nextFrame?.v?.[id]?.[3] ?? soc0;
  const soc=Math.round(soc0 + (soc1 - soc0) * frac);
  document.getElementById("vehicleName").textContent=vehicleLabel(id);
  document.getElementById("vehicleSoc").textContent=soc+"%";
  document.getElementById("socBar").value=soc;
  const action=document.getElementById("vehicleState");
  action.textContent=tr(stateNames[state]);
  action.style.color=state===0 ? "#526783" : STATE_COLORS[state];
  for (const [key,field] of [["vehicleRevenue","vehicle_revenue"],
                             ["vehicleNet","vehicle_net_revenue"]]) {
    const a0=frame[field]?.[id];
    const a1=nextFrame?.[field]?.[id];
    const amount=Number.isFinite(a0) ? (Number.isFinite(a1) ? a0 + (a1 - a0) * frac : a0) : NaN;
    const element=document.getElementById(key);
    element.classList.toggle("missing",!Number.isFinite(amount));
    element.textContent=Number.isFinite(amount) ?
      amount.toLocaleString("zh-CN",{minimumFractionDigits:2,maximumFractionDigits:2}) : tr("N/A");
  }
}

function paintSelectedPath(ctx,frames,id,toScreen,hexRad,position) {
  const mode=pathRange.value;
  const start=mode==="all" ? 0 : mode==="day" ? Math.floor(playMinute/1440)*1440 :
    Math.max(0,playMinute-Number(mode));
  const first=vehiclePoint(frames,id,start,toScreen,hexRad);
  const route=new Path2D();
  route.moveTo(...first);
  for(let f=frameIndexAt(frames,start)+1;f<frames.length && frames[f].t<playMinute;f++) {
    route.lineTo(...vehiclePoint(frames,id,frames[f].t,toScreen,hexRad));
  }
  route.lineTo(...position);
  ctx.save();
  ctx.lineJoin="round";
  ctx.lineCap="round";
  ctx.lineWidth=4;
  ctx.strokeStyle="#ffffffdb";
  ctx.stroke(route);
  ctx.lineWidth=1.9;
  ctx.strokeStyle="#2054c2";
  ctx.stroke(route);
  ctx.fillStyle="#fff";
  ctx.beginPath();
  ctx.arc(...first,3.6,0,Math.PI*2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}
function paintVehicle(ctx,point,vehicle,highlight) {
  const [px,py,r]=point;
  const [, ,state,soc]=vehicle;
  if(highlight) {
    ctx.beginPath();
    ctx.arc(px,py,r+4,0,2*Math.PI);
    ctx.fillStyle="#ffffff";
    ctx.fill();
    ctx.strokeStyle="#163885";
    ctx.lineWidth=2.2;
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(px,py,r,0,Math.PI*2);
  ctx.fillStyle=STATE_COLORS[state];
  ctx.fill();
  if (r >= 2.5) {
    ctx.strokeStyle=soc<25 ? "#b91c1c" : "#ffffffdb";
    ctx.lineWidth=soc<25 ? 1.2 : .8;
    ctx.stroke();
  } else {
    ctx.strokeStyle="#ffffffcc";
    ctx.lineWidth=0.45;
    ctx.stroke();
  }
}

function renderGridFrame() {
  if (!appData || !currentFrames) return;
  const frames = currentFrames.frames;
  if (!frames || frames.length === 0) return;
  const index = frameIndexAt(frames,playMinute);
  const fr = frames[index];
  const nextFr = frames[Math.min(index + 1, frames.length - 1)];
  const minute = Math.floor(playMinute);
  const dt = Math.max(1,nextFr.t-fr.t);
  const frac = nextFr === fr ? 0 : Math.max(0, Math.min(1, (minute - fr.t) / dt));
  const lerp = (a, b) => a + (b - a) * frac;

  // Resolve the sub-tab row before measuring the canvas, including when paused.
  const slot = Math.floor(minute/10);
  const regional = currentDataset === "shenzhen";
  const counts = currentFrames.slot_counts?.[slot];
  const commands = regional ? currentFrames.regional_values?.[slot] || fr.value_pct : commandMap(fr, nextFr, frac);
  if (commandTab.disabled !== !commands || (hexColorMode==="commands" && !commands)) {
    commandTab.disabled = !commands;
    commandTab.title = commands ? (regional ? tr("Regional opportunity value") : "") : tr("No regional policy signals in this replay");
    if (!commands && hexColorMode === "commands") hexColorMode = lastCityLayer;
    updateScale();
  }

  const { ctx, w, h } = setupHiDPI(gridCanvas, gridCanvas.clientWidth, gridCanvas.clientHeight);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);

  const grid = appData.manifest.grid;
  const nodeXY = grid.node_xy;
  const zones = grid.node_zones;
  const stations = grid.stations;

  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
  nodeXY.forEach(([x, y]) => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  });

  const padX = 5, padY = 5;
  const spanX = (maxX - minX) + 2.2;
  const spanY = (maxY - minY) + 2.2;
  const scale = Math.min((w - padX * 2) / spanX, (h - padY * 2) / spanY);
  const offX = w / 2 - ((minX + maxX) / 2) * scale;
  const offY = h / 2 - ((minY + maxY) / 2) * scale;
  const toScreen = (x, y) => [offX + x * scale, offY + y * scale];
  const hexRad = scale * 0.96;

  const dm = fr.dm || [];
  const nextDm = nextFr.dm || dm;
  const overlay = hexColorMode === "commands" && !!commands;
  const idle = counts ? counts.map(v=>v[0]) : fr.idle || idleCounts(fr.v, nodeXY);
  const openCounts = counts ? counts.map(v=>v[1]) : fr.on;
  let hoverNode = -1;
  const [vmin,vmax]=activeScale(scaleSpec());
  const scaled=value=>scalePosition(value,vmin,vmax);
  const cmdStops = (CMD_RAMPS[regional ? 0 : channel] || CMD_RAMPS[0]).stops;
  // Build fast node -> station index map for station_occ / station_queue layers
  let nodeToSt = null;
  if (hexColorMode === "station_occ" || hexColorMode === "station_queue") {
    nodeToSt = new Map();
    stations.forEach((st, sid) => nodeToSt.set(st.node, sid));
  }
  for (let i = 0; i < nodeXY.length; i++) {
    const [sx, sy] = toScreen(...nodeXY[i]);
    const z = zones[i];
    const gap = openCounts[i] - idle[i];
    const dmVal = (dm[i] || 0) + ((nextDm[i] || 0) - (dm[i] || 0)) * frac;
    drawFlatHex(ctx, sx, sy, hexRad);
    if (hoverPoint && ctx.isPointInPath(hoverPoint[0]*window.devicePixelRatio,hoverPoint[1]*window.devicePixelRatio)) hoverNode=i;
    if (overlay) {
      ctx.fillStyle = rampColor(cmdStops, regional ? scaled(commands[i]) : commands[i][channel]);
    } else if (hexColorMode === "station_occ") {
      const sid = nodeToSt.get(i);
      if (sid === undefined || !fr.st?.[sid]) {
        ctx.fillStyle = "#f4f6f9";
      } else {
        const [cap, ext, chg] = fr.st[sid];
        const ratio = Math.min(1, (ext + chg) / Math.max(1, cap));
        ctx.fillStyle = rampColor(MODE_RAMPS.station_occ.stops, scaled(100*ratio));
      }
    } else if (hexColorMode === "station_queue") {
      const sid = nodeToSt.get(i);
      if (sid === undefined || !fr.st?.[sid]) {
        ctx.fillStyle = "#f4f6f9";
      } else {
        const q = fr.st[sid][3] || 0;
        ctx.fillStyle = rampColor(MODE_RAMPS.station_queue.stops, scaled(q));
      }
    } else {
      ctx.fillStyle = hexColorMode === "balance" ? rampColor(MODE_RAMPS.balance.stops, scaled(gap))
        : hexColorMode === "demand" ? rampColor(MODE_RAMPS.demand.stops, scaled(dmVal))
        : hexColorMode === "total_demand" ? rampColor(MODE_RAMPS.total_demand.stops, (totalDemandPerNode[i]||0)/totalDemandMax)
        : ZONE_FILL[z];
    }
    ctx.fill();
    ctx.strokeStyle = hexColorMode === "zone" && !overlay ? "#cad5e2" : "#fff";
    ctx.lineWidth = hexRad < 6 ? 0.35 : 1;
    ctx.stroke();
  }

  // Draw administrative district boundaries (crisp black outline) if provided
  if (Array.isArray(grid.boundaries) && grid.boundaries.length) {
    ctx.save();
    ctx.strokeStyle = "#111827";
    ctx.lineWidth = 1.05;
    ctx.lineJoin = "round";
    for (const dist of grid.boundaries) {
      for (const ring of dist.rings || []) {
        if (ring.length < 3) continue;
        ctx.beginPath();
        const [x0, y0] = toScreen(ring[0][0], ring[0][1]);
        ctx.moveTo(x0, y0);
        for (let k = 1; k < ring.length; k++) {
          const [xk, yk] = toScreen(ring[k][0], ring[k][1]);
          ctx.lineTo(xk, yk);
        }
        ctx.closePath();
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  const vehs = fr.v || [];
  const positions=vehs.map((_,i)=>vehiclePoint(frames,i,playMinute,toScreen,hexRad));
  const dotScale = hexRad < 6 ? 0.48 : 1.0;
  displayedVehicles=positions.map(([x,y],id)=>[x,y,Math.max(1.5, dotRadius(vehs[id][3]) * dotScale)]);
  const focused=selectedVehicle!==null;
  // Sort only drawing indices. Filter by showVehicles and hiddenVehicleStates.
  const idleIds=[], activeIds=[];
  if (showVehicles) {
    for (let i=0;i<vehs.length;i++) {
      const st = vehs[i][2];
      if (i !== selectedVehicle && hiddenVehicleStates.has(st)) continue;
      if(i!==selectedVehicle) (st===0 ? idleIds : activeIds).push(i);
    }
    const selectedIdle=focused && vehs[selectedVehicle][2]===0;
    if(focused) (selectedIdle ? idleIds : activeIds).push(selectedVehicle);
  }
  vehicleDrawOrder=idleIds.concat(activeIds);
  const hovered=hoverPoint ? hitVehicle(...hoverPoint) : null;
  gridCanvas.style.cursor=hovered!==null ? "pointer" : "default";
  if(focused && showVehicles) {
    paintSelectedPath(ctx,frames,selectedVehicle,toScreen,hexRad,positions[selectedVehicle]);
    updateVehiclePanel(fr,nextFr,frac,minute,selectedVehicle);
  }
  if (showVehicles) {
    ctx.save();
    if(focused) ctx.globalAlpha=.18;
    for (const i of idleIds) {
      if(i===selectedVehicle) ctx.globalAlpha=1;
      paintVehicle(ctx,displayedVehicles[i],vehs[i],i===selectedVehicle);
    }
    if (!focused) paintTrails(ctx,frames,vehs,positions,toScreen,hexRad);
    if(focused) ctx.globalAlpha=.18;
    for (const i of activeIds) {
      if(i!==selectedVehicle) paintVehicle(ctx,displayedVehicles[i],vehs[i],false);
    }
    ctx.restore();
  }

  // Draw labels above the vehicles (skip dense per-hex text on 2,170-hex full Shenzhen map)
  ctx.textAlign = "center";
  ctx.lineJoin = "round";
  if (hexRad >= 10) {
    for (let i = 0; i < nodeXY.length; i++) {
      const [sx,sy] = toScreen(...nodeXY[i]);
      const isZone = hexColorMode === "zone" && !overlay;
      const isTotal = hexColorMode === "total_demand" && !overlay;
      const open = openCounts[i];
      const label = isZone ? ZONE_CN_SHORT[zones[i]]
        : isTotal ? String(totalDemandPerNode[i] || 0)
        : !overlay && hexColorMode === "balance" && open ? open+tr(" open") : "";
      if (!label) continue;
      const ty = sy - hexRad*0.52 + 3;
      ctx.font = "500 10px " + FONT_UI;
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = "#ffffffd9";
      ctx.strokeText(label,sx,ty);
      ctx.fillStyle = isZone ? "#526783" : isTotal ? "#1e3a8a" : "#8b3216";
      ctx.fillText(label,sx,ty);
    }
  }
  let stationDetail = "";
  const isStationLayer = (hexColorMode === "station_occ" || hexColorMode === "station_queue");
  const drawStations = (hexRad >= 10) || isStationLayer;
  if (drawStations) stations.forEach((st,sid) => {
    const [sx,sy] = toScreen(st.x,st.y);
    const [capacity,external,charging,queue] = fr.st[sid];
    const free = Math.max(0,capacity-charging);
    const name = st.name;
    if (hexRad < 10) {
      if (hoverNode === st.node) {
        stationDetail = isZh() ? `${name} · 共 ${capacity} 桩，外占 ${external}，充电 ${charging}，空余 ${free}，排队 ${queue}` : `${name} · capacity ${capacity} (external ${external}, charging ${charging}, free ${free}, queued ${queue})`;
      }
      return;
    }
    const status = queue ? "Q "+queue : "Free "+free;
    const ty = sy + Math.min(15,hexRad*0.56);
    ctx.font = "600 10px " + FONT_UI;
    const width = ctx.measureText(name+" "+status).width+13;
    const x = sx-width/2;
    ctx.fillStyle = "#fffffff5";
    ctx.beginPath();
    ctx.roundRect(x,ty-7,width,14,3);
    ctx.fill();
    ctx.fillStyle = "#173855";
    ctx.beginPath();
    ctx.moveTo(x+6,ty-5);ctx.lineTo(x+2,ty+1);ctx.lineTo(x+5,ty+1);
    ctx.lineTo(x+4,ty+5);ctx.lineTo(x+9,ty-1);ctx.lineTo(x+6,ty-1);
    ctx.closePath();ctx.fill();
    ctx.textAlign = "left";
    ctx.fillText(name,x+10,ty+3.5);
    ctx.fillStyle = queue ? "#b42333" : "#173855";
    ctx.fillText(status,x+10+ctx.measureText(name+" ").width,ty+3.5);
    if (hoverNode === st.node) {
      stationDetail = "\n"+name+" · "+st.total_plugs+tr(" plugs, external ")+external+
        tr("\nFree ")+free+tr(" · Charge ")+charging+tr(" · Queue ")+queue;
    }
  });
  if(focused && !selectedIdle) paintVehicle(ctx,displayedVehicles[selectedVehicle],vehs[selectedVehicle],true);
  tooltip.hidden = hoverNode < 0 || hovered===selectedVehicle && focused;
  if (hoverNode >= 0) {
    let extra = stationDetail;
    if (overlay && regional) {
      extra += currentFrames.regional_values ? "\nV = " + commands[hoverNode].toFixed(2) + tr(" CNY") : tr("\nRelative value ") + commands[hoverNode] + "%";
    } else if (overlay && commands) {
      const c = commands[hoverNode];
      extra += `\nAccept ${c[0].toFixed(2)} · Charge ${c[1].toFixed(2)}` +
               `\nCruise ${c[2].toFixed(2)} · Pressure ${c[3].toFixed(2)}`;
    } else if (hexColorMode === "demand") {
      const recent = lerp(dm[hoverNode] || 0, nextDm[hoverNode] || 0);
      extra += isZh() ? `\n近 10 分钟订单量 ${Math.round(recent)} 单` : `\nRequests in the last ${currentDataset==="shenzhen"?10:20} min ${Math.round(recent)} orders`;
    } else if (hexColorMode === "total_demand") {
      extra += isZh() ? `\n总需求量 ${totalDemandPerNode[hoverNode] || 0} 单` : `\nTotal requests ${totalDemandPerNode[hoverNode] || 0} orders`;
    }
    tooltip.textContent = tr(ZONE_CN_FULL[zones[hoverNode]])+(currentDataset==="shenzhen" && !counts && !fr.idle ? tr(" · Sampled idle ") : tr(" · Idle "))+idle[hoverNode]+tr(" taxis · open ")+openCounts[hoverNode]+""+extra;
    if (hovered!==null) {
      const [, ,state,soc]=vehs[hovered];
      tooltip.textContent=vehicleLabel(hovered)+" · "+tr(stateNames[state])+" · "+soc+"%"+stationDetail;
    }
    tooltip.style.left = Math.max(0,Math.min(w-tooltip.offsetWidth,hoverPoint[0]+12))+"px";
    tooltip.style.top = (hoverPoint[1] > h/2 ? hoverPoint[1]-tooltip.offsetHeight-10 : hoverPoint[1]+14)+"px";
  }

  timeReadout.textContent = formatSimTime(minute);
  timeSlider.value = minute;

  document.getElementById("liveRev").textContent = `${Math.round(lerp(fr.rev, nextFr.rev)).toLocaleString()}`;
  document.getElementById("liveSoc").textContent = `${(lerp(fr.soc, nextFr.soc) / 10).toFixed(1)}%`;
  document.getElementById("liveServe").textContent = `${Math.round(lerp(fr.sc[2], nextFr.sc[2]))}/${Math.round(lerp(fr.sc[1], nextFr.sc[1]))}`;
  document.getElementById("liveCruise").textContent = `${Math.round(lerp(fr.sc[3], nextFr.sc[3]))}`;
  document.getElementById("liveCharge").textContent = `${Math.round(lerp(fr.sc[6], nextFr.sc[6]))}/${Math.round(lerp(fr.sc[5], nextFr.sc[5]))}`;
  document.getElementById("liveQueue").textContent = `${Math.round(lerp(fr.q, nextFr.q)).toLocaleString()}`;

  renderTimeline(minute);
}

// Vehicle counts are snapshots. The hourly view uses event totals from the report.
const timeline = document.querySelector(".timeline-box");
const plotCanvas = document.getElementById("demandLiveCanvas");
const legend = document.querySelector(".trend-legend");
const preview = document.getElementById("timePreview");
const trends = {
  live: [
    {name:"Demand", color:"#1c5dcc", on:true},
    ...stateNames.map((name,state) =>
      ({name, state, color:STATE_COLORS[state], on:state === 5 || state === 6}))
  ],
  hourly: [
    {name:"Plug-ins", color:STATE_COLORS[6], key:"charging", on:true},
    {name:"Cruises", color:STATE_COLORS[3], key:"cruising", on:true}
  ]
};
let trendMode = "live";
let plotCache = null;
let lastPlotMinute = -1;

function configureTimeline() {
  const hourly = trendMode === "hourly";
  timeline.classList.toggle("hourly", hourly);
  preview.hidden = true;
  timeline.querySelectorAll("[data-trend]").forEach(btn =>
    btn.setAttribute("aria-pressed",btn.dataset.trend === trendMode));
  plotCanvas.setAttribute("aria-label",hourly ? tr("Hourly charging and repositioning starts") : tr("Demand and vehicle counts by state"));
  legend.replaceChildren(...trends[trendMode].map(item => {
    const btn = document.createElement("button");
    btn.textContent = tr(item.name);
    btn.style.setProperty("--series",item.color);
    btn.setAttribute("aria-pressed",item.on);
    btn.onclick = () => {
      item.on = !item.on;
      btn.setAttribute("aria-pressed",item.on);
      plotCache = null;
      renderGridFrame();
    };
    return btn;
  }));
  plotCache = null;
  renderGridFrame();
}

function demandAt(minute) {
  const curves = currentFrames.daily_demand_curves || appData.manifest.daily_demand_curves;
  const pts = curves[Math.floor(minute/1440)];
  const j = minute%1440 * pts.length / 1440;
  const i = Math.floor(j);
  if (currentDataset==="shenzhen") return pts[i];
  return pts[i] + ((pts[i+1] ?? pts[i]) - pts[i]) * (j-i);
}

function seriesValue(item,minute) {
  if (item.key) return item.values[Math.floor(minute%1440/60)];
  if (item.state === undefined) return demandAt(minute);
  return currentFrames.frames[frameIndexAt(currentFrames.frames,minute)].sc[item.state];
}

// Rasterize the full history once per selection, policy or viewport change.
function makeTimelinePlot(w,h) {
  const surface = document.createElement("canvas");
  const {ctx} = setupHiDPI(surface,w,h);
  const css = getComputedStyle(plotCanvas);
  const left = parseFloat(css.getPropertyValue("--axis"));
  const right = w - parseFloat(css.getPropertyValue("--edge"));
  const hourly = trendMode === "hourly";
  const total = currentFrames.total_minutes;
  const top = 16, bottom = h - (hourly ? 32 : 26);
  const visible = trends[trendMode].filter(item=>item.on);
  const curves = currentFrames.daily_demand_curves || appData.manifest.daily_demand_curves;
  const hasDemand = !hourly && trends.live[0].on;
  const counts = visible.filter(item=>item.state !== undefined);
  let maximum = 1;
  if (hourly) {
    const behavior = appData.runs[currentPolicyId].report.behavior;
    for (const item of visible) {
      item.values = behavior[item.key].hourly_counts;
      maximum = Math.max(maximum,...item.values);
    }
  } else {
    for (const frame of currentFrames.frames)
      for (const item of counts) maximum = Math.max(maximum, frame.sc[item.state]);
  }
  const step = maximum <= 20 ? 2 : maximum <= 100 ? 10 : maximum <= 400 ? 20 : 100;
  const countMax = Math.ceil(maximum/step)*step;
  const demandMax = Math.ceil(Math.max(50,...curves.map(pts=>Math.max(...pts)))/50)*50;
  const x = t => left + (right-left)*t/(hourly ? 1440 : total);
  const y = (item,v) => bottom-(bottom-top)*v/(item.state===undefined && !hourly ? demandMax : countMax);
  const line = (x0,y0,x1,y1,color,width=1) => {
    ctx.beginPath();ctx.moveTo(x0,y0);ctx.lineTo(x1,y1);
    ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke();
  };
  ctx.font = "10px " + FONT_UI;
  function axis(max,unit,isRight,color) {
    ctx.fillStyle=color;
    ctx.textAlign=isRight?"right":"left";
    ctx.fillText(unit,isRight?w-1:0,9);
    ctx.textAlign=isRight?"left":"right";
    for(let i=0;i<=2;i++) ctx.fillText(max*i/2>=10000 ? +(max*i/2000).toFixed(1)+"k" : max*i/2,isRight?right+5:left-5,bottom-(bottom-top)*i/2+3);
  }
  if(hasDemand) axis(demandMax,tr("orders/h"),false,"#1c5dcc");
  if(counts.length) axis(countMax,tr("taxis"),true,"#415973");
  if(hourly) axis(countMax,tr("events"),false,"#415973");
  for (const gy of [top,(top+bottom)/2,bottom]) line(left,gy,right,gy,"#e1e9f3");
  ctx.textAlign="center";
  ctx.fillStyle="#526783";
  const days = hourly ? 1 : Math.ceil(total/1440);
  const daySpan = (right-left)/days;
  const tickStep = hourly ? (w<240?6:w<500?4:2) : (daySpan<44?24:daySpan<115?12:6);
  for(let hr=0;hr<=24*days;hr+=hourly?1:3) {
    const xx=x(hr*60);
    if(hr%24===0) line(xx,top,xx,bottom,"#cbd5e1");
    line(xx,bottom,xx,bottom+(hr%tickStep?3:5),"#9dafc4");
    if(hr%tickStep===0) ctx.fillText(hr===24*days?"24":String(hr%24).padStart(2,"0"),xx,bottom+18);
  }
  ctx.lineJoin="round";
  for(const item of visible) {
    ctx.strokeStyle=item.color;
    ctx.lineWidth=item.state!==undefined ? 1.15 : 1.6;
    ctx.beginPath();
    if(hourly) {
      item.values.forEach((v,i)=>{
        ctx.lineTo(x(i*60),y(item,v));
        ctx.lineTo(x((i+1)*60),y(item,v));
      });
    } else if (item.state!==undefined) {
      for(const f of currentFrames.frames) ctx.lineTo(x(f.t),y(item,f.sc[item.state]));
    } else {
      curves.forEach((pts,d)=>{
        pts.forEach((v,i)=>ctx.lineTo(x(1440*(d+i/pts.length)),y(item,v)));
        ctx.lineTo(x((d+1)*1440),y(item,pts.at(-1)));
      });
    }
    ctx.stroke();
  }
  if(!visible.length) ctx.fillText(tr("Select a series in the legend"),(left+right)/2,(top+bottom)/2-6);
  return {surface,w,h,left,right,top,bottom,x,y,visible,hourly};
}

function renderTimeline(minute) {
  const {ctx,w,h}=setupHiDPI(plotCanvas);
  if(!plotCache || plotCache.w!==w || plotCache.h!==h || plotCache.surface.width!==plotCanvas.width) {
    plotCache=makeTimelinePlot(w,h);
  } else if(lastPlotMinute===minute) return;
  lastPlotMinute=minute;
  const {surface,left,right,top,bottom,x,y,visible,hourly}=plotCache;
  ctx.clearRect(0,0,w,h);
  ctx.drawImage(surface,0,0,w,h);
  const cx=x(hourly ? minute%1440 : minute);
  const progress=left+(right-left)*minute/Number(timeSlider.max);
  const track=hourly ? h-7 : bottom+5;
  ctx.fillStyle="#ccd8e8";ctx.fillRect(left,track-1,right-left,2);
  ctx.fillStyle="#1c5dcc";ctx.fillRect(left,track-1,progress-left,2);
  ctx.fillStyle="#16345dbb";ctx.fillRect(cx-.6,top,1.2,bottom-top);
  function marker(px,py,r,color) {
    ctx.beginPath();ctx.arc(px,py,r,0,Math.PI*2);
    ctx.fillStyle=color;ctx.fill();ctx.lineWidth=1.2;ctx.strokeStyle="white";ctx.stroke();
  }
  marker(progress,track,4.7,"#1c5dcc");
  for(const item of visible) marker(cx,y(item,seriesValue(item,minute)),3,item.color);
  const days=Math.ceil(currentFrames.total_minutes/1440);
  document.getElementById("liveDemandRate").textContent=hourly ? tr("Hourly totals") :
    (trends.live[0].on ? Math.round(demandAt(minute))+tr(" orders/h") : "");
  timeSlider.setAttribute("aria-valuetext",formatSimTime(minute));
  document.querySelectorAll("[data-jump-day]").forEach(btn=>
    btn.classList.toggle("active",Number(btn.dataset.jumpDay)===Math.floor(minute/1440)));
}

function previewTime(e) {
  if(!plotCache) return;
  const {left,right,hourly,visible}=plotCache;
  const pointer=e.clientX-plotCanvas.getBoundingClientRect().left;
  const ratio=Math.max(0,Math.min(1,(pointer-left)/(right-left)));
  const profile=hourly && e.target===plotCanvas;
  const minute=profile ? Math.min(1439,Math.floor(ratio*1440)) : Math.round(ratio*Number(timeSlider.max));
  const hr=Math.floor(minute%1440/60);
  const fields=[profile ? hr+"–"+(hr+1)+tr(" h · All days") : formatSimTime(minute)];
  if(!hourly || profile) for(const item of visible) {
    const unit=hourly?tr(" events"):item.state===undefined?tr(" orders/h"):tr(" taxis");
    fields.push(tr(item.name)+"  "+Math.round(seriesValue(item,minute))+unit);
  }
  preview.textContent=fields.join("\n");
  preview.hidden=false;
  const half=preview.offsetWidth/2;
  preview.style.left=Math.max(half,Math.min(plotCanvas.clientWidth-half,pointer))+"px";
}

/* ==================== LATEX LEGEND HELPER (TOP-RIGHT) ==================== */
function drawTopRightLegend(ctx, items, rightX, y = 9) {
  if (!items || items.length === 0) return;
  ctx.font = `10px ${FONT_UI}`;
  let curX = rightX;
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    const tw = ctx.measureText(it.label).width;
    curX -= tw;
    ctx.fillStyle = "#222222";
    ctx.textAlign = "left";
    ctx.fillText(it.label, curX, y + 3);
    curX -= 15;
    if (it.type === "box") {
      ctx.fillStyle = it.color;
      ctx.fillRect(curX, y - 4, 11, 8);
      if (it.border) {
        ctx.strokeStyle = it.border;
        ctx.lineWidth = 0.8;
        ctx.strokeRect(curX, y - 4, 11, 8);
      }
    } else if (it.type === "vline") {
      ctx.strokeStyle = it.color;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(curX + 5, y - 5);
      ctx.lineTo(curX + 5, y + 5);
      ctx.stroke();
    } else {
      ctx.strokeStyle = it.color;
      ctx.lineWidth = 1.8;
      if (it.dash) ctx.setLineDash(it.dash);
      ctx.beginPath();
      ctx.moveTo(curX, y);
      ctx.lineTo(curX + 11, y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    curX -= 10;
  }
}

/* ==================== LATEX AXES HELPER ==================== */
function drawLatexAxes(ctx, padL, padR, padT, padB, w, h, yMax, yTicks = 3, yFmt = null, yLabel = "", xLabel = "") {
  const pw = w - padL - padR;
  const ph = h - padT - padB;
  // Clean L-shaped publication axes (left & bottom spines only)
  ctx.strokeStyle = "#111111";
  ctx.lineWidth = 1.0;
  ctx.beginPath();
  ctx.moveTo(padL, padT);
  ctx.lineTo(padL, h - padB);
  ctx.lineTo(w - padR, h - padB);
  ctx.stroke();

  if (yLabel) {
    ctx.save();
    ctx.translate(10, padT + ph / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.font = `10.5px ${FONT_UI}`;
    ctx.fillStyle = "#222222";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(yLabel, 0, 0);
    ctx.restore();
  }

  if (xLabel) {
    ctx.font = `11px ${FONT_UI}`;
    ctx.fillStyle = "#222222";
    ctx.textAlign = "center";
    ctx.fillText(xLabel, padL + pw / 2, h - 3);
  }

  ctx.font = `10px ${FONT_UI}`;
  ctx.fillStyle = "#333333";
  ctx.textAlign = "right";
  for (let g = 0; g <= yTicks; g++) {
    const y = padT + ph - (ph * g) / yTicks;
    ctx.strokeStyle = "#111111";
    ctx.beginPath();
    ctx.moveTo(padL - 3, y);
    ctx.lineTo(padL, y);
    ctx.stroke();
    if (g > 0) {
      ctx.save();
      ctx.setLineDash([2, 3]);
      ctx.strokeStyle = "#e5e5e5";
      ctx.beginPath();
      ctx.moveTo(padL + 1, y);
      ctx.lineTo(w - padR, y);
      ctx.stroke();
      ctx.restore();
    }
    const lv = (yMax * g) / yTicks;
    const txt = yFmt ? yFmt(lv) : (yMax >= 20 ? Math.round(lv) : lv.toFixed(2));
    ctx.fillText(txt, padL - 5, y + 3.5);
  }
  ctx.textAlign = "left";
}

/* ==================== GAUSSIAN KDE PLOT ==================== */
function drawKdePlot(canvasId, samples, opts = {}) {
  const canvas = document.getElementById(canvasId);
  if (!canvas || canvas.clientWidth === 0) return;
  const { ctx, w, h } = setupHiDPI(canvas);
  ctx.clearRect(0, 0, w, h);

  const { padL = 50, padR = 12, padT = 18, padB = 34 } = opts;
  const pw = w - padL - padR;
  const ph = h - padT - padB;
  const xMin = opts.xMin ?? 0;
  const xMax = opts.xMax ?? 100;
  const nGrid = 120;

  if (!samples || samples.length === 0) {
    drawLatexAxes(ctx, padL, padR, padT, padB, w, h, 1, 2, null, opts.yUnit || tr("Density"), opts.xLabel || "");
    return;
  }

  // Silverman's rule of thumb bandwidth (with sensible floor)
  const n = samples.length;
  const mean = samples.reduce((a, b) => a + b, 0) / n;
  const variance = samples.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n - 1);
  const std = Math.sqrt(variance);
  const bw = opts.bandwidth || Math.max((xMax - xMin) * 0.045, 1.06 * std * Math.pow(n, -0.2));

  const xs = [];
  const ys = [];
  const invSqrt2Pi = 1 / Math.sqrt(2 * Math.PI);
  for (let k = 0; k < nGrid; k++) {
    const x = xMin + ((xMax - xMin) * k) / (nGrid - 1);
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const z = (x - samples[i]) / bw;
      sum += Math.exp(-0.5 * z * z);
    }
    const dens = (sum / (n * bw)) * invSqrt2Pi;
    xs.push(x);
    ys.push(dens);
  }

  const yMax = Math.max(1e-4, ...ys) * 1.15;

  if (opts.bands) {
    opts.bands.forEach((b) => {
      const x1 = padL + ((b.start - xMin) / (xMax - xMin)) * pw;
      const x2 = padL + ((b.end - xMin) / (xMax - xMin)) * pw;
      ctx.fillStyle = b.color;
      ctx.fillRect(x1, padT, x2 - x1, ph);
    });
  }

  drawLatexAxes(ctx, padL, padR, padT, padB, w, h, yMax, 3, (v) => v.toFixed(2), opts.yUnit || tr("Density"), opts.xLabel || "");
  if (opts.legend) drawTopRightLegend(ctx, opts.legend, w - padR, 9);

  // Area fill
  ctx.beginPath();
  ctx.moveTo(padL, padT + ph);
  for (let k = 0; k < nGrid; k++) {
    const px = padL + ((xs[k] - xMin) / (xMax - xMin)) * pw;
    const py = padT + ph - (ys[k] / yMax) * ph;
    ctx.lineTo(px, py);
  }
  ctx.lineTo(padL + pw, padT + ph);
  ctx.closePath();
  ctx.fillStyle = opts.fillColor || "rgba(27, 110, 58, 0.14)";
  ctx.fill();

  // KDE stroke
  ctx.beginPath();
  for (let k = 0; k < nGrid; k++) {
    const px = padL + ((xs[k] - xMin) / (xMax - xMin)) * pw;
    const py = padT + ph - (ys[k] / yMax) * ph;
    if (k === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.strokeStyle = opts.strokeColor || "#1b6e3a";
  ctx.lineWidth = 1.9;
  ctx.stroke();

  // X ticks
  ctx.fillStyle = "#333333";
  ctx.font = `10px ${FONT_UI}`;
  ctx.textAlign = "center";
  const ticks = opts.xTicks || [0, 20, 40, 60, 80, 100];
  ticks.forEach((tv) => {
    const x = padL + ((tv - xMin) / (xMax - xMin)) * pw;
    ctx.strokeStyle = "#111111";
    ctx.beginPath();
    ctx.moveTo(x, h - padB);
    ctx.lineTo(x, h - padB + 3);
    ctx.stroke();
    ctx.fillText(opts.xFmt ? opts.xFmt(tv) : `${tv}`, x, h - padB + 13);
  });
  ctx.textAlign = "left";
}

/* ==================== DISCRETE LATEX CHARTS (NON-24H / NON-DIST) ==================== */
function drawCategoricalLineOrDot(canvasId, labels, values, opts = {}) {
  const canvas = document.getElementById(canvasId);
  if (!canvas || canvas.clientWidth === 0) return;
  const { ctx, w, h } = setupHiDPI(canvas);
  ctx.clearRect(0, 0, w, h);

  const padL = 50, padR = 12, padT = 18, padB = 34;
  const pw = w - padL - padR;
  const ph = h - padT - padB;
  const maxVal = Math.max(opts.minMax || 1, ...values) * 1.15;

  drawLatexAxes(ctx, padL, padR, padT, padB, w, h, maxVal, 3, (v) => `${Math.round(v)}`, opts.yUnit || tr("Share (%)"), opts.xLabel || "Charging Station");
  if (opts.legend) drawTopRightLegend(ctx, opts.legend, w - padR, 9);

  const n = labels.length;
  const step = pw / n;
  const barW = Math.min(34, step * 0.48);

  for (let i = 0; i < n; i++) {
    const val = values[i] || 0;
    const bh = (val / maxVal) * ph;
    const x = padL + i * step + (step - barW) / 2;
    const y = padT + ph - bh;
    ctx.fillStyle = typeof opts.colorFn === "function" ? opts.colorFn(i, val) : (opts.color || "#1f4e79");
    ctx.fillRect(x, y, barW, bh);

    ctx.fillStyle = "#111111";
    ctx.textAlign = "center";
    ctx.font = `10px ${FONT_UI}`;
    ctx.fillText(opts.valFmt ? opts.valFmt(val) : `${Math.round(val)}`, x + barW / 2, y - 4);
    ctx.fillText(labels[i], x + barW / 2, h - padB + 13);
  }
  ctx.textAlign = "left";
}

// Equal insets keep both axes of the decision charts aligned at each breakpoint.
function decisionInsets(width) {
  return { padL: 54, padR: 12, padT: 14, padB: width < 360 ? 40 : 32 };
}

const hiddenChartSeries = new Set();

function syncChartLegend(canvasId, seriesList, isBox = false) {
  const canvas = document.getElementById(canvasId);
  const titleEl = canvas?.closest(".card")?.querySelector(".card-title");
  if (!titleEl) return seriesList;
  let box = titleEl.querySelector(".chart-legend");
  if (!box) {
    box = document.createElement("div");
    box.className = "chart-legend";
    titleEl.append(box);
  }
  if (seriesList.length <= 1) {
    box.replaceChildren();
    return seriesList;
  }
  box.replaceChildren(...seriesList.map((s) => {
    const key = `${canvasId}:${s.name}`;
    const on = !hiddenChartSeries.has(key);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = tr(s.name);
    btn.style.setProperty("--series", s.color);
    if (isBox) btn.dataset.box = "1";
    btn.setAttribute("aria-pressed", String(on));
    btn.title=(on?(isZh()?"隐藏":"Hide "):(isZh()?"显示":"Show "))+tr(s.name);
    btn.onclick = () => {
      if (hiddenChartSeries.has(key)) {
        hiddenChartSeries.delete(key);
      } else {
        const visibleCount = seriesList.filter((item) => !hiddenChartSeries.has(`${canvasId}:${item.name}`)).length;
        if (visibleCount > 1) hiddenChartSeries.add(key);
      }
      renderPanels();
    };
    return btn;
  }));
  return seriesList.filter((s) => !hiddenChartSeries.has(`${canvasId}:${s.name}`));
}

function drawMultiLinePeriodMix(canvasId, labels, seriesList) {
  const activeSeries = syncChartLegend(canvasId, seriesList, true);
  const canvas = document.getElementById(canvasId);
  if (!canvas || canvas.clientWidth === 0) return;
  const { ctx, w, h } = setupHiDPI(canvas);
  ctx.clearRect(0, 0, w, h);

  const { padL, padR, padT, padB } = decisionInsets(w);
  const pw = w - padL - padR;
  const ph = h - padT - padB;

  drawLatexAxes(ctx, padL, padR, padT, padB, w, h, 100, 2, (v) => `${Math.round(v)}`, tr("Share (%)"), tr("Hour of day"));

  const n = labels.length;
  const step = pw / n;
  const barW = Math.max(12, step * 0.56);

  for (let i = 0; i < n; i++) {
    let cum = 0;
    const x = padL + i * step + (step - barW) / 2;
    activeSeries.forEach((s) => {
      const v = s.values[i] || 0;
      const bh = (v / 100.0) * ph;
      const y = padT + ph - ((cum + v) / 100.0) * ph;
      ctx.fillStyle = s.color;
      ctx.fillRect(x, y, barW, bh);
      cum += v;
    });
    ctx.fillStyle = "#333333";
    ctx.font = `${w < 220 ? 8.5 : 9.5}px ${FONT_UI}`;
    ctx.textAlign = "center";
    const lines = w < 360 ? labels[i].split(/(?=–)/) : [labels[i]];
    lines.forEach((line, j) => ctx.fillText(line, x + barW / 2, h - padB + 12 + 10 * j));
  }
  ctx.textAlign = "left";
}

/* ==================== RENDER PANELS ==================== */
function expandBinsToSamples(bins, centers) {
  const out = [];
  for (let i = 0; i < bins.length; i++) {
    const c = Math.round(bins[i]);
    for (let k = 0; k < c; k++) out.push(centers[i]);
  }
  return out;
}

const metricTip = document.createElement("div");
metricTip.id = "metricTip";
metricTip.setAttribute("role", "tooltip");
metricTip.hidden = true;
document.body.appendChild(metricTip);
let tipCell = null;

function hideMetricTip() {
  metricTip.hidden = true;
  tipCell = null;
}

function showMetricTip(event) {
  if (event.pointerType === "touch") return;
  const cell = event.target.closest(".policy-table [data-metric]");
  if (!cell || tipCell === cell) return;
  tipCell = cell;
  metricTip.textContent = metricHelp[cell.dataset.metric][isZh() ? 0 : 1];
  metricTip.hidden = false;
  const box = cell.getBoundingClientRect();
  const x = box.left + (box.width - metricTip.offsetWidth) / 2;
  const above = box.top - metricTip.offsetHeight - 7;
  metricTip.style.left = Math.max(8, Math.min(x, document.documentElement.clientWidth - metricTip.offsetWidth - 8)) + "px";
  metricTip.style.top = (above >= 8 ? above : box.bottom + 7) + "px";
}

function describeMetrics(table, specs, isAblation) {
  const keys = [isAblation ? "variant" : "policy", ...specs.map(c => c.key)];
  for (const row of table.rows) {
    if (row.classList.contains("policy-group")) continue;
    const header = row.parentElement === table.tHead;
    for (const cell of row.cells) {
      const key = row.classList.contains("delta-row") ? "comparison" : keys[cell.cellIndex];
      if (!metricHelp[key]) continue;
      const dispatcher = key === "variant" && row.dataset.policy === "no_dispatcher";
      cell.dataset.metric = dispatcher ? "dispatcherVariant" : key;
      if (dispatcher) cell.querySelector("button").setAttribute("aria-description", metricHelp.dispatcherVariant[isZh() ? 0 : 1]);
      cell.title = "";
      if (header) {
        cell.scope = "col";
        cell.tabIndex = 0;
        cell.setAttribute("aria-description", metricHelp[key][isZh() ? 0 : 1]);
      } else if (cell.cellIndex === 0) {
        const btn = cell.querySelector("button:enabled");
        if (btn) btn.removeAttribute("title");
      }
    }
  }
}

// Mirror the method families in Table 2 without changing the table-wide rankings.
const benchmarkFamilies = [
  ["Rule-based heuristics", ["dist_first", "time_first", "random", "greedy"]],
  ["RL and HRL baselines", ["st_ddqn", "mfhrl", "smart_eflo", "advisor_student"]],
  ["Operations research", ["or_bipartite", "or_rebal", "mpc_sz"]],
  ["Proposed method", ["stg_hrl"]]
];
const familyByPolicy = new Map(benchmarkFamilies.flatMap(([name,ids]) =>
  ids.map(id => [id, name])
));
function buildPolicyTable(table, policies) {
  const paperCols = table.id==="ablationTable" && appData.manifest.ablation_columns;
  const colSpecs = paperCols ? paperCols.map(([key,name,unit,places,higher])=>({
    key,higher,places,fmt:m=>m ? (key==="delta_net" && m.mean>0 ? "+" : "") + m.mean.toFixed(places) : "—"
  })) : [
    { key: "rev_avg", higher: true, fmt: (m) => `${m.mean.toFixed(1)} ± ${m.std.toFixed(1)}` },
    { key: "d_ser_avg", higher: true, fmt: (m) => m.mean.toFixed(1) },
    { key: "t_ser_avg", higher: true, fmt: (m) => m.mean.toFixed(2) },
    { key: "t_chg_avg", higher: false, fmt: (m) => m.mean.toFixed(2) },
    { key: "t_wait_avg", higher: false, fmt: (m) => m.mean.toFixed(2) },
    { key: "d_emp_avg", higher: false, fmt: (m) => m.mean.toFixed(1) },
    { key: "t_emp_avg", higher: false, fmt: (m) => m.mean.toFixed(2) },
    { key: "t_idle_avg", higher: null, fmt: (m) => m.mean.toFixed(2) },
    { key: "overall_cr", higher: true, fmt: (m) => m.mean.toFixed(1) },
    { key: "morning_peak_cr", higher: true, fmt: (m) => m.mean.toFixed(1) },
    { key: "evening_peak_cr", higher: true, fmt: (m) => m.mean.toFixed(1) },
    { key: "day4_end_soc", higher: true, fmt: (m) => m.mean.toFixed(1) },
  ];

  const ranks = colSpecs.map(({key,higher}) => {
    if (higher === null) return new Map();
    if (paperCols) {
      const spec=colSpecs.find(c=>c.key===key);
      const valid=policies.filter(p=>p.multi_seed[key]);
      const score=p=>Number(spec.fmt(p.multi_seed[key]));
      const levels=[...new Set(valid.map(score))].sort((a,b)=>higher ? b-a : a-b);
      return new Map(valid.map(p=>[p.policy_id,"rank-"+(1+levels.indexOf(score(p)))]));
    }
    const sorted = policies.filter(p=>!p.is_upper_bound && p.multi_seed[key]).sort((a,b) =>
      (higher ? -1 : 1) * (a.multi_seed[key].mean - b.multi_seed[key].mean));
    return new Map(sorted.slice(0,2).map((p,i)=>[p.policy_id, "rank-"+(i+1)]));
  });
  for (const section of Array.from(table.tBodies)) section.remove();
  let body, previousFamily;
  const stgRef = policies.find(x => x.policy_id === "stg_hrl");
  const ordered = [...policies.filter(p=>!p.is_upper_bound), ...policies.filter(p=>p.is_upper_bound)];
  for(const p of ordered) {
    const family = table.id === "benchmarkTable" ? familyByPolicy.get(p.policy_id) : null;
    if (!body || family !== previousFamily) {
      body = table.createTBody();
      previousFamily = family;
      if (family) {
        const group = body.insertRow();
        group.className = "policy-group";
        const heading = document.createElement("th");
        heading.scope = "rowgroup";
        heading.colSpan = colSpecs.length + 1;
        heading.textContent = tr(family);
        heading.title = "";
        group.append(heading);
      }
    }
    const row=body.insertRow();
    row.dataset.policy=p.policy_id;
    row.classList.toggle("upper-bound-row",!!p.is_upper_bound);
    const label=p.policy_name;
    const parts=label.match(/^(.+?) \((.+)\)$/);
    const button=document.createElement("button");
    button.type="button";
    if (p.pending) button.title=spokenPolicy(label)+tr(" · Waiting for all three runs");
    if (p.pending) button.disabled=true;
    button.setAttribute("aria-label",spokenPolicy(label));
    button.setAttribute("aria-pressed","false");
    button.append(policyLabel(parts ? parts[1] : label));
    if(parts) {
      const alias=document.createElement("small");
      alias.append(policyLabel(parts[2]));
      button.append(alias);
    }
    row.insertCell().append(button);
    colSpecs.forEach((spec,i)=>{
      const cell=row.insertCell();
      const classes = [];
      const rk = ranks[i].get(p.policy_id);
      if (rk==="rank-1" || rk==="rank-2") classes.push(rk);
      // Color all non-STG-HRL cells red/green relative to STG-HRL (Full)
      if (stgRef && p.policy_id !== "stg_hrl" && spec.higher !== null) {
        const vCur = p.multi_seed[spec.key]?.mean;
        const vStg = stgRef.multi_seed[spec.key]?.mean;
        if (Number.isFinite(vCur) && Number.isFinite(vStg) && Math.abs(vCur - vStg) > 1e-3) {
          const isBetterThanStg = spec.higher ? (vCur > vStg) : (vCur < vStg);
          classes.push(isBetterThanStg ? "cmp-better" : "cmp-worse");
        }
      }
      cell.className = classes.join(" ");
      cell.textContent=p.pending && i===0 ? tr("Pending") : spec.fmt(p.multi_seed[spec.key]);
    });

    // Insert improvement/reduction % row directly below STG-HRL in the main benchmark table
    if (table.id === "benchmarkTable" && p.policy_id === "stg_hrl") {
      const others = policies.filter(x => !x.is_upper_bound && x.policy_id !== "stg_hrl");
      const upper = policies.find(x => x.is_upper_bound);
      if (others.length || upper) {
        const dRow = body.insertRow();
        dRow.className = "delta-row";
        const lblCell = dRow.insertCell();
        const toggleBtn = document.createElement("button");
        toggleBtn.type = "button";
        toggleBtn.className = "delta-toggle";
        toggleBtn.title = !upper ? tr("Change from the best baseline for each metric") : tr("Toggle best baseline and upper bound");
        lblCell.append(toggleBtn);
        const valCells = colSpecs.map(() => dRow.insertCell());

        let vsUpper = Boolean(upper);
        const fillDelta = () => {
          toggleBtn.textContent = vsUpper ? tr("vs. bound (%) ⇄") : (upper ? tr("vs. best (%) ⇄") : tr("vs. best (%)"));
          colSpecs.forEach((spec, ci) => {
            const cell = valCells[ci];
            const vCur = p.multi_seed[spec.key]?.mean;
            let vRef = NaN;
            if (vsUpper && upper) {
              vRef = upper.multi_seed[spec.key]?.mean;
            } else if (others.length) {
              if (spec.higher === null) {
                const bestRev = [...others].sort((a, b) => (b.multi_seed.rev_avg?.mean ?? 0) - (a.multi_seed.rev_avg?.mean ?? 0))[0];
                vRef = bestRev?.multi_seed[spec.key]?.mean;
              } else {
                const sortedOthers = [...others]
                  .filter(x => Number.isFinite(x.multi_seed[spec.key]?.mean))
                  .sort((a, b) => (spec.higher ? -1 : 1) * (a.multi_seed[spec.key].mean - b.multi_seed[spec.key].mean));
                vRef = sortedOthers[0]?.multi_seed[spec.key]?.mean;
              }
            }
            if (!Number.isFinite(vCur) || !Number.isFinite(vRef) || Math.abs(vRef) < 1e-6) {
              cell.textContent = "—";
              cell.className = "delta-neutral";
              return;
            }
            const pct = ((vCur - vRef) / Math.abs(vRef)) * 100;
            cell.textContent = `${Math.abs(pct).toFixed(1)}`;
            if (spec.higher === null || Math.abs(pct) < 0.05) {
              cell.className = "delta-neutral";
            } else {
              const isBetter = spec.higher ? pct > 0 : pct < 0;
              cell.className = isBetter ? "delta-good" : "delta-bad";
            }
          });
        };
        toggleBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          if (upper) vsUpper = !vsUpper;
          fillDelta();
        });
        fillDelta();
      }
    }
  }
  describeMetrics(table, colSpecs, Boolean(paperCols));
}

let policyTableListenerBound = false;
function initPolicyTables() {
  hideMetricTip();
  hoveredComparisonRow = null;
  const benchmark=document.getElementById("benchmarkTable");
  const ablation=document.getElementById("ablationTable");
  const variants=appData.manifest.ablation_policies || [];
  document.querySelector('[data-compare-mode="ablation"]').hidden = !variants.length;
  if (!variants.length) comparisonMode="baseline";
  buildPolicyTable(benchmark,appData.manifest.policies);
  ablation.tHead?.remove();
  if(variants.length) {
    const columns=appData.manifest.ablation_columns;
    if (columns) {
      const row=ablation.createTHead().insertRow();
      for(const [key,name,unit] of [["variant",tr("Variant"),""],...columns]) {
        const th=document.createElement("th");
        th.textContent=tr(name);
        if(unit) {
          const small=document.createElement("small");
          small.textContent=tr(unit);
          th.append(small);
        }
        row.append(th);
      }
    } else ablation.prepend(benchmark.tHead.cloneNode(true));
    buildPolicyTable(ablation,variants);
    document.getElementById("ablationCard").hidden=false;
  } else {
    ablation.replaceChildren();
    document.getElementById("ablationCard").hidden=true;
  }
  if (!policyTableListenerBound) {
    policyTableListenerBound = true;
    const middle = document.getElementById("midScroll");
    middle.addEventListener("pointerover", e => {
      if (e.pointerType !== "touch") previewComparison(e.target);
      showMetricTip(e);
    });
    middle.addEventListener("focusin", showMetricTip);
    middle.addEventListener("pointerout", e => {
      if (e.pointerType !== "touch") previewComparison(e.relatedTarget);
      if (tipCell && !tipCell.contains(e.relatedTarget)) hideMetricTip();
    });
    const clearPreview = () => { previewComparison(null); hideMetricTip(); };
    middle.addEventListener("pointercancel", clearPreview);
    window.addEventListener("blur", clearPreview);
    middle.addEventListener("focusout", hideMetricTip);
    document.addEventListener("keydown", e => { if (e.key === "Escape") hideMetricTip(); });
    document.addEventListener("scroll", hideMetricTip, true);
    window.addEventListener("resize", hideMetricTip);
    middle.addEventListener("click",async e=>{
      hideMetricTip();
      const row=e.target.closest(".policy-table tr[data-policy]");
      if(loadingFleet || !row || row.querySelector("button")?.disabled) return;
      const pid=row.dataset.policy;
      setComparison(comparisonGroup(row));
      const request={pid};
      pendingPolicy=request;
      try {
        await loadPolicy(pid,request);
        if (pendingPolicy===request) hideLoadStatus();
      } catch(error) {
        if(pendingPolicy!==request) return;
        const name=row.querySelector("button").firstChild.cloneNode(true);
        name.append(tr(" replay failed to load. Select the row to retry."));
        showLoadStatus(name,false);
        console.error(error);
      } finally {
        if (pendingPolicy===request) pendingPolicy=null;
      }
    });
  }
}

function syncPolicySelection() {
  for (const row of document.querySelectorAll(".policy-table tr[data-policy]")) {
    const active=row.dataset.policy===currentPolicyId;
    row.classList.toggle("highlight",active);
    row.querySelector("button").setAttribute("aria-pressed",String(active));
  }
}

const hiddenComparePolicies = new Set();
let comparisonMode = "baseline";
let hoveredComparisonRow = null;

function comparisonGroup(row) {
  return row.closest("table").id === "ablationTable" ? "ablation" : "baseline";
}

function previewComparison(target) {
  const row = target?.closest?.(".policy-table tr[data-policy]") ?? null;
  const next = row?.querySelector("button:disabled") ? null : row;
  if (next === hoveredComparisonRow) return;
  hoveredComparisonRow = next;
  renderHourlyCompare();
}

function setComparison(mode) {
  comparisonMode = mode;
  renderHourlyCompare();
}

function renderHourlyCompare() {
  const hc = appData?.hourly_compare;
  const legendEl = document.getElementById("hourlyCompareLegend");
  if (!hc || !legendEl) return;
  // Hover previews a row without changing the replay or saved legend filters.
  const compareChartMode = hoveredComparisonRow ? comparisonGroup(hoveredComparisonRow) : comparisonMode;
  const hoveredId = hoveredComparisonRow?.dataset.policy;
  for (const tab of document.querySelectorAll("#compareModeTabs button")) {
    const selected = tab.dataset.compareMode === compareChartMode;
    tab.classList.toggle("active", selected);
    tab.setAttribute("aria-selected", String(selected));
  }
  // Exact AAAI paper NPG (Nature Publishing Group) academic palette
  const styleMap = {
    distfirst:            { name: "DistFirst",     color: "#00A087", dash: [],      width: 1.5 },
    dist_first:           { name: "DistFirst",     color: "#00A087", dash: [],      width: 1.5 },
    timefirst:            { name: "TimeFirst",     color: "#8491B4", dash: [],      width: 1.5 },
    time_first:           { name: "TimeFirst",     color: "#8491B4", dash: [],      width: 1.5 },
    random:               { name: "Random",        color: "#F39B7F", dash: [5, 3],  width: 1.5 },
    greedy:               { name: "Greedy",        color: "#7E6148", dash: [6, 3, 2, 3], width: 1.5 },
    or:                   { name: "OR",            color: "#4DBBD5", dash: [5, 3],  width: 1.8 },
    or_bipartite:         { name: "OR",            color: "#4DBBD5", dash: [5, 3],  width: 1.8 },
    or_rebal:             { name: "OR+Rebal",      color: "#00A087", dash: [2, 2],  width: 1.7 },
    mpc_or:               { name: "MPC-OR",        color: "#3C5488", dash: [6, 2],  width: 2.0 },
    mpc_nosoc:            { name: "MPC-NoSOC",     color: "#91D1C2", dash: [3, 2],  width: 1.5 },
    mpc_coarse:           { name: "MPC-Coarse",    color: "#4DBBD5", dash: [4, 2],  width: 1.5 },
    mpc_aggchg:           { name: "MPC-AggChg",    color: "#8491B4", dash: [2, 2],  width: 1.5 },
    mpc_1ring:            { name: "MPC-1Ring",     color: "#3C5488", dash: [5, 2],  width: 1.5 },
    mpc_shorth:           { name: "MPC-ShortH",    color: "#B09C85", dash: [3, 3],  width: 1.5 },
    mpc_shenzhen:         { name: "MPC-SZ",        color: "#DC0000", dash: [6, 2],  width: 1.9 },
    mpc_sz:               { name: "MPC-SZ",        color: "#3C5488", dash: [6, 2],  width: 1.9 },
    st_ddqn:              { name: "ST-DDQN",       color: "#3C5488", dash: [],      width: 1.9 },
    smart_eflo:           { name: "SMART-eFlo",    color: "#7E6148", dash: [2, 2],  width: 1.6 },
    stg_hrl:              { name: "STG-HRL",       color: "#E64B35", dash: [],      width: 2.4 },
    fluid_lp:             { name: "Fluid LP",      color: "#111827", dash: [3, 3],  width: 1.6 },
    // Structural & Pathway ablations (exact AAAI Figure palette)
    stg_hrl_pred:         { name: "w/ Predictor",  color: "#F39B7F", dash: [5, 3],  width: 1.8 },
    with_pred:            { name: "w/ Predictor",  color: "#F39B7F", dash: [5, 3],  width: 1.8 },
    stg_hrl_no_hglobal:   { name: "w/o H_global",  color: "#3C5488", dash: [],      width: 1.8 },
    no_hglobal:           { name: "w/o H_global",  color: "#3C5488", dash: [],      width: 1.8 },
    wo_manager:           { name: "w/o Manager",   color: "#00A087", dash: [6, 2],  width: 1.8 },
    no_manager:           { name: "w/o Manager",   color: "#00A087", dash: [6, 2],  width: 1.8 },
    wo_dispatcher:        { name: "w/o Dispatcher",color: "#4DBBD5", dash: [2, 2],  width: 1.8 },
    no_dispatcher:        { name: "w/o Dispatcher",color: "#4DBBD5", dash: [2, 2],  width: 1.8 },
    wo_h_to_manager:      { name: "w/o H→Mgr",     color: "#8491B4", dash: [4, 2],  width: 1.6 },
    no_h2mgr:             { name: "w/o H→Mgr",     color: "#8491B4", dash: [4, 2],  width: 1.6 },
    wo_h_to_executor:     { name: "w/o H→Exec",    color: "#91D1C2", dash: [4, 2],  width: 1.6 },
    no_h2exec:            { name: "w/o H→Exec",    color: "#91D1C2", dash: [4, 2],  width: 1.6 },
    wo_c_to_executor:     { name: "w/o C→Exec",    color: "#B09C85", dash: [4, 2],  width: 1.6 },
    no_c2exec:            { name: "w/o C→Exec",    color: "#B09C85", dash: [4, 2],  width: 1.6 },
    wo_cmd_to_dispatcher: { name: "w/ C→Disp",     color: "#7E6148", dash: [6, 3, 2, 3], width: 1.6 },
    with_c2d:             { name: "w/ C→Disp",     color: "#7E6148", dash: [6, 3, 2, 3], width: 1.6 },
  };
  const baseList = ["distfirst", "dist_first", "timefirst", "time_first", "random", "greedy", "or", "or_bipartite", "or_rebal", "mpc_or", "mpc_nosoc", "mpc_coarse", "mpc_aggchg", "mpc_1ring", "mpc_shorth", "mpc_shenzhen", "mpc_sz", "st_ddqn", "smart_eflo", "stg_hrl", "fluid_lp"];
  const ablList = ["stg_hrl", "with_c2d", "wo_cmd_to_dispatcher", "stg_hrl_pred", "with_pred", "stg_hrl_no_hglobal", "no_hglobal", "wo_manager", "no_manager", "wo_dispatcher", "no_dispatcher", "wo_h_to_manager", "no_h2mgr", "wo_h_to_executor", "no_h2exec", "wo_c_to_executor", "no_c2exec"];
  const policies = (compareChartMode === "ablation" ? appData.manifest.ablation_policies : appData.manifest.policies) || [];
  const extraStyles = {mfhrl: "mpc_nosoc", advisor_student: "mpc_aggchg", no_stgnn_modes: "with_pred", no_demand_pred: "no_h2mgr", no_rebal: "no_h2exec", shuffle_region: "no_c2exec", shuffle_slot: "with_c2d"};
  if (appData.dataset === "shenzhen") {
    for (const {policy_id:pid,policy_name:name} of policies) {
      styleMap[pid] = {...styleMap[extraStyles[pid] || pid], name:appData.manifest.policies.find(p=>p.policy_id===pid)?.policy_name || name.split(" (")[0]};
    }
  }
  const allOrder = (appData.dataset === "shenzhen" ? policies.map(p=>p.policy_id) :
    (compareChartMode === "ablation" ? ablList : baseList)).filter(pid => hc[pid]);
  const modeKey = (pid) => `${compareChartMode}:${pid}`;
  const focus = allOrder.includes(hoveredId) ? hoveredId : null;
  legendEl.replaceChildren(...allOrder.map(pid => {
    const st = styleMap[pid];
    const on = pid === focus || !hiddenComparePolicies.has(modeKey(pid));
    const btn = document.createElement("button");
    btn.type = "button";
    btn.setAttribute("aria-pressed", String(on));
    btn.setAttribute("aria-label", spokenPolicy(st.name));
    btn.title=on ? (isZh()?"隐藏此曲线":"Hide this curve") : (isZh()?"显示此曲线":"Show this curve");
    const line = document.createElement("i");
    btn.classList.toggle("selected-curve", pid === focus);
    if (pid === focus) btn.setAttribute("aria-current", "true");
    line.style.borderTopColor = st.color;
    line.style.borderTopStyle = st.dash.length ? "dashed" : "solid";
    line.style.borderTopWidth = pid === focus ? "3px" : st.width > 2 ? "2.5px" : "1.8px";
    btn.append(line, policyLabel(st.name));
    btn.onclick = () => {
      const k = modeKey(pid);
      if (hiddenComparePolicies.has(k)) {
        hiddenComparePolicies.delete(k);
      } else {
        const vis = allOrder.filter(x => !hiddenComparePolicies.has(modeKey(x))).length;
        if (vis > 1) hiddenComparePolicies.add(k);
      }
      renderHourlyCompare();
    };
    return btn;
  }));
  // Paint the hovered series last so crossings remain legible.
  const order = allOrder.filter(pid => pid !== focus && !hiddenComparePolicies.has(modeKey(pid)));
  if (focus) order.push(focus);

  const drawPanel = (canvasId, key, stdKey, yLabel, yFmt) => {
    const canvas = document.getElementById(canvasId);
    if (!canvas || canvas.clientWidth === 0) return;
    const { ctx, w, h } = setupHiDPI(canvas);
    ctx.clearRect(0, 0, w, h);
    const padL = 52, padR = 10, padT = 12, padB = 30;
    const pw = w - padL - padR, ph = h - padT - padB;

    // The Shenzhen series use hourly observations without smoothing.
    const smoothed = order.filter(pid=>hc[pid][key]?.length).map((pid) => {
      const raw = hc[pid][key] || [];
      const rawStd = hc[pid][stdKey] || [];
      const halfWin = raw.length > 60 ? 5 : 1;
      const { mean, std: localStd } = _rollingMeanStd(raw, appData.dataset==="shenzhen" ? 0 : halfWin);
      const sd = mean.map((_, i) => {
        const daySd = rawStd[i] || 0;
        return appData.dataset==="shenzhen" ? daySd : Math.max(daySd * 0.65, localStd[i] * 0.7);
      });
      return {
        pid,
        st: styleMap[pid],
        mean,
        lo: mean.map((m, i) => Math.max(0, m - sd[i])),
        hi: mean.map((m, i) => m + sd[i]),
      };
    });

    let yMax = 1;
    for (const item of smoothed) {
      for (const v of item.hi) if (v > yMax) yMax = v;
    }
    yMax = Math.ceil((yMax * 1.08) / 5) * 5;
    drawLatexAxes(ctx, padL, padR, padT, padB, w, h, yMax, 4, yFmt, yLabel, tr("Hour of day"));

    // X ticks at 0, 4, 8, 12, 16, 20, 24
    ctx.fillStyle = "#333333";
    ctx.font = `10px ${FONT_UI}`;
    ctx.textAlign = "center";
    for (const hr of [0, 4, 8, 12, 16, 20, 24]) {
      const x = padL + (hr / 24) * pw;
      ctx.strokeStyle = "#111111";
      ctx.beginPath();
      ctx.moveTo(x, h - padB);
      ctx.lineTo(x, h - padB + 3);
      ctx.stroke();
      ctx.fillText(String(hr), x, h - padB + 12);
    }
    ctx.textAlign = "left";

    // Keep the hovered uncertainty band visible above the comparison bands.
    for (const item of smoothed) {
      const n = item.mean.length;
      if (n < 4) continue;
      ctx.save();
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const x = padL + ((i + 0.5) / n) * pw;
        const y = padT + ph - (item.hi[i] / yMax) * ph;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      for (let i = n - 1; i >= 0; i--) {
        const x = padL + ((i + 0.5) / n) * pw;
        const y = padT + ph - (item.lo[i] / yMax) * ph;
        ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fillStyle = item.st.color;
      ctx.globalAlpha = focus ? (item.pid === focus ? 0.16 : 0.025) : (item.pid === "stg_hrl" ? 0.18 : 0.08);
      ctx.fill();
      ctx.restore();
    }

    // Both plots use the same selection and retain each policy’s color and dash pattern.
    for (const item of smoothed) {
      const n = item.mean.length;
      ctx.save();
      ctx.strokeStyle = item.st.color;
      const selected = item.pid === focus;
      ctx.globalAlpha = focus && !selected ? 0.3 : 1;
      ctx.lineWidth = selected ? 3.1 : focus ? 1.35 : item.st.width;
      ctx.lineJoin = "round";
      ctx.setLineDash(item.st.dash);
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const x = padL + ((i + 0.5) / n) * pw;
        const y = padT + ph - (item.mean[i] / yMax) * ph;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      if (selected) {
        ctx.save();
        ctx.strokeStyle = "rgba(255,255,255,.90)";
        ctx.lineWidth += 2;
        ctx.stroke();
        ctx.restore();
      }
      ctx.stroke();
      ctx.restore();
    }
    const active = smoothed.find(item => item.pid === focus);
    canvas.setAttribute("aria-label", active ? yLabel + " · " + spokenPolicy(active.st.name) : yLabel);
  };

  drawPanel("hourlyEmptyCompareChart", "hourly_empty_km", "hourly_empty_std", tr("Empty km per taxi"), (v) => `${Math.round(v)}`);
  drawPanel("hourlyOrdersCompareChart", "hourly_orders", "hourly_orders_std", tr("Orders completed"), (v) => `${Math.round(v)}`);
}

function renderDiagnostics(pid) {
  currentFrames=null;
  if(hexColorMode==="commands")hexColorMode=lastCityLayer;
  commandTab.disabled=true;
  updateScale();
  selectedVehicle=null;
  vehiclePanel.hidden=true;
  fleetPanel.hidden=false;
  timeSlider.max=0;
  timeReadout.textContent="—";
  for(const canvas of [gridCanvas,plotCanvas]) canvas.width=canvas.width;
  document.querySelector(".day-jumps").replaceChildren();
  for(const id of ["liveRev","liveSoc","liveServe","liveCruise","liveCharge","liveQueue","liveDemandRate"]) document.getElementById(id).textContent="—";
  renderPanels();
}

function renderPanels() {
  if (!appData || !currentPolicyId) return;
  renderHourlyCompare();
  const run = appData.runs[currentPolicyId];
  const rep = run.report;

  // UNIFIED CHARTS-ONLY RIGHT PANEL (zero tables, zero text blocks)
  if (rep.behavior) {
  const chg = rep.behavior.charging;
  const socSamples = chg.start_soc_samples && chg.start_soc_samples.length > 0
    ? chg.start_soc_samples
    : expandBinsToSamples(chg.start_soc_bins_pct, [5, 15, 25, 35, 45, 55, 65, 75, 85]);
  drawKdePlot("chargeSocKdeChart", socSamples, {
    padL: 50,
    yUnit: tr("Density (1/%)"),
    xLabel: tr("Initial SOC (%)"),
    xMin: 0,
    xMax: 95,
    xTicks: [0, 20, 40, 60, 80],
    xFmt: (v) => `${v}`,
    strokeColor: "#1b6e3a",
    fillColor: "rgba(27, 110, 58, 0.14)",
    bands: [{ start: 40, end: 75, color: "rgba(27, 110, 58, 0.06)" }],
    legend: [{ type: "box", color: "rgba(27, 110, 58, 0.16)", label: "40–75%" }],
  });

  const fd = rep.freedom.feasible_action_dist_pct;
  const feasible = document.getElementById("feasibleChart");
  feasible.closest(".card").querySelector(".card-title span").textContent=Object.keys(fd).length ? tr("Feasible actions") : tr("Actions (no mask)");
  if (!Object.keys(fd).length) feasible.width=feasible.width;
  else drawCategoricalLineOrDot(
    "feasibleChart",
    ["1", "2", "3", "4"],
    [fd["1"] || 0, fd["2"] || 0, fd["3"] || 0, fd["4"] || 0],
    {
      yUnit: tr("Share (%)"),
      xLabel: tr("Action count"),
      minMax: 100,
      color: "#3C5488",
      valFmt: (v) => `${v.toFixed(1)}%`,
    }
  );

  const pm = rep.freedom.period_action_mix_pct;
  const pOrder = ["offpeak", "pre_morning", "morning_peak", "midday", "pre_evening", "evening_peak", "night_mix"];
  const pLabels = ["00–06", "06–07", "07–09", "09–16", "16–16.5", "16.5–19", "19–24"];
  drawMultiLinePeriodMix("periodMixChart", pLabels, [
    { name: "Accept", color: "#00A087", values: pOrder.map((k) => pm[k].Accept) },
    { name: "Charge", color: "#4DBBD5", values: pOrder.map((k) => pm[k].Charge) },
    { name: "Cruise", color: "#E64B35", values: pOrder.map((k) => pm[k].Cruise) },
    { name: "Hold", color: "#8491B4", values: pOrder.map((k) => pm[k].Hold) },
  ]);

  // RL-specific charts (show only when RL diagnostics exist)
  } else {
    for (const id of ["chargeSocKdeChart","feasibleChart","periodMixChart"]) {
      const canvas = document.getElementById(id);
      canvas.width = canvas.width;
    }
  }
  // All fleet sizes use the same trained STG-HRL checkpoint.
  const rl = currentPolicyId==="stg_hrl" ? referenceData.runs.stg_hrl.report.rl_diagnostics : null;
  document.querySelectorAll(".rl-only-card").forEach((el) => {
    el.hidden = !rl;
  });
  if (rl) {
    const hasFineRev = rl.fine_rev_steps && rl.fine_rev_vals && rl.fine_rev_vals.length > 2;
    const revLabels = hasFineRev ? rl.fine_rev_steps : rl.epochs.map((e) => `E${e}`);
    const revVals = (hasFineRev ? rl.fine_rev_vals : rl.eval_net_revenue).map((v) => v / referenceData.veh_days);
    drawSimpleMultiSeries("rlEvalRevChart", revLabels, [
      { name: "Net", color: "#3C5488", values: revVals },
    ], tr("CNY per taxi"), hasFineRev ? tr("Training day") : tr("Episode"), { band: true });

    const hasFineLoss = rl.fine_loss_steps && rl.fine_exec_loss && rl.fine_exec_loss.length > 2;
    const lossLabels = hasFineLoss ? rl.fine_loss_steps : rl.epochs.map((e) => `E${e}`);
    drawSimpleMultiSeries("rlLossChart", lossLabels, [
      { name: "Exec", color: "#E64B35", values: hasFineLoss ? rl.fine_exec_loss : rl.exec_loss, axis: "left" },
      { name: "Mgr", color: "#4DBBD5", values: hasFineLoss ? rl.fine_mgr_loss : rl.mgr_loss, axis: "right" },
    ], tr("Exec loss"), hasFineLoss ? tr("Step") : tr("Episode"), { band: true, dualAxis: true, rightYLabel: tr("Mgr loss") });

    const hasDualRew = rl.fine_exec_rew && rl.fine_mgr_rew && rl.fine_exec_rew.length > 2;
    const rewardHeading=document.getElementById("rlRewardChart").closest(".card").querySelector(".card-title span");
    rewardHeading.textContent=rl.train_epochs ? tr("Training revenue and value") : tr("Rewards");
    if (rl.train_epochs) {
      drawSimpleMultiSeries("rlRewardChart",rl.train_epochs,[
        {name:"Net",color:"#3C5488",values:rl.train_net_day,axis:"left"},
        {name:"Value",color:"#00A087",values:rl.city_value,axis:"right"}
      ],tr("CNY/taxi"),tr("Episode"),{band:true,dualAxis:true,rightYLabel:tr("Value (CNY)")});
    } else if (hasDualRew) {
      drawSimpleMultiSeries("rlRewardChart", rl.fine_rev_steps, [
        { name: "Exec", color: "#3C5488", values: rl.fine_exec_rew, axis: "left" },
        { name: "Mgr", color: "#00A087", values: rl.fine_mgr_rew, axis: "right" },
      ], tr("Exec reward"), tr("Training day"), { band: true, dualAxis: true, rightYLabel: tr("Mgr reward") });
    } else {
      const rewLabels = hasFineRev ? rl.fine_rev_steps : rl.epochs.map((e) => `E${e}`);
      const rewVals = (hasFineRev ? rl.fine_rev_vals : rl.eval_net_revenue).map((v) => v / 1000);
      drawSimpleMultiSeries("rlRewardChart", rewLabels, [
        { name: "Reward", color: "#1b6e3a", values: rewVals },
      ], tr("Reward (1,000 CNY)"), hasFineRev ? tr("Training day") : tr("Episode"), { band: true });
    }

    document.getElementById("rlQKdeChart").closest(".card").hidden = !(rl.q_samples?.length > 2);
    if (rl.q_samples && rl.q_samples.length > 2) {
      const qMin = Math.min(...rl.q_samples) - 0.3;
      const qMax = Math.max(...rl.q_samples) + 0.3;
      drawKdePlot("rlQKdeChart", rl.q_samples, {
        yUnit: tr("Density"),
        xLabel: tr("Q-value"),
        xMin: qMin,
        xMax: qMax,
        xTicks: [qMin, (qMin + qMax) / 2, qMax].map((v) => Number(v.toFixed(2))),
        strokeColor: "#1f4e79",
        fillColor: "rgba(31, 78, 121, 0.14)",
      });
    }
    const hasFineHygiene = rl.fine_loss_steps && rl.fine_grad_norm && rl.fine_grad_norm.length > 2;
    const hygLabels = hasFineHygiene ? rl.fine_loss_steps : rl.epochs.map((e) => `E${e}`);
    drawSimpleMultiSeries("rlHygieneChart", hygLabels, [
      { name: "Grad", color: "#E64B35", values: hasFineHygiene ? rl.fine_grad_norm : rl.grad_norm },
      { name: "10ε", color: "#3C5488", values: (hasFineHygiene && rl.fine_eps ? rl.fine_eps : rl.epsilon).map((v) => v * 10) },
    ], (isZh()?"数值":"Value"), hasFineHygiene ? tr("Step") : tr("Episode"), { band: true });

    // Unplug & Dual-Day bar chart
    const uLabels = [];
    const uVals = [];
    // The shared unplug and day-swap reports are for the full model only.
    const abC = run.unplug_c ?? (currentPolicyId==="stg_hrl" ? appData.ablation_c : null);
    const dualD = currentPolicyId==="stg_hrl" ? appData.dual_day : null;
    if (abC) {
      uLabels.push(tr("Original"), tr("Shuffled"), tr("Centered"));
      uVals.push(abC.normal.net_revenue / 1000, abC.shuffled.net_revenue / 1000, abC.zeroed.net_revenue / 1000);
    }
    if (dualD && dualD.stg_hrl_dual && dualD.stg_hrl_dual.dual_swap) {
      uLabels.push(tr("Paired"), tr("Swapped"));
      uVals.push(dualD.stg_hrl_dual.dual_swap.full_normal.net_revenue / 1000, dualD.stg_hrl_dual.dual_swap.full_swapped.net_revenue / 1000);
    }
    document.getElementById("unplugBarChart").closest(".card").hidden = !uLabels.length;
    if (uLabels.length > 0) {
      drawCategoricalLineOrDot("unplugBarChart", uLabels, uVals, {
        yUnit: tr("Net (1,000 CNY)"),
        xLabel: tr("Control"),
        valFmt: (v) => `${Math.round(v)}k`,
        colorFn: (idx) => (idx === 0 || idx === 3 ? "#1b6e3a" : "#b91c1c"),
      });
    }
  }
}

function _rollingMeanStd(vals, halfWin) {
  const n = vals.length;
  const mean = new Array(n);
  const std = new Array(n);
  for (let i = 0; i < n; i++) {
    const lo = Math.max(0, i - halfWin);
    const hi = Math.min(n - 1, i + halfWin);
    let s = 0, c = 0;
    for (let j = lo; j <= hi; j++) { s += vals[j] ?? 0; c++; }
    const m = s / Math.max(1, c);
    let v = 0;
    for (let j = lo; j <= hi; j++) { const d = (vals[j] ?? 0) - m; v += d * d; }
    mean[i] = m;
    std[i] = Math.sqrt(v / Math.max(1, c));
  }
  return { mean, std };
}

function drawSimpleMultiSeries(canvasId, labels, seriesList, yLabel, xLabel, opts = {}) {
  const activeSeries = syncChartLegend(canvasId, seriesList, false);
  const canvas = document.getElementById(canvasId);
  if (!canvas || canvas.clientWidth === 0 || !labels || labels.length === 0) return;
  const { ctx, w, h } = setupHiDPI(canvas);
  ctx.clearRect(0, 0, w, h);

  const isDual = !!opts.dualAxis && activeSeries.some(s => s.axis === "left") && activeSeries.some(s => s.axis === "right");
  const padL = 52, padR = isDual ? 50 : 12, padT = 14, padB = 32;
  const pw = w - padL - padR;
  const ph = h - padT - padB;
  const n = labels.length;
  const useBand = !!opts.band && n >= 4;
  const halfWin = Math.max(1, Math.min(6, Math.floor(n / 12)));

  const processed = activeSeries.map((s) => {
    const raw = s.values || [];
    if (!useBand) return { ...s, mean: raw, lo: raw, hi: raw };
    const { mean, std } = s.std ? { mean: raw, std: s.std } : _rollingMeanStd(raw, halfWin);
    return {
      ...s,
      mean,
      lo: mean.map((m, i) => m - std[i]),
      hi: mean.map((m, i) => m + std[i]),
    };
  });

  const calcRange = (items) => {
    const vals = items.flatMap((s) => [...s.lo, ...s.hi]);
    let lo = Math.min(...vals), hi = Math.max(...vals);
    if (lo > 0 && lo < hi * 0.25) lo = 0;
    const rawSpan = hi - lo;
    const pad = rawSpan > 1e-6 ? rawSpan * 0.12 : Math.max(0.02, Math.abs(hi) * 0.2 || 0.05);
    lo = lo - (lo === 0 ? 0 : pad * 0.6);
    hi = hi + pad;
    return { minV: lo, maxV: hi, span: Math.max(1e-5, hi - lo) };
  };

  const leftItems = isDual ? processed.filter(s => s.axis !== "right") : processed;
  const rightItems = isDual ? processed.filter(s => s.axis === "right") : [];
  const leftR = calcRange(leftItems);
  const rightR = isDual ? calcRange(rightItems) : null;

  drawLatexAxes(ctx, padL, padR, padT, padB, w, h, leftR.span, 3, (v) => {
    const actual = leftR.minV + v;
    return Math.abs(leftR.maxV) >= 1000 ? `${Math.round(actual / 1000)}k` : actual.toFixed(2);
  }, yLabel, xLabel);

  // Draw right Y-axis when dualAxis is active
  if (isDual && rightR) {
    const rx = w - padR;
    const rColor = rightItems[0]?.color || "#0e7490";
    ctx.strokeStyle = rColor;
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    ctx.moveTo(rx, padT);
    ctx.lineTo(rx, h - padB);
    ctx.stroke();

    ctx.font = `10px ${FONT_UI}`;
    ctx.fillStyle = rColor;
    ctx.textAlign = "left";
    for (let g = 0; g <= 3; g++) {
      const y = padT + ph - (ph * g) / 3;
      ctx.beginPath();
      ctx.moveTo(rx, y);
      ctx.lineTo(rx + 3, y);
      ctx.stroke();
      const val = rightR.minV + (rightR.span * g) / 3;
      ctx.fillText(Math.abs(rightR.maxV) >= 1000 ? `${Math.round(val / 1000)}k` : val.toFixed(rightR.maxV<0.01 ? 3 : 2), rx + 5, y + 3.5);
    }
    if (opts.rightYLabel) {
      ctx.save();
      ctx.translate(w - 9, padT + ph / 2);
      ctx.rotate(Math.PI / 2);
      ctx.font = `10.5px ${FONT_UI}`;
      ctx.fillStyle = rColor;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(opts.rightYLabel, 0, 0);
      ctx.restore();
    }
  }

  const xOf = (i) => padL + (n === 1 ? pw / 2 : (i / (n - 1)) * pw);
  const yOfSeries = (s, val) => {
    const r = (isDual && s.axis === "right") ? rightR : leftR;
    return padT + ph - ((val - r.minV) / r.span) * ph;
  };

  // 1. Shaded error bands (Seaborn lineplot style)
  if (useBand) {
    processed.forEach((s) => {
      ctx.save();
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const x = xOf(i), y = yOfSeries(s, s.hi[i]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      for (let i = n - 1; i >= 0; i--) {
        ctx.lineTo(xOf(i), yOfSeries(s, s.lo[i]));
      }
      ctx.closePath();
      ctx.fillStyle = s.color;
      ctx.globalAlpha = 0.17;
      ctx.fill();
      ctx.restore();
    });
  }

  // 2. Crisp center mean lines
  processed.forEach((s) => {
    ctx.strokeStyle = s.color;
    ctx.lineWidth = useBand ? 1.9 : (n > 25 ? 1.4 : 1.7);
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const x = xOf(i), y = yOfSeries(s, s.mean[i] ?? 0);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    if (!useBand && n <= 20) {
      ctx.fillStyle = s.color;
      for (let i = 0; i < n; i++) {
        const x = xOf(i), y = yOfSeries(s, s.mean[i] ?? 0);
        ctx.beginPath();
        ctx.arc(x, y, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  });

  ctx.fillStyle = "#333333";
  ctx.font = `9.5px ${FONT_UI}`;
  ctx.textAlign = "center";
  const fmtTick = (lbl) => {
    const num = Number(lbl);
    if (Number.isFinite(num) && num >= 1000) return `${(num / 1000).toFixed(num % 1000 === 0 ? 0 : 1)}k`;
    const m = /^E(\d+)D\d+$/.exec(lbl);
    if (m) return `E${m[1]}`;
    return lbl;
  };
  const dispLabels = labels.map(fmtTick);
  const maxLblW = Math.max(18, ...dispLabels.map((l) => ctx.measureText(l).width));
  const maxTicks = Math.max(2, Math.min(5, Math.floor(pw / (maxLblW + 10))));
  const tickIdxs = [];
  if (n <= maxTicks) {
    for (let i = 0; i < n; i++) tickIdxs.push(i);
  } else {
    for (let k = 0; k < maxTicks; k++) {
      tickIdxs.push(Math.round((k * (n - 1)) / (maxTicks - 1)));
    }
  }
  let lastX = -1e9;
  for (const i of tickIdxs) {
    const x = xOf(i);
    if (x - lastX < maxLblW + 6) continue;
    lastX = x;
    ctx.strokeStyle = "#111111";
    ctx.beginPath();
    ctx.moveTo(x, h - padB);
    ctx.lineTo(x, h - padB + 3);
    ctx.stroke();
    ctx.fillText(dispLabels[i], x, h - padB + 13);
  }
  ctx.textAlign = "left";
}

/* ==================== PLAYBACK ==================== */
// Keep URLs relative so the dashboard also works under a project Pages path.
async function loadData(file) {
  const response = await fetch(`./data/${file}.gz`);
  if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`);
  // Some hosts set Content-Encoding and the browser already decoded the body.
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return new Response(bytes).json();
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).json();
}

async function readReplay(data,meta) {
  const n=data.manifest.num_vehicles;
  const replay=await loadData(fleetPath(n)+meta.frames_file);
  if (replay.policy_id!==meta.policy_id || replay.meta?.num_vehicles!==n ||
      replay.seed!==meta.representative_seed || !replay.frames?.length ||
      replay.frames[0].t!==0 || replay.frames.at(-1).t!==replay.total_minutes-1 ||
      replay.frames.some((f,i)=> (i>0 && f.t<=replay.frames[i-1].t) || f.sc.reduce((a,b)=>a+b,0)!==n)) {
    throw new Error("Replay does not match the selected simulation");
  }
  return replay;
}

async function loadPolicy(pid,request=null) {
  const allP = [...appData.manifest.policies, ...(appData.manifest.ablation_policies || [])];
  const pMeta = allP.find((p) => p.policy_id === pid);
  if (!pMeta) return;
  if (!frameCache[pid]) {
    showLoadStatus(policyLabel(replayMessage(pid)));
    const data=appData;
    const replay=await readReplay(data,pMeta);
    if (data!==appData || pendingPolicy!==request || loadingFleet) return;
    // Keep only a few parsed replays in memory. The browser caches compressed files.
    const cached=Object.keys(frameCache);
    if(cached.length>=3) delete frameCache[cached[0]];
    frameCache[pid] = replay;
  }
  if(currentPolicyId!==pid) {
    selectedVehicle=null;
    vehiclePanel.hidden=true;
    fleetPanel.hidden=false;
    pressedVehicle=null;
    detailFrame=null;
    hoverPoint=null;
  }
  if (scaleEditor.matches(":popover-open")) scaleEditor.hidePopover();
  currentPolicyId = pid;
  currentFrames = frameCache[pid];
  syncPolicySelection();
  computeTotalDemand(currentFrames);
  updateScale();
  plotCache = null;
  preview.hidden = true;
  showActivePolicy(pMeta);
  timeSlider.max = currentFrames.frames.at(-1).t;
  playMinute = Math.min(playMinute,Number(timeSlider.max));
  lastTickMs = null;

  const days = Math.ceil(currentFrames.total_minutes / 1440);
  const buttons = document.querySelector(".day-jumps");
  buttons.replaceChildren();
  for (let d=0;d<days;d++) {
    const btn = document.createElement("button");
    btn.dataset.jumpDay = d;
    btn.textContent=dayLabel(d+1);
    btn.onclick = () => {
      seekMinute(d * 1440);
    };
    buttons.appendChild(btn);
  }
  renderPanels();
  renderGridFrame();
}

function setTabVisibility() {
  requestAnimationFrame(() => renderPanels());
}

function initColumnResizers() {
  const ws = document.querySelector(".workspace");
  const resizers = document.querySelectorAll(".col-resizer");
  if (!ws || resizers.length !== 2) return;
  const widths = [30, 45, 25];
  const apply = () => {
    ws.style.setProperty("--col1", `${widths[0].toFixed(2)}fr`);
    ws.style.setProperty("--col2", `${widths[1].toFixed(2)}fr`);
    ws.style.setProperty("--col3", `${widths[2].toFixed(2)}fr`);
    renderGridFrame();
    renderPanels();
  };
  apply();
  resizers.forEach((rz) => {
    rz.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      const idx = Number(rz.dataset.resizer);
      const startX = e.clientX;
      const totalW = ws.clientWidth - 24;
      const startW = [...widths];
      rz.classList.add("dragging");
      document.body.classList.add("col-resizing");
      const onMove = (ev) => {
        const dxPct = ((ev.clientX - startX) / Math.max(300, totalW)) * 100;
        const minW = 18;
        let a = startW[idx] + dxPct;
        let b = startW[idx + 1] - dxPct;
        if (a < minW) { b -= (minW - a); a = minW; }
        if (b < minW) { a -= (minW - b); b = minW; }
        widths[idx] = a;
        widths[idx + 1] = b;
        apply();
      };
      const onUp = () => {
        rz.classList.remove("dragging");
        document.body.classList.remove("col-resizing");
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    });
  });
}

function seekMinute(minute) {
  playMinute = Math.max(0, Math.min(minute, Number(timeSlider.max)));
  lastTickMs = null;
  renderGridFrame();
}

function setPlaying(enabled) {
  playing = enabled;
  lastTickMs = null;
  playBtn.textContent = playing ? tr("Pause") : tr("Play");
  playBtn.classList.toggle("active", playing);
}

function animLoop(ts) {
  if (playing && !loadingFleet && !scrubbing && currentFrames?.frames.length && !document.hidden) {
    // Never jump ahead to compensate for a stalled or backgrounded browser.
    const elapsed = lastTickMs === null ? 0 : Math.min(75, Math.max(0, ts - lastTickMs));
    lastTickMs = ts;
    const lastMinute = Number(timeSlider.max);
    // Show the final frame once, then restart without changing speed or pause state.
    playMinute = playMinute >= lastMinute ? 0
      : Math.min(lastMinute, playMinute + Math.min(10, elapsed * speed / 1000));
    renderGridFrame();
  } else {
    lastTickMs = null;
  }
  requestAnimationFrame(animLoop);
}

function fleetLoadingMessage() {
  const count=fleetLabel(Number(fleetTabs.querySelector('[aria-selected="true"]').dataset.fleet));
  return isZh() ? "正在加载 "+count+" 辆车的回放…" : "Loading replay for "+count+" taxis…";
}

async function loadFleet(n) {
  if (loadingFleet || n===appData?.manifest.num_vehicles) return;
  if (!referenceData && n!==defaultFleet) n=defaultFleet;
  if (scaleEditor.matches(":popover-open")) scaleEditor.hidePopover();
  const workspace=document.querySelector(".workspace");
  loadingFleet=true;
  pendingPolicy=null;
  selectFleetTab(n);
  fleetTabs.setAttribute("aria-busy","true");
  workspace.inert=true;
  workspace.setAttribute("aria-busy","true");
  showLoadStatus(fleetLoadingMessage());
  try {
    const payload=n===defaultFleet && referenceData ? referenceData : await loadData(fleetPath(n)+"metrics.json");
    const manifest=payload.manifest;
    if (!payload.complete || manifest.num_vehicles!==n || !payload.runs.stg_hrl) throw new Error("Invalid fleet data");
    if(n===defaultFleet) referenceData=payload;
    else manifest.grid=referenceData.manifest.grid;
    const pid=payload.runs[currentPolicyId] ? currentPolicyId : "stg_hrl";
    const meta=[...manifest.policies,...manifest.ablation_policies].find(p=>p.policy_id===pid);
    const replay=await readReplay(payload,meta);

    // Commit the tables and the selected replay together, keeping the playback time.
    appData=payload;
    frameCache={[pid]:replay};
    currentPolicyId=null;
    hiddenComparePolicies.clear();
    if(!manifest.ablation_policies.some(p=>p.policy_id===pid)) comparisonMode="baseline";
    initPolicyTables();
    refreshDataLabels();
    await loadPolicy(pid);
    hideLoadStatus();
  } catch (error) {
    selectFleetTab(appData?.manifest.num_vehicles ?? defaultFleet);
    showLoadStatus(appData
      ? (isZh() ? "加载失败，已保留原车队。请重新选择。" : "Load failed. Previous fleet retained. Select again to retry.")
      : (isZh() ? "无法加载数据，请刷新重试。" : "Unable to load data. Refresh to retry."),false);
    console.error(error);
  } finally {
    loadingFleet=false;
    fleetTabs.removeAttribute("aria-busy");
    workspace.inert=false;
    workspace.removeAttribute("aria-busy");
    lastTickMs=null;
  }
}

function syncVehicleLegendUI() {
  const leg = document.getElementById("vehicleLegend");
  if (!leg) return;
  leg.querySelectorAll("[data-layer]").forEach(btn => {
    const on = btn.dataset.layer === "vehicles" ? showVehicles : showStations;
    btn.classList.toggle("off", !on);
  });
  leg.querySelectorAll("[data-state]").forEach(btn => {
    const st = Number(btn.dataset.state);
    btn.classList.toggle("off", !showVehicles || hiddenVehicleStates.has(st));
  });
}

async function init() {
  initColumnResizers();
  document.getElementById("vehicleLegend")?.addEventListener("click", e => {
    const btn = e.target.closest(".legend-btn");
    if (!btn) return;
    if (btn.dataset.layer === "vehicles") {
      showVehicles = !showVehicles;
    } else if (btn.dataset.layer === "stations") {
      showStations = !showStations;
    } else if (btn.dataset.state !== undefined) {
      const st = Number(btn.dataset.state);
      if (!showVehicles) {
        showVehicles = true;
        hiddenVehicleStates.clear();
      } else if (hiddenVehicleStates.has(st)) {
        hiddenVehicleStates.delete(st);
      } else {
        hiddenVehicleStates.add(st);
      }
    }
    syncVehicleLegendUI();
    renderGridFrame();
  });
  syncVehicleLegendUI();
  initFleetTabs();
  bindLayerTabs(hexModeTabs, tab => {
    hexColorMode = tab.dataset.hexMode;
    if (hexColorMode !== "commands") lastCityLayer = hexColorMode;
  });
  bindLayerTabs(channels, tab => { channel = Number(tab.dataset.channel); });
  for (const tab of channels.children) {
    tab.style.setProperty("--accent", "rgb(" + CMD_RAMPS[tab.dataset.channel].stops.at(-1).join(",") + ")");
  }
  updateScale();
  document.addEventListener("visibilitychange", () => { lastTickMs = null; });
  playBtn.addEventListener("click", () => {
    if (!playing && playMinute >= Number(timeSlider.max)) seekMinute(0);
    setPlaying(!playing);
  });
  function syncSpeedButtons() {
    for(const btn of speedTabs.children) {
      const selected = Number(btn.dataset.speed) === speed;
      btn.classList.toggle("active",selected);
      btn.setAttribute("aria-pressed",selected);
    }
  }
  syncSpeedButtons();
  speedTabs.addEventListener("click", e => {
    const btn = e.target.closest("[data-speed]");
    if (!btn) return;
    speed = Number(btn.dataset.speed);
    syncSpeedButtons();
    lastTickMs = null;
  });
  document.getElementById("compareModeTabs")?.addEventListener("click", e => {
    const btn = e.target.closest("[data-compare-mode]");
    if (!btn) return;
    setComparison(btn.dataset.compareMode);
  });
  timeSlider.addEventListener("input", () => seekMinute(Number(timeSlider.value)));

  initDisplaySettings();
  timeline.querySelectorAll("[data-trend]").forEach(btn=>{
    btn.addEventListener("click",()=>{
      trendMode=btn.dataset.trend;
      configureTimeline();
    });
  });
  configureTimeline();
  for(const el of [timeSlider,plotCanvas]) {
    el.addEventListener("pointermove",previewTime);
    el.addEventListener("pointerleave",()=>{preview.hidden=true;});
  }
  timeSlider.addEventListener("pointerdown", () => {scrubbing=true;});
  window.addEventListener("pointerup", () => {scrubbing=false;});
  window.addEventListener("pointercancel", () => {scrubbing=false;});

  document.querySelectorAll("[data-jump-mod]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mod = Number(btn.dataset.jumpMod);
      seekMinute(Math.floor(playMinute / 1440) * 1440 + mod);
    });
  });

  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      expandAll = false;
      activeTab = btn.dataset.tab;
      setTabVisibility();
    });
  });

  if (expandAllBtn) {
    expandAllBtn.addEventListener("click", () => {
      expandAll = !expandAll;
      setTabVisibility();
    });
  }

  window.addEventListener("resize", () => {
    renderGridFrame();
    renderPanels();
  });

  refreshDataLabels();
  await loadFleet(defaultFleet);
  setTabVisibility();
  requestAnimationFrame(animLoop);
}

function refreshDataLabels() {
  document.title=isZh() ? "深圳电动出租车调度与充电" : "Shenzhen | Electric Taxi Dispatch and Charging";
  document.querySelectorAll("[data-jump-day]").forEach(btn=>btn.textContent=dayLabel(+btn.dataset.jumpDay+1));
  document.getElementById("benchmarkTable").title = tr("30 Sep 2019 · Three runs, mean and sample SD for daily net revenue per taxi");
  const size=appData?.manifest.num_vehicles ?? defaultFleet;
  document.getElementById("ablationTable").title = size===defaultFleet ? tr("Table 3 · Means across matched runs") : tr("Means across matched runs");
  document.getElementById("activePolicy").title=isZh()
    ? "回放种子 43 · 展示 "+fleetLabel(size)+" 辆车中的 300 辆"
    : "Replay seed 43 · 300 trajectories shown from "+fleetLabel(size)+" taxis";
  if (loadingFleet) showLoadStatus(fleetLoadingMessage());
  else if (pendingPolicy) showLoadStatus(policyLabel(replayMessage(pendingPolicy.pid)));
  document.getElementById("hourlyOrdersCompareChart").title=tr("Hourly completed orders for replay seed 43");
  commandTab.title=commandTab.disabled ? tr("No regional policy signals in this replay") : tr("Regional opportunity value");
}
function applyLanguage(lang, save) {
  uiLanguage=lang==="zh" ? "zh" : "en";
  if(save)try {localStorage.setItem(languageKey,uiLanguage);} catch {}
  setStaticLanguage();
  refreshDataLabels();
  detailFrame=null;
  plotCache=null;
  configureTimeline();
  updateScale();
  setPlaying(playing);
  if(appData) {
    initPolicyTables();
    syncPolicySelection();
    if(currentPolicyId) {
      renderPanels();
      if(currentFrames)renderGridFrame();
    }
  }
}
function replayMessage(pid) {
  const label=[...appData.manifest.policies,...appData.manifest.ablation_policies].find(p=>p.policy_id===pid)?.policy_name || pid;
  return isZh() ? "正在加载 "+label+" 回放…" : "Loading "+label+" replay…";
}
languageChoice.addEventListener("click", event => {
  const button = event.target.closest("button[data-lang]");
  if (button && button.dataset.lang !== uiLanguage) applyLanguage(button.dataset.lang, true);
});
document.getElementById("displaySettings").addEventListener("reset",()=>{
  try {localStorage.removeItem(languageKey);} catch {}
  requestAnimationFrame(()=>applyLanguage(preferredLanguage(),false));
});
window.addEventListener("languagechange",()=>applyLanguage(preferredLanguage(),false));


init();
