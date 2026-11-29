"""给 Horizon 加一个「猎奇热点雷达」：找适合中文 X 账号发的猎奇 / 搞笑 / 震撼 / 警示 / 工业工具类素材。

用法（在 Horizon 文件夹里运行）：
    cd ~/Horizon && uv run python ~/Downloads/viral_setup.py

它会：
1. 新建 profiles/viral-radar（判断标准、打分规则、输出格式）
2. 改 data/config.json（先备份成 config.backup.json）：
   - 原来的 AI 公众号来源先关掉（不删，想要再打开 enabled 就行）
   - 加 Reddit 上几个猎奇 / 震撼 / 工业 / 事故类的版块，和一个 Google 新闻搜索
   - 默认用 viral-radar 这套标准
"""
import json
import shutil
from pathlib import Path

ROOT = Path.cwd()
CFG = ROOT / "data" / "config.json"
if not CFG.exists():
    raise SystemExit("没找到 data/config.json：请先 cd ~/Horizon 再运行，并且先跑过 horizon-wizard")

PID = "viral-radar"
pdir = ROOT / "profiles" / PID
pdir.mkdir(parents=True, exist_ok=True)

(pdir / "profile.json").write_text(json.dumps({
    "id": PID,
    "name": "Viral Radar",
    "display_names": {"zh": "猎奇热点雷达"},
    "match": "match.md",
    "analysis": "analysis.md",
    "enrichment": {
        "prompt": "enrichment.md",
        "blocks": [
            {"id": "summary", "type": "section", "tools": [], "primary": True},
            {"id": "why_now", "type": "section", "tools": [], "optional": True},
            {"id": "content_angle", "type": "section", "tools": [], "optional": True},
        ],
    },
}, ensure_ascii=False, indent=2), encoding="utf-8")

(pdir / "match.md").write_text("""# 猎奇热点雷达

当一条内容适合做成中文 X（推特）账号的短视频 / 图片帖子时，使用此配置。账号风格：吐槽、猎奇、搞笑、震撼人心、警示教育、工业工具。

包括：离奇或少见的现场画面、让人惊叹的技术 / 手艺 / 工业设备和工具、搞笑意外、惊险瞬间和事故（有警示意义的）、动物趣事、令人感动或震撼的真实事件、正在全网发酵的社会热点。

不包括：纯文字的政策 / 财经 / 学术 / 科技公司新闻，政治争议，色情或露骨内容，血腥伤亡画面，未经证实的谣言，广告和推广。
""", encoding="utf-8")

(pdir / "analysis.md").write_text("""# 评估目标

评估一条内容是否适合中文 X 账号在未来 24 小时内发成一条帖子：画面感强、一句话能说清看点、普通人愿意停下来看完和转发。

# 评分标准

- **9–10：马上发。** 画面极有冲击力或极其离奇 / 好笑 / 感人，正在发酵，一句话就能讲清看点。
- **7–8：值得发。** 有明确看点和画面，适合配一句吐槽或感慨。
- **5–6：可作备选。** 有点意思但看点一般，或需要原视频 / 图片才看得懂。
- **3–4：低优先级。** 平淡、重复、只有文字没有画面感。
- **0–2：不要。** 政治、色情、血腥、谣言、广告，或与账号风格无关。

# 评估要求

只依据给出的材料，不编造细节。优先给有视频或图片的内容加分。给出 3–5 个主题标签，第一个标签用「吐槽 / 猎奇 / 搞笑 / 震撼人心 / 警示教育 / 工业工具」之一。
""", encoding="utf-8")

(pdir / "enrichment.md").write_text("""# 角色

你是一个中文 X（推特）账号的选题编辑，账号主要发猎奇、搞笑、震撼、警示、工业工具类的短视频和图片。只依据给出的材料，不把推测写成事实。

# 输出区块

- `summary`：用 1–3 句中文写清画面里发生了什么、在哪里、看点在哪。
- `why_now`：仅在材料支持时，用 1 句说明它为什么正在火或值得现在发。
- `content_angle`：给 1 句可以直接当发帖文案的中文，口语化、带一点悬念或情绪，15–40 个字，不带话题标签，不提来源，形式为「可做文案：……」。

# 写作规则

标题简短、准确，用中文。不夸大，不编造。涉及事故和伤亡时语气克制，以警示为主。
""", encoding="utf-8")

cfg = json.loads(CFG.read_text(encoding="utf-8"))
shutil.copyfile(CFG, CFG.with_name("config.backup.json"))
src = cfg.setdefault("sources", {})

# 原来的 RSS（AI 公众号）先关掉
for feed in (src.get("rss") or []):
    if isinstance(feed, dict):
        feed["enabled"] = False

subs = [
    ("interestingasfuck", 2000), ("nextfuckinglevel", 2000), ("Damnthatsinteresting", 2000),
    ("BeAmazed", 1000), ("oddlysatisfying", 1000), ("CatastrophicFailure", 500),
    ("ThatsInsane", 500), ("specializedtools", 300), ("EngineeringPorn", 300), ("IdiotsInCars", 1000),
]
src["reddit"] = {
    "enabled": True,
    "subreddits": [{"subreddit": s, "enabled": True, "sort": "top", "time_filter": "day",
                    "fetch_limit": 10, "min_score": m, "profile": PID} for s, m in subs],
}
src["google_news"] = {
    "enabled": True,
    "query": "\"caught on camera\" OR viral video OR bizarre OR incredible footage",
    "language": "en", "country": "US", "ceid": None,
    "max_results": 40, "category": "news", "profile": PID,
}

proc = cfg.setdefault("processing", {})
proc.setdefault("profiles_dir", "profiles")
proc["default_profile"] = PID
proc.setdefault("profile_settings", {})[PID] = {"threshold": 6.0, "topic_dedup": True}

CFG.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")
print("✅ 加好了「猎奇热点雷达」：profiles/viral-radar")
print("✅ data/config.json 已更新（原来的备份在 data/config.backup.json）")
print("   来源：Reddit", len(subs), "个版块 + Google 新闻搜索；原来的 AI 公众号已关掉")
print("下一步：HTTPS_PROXY=http://127.0.0.1:7897 HTTP_PROXY=http://127.0.0.1:7897 uv run --env-file .env horizon --hours 24")
