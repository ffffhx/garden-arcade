import { PosterAnimator } from './posters.js';

const HUB_STATS_KEY = 'garden_games_hub.stats.v1';
const GARDEN_SHARED_STATS_KEY = 'garden_games_stats_v1';

/**
 * Pure-static 6-game catalog (zero backend dependencies).
 * All game URLs are relative paths so GitHub Pages subpath hosting
 * (/garden-arcade/) and local static preview work identically with
 * 100% shared same-origin localStorage.
 */
const GAMES_CATALOG = [
  {
    slug: 'frostfall-3d',
    title: '极寒72小时 3D',
    subtitle: 'Frostfall: Last Shelter 3D · v15.0',
    tagline: '余温脚印 × 9:16战报海报 × 30日热力 × 极光夜空 · 守住 -100°C 最后灯火',
    genre: '3D 生存',
    category: '3d',
    tags: ['v15.0 旗舰', '余温脚印', '9:16战报海报', '30日热力'],
    accent: '#f97316',
    accentSecondary: '#38bdf8',
    posterTheme: 'frostfall3d',
    badgeText: '🔥 头号旗舰 v15.0',
    flagship: true,
    storageKey: GARDEN_SHARED_STATS_KEY,
    storageType: 'frostfall-3d',
    gameUrl: './games/frostfall-3d/index.html',
  },
  {
    slug: 'multiplier-pinball',
    title: '弹球印钞机',
    subtitle: 'Multiplier Pinball',
    tagline: '物理弹珠 × 倍率裂变，一球触发印钞狂潮与每日随机种子冲榜',
    genre: '肉鸽弹珠',
    category: 'arcade',
    tags: ['物理弹珠', '倍率爽感', '每日种子'],
    accent: '#10b981',
    accentSecondary: '#fbbf24',
    posterTheme: 'pinball',
    badgeText: '超高爽感 · 纯静态直连',
    flagship: false,
    storageKey: 'multiplier_pinball.profile.v1',
    storageType: 'multiplier-pinball',
    gameUrl: './games/multiplier-pinball/index.html',
  },
  {
    slug: 'bolt-pop',
    title: '拆弹拧螺丝',
    subtitle: 'Bolt Pop!',
    tagline: '多层机械板精密拆解，真益智可解关卡，拧错一颗引爆连锁危机',
    genre: '机关解谜',
    category: 'arcade',
    tags: ['真益智解谜', '物理掉落', '解压连消'],
    accent: '#ff4d6d',
    accentSecondary: '#38bdf8',
    posterTheme: 'boltpop',
    badgeText: '烧脑上头 · 纯静态直连',
    flagship: false,
    storageKey: 'bolt_pop_puzzle_progress_v2',
    storageType: 'bolt-pop',
    gameUrl: './games/bolt-pop/index.html',
  },
  {
    slug: 'frostfall-shelter',
    title: '极寒72小时 2D',
    subtitle: 'Frostfall 72H · 实景交互版',
    tagline: '暴雪末日守望火炉，昼夜拾荒与温度博弈，熬过最绝望的 72 小时',
    genre: '末日生存',
    category: 'arcade',
    tags: ['实景交互', '温度博弈', '硬核策略'],
    accent: '#38bdf8',
    accentSecondary: '#f97316',
    posterTheme: 'frostfall',
    badgeText: '氛围拉满 · 纯静态直连',
    flagship: false,
    storageKey: 'frostfall_shelter',
    storageType: 'frostfall-2d',
    gameUrl: './games/frostfall-shelter/index.html',
  },
  {
    slug: 'slice-greed',
    title: '一刀切半：贪心切割王',
    subtitle: 'Slice Greed',
    tagline: '赛博霓虹水晶精准一刀切，贪心多切一寸还是见好就收？',
    genre: '极简街机',
    category: 'arcade',
    tags: ['精准切割', '风险博弈', '一局十秒'],
    accent: '#ec4899',
    accentSecondary: '#bef264',
    posterTheme: 'slicegreed',
    badgeText: '贪心挑战 · 纯静态直连',
    flagship: false,
    storageKey: GARDEN_SHARED_STATS_KEY,
    storageType: 'slice-greed',
    gameUrl: './games/slice-greed/index.html',
  },
  {
    slug: 'magnet-rush-3d',
    title: '磁阵突围 3D',
    subtitle: 'Magnet Rush 3D',
    tagline: '3D 磁极瞬时切换冲刺 × 军团轨炮射击，在正负斥力中极限突围',
    genre: '3D 动作',
    category: '3d',
    tags: ['3D 跑酷', '磁极引力', '轨炮射击'],
    accent: '#6366f1',
    accentSecondary: '#22d3ee',
    posterTheme: 'magnetrush',
    badgeText: '3D 疾速 · 纯静态直连',
    flagship: false,
    storageKey: GARDEN_SHARED_STATS_KEY,
    storageType: 'magnet-rush-3d',
    gameUrl: './games/magnet-rush-3d/index.html',
  },
];

const state = {
  games: GAMES_CATALOG,
  filter: 'all',
  activeGameSlug: null,
  activeStartTs: 0,
  rouletteBusy: false,
};

const animator = new PosterAnimator();

// DOM references
const els = {
  shareLinkBtn: document.getElementById('btn-share-link'),
  sharePillText: document.getElementById('share-pill-text'),
  heroCanvas: document.getElementById('hero-canvas'),
  heroTitle: document.getElementById('hero-title'),
  heroDesc: document.getElementById('hero-desc'),
  heroLiveBadge: document.getElementById('hero-live-badge'),
  heroPlayBtn: document.getElementById('btn-hero-play'),
  heroPlayLabel: document.getElementById('btn-hero-play-label'),
  randomPlayBtn: document.getElementById('btn-random-play'),
  statUnlocked: document.getElementById('stat-unlocked'),
  statUnlockedHint: document.getElementById('stat-unlocked-hint'),
  statPlays: document.getElementById('stat-plays'),
  statPlaysHint: document.getElementById('stat-plays-hint'),
  statRank: document.getElementById('stat-rank'),
  openTrophyBtn: document.getElementById('btn-open-trophy'),
  quickSectionTitle: document.getElementById('quick-section-title'),
  recentStrip: document.getElementById('recent-strip'),
  gamesGrid: document.getElementById('games-grid'),
  footerHostInfo: document.getElementById('footer-host-info'),
  playerOverlay: document.getElementById('player-overlay'),
  playerLoading: document.getElementById('player-loading'),
  playerLoadingText: document.getElementById('player-loading-text'),
  gameFrame: document.getElementById('game-frame'),
  backLobbyBtn: document.getElementById('btn-back-lobby'),
  openDirectBtn: document.getElementById('btn-open-direct'),
  trophyModal: document.getElementById('trophy-modal'),
  closeTrophyBtn: document.getElementById('btn-close-trophy'),
  trophySummary: document.getElementById('trophy-summary'),
  trophyList: document.getElementById('trophy-list'),
  toast: document.getElementById('toast'),
};

let toastTimer = null;
function showToast(msg, duration = 2600) {
  els.toast.textContent = msg;
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.classList.add('hidden');
  }, duration);
}

/* ==================== Unified Same-Origin localStorage Stats ==================== */

function loadHubStats() {
  try {
    const raw = window.localStorage.getItem(HUB_STATS_KEY);
    if (!raw) return { totalLaunches: 0, recent: [], perGame: {} };
    const parsed = JSON.parse(raw);
    return {
      totalLaunches: Number(parsed.totalLaunches || 0),
      recent: Array.isArray(parsed.recent) ? parsed.recent : [],
      perGame: parsed.perGame && typeof parsed.perGame === 'object' ? parsed.perGame : {},
    };
  } catch {
    return { totalLaunches: 0, recent: [], perGame: {} };
  }
}

function saveHubStats(stats) {
  try {
    window.localStorage.setItem(HUB_STATS_KEY, JSON.stringify(stats));
  } catch {
    // ignore storage quota errors
  }
}

function recordLaunch(slug) {
  const stats = loadHubStats();
  stats.totalLaunches += 1;
  const prev = stats.perGame[slug] || { launches: 0, seconds: 0, lastPlayedAt: null };
  prev.launches += 1;
  prev.lastPlayedAt = new Date().toISOString();
  stats.perGame[slug] = prev;
  stats.recent = [slug, ...stats.recent.filter((s) => s !== slug)].slice(0, 6);
  saveHubStats(stats);
}

function recordSessionDuration(slug, seconds) {
  if (!slug || seconds <= 0) return;
  const stats = loadHubStats();
  const prev = stats.perGame[slug] || { launches: 0, seconds: 0, lastPlayedAt: null };
  prev.seconds = Math.round((prev.seconds || 0) + seconds);
  stats.perGame[slug] = prev;
  saveHubStats(stats);
}

function safeReadJson(key) {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function scanDynamicStorage(keywords) {
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (!k || k === HUB_STATS_KEY || k === GARDEN_SHARED_STATS_KEY) continue;
      const lower = k.toLowerCase();
      if (keywords.some((kw) => lower.includes(kw))) {
        const parsed = safeReadJson(k);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    }
  } catch {
    // ignore
  }
  return null;
}

function formatNumber(n) {
  const num = Number(n || 0);
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 10_000) return `${(num / 1_000).toFixed(1)}K`;
  return num.toLocaleString('zh-CN');
}

function getGameRecord(game, hubStats) {
  const per = hubStats.perGame[game.slug] || { launches: 0, seconds: 0, lastPlayedAt: null };
  const sharedRoot = safeReadJson(GARDEN_SHARED_STATS_KEY);

  if (game.storageType === 'frostfall-3d') {
    const entry = sharedRoot && typeof sharedRoot === 'object' ? sharedRoot['frostfall-3d'] : null;
    const bestHours = Math.max(0, Math.min(999, Number(entry?.bestHours || 0)));
    const bestScore = Math.max(0, Number(entry?.bestScore || 0));
    const victories = Math.max(0, Number(entry?.victories || 0));
    const bestSurvivorsAlive = Math.max(0, Math.min(4, Number(entry?.bestSurvivorsAlive || 0)));
    const bestEndlessHours = Math.max(0, Math.min(999, Number(entry?.bestEndlessHours || 0)));
    const extremeVictories = Math.max(0, Number(entry?.extremeVictories || 0));
    const dailySeedBest = Math.max(0, Number(entry?.dailySeedBest || 0));
    const dailyStreak = Math.max(0, Math.floor(Number(entry?.dailyStreak || 0)));
    const fullMutatorVictories = Math.max(0, Math.floor(Number(entry?.fullMutatorVictories || 0)));
    const hasAchievementsArray = Array.isArray(entry?.achievements);
    const achCount = hasAchievementsArray ? Math.min(12, entry.achievements.length) : 0;
    const plays = Math.max(per.launches, Number(entry?.plays || 0));

    if (bestHours > 0 || bestScore > 0 || achCount > 0 || fullMutatorVictories > 0 || dailyStreak > 0) {
      const summaryParts = [];
      if (fullMutatorVictories > 0) {
        summaryParts.push(
          `<span class="record-crown-badge" style="color:#fde68a;font-weight:800;">👑 满词条×${fullMutatorVictories}</span>`
        );
      }
      if (dailyStreak > 0) {
        summaryParts.push(
          `<span class="record-streak-badge" style="color:#fdba74;font-weight:800;">🔥 连胜×${dailyStreak}</span>`
        );
      }
      if (bestHours > 0 && summaryParts.length < 3) summaryParts.push(`${bestHours.toFixed(1)}h`);
      if (hasAchievementsArray && summaryParts.length < 3) summaryParts.push(`勋章${achCount}/12`);
      if (bestScore > 0 && summaryParts.length < 3) summaryParts.push(`${formatNumber(bestScore)}分`);
      if (victories > 0 && summaryParts.length < 3) summaryParts.push(`${victories}胜`);
      if (bestSurvivorsAlive > 0 && summaryParts.length < 3) summaryParts.push(`${bestSurvivorsAlive}人存活`);
      if (bestEndlessHours > 72 && summaryParts.length < 3) summaryParts.push(`无尽${bestEndlessHours.toFixed(1)}h`);
      if (extremeVictories > 0 && summaryParts.length < 3) summaryParts.push(`硬核×${extremeVictories}`);
      if (dailySeedBest > 0 && summaryParts.length < 3) summaryParts.push(`每日${formatNumber(dailySeedBest)}分`);

      return {
        label: victories > 0 ? '极寒通关战绩 · v15.0' : '最高存活记录 · v15.0',
        value: summaryParts.join(' · '),
        plays,
        scorePower: Math.min(
          500,
          Math.floor(bestScore / 180) +
            Math.round(Math.min(bestHours, 120) * 3) +
            victories * 40 +
            extremeVictories * 35 +
            fullMutatorVictories * 45 +
            dailyStreak * 20 +
            bestSurvivorsAlive * 12 +
            achCount * 10
        ),
        hasRealRecord: true,
      };
    }

    return {
      label: '旗舰战绩 · v15.0',
      value: plays > 0 ? `已出征 ${plays} 次` : '等你点燃第一座火炉',
      plays,
      scorePower: plays * 15,
      hasRealRecord: false,
    };
  }

  if (game.storageType === 'multiplier-pinball') {
    const data = safeReadJson(game.storageKey);
    const bestScore = Number(data?.bestScore || 0);
    const bestWave = Number(data?.bestWave || 0);
    const totalRuns = Number(data?.totalRuns || 0);
    const plays = Math.max(per.launches, totalRuns);
    return {
      label: bestScore > 0 ? '个人最高分' : '战绩状态',
      value: bestScore > 0 ? `${formatNumber(bestScore)} 分 · 波次 ${bestWave}` : plays > 0 ? `已体验 ${plays} 局` : '尚未留下战绩',
      plays,
      scorePower: Math.min(400, Math.floor(bestScore / 500) + bestWave * 12 + plays * 10),
      hasRealRecord: bestScore > 0 || totalRuns > 0,
    };
  }

  if (game.storageType === 'bolt-pop') {
    const data = safeReadJson(game.storageKey);
    const level = Number(data?.highestClearedLevel || 0);
    const streak = Number(data?.bestStreak || 0);
    const totalScore = Number(data?.totalScore || 0);
    const plays = Math.max(per.launches, level > 0 ? level : 0);
    return {
      label: level > 0 ? '最高通关进度' : '战绩状态',
      value: level > 0 ? `已通 ${level} 关 · ${streak} 连胜` : totalScore > 0 ? `累计 ${formatNumber(totalScore)} 分` : plays > 0 ? `已体验 ${plays} 次` : '尚未开始拆弹',
      plays,
      scorePower: Math.min(400, level * 28 + streak * 15 + plays * 10),
      hasRealRecord: level > 0 || totalScore > 0,
    };
  }

  if (game.storageType === 'slice-greed') {
    const entry = sharedRoot && typeof sharedRoot === 'object' ? sharedRoot['slice-greed'] : null;
    const bestScore = Number(entry?.bestScore || 0);
    const bestLevel = Number(entry?.bestLevel || 0);
    const golden = Number(entry?.goldenSlices || 0);
    const plays = Math.max(per.launches, Number(entry?.totalPlays || 0));
    if (bestScore > 0 || bestLevel > 0) {
      const parts = [];
      if (bestScore > 0) parts.push(`${formatNumber(bestScore)} 分`);
      if (bestLevel > 0) parts.push(`第 ${bestLevel} 关`);
      if (golden > 0 && parts.length < 2) parts.push(`金刀×${golden}`);
      return {
        label: '切割最高战绩',
        value: parts.join(' · '),
        plays,
        scorePower: Math.min(400, Math.floor(bestScore / 200) + bestLevel * 18 + golden * 8 + plays * 10),
        hasRealRecord: true,
      };
    }
  }

  if (game.storageType === 'magnet-rush-3d') {
    const entry = sharedRoot && typeof sharedRoot === 'object' ? sharedRoot['magnet-rush-3d'] : null;
    const bestScore = Number(entry?.bestScore || 0);
    const clearedLevel = Number(entry?.clearedLevel || 0);
    const maxSquad = Number(entry?.maxSquad || 0);
    const plays = Math.max(per.launches, Number(entry?.plays || 0));
    if (bestScore > 0 || clearedLevel > 0) {
      const parts = [];
      if (bestScore > 0) parts.push(`${formatNumber(bestScore)} 分`);
      if (clearedLevel > 0) parts.push(`通关 ${clearedLevel}/10`);
      else if (maxSquad > 10) parts.push(`峰值 ${maxSquad} 人`);
      return {
        label: '突围最高战绩',
        value: parts.join(' · '),
        plays,
        scorePower: Math.min(400, Math.floor(bestScore / 200) + clearedLevel * 28 + plays * 10),
        hasRealRecord: true,
      };
    }
  }

  const dyn = scanDynamicStorage(['frostfall', 'shelter']);
  const dynScore = Number(dyn?.bestScore ?? dyn?.highScore ?? dyn?.best ?? 0);
  const dynStage = Number(dyn?.bestHour ?? dyn?.bestHours ?? dyn?.bestWave ?? 0);
  const dynRuns = Number(dyn?.totalRuns ?? dyn?.plays ?? 0);
  const plays = Math.max(per.launches, dynRuns);

  if (dynScore > 0 || dynStage > 0) {
    const parts = [];
    if (dynScore > 0) parts.push(`${formatNumber(dynScore)} 分`);
    if (dynStage > 0) parts.push(`存活 ${dynStage}h`);
    return {
      label: '个人最高战绩',
      value: parts.join(' · '),
      plays,
      scorePower: Math.min(400, Math.floor(dynScore / 200) + dynStage * 10 + plays * 10),
      hasRealRecord: true,
    };
  }

  return {
    label: '战绩状态',
    value: plays > 0 ? `已体验 ${plays} 次` : '等你首杀破纪录',
    plays,
    scorePower: plays * 12,
    hasRealRecord: false,
  };
}

function computeAggregateStats() {
  const hubStats = loadHubStats();
  let totalPlays = 0;
  let power = 0;
  let playedGames = 0;
  const recordsBySlug = new Map();

  for (const g of state.games) {
    const rec = getGameRecord(g, hubStats);
    recordsBySlug.set(g.slug, rec);
    totalPlays += rec.plays;
    power += rec.scorePower;
    if (rec.plays > 0 || rec.hasRealRecord) playedGames += 1;
  }

  totalPlays = Math.max(totalPlays, hubStats.totalLaunches);

  let rank = '新晋玩家';
  if (power >= 900 || playedGames >= 6) rank = '殿堂传奇';
  else if (power >= 520 || playedGames >= 4) rank = '掌上大师';
  else if (power >= 220 || playedGames >= 3) rank = '霓虹猎手';
  else if (totalPlays >= 2 || playedGames >= 2) rank = '街机熟手';
  else if (totalPlays >= 1) rank = '启程玩家';

  return { hubStats, totalPlays, power, playedGames, rank, recordsBySlug };
}

/* ==================== UI Rendering ==================== */

function renderTopAndStats(agg) {
  const hostDisplay = window.location.host || 'GitHub Pages';
  els.sharePillText.textContent = `${hostDisplay} · 复制链接`;
  els.footerHostInfo.textContent = `当前站点 ${window.location.origin}${window.location.pathname}`;

  // Hero always spotlights Flagship #1 (Frostfall 3D v15.0)
  const flagship = state.games[0];
  els.heroLiveBadge.textContent = `全部 ${state.games.length}/${state.games.length} 款可玩 · 零后端纯静态`;
  els.heroPlayLabel.textContent = `立即玩《${flagship.title}》v15.0`;
  els.heroPlayBtn.dataset.slug = flagship.slug;

  els.statUnlocked.textContent = `${state.games.length} / ${state.games.length}`;
  els.statUnlockedHint.textContent = '全部就绪';
  els.statPlays.textContent = `${agg.totalPlays} 次`;
  els.statPlaysHint.textContent = agg.playedGames > 0 ? `覆盖 ${agg.playedGames} 款` : '同源存档';
  els.statRank.textContent = agg.rank;
}

function renderRecentStrip(agg) {
  const bySlug = new Map(state.games.map((g) => [g.slug, g]));
  const recentList = agg.hubStats.recent.map((s) => bySlug.get(s)).filter(Boolean);
  const list = recentList.length > 0 ? recentList : state.games;

  els.quickSectionTitle.textContent = recentList.length > 0 ? '最近游玩 · 一键续玩' : '即点即玩 · 热门直达';
  els.recentStrip.innerHTML = '';

  for (const game of list) {
    const rec = agg.recordsBySlug.get(game.slug);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'recent-chip';
    btn.dataset.slug = game.slug;
    btn.innerHTML = `
      <span class="recent-dot" style="background:${game.accent};box-shadow:0 0 10px ${game.accent};"></span>
      <span class="recent-meta">
        <span class="recent-name">${game.title}</span>
        <span class="recent-info">${rec ? rec.value : game.genre}</span>
      </span>
      <span class="recent-go">${recentList.length > 0 ? '续玩' : '开玩'}</span>
    `;
    btn.addEventListener('click', () => openGame(game.slug));
    els.recentStrip.appendChild(btn);
  }
}

function renderGamesGrid(agg) {
  const visibleGames =
    state.filter === 'all'
      ? state.games
      : state.games.filter((g) => g.category === state.filter);

  els.gamesGrid.innerHTML = '';
  animator.clearCards();

  for (const game of visibleGames) {
    const rec = agg.recordsBySlug.get(game.slug);
    const card = document.createElement('article');
    card.className = `game-card is-ready${game.flagship ? ' is-flagship' : ''}`;
    card.dataset.slug = game.slug;
    card.style.setProperty('--card-accent', game.accent);
    card.style.setProperty('--card-accent-soft', `${game.accent}44`);

    const tagsHtml = game.tags.map((t) => `<span class="tag-chip">${t}</span>`).join('');

    card.innerHTML = `
      <div class="poster-stage">
        <canvas class="poster-canvas" aria-hidden="true"></canvas>
        <div class="poster-sheen"></div>
        <div class="poster-top-overlay">
          <span class="status-pill ${game.flagship ? 'flagship' : 'ready'}">
            <span class="status-dot"></span>
            <span>${game.badgeText}</span>
          </span>
          <span class="genre-pill">${game.genre}</span>
        </div>
        <div class="poster-bottom-overlay">
          <div class="card-title-block">
            <div class="card-subtitle">${game.subtitle}</div>
            <h3 class="card-title">${game.title}</h3>
          </div>
        </div>
      </div>
      <div class="card-body">
        <p class="card-tagline">${game.tagline}</p>
        <div class="card-tags">${tagsHtml}</div>
        <div class="card-footer">
          <div class="record-box">
            <span class="record-label">${rec.label}</span>
            <span class="record-val">${rec.value}</span>
          </div>
          <div class="card-actions">
            <a
              class="card-direct-link"
              href="${game.gameUrl}"
              target="_blank"
              rel="noopener noreferrer"
              title="独立页面打开《${game.title}》"
              aria-label="独立页面打开《${game.title}》"
            >↗</a>
            <button type="button" class="card-play-btn ${game.flagship ? 'flagship-btn' : 'ready'}" data-action-slug="${game.slug}">
              立即开玩
            </button>
          </div>
        </div>
      </div>
    `;

    const posterStage = card.querySelector('.poster-stage');
    const playBtn = card.querySelector('.card-play-btn');
    const handleTrigger = () => openGame(game.slug);
    posterStage.addEventListener('click', handleTrigger);
    playBtn.addEventListener('click', handleTrigger);

    els.gamesGrid.appendChild(card);

    const canvas = card.querySelector('.poster-canvas');
    animator.register(`card-${game.slug}`, canvas, game.posterTheme);
  }
}

function renderAll() {
  const agg = computeAggregateStats();
  renderTopAndStats(agg);
  renderRecentStrip(agg);
  renderGamesGrid(agg);
}

/* ==================== Player Container ==================== */

function openGame(slug, { pushHistory = true } = {}) {
  const game = state.games.find((g) => g.slug === slug);
  if (!game) return;

  state.activeGameSlug = slug;
  state.activeStartTs = Date.now();
  recordLaunch(slug);

  // Pause lobby canvas animations while playing so game gets 100% frame budget
  animator.setPaused(true);

  els.playerLoadingText.textContent = `正在进入《${game.title}》…`;
  els.playerLoading.classList.remove('fade-out');
  els.openDirectBtn.href = game.gameUrl;
  els.playerOverlay.classList.remove('hidden');
  els.playerOverlay.setAttribute('aria-hidden', 'false');
  document.body.classList.add('playing-game');

  // Relative same-origin path ./games/<slug>/index.html shares 100% localStorage
  els.gameFrame.src = game.gameUrl;

  if (pushHistory) {
    const nextHash = `#play/${slug}`;
    if (window.location.hash !== nextHash) {
      window.history.pushState({ slug }, '', nextHash);
    }
  }
}

function closeGame({ fromPopState = false } = {}) {
  if (!state.activeGameSlug) return;
  const elapsedSec = Math.max(0, Math.round((Date.now() - state.activeStartTs) / 1000));
  recordSessionDuration(state.activeGameSlug, elapsedSec);

  state.activeGameSlug = null;
  state.activeStartTs = 0;

  els.gameFrame.src = 'about:blank';
  els.playerOverlay.classList.add('hidden');
  els.playerOverlay.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('playing-game');

  animator.setPaused(false);
  renderAll();

  if (!fromPopState && window.location.hash.startsWith('#play/')) {
    window.history.replaceState({}, '', window.location.pathname + window.location.search);
  }
}

els.gameFrame.addEventListener('load', () => {
  if (state.activeGameSlug) {
    els.playerLoading.classList.add('fade-out');
  }
});

els.backLobbyBtn.addEventListener('click', () => closeGame());

window.addEventListener('popstate', () => {
  const m = window.location.hash.match(/^#play\/([a-z0-9-]+)$/i);
  if (m) {
    if (state.activeGameSlug !== m[1]) {
      openGame(m[1], { pushHistory: false });
    }
  } else if (state.activeGameSlug) {
    closeGame({ fromPopState: true });
  }
});

/* ==================== Modals & Interactions ==================== */

function openTrophyModal() {
  const agg = computeAggregateStats();

  els.trophySummary.innerHTML = `
    <div class="trophy-kpi">
      <div class="trophy-kpi-label">当前头衔</div>
      <div class="trophy-kpi-val" style="color:#fde68a;">${agg.rank}</div>
    </div>
    <div class="trophy-kpi">
      <div class="trophy-kpi-label">综合战力值</div>
      <div class="trophy-kpi-val" style="color:#7dd3fc;">${agg.power}</div>
    </div>
    <div class="trophy-kpi">
      <div class="trophy-kpi-label">全员就绪 / 游玩</div>
      <div class="trophy-kpi-val" style="color:#6ee7b7;">${state.games.length}/${state.games.length} · ${agg.totalPlays}次</div>
    </div>
  `;

  els.trophyList.innerHTML = state.games
    .map((game) => {
      const rec = agg.recordsBySlug.get(game.slug);
      return `
        <div class="trophy-row">
          <div class="trophy-row-left">
            <span class="trophy-accent" style="background:${game.accent};"></span>
            <div>
              <div class="trophy-name">${game.title}</div>
              <div class="trophy-detail">${rec.label}：${rec.value}</div>
            </div>
          </div>
          <span class="trophy-badge">${rec.plays} 局</span>
        </div>
      `;
    })
    .join('');

  els.trophyModal.classList.remove('hidden');
}

els.openTrophyBtn.addEventListener('click', openTrophyModal);
els.closeTrophyBtn.addEventListener('click', () => els.trophyModal.classList.add('hidden'));
els.trophyModal.addEventListener('click', (e) => {
  if (e.target === els.trophyModal) els.trophyModal.classList.add('hidden');
});

// Hero Play Button
els.heroPlayBtn.addEventListener('click', () => {
  const slug = els.heroPlayBtn.dataset.slug || 'frostfall-3d';
  openGame(slug);
});

// Lucky Random Picker
els.randomPlayBtn.addEventListener('click', async () => {
  if (state.rouletteBusy) return;
  state.rouletteBusy = true;
  const target = state.games[Math.floor(Math.random() * state.games.length)];

  const cards = Array.from(document.querySelectorAll('.game-card.is-ready'));
  if (cards.length > 1) {
    for (let step = 0; step < 6; step++) {
      cards.forEach((c) => c.classList.remove('roulette-highlight'));
      cards[step % cards.length].classList.add('roulette-highlight');
      await new Promise((r) => setTimeout(r, 90));
    }
    cards.forEach((c) => c.classList.remove('roulette-highlight'));
    const winnerCard = cards.find((c) => c.dataset.slug === target.slug);
    if (winnerCard) winnerCard.classList.add('roulette-highlight');
    await new Promise((r) => setTimeout(r, 170));
    if (winnerCard) winnerCard.classList.remove('roulette-highlight');
  }

  state.rouletteBusy = false;
  showToast(`随机抽中：《${target.title}》！`);
  openGame(target.slug);
});

// Copy public URL
els.shareLinkBtn.addEventListener('click', async () => {
  const url = `${window.location.origin}${window.location.pathname}`;
  try {
    await navigator.clipboard.writeText(url);
    showToast(`已复制大厅直玩地址：${url}`);
  } catch {
    showToast(`大厅直玩地址：${url}`);
  }
});

// Filter tabs
document.querySelectorAll('.filter-pill').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.filter-pill').forEach((b) => {
      b.classList.remove('active');
      b.setAttribute('aria-selected', 'false');
    });
    btn.classList.add('active');
    btn.setAttribute('aria-selected', 'true');
    state.filter = btn.dataset.filter || 'all';
    renderGamesGrid(computeAggregateStats());
  });
});

window.addEventListener('storage', () => {
  if (!state.activeGameSlug) {
    renderAll();
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    if (!state.activeGameSlug) {
      animator.setPaused(false);
      renderAll();
    }
  } else {
    animator.setPaused(true);
  }
});

// Boot
function init() {
  animator.register('hero', els.heroCanvas, 'hero');
  renderAll();

  const m = window.location.hash.match(/^#play\/([a-z0-9-]+)$/i);
  if (m) {
    openGame(m[1], { pushHistory: false });
  }
}

init();
