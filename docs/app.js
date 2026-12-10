const $ = (id) => document.getElementById(id);

const VALID_EXT = [".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff"];
const ASPECT_PRESETS = {
  "16:9": { "1080p": [1920, 1080], "1440p": [2560, 1440], "4k": [3840, 2160] },
  "9:16": { "1080p": [1080, 1920], "1440p": [1440, 2560], "4k": [2160, 3840] },
  "4:3": { "1080p": [1600, 1200], "1440p": [2160, 1620], "4k": [3200, 2400] },
  "3:4": { "1080p": [1200, 1600], "1440p": [1620, 2160], "4k": [2400, 3200] },
  "1:1": { "1080p": [1440, 1440], "1440p": [1920, 1920], "4k": [2880, 2880] },
  "4:5": { "1080p": [1280, 1600], "1440p": [1600, 2000], "4k": [2400, 3000] },
  "3:2": { "1080p": [1800, 1200], "1440p": [2400, 1600], "4k": [3600, 2400] },
  "2:3": { "1080p": [1200, 1800], "1440p": [1600, 2400], "4k": [2400, 3600] },
  "21:9": { "1080p": [2520, 1080], "1440p": [3360, 1440], "4k": [5040, 2160] },
};
const MIX_ASPECT_POOL = ["16:9", "9:16", "4:3", "3:4", "1:1", "4:5", "3:2", "2:3"];
function resolveCanvasSize(aspectRatio, resolution) {
  const tier = ["1080p", "1440p", "4k"].includes(resolution) ? resolution : "1080p";
  const table = ASPECT_PRESETS[aspectRatio] || ASPECT_PRESETS["16:9"];
  return table[tier];
}
const CURATED_PASTELS = [
  [252, 228, 236], [227, 242, 253], [232, 245, 233], [243, 229, 245],
  [255, 243, 224], [255, 249, 196], [224, 247, 250], [251, 233, 231],
  [237, 231, 246], [241, 248, 233], [255, 235, 238], [232, 234, 246],
];

let sourceMode = "folder";
let orderMode = "random"; // "random" | "sequential"
let selectedFiles = [];
let outputDirHandle = null;
let cancelRequested = false;
let isRunning = false;
let generatedOutputs = []; // { filename, blob, url }

// ---- Mobile & In-App Browser Detection ----
function isMobileDevice() {
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "");
}

function isIOSDevice() {
  return /iPhone|iPad|iPod/i.test(navigator.userAgent || "");
}

function isAndroidDevice() {
  return /Android/i.test(navigator.userAgent || "");
}

function detectInAppBrowser() {
  const ua = navigator.userAgent || "";
  if (/Line\//i.test(ua)) return "LINE";
  if (/FBAN|FBAV|FB_IAB|FBIOS|Messenger/i.test(ua)) return "Facebook / Messenger";
  if (/Instagram/i.test(ua)) return "Instagram";
  if (/BytedanceWebview|TikTok|musical_ly/i.test(ua)) return "TikTok";
  if (/MicroMessenger/i.test(ua)) return "WeChat";
  if (/Zalo/i.test(ua)) return "Zalo";
  if (/Twitter|TwitterAndroid/i.test(ua)) return "X (Twitter)";
  if (/; wv\)/i.test(ua)) return "In-App WebView";
  return null;
}

function buildDefaultBrowserUrl() {
  const cleanUrl = new URL(window.location.href);
  cleanUrl.searchParams.delete("openExternalBrowser");
  const raw = cleanUrl.toString();
  if (isAndroidDevice()) {
    const stripped = raw.replace(/^https?:\/\//i, "");
    // Generic VIEW+BROWSABLE intent opens the phone's system Default Browser (not hardcoded to one app)
    return `intent://${stripped}#Intent;scheme=https;action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;end`;
  }
  if (isIOSDevice()) {
    return raw.replace(/^https:\/\//i, "x-safari-https://");
  }
  return raw;
}

function handleMobileEnvironment() {
  const inApp = detectInAppBrowser();
  const url = new URL(window.location.href);

  // 1. LINE official external browser parameter
  if (inApp === "LINE" && !url.searchParams.has("openExternalBrowser")) {
    url.searchParams.set("openExternalBrowser", "1");
    window.location.replace(url.toString());
    return;
  }

  // 2. Enforce opening in mobile's default browser when opened from Facebook / IG / TikTok / other in-app WebViews
  if (inApp && isMobileDevice()) {
    $("inappName").textContent = inApp;
    $("inappGate").classList.remove("hidden");

    const extTarget = buildDefaultBrowserUrl();
    // Auto-attempt default browser launch once per session on Android WebViews
    if (isAndroidDevice()) {
      try {
        if (!sessionStorage.getItem("sumpic_ext_tried")) {
          sessionStorage.setItem("sumpic_ext_tried", "1");
          window.location.href = extTarget;
        }
      } catch (_) {}
    }

    $("openExtBrowserBtn").addEventListener("click", () => {
      window.location.href = extTarget;
      setTimeout(() => {
        window.open(window.location.origin + window.location.pathname, "_blank");
      }, 400);
    });

    $("copyUrlBtn").addEventListener("click", async () => {
      const shareUrl = window.location.origin + window.location.pathname;
      try {
        await navigator.clipboard.writeText(shareUrl);
        $("copyUrlBtn").textContent = "คัดลอกลิงก์แล้ว ✓ นำไปวางในเบราว์เซอร์ได้เลย";
      } catch (_) {
        prompt("คัดลอกลิงก์นี้ไปเปิดในเบราว์เซอร์มือถือ:", shareUrl);
      }
    });
  }

  // Check directory picker availability (desktop Chrome/Edge or supported Android browsers)
  const supportsDirPicker = typeof window.showDirectoryPicker === "function";
  if (!supportsDirPicker || isMobileDevice()) {
    switchSourceTab("drop");
    if (!supportsDirPicker) {
      $("tabFolder").classList.add("hidden");
    }
    if (isMobileDevice()) {
      $("outputFormat").value = "jpg";
      $("saveModeText").textContent = supportsDirPicker
        ? "กดเลือกโฟลเดอร์ปลายทาง หรือบันทึกเป็นไฟล์ภาพทีละรูป"
        : "ดาวน์โหลดเป็นไฟล์ภาพ (.jpg/.png) ลงเครื่องทีละรูปโดยตรง";
    }
  }
}

// ---- Usage Stats & Activity Log (Global Counter + Local Scrollable Log) ----
const COUNTER_NS = "ncsc8650_sumpichamm";
const LOG_STORAGE_KEY = "sumpic_usage_logs_v1";
const LOCAL_COUNTS_KEY = "sumpic_local_counts_v1";

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

function loadLocalCounts() {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_COUNTS_KEY) || "{}") || {};
  } catch (_) {
    return {};
  }
}

function bumpLocalCount(key) {
  const cur = loadLocalCounts();
  cur[key] = (Number(cur[key]) || 0) + 1;
  try {
    localStorage.setItem(LOCAL_COUNTS_KEY, JSON.stringify(cur));
  } catch (_) {}
  return cur[key];
}

function appendUsageLog(event, detail) {
  const now = new Date();
  const ts = `${now.toLocaleDateString("th-TH")} ${now.toLocaleTimeString("th-TH", { hour12: false })}`;
  let logs = [];
  try {
    logs = JSON.parse(localStorage.getItem(LOG_STORAGE_KEY) || "[]") || [];
  } catch (_) {
    logs = [];
  }
  logs.unshift({ ts, event, detail });
  if (logs.length > 150) logs = logs.slice(0, 150);
  try {
    localStorage.setItem(LOG_STORAGE_KEY, JSON.stringify(logs));
  } catch (_) {}
  renderStatsLogs(logs);
}

function renderStatsLogs(logs) {
  const list = $("statsLogList");
  if (!list) return;
  if (!logs || !logs.length) {
    list.innerHTML = '<div class="stats-log-empty">ยังไม่มีรายการ Log</div>';
    return;
  }
  list.innerHTML = logs
    .map(
      (item) => `
      <div class="stats-log-item">
        <div class="stats-log-top">
          <span>${escapeHtml(item.event)}</span>
          <span class="stats-log-ts">${escapeHtml(item.ts)}</span>
        </div>
        <div class="stats-log-detail">${escapeHtml(item.detail)}</div>
      </div>`
    )
    .join("");
}

let visitHitPromise = null;

async function counterApi(action, key) {
  const res = await fetch(`https://abacus.jasoncameron.dev/${action}/${COUNTER_NS}/${key}`, { cache: "no-store" });
  if (action === "get" && res.status === 404) {
    return 0;
  }
  if (!res.ok) throw new Error("Counter unavailable");
  const data = await res.json();
  return Number(data.value || 0);
}

async function refreshGlobalStats() {
  if (visitHitPromise) {
    try { await visitHitPromise; } catch (_) {}
  }
  const localCounts = loadLocalCounts();
  try {
    const logs = JSON.parse(localStorage.getItem(LOG_STORAGE_KEY) || "[]") || [];
    renderStatsLogs(logs);
  } catch (_) {}

  try {
    const [visits, gens, done] = await Promise.all([
      counterApi("get", "visits"),
      counterApi("get", "gen_clicks"),
      counterApi("get", "completed_jobs"),
    ]);
    $("statVisits").textContent = Math.max(visits, Number(localCounts.visits || 0)).toLocaleString();
    $("statGenClicks").textContent = Math.max(gens, Number(localCounts.gen_clicks || 0)).toLocaleString();
    $("statCompletedJobs").textContent = Math.max(done, Number(localCounts.completed_jobs || 0)).toLocaleString();
    $("statsScopeNote").textContent = `สถิติรวมผู้ใช้งานทั้งหมด (Global) · อุปกรณ์นี้เปิด ${Number(localCounts.visits || 0).toLocaleString()} ครั้ง · Gen ${Number(localCounts.gen_clicks || 0).toLocaleString()} ครั้ง`;
  } catch (_) {
    $("statVisits").textContent = Number(localCounts.visits || 0).toLocaleString();
    $("statGenClicks").textContent = Number(localCounts.gen_clicks || 0).toLocaleString();
    $("statCompletedJobs").textContent = Number(localCounts.completed_jobs || 0).toLocaleString();
    $("statsScopeNote").textContent = "สถิติบนอุปกรณ์นี้ (Local Storage)";
  }
}

async function trackVisitEvent() {
  bumpLocalCount("visits");
  appendUsageLog("เข้าใช้งานเว็บไซต์", isMobileDevice() ? "เปิดจากเบราว์เซอร์มือถือ" : "เปิดจากเบราว์เซอร์คอมพิวเตอร์");
  visitHitPromise = counterApi("hit", "visits")
    .then((v) => {
      if ($("statVisits")) $("statVisits").textContent = v.toLocaleString();
      return v;
    })
    .catch(() => null);
  return visitHitPromise;
}

async function trackGenStartEvent(imgCount, aspectRatio, layoutStyle) {
  bumpLocalCount("gen_clicks");
  appendUsageLog("กด Gen รวมภาพ", `${imgCount.toLocaleString()} รูป · อัตราส่วน ${aspectRatio} · ${layoutStyle}`);
  try {
    const g = await counterApi("hit", "gen_clicks");
    if ($("statGenClicks")) $("statGenClicks").textContent = g.toLocaleString();
  } catch (_) {}
}

async function trackGenCompleteEvent(imgCount, frameCount, aspectRatio, cancelled) {
  if (!cancelled) bumpLocalCount("completed_jobs");
  appendUsageLog(
    cancelled ? "หยุดงานกลางคัน" : "สร้างภาพสำเร็จ 100%",
    `${imgCount.toLocaleString()} รูป → ${frameCount.toLocaleString()} เฟรม (${aspectRatio})`
  );
  if (!cancelled) {
    try {
      const c = await counterApi("hit", "completed_jobs");
      if ($("statCompletedJobs")) $("statCompletedJobs").textContent = c.toLocaleString();
    } catch (_) {}
  }
}

function setupStatsDrawer() {
  const btn = $("statsToggleBtn");
  const modal = $("statsModal");
  const ref = $("statsRefreshBtn");
  const closeBtn = $("statsCloseBtn");
  if (!btn || !modal) return;

  btn.addEventListener("click", async () => {
    modal.classList.remove("hidden");
    await refreshGlobalStats();
  });

  if (ref) ref.addEventListener("click", refreshGlobalStats);
  if (closeBtn) closeBtn.addEventListener("click", () => modal.classList.add("hidden"));
  modal.addEventListener("click", () => modal.classList.add("hidden"));
}

// ---- PromptPay Copy Helper ----
function setupSupportFooter() {
  const btn = $("copyPromptPayBtn");
  if (!btn) return;
  btn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText("1101401216797");
      btn.textContent = "คัดลอกแล้ว ✓";
      setTimeout(() => { btn.textContent = "คัดลอกพร้อมเพย์"; }, 2000);
    } catch (_) {
      prompt("เลขพร้อมเพย์สำหรับสนับสนุนค่ากาแฟ:", "1101401216797");
    }
  });
}

// ---- Telemetry (Browser Memory + Event Loop Lag Heartbeat + Storage Quota) ----
let lastTick = performance.now();
function updateBrowserTelemetry() {
  const now = performance.now();
  const lagMs = Math.max(0, now - lastTick - 1000);
  lastTick = now;

  const lagPct = Math.min(100, Math.max(4, (lagMs / 400) * 100));
  const cores = navigator.hardwareConcurrency || "-";
  $("cpuPct").textContent = `${lagPct.toFixed(1)}%`;
  $("cpuSub").textContent = `${cores} Cores | Lag ${Math.round(lagMs)} ms`;
  setMiniBar("cpuBar", lagPct, lagMs > 300 ? "heavy" : lagMs > 120 ? "medium" : "normal");

  if (performance.memory) {
    const usedMb = performance.memory.usedJSHeapSize / (1024 * 1024);
    const limitMb = performance.memory.jsHeapSizeLimit / (1024 * 1024);
    const pct = (usedMb / limitMb) * 100;
    $("ramPct").textContent = `${pct.toFixed(1)}%`;
    $("ramSub").textContent = `${(usedMb / 1024).toFixed(2)} / ${(limitMb / 1024).toFixed(2)} GB (Heap)`;
    setMiniBar("ramBar", pct, pct > 80 ? "heavy" : pct > 60 ? "medium" : "normal");
  } else {
    $("ramPct").textContent = "-";
    $("ramSub").textContent = "Browser Memory";
  }

  if (navigator.storage && navigator.storage.estimate) {
    navigator.storage.estimate().then((est) => {
      if (est.quota) {
        const freeGb = Math.max(0, (est.quota - (est.usage || 0)) / (1024 ** 3));
        const pct = Math.min(100, ((est.usage || 0) / est.quota) * 100);
        $("diskPct").textContent = `${pct.toFixed(1)}%`;
        $("diskSub").textContent = `ว่าง ${freeGb.toFixed(1)} GB (Browser Quota)`;
        setMiniBar("diskBar", Math.max(4, pct), pct > 85 ? "heavy" : "normal");
      }
    }).catch(() => {});
  }
}

function setMiniBar(id, pct, level) {
  const el = $(id);
  el.style.width = `${Math.min(100, Math.max(0, pct))}%`;
  el.classList.remove("medium", "heavy");
  if (level === "medium" || level === "heavy") el.classList.add(level);
}

function formatDuration(sec) {
  if (sec === null || sec === undefined || Number.isNaN(sec)) return "-";
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m > 0 ? `${m} น. ${r} วิ` : `${r} วิ`;
}

// ---- File & Directory Handling ----
function switchSourceTab(mode) {
  sourceMode = mode;
  $("tabFolder").classList.toggle("active", mode === "folder");
  $("tabDrop").classList.toggle("active", mode === "drop");
  $("panelFolder").classList.toggle("hidden", mode !== "folder");
  $("panelDrop").classList.toggle("hidden", mode !== "drop");
}

function addInputFiles(fileList, folderName = "") {
  const incoming = Array.from(fileList).filter((f) => {
    const low = f.name.toLowerCase();
    return VALID_EXT.some((ext) => low.endsWith(ext)) || (f.type && f.type.startsWith("image/"));
  });
  selectedFiles = selectedFiles.concat(incoming);
  if (folderName) {
    $("sourceDirDisplay").value = `โฟลเดอร์: ${folderName}`;
  }
  $("sourceCountText").textContent = `พบภาพทั้งหมด ${selectedFiles.length.toLocaleString()} รูป`;
  $("dropStatusText").textContent = `พร้อมรวมภาพทั้งหมด ${selectedFiles.length.toLocaleString()} รูป`;
}

function clearFiles() {
  selectedFiles = [];
  $("sourceDirDisplay").value = "";
  $("sourceCountText").textContent = "ยังไม่ได้เลือกโฟลเดอร์";
  $("dropStatusText").textContent = "ยังไม่มีภาพที่เลือก";
}

async function readDirectoryRecursively(dirHandle, includeSubfolders, outFiles) {
  for await (const entry of dirHandle.values()) {
    if (entry.kind === "file") {
      const low = entry.name.toLowerCase();
      if (VALID_EXT.some((ext) => low.endsWith(ext))) {
        outFiles.push(await entry.getFile());
      }
    } else if (entry.kind === "directory" && includeSubfolders) {
      await readDirectoryRecursively(entry, true, outFiles);
    }
  }
}

async function pickSourceFolder() {
  if (window.showDirectoryPicker) {
    try {
      const handle = await window.showDirectoryPicker({ mode: "read" });
      $("sourceCountText").textContent = "กำลังสแกนโฟลเดอร์...";
      const found = [];
      await readDirectoryRecursively(handle, $("includeSubfolders").checked, found);
      selectedFiles = found;
      $("sourceDirDisplay").value = `โฟลเดอร์: ${handle.name}`;
      $("sourceCountText").textContent = `พบภาพทั้งหมด ${selectedFiles.length.toLocaleString()} รูป`;
      $("dropStatusText").textContent = `พร้อมรวมภาพทั้งหมด ${selectedFiles.length.toLocaleString()} รูป`;
      return;
    } catch (e) {
      if (e && e.name === "AbortError") return;
    }
  }
  $("folderInput").click();
}

async function pickOutputDirectory() {
  if (typeof window.showDirectoryPicker !== "function") {
    alert(
      "เบราว์เซอร์มือถือรุ่นนี้ไม่อนุญาตให้เว็บเปิดหน้าต่างเลือกโฟลเดอร์ระบบ\n\nภาพทุกใบที่สร้างเสร็จจะถูกดาวน์โหลดเป็นไฟล์ภาพ (.jpg/.png) เข้าสู่โฟลเดอร์ Downloads ของมือถือให้โดยตรง (หรือกดปุ่ม 'บันทึกลงอัลบั้ม' เพื่อเซฟเข้าคลังภาพ)"
    );
    return;
  }
  try {
    outputDirHandle = await window.showDirectoryPicker({ mode: "readwrite" });
    $("outputDirDisplay").value = `โฟลเดอร์: ${outputDirHandle.name}`;
    $("saveModeText").textContent = `บันทึกลงโฟลเดอร์ "${outputDirHandle.name}" เป็นไฟล์ภาพโดยตรง`;
  } catch (e) {
    if (e && e.name !== "AbortError") {
      alert("ไม่สามารถเข้าถึงโฟลเดอร์นี้ได้ ระบบจะดาวน์โหลดเป็นไฟล์ภาพเข้าเครื่องโดยตรงแทน");
    }
  }
}

// ---- Pastel & Aspect-Aware Freeform BSP Engine ----
function hsvToRgb(h, s, v) {
  const i = Math.floor(h * 6);
  const f = h * 6 - i;
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);
  let r, g, b;
  switch (i % 6) {
    case 0: r = v; g = t; b = p; break;
    case 1: r = q; g = v; b = p; break;
    case 2: r = p; g = v; b = t; break;
    case 3: r = p; g = q; b = v; break;
    case 4: r = t; g = p; b = v; break;
    default: r = v; g = p; b = q; break;
  }
  return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
}

function randomPastelRgb() {
  if (Math.random() < 0.45) {
    const base = CURATED_PASTELS[Math.floor(Math.random() * CURATED_PASTELS.length)];
    return base.map((c) => Math.max(195, Math.min(252, c + Math.floor(Math.random() * 13) - 6)));
  }
  return hsvToRgb(Math.random(), 0.16 + Math.random() * 0.22, 0.90 + Math.random() * 0.08);
}

function rgbHex(rgb) {
  return "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("");
}

function drawPastelBackground(ctx, w, h, bgStyle) {
  const c1 = randomPastelRgb();
  if (bgStyle !== "pastel_gradient") {
    ctx.fillStyle = rgbHex(c1);
    ctx.fillRect(0, 0, w, h);
    return c1;
  }
  const c2 = randomPastelRgb();
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, rgbHex(c1));
  grad.addColorStop(1, rgbHex(c2));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
  return c1;
}

function shuffleArray(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
}

function partitionBatches(items, mode) {
  const map = {
    freeform_3_9: [3, 4, 5, 6, 7, 8, 9],
    freeform_3_6: [3, 4, 5, 6],
    random_4_9: [4, 9],
    random_4_6_9: [4, 6, 9],
    "3": [3], "4": [4], "6": [6], "9": [9],
  };
  const choices = map[mode] || [3, 4, 5, 6, 7, 8, 9];
  const batches = [];
  let idx = 0;
  while (idx < items.length) {
    const rem = items.length - idx;
    let take;
    if (choices.length === 1) {
      take = Math.min(choices[0], rem);
    } else {
      const valid = choices.filter((c) => c <= rem);
      if (!valid.length) {
        take = rem;
      } else {
        const better = valid.filter((c) => rem - c !== 1);
        const pool = better.length ? better : valid;
        take = pool[Math.floor(Math.random() * pool.length)];
      }
    }
    batches.push(items.slice(idx, idx + take));
    idx += take;
  }
  return batches;
}

function makeLeaf(idx, aspect) {
  return { split: null, itemIdx: idx, idealAr: Math.max(0.25, Math.min(4.0, aspect)) };
}
function combineH(left, right) {
  return { split: "H", left, right, idealAr: left.idealAr + right.idealAr };
}
function combineV(top, bottom) {
  const denom = 1 / Math.max(0.2, top.idealAr) + 1 / Math.max(0.2, bottom.idealAr);
  return { split: "V", left: top, right: bottom, idealAr: 1 / denom };
}
function rowNode(indices, aspects) {
  let n = makeLeaf(indices[0], aspects[indices[0]]);
  for (let i = 1; i < indices.length; i++) n = combineH(n, makeLeaf(indices[i], aspects[indices[i]]));
  return n;
}
function colNode(indices, aspects) {
  let n = makeLeaf(indices[0], aspects[indices[0]]);
  for (let i = 1; i < indices.length; i++) n = combineV(n, makeLeaf(indices[i], aspects[indices[i]]));
  return n;
}
function randomBsp(indices, aspects, targetAr = 1.78) {
  const n = indices.length;
  if (n === 1) return makeLeaf(indices[0], aspects[indices[0]]);
  if (n === 2) {
    const a = makeLeaf(indices[0], aspects[indices[0]]);
    const b = makeLeaf(indices[1], aspects[indices[1]]);
    if (targetAr < 0.85) {
      return Math.random() < 0.75 ? combineV(a, b) : combineH(a, b);
    }
    if (aspects[indices[0]] < 0.95 && aspects[indices[1]] < 0.95) {
      return Math.random() < 0.85 ? combineH(a, b) : combineV(a, b);
    }
    return Math.random() < 0.55 ? combineH(a, b) : combineV(a, b);
  }
  const splitAt = 1 + Math.floor(Math.random() * (n - 1));
  const L = randomBsp(indices.slice(0, splitAt), aspects, targetAr);
  const R = randomBsp(indices.slice(splitAt), aspects, targetAr);
  const arH = L.idealAr + R.idealAr;
  const arV = 1 / (1 / Math.max(0.2, L.idealAr) + 1 / Math.max(0.2, R.idealAr));
  if (Math.abs(arH - targetAr) < Math.abs(arV - targetAr) - 0.12) return Math.random() < 0.82 ? combineH(L, R) : combineV(L, R);
  if (Math.abs(arV - targetAr) < Math.abs(arH - targetAr) - 0.12) return Math.random() < 0.82 ? combineV(L, R) : combineH(L, R);
  return Math.random() < 0.5 ? combineH(L, R) : combineV(L, R);
}

function layoutRects(node, x, y, w, h, gap, out) {
  if (!node.split) {
    out.push([node.itemIdx, x, y, Math.max(24, w), Math.max(24, h)]);
    return;
  }
  if (node.split === "H") {
    const totalAr = Math.max(0.1, node.left.idealAr + node.right.idealAr);
    const ratio = Math.max(0.22, Math.min(0.78, node.left.idealAr / totalAr));
    const availW = Math.max(48, w - gap);
    const w1 = Math.max(24, Math.round(availW * ratio));
    const w2 = Math.max(24, availW - w1);
    layoutRects(node.left, x, y, w1, h, gap, out);
    layoutRects(node.right, x + w1 + gap, y, w2, h, gap, out);
  } else {
    const inv1 = 1 / Math.max(0.2, node.left.idealAr);
    const inv2 = 1 / Math.max(0.2, node.right.idealAr);
    const ratio = Math.max(0.22, Math.min(0.78, inv1 / (inv1 + inv2)));
    const availH = Math.max(48, h - gap);
    const h1 = Math.max(24, Math.round(availH * ratio));
    const h2 = Math.max(24, availH - h1);
    layoutRects(node.left, x, y, w, h1, gap, out);
    layoutRects(node.right, x, y + h1 + gap, w, h2, gap, out);
  }
}

function scoreRects(rects, aspects, canvasArea, fitMode) {
  let totalArea = 0;
  let minDim = 10000;
  for (const [idx, , , sw, sh] of rects) {
    const ar = aspects[idx];
    let pw, ph;
    if (fitMode === "cover") {
      pw = sw; ph = sh;
    } else if (sw / Math.max(1, sh) > ar) {
      ph = sh; pw = ph * ar;
    } else {
      pw = sw; ph = pw / Math.max(0.1, ar);
    }
    totalArea += pw * ph;
    minDim = Math.min(minDim, pw, ph);
  }
  const fillRatio = totalArea / Math.max(1, canvasArea);
  const penalty = minDim >= 150 ? 0 : (150 - minDim) * 0.002;
  return fillRatio - penalty;
}

function buildFreeformSlots(aspects, ux, uy, uw, uh, gap, fitMode) {
  const n = aspects.length;
  if (n === 1) return [[0, ux, uy, uw, uh]];
  const targetAr = uw / Math.max(1, uh);
  const candidates = [];
  const base = Array.from({ length: n }, (_, i) => i);

  if (n <= 4) {
    candidates.push(rowNode(base, aspects));
    candidates.push(colNode(base, aspects));
  }
  const portraits = base.filter((i) => aspects[i] < 0.92);
  const nonPortraits = base.filter((i) => aspects[i] >= 0.92);
  if (portraits.length && nonPortraits.length) {
    const p0 = portraits[0];
    const rest = base.filter((i) => i !== p0);
    if (rest.length === 2) {
      candidates.push(combineH(makeLeaf(p0, aspects[p0]), colNode(rest, aspects)));
      candidates.push(combineH(colNode(rest, aspects), makeLeaf(p0, aspects[p0])));
    } else if (rest.length >= 3) {
      candidates.push(combineH(makeLeaf(p0, aspects[p0]), randomBsp(rest, aspects, targetAr)));
      candidates.push(combineH(randomBsp(rest, aspects, targetAr), makeLeaf(p0, aspects[p0])));
    }
    const l0 = nonPortraits[0];
    const restL = base.filter((i) => i !== l0);
    if (restL.length >= 2) {
      candidates.push(combineV(makeLeaf(l0, aspects[l0]), rowNode(restL, aspects)));
      candidates.push(combineV(rowNode(restL, aspects), makeLeaf(l0, aspects[l0])));
    }
  }
  if (n >= 3) {
    for (let k = 0; k < 12; k++) {
      const perm = base.slice(); shuffleArray(perm);
      const s = 1 + Math.floor(Math.random() * (n - 1));
      candidates.push(combineV(rowNode(perm.slice(0, s), aspects), rowNode(perm.slice(s), aspects)));
    }
  }
  if (n >= 5) {
    for (let k = 0; k < 10; k++) {
      const perm = base.slice(); shuffleArray(perm);
      const c1 = 1 + Math.floor(Math.random() * (n - 2));
      const c2 = c1 + 1 + Math.floor(Math.random() * (n - c1 - 1));
      candidates.push(combineV(combineV(rowNode(perm.slice(0, c1), aspects), rowNode(perm.slice(c1, c2), aspects)), rowNode(perm.slice(c2), aspects)));
    }
  }
  for (let k = 0; k < 60; k++) {
    const perm = base.slice(); shuffleArray(perm);
    candidates.push(randomBsp(perm, aspects, targetAr));
  }

  const canvasArea = uw * uh;
  const scored = candidates.map((tree) => {
    const rects = [];
    layoutRects(tree, ux, uy, uw, uh, gap, rects);
    return [scoreRects(rects, aspects, canvasArea, fitMode), rects];
  });
  scored.sort((a, b) => b[0] - a[0]);
  const best = scored[0][0];
  const pool = scored.slice(0, 3).filter((x) => x[0] >= best - 0.06).map((x) => x[1]);
  return pool.length ? pool[Math.floor(Math.random() * pool.length)] : scored[0][1];
}

function buildGridSlots(n, ux, uy, uw, uh, gap) {
  const targetAr = uw / Math.max(1, uh);
  const fixedWide = { 1:[1], 2:[2], 3:[3], 4:[2,2], 5:[3,2], 6:[3,3], 7:[4,3], 8:[4,4], 9:[3,3,3] };
  const fixedTall = { 1:[1], 2:[1,1], 3:[1,1,1], 4:[2,2], 5:[2,2,1], 6:[2,2,2], 7:[2,3,2], 8:[2,2,2,2], 9:[3,3,3] };
  let rows = targetAr >= 1.35 ? fixedWide[n] : (targetAr < 0.8 ? fixedTall[n] : null);
  if (!rows) {
    const cols = Math.min(n, Math.max(1, Math.round(Math.sqrt(n * Math.max(0.35, targetAr)))));
    const numR = Math.max(1, Math.ceil(n / cols));
    rows = [];
    let rem = n;
    for (let r = 0; r < numR; r++) {
      const take = Math.ceil(rem / (numR - r));
      rows.push(take);
      rem -= take;
    }
  }
  const cellH = Math.max(32, Math.floor((uh - gap * Math.max(0, rows.length - 1)) / rows.length));
  const rects = [];
  let idx = 0;
  rows.forEach((colsInRow, rIdx) => {
    const cellW = Math.max(32, Math.floor((uw - gap * Math.max(0, colsInRow - 1)) / colsInRow));
    const rowW = colsInRow * cellW + gap * Math.max(0, colsInRow - 1);
    const startX = ux + Math.floor((uw - rowW) / 2);
    const rowY = uy + rIdx * (cellH + gap);
    for (let c = 0; c < colsInRow && idx < n; c++) {
      rects.push([idx++, startX + c * (cellW + gap), rowY, cellW, cellH]);
    }
  });
  return rects;
}

function roundedRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

async function loadBitmap(file) {
  if (typeof createImageBitmap === "function") {
    try {
      return await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch (_) {
      return await createImageBitmap(file);
    }
  }
  return await new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = (e) => { URL.revokeObjectURL(url); reject(e); };
    img.src = url;
  });
}

function triggerDownload(url, filename) {
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function showBanner(type, msg) {
  const b = $("statusBanner");
  b.className = `status-banner show ${type}`;
  b.textContent = msg;
}

function setHeartbeat(mode, text) {
  const dot = $("heartbeatDot");
  dot.classList.remove("busy", "error");
  if (mode === "busy") dot.classList.add("busy");
  if (mode === "error") dot.classList.add("error");
  $("heartbeatText").textContent = text;
}

async function saveAllImagesIndividually() {
  if (!generatedOutputs.length) return;
  const btn = $("saveAllImagesBtn");
  btn.disabled = true;
  try {
    for (let i = 0; i < generatedOutputs.length; i++) {
      const item = generatedOutputs[i];
      btn.textContent = `กำลังบันทึก ${i + 1}/${generatedOutputs.length}...`;
      triggerDownload(item.url, item.filename);
      await new Promise((r) => setTimeout(r, 350));
    }
  } finally {
    btn.disabled = false;
    btn.textContent = `⬇ บันทึกภาพทั้งหมด (${generatedOutputs.length} รูป)`;
  }
}

async function shareAllImagesToAlbum() {
  if (!generatedOutputs.length || !navigator.share) return;
  const files = generatedOutputs.map((x) => new File([x.blob], x.filename, { type: x.blob.type }));
  const chunkSize = 10;
  for (let i = 0; i < files.length; i += chunkSize) {
    const chunk = files.slice(i, i + chunkSize);
    if (navigator.canShare && navigator.canShare({ files: chunk })) {
      try {
        await navigator.share({ files: chunk, title: `SumPic (${chunk.length} ภาพ)` });
      } catch (_) {
        break;
      }
    }
  }
}

async function startJob() {
  if (isRunning) return;
  if (!selectedFiles.length) {
    showBanner("error", "กรุณาเลือกหรือลากวางภาพเข้ามาก่อน");
    return;
  }

  $("statusBanner").className = "status-banner";
  $("mobileSaveActions").classList.add("hidden");
  isRunning = true;
  cancelRequested = false;
  $("startBtn").classList.add("hidden");
  $("cancelBtn").classList.remove("hidden");
  setHeartbeat("busy", "กำลังสุ่มรวมภาพ...");

  generatedOutputs.forEach((x) => URL.revokeObjectURL(x.url));
  generatedOutputs = [];
  $("recentGrid").innerHTML = "";

  const aspectRatioSetting = $("aspectRatio").value;
  const resolutionSetting = $("resolution").value;
  const layoutStyle = $("layoutStyle").value;
  const perFrameMode = $("perFrameMode").value;
  const bgStyle = $("bgStyle").value;
  const fitMode = $("fitMode").value;
  const fmt = $("outputFormat").value;
  const qualityMode = $("qualityMode")?.value || "high";
  const useSharpen = $("optSharpen")?.checked ?? true;
  const addBorder = $("optBorder").checked;
  const addShadow = $("optShadow").checked;

  const ordered = selectedFiles.slice();
  if (orderMode === "sequential") {
    ordered.sort((a, b) =>
      (a.name || "").localeCompare(b.name || "", undefined, { numeric: true, sensitivity: "base" })
    );
  } else {
    shuffleArray(ordered);
  }
  trackGenStartEvent(ordered.length, aspectRatioSetting, `${layoutStyle} · ${orderMode}`);
  const batches = partitionBatches(ordered, perFrameMode);
  const totalImages = ordered.length;
  const totalFrames = batches.length;
  let processedImages = 0;
  let completedFrames = 0;
  const t0 = performance.now();

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  const ext = fmt === "jpg" ? "jpg" : "png";
  const mime = fmt === "jpg" ? "image/jpeg" : "image/png";
  const prefix = `sumpic_${new Date().toISOString().replace(/[-:T]/g, "").slice(0, 15)}`;

  try {
    for (let fIdx = 0; fIdx < totalFrames; fIdx++) {
      if (cancelRequested) break;
      const frameAr =
        aspectRatioSetting === "random_mix"
          ? MIX_ASPECT_POOL[Math.floor(Math.random() * MIX_ASPECT_POOL.length)]
          : aspectRatioSetting;
      const [W, H] = resolveCanvasSize(frameAr, resolutionSetting);
      canvas.width = W;
      canvas.height = H;

      const marginX = Math.round(W * 0.026);
      const marginY = Math.round(H * 0.030);
      const usableW = W - 2 * marginX;
      const usableH = H - 2 * marginY;
      const gap = Math.round(Math.min(W, H) * 0.016);
      const borderPx = addBorder ? Math.max(2, Math.round(Math.min(W, H) * 0.004)) : 0;
      const cornerRadius = Math.max(8, Math.round(Math.min(W, H) * 0.013));

      const batch = batches[fIdx];
      const loaded = [];
      for (const file of batch) {
        if (cancelRequested) break;
        $("statCurrent").textContent = file.name;
        try {
          const bmp = await loadBitmap(file);
          loaded.push({ file, bmp, aspect: bmp.width / Math.max(1, bmp.height) });
        } catch (_) {}
        processedImages++;
      }

      if (loaded.length > 0 && !cancelRequested) {
        const bgRgb = drawPastelBackground(ctx, W, H, bgStyle);
        const bgHex = rgbHex(bgRgb);
        const aspects = loaded.map((x) => x.aspect);
        const slots =
          layoutStyle === "grid"
            ? buildGridSlots(loaded.length, marginX, marginY, usableW, usableH, gap)
            : buildFreeformSlots(aspects, marginX, marginY, usableW, usableH, gap, fitMode);

        for (const [idx, cx, cy, cw, ch] of slots) {
          const { bmp } = loaded[idx];
          const innerW = Math.max(16, cw - borderPx * 2);
          const innerH = Math.max(16, ch - borderPx * 2);

          let drawW, drawH, sx = 0, sy = 0, sw = bmp.width, sh = bmp.height;
          if (fitMode === "cover") {
            drawW = innerW;
            drawH = innerH;
            const targetAr = innerW / innerH;
            const srcAr = bmp.width / bmp.height;
            if (srcAr > targetAr) {
              sw = bmp.height * targetAr;
              sx = (bmp.width - sw) / 2;
            } else {
              sh = bmp.width / targetAr;
              sy = (bmp.height - sh) / 2;
            }
          } else {
            const scale = Math.min(innerW / bmp.width, innerH / bmp.height);
            drawW = Math.round(bmp.width * scale);
            drawH = Math.round(bmp.height * scale);
          }

          const cardW = drawW + borderPx * 2;
          const cardH = drawH + borderPx * 2;
          const cardX = cx + Math.round((cw - cardW) / 2);
          const cardY = cy + Math.round((ch - cardH) / 2);
          const rad = Math.min(cornerRadius, Math.floor(cardW / 8), Math.floor(cardH / 8));

          ctx.save();
          if (addShadow) {
            ctx.shadowColor = "rgba(25, 20, 45, 0.24)";
            ctx.shadowBlur = Math.max(8, Math.round(Math.min(W, H) * 0.015));
            ctx.shadowOffsetX = Math.max(3, Math.round(Math.min(W, H) * 0.004));
            ctx.shadowOffsetY = Math.max(4, Math.round(Math.min(W, H) * 0.006));
          }
          roundedRectPath(ctx, cardX, cardY, cardW, cardH, rad);
          ctx.fillStyle = borderPx > 0 ? "#ffffff" : "rgba(0,0,0,0)";
          ctx.fill();
          ctx.restore();

          ctx.save();
          const innerRad = Math.max(0, rad - Math.max(1, Math.floor(borderPx / 2)));
          roundedRectPath(ctx, cardX + borderPx, cardY + borderPx, drawW, drawH, innerRad);
          ctx.clip();
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = qualityMode === "medium" ? "medium" : "high";
          ctx.filter = useSharpen ? "contrast(1.03) saturate(1.02)" : "none";
          ctx.drawImage(bmp, sx, sy, sw, sh, cardX + borderPx, cardY + borderPx, drawW, drawH);
          ctx.filter = "none";
          ctx.restore();
        }

        loaded.forEach((x) => { if (typeof x.bmp.close === "function") x.bmp.close(); });

        const blob = await new Promise((resolve) => canvas.toBlob(resolve, mime, 0.95));
        const filename = `${prefix}_${String(fIdx + 1).padStart(4, "0")}.${ext}`;

        const previewUrl = URL.createObjectURL(blob);
        const itemObj = { filename, blob, url: previewUrl };
        generatedOutputs.push(itemObj);

        // Save directly into selected destination folder, OR trigger direct image download (no ZIP)
        if (outputDirHandle) {
          const fh = await outputDirHandle.getFileHandle(filename, { create: true });
          const writable = await fh.createWritable();
          await writable.write(blob);
          await writable.close();
        } else {
          triggerDownload(previewUrl, filename);
          await new Promise((r) => setTimeout(r, 250));
        }

        completedFrames++;
        $("latestPreviewBox").innerHTML = `<img src="${previewUrl}" alt="${filename}" onclick="openModal('${previewUrl}', '${filename}')" style="cursor:pointer;" />`;

        const card = document.createElement("div");
        card.className = "thumb-card";
        card.onclick = () => openModal(previewUrl, filename);
        card.innerHTML = `
          <img src="${previewUrl}" alt="${filename}" />
          <div class="thumb-meta">
            <span>#${completedFrames} (${loaded.length} รูป · ${frameAr})</span>
            <span class="swatch" style="background:${bgHex}"></span>
          </div>
        `;
        $("recentGrid").prepend(card);
        while ($("recentGrid").children.length > 16) {
          $("recentGrid").lastElementChild.remove();
        }
      } else {
        loaded.forEach((x) => { if (typeof x.bmp.close === "function") x.bmp.close(); });
      }

      const elapsed = Math.max(0.1, (performance.now() - t0) / 1000);
      const imgPct = ((processedImages / totalImages) * 100).toFixed(1);
      const frmPct = ((completedFrames / totalFrames) * 100).toFixed(1);
      const rate = processedImages / elapsed;
      const eta = rate > 0 ? (totalImages - processedImages) / rate : 0;

      $("imgProgressNums").innerHTML = `${processedImages.toLocaleString()} / ${totalImages.toLocaleString()} รูป &nbsp;<strong>${imgPct}%</strong>`;
      $("imgProgressBar").style.width = `${imgPct}%`;
      $("frameProgressNums").innerHTML = `${completedFrames.toLocaleString()} / ${totalFrames.toLocaleString()} เฟรม &nbsp;<strong>${frmPct}%</strong>`;
      $("frameProgressBar").style.width = `${frmPct}%`;
      $("statSpeed").textContent = `${rate.toFixed(1)} รูป/วิ`;
      $("statElapsed").textContent = formatDuration(elapsed);
      $("statEta").textContent = formatDuration(eta);

      await new Promise((r) => setTimeout(r, 15));
    }

    if (generatedOutputs.length > 0 && !outputDirHandle) {
      $("saveAllImagesBtn").textContent = `⬇ บันทึกภาพทั้งหมดอีกครั้ง (${generatedOutputs.length} รูป)`;
      $("mobileSaveActions").classList.remove("hidden");
      const firstFile = new File([generatedOutputs[0].blob], generatedOutputs[0].filename, { type: generatedOutputs[0].blob.type });
      if (navigator.canShare && navigator.share && navigator.canShare({ files: [firstFile] })) {
        $("shareAllImagesBtn").classList.remove("hidden");
      } else {
        $("shareAllImagesBtn").classList.add("hidden");
      }
    }

    if (cancelRequested) {
      setHeartbeat("error", "หยุดงานแล้ว");
      showBanner("error", `หยุดการทำงานแล้ว (สร้างไปแล้ว ${completedFrames.toLocaleString()} เฟรม)`);
      trackGenCompleteEvent(processedImages, completedFrames, aspectRatioSetting, true);
    } else {
      setHeartbeat("ok", "เสร็จสมบูรณ์ 100%");
      trackGenCompleteEvent(processedImages, completedFrames, aspectRatioSetting, false);
      const msg = outputDirHandle
        ? `เสร็จสมบูรณ์ 100%! รวมภาพ ${processedImages.toLocaleString()} รูป เป็นภาพสำเร็จ ${completedFrames.toLocaleString()} ภาพ บันทึกลงโฟลเดอร์ "${outputDirHandle.name}" เรียบร้อย`
        : `เสร็จสมบูรณ์ 100%! รวมภาพ ${processedImages.toLocaleString()} รูป เป็นภาพสำเร็จ ${completedFrames.toLocaleString()} ภาพ — ดาวน์โหลดเป็นไฟล์ภาพเข้าเครื่องแล้ว (หรือกดปุ่มบันทึกลงอัลบั้มด้านล่างซ้าย)`;
      showBanner("ok", msg);
    }
  } catch (err) {
    setHeartbeat("error", "เกิดข้อผิดพลาด");
    showBanner("error", `เกิดข้อผิดพลาด: ${err.message || err}`);
  } finally {
    isRunning = false;
    $("startBtn").classList.remove("hidden");
    $("cancelBtn").classList.add("hidden");
  }
}

window.openModal = function (url, filename = "sumpic_16x9.jpg") {
  $("modalImg").src = url;
  $("modalDownloadBtn").href = url;
  $("modalDownloadBtn").download = filename;

  const shareBtn = $("modalShareBtn");
  const item = generatedOutputs.find((x) => x.url === url);
  if (item && navigator.canShare && navigator.share) {
    const fileObj = new File([item.blob], item.filename, { type: item.blob.type });
    if (navigator.canShare({ files: [fileObj] })) {
      shareBtn.classList.remove("hidden");
      shareBtn.onclick = () => navigator.share({ files: [fileObj], title: item.filename }).catch(() => {});
    } else {
      shareBtn.classList.add("hidden");
    }
  } else {
    shareBtn.classList.add("hidden");
  }
  $("previewModal").classList.remove("hidden");
};

document.addEventListener("DOMContentLoaded", () => {
  handleMobileEnvironment();
  setupSupportFooter();
  setupStatsDrawer();
  trackVisitEvent();
  updateBrowserTelemetry();
  setInterval(updateBrowserTelemetry, 1000);

  $("tabFolder").addEventListener("click", () => switchSourceTab("folder"));
  $("tabDrop").addEventListener("click", () => switchSourceTab("drop"));
  $("orderRandomBtn")?.addEventListener("click", () => {
    orderMode = "random";
    $("orderRandomBtn").classList.add("active");
    $("orderSeqBtn").classList.remove("active");
  });
  $("orderSeqBtn")?.addEventListener("click", () => {
    orderMode = "sequential";
    $("orderSeqBtn").classList.add("active");
    $("orderRandomBtn").classList.remove("active");
  });

  const dz = $("dropZone");
  dz.addEventListener("click", () => $("fileInput").click());
  $("pickFolderBtn").addEventListener("click", pickSourceFolder);
  $("clearFolderBtn").addEventListener("click", clearFiles);
  $("clearDropBtn").addEventListener("click", clearFiles);

  $("fileInput").addEventListener("change", (e) => {
    if (e.target.files?.length) addInputFiles(e.target.files);
  });
  $("folderInput").addEventListener("change", (e) => {
    if (e.target.files?.length) {
      const firstRel = e.target.files[0]?.webkitRelativePath || "";
      const folderName = firstRel.split("/")[0] || "Selected Folder";
      addInputFiles(e.target.files, folderName);
    }
  });

  dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("dragover"); });
  dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
  dz.addEventListener("drop", (e) => {
    e.preventDefault();
    dz.classList.remove("dragover");
    if (e.dataTransfer?.files?.length) addInputFiles(e.dataTransfer.files);
  });

  $("pickOutputBtn").addEventListener("click", pickOutputDirectory);
  $("startBtn").addEventListener("click", startJob);
  $("cancelBtn").addEventListener("click", () => { cancelRequested = true; });
  $("saveAllImagesBtn").addEventListener("click", saveAllImagesIndividually);
  $("shareAllImagesBtn").addEventListener("click", shareAllImagesToAlbum);
  $("modalCloseBtn").addEventListener("click", () => $("previewModal").classList.add("hidden"));
  $("previewModal").addEventListener("click", () => $("previewModal").classList.add("hidden"));
});
