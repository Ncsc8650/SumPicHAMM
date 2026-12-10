const $ = (id) => document.getElementById(id);

let sourceMode = "folder"; // "folder" | "drop"
let orderMode = "random"; // "random" | "sequential"
let uploadSessionId = "";
let stagedDir = "";
let stagedTotal = 0;
let pollTimer = null;
let lastPreviewPath = "";

function formatDuration(sec) {
  if (sec === null || sec === undefined || Number.isNaN(sec)) return "-";
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  if (m >= 60) {
    const h = Math.floor(m / 60);
    return `${h} ชม. ${m % 60} น.`;
  }
  return m > 0 ? `${m} น. ${r} วิ` : `${r} วิ`;
}

function setMiniMeter(fillId, pct, level) {
  const el = $(fillId);
  el.style.width = `${Math.min(100, Math.max(0, pct))}%`;
  el.classList.remove("medium", "heavy");
  if (level === "medium" || level === "heavy") {
    el.classList.add(level);
  }
}

function updateSystemTelemetry(sys) {
  if (!sys) return;
  $("cpuPct").textContent = `${sys.cpu_percent.toFixed(1)}%`;
  $("cpuSub").textContent = `${sys.cpu_cores} Cores | App ${sys.app_ram_mb} MB`;
  setMiniMeter("cpuBar", sys.cpu_percent, sys.cpu_level);

  $("ramPct").textContent = `${sys.ram_percent.toFixed(1)}%`;
  $("ramSub").textContent = `${sys.ram_used_gb} / ${sys.ram_total_gb} GB`;
  setMiniMeter("ramBar", sys.ram_percent, sys.ram_level);

  const disk = sys.disk || {};
  const io = sys.disk_io || {};
  $("diskPct").textContent = `${(disk.percent ?? 0).toFixed(1)}% (${disk.drive || "DISK"})`;
  $("diskSub").textContent = `ว่าง ${disk.free_gb ?? 0} GB | R ${io.read_mb_s ?? 0} / W ${io.write_mb_s ?? 0} MB/s`;
  setMiniMeter("diskBar", Math.max(disk.percent || 0, io.active_percent || 0), io.level === "heavy" ? "heavy" : disk.level);
}

async function fetchHealthAndDefaults() {
  try {
    const res = await fetch("/health");
    const data = await res.json();
    if (data.default_output_dir && !$("outputDirInput").value) {
      $("outputDirInput").value = data.default_output_dir;
    }
  } catch (err) {
    console.error(err);
  }
}

function switchSourceTab(mode) {
  sourceMode = mode;
  $("tabFolder").classList.toggle("active", mode === "folder");
  $("tabDrop").classList.toggle("active", mode === "drop");
  $("panelFolder").classList.toggle("hidden", mode !== "folder");
  $("panelDrop").classList.toggle("hidden", mode !== "drop");
}

async function scanSourceFolder() {
  const path = $("sourceDirInput").value.trim();
  if (!path) return;
  $("sourceCountText").textContent = "กำลังสแกนโฟลเดอร์...";
  try {
    const res = await fetch("/api/scan-folder", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        path,
        include_subfolders: $("includeSubfolders").checked,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      $("sourceCountText").textContent = data.detail || "ไม่พบโฟลเดอร์";
      return;
    }
    $("sourceCountText").textContent = `พบภาพทั้งหมด ${data.total_images.toLocaleString()} รูป`;
  } catch (e) {
    $("sourceCountText").textContent = "สแกนไม่สำเร็จ";
  }
}

async function browseFolder(targetInputId, title, onSelected) {
  try {
    const res = await fetch("/api/browse-folder", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title,
        initial_dir: $(targetInputId).value.trim() || null,
      }),
    });
    const data = await res.json();
    if (data.path) {
      $(targetInputId).value = data.path;
      if (onSelected) await onSelected();
    }
  } catch (e) {
    alert("ไม่สามารถเปิดหน้าต่างเลือกโฟลเดอร์ได้");
  }
}

async function uploadDroppedFiles(fileList) {
  const validExt = [".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff"];
  const files = Array.from(fileList).filter((f) => {
    const name = f.name.toLowerCase();
    return validExt.some((ext) => name.endsWith(ext));
  });
  if (!files.length) {
    alert("ไม่พบไฟล์รูปภาพ (.jpg, .png, .webp, .bmp)");
    return;
  }

  const batchSize = 50;
  let uploaded = 0;
  $("dropStatusText").textContent = `กำลังนำเข้าภาพ 0 / ${files.length.toLocaleString()} รูป...`;

  for (let i = 0; i < files.length; i += batchSize) {
    const chunk = files.slice(i, i + batchSize);
    const fd = new FormData();
    fd.append("session_id", uploadSessionId);
    chunk.forEach((f) => fd.append("files", f, f.name));

    const res = await fetch("/api/upload-batch", { method: "POST", body: fd });
    const data = await res.json();
    if (!res.ok) {
      alert(data.detail || "อัปโหลดไม่สำเร็จ");
      return;
    }
    uploadSessionId = data.session_id;
    stagedDir = data.staged_dir;
    stagedTotal = data.total_images;
    uploaded += chunk.length;
    $("dropStatusText").textContent = `กำลังนำเข้าภาพ ${Math.min(uploaded, files.length).toLocaleString()} / ${files.length.toLocaleString()} รูป...`;
  }

  $("dropStatusText").textContent = `พร้อมรวมภาพทั้งหมด ${stagedTotal.toLocaleString()} รูป`;
}

async function clearStagedFiles() {
  if (uploadSessionId) {
    const fd = new FormData();
    fd.append("session_id", uploadSessionId);
    await fetch("/api/clear-staged", { method: "POST", body: fd });
  }
  uploadSessionId = "";
  stagedDir = "";
  stagedTotal = 0;
  $("dropStatusText").textContent = "ยังไม่มีภาพที่ลากวาง";
}

function showBanner(type, text) {
  const b = $("statusBanner");
  b.className = `status-banner show ${type}`;
  b.textContent = text;
}

function hideBanner() {
  $("statusBanner").className = "status-banner";
}

async function startCollageJob() {
  hideBanner();
  const src = sourceMode === "drop" ? stagedDir : $("sourceDirInput").value.trim();
  const out = $("outputDirInput").value.trim();

  if (!src) {
    showBanner("error", sourceMode === "drop" ? "กรุณาลากวางหรือเลือกภาพเข้ามาก่อน" : "กรุณาเลือกโฟลเดอร์ภาพต้นทางก่อน");
    return;
  }
  if (!out) {
    showBanner("error", "กรุณากำหนดโฟลเดอร์ปลายทาง");
    return;
  }

  const payload = {
    source_dir: src,
    output_dir: out,
    include_subfolders: sourceMode === "drop" ? false : $("includeSubfolders").checked,
    order_mode: orderMode,
    per_frame_mode: $("perFrameMode").value,
    layout_style: $("layoutStyle").value,
    aspect_ratio: $("aspectRatio").value,
    resolution: $("resolution").value,
    bg_style: $("bgStyle").value,
    fit_mode: $("fitMode").value,
    output_format: $("outputFormat").value,
    sharpen: $("optSharpen").checked,
    add_shadow: $("optShadow").checked,
    add_border: $("optBorder").checked,
    workers: parseInt($("workers").value, 10) || 4,
  };

  try {
    const res = await fetch("/api/jobs/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      showBanner("error", data.detail || "เริ่มงานไม่สำเร็จ");
      return;
    }
    updateJobUI(data);
  } catch (e) {
    showBanner("error", "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้");
  }
}

async function cancelCollageJob() {
  await fetch("/api/jobs/cancel", { method: "POST" });
}

async function openOutputFolder() {
  const out = $("outputDirInput").value.trim();
  if (!out) return;
  await fetch("/api/open-folder", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: out }),
  });
}

function updateJobUI(job) {
  if (!job) return;
  const running = job.status === "scanning" || job.status === "running";

  $("startBtn").classList.toggle("hidden", running);
  $("cancelBtn").classList.toggle("hidden", !running);

  const dot = $("heartbeatDot");
  dot.classList.remove("busy", "error");
  if (running) {
    dot.classList.add("busy");
    $("heartbeatText").textContent = job.status === "scanning" ? "กำลังสแกนไฟล์..." : "กำลังสุ่มรวมภาพ (ทำงานปกติ)";
  } else if (job.status === "error") {
    dot.classList.add("error");
    $("heartbeatText").textContent = "เกิดข้อผิดพลาด";
  } else if (job.status === "completed") {
    $("heartbeatText").textContent = "เสร็จสมบูรณ์ 100%";
  } else if (job.status === "cancelled") {
    $("heartbeatText").textContent = "หยุดงานแล้ว";
  } else {
    $("heartbeatText").textContent = "พร้อมทำงาน";
  }

  // Dual progress bars
  const imgPct = Number(job.image_percent || 0).toFixed(1);
  const frmPct = Number(job.frame_percent || 0).toFixed(1);
  $("imgProgressNums").innerHTML = `${(job.processed_images || 0).toLocaleString()} / ${(job.total_images || 0).toLocaleString()} รูป &nbsp;<strong>${imgPct}%</strong>`;
  $("imgProgressBar").style.width = `${imgPct}%`;

  $("frameProgressNums").innerHTML = `${(job.completed_frames || 0).toLocaleString()} / ${(job.total_frames || 0).toLocaleString()} เฟรม &nbsp;<strong>${frmPct}%</strong>`;
  $("frameProgressBar").style.width = `${frmPct}%`;

  $("statSpeed").textContent = job.images_per_sec ? `${job.images_per_sec} รูป/วิ` : "-";
  $("statElapsed").textContent = formatDuration(job.elapsed_sec);
  $("statEta").textContent = running ? formatDuration(job.eta_sec) : (job.status === "completed" ? "เสร็จแล้ว" : "-");
  $("statCurrent").textContent = job.current_file || "-";

  if (job.status === "completed") {
    showBanner(
      "ok",
      `เสร็จสมบูรณ์ 100%! รวมภาพทั้งหมด ${job.processed_images.toLocaleString()} รูป เป็นภาพสำเร็จ ${job.completed_frames.toLocaleString()} ภาพ บันทึกที่ ${job.output_dir}`
    );
  } else if (job.status === "error") {
    showBanner("error", job.error_message || "เกิดข้อผิดพลาดระหว่างประมวลผล");
  } else if (job.status === "cancelled") {
    showBanner("error", `หยุดการทำงานแล้ว (สร้างไปแล้ว ${job.completed_frames.toLocaleString()} เฟรม)`);
  }

  // Latest preview
  if (job.latest_output && job.latest_output.path && job.latest_output.path !== lastPreviewPath) {
    lastPreviewPath = job.latest_output.path;
    const url = `/api/preview?path=${encodeURIComponent(job.latest_output.path)}&thumb=1&t=${Date.now()}`;
    $("latestPreviewBox").innerHTML = `<img src="${url}" alt="Latest 16:9 Collage" onclick="openModal('${encodeURIComponent(job.latest_output.path)}')" style="cursor:pointer;" />`;
  }

  // Recent gallery
  const recent = job.recent_outputs || [];
  if (recent.length > 0) {
    const html = recent
      .map((item) => {
        const p = encodeURIComponent(item.path);
        return `
          <div class="thumb-card" onclick="openModal('${p}')">
            <img src="/api/preview?path=${p}&thumb=1" loading="lazy" alt="${item.filename}" />
            <div class="thumb-meta">
              <span>#${item.frame_index} (${item.image_count} รูป${item.aspect_ratio ? " · " + item.aspect_ratio : ""})</span>
              <span class="swatch" style="background:${item.bg_hex}" title="พื้นหลังพาสเทล ${item.bg_hex}"></span>
            </div>
          </div>
        `;
      })
      .join("");
    if ($("recentGrid").dataset.topFile !== (recent[0]?.filename || "")) {
      $("recentGrid").dataset.topFile = recent[0]?.filename || "";
      $("recentGrid").innerHTML = html;
    }
  }
}

window.openModal = function (encodedPath) {
  $("modalImg").src = `/api/preview?path=${encodedPath}`;
  $("previewModal").classList.remove("hidden");
};

async function pollStatus() {
  try {
    const res = await fetch("/api/jobs/status");
    const data = await res.json();
    updateSystemTelemetry(data.system);
    updateJobUI(data.job);
  } catch (e) {
    // Ignore transient poll errors
  }
}

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

function renderUsageStats(stats) {
  if (!stats) return;
  $("statVisits").textContent = Number(stats.visits || 0).toLocaleString();
  $("statGenClicks").textContent = Number(stats.gen_clicks || 0).toLocaleString();
  $("statCompletedJobs").textContent = Number(stats.completed_jobs || 0).toLocaleString();

  const logs = stats.logs || [];
  if (!logs.length) {
    $("statsLogList").innerHTML = '<div class="stats-log-empty">ยังไม่มีรายการ Log</div>';
    return;
  }
  $("statsLogList").innerHTML = logs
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

async function fetchUsageStats() {
  try {
    const res = await fetch("/api/stats");
    if (res.ok) renderUsageStats(await res.json());
  } catch (_) {}
}

async function recordLocalVisit() {
  try {
    const res = await fetch("/api/stats/visit", { method: "POST" });
    if (res.ok) renderUsageStats(await res.json());
  } catch (_) {}
}

function setupStatsDrawer() {
  const btn = $("statsToggleBtn");
  const modal = $("statsModal");
  const ref = $("statsRefreshBtn");
  const closeBtn = $("statsCloseBtn");
  if (!btn || !modal) return;

  btn.addEventListener("click", async () => {
    modal.classList.remove("hidden");
    await fetchUsageStats();
  });

  if (ref) ref.addEventListener("click", fetchUsageStats);
  if (closeBtn) closeBtn.addEventListener("click", () => modal.classList.add("hidden"));
  modal.addEventListener("click", () => modal.classList.add("hidden"));
}

document.addEventListener("DOMContentLoaded", async () => {
  setupStatsDrawer();
  await recordLocalVisit();
  await fetchHealthAndDefaults();
  await pollStatus();
  pollTimer = setInterval(pollStatus, 1000);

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
  $("browseSourceBtn").addEventListener("click", () =>
    browseFolder("sourceDirInput", "เลือกโฟลเดอร์ภาพต้นทาง", scanSourceFolder)
  );
  $("scanSourceBtn").addEventListener("click", scanSourceFolder);
  $("includeSubfolders").addEventListener("change", scanSourceFolder);

  $("browseOutputBtn").addEventListener("click", () =>
    browseFolder("outputDirInput", "เลือกโฟลเดอร์ปลายทางสำหรับเก็บภาพ 16:9")
  );
  $("openOutputBtn").addEventListener("click", openOutputFolder);

  const dz = $("dropZone");
  const fi = $("fileInput");
  dz.addEventListener("click", () => fi.click());
  fi.addEventListener("change", (e) => {
    if (e.target.files?.length) uploadDroppedFiles(e.target.files);
  });
  dz.addEventListener("dragover", (e) => {
    e.preventDefault();
    dz.classList.add("dragover");
  });
  dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
  dz.addEventListener("drop", (e) => {
    e.preventDefault();
    dz.classList.remove("dragover");
    if (e.dataTransfer?.files?.length) uploadDroppedFiles(e.dataTransfer.files);
  });
  $("clearDropBtn").addEventListener("click", clearStagedFiles);

  $("startBtn").addEventListener("click", startCollageJob);
  $("cancelBtn").addEventListener("click", cancelCollageJob);
  $("previewModal").addEventListener("click", () => $("previewModal").classList.add("hidden"));

  const ppBtn = $("copyPromptPayBtn");
  if (ppBtn) {
    ppBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText("1101401216797");
        ppBtn.textContent = "คัดลอกแล้ว ✓";
        setTimeout(() => { ppBtn.textContent = "คัดลอกพร้อมเพย์"; }, 2000);
      } catch (_) {}
    });
  }
});
