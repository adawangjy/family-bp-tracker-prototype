/* 家庭血压日记：档案、分级、预警和记录都保存在 localStorage。 */
(function () {
  const STORAGE_KEY = "home-blood-pressure.v1";

  const AGE_GROUPS = {
    under18: { short: "18岁以下", full: "18岁以下（儿童/青少年）" },
    adult: { short: "18–64岁", full: "18–64岁（中青年）" },
    senior: { short: "65–79岁", full: "65–79岁（一般老年人）" },
    oldest: { short: "80岁及以上", full: "80岁及以上（高龄老年人）" },
  };

  const GENDERS = { male: "男", female: "女" };
  const PERIODS = { morning: "晨起", afternoon: "午后", bedtime: "睡前" };

  const LEVELS = {
    hypo: { level: "hypo", label: "低血压", badge: "badge-hypo", tone: "tone-hypo" },
    normal: { level: "normal", label: "正常血压", badge: "badge-normal", tone: "tone-normal" },
    highnormal: { level: "highnormal", label: "正常高值", badge: "badge-highnormal", tone: "tone-highnormal" },
    grade1: { level: "grade1", label: "一级高血压（轻度）", badge: "badge-grade1", tone: "tone-grade1" },
    grade2: { level: "grade2", label: "二级高血压（中度）", badge: "badge-grade2", tone: "tone-grade2" },
    grade3: { level: "grade3", label: "三级高血压（重度）", badge: "badge-grade3", tone: "tone-grade3" },
  };

  const state = {
    chartRange: "30d",
    historyFilter: "all",
    chart: null,
    dialogMode: "create",
  };

  let data = emptyData();
  let toastTimer = 0;

  function emptyData() {
    return { users: [], activeUserId: null, records: [] };
  }

  function uid() {
    if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
    return `id-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  function pad(n) {
    return String(n).padStart(2, "0");
  }

  function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[ch]));
  }

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return emptyData();
      return sanitize(JSON.parse(raw));
    } catch (err) {
      return emptyData();
    }
  }

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch (err) {
      toast("保存失败，浏览器的存储空间可能已经满了。");
    }
  }

  function sanitize(input) {
    const source = input && typeof input === "object" ? input : {};
    const users = Array.isArray(source.users) ? source.users.filter(validUser).map((user) => ({
      id: user.id,
      name: user.name.trim(),
      gender: user.gender,
      ageGroup: user.ageGroup,
      createdAt: user.createdAt || new Date().toISOString(),
    })) : [];
    const ids = new Set(users.map((user) => user.id));
    const records = Array.isArray(source.records) ? source.records.filter((record) => (
      validRecord(record) && ids.has(record.userId)
    )).map((record) => ({
      id: record.id,
      userId: record.userId,
      measuredAt: new Date(record.measuredAt).toISOString(),
      period: record.period,
      systolic: Math.round(record.systolic),
      diastolic: Math.round(record.diastolic),
      pulse: Math.round(record.pulse),
      note: String(record.note || "").slice(0, 200),
      createdAt: record.createdAt || record.measuredAt,
    })) : [];
    let activeUserId = source.activeUserId;
    if (!ids.has(activeUserId)) activeUserId = users[0] ? users[0].id : null;
    return { users, records, activeUserId };
  }

  function validUser(user) {
    return Boolean(user
      && typeof user.id === "string"
      && typeof user.name === "string"
      && user.name.trim()
      && (user.gender === "male" || user.gender === "female")
      && Object.prototype.hasOwnProperty.call(AGE_GROUPS, user.ageGroup));
  }

  function validRecord(record) {
    return Boolean(record
      && typeof record.id === "string"
      && typeof record.userId === "string"
      && !Number.isNaN(new Date(record.measuredAt).getTime())
      && Object.prototype.hasOwnProperty.call(PERIODS, record.period)
      && Number.isFinite(record.systolic)
      && Number.isFinite(record.diastolic)
      && Number.isFinite(record.pulse));
  }

  function activeUser() {
    return data.users.find((user) => user.id === data.activeUserId) || null;
  }

  function userRecords(userId) {
    const id = userId || data.activeUserId;
    return data.records.filter((record) => record.userId === id);
  }

  function byTimeAsc(a, b) {
    const delta = new Date(a.measuredAt) - new Date(b.measuredAt);
    if (delta) return delta;
    return new Date(a.createdAt) - new Date(b.createdAt);
  }

  function byTimeDesc(a, b) {
    return byTimeAsc(b, a);
  }

  /* 成人分级：两压不同档时取更严重的一档。未到高血压时，低血压优先于正常高值。 */
  function classify(sbp, dbp) {
    if (sbp >= 180 || dbp >= 110) return LEVELS.grade3;
    if (sbp >= 160 || dbp >= 100) return LEVELS.grade2;
    if (sbp >= 140 || dbp >= 90) return LEVELS.grade1;
    if (sbp < 90 || dbp < 60) return LEVELS.hypo;
    if (sbp < 120 && dbp < 80) return LEVELS.normal;
    return LEVELS.highnormal;
  }

  function isSoftHigh(level) {
    return level === "highnormal" || level === "grade1" || level === "grade2" || level === "grade3";
  }

  function isElevated(record, user) {
    const level = classify(record.systolic, record.diastolic).level;
    if (user.ageGroup === "oldest") {
      return record.systolic >= 150 || record.diastolic >= 90;
    }
    if (user.ageGroup === "under18") return isSoftHigh(level);
    return level === "grade1" || level === "grade2" || level === "grade3";
  }

  function isAbnormal(record, user) {
    const level = classify(record.systolic, record.diastolic).level;
    if (level === "hypo" || level === "grade1" || level === "grade2" || level === "grade3") return true;
    if (user.ageGroup === "under18" && level === "highnormal") return true;
    if (user.ageGroup === "oldest" && (record.systolic < 110 || record.diastolic < 60)) return true;
    return false;
  }

  function ageGoal(user) {
    if (user.ageGroup === "under18") {
      return "18 岁以下需结合具体年龄与性别对照中国儿童青少年血压参照标准，异常时建议咨询儿科医生。这里的颜色只是按成人阈值做的粗筛，不能直接诊断。";
    }
    if (user.ageGroup === "adult") {
      return "中青年以 ≥140/90 mmHg 作为高血压预警线，理想控制目标一般是 <130/80 mmHg。";
    }
    if (user.ageGroup === "senior") {
      return "65–79 岁诊断标准仍是 ≥140/90 mmHg。降压目标可先稳步控制在 <140/90 mmHg（能耐受再降至 <130/80），防止降压过快。";
    }
    return "80 岁及以上的控制目标一般建议 <150/90 mmHg。收缩压 ≥150 会触发高血压预警；收缩压 <110 或舒张压 <60 时，会额外提醒低血压和防跌倒。";
  }

  function elevatedLine(user) {
    if (user.ageGroup === "oldest") return "高龄留意线（收缩压 ≥150 或舒张压 ≥90）";
    if (user.ageGroup === "under18") return "成人正常高值及以上（儿童需对照分龄标准）";
    return "一级高血压及以上（≥140/90 mmHg）";
  }

  function referenceFor(user) {
    if (!user) {
      return { sbp: 140, dbp: 90, caption: "选择家人后，会按年龄画出参考线。" };
    }
    if (user.ageGroup === "oldest") {
      return {
        sbp: 150,
        dbp: 90,
        caption: "虚线是高龄安全参考线 150/90 mmHg。收缩压达到 150，或舒张压达到 90，会触发高血压预警。",
      };
    }
    if (user.ageGroup === "under18") {
      return {
        sbp: 120,
        dbp: 80,
        caption: "虚线只是成人正常上限 120/80 mmHg，不是儿童诊断标准。请按具体年龄和性别对照儿童青少年血压参照标准。",
      };
    }
    if (user.ageGroup === "senior") {
      return {
        sbp: 140,
        dbp: 90,
        caption: "虚线是成人诊断线 140/90 mmHg。65–79 岁可先把目标放在 140/90 以下，能耐受再考虑 130/80 以下。",
      };
    }
    return {
      sbp: 140,
      dbp: 90,
      caption: "虚线是成人诊断线 140/90 mmHg。中青年理想控制目标一般是 130/80 mmHg 以下。",
    };
  }

  function mixedNote(sbp, dbp, level) {
    if (level !== "hypo") return "";
    if (sbp < 90 && dbp >= 80) return "收缩压偏低，但舒张压已经到了正常高值。建议隔几分钟再测一次，排除量错。";
    if (dbp < 60 && sbp >= 120) return "舒张压偏低，但收缩压已经到了正常高值。建议隔几分钟再测一次，排除量错。";
    return "";
  }

  function formatWhen(iso) {
    const date = new Date(iso);
    const year = date.getFullYear() === new Date().getFullYear() ? "" : `${date.getFullYear()}年`;
    return `${year}${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function formatDay(date) {
    return `${date.getMonth() + 1}月${date.getDate()}日`;
  }

  function formatStamp(date) {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function toLocalInput(date) {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function rangeStart(days) {
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - (days - 1));
    return date;
  }

  function recordsInRange(records, range) {
    if (range === "all") return records;
    const start = rangeStart(range === "7d" ? 7 : 30);
    return records.filter((record) => new Date(record.measuredAt) >= start);
  }

  function average(nums) {
    if (!nums.length) return null;
    return Math.round(nums.reduce((sum, n) => sum + n, 0) / nums.length);
  }

  function buildAlert(user, records) {
    if (!user || !records.length) return null;
    const sorted = records.slice().sort(byTimeDesc);
    const latest = sorted[0];
    const level = classify(latest.systolic, latest.diastolic);
    const elderlyHigh = user.ageGroup === "oldest" && (latest.systolic >= 150 || latest.diastolic >= 90);
    const elderlyLow = user.ageGroup === "oldest" && (latest.systolic < 110 || latest.diastolic < 60);
    const when = `${formatWhen(latest.measuredAt)}（${PERIODS[latest.period]}）`;
    const reading = `${latest.systolic}/${latest.diastolic} mmHg`;
    const parts = [];

    if (level.level === "grade3") {
      parts.push(`最近一次 ${when} ${reading}，达到三级高血压（重度，收缩压 ≥180 或舒张压 ≥110）。请立即复测；若有胸痛、呼吸困难、肢体无力、说话不清或剧烈头痛，请马上急诊，不要自行加量服药。`);
    } else if (level.level === "grade2") {
      parts.push(`最近一次 ${when} ${reading}，达到二级高血压（中度，收缩压 160–179 或舒张压 100–109）。请安静休息后复测，并尽快联系医生。`);
    }

    if (elderlyHigh && level.level !== "grade2" && level.level !== "grade3") {
      parts.push(`最近一次 ${when} ${reading}，收缩压 ≥150 或舒张压 ≥90，已达到高龄高血压预警线。建议复测，并和医生商量，降压要慢，避免跌倒。`);
    } else if (elderlyHigh) {
      parts.push("这次也高于高龄安全参考线（一般建议控制在 <150/90 mmHg）。调整药物请遵医嘱。");
    }

    if (elderlyLow) {
      parts.push(`高龄低血压与防跌倒提醒：最近一次 ${reading}，收缩压 <110 或舒张压 <60。起身请放慢，防止跌倒，并把这次读数告诉医生。`);
    } else if (level.level === "hypo") {
      parts.push(`最近一次 ${when} ${reading}，属于低血压（收缩压 <90 或舒张压 <60）。如果头晕、眼前发黑或站不稳，请先坐下或躺下，必要时就医。`);
    }

    const last3 = sorted.slice(0, 3);
    const streak = last3.length === 3 && last3.every((record) => isElevated(record, user));
    if (streak) {
      const brief = last3.map((record) => `${record.systolic}/${record.diastolic}`).join("、");
      parts.push(`最近连续 3 次都偏高（${brief} mmHg）。当前留意线是${elevatedLine(user)}。建议固定时间继续监测，并把这三次一起给医生看。`);
    }

    const mixed = mixedNote(latest.systolic, latest.diastolic, level.level);
    if (mixed) parts.push(mixed);
    if (user.ageGroup === "under18") {
      parts.push("18 岁以下需结合具体年龄与性别对照中国儿童青少年血压参照标准，异常时建议咨询儿科医生。");
    }
    if (user.gender === "female" && user.ageGroup === "adult" && isSoftHigh(level.level)) {
      parts.push("如处于孕期或更年期波动期，请遵医嘱评估。");
    }

    const urgent = level.level === "grade2" || level.level === "grade3" || elderlyHigh || elderlyLow || level.level === "hypo";
    if (!urgent && !streak) return null;

    let tone = "watch";
    let what = "连续偏高提醒";
    if (level.level === "grade3") {
      tone = "critical";
      what = "三级高血压预警";
    } else if (level.level === "grade2") {
      tone = "high";
      what = "二级高血压预警";
    } else if (elderlyHigh) {
      tone = "high";
      what = "高龄高血压预警";
    } else if (elderlyLow) {
      tone = "low";
      what = "高龄低血压与防跌倒提醒";
    } else if (level.level === "hypo") {
      tone = "low";
      what = "低血压提醒";
    }

    return { tone, title: `${user.name} · ${what}`, parts };
  }

  function render() {
    renderUsers();
    renderBanner();
    renderFormContext();
    renderInsight();
    renderStats();
    renderChart();
    renderHistory();
  }

  function renderUsers() {
    const user = activeUser();
    const list = document.getElementById("userList");
    document.getElementById("editUser").disabled = !user;
    document.getElementById("deleteUser").disabled = !user;
    document.getElementById("profileHint").textContent = user
      ? `正在查看${user.name}。下面的录入、统计、趋势和历史都只属于这个人。`
      : "切换后，录入、统计、趋势和历史都会换成这个人的数据。";

    if (!data.users.length) {
      list.innerHTML = '<p class="empty-copy">还没有家庭成员。点「新建档案」，先记下姓名、性别和年龄段。</p>';
      return;
    }

    list.innerHTML = data.users.map((item) => `
      <button type="button" class="user-chip${item.id === data.activeUserId ? " is-active" : ""}" data-user-id="${esc(item.id)}" aria-pressed="${item.id === data.activeUserId}">
        <span class="avatar" aria-hidden="true">${esc(item.name.slice(0, 1))}</span>
        <span>
          <span class="chip-name">${esc(item.name)}</span><br>
          <span class="chip-meta">${GENDERS[item.gender]} · ${AGE_GROUPS[item.ageGroup].short}</span>
        </span>
      </button>
    `).join("");
  }

  function renderBanner() {
    const el = document.getElementById("banner");
    const alert = buildAlert(activeUser(), userRecords());
    if (!alert) {
      el.hidden = true;
      el.innerHTML = "";
      delete el.dataset.signature;
      return;
    }
    const signature = `${alert.tone}|${alert.title}|${alert.parts.join("|")}`;
    el.hidden = false;
    el.className = `banner banner-${alert.tone}`;
    if (el.dataset.signature === signature) return;
    el.dataset.signature = signature;
    el.innerHTML = `
      <p class="kicker">请留意</p>
      <h2>${esc(alert.title)}</h2>
      ${alert.parts.map((part) => `<p>${esc(part)}</p>`).join("")}
      <p class="banner-disclaimer">仅供参考，不替代医疗诊断。</p>
    `;
  }

  function renderFormContext() {
    const user = activeUser();
    document.getElementById("formUserName").textContent = user ? user.name : "（尚未选择）";
    document.getElementById("entryFields").disabled = !user;
  }

  function renderInsight() {
    const root = document.getElementById("insight");
    const user = activeUser();
    if (!user) {
      root.innerHTML = `
        <h2>这次怎么看</h2>
        <p class="advice">先在上面建好家人档案。选好性别和年龄段之后，这里会按这个人的情况解释血压。</p>
      `;
      return;
    }

    const latest = userRecords().slice().sort(byTimeDesc)[0];
    if (!latest) {
      root.innerHTML = `
        <p class="insight-kicker">${esc(user.name)} · ${GENDERS[user.gender]} · ${AGE_GROUPS[user.ageGroup].full}</p>
        <h2>还没有记录</h2>
        <div class="advice"><p>${esc(ageGoal(user))}</p><p>量完血压后，把高压、低压和心率填在旁边。</p></div>
      `;
      return;
    }

    const level = classify(latest.systolic, latest.diastolic);
    const lines = [readingSentence(latest, level), ageGoal(user)];
    if (user.ageGroup === "oldest" && level.level === "grade1" && latest.systolic < 150 && latest.diastolic < 90) {
      lines.push("按成人分级这是一级，但还没有超过高龄安全参考线 150/90 mmHg。要不要处理，请医生结合平时血压判断。");
    }
    if (user.ageGroup === "oldest" && (latest.systolic < 110 || latest.diastolic < 60) && level.level !== "hypo") {
      lines.push("成人分级还没有到低血压（收缩压 <90 或舒张压 <60），但已经碰到高龄防跌倒范围：收缩压 <110 或舒张压 <60。");
    }
    if (user.gender === "female" && user.ageGroup === "adult" && isSoftHigh(level.level)) {
      lines.push("如处于孕期或更年期波动期，请遵医嘱评估。");
    }
    if (user.ageGroup === "oldest" && (latest.systolic < 110 || latest.diastolic < 60)) {
      lines.push("高龄低血压与防跌倒提醒：起身请放慢，防止跌倒，并让医生看看降压方案是否偏强。");
    }
    const mixed = mixedNote(latest.systolic, latest.diastolic, level.level);
    if (mixed) lines.push(mixed);
    if (latest.note) lines.push(`备注：${latest.note}`);

    root.innerHTML = `
      <p class="insight-kicker">最近一次 · ${esc(formatWhen(latest.measuredAt))} · ${PERIODS[latest.period]}</p>
      <p class="reading-bp"><span class="${level.tone}">${latest.systolic}</span><span class="slash">/</span><span class="${level.tone}">${latest.diastolic}</span></p>
      <p>mmHg · 心率 ${latest.pulse} 次/分</p>
      <p><span class="badge ${level.badge}">${level.label}</span></p>
      <div class="advice">${lines.map((line) => `<p>${esc(line)}</p>`).join("")}</div>
    `;
  }

  function readingSentence(record, level) {
    const when = `${formatWhen(record.measuredAt)}（${PERIODS[record.period]}）`;
    const reading = `${record.systolic}/${record.diastolic} mmHg`;
    const text = {
      hypo: `最近一次 ${when} ${reading}，属于低血压。`,
      normal: `最近一次 ${when} ${reading}，落在正常血压范围。`,
      highnormal: `最近一次 ${when} ${reading}，属于正常高值，还不是高血压，建议继续观察。`,
      grade1: `最近一次 ${when} ${reading}，属于一级高血压（轻度）。`,
      grade2: `最近一次 ${when} ${reading}，属于二级高血压（中度）。`,
      grade3: `最近一次 ${when} ${reading}，属于三级高血压（重度）。`,
    };
    return text[level.level];
  }

  function renderStats() {
    const user = activeUser();
    const title = document.getElementById("statsTitle");
    const note = document.getElementById("statsNote");
    const root = document.getElementById("stats");
    title.textContent = user ? `近 7 天概况 · ${user.name}` : "近 7 天概况";

    if (!user) {
      note.textContent = "请先新建家庭成员。";
      root.innerHTML = statCards(null, null, null, null, false, "");
      return;
    }

    const start = rangeStart(7);
    const week = userRecords().filter((record) => new Date(record.measuredAt) >= start);
    note.textContent = week.length
      ? `${formatDay(start)}至今天，共 ${week.length} 次测量。`
      : `${formatDay(start)}至今天还没有记录。`;

    if (!week.length) {
      root.innerHTML = statCards(null, null, null, null, false, "近 7 天无记录");
      return;
    }

    const abnormal = week.filter((record) => isAbnormal(record, user)).length;
    const avgS = average(week.map((record) => record.systolic));
    const avgD = average(week.map((record) => record.diastolic));
    const avgP = average(week.map((record) => record.pulse));
    root.innerHTML = statCards(avgS, avgD, avgP, abnormal, abnormal > 0, `共 ${week.length} 次测量`);
  }

  function statCards(sbp, dbp, pulse, abnormal, warn, abnormalUnit) {
    const show = (value, unit) => `
      <strong class="stat-value">${value === null ? "—" : value}</strong>
      <span class="unit">${unit}</span>
    `;
    return `
      <article class="stat"><div class="stat-label">平均高压</div>${show(sbp, "mmHg")}</article>
      <article class="stat"><div class="stat-label">平均低压</div>${show(dbp, "mmHg")}</article>
      <article class="stat"><div class="stat-label">平均心率</div>${show(pulse, "次/分")}</article>
      <article class="stat${warn ? " warn" : ""}"><div class="stat-label">异常次数</div>${show(abnormal, abnormalUnit || "次")}</article>
    `;
  }

  const referencePlugin = {
    id: "ageReference",
    afterDraw(chart) {
      const opts = chart.options.plugins && chart.options.plugins.ageReference;
      if (!opts || !chart.chartArea || chart.chartArea.width < 10) return;
      const { left, right, top, bottom } = chart.chartArea;
      const yScale = chart.scales.y;
      const ctx = chart.ctx;
      ctx.save();
      ctx.font = '13px "Microsoft YaHei", "PingFang SC", sans-serif';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 4]);
      drawLine(opts.sbp, "#9f1239", `高压参考 ${opts.sbp}`);
      drawLine(opts.dbp, "#0f766e", `低压参考 ${opts.dbp}`);
      ctx.restore();

      function drawLine(value, color, text) {
        const y = yScale.getPixelForValue(value);
        if (y < top || y > bottom) return;
        ctx.strokeStyle = color;
        ctx.beginPath();
        ctx.moveTo(left, y);
        ctx.lineTo(right, y);
        ctx.stroke();
        const width = ctx.measureText(text).width;
        const labelY = y - 18 < top ? y + 16 : y - 6;
        ctx.fillStyle = "rgba(255, 253, 249, 0.92)";
        ctx.fillRect(left + 6, labelY - 12, width + 8, 16);
        ctx.fillStyle = color;
        ctx.fillText(text, left + 10, labelY);
      }
    },
  };

  function renderChart() {
    document.querySelectorAll("#chartRange button").forEach((button) => {
      const on = button.dataset.range === state.chartRange;
      button.classList.toggle("is-active", on);
      button.setAttribute("aria-pressed", on ? "true" : "false");
    });

    const caption = document.getElementById("chartCaption");
    const empty = document.getElementById("chartEmpty");
    const user = activeUser();
    if (state.chart) {
      state.chart.destroy();
      state.chart = null;
    }

    if (!user) {
      caption.textContent = "选择家人后，这里会画出收缩压和舒张压。";
      empty.hidden = false;
      empty.textContent = "还没有选择家人。";
      return;
    }

    const ref = referenceFor(user);
    caption.textContent = ref.caption;
    const points = recordsInRange(userRecords().slice().sort(byTimeAsc), state.chartRange);
    if (!points.length) {
      empty.hidden = false;
      empty.textContent = state.chartRange === "all"
        ? "还没有测量记录。保存第一条之后，趋势线会出现在这里。"
        : "这个时间范围内还没有记录，可以改看 30 天或全部。";
      return;
    }
    if (typeof Chart === "undefined") {
      empty.hidden = false;
      empty.textContent = "图表组件没有加载。请确认 vendor 文件夹和 index.html 放在一起。";
      return;
    }

    empty.hidden = true;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    try {
      state.chart = new Chart(document.getElementById("trendChart"), {
        type: "line",
        plugins: [referencePlugin],
        data: {
          labels: points.map((record) => formatAxis(record.measuredAt, points.length > 12)),
          datasets: [
            lineDataset("收缩压", points.map((record) => record.systolic), "#c2410c"),
            lineDataset("舒张压", points.map((record) => record.diastolic), "#0f766e"),
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          animation: reduceMotion ? false : { duration: 450 },
          interaction: { mode: "index", intersect: false },
          plugins: {
            legend: {
              position: "bottom",
              labels: { usePointStyle: true, padding: 16, font: { size: 14 } },
            },
            ageReference: { sbp: ref.sbp, dbp: ref.dbp },
            tooltip: {
              callbacks: {
                title(items) {
                  const record = points[items[0].dataIndex];
                  return `${formatWhen(record.measuredAt)} ${PERIODS[record.period]}`;
                },
                label(ctx) {
                  return ` ${ctx.dataset.label} ${ctx.parsed.y} mmHg`;
                },
                footer(items) {
                  return points[items[0].dataIndex].note || "";
                },
              },
            },
          },
          scales: {
            x: {
              grid: { display: false },
              ticks: { color: "#44403c", maxRotation: 0, autoSkip: true, maxTicksLimit: 6, font: { size: 12 } },
            },
            y: {
              suggestedMin: 30,
              suggestedMax: Math.max(ref.sbp + 20, ...points.map((record) => record.systolic)) + 12,
              ticks: { color: "#44403c", maxTicksLimit: 7, font: { size: 13 } },
              grid: { color: "rgba(28, 25, 23, 0.08)" },
              border: { display: false },
              title: { display: true, text: "mmHg", font: { size: 13 } },
            },
          },
        },
      });
    } catch (err) {
      empty.hidden = false;
      empty.textContent = "图表暂时画不出来，记录本身已经保存。";
    }
  }

  function lineDataset(label, values, color) {
    return {
      label,
      data: values,
      borderColor: color,
      backgroundColor: color,
      pointBackgroundColor: "#fffdf9",
      pointBorderColor: color,
      pointBorderWidth: 2,
      pointRadius: values.length === 1 ? 6 : 4,
      pointHoverRadius: 7,
      tension: 0.25,
      borderWidth: 2.5,
    };
  }

  function formatAxis(iso, dense) {
    const date = new Date(iso);
    const day = `${date.getMonth() + 1}/${date.getDate()}`;
    if (dense) return day;
    return `${day} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function renderHistory() {
    const select = document.getElementById("historyFilter");
    if (select.value !== state.historyFilter) select.value = state.historyFilter;
    const user = activeUser();
    const meta = document.getElementById("historyMeta");
    const root = document.getElementById("history");
    document.getElementById("exportUser").disabled = !user || userRecords().length === 0;
    document.getElementById("exportAll").disabled = data.records.length === 0;

    if (!user) {
      meta.textContent = "建立档案后，历史会显示在这里。";
      root.innerHTML = "";
      return;
    }

    const all = userRecords().slice().sort(byTimeDesc);
    const visible = state.historyFilter === "all"
      ? all
      : all.filter((record) => classify(record.systolic, record.diastolic).level === state.historyFilter);
    meta.textContent = `${user.name}的记录，共 ${all.length} 条，当前显示 ${visible.length} 条。`;
    if (!visible.length) {
      root.innerHTML = `<p class="empty-copy">${all.length ? "没有符合这个状态的记录。" : "还没有测量记录。"}</p>`;
      return;
    }

    root.innerHTML = visible.map((record) => {
      const level = classify(record.systolic, record.diastolic);
      const note = record.note ? `<p class="record-note">${esc(record.note)}</p>` : "";
      return `
        <article class="record">
          <div>
            <div><strong>${esc(formatWhen(record.measuredAt))}</strong> <span class="muted">${PERIODS[record.period]}</span></div>
            <div class="record-bp">${record.systolic}/${record.diastolic} <span class="unit">mmHg</span></div>
            <div class="muted">心率 ${record.pulse} 次/分</div>
          </div>
          <div class="record-side">
            <span class="badge ${level.badge}">${level.label}</span>
            <button type="button" class="btn btn-ghost btn-small" data-delete-id="${esc(record.id)}">删除</button>
          </div>
          ${note}
        </article>
      `;
    }).join("");
  }

  function toast(message) {
    const el = document.getElementById("toast");
    el.textContent = message;
    el.classList.add("show");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => el.classList.remove("show"), 2600);
  }

  function askConfirm(message) {
    const dialog = document.getElementById("confirmDialog");
    document.getElementById("confirmMessage").textContent = message;
    dialog.showModal();
    return new Promise((resolve) => {
      dialog.addEventListener("close", () => {
        resolve(dialog.returnValue === "ok");
      }, { once: true });
    });
  }

  function openUserDialog(mode) {
    state.dialogMode = mode;
    const editing = mode === "edit" ? activeUser() : null;
    const error = document.getElementById("userFormError");
    error.hidden = true;
    error.textContent = "";
    document.getElementById("userDialogTitle").textContent = mode === "edit" ? "编辑档案" : "新建档案";
    document.getElementById("userSave").textContent = mode === "edit" ? "保存修改" : "保存档案";
    document.getElementById("userName").value = editing ? editing.name : "";
    document.querySelectorAll('input[name="gender"]').forEach((input) => {
      input.checked = editing ? input.value === editing.gender : false;
    });
    document.querySelectorAll('input[name="ageGroup"]').forEach((input) => {
      input.checked = editing ? input.value === editing.ageGroup : false;
    });
    document.getElementById("userDialog").showModal();
    document.getElementById("userName").focus();
  }

  function readUserForm() {
    const name = document.getElementById("userName").value.trim();
    const gender = document.querySelector('input[name="gender"]:checked');
    const ageGroup = document.querySelector('input[name="ageGroup"]:checked');
    if (!name) return { ok: false, message: "请填写姓名或昵称。" };
    if (!gender) return { ok: false, message: "请选择性别。" };
    if (!ageGroup) return { ok: false, message: "请选择年龄段。" };
    return { ok: true, value: { name, gender: gender.value, ageGroup: ageGroup.value } };
  }

  function showUserError(message) {
    const error = document.getElementById("userFormError");
    error.hidden = false;
    error.textContent = message;
  }

  function setDefaultWhen() {
    const input = document.getElementById("measuredAt");
    if (!input.value) input.value = toLocalInput(new Date());
    const hour = new Date().getHours();
    const period = document.getElementById("period");
    if (hour >= 5 && hour < 10) period.value = "morning";
    else if (hour >= 10 && hour < 18) period.value = "afternoon";
    else period.value = "bedtime";
  }

  function readInt(id) {
    const raw = document.getElementById(id).value.trim();
    if (!/^\d+$/.test(raw)) return null;
    return Number(raw);
  }

  function csvCell(value) {
    let text = String(value ?? "");
    if (/^[=+\-@]/.test(text)) text = `'${text}`;
    if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
    return text;
  }

  function recordRow(user, record) {
    const level = classify(record.systolic, record.diastolic);
    return [
      user.name,
      GENDERS[user.gender],
      AGE_GROUPS[user.ageGroup].full,
      formatStamp(new Date(record.measuredAt)),
      PERIODS[record.period],
      record.systolic,
      record.diastolic,
      record.pulse,
      level.label,
      record.note || "",
    ];
  }

  function downloadCsv(filename, rows) {
    const header = ["用户名", "性别", "年龄段", "测量时间", "测量时段", "收缩压(mmHg)", "舒张压(mmHg)", "心率(次/分)", "分级结果", "备注"];
    const csv = `\uFEFF${[header, ...rows].map((cols) => cols.map(csvCell).join(",")).join("\r\n")}`;
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  function fileDay() {
    const date = new Date();
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  function safeName(name) {
    return name.replace(/[\\/:*?"<>|]/g, "").trim() || "家人";
  }

  function bindEvents() {
    document.getElementById("addUser").addEventListener("click", () => openUserDialog("create"));
    document.getElementById("editUser").addEventListener("click", () => {
      if (activeUser()) openUserDialog("edit");
    });
    document.getElementById("deleteUser").addEventListener("click", async () => {
      const user = activeUser();
      if (!user) return;
      const ok = await askConfirm(`确定删除「${user.name}」以及这个人的全部血压记录吗？删除后无法恢复。`);
      if (!ok) return;
      data.records = data.records.filter((record) => record.userId !== user.id);
      data.users = data.users.filter((item) => item.id !== user.id);
      data.activeUserId = data.users[0] ? data.users[0].id : null;
      state.historyFilter = "all";
      save();
      render();
      toast("档案已删除");
    });

    document.getElementById("userList").addEventListener("click", (event) => {
      const button = event.target.closest("[data-user-id]");
      if (!button || button.dataset.userId === data.activeUserId) return;
      data.activeUserId = button.dataset.userId;
      state.historyFilter = "all";
      save();
      render();
    });

    document.getElementById("userCancel").addEventListener("click", () => {
      document.getElementById("userDialog").close();
    });

    document.getElementById("userForm").addEventListener("submit", (event) => {
      event.preventDefault();
      const result = readUserForm();
      if (!result.ok) {
        showUserError(result.message);
        return;
      }
      if (state.dialogMode === "edit") {
        const user = activeUser();
        if (!user) return;
        user.name = result.value.name;
        user.gender = result.value.gender;
        user.ageGroup = result.value.ageGroup;
        toast("档案已更新");
      } else {
        const user = {
          id: uid(),
          name: result.value.name,
          gender: result.value.gender,
          ageGroup: result.value.ageGroup,
          createdAt: new Date().toISOString(),
        };
        data.users.push(user);
        data.activeUserId = user.id;
        state.historyFilter = "all";
        toast(`已建立${user.name}的档案`);
      }
      save();
      document.getElementById("userDialog").close();
      render();
    });

    document.getElementById("confirmOk").addEventListener("click", () => {
      document.getElementById("confirmDialog").close("ok");
    });
    document.getElementById("confirmCancel").addEventListener("click", () => {
      document.getElementById("confirmDialog").close("cancel");
    });

    document.getElementById("entryForm").addEventListener("input", () => {
      document.getElementById("formError").hidden = true;
    });
    document.getElementById("entryForm").addEventListener("submit", (event) => {
      event.preventDefault();
      const error = document.getElementById("formError");
      const fail = (message) => {
        error.hidden = false;
        error.textContent = message;
      };
      const user = activeUser();
      if (!user) return fail("请先新建一位家庭成员，再保存血压。");

      const measuredRaw = document.getElementById("measuredAt").value;
      if (!measuredRaw) return fail("请选择测量日期和时间。");
      const measured = new Date(measuredRaw);
      if (Number.isNaN(measured.getTime())) return fail("测量时间看起来不对，请重新选择。");
      if (measured.getTime() > Date.now() + 5 * 60 * 1000) return fail("测量时间不能晚于现在。");

      const systolic = readInt("systolic");
      const diastolic = readInt("diastolic");
      const pulse = readInt("pulse");
      if (systolic === null) return fail("请填写收缩压，使用整数。");
      if (diastolic === null) return fail("请填写舒张压，使用整数。");
      if (pulse === null) return fail("请填写心率，使用整数。");
      if (systolic < 60 || systolic > 260 || diastolic < 40 || diastolic > 160) {
        return fail("这个数值不太常见，请再看一眼血压计。收缩压可填 60–260，舒张压可填 40–160。");
      }
      if (systolic <= diastolic) return fail("收缩压应高于舒张压，请再看一眼血压计。");
      if (pulse < 30 || pulse > 220) return fail("心率请填 30–220 之间的整数。");

      data.records.push({
        id: uid(),
        userId: user.id,
        measuredAt: measured.toISOString(),
        period: document.getElementById("period").value,
        systolic,
        diastolic,
        pulse,
        note: document.getElementById("note").value.trim().slice(0, 200),
        createdAt: new Date().toISOString(),
      });
      save();
      document.getElementById("systolic").value = "";
      document.getElementById("diastolic").value = "";
      document.getElementById("pulse").value = "";
      document.getElementById("note").value = "";
      document.getElementById("measuredAt").value = toLocalInput(new Date());
      error.hidden = true;
      render();
      toast(`已记在${user.name}名下`);
      document.getElementById("systolic").focus();
    });

    document.querySelectorAll('input[type="number"]').forEach((input) => {
      input.addEventListener("wheel", (event) => {
        if (document.activeElement === input) event.preventDefault();
      }, { passive: false });
    });

    document.getElementById("chartRange").addEventListener("click", (event) => {
      const button = event.target.closest("[data-range]");
      if (!button) return;
      state.chartRange = button.dataset.range;
      renderChart();
    });

    document.getElementById("historyFilter").addEventListener("change", (event) => {
      state.historyFilter = event.target.value;
      renderHistory();
    });

    document.getElementById("history").addEventListener("click", async (event) => {
      const button = event.target.closest("[data-delete-id]");
      if (!button) return;
      const record = data.records.find((item) => item.id === button.dataset.deleteId);
      if (!record) return;
      const ok = await askConfirm(`确定删除 ${formatWhen(record.measuredAt)} 的 ${record.systolic}/${record.diastolic} mmHg 这条记录吗？`);
      if (!ok) return;
      data.records = data.records.filter((item) => item.id !== record.id);
      save();
      render();
      toast("这条记录已删除");
    });

    document.getElementById("exportUser").addEventListener("click", () => {
      const user = activeUser();
      const records = userRecords().slice().sort(byTimeDesc);
      if (!user || !records.length) return toast("当前成员还没有可以导出的记录。");
      downloadCsv(`血压记录-${safeName(user.name)}-${fileDay()}.csv`, records.map((record) => recordRow(user, record)));
      toast("已导出当前成员的表格");
    });

    document.getElementById("exportAll").addEventListener("click", () => {
      const rows = data.users.flatMap((user) => (
        userRecords(user.id).slice().sort(byTimeDesc).map((record) => recordRow(user, record))
      ));
      if (!rows.length) return toast("还没有可以导出的记录。");
      downloadCsv(`血压记录-全部成员-${fileDay()}.csv`, rows);
      toast("已导出全部成员的表格");
    });
  }

  function init() {
    data = load();
    if (typeof Chart !== "undefined") {
      Chart.defaults.font.family = '"Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
      Chart.defaults.color = "#44403c";
    }
    bindEvents();
    setDefaultWhen();
    render();
  }

  init();
}());
