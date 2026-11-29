/* X 自动回复流程 · 后台：连接「X 时间工作流」插件
 *
 * 时间工作流是另一个插件，读不到这里的数据，所以由这里把运行状态、最近的日志、今天回复了几条发过去：
 * 数据一变就发，另外每分钟发一次，让它知道这个插件还在。没装时间工作流就什么都不做。
 * 它能叫这里做的事：开始一轮（回复几条、从哪个标签开始）、暂停、继续、停止、切到正在跑的 X 页面。
 * 回复的过程和弹窗里点「开始」完全一样，间隔、重试、乱码过滤都用弹窗里的设置。 */
"use strict";

const WF_ID = "fpfdleplbfpeaajiplfdbokjcmefdmak";   // 时间工作流的 ID（它的 manifest 里有固定 key，每台电脑都一样）
const KEYS = ["xrfStatus", "xrfLog", "xrfRunTag"];
const X_URLS = ["https://x.com/*", "https://twitter.com/*"];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, "0");
const dateKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/* ---------- 发数据给时间工作流 ---------- */
async function push() {
  try {
    const v = await chrome.storage.local.get(KEYS);
    const dayStart = new Date(new Date().setHours(0, 0, 0, 0)).getTime();
    const log = v.xrfLog || [];
    const todayDone = log.filter((l) => l.t >= dayStart && l.level === "ok" && /^✅/.test(l.text)).length;
    await chrome.runtime.sendMessage(WF_ID, { app: "自动回复流程", type: "xrf-snapshot", data: {
      status: v.xrfStatus || {}, tag: v.xrfRunTag || null, todayDone, logs: log.slice(-80),
    } });
    return true;
  } catch (e) {
    return false;      // 没装时间工作流
  }
}
let timer = 0;
chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== "local" || !KEYS.some((k) => ch[k])) return;
  /* 弹窗里自己点「开始」的那一轮，不算时间工作流里的步骤：把上一次的标记清掉 */
  if (ch.xrfStatus) {
    const was = ch.xrfStatus.oldValue || {}, now = ch.xrfStatus.newValue || {};
    if (now.active && !was.active) {
      chrome.storage.local.get(["xrfRunTag"]).then(({ xrfRunTag: t }) => {
        if (t && Date.now() - t.at > 60000) chrome.storage.local.set({ xrfRunTag: null });
      });
    }
  }
  clearTimeout(timer); timer = setTimeout(push, 400);
});
function armTick() { chrome.alarms.get("xrf-tick", (a) => { if (!a) chrome.alarms.create("xrf-tick", { delayInMinutes: 0.2, periodInMinutes: 1 }); }); }
chrome.runtime.onInstalled.addListener(() => { armTick(); push(); });
chrome.runtime.onStartup.addListener(() => { armTick(); push(); });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === "xrf-tick") push(); });
armTick();

/* ---------- 找 X 页面 ---------- */
async function ping(tabId) {
  try { return await chrome.tabs.sendMessage(tabId, { type: "ping" }); } catch (e) { return null; }
}
/* 正在跑的那个 X 页面（暂停、停止、切过去用） */
async function runningTab() {
  const { xrfRunTag: t } = await chrome.storage.local.get(["xrfRunTag"]);
  if (t && t.tabId) { const r = await ping(t.tabId); if (r && r.running) return t.tabId; }
  for (const tab of await chrome.tabs.query({ url: X_URLS })) { const r = await ping(tab.id); if (r && r.running) return tab.id; }
  return null;
}
/* ---------- 右下角窗口（时间工作流到点自动开始时用） ----------
 * 到点开始一轮自动回复时，不动主窗口：在屏幕右下角开一个 880×640 的新窗口（不抢焦点），
 * 专用的 X 页面在里面跑，主窗口继续后台干活。
 * 注意：Chrome 不让窗口大半出屏（bounds 至少 50% 要在可见屏幕里），之前「原大小、只露一小块、
 * 其余溢出屏幕」的做法会被 Chrome 拒绝（Invalid value for bounds），所以改回整个窗口都在屏内的
 * 880×640。想再大一点可以，但窗口至少一半得在屏内。
 * 同一个窗口复用：上一次的窗口还在，就按这个尺寸摆好、复用它，不攒一堆窗口。 */
const CORNER_W = 880, CORNER_H = 640;     // 右下角窗口大小；想改大改小告诉我数字就行
/* 右下角位置：拿屏幕工作区（扣掉菜单栏和 Dock），定位在主窗口所在的那个显示器上 */
async function cornerGeometry() {
  const main = await chrome.windows.getLastFocused({ windowTypes: ["normal"] }).catch(() => null);
  let left = null, top = null;
  try {
    const displays = await chrome.system.display.getInfo();
    const cx = main ? main.left + main.width / 2 : 0, cy = main ? main.top + main.height / 2 : 0;
    const d = displays.find((x) => cx >= x.bounds.left && cx < x.bounds.left + x.bounds.width && cy >= x.bounds.top && cy < x.bounds.top + x.bounds.height) || displays[0];
    const wa = d.workArea;
    left = wa.left + wa.width - CORNER_W; top = wa.top + wa.height - CORNER_H;
  } catch (e) { /* 没有 system.display 权限就退回主窗口的范围 */ }
  if (left == null && main) { left = main.left + main.width - CORNER_W; top = main.top + main.height - CORNER_H; }
  return { width: CORNER_W, height: CORNER_H, left, top };
}
async function cornerWinId() {
  const v = await chrome.storage.local.get(["xrfCornerWin"]);
  const id = v.xrfCornerWin;
  if (!id) return null;
  try { const w = await chrome.windows.get(id); return w ? id : null; }
  catch (e) { return null; }
}
/* 在右下角窗口里打开 url；已经开着首页标签页就直接用它 */
async function openCornerWindow(url) {
  const g = await cornerGeometry();
  const existing = await cornerWinId();
  if (existing != null) {
    try {
      /* 沿用旧的窗口时也按 880×640 摆回右下角：之前出屏的窗口（v1.1.5/v1.1.6）要拉回来，不然还留在屏外 */
      await chrome.windows.update(existing, { width: g.width, height: g.height, ...(g.left != null ? { left: Math.max(0, g.left), top: Math.max(0, g.top) } : {}) });
      const tabs = await chrome.tabs.query({ windowId: existing });
      const hit = tabs.find((t) => /^https:\/\/(x|twitter)\.com\/home/.test(t.url || ""));
      if (hit) { await chrome.tabs.update(hit.id, { url, active: true }); return hit; }
      return await chrome.tabs.create({ url, windowId: existing, active: true });
    } catch (e) { /* 小窗口没了，往下新建 */ }
  }
  const win = await chrome.windows.create({ url, type: "normal", width: g.width, height: g.height, ...(g.left != null ? { left: Math.max(0, g.left), top: Math.max(0, g.top) } : {}), focused: false });
  await chrome.storage.local.set({ xrfCornerWin: win.id });
  const tabs = await chrome.tabs.query({ windowId: win.id });
  return tabs[0] || null;
}

/* 往日志里写一行（弹窗和时间工作流都能看到） */
async function bgLog(text, level = "info") {
  try {
    const { xrfLog = [] } = await chrome.storage.local.get(["xrfLog"]);
    xrfLog.push({ t: Date.now(), text, level });
    await chrome.storage.local.set({ xrfLog: xrfLog.slice(-200) });
  } catch (e) { /* 写不进就不写 */ }
}

/* 这一轮跑完了：如果跑的是右下角窗口里的专用页面，就把那个窗口关掉。
 * 只认页面脚本跑完时发来的 xrf-run-ended（不是看状态变化——刷新页面时也会写一次「任务中断」，那次不能关）。
 * 消息里自带是哪个标签页发来的（sender.tab），直接认这个，不靠 xrfRunTag：
 * 弹窗手动在主窗口跑的那轮不管；手动在右下角窗口里跑的那轮照样关。
 * 右下角窗口里还有别的轮在跑也不关。
 * 修复 1.1.4/1.1.5 没关掉的原因：原来监听里直接 return false 就撒手不管了，
 * 后台服务进程可能在关窗的几步等待中途被 Chrome 挂起，关窗没走完就没了。
 * 现在 return true 并等关完再回消息，进程会一直活到关完为止。 */
async function closeCornerWindowIfDone(senderTab) {
  const corner = await cornerWinId();
  if (corner == null) return "no-window";
  if (!senderTab || senderTab.windowId !== corner) return "not-corner";   // 这一轮不是在右下角窗口里跑的
  for (const tb of await chrome.tabs.query({ windowId: corner })) {
    const r = await ping(tb.id);
    if (r && r.running) return "still-running";   // 右下角窗口里还有别的轮在跑
  }
  try { await chrome.windows.remove(corner); } catch (e) { return "already-closed"; }
  await chrome.storage.local.remove(["xrfCornerWin", "xrfOwnTab"]);
  return "closed";
}
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg && msg.type === "xrf-run-ended") {
    /* return true：等关窗走完再回消息，后台进程不会中途被挂起 */
    closeCornerWindowIfDone(sender.tab).then((r) => {
      if (r === "closed") bgLog("✅ 这一轮跑完了，右下角窗口已自动关掉", "ok");
      else if (r === "still-running") bgLog("右下角窗口里还有一轮在跑，这次没关", "warn");
      reply({ ok: true, closed: r === "closed" });
    }).catch(() => reply({ ok: false }));
    return true;
  }
  return false;
});
/* 工作区：Mac 上用 ws 停在屏幕右下角、大半在屏幕外的那个 Chrome 窗口。
 * 认法：露在屏幕里的面积不到 60% 的普通窗口（不算自动回复自己的右下角小窗口）；
 * 你用 ws show 把它拉出来的时候认不出，就用上次认出来的那个 */
async function wsWindow() {
  let displays = [];
  try { displays = await chrome.system.display.getInfo(); } catch (e) { /* 没有权限 */ }
  const corner = await cornerWinId();
  const wins = (await chrome.windows.getAll({ windowTypes: ["normal"] })).filter((w) => w.id !== corner);
  const shown = (w) => {
    let a = 0;
    for (const d of displays) {
      const r = d.bounds;
      const x = Math.max(0, Math.min(w.left + w.width, r.left + r.width) - Math.max(w.left, r.left));
      const y = Math.max(0, Math.min(w.top + w.height, r.top + r.height) - Math.max(w.top, r.top));
      a += x * y;
    }
    return a / Math.max(1, w.width * w.height);
  };
  const { xrfWsWin } = await chrome.storage.local.get(["xrfWsWin"]);
  if (displays.length) {
    const hits = wins.filter((w) => w.state === "normal" && shown(w) < 0.6).sort((a, b) => shown(a) - shown(b));
    /* 右下角停着好几个窗口（比如回关助手的那个也被 ws 停过去了）：认准上次用的那个，不换来换去 */
    const hit = hits.find((w) => w.id === xrfWsWin) || hits[0];
    if (hit) { if (hit.id !== xrfWsWin) await chrome.storage.local.set({ xrfWsWin: hit.id }); return hit.id; }
  }
  return xrfWsWin && wins.some((w) => w.id === xrfWsWin) ? xrfWsWin : null;
}

/* 专用的 X 页面：有工作区就开在工作区里（跑完不关工作区）；没有工作区才用右下角小窗口（跑完自动关） */
async function ownTab() {
  const ws = await wsWindow();
  const { xrfOwnTab } = await chrome.storage.local.get(["xrfOwnTab"]);
  if (xrfOwnTab) {
    try {
      let t = await chrome.tabs.get(xrfOwnTab);
      /* 只复用已经在工作区 / 小窗口里的专用页面；旧版留在主窗口里的那一页不再接管，留在原地当普通标签页 */
      const corner = await cornerWinId();
      const home = (ws != null && t.windowId === ws) || (corner != null && t.windowId === corner);
      if (home && /^https:\/\/(x|twitter)\.com\//.test(t.url || t.pendingUrl || "")) {
        await chrome.tabs.update(t.id, { active: true });           // 在窗口里切到前面：在后台的页面 Chrome 会把它放慢
        if (!(await ping(t.id))) await chrome.tabs.reload(t.id);    // 插件更新过 / 页面卡住：刷新一下
        return t;
      }
    } catch (e) { /* 已经被关掉了 */ }
  }
  let t;
  if (ws != null) {
    const before = await chrome.windows.getLastFocused({ windowTypes: ["normal"] }).catch(() => null);
    t = await chrome.tabs.create({ url: "https://x.com/home", windowId: ws, active: true });
    /* 有的系统上在工作区开页面会把焦点带过去：还给你原来在用的窗口 */
    const now = await chrome.windows.getLastFocused({ windowTypes: ["normal"] }).catch(() => null);
    if (before && before.id !== ws && now && now.id === ws) await chrome.windows.update(before.id, { focused: true }).catch(() => {});
    bgLog("在工作区（右下角 ws 窗口）里开始", "info");
  } else {
    t = await openCornerWindow("https://x.com/home");
    if (!t) throw new Error("小窗口没打开");
  }
  await chrome.storage.local.set({ xrfOwnTab: t.id });
  return t;
}

/* 开始一轮：在专用的 X 页面上，从首页的标签（默认「为你推荐」）开始回复 */
async function startRun(m) {
  if (await runningTab()) return { ok: false, reason: "自动回复已经在跑了，等这一轮跑完，或者先点「停止」。" };
  const tab = await ownTab();
  let ok = false;
  for (let i = 0; i < 60 && !ok; i++) { ok = !!(await ping(tab.id)); if (!ok) await sleep(500); }
  if (!ok) return { ok: false, reason: "X 页面 30 秒还没加载好，刷新一下 X 页面再试。" };
  await chrome.storage.local.set({ xrfRunTag: { stepId: m.stepId || "", date: m.date || dateKey(new Date()), at: Date.now(), tabId: tab.id } });
  try {
    await chrome.tabs.sendMessage(tab.id, { type: "start", opts: { maxPosts: m.count, tab: m.tab, fromHome: true } });
  } catch (e) {
    return { ok: false, reason: "X 页面没响应，刷新一下 X 页面再试。" };
  }
  push();
  return { ok: true };
}
async function control(type) {
  const id = await runningTab();
  if (!id) return { ok: false, reason: "现在没有在跑的自动回复。" };
  if (type === "focus") {
    const tab = await chrome.tabs.update(id, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
    return { ok: true };
  }
  try { await chrome.tabs.sendMessage(id, { type }); } catch (e) { return { ok: false, reason: "X 页面没响应。" }; }
  return { ok: true };
}

/* ---------- 时间工作流发来的请求 ---------- */
chrome.runtime.onMessageExternal.addListener((msg, sender, send) => {
  if (sender.id !== WF_ID || !msg) return false;
  const reply = (p) => { p.then(send, (e) => send({ ok: false, reason: String(e && e.message || e) })); return true; };
  switch (msg.type) {
    case "xrf-pull": return reply(push().then((ok) => ({ ok })));
    case "xrf-start": return reply(startRun(msg));
    case "xrf-pause": return reply(control("pause"));
    case "xrf-resume": return reply(control("resume"));
    case "xrf-stop": return reply(control("stop"));
    case "xrf-focus": return reply(control("focus"));
  }
  return false;
});

globalThis.__xrf = { push, startRun, control };
