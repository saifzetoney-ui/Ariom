(() => {
  const PLATFORMS = {
    tiktok: { label: 'TikTok', minWords: 6, maxWords: 15, hardMax: 24, wps: 2.6, foldChars: 110 },
    reels: { label: 'Reels', minWords: 6, maxWords: 16, hardMax: 25, wps: 2.5, foldChars: 120 },
    shorts: { label: 'Shorts', minWords: 5, maxWords: 14, hardMax: 22, wps: 2.7, foldChars: 100 },
    x: { label: 'X / Thread', minWords: 8, maxWords: 22, hardMax: 34, wps: 3.4, foldChars: 180 },
    linkedin: { label: 'LinkedIn', minWords: 9, maxWords: 24, hardMax: 36, wps: 3.2, foldChars: 140 },
  };

  const WEAK_INTROS = [
    /\bhey guys\b/gi,
    /\bhey everyone\b/gi,
    /\bwhat's up\b/gi,
    /\bwhats up\b/gi,
    /\bwelcome back\b/gi,
    /\bin this video\b/gi,
    /\btoday i('m| am) going to\b/gi,
    /\btoday i want to\b/gi,
    /\bi wanted to talk about\b/gi,
    /\bso basically\b/gi,
    /\bjust wanted to\b/gi,
    /\blet me tell you\b/gi,
    /\bdon't forget to\b/gi,
    /\bmake sure to\b/gi,
    /\bsome cool tips\b/gi,
    /\bquick tip\b/gi,
  ];

  const FILLER_WORDS = [
    'basically', 'actually', 'literally', 'kind of', 'sort of', 'maybe',
    'perhaps', 'just', 'really', 'very', 'stuff', 'things', 'nice', 'cool',
  ];

  const CURIOSITY_PATTERNS = [
    /\bnobody\b/i, /\bno one\b/i, /\bsecret\b/i, /\bhidden\b/i, /\bwhy\b/i,
    /\bhow\b/i, /\buntil\b/i, /\binstead\b/i, /\bactually\b/i, /\btruth\b/i,
    /\breason\b/i, /\bhere's\b/i, /\bheres\b/i, /\bthis is why\b/i,
    /\bturns out\b/i, /\bstopped\b/i, /\bwhat happens\b/i, /\bthe real\b/i,
    /\bonly one\b/i, /\balmost every\b/i, /\bmost people\b/i,
  ];

  const STAKES_WORDS = [
    'stop', 'never', 'mistake', 'mistakes', 'wrecked', 'ruined', 'killed',
    'losing', 'lost', 'cost', 'free', 'doubled', 'tripled', 'banned',
    'failed', 'quit', 'wrong', 'dead', 'scam', 'warning', 'urgent', 'fast',
    'finally', 'brutal', 'painful', 'insane', 'wild', 'fix', 'fixes',
    'fixing', 'break', 'broke', 'destroyed', 'saved', 'waste', 'wasting',
    'viral', 'works', 'worked', 'changed', 'steal', 'replace',
  ];

  const CONTRAST_WORDS = ['but', 'instead', 'yet', 'except', 'until', 'without', 'however', 'never'];
  const SECOND_PERSON = /\b(you|your|you're|youre|you'll|youll|yourself|don't|stop|try|watch|steal|avoid)\b/gi;
  const FIRST_PERSON = /\b(i|i'm|im|my|me|mine|we|our)\b/gi;
  const NUMBER_REGEX = /(\$\s?\d[\d,.]*[kKmMbB]?|\d[\d,.]*\s?(%|x|hrs?|hours?|mins?|minutes?|secs?|seconds?|days?|weeks?|months?|years?|steps?|ways?|tips?|rules?|settings?|mistakes?|apps?|tools?|dollars?)|\b\d[\d,.]*[kKmMbB]?\b)/gi;

  const STORAGE_KEY = 'ariom_history_v1';
  const MODEL_STORAGE_KEY = 'ariom_model_v1';
  const PROFILE_STORAGE_KEY = 'ariom_profile_v1';
  const ONBOARD_SKIP_KEY = 'ariom_onboard_skipped_v1';
  const MEDIA_BRIDGE_KEY = 'ariom_media_bridge_url_v1';
  const COOKIE_BROWSER_KEY = 'ariom_cookie_browser_v1';
  const IS_LOCAL_HOST = ['localhost', '127.0.0.1'].includes(window.location.hostname);

  function getCookieBrowser() {
    try {
      return String(localStorage.getItem(COOKIE_BROWSER_KEY) || '').trim().toLowerCase();
    } catch {
      return '';
    }
  }

  function getMediaBaseUrl() {
    if (IS_LOCAL_HOST) return '';
    try {
      return String(localStorage.getItem(MEDIA_BRIDGE_KEY) || '').trim().replace(/\/+$/, '');
    } catch {
      return '';
    }
  }

  function mediaApiUrl(path) {
    const base = getMediaBaseUrl();
    return base ? `${base}${path}` : path;
  }
  const RING_CIRCUMFERENCE = 2 * Math.PI * 50;

  let currentPlatform = 'tiktok';
  let lastResult = null;
  let history = loadHistory();
  let creatorProfile = null;
  let tiktokAnalytics = null;
  let apiConfigured = false;
  let apiModel = 'gpt-6-luna';
  let apiProvider = 'openai';
  let activeRequestId = 0;

  // DOM refs
  const modelSelect = document.getElementById('modelSelect');
  const apiStatusPill = document.getElementById('apiStatusPill');
  const resultsCard = document.querySelector('.results-card');
  const hookInput = document.getElementById('hookInput');
  const wordCountEl = document.getElementById('wordCount');
  const charCountEl = document.getElementById('charCount');
  const readTimeEl = document.getElementById('readTime');
  const windowBadgeEl = document.getElementById('windowBadge');
  const analyzeBtn = document.getElementById('analyzeBtn');
  const liveToggle = document.getElementById('liveToggle');
  const emptyState = document.getElementById('emptyState');
  const resultsBody = document.getElementById('resultsBody');
  const ringProgress = document.getElementById('ringProgress');
  const totalScoreEl = document.getElementById('totalScore');
  const gradeBadgeEl = document.getElementById('gradeBadge');
  const verdictLabelEl = document.getElementById('verdictLabel');
  const sourceBadgeEl = document.getElementById('sourceBadge');
  const apiNoticeEl = document.getElementById('apiNotice');
  const platformTagEl = document.getElementById('platformTag');
  const verdictSummaryEl = document.getElementById('verdictSummary');
  const annotatedTextEl = document.getElementById('annotatedText');
  const metricsGridEl = document.getElementById('metricsGrid');
  const signalsListEl = document.getElementById('signalsList');
  const rewritesListEl = document.getElementById('rewritesList');
  const copyHookBtn = document.getElementById('copyHookBtn');
  const saveSnapshotBtn = document.getElementById('saveSnapshotBtn');
  const clearHistoryBtn = document.getElementById('clearHistoryBtn');
  const historyListEl = document.getElementById('historyList');
  const historyCountEl = document.getElementById('historyCount');
  const toastEl = document.getElementById('toast');

  function escapeHtml(str) {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function clamp(val, min = 0, max = 100) {
    return Math.max(min, Math.min(max, Math.round(val)));
  }

  function getWords(text) {
    const cleaned = text.trim();
    if (!cleaned) return [];
    return cleaned.split(/\s+/).filter(Boolean);
  }

  function countMatches(text, regex) {
    const flags = regex.flags.includes('g') ? regex.flags : regex.flags + 'g';
    const m = text.match(new RegExp(regex.source, flags));
    return m ? m.length : 0;
  }

  function colorForScore(score) {
    if (score >= 78) return 'var(--good)';
    if (score >= 55) return 'var(--warn)';
    return 'var(--bad)';
  }

  function scoreToGrade(score) {
    if (score >= 90) return { grade: 'S', label: 'Scroll-Stopper' };
    if (score >= 78) return { grade: 'A', label: 'Strong Hook' };
    if (score >= 65) return { grade: 'B', label: 'Solid Opener' };
    if (score >= 50) return { grade: 'C', label: 'Needs Tension' };
    return { grade: 'D', label: 'Too Soft / Slow' };
  }

  function updateEditorStats() {
    const text = hookInput.value;
    const words = getWords(text);
    const wc = words.length;
    const cc = text.length;
    const p = PLATFORMS[currentPlatform];
    const spokenSec = wc / p.wps;

    wordCountEl.textContent = `${wc} ${wc === 1 ? 'word' : 'words'}`;
    charCountEl.textContent = `${cc} / 400 chars`;
    readTimeEl.textContent = `${spokenSec.toFixed(1)}s ${currentPlatform === 'x' || currentPlatform === 'linkedin' ? 'read' : 'spoken'}`;

    windowBadgeEl.textContent = `Ideal: ${p.minWords}–${p.maxWords} words`;
    windowBadgeEl.classList.remove('good', 'warn');
    if (wc >= p.minWords && wc <= p.maxWords) {
      windowBadgeEl.classList.add('good');
    } else if (wc > 0) {
      windowBadgeEl.classList.add('warn');
    }
  }

  function scoreHook(rawText, platformKey) {
    const text = rawText.trim();
    const p = PLATFORMS[platformKey];
    const words = getWords(text);
    const wc = words.length;
    const lower = text.toLowerCase();
    const signals = [];

    // 1. Curiosity Gap
    let curiosity = 28;
    let curiosityHits = 0;
    for (const pat of CURIOSITY_PATTERNS) {
      if (pat.test(text)) curiosityHits++;
    }
    curiosity += Math.min(curiosityHits * 16, 44);
    const hasQuestion = /\?/.test(text);
    const hasDashOrColon = /—|--|:|\.\.\./.test(text);
    const hasContrast = CONTRAST_WORDS.some((w) => new RegExp(`\\b${w}\\b`, 'i').test(text));
    if (hasQuestion) {
      curiosity += 12;
      signals.push({ kind: 'good', text: 'Uses a direct question to open a mental loop.' });
    }
    if (hasDashOrColon) curiosity += 10;
    if (hasContrast) {
      curiosity += 14;
      signals.push({ kind: 'good', text: 'Includes a contrast pivot that creates tension.' });
    }
    if (curiosityHits === 0 && !hasQuestion && !hasContrast) {
      signals.push({ kind: 'warn', text: 'Low curiosity gap — try withholding the payoff or adding contrast ("instead of", "why", "nobody").' });
    }
    curiosity = clamp(curiosity);

    // 2. Clarity & Punch
    let clarity = 86;
    let weakIntroCount = 0;
    for (const rx of WEAK_INTROS) {
      if (rx.test(text)) weakIntroCount++;
      rx.lastIndex = 0;
    }
    if (weakIntroCount > 0) {
      clarity -= Math.min(weakIntroCount * 24, 48);
      signals.push({ kind: 'bad', text: 'Slow throat-clearing intro detected — cut the greeting and start at the punchline.' });
    }

    let fillerHits = 0;
    for (const f of FILLER_WORDS) {
      const rx = new RegExp(`\\b${f.replace(/\s+/g, '\\s+')}\\b`, 'i');
      if (rx.test(lower)) fillerHits++;
    }
    if (fillerHits > 0) {
      clarity -= Math.min(fillerHits * 6, 18);
      if (fillerHits >= 2) {
        signals.push({ kind: 'warn', text: `Contains ${fillerHits} softener/filler words that dull the opening punch.` });
      }
    }

    const avgWordLen = wc > 0 ? words.reduce((a, w) => a + w.replace(/[^a-zA-Z0-9]/g, '').length, 0) / wc : 0;
    if (avgWordLen > 6.4) {
      clarity -= 12;
      signals.push({ kind: 'warn', text: 'Words run a bit long/heavy — swap in shorter, spoken words.' });
    } else if (wc >= 5 && avgWordLen <= 5.2 && weakIntroCount === 0) {
      clarity += 8;
      signals.push({ kind: 'good', text: 'Crisp, scannable vocabulary that reads fast.' });
    }

    if (wc >= 6 && text.split(/[.!?—]/).filter((s) => s.trim().length > 0).length >= 2) {
      clarity += 6;
    }
    clarity = clamp(clarity);

    // 3. Specificity & Proof
    const numberMatches = text.match(NUMBER_REGEX) || [];
    let specificity = 26;
    if (numberMatches.length > 0) {
      specificity += Math.min(28 + numberMatches.length * 16, 62);
      signals.push({ kind: 'good', text: `Anchored with concrete specificity (${numberMatches.slice(0, 2).join(', ')}).` });
    } else {
      signals.push({ kind: 'warn', text: 'No numbers, timeframes, or dollar stakes — concrete details boost credibility fast.' });
    }
    if (/\$|€|£|%|\bdays?\b|\bhours?\b|\bweeks?\b|\bminutes?\b|\bseconds?\b|\bmonths?\b|\byears?\b/i.test(text)) {
      specificity += 14;
    }
    specificity = clamp(specificity);

    // 4. Emotional Trigger / Stakes
    let stakes = 26;
    const foundStakes = STAKES_WORDS.filter((w) => new RegExp(`\\b${w}\\b`, 'i').test(lower));
    if (foundStakes.length > 0) {
      stakes += Math.min(foundStakes.length * 18, 62);
      signals.push({ kind: 'good', text: `Strong emotional/stakes trigger (${foundStakes.slice(0, 3).join(', ')}).` });
    } else {
      signals.push({ kind: 'warn', text: 'Low emotional charge — add what the viewer loses, avoids, or gains.' });
    }
    if (/!/.test(text) && foundStakes.length > 0) stakes += 6;
    stakes = clamp(stakes);

    // 5. Scroll-Stop Pacing
    let pacing = 95;
    if (wc < p.minWords) {
      const diff = p.minWords - wc;
      pacing = 90 - diff * 11;
      signals.push({ kind: 'warn', text: `A little short for ${p.label} (${wc} words). Ideal window is ${p.minWords}–${p.maxWords} words.` });
    } else if (wc <= p.maxWords) {
      pacing = 96;
      signals.push({ kind: 'good', text: `Hits the ${p.label} sweet spot (${wc} words, ~${(wc / p.wps).toFixed(1)}s).` });
    } else if (wc <= p.hardMax) {
      const over = wc - p.maxWords;
      pacing = 90 - over * 4.5;
      signals.push({ kind: 'warn', text: `Slightly long for ${p.label} (${wc} words). Trim ${over} words to hold attention.` });
    } else {
      const over = wc - p.hardMax;
      pacing = 48 - over * 3.2;
      signals.push({ kind: 'bad', text: `Too long for a ${p.label} hook (${wc} words). Viewers may scroll before the point lands.` });
    }
    if (text.length > p.foldChars && (platformKey === 'linkedin' || platformKey === 'x')) {
      pacing -= 8;
    }
    pacing = clamp(pacing);

    // 6. Audience Directness
    const youHits = countMatches(text, SECOND_PERSON);
    const iHits = countMatches(text, FIRST_PERSON);
    let directness = 48;
    if (youHits >= 1) {
      directness += 30 + Math.min((youHits - 1) * 10, 14);
      signals.push({ kind: 'good', text: 'Speaks directly to the viewer ("you" / imperative framing).' });
    } else if (iHits >= 2 && youHits === 0) {
      directness -= 18;
      signals.push({ kind: 'warn', text: 'Leans heavily on "I / my" without connecting back to the viewer.' });
    }
    if (/^(stop|don't|never|try|watch|steal|avoid|quit|read)\b/i.test(text)) {
      directness += 14;
    }
    directness = clamp(directness);

    // Weighted overall score
    const weighted =
      curiosity * 0.22 +
      clarity * 0.20 +
      specificity * 0.16 +
      stakes * 0.16 +
      pacing * 0.14 +
      directness * 0.12;

    const total = clamp(weighted);
    const { grade, label } = scoreToGrade(total);

    let summary = '';
    if (total >= 85) {
      summary = `Tight, high-tension opener built for ${p.label}. Ship it as-is or A/B test one alternate angle below.`;
    } else if (total >= 72) {
      summary = `Strong foundation for ${p.label}. Tighten one weak signal below to push it into scroll-stopper territory.`;
    } else if (total >= 55) {
      summary = `Decent idea, but it risks losing attention early on ${p.label}. Add concrete stakes or cut soft words.`;
    } else {
      summary = `Too slow or vague to stop the scroll on ${p.label}. Open straight on the payoff, mistake, or number.`;
    }

    const metrics = [
      { key: 'Curiosity Gap', score: curiosity, note: curiosity >= 70 ? 'Opens a clear loop' : 'Add contrast or a withheld payoff' },
      { key: 'Clarity & Punch', score: clarity, note: clarity >= 70 ? 'Clean, direct phrasing' : 'Cut throat-clearing & filler' },
      { key: 'Specificity', score: specificity, note: specificity >= 70 ? 'Grounded in numbers/time' : 'Add a figure, timeframe, or count' },
      { key: 'Stakes & Emotion', score: stakes, note: stakes >= 70 ? 'Strong tension words' : 'Raise what is won or lost' },
      { key: 'Scroll Pacing', score: pacing, note: `${wc}w / ideal ${p.minWords}–${p.maxWords}w` },
      { key: 'Directness', score: directness, note: youHits > 0 ? 'Viewer-focused framing' : 'Pull "you" into the first line' },
    ];

    const rewrites = generateRewrites(text);

    return {
      text,
      platform: platformKey,
      total,
      grade,
      label,
      summary,
      metrics,
      signals: signals.slice(0, 6),
      rewrites,
      wc,
    };
  }

  function extractTopicCore(text) {
    let core = text.trim();
    core = core
      .replace(/^(hey guys|hey everyone|what's up|whats up|welcome back( to my channel)?|in this video|today i('m| am) going to (show you|talk about)|today i want to (show you|talk about)|so basically)[,.\s]*/i, '')
      .replace(/\b(some cool tips about|tips about|how to)\b/gi, '')
      .replace(/[.!?]+$/g, '')
      .trim();
    const words = getWords(core);
    if (words.length > 9) {
      core = words.slice(0, 9).join(' ');
    }
    return core || 'this';
  }

  function generateRewrites(text) {
    const core = extractTopicCore(text);
    const shortCore = core.length > 68 ? core.slice(0, 65).trim() : core;
    const lowerCore = shortCore.charAt(0).toLowerCase() + shortCore.slice(1);

    return [
      {
        angle: 'Contrarian Flip',
        text: `Stop doing what everyone tells you about ${lowerCore}—it's quietly costing you results.`,
      },
      {
        angle: 'Number + Proof',
        text: `I tested ${lowerCore} for 14 days so you don't have to. Only 1 change actually moved the needle.`,
      },
      {
        angle: 'Curiosity Loop',
        text: `Nobody talks about the 1 mistake almost everyone makes with ${lowerCore}—and it takes 10 seconds to fix.`,
      },
    ];
  }

  function buildAnnotatedHtml(rawText, aiHighlights = null) {
    // Tokenize highlights without nesting broken HTML
    const ranges = [];

    function addRanges(regex, cls) {
      const rx = new RegExp(regex.source, regex.flags.includes('g') ? regex.flags : regex.flags + 'g');
      let m;
      while ((m = rx.exec(rawText)) !== null) {
        if (m[0].length === 0) break;
        ranges.push({ start: m.index, end: m.index + m[0].length, cls });
      }
    }

    if (Array.isArray(aiHighlights) && aiHighlights.length > 0) {
      const lowerRaw = rawText.toLowerCase();
      for (const h of aiHighlights) {
        const phrase = String(h?.phrase || '').trim();
        const kind = ['good', 'bad', 'num'].includes(h?.kind) ? h.kind : 'good';
        if (!phrase) continue;
        const idx = lowerRaw.indexOf(phrase.toLowerCase());
        if (idx !== -1) {
          ranges.push({ start: idx, end: idx + phrase.length, cls: `hl-${kind}` });
        }
      }
    }

    if (ranges.length === 0) {
      // Fallback: local pattern highlighting
      for (const rx of WEAK_INTROS) {
        addRanges(rx, 'hl-bad');
      }
      for (const f of FILLER_WORDS) {
        addRanges(new RegExp(`\\b${f.replace(/\s+/g, '\\s+')}\\b`, 'gi'), 'hl-bad');
      }
      addRanges(NUMBER_REGEX, 'hl-num');
      const goodTokens = [...STAKES_WORDS, ...CONTRAST_WORDS, 'nobody', 'secret', 'truth', 'why', 'actually', 'only', 'mistake'];
      const goodRx = new RegExp(`\\b(${Array.from(new Set(goodTokens)).join('|')})\\b`, 'gi');
      addRanges(goodRx, 'hl-good');
    }

    // Keep non-overlapping ranges (earlier added = higher priority)
    ranges.sort((a, b) => a.start - b.start || b.end - a.end);
    const chosen = [];
    for (const r of ranges) {
      const overlaps = chosen.some((c) => r.start < c.end && r.end > c.start);
      if (!overlaps) chosen.push(r);
    }

    let out = '';
    let cursor = 0;
    for (const r of chosen) {
      out += escapeHtml(rawText.slice(cursor, r.start));
      out += `<mark class="${r.cls}">${escapeHtml(rawText.slice(r.start, r.end))}</mark>`;
      cursor = r.end;
    }
    out += escapeHtml(rawText.slice(cursor));
    return out;
  }

  function renderResult(res, notice = '') {
    lastResult = res;
    emptyState.classList.add('hidden');
    resultsBody.classList.remove('hidden');

    const color = colorForScore(res.total);
    const offset = RING_CIRCUMFERENCE * (1 - res.total / 100);
    ringProgress.style.stroke = color;
    ringProgress.style.strokeDashoffset = String(offset);

    totalScoreEl.textContent = String(res.total);
    gradeBadgeEl.textContent = res.grade;
    gradeBadgeEl.style.color = color;
    gradeBadgeEl.style.borderColor = color;
    verdictLabelEl.textContent = res.label;
    platformTagEl.textContent = PLATFORMS[res.platform].label;
    verdictSummaryEl.textContent = res.summary;

    const isAi = res.source === 'ai';
    sourceBadgeEl.textContent = isAi ? `AI · ${res.model || apiModel}` : 'Local fallback';
    sourceBadgeEl.classList.toggle('ai', isAi);
    sourceBadgeEl.classList.toggle('local', !isAi);

    if (notice) {
      apiNoticeEl.textContent = notice;
      apiNoticeEl.classList.remove('hidden');
    } else {
      apiNoticeEl.classList.add('hidden');
      apiNoticeEl.textContent = '';
    }

    annotatedTextEl.innerHTML = buildAnnotatedHtml(res.text, isAi ? res.highlights : null);

    metricsGridEl.innerHTML = res.metrics
      .map((m) => {
        const c = colorForScore(m.score);
        return `
          <div class="metric-item">
            <div class="metric-top">
              <span class="metric-name">${escapeHtml(m.key)}</span>
              <span class="metric-score" style="color:${c}">${m.score}</span>
            </div>
            <div class="metric-bar">
              <div class="metric-fill" style="width:${m.score}%;background:${c}"></div>
            </div>
            <div class="metric-note">${escapeHtml(m.note)}</div>
          </div>
        `;
      })
      .join('');

    signalsListEl.innerHTML = res.signals
      .map(
        (s) => `
          <li class="signal-item ${s.kind}">
            <span class="signal-dot" aria-hidden="true"></span>
            <span>${escapeHtml(s.text)}</span>
          </li>
        `
      )
      .join('');

    rewritesListEl.innerHTML = res.rewrites
      .map(
        (rw, idx) => `
          <button class="rewrite-card" type="button" data-rewrite-idx="${idx}">
            <span class="rewrite-tag">${escapeHtml(rw.angle)}</span>
            <div class="rewrite-text">${escapeHtml(rw.text)}</div>
          </button>
        `
      )
      .join('');

    rewritesListEl.querySelectorAll('.rewrite-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rw = res.rewrites[Number(btn.dataset.rewriteIdx)];
        if (!rw) return;
        hookInput.value = rw.text;
        updateEditorStats();
        runAnalysis();
        showToast(`Loaded "${rw.angle}" rewrite`);
      });
    });
  }

  function setLoading(isLoading) {
    analyzeBtn.disabled = isLoading;
    const label = analyzeBtn.querySelector('span');
    if (label) {
      label.textContent = isLoading ? 'Analyzing...' : 'Analyze hook';
    }
    resultsCard.classList.toggle('loading', isLoading);
  }

  function populateModelSelect(models, defaultModel) {
    if (!modelSelect) return;
    const list = Array.isArray(models) && models.length > 0 ? models : [defaultModel];
    let saved = '';
    try {
      saved = localStorage.getItem(MODEL_STORAGE_KEY) || '';
    } catch {
      saved = '';
    }
    const chosen = list.includes(saved) ? saved : defaultModel;
    apiModel = chosen;
    modelSelect.innerHTML = list
      .map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`)
      .join('');
    modelSelect.value = chosen;
  }

  async function checkApiStatus() {
    try {
      const resp = await fetch('/api/status', { cache: 'no-store' });
      if (!resp.ok) throw new Error('status failed');
      const data = await resp.json();
      apiConfigured = Boolean(data.configured);
      apiProvider = data.provider || apiProvider;
      populateModelSelect(data.models, data.model || apiModel);
      apiStatusPill.classList.remove('ok', 'warn');
      if (apiConfigured) {
        apiStatusPill.textContent = 'AI connected';
        apiStatusPill.classList.add('ok');
      } else {
        apiStatusPill.textContent = 'Add API key to .env';
        apiStatusPill.classList.add('warn');
      }
    } catch {
      apiConfigured = false;
      apiStatusPill.classList.remove('ok', 'warn');
      apiStatusPill.textContent = 'API proxy offline (local mode)';
      apiStatusPill.classList.add('warn');
    }
  }

  function runLocalAnalysis(notice = '') {
    const text = hookInput.value.trim();
    if (!text) {
      emptyState.classList.remove('hidden');
      resultsBody.classList.add('hidden');
      lastResult = null;
      return;
    }
    const res = scoreHook(text, currentPlatform);
    res.source = 'local';
    renderResult(res, notice);
  }

  async function runAnalysis() {
    const text = hookInput.value.trim();
    if (!text) {
      emptyState.classList.remove('hidden');
      resultsBody.classList.add('hidden');
      lastResult = null;
      return;
    }

    const reqId = ++activeRequestId;
    setLoading(true);

    try {
      const resp = await fetch('/api/rate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hook: text,
          platform: currentPlatform,
          model: apiModel,
          profile: creatorProfile,
          analytics: tiktokAnalytics,
        }),
      });
      const data = await resp.json();
      if (reqId !== activeRequestId) return;

      if (!resp.ok) {
        if (data.code === 'MISSING_KEY') {
          apiConfigured = false;
          apiStatusPill.textContent = 'Add API key to .env';
          apiStatusPill.classList.remove('ok');
          apiStatusPill.classList.add('warn');
          runLocalAnalysis('API key is not set in .env yet — showing local heuristic fallback. Add your key to .env for AI scoring & rewrites.');
          return;
        }
        runLocalAnalysis(`AI API error: ${data.error || 'request failed'} — showing local fallback.`);
        return;
      }

      apiConfigured = true;
      apiStatusPill.textContent = 'AI connected';
      apiStatusPill.classList.remove('warn');
      apiStatusPill.classList.add('ok');
      renderResult(data);
    } catch {
      if (reqId !== activeRequestId) return;
      runLocalAnalysis('Could not reach local API server (/api/rate) — showing local fallback.');
    } finally {
      if (reqId === activeRequestId) setLoading(false);
    }
  }

  function loadHistory() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveHistory() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(history));
    } catch {
      // ignore storage quota errors
    }
  }

  function renderHistory() {
    historyCountEl.textContent = `${history.length} saved`;
    if (history.length === 0) {
      historyListEl.innerHTML =
        '<div class="history-empty">No saved hooks yet. Rate a hook and click <strong>Save to history</strong> to track iterations.</div>';
      return;
    }

    historyListEl.innerHTML = history
      .map((item) => {
        const c = colorForScore(item.total);
        const pLabel = PLATFORMS[item.platform]?.label || item.platform;
        return `
          <div class="history-item" data-id="${escapeHtml(item.id)}">
            <div class="history-score" style="color:${c}">${item.total}</div>
            <div class="history-text" title="${escapeHtml(item.text)}">${escapeHtml(item.text)}</div>
            <div class="history-meta">
              <span>${escapeHtml(pLabel)}</span>
              <span>${escapeHtml(item.grade)}</span>
              <button class="history-del" type="button" data-del="${escapeHtml(item.id)}" aria-label="Delete saved hook">&times;</button>
            </div>
          </div>
        `;
      })
      .join('');

    historyListEl.querySelectorAll('.history-item').forEach((row) => {
      row.addEventListener('click', (e) => {
        if (e.target.closest('.history-del')) return;
        const found = history.find((h) => h.id === row.dataset.id);
        if (!found) return;
        currentPlatform = found.platform in PLATFORMS ? found.platform : 'tiktok';
        syncPlatformButtons();
        hookInput.value = found.text;
        updateEditorStats();
        runAnalysis();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });

    historyListEl.querySelectorAll('.history-del').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        history = history.filter((h) => h.id !== btn.dataset.del);
        saveHistory();
        renderHistory();
      });
    });
  }

  function syncPlatformButtons() {
    document.querySelectorAll('.platform-pill').forEach((pill) => {
      const active = pill.dataset.platform === currentPlatform;
      pill.classList.toggle('active', active);
      pill.setAttribute('aria-selected', String(active));
    });
  }

  let toastTimer = null;
  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2200);
  }

  // Event listeners
  if (modelSelect) {
    modelSelect.addEventListener('change', () => {
      apiModel = modelSelect.value;
      try {
        localStorage.setItem(MODEL_STORAGE_KEY, apiModel);
      } catch {
        // ignore storage errors
      }
      showToast(`Model set to ${apiModel}`);
    });
  }

  document.querySelectorAll('.platform-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      currentPlatform = pill.dataset.platform;
      syncPlatformButtons();
      updateEditorStats();
      if (hookInput.value.trim()) runAnalysis();
    });
  });

  document.querySelectorAll('.example-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      hookInput.value = chip.dataset.hook || '';
      updateEditorStats();
      runAnalysis();
    });
  });

  hookInput.addEventListener('input', () => {
    updateEditorStats();
    if (liveToggle.checked) {
      runLocalAnalysis('Live local preview — click "Rate Hook" for AI scoring.');
    }
  });

  hookInput.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      runAnalysis();
    }
  });

  analyzeBtn.addEventListener('click', () => {
    if (!hookInput.value.trim()) {
      showToast('Paste a hook first');
      hookInput.focus();
      return;
    }
    runAnalysis();
  });

  copyHookBtn.addEventListener('click', async () => {
    if (!lastResult) return;
    try {
      await navigator.clipboard.writeText(lastResult.text);
      showToast('Hook copied to clipboard');
    } catch {
      showToast('Select and copy from the editor');
    }
  });

  saveSnapshotBtn.addEventListener('click', () => {
    if (!lastResult) return;
    const entry = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      text: lastResult.text,
      platform: lastResult.platform,
      total: lastResult.total,
      grade: lastResult.grade,
      ts: Date.now(),
    };
    history.unshift(entry);
    history = history.slice(0, 30);
    saveHistory();
    renderHistory();
    showToast('Saved to history');
  });

  clearHistoryBtn.addEventListener('click', () => {
    if (history.length === 0) return;
    history = [];
    saveHistory();
    renderHistory();
    showToast('History cleared');
  });

  // Script Reviewer DOM refs
  const hookView = document.getElementById('hookView');
  const scriptView = document.getElementById('scriptView');
  const scriptTopic = document.getElementById('scriptTopic');
  const scriptAudience = document.getElementById('scriptAudience');
  const scriptGoal = document.getElementById('scriptGoal');
  const scriptPlatform = document.getElementById('scriptPlatform');
  const scriptLength = document.getElementById('scriptLength');
  const scriptTone = document.getElementById('scriptTone');
  const scriptInspiration = document.getElementById('scriptInspiration');
  const inspirationMode = document.getElementById('inspirationMode');
  const followupSection = document.getElementById('followupSection');
  const followupList = document.getElementById('followupList');
  const scriptError = document.getElementById('scriptError');
  const askQuestionsBtn = document.getElementById('askQuestionsBtn');
  const generateScriptBtn = document.getElementById('generateScriptBtn');
  const scriptResultCard = document.getElementById('scriptResultCard');
  const scriptSourceBadge = document.getElementById('scriptSourceBadge');
  const scriptTimeBadge = document.getElementById('scriptTimeBadge');
  const scriptTitle = document.getElementById('scriptTitle');
  const scriptBeats = document.getElementById('scriptBeats');
  const scriptRingProgress = document.getElementById('scriptRingProgress');
  const scriptTotalScore = document.getElementById('scriptTotalScore');
  const scriptGradeBadge = document.getElementById('scriptGradeBadge');
  const scriptVerdictLabel = document.getElementById('scriptVerdictLabel');
  const scriptVerdictSummary = document.getElementById('scriptVerdictSummary');
  const scriptMetricsGrid = document.getElementById('scriptMetricsGrid');
  const scriptNotesList = document.getElementById('scriptNotesList');
  const inspirationNotesBlock = document.getElementById('inspirationNotesBlock');
  const inspirationNotesList = document.getElementById('inspirationNotesList');
  const copyScriptBtn = document.getElementById('copyScriptBtn');
  const sendHookBtn = document.getElementById('sendHookBtn');

  let currentFollowupQuestions = [];
  let lastScriptResult = null;

  const downloadView = document.getElementById('downloadView');
  const dlUrlInput = document.getElementById('dlUrlInput');
  const dlError = document.getElementById('dlError');
  const dlInfoBtn = document.getElementById('dlInfoBtn');
  const dlStartBtn = document.getElementById('dlStartBtn');
  const dlStatusNote = document.getElementById('dlStatusNote');
  const dlPreviewCard = document.getElementById('dlPreviewCard');
  const dlThumb = document.getElementById('dlThumb');
  const dlUploader = document.getElementById('dlUploader');
  const dlDuration = document.getElementById('dlDuration');
  const dlTitle = document.getElementById('dlTitle');
  const dlQualityWrap = document.getElementById('dlQualityWrap');
  const dlQualitySlider = document.getElementById('dlQualitySlider');
  const dlQualityBadge = document.getElementById('dlQualityBadge');
  const dlQualityMin = document.getElementById('dlQualityMin');
  const dlQualityMax = document.getElementById('dlQualityMax');
  const dlQualityHint = document.getElementById('dlQualityHint');
  const dlUrlLabel = document.getElementById('dlUrlLabel');
  let dlFormat = 'mp4';
  let dlSource = 'tiktok';
  const SOURCE_DEFAULTS = {
    tiktok: {
      label: 'TikTok video link',
      placeholder: 'https://www.tiktok.com/@username/video/...',
      qualities: [
        { width: 360, height: 640, label: '360×640 px', filesize: 0 },
        { width: 540, height: 960, label: '540×960 px', filesize: 0 },
        { width: 720, height: 1280, label: '720×1280 px', filesize: 0 },
        { width: 1080, height: 1920, label: '1080×1920 px', filesize: 0 },
      ],
    },
    youtube: {
      label: 'YouTube video or Shorts link',
      placeholder: 'https://www.youtube.com/watch?v=... or https://youtu.be/...',
      qualities: [
        { width: 640, height: 360, label: '640×360 px', filesize: 0 },
        { width: 854, height: 480, label: '854×480 px', filesize: 0 },
        { width: 1280, height: 720, label: '1280×720 px', filesize: 0 },
        { width: 1920, height: 1080, label: '1920×1080 px', filesize: 0 },
      ],
    },
  };
  let dlQualities = [...SOURCE_DEFAULTS.tiktok.qualities];
  let dlAutoFetchTimer = null;
  let mediaBackend = 'unknown';

  function setDlSource(source, resetQualities = true) {
    dlSource = source === 'youtube' ? 'youtube' : 'tiktok';
    const cfg = SOURCE_DEFAULTS[dlSource];
    document.querySelectorAll('.dl-source-pill').forEach((p) => {
      p.classList.toggle('active', p.dataset.source === dlSource);
    });
    if (dlUrlLabel) dlUrlLabel.textContent = cfg.label;
    if (dlUrlInput) dlUrlInput.placeholder = cfg.placeholder;
    if (resetQualities) setAvailableQualities(cfg.qualities, false);
  }

  document.querySelectorAll('.dl-source-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      setDlSource(pill.dataset.source || 'tiktok', true);
      showDlError('');
    });
  });

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '';
    const mb = bytes / (1024 * 1024);
    return mb >= 1 ? ` · ~${mb.toFixed(1)} MB` : ` · ~${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  function qualityLabelWithPx(q) {
    if (!q) return '';
    if (q.width && q.height) return `${q.width}×${q.height} px`;
    return String(q.label || '').includes('px') ? q.label : `${q.label} px`;
  }

  function updateQualityLabel() {
    if (!dlQualitySlider || !dlQualityBadge) return;
    const idx = Math.max(0, Math.min(dlQualities.length - 1, Number(dlQualitySlider.value || 0)));
    const q = dlQualities[idx];
    const isMin = dlQualities.length > 1 && idx === 0;
    const isMax = dlQualities.length > 1 && idx === dlQualities.length - 1;
    const tag = isMax ? ' (Max)' : isMin ? ' (Worst)' : '';
    dlQualityBadge.textContent = `${qualityLabelWithPx(q)}${tag}${formatBytes(q.filesize)}`;
  }

  function setAvailableQualities(list, fromVideo = false) {
    const fallback = SOURCE_DEFAULTS[dlSource].qualities;
    dlQualities = Array.isArray(list) && list.length > 0 ? list : [...fallback];
    if (dlQualitySlider) {
      dlQualitySlider.min = '0';
      dlQualitySlider.max = String(Math.max(0, dlQualities.length - 1));
      dlQualitySlider.value = String(Math.max(0, dlQualities.length - 1));
      dlQualitySlider.disabled = dlQualities.length <= 1;
    }
    if (dlQualityMin) dlQualityMin.textContent = qualityLabelWithPx(dlQualities[0]);
    if (dlQualityMax) dlQualityMax.textContent = qualityLabelWithPx(dlQualities[dlQualities.length - 1]);
    if (dlQualityHint) {
      dlQualityHint.textContent = fromVideo
        ? `${dlQualities.length} ${dlQualities.length === 1 ? 'resolution' : 'resolutions'} on this video`
        : 'Paste a TikTok or YouTube link to load exact pixels';
    }
    updateQualityLabel();
  }

  if (dlQualitySlider) {
    dlQualitySlider.addEventListener('input', updateQualityLabel);
  }
  setAvailableQualities(SOURCE_DEFAULTS.tiktok.qualities, false);

  async function fetchVideoInfo(url) {
    if (!url) return;
    if (mediaBackend === 'unavailable') {
      showToast('Downloads run in the local app — start server.py first.');
      return;
    }
    showDlError('');
    if (dlInfoBtn) {
      dlInfoBtn.disabled = true;
      dlInfoBtn.textContent = 'Loading...';
    }
    try {
      const resp = await fetch(mediaApiUrl('/api/media/info'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, browser_cookies: getCookieBrowser() }),
      });
      if (resp.status === 404) {
        setMediaBackendUnavailable();
        return;
      }
      const data = await resp.json();
      if (!resp.ok) {
        showDlError(data.error || 'Could not load video info.');
        dlPreviewCard.classList.add('hidden');
        return;
      }
      dlUploader.textContent = data.uploader ? `@${String(data.uploader).replace(/^@/, '')}` : 'TikTok';
      dlDuration.textContent = data.duration ? `${Math.round(Number(data.duration))}s` : 'TikTok';
      dlTitle.textContent = data.title || 'TikTok video';
      if (data.thumbnail) {
        dlThumb.src = data.thumbnail;
        dlThumb.classList.remove('hidden');
      } else {
        dlThumb.classList.add('hidden');
      }
      if (Array.isArray(data.qualities) && data.qualities.length > 0) {
        setAvailableQualities(data.qualities, true);
      }
      dlPreviewCard.classList.remove('hidden');
    } catch {
      if (mediaBackend !== 'ready') {
        setMediaBackendUnavailable();
        return;
      }
      showDlError('Could not reach /api/media/info.');
    } finally {
      if (dlInfoBtn) {
        dlInfoBtn.disabled = false;
        dlInfoBtn.textContent = 'Preview info';
      }
    }
  }

  if (dlUrlInput) {
    dlUrlInput.addEventListener('input', () => {
      clearTimeout(dlAutoFetchTimer);
      const val = dlUrlInput.value.trim();
      const isTikTok = /^https?:\/\/([a-z0-9-]+\.)?tiktok\.com\//i.test(val);
      const isYouTube = /^https?:\/\/([a-z0-9-]+\.)?(youtube\.com|youtu\.be)\//i.test(val);
      if (isYouTube && dlSource !== 'youtube') setDlSource('youtube', false);
      if (isTikTok && dlSource !== 'tiktok') setDlSource('tiktok', false);
      if (isTikTok || isYouTube) {
        dlAutoFetchTimer = setTimeout(() => fetchVideoInfo(val), 500);
      }
    });
  }

  const analyticsView = document.getElementById('analyticsView');
  const ttStatusBanner = document.getElementById('ttStatusBanner');
  const ttDisconnectedCard = document.getElementById('ttDisconnectedCard');
  const ttConnectedWrap = document.getElementById('ttConnectedWrap');
  const ttOauthNote = document.getElementById('ttOauthNote');
  const ttAvatar = document.getElementById('ttAvatar');
  const ttDisplayName = document.getElementById('ttDisplayName');
  const ttUsername = document.getElementById('ttUsername');
  const ttBio = document.getElementById('ttBio');
  const ttSyncBtn = document.getElementById('ttSyncBtn');
  const ttDisconnectBtn = document.getElementById('ttDisconnectBtn');
  const ttKpiFollowers = document.getElementById('ttKpiFollowers');
  const ttKpiLikes = document.getElementById('ttKpiLikes');
  const ttKpiVideos = document.getElementById('ttKpiVideos');
  const ttKpiAvgViews = document.getElementById('ttKpiAvgViews');
  const ttVideoCount = document.getElementById('ttVideoCount');
  const ttVideosList = document.getElementById('ttVideosList');

  function formatCompact(n) {
    const num = Number(n || 0);
    if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
    if (num >= 1_000) return `${(num / 1_000).toFixed(1)}K`;
    return String(num);
  }

  const videoView = document.getElementById('videoView');
  const vaPlatform = document.getElementById('vaPlatform');
  const vaUrlInput = document.getElementById('vaUrlInput');
  const vaDropzone = document.getElementById('vaDropzone');
  const vaFileInput = document.getElementById('vaFileInput');
  const vaFileLabel = document.getElementById('vaFileLabel');
  const vaClearBtn = document.getElementById('vaClearBtn');
  const vaError = document.getElementById('vaError');
  const vaAnalyzeBtn = document.getElementById('vaAnalyzeBtn');
  const vaResultCard = document.getElementById('vaResultCard');
  const vaRingProgress = document.getElementById('vaRingProgress');
  const vaTotalScore = document.getElementById('vaTotalScore');
  const vaGradeBadge = document.getElementById('vaGradeBadge');
  const vaVerdictLabel = document.getElementById('vaVerdictLabel');
  const vaSourceBadge = document.getElementById('vaSourceBadge');
  const vaMetaBadge = document.getElementById('vaMetaBadge');
  const vaSummary = document.getElementById('vaSummary');
  const vaHookBox = document.getElementById('vaHookBox');
  const vaSuggestedHook = document.getElementById('vaSuggestedHook');
  const vaSendHookBtn = document.getElementById('vaSendHookBtn');
  const vaMetricsGrid = document.getElementById('vaMetricsGrid');
  const vaFramesGrid = document.getElementById('vaFramesGrid');
  const vaFixesList = document.getElementById('vaFixesList');
  let vaSelectedFile = null;
  let vaLastSuggestedHook = '';

  function switchMode(mode) {
    hookView.classList.toggle('hidden', mode !== 'hook');
    scriptView.classList.toggle('hidden', mode !== 'script');
    videoView?.classList.toggle('hidden', mode !== 'video');
    analyticsView?.classList.toggle('hidden', mode !== 'analytics');
    downloadView.classList.toggle('hidden', mode !== 'download');
    document.querySelectorAll('.mode-tab').forEach((tab) => {
      tab.classList.toggle('active', tab.dataset.mode === mode);
    });
    if (mode === 'download') checkMediaStatus();
    if (mode === 'analytics') loadTikTokAnalytics();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function showVaError(msg) {
    if (!vaError) return;
    if (!msg) {
      vaError.classList.add('hidden');
      vaError.textContent = '';
      return;
    }
    vaError.textContent = msg;
    vaError.classList.remove('hidden');
  }

  function setVaFile(file) {
    if (!file) {
      vaSelectedFile = null;
      if (vaFileInput) vaFileInput.value = '';
      if (vaFileLabel) vaFileLabel.textContent = 'Or click / drop a local video file (.mp4, .mov, .webm · up to 500 MB)';
      vaDropzone?.classList.remove('has-file');
      vaClearBtn?.classList.add('hidden');
      return;
    }
    if (file.size > 500 * 1024 * 1024) {
      showVaError('Video file must be 500 MB or smaller.');
      return;
    }
    showVaError('');
    vaSelectedFile = file;
    if (vaFileLabel) {
      vaFileLabel.textContent = `Selected: ${file.name} (${(file.size / (1024 * 1024)).toFixed(1)} MB)`;
    }
    vaDropzone?.classList.add('has-file');
    vaClearBtn?.classList.remove('hidden');
  }

  vaFileInput?.addEventListener('change', () => setVaFile(vaFileInput.files?.[0] || null));
  vaClearBtn?.addEventListener('click', () => setVaFile(null));
  if (vaDropzone) {
    ['dragenter', 'dragover'].forEach((ev) => {
      vaDropzone.addEventListener(ev, (e) => {
        e.preventDefault();
        vaDropzone.classList.add('dragover');
      });
    });
    ['dragleave', 'drop'].forEach((ev) => {
      vaDropzone.addEventListener(ev, (e) => {
        e.preventDefault();
        vaDropzone.classList.remove('dragover');
      });
    });
    vaDropzone.addEventListener('drop', (e) => {
      const file = e.dataTransfer?.files?.[0];
      if (file) setVaFile(file);
    });
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to read file'));
      reader.readAsDataURL(file);
    });
  }

  function renderVideoResult(data) {
    vaResultCard?.classList.remove('hidden');
    const total = Number(data.total || 0);
    const color = colorForScore(total);
    if (vaRingProgress) {
      vaRingProgress.style.stroke = color;
      vaRingProgress.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - total / 100));
    }
    if (vaTotalScore) vaTotalScore.textContent = String(total);
    if (vaGradeBadge) {
      vaGradeBadge.textContent = data.grade || '—';
      vaGradeBadge.style.color = color;
      vaGradeBadge.style.borderColor = color;
    }
    if (vaVerdictLabel) vaVerdictLabel.textContent = data.label || 'Video Review';
    if (vaSourceBadge) vaSourceBadge.textContent = `AI · ${data.model || apiModel}`;
    const meta = data.meta || {};
    if (vaMetaBadge) {
      const resLabel = meta.width && meta.height ? `${meta.width}×${meta.height} · ` : '';
      vaMetaBadge.textContent = `${resLabel}${meta.duration || 0}s${data.has_transcript ? ' · transcript' : ''}`;
    }
    if (vaSummary) vaSummary.textContent = data.summary || '';

    vaLastSuggestedHook = String(data.suggested_hook || '').trim();
    if (vaLastSuggestedHook && vaHookBox && vaSuggestedHook) {
      vaSuggestedHook.textContent = vaLastSuggestedHook;
      vaHookBox.classList.remove('hidden');
      vaSendHookBtn?.classList.remove('hidden');
    } else {
      vaHookBox?.classList.add('hidden');
      vaSendHookBtn?.classList.add('hidden');
    }

    if (vaMetricsGrid) {
      const metrics = Array.isArray(data.metrics) ? data.metrics : [];
      vaMetricsGrid.innerHTML = metrics
        .map((m) => {
          const c = colorForScore(Number(m.score || 0));
          return `
            <div class="metric-item">
              <div class="metric-top">
                <span class="metric-name">${escapeHtml(m.key || '')}</span>
                <span class="metric-score" style="color:${c}">${m.score ?? 0}</span>
              </div>
              <div class="metric-bar">
                <div class="metric-fill" style="width:${m.score ?? 0}%;background:${c}"></div>
              </div>
              <div class="metric-note">${escapeHtml(m.note || '')}</div>
            </div>
          `;
        })
        .join('');
    }

    if (vaFramesGrid) {
      const frames = Array.isArray(data.frames) ? data.frames : [];
      const notes = Array.isArray(data.frame_notes) ? data.frame_notes : [];
      vaFramesGrid.innerHTML = frames
        .map((fr, idx) => {
          const fn = notes[idx] || {};
          const v = ['good', 'warn', 'bad'].includes(fn.verdict) ? fn.verdict : 'warn';
          return `
            <div class="va-frame-card">
              <img class="va-frame-img" src="${fr.data_url}" alt="Frame at ${escapeHtml(fr.time || '')}" />
              <div class="va-frame-body">
                <div class="va-frame-top">
                  <span class="va-frame-time">${escapeHtml(fr.time || '')}</span>
                  <span class="va-frame-dot ${v}" aria-hidden="true"></span>
                </div>
                <div class="va-frame-note">${escapeHtml(fn.note || 'No note returned.')}</div>
              </div>
            </div>
          `;
        })
        .join('');
    }

    if (vaFixesList) {
      const fixes = Array.isArray(data.fixes) ? data.fixes : [];
      vaFixesList.innerHTML = fixes
        .map((f) => `<li class="signal-item warn"><span class="signal-dot" aria-hidden="true"></span><span>${escapeHtml(f)}</span></li>`)
        .join('');
    }

    vaResultCard?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  vaAnalyzeBtn?.addEventListener('click', async () => {
    const url = (vaUrlInput?.value || '').trim();
    if (!url && !vaSelectedFile) {
      showVaError('Paste a TikTok/YouTube link or choose a local video file first.');
      vaUrlInput?.focus();
      return;
    }
    showVaError('');
    vaAnalyzeBtn.disabled = true;
    const label = vaAnalyzeBtn.querySelector('span');
    if (label) label.textContent = 'Analyzing frames...';
    vaResultCard?.classList.add('loading');
    try {
      const body = {
        platform: vaPlatform?.value || 'tiktok',
        model: apiModel,
        browser_cookies: getCookieBrowser(),
        profile: creatorProfile,
        analytics: tiktokAnalytics,
      };
      if (vaSelectedFile) {
        body.filename = vaSelectedFile.name;
        body.video_base64 = await fileToBase64(vaSelectedFile);
      } else {
        body.url = url;
      }
      const resp = await fetch(mediaApiUrl('/api/video/analyze'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await resp.json();
      if (!resp.ok) {
        showVaError(data.error || 'Video analysis failed.');
        return;
      }
      renderVideoResult(data);
      showToast('Video analyzed!');
    } catch {
      showVaError('Video Analyzer runs on your local server (Ariom.exe or http://localhost:8080).');
    } finally {
      vaAnalyzeBtn.disabled = false;
      if (label) label.textContent = 'Analyze video';
      vaResultCard?.classList.remove('loading');
    }
  });

  vaSendHookBtn?.addEventListener('click', () => {
    if (!vaLastSuggestedHook) return;
    currentPlatform = vaPlatform?.value in PLATFORMS ? vaPlatform.value : 'tiktok';
    syncPlatformButtons();
    hookInput.value = vaLastSuggestedHook;
    updateEditorStats();
    switchMode('hook');
    runAnalysis();
  });

  function showDlError(msg) {
    if (!msg) {
      dlError.classList.add('hidden');
      dlError.textContent = '';
      return;
    }
    dlError.textContent = msg;
    dlError.classList.remove('hidden');
  }

  function setMediaBackendUnavailable() {
    mediaBackend = 'unavailable';
    if (dlStatusNote) {
      dlStatusNote.classList.add('local-only');
      dlStatusNote.innerHTML =
        'Downloads run in the local app — start the local server with <code>python server.py</code> and open ' +
        '<a href="http://localhost:8080" target="_blank" rel="noopener">localhost:8080</a>.';
    }
    if (dlQualityHint) dlQualityHint.textContent = 'Exact pixel resolutions load in the local app';
    if (dlPreviewCard) dlPreviewCard.classList.add('hidden');
    showDlError('');
  }

  const bridgeConfigWrap = document.getElementById('bridgeConfigWrap');
  const bridgeUrlInput = document.getElementById('bridgeUrlInput');
  const bridgeSaveBtn = document.getElementById('bridgeSaveBtn');
  const dlBrowserCookies = document.getElementById('dlBrowserCookies');
  const ttBrowserCookies = document.getElementById('ttBrowserCookies');

  function bindCookieSelect(sel) {
    if (!sel) return;
    sel.value = getCookieBrowser();
    sel.addEventListener('change', () => {
      const val = sel.value;
      try {
        if (val) localStorage.setItem(COOKIE_BROWSER_KEY, val);
        else localStorage.removeItem(COOKIE_BROWSER_KEY);
      } catch {
        // ignore
      }
      if (dlBrowserCookies && dlBrowserCookies !== sel) dlBrowserCookies.value = val;
      if (ttBrowserCookies && ttBrowserCookies !== sel) ttBrowserCookies.value = val;
      showToast(val ? `Using ${val} cookies` : 'Browser cookies disabled');
    });
  }
  bindCookieSelect(dlBrowserCookies);
  bindCookieSelect(ttBrowserCookies);

  if (bridgeConfigWrap && !IS_LOCAL_HOST) {
    bridgeConfigWrap.classList.remove('hidden');
    if (bridgeUrlInput) bridgeUrlInput.value = getMediaBaseUrl();
  }

  bridgeSaveBtn?.addEventListener('click', () => {
    const raw = String(bridgeUrlInput?.value || '').trim().replace(/\/+$/, '');
    try {
      if (raw) localStorage.setItem(MEDIA_BRIDGE_KEY, raw);
      else localStorage.removeItem(MEDIA_BRIDGE_KEY);
    } catch {
      // ignore
    }
    showToast(raw ? 'Media server URL saved' : 'Cleared media server URL');
    checkMediaStatus();
  });

  async function checkMediaStatus() {
    try {
      const resp = await fetch(mediaApiUrl('/api/media/status'), { cache: 'no-store' });
      if (!resp.ok) throw new Error('status failed');
      const data = await resp.json();
      if (data.available === false || data.mode === 'local-only') {
        setMediaBackendUnavailable();
        return;
      }
      const wasUnavailable = mediaBackend === 'unavailable';
      mediaBackend = 'ready';
      if (dlStatusNote) dlStatusNote.classList.remove('local-only');
      if (wasUnavailable && dlQualityHint) {
        dlQualityHint.textContent = 'Paste a TikTok or YouTube link to load exact pixels';
      }
      if (!data.yt_dlp) {
        dlStatusNote.textContent = 'yt-dlp missing on server — run: pip install yt-dlp';
      } else if (!data.ffmpeg) {
        dlStatusNote.textContent = 'yt-dlp ready · MP4 works directly (audio downloads as M4A unless ffmpeg is installed for MP3 conversion).';
      } else {
        dlStatusNote.textContent = 'yt-dlp & ffmpeg ready · MP3 extracts the full video audio (voice + music + SFX).';
      }
    } catch {
      setMediaBackendUnavailable();
    }
  }

  window.addEventListener('focus', () => {
    if (downloadView && !downloadView.classList.contains('hidden')) checkMediaStatus();
  });

  document.querySelectorAll('.format-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      dlFormat = pill.dataset.format || 'mp4';
      document.querySelectorAll('.format-pill').forEach((p) => p.classList.toggle('active', p === pill));
      if (dlQualityWrap) {
        dlQualityWrap.classList.toggle('hidden', dlFormat !== 'mp4');
      }
      const label = dlStartBtn.querySelector('span');
      if (label) {
        label.textContent = dlFormat === 'mp3' ? 'Download audio' : 'Download MP4';
      }
    });
  });

  if (dlInfoBtn) {
    dlInfoBtn.addEventListener('click', () => {
      const url = dlUrlInput.value.trim();
      if (!url) {
        showDlError('Paste a TikTok or YouTube link first.');
        dlUrlInput.focus();
        return;
      }
      fetchVideoInfo(url);
    });
  }

  if (dlStartBtn) {
    dlStartBtn.addEventListener('click', async () => {
      const url = dlUrlInput.value.trim();
      if (!url) {
        showDlError('Paste a TikTok or YouTube link first.');
        dlUrlInput.focus();
        return;
      }
      if (mediaBackend === 'unavailable') {
        showToast('Downloads run in the local app — start server.py first.');
        return;
      }
      showDlError('');
      dlStartBtn.disabled = true;
      const label = dlStartBtn.querySelector('span');
      const orig = label ? label.textContent : 'Download';
      if (label) label.textContent = 'Downloading...';
      try {
        const selectedQ = dlQualities[Math.max(0, Math.min(dlQualities.length - 1, Number(dlQualitySlider?.value || 0)))];
        const maxHeight = dlFormat === 'mp4' && selectedQ ? Number(selectedQ.height || 0) : 0;
        const resp = await fetch(mediaApiUrl('/api/media/download'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url, format: dlFormat, max_height: maxHeight, browser_cookies: getCookieBrowser() }),
        });
        if (resp.status === 404) {
          setMediaBackendUnavailable();
          showToast('Downloads run in the local app — start server.py first.');
          return;
        }
        if (!resp.ok) {
          let errMsg = 'Download failed.';
          try {
            const errData = await resp.json();
            errMsg = errData.error || errMsg;
          } catch {
            // ignore
          }
          showDlError(errMsg);
          return;
        }
        const blob = await resp.blob();
        const fname = resp.headers.get('X-Filename') || `tiktok.${dlFormat}`;
        const a = document.createElement('a');
        const objUrl = URL.createObjectURL(blob);
        a.href = objUrl;
        a.download = fname;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(objUrl), 4000);
        showToast(`Downloaded ${fname}`);
      } catch {
        if (mediaBackend !== 'ready') {
          setMediaBackendUnavailable();
          return;
        }
        showDlError('Could not reach /api/media/download.');
      } finally {
        dlStartBtn.disabled = false;
        if (label) label.textContent = orig;
      }
    });
  }

  function showScriptError(msg) {
    if (!msg) {
      scriptError.classList.add('hidden');
      scriptError.textContent = '';
      return;
    }
    scriptError.textContent = msg;
    scriptError.classList.remove('hidden');
  }

  function renderFollowupQuestions(questions) {
    currentFollowupQuestions = Array.isArray(questions) ? questions : [];
    if (currentFollowupQuestions.length === 0) {
      followupSection.classList.add('hidden');
      followupList.innerHTML = '';
      return;
    }
    followupList.innerHTML = currentFollowupQuestions
      .map(
        (q, i) => `
          <div class="followup-item">
            <label for="fq_${i}">${escapeHtml(q.question || '')}</label>
            <input id="fq_${i}" data-q-idx="${i}" class="q-input" type="text" placeholder="${escapeHtml(q.placeholder || 'Your answer...')}" />
          </div>
        `
      )
      .join('');
    followupSection.classList.remove('hidden');
  }

  function collectFollowupAnswers() {
    return currentFollowupQuestions
      .map((q, i) => {
        const input = document.getElementById(`fq_${i}`);
        return {
          question: q.question || '',
          answer: input ? input.value.trim() : '',
        };
      })
      .filter((item) => item.answer.length > 0);
  }

  function renderScriptResult(res) {
    lastScriptResult = res;
    scriptResultCard.classList.remove('hidden');

    scriptSourceBadge.textContent = `AI · ${res.model || apiModel}`;
    scriptTimeBadge.textContent = `~${res.estimated_seconds || 35}s spoken`;
    scriptTitle.textContent = res.title || 'Generated Script';

    const sections = Array.isArray(res.sections) ? res.sections : [];
    if (sections.length > 0) {
      scriptBeats.innerHTML = sections
        .map(
          (s) => `
            <div class="beat-card">
              <div class="beat-top">
                <span class="beat-name">${escapeHtml(s.beat || 'Beat')}</span>
                <span class="beat-time">${escapeHtml(s.time || '')}</span>
              </div>
              <div class="beat-spoken">${escapeHtml(s.spoken || '')}</div>
              ${s.visual ? `<div class="beat-visual"><strong>Visual / On-screen:</strong> ${escapeHtml(s.visual)}</div>` : ''}
            </div>
          `
        )
        .join('');
    } else {
      scriptBeats.innerHTML = `<div class="beat-card"><div class="beat-spoken">${escapeHtml(res.full_script || '')}</div></div>`;
    }

    const rev = res.review || {};
    const total = Number(rev.total || 0);
    const color = colorForScore(total);
    scriptRingProgress.style.stroke = color;
    scriptRingProgress.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - total / 100));
    scriptTotalScore.textContent = String(total);
    scriptGradeBadge.textContent = rev.grade || '—';
    scriptGradeBadge.style.color = color;
    scriptGradeBadge.style.borderColor = color;
    scriptVerdictLabel.textContent = rev.label || 'Script Review';
    scriptVerdictSummary.textContent = rev.summary || '';

    const metrics = Array.isArray(rev.metrics) ? rev.metrics : [];
    scriptMetricsGrid.innerHTML = metrics
      .map((m) => {
        const c = colorForScore(Number(m.score || 0));
        return `
          <div class="metric-item">
            <div class="metric-top">
              <span class="metric-name">${escapeHtml(m.key || '')}</span>
              <span class="metric-score" style="color:${c}">${m.score ?? 0}</span>
            </div>
            <div class="metric-bar">
              <div class="metric-fill" style="width:${m.score ?? 0}%;background:${c}"></div>
            </div>
            <div class="metric-note">${escapeHtml(m.note || '')}</div>
          </div>
        `;
      })
      .join('');

    const notes = Array.isArray(rev.notes) ? rev.notes : [];
    scriptNotesList.innerHTML = notes
      .map((n) => `<li class="signal-item good"><span class="signal-dot" aria-hidden="true"></span><span>${escapeHtml(n)}</span></li>`)
      .join('');

    const inspNotes = Array.isArray(res.inspiration_notes) ? res.inspiration_notes.filter(Boolean) : [];
    if (inspNotes.length > 0) {
      inspirationNotesList.innerHTML = inspNotes
        .map((n) => `<li class="signal-item warn"><span class="signal-dot" aria-hidden="true"></span><span>${escapeHtml(n)}</span></li>`)
        .join('');
      inspirationNotesBlock.classList.remove('hidden');
    } else {
      inspirationNotesBlock.classList.add('hidden');
      inspirationNotesList.innerHTML = '';
    }

    scriptResultCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  document.querySelectorAll('.mode-tab').forEach((tab) => {
    tab.addEventListener('click', () => switchMode(tab.dataset.mode));
  });

  document.querySelectorAll('.mini-pills').forEach((group) => {
    const target = document.getElementById(group.dataset.target);
    if (!target) return;
    group.querySelectorAll('.mini-pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        target.value = pill.dataset.val || '';
        target.focus();
      });
    });
  });

  if (askQuestionsBtn) {
    askQuestionsBtn.addEventListener('click', async () => {
      const topic = scriptTopic.value.trim();
      if (!topic) {
        showScriptError('Enter what your video is about first (step 01).');
        scriptTopic.focus();
        return;
      }
      showScriptError('');
      askQuestionsBtn.disabled = true;
      const origText = askQuestionsBtn.textContent;
      askQuestionsBtn.textContent = 'Thinking of questions...';
      try {
        const resp = await fetch('/api/script/questions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            topic,
            platform: scriptPlatform.value,
            inspiration: scriptInspiration.value.trim(),
            model: apiModel,
            profile: creatorProfile,
            analytics: tiktokAnalytics,
          }),
        });
        const data = await resp.json();
        if (!resp.ok) {
          showScriptError(data.error || 'Could not generate follow-up questions.');
          return;
        }
        renderFollowupQuestions(data.questions || []);
        showToast('Answer the follow-ups, then generate your script');
      } catch {
        showScriptError('Could not reach /api/script/questions.');
      } finally {
        askQuestionsBtn.disabled = false;
        askQuestionsBtn.textContent = origText;
      }
    });
  }

  if (generateScriptBtn) {
    generateScriptBtn.addEventListener('click', async () => {
      const topic = scriptTopic.value.trim();
      if (!topic) {
        showScriptError('Enter what your video is about first (step 01).');
        scriptTopic.focus();
        return;
      }
      showScriptError('');
      generateScriptBtn.disabled = true;
      const label = generateScriptBtn.querySelector('span');
      if (label) label.textContent = 'Writing & reviewing...';
      scriptResultCard.classList.add('loading');
      try {
        const resp = await fetch('/api/script/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            topic,
            audience: scriptAudience.value.trim(),
            goal: scriptGoal.value.trim(),
            platform: scriptPlatform.value,
            length: scriptLength.value,
            tone: scriptTone.value,
            inspiration: scriptInspiration.value.trim(),
            inspiration_mode: inspirationMode.value,
            answers: collectFollowupAnswers(),
            model: apiModel,
            profile: creatorProfile,
            analytics: tiktokAnalytics,
          }),
        });
        const data = await resp.json();
        if (!resp.ok) {
          showScriptError(data.error || 'Could not generate script.');
          return;
        }
        renderScriptResult(data);
        showToast('Script generated and reviewed');
      } catch {
        showScriptError('Could not reach /api/script/generate.');
      } finally {
        generateScriptBtn.disabled = false;
        if (label) label.textContent = 'Generate & review script';
        scriptResultCard.classList.remove('loading');
      }
    });
  }

  const scriptMakerTray = document.getElementById('scriptMakerTray');
  const scriptReviewerTray = document.getElementById('scriptReviewerTray');
  const reviewScriptInput = document.getElementById('reviewScriptInput');
  const reviewPlatform = document.getElementById('reviewPlatform');
  const reviewGoal = document.getElementById('reviewGoal');
  const reviewError = document.getElementById('reviewError');
  const reviewScriptBtn = document.getElementById('reviewScriptBtn');

  document.querySelectorAll('.submode-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      const m = tab.dataset.scriptMode;
      document.querySelectorAll('.submode-tab').forEach((t) => t.classList.toggle('active', t === tab));
      if (scriptMakerTray) scriptMakerTray.classList.toggle('hidden', m !== 'maker');
      if (scriptReviewerTray) scriptReviewerTray.classList.toggle('hidden', m !== 'reviewer');
    });
  });

  if (reviewScriptBtn) {
    reviewScriptBtn.addEventListener('click', async () => {
      const script = reviewScriptInput ? reviewScriptInput.value.trim() : '';
      if (!script) {
        if (reviewError) {
          reviewError.textContent = 'Paste your script first.';
          reviewError.classList.remove('hidden');
        }
        reviewScriptInput?.focus();
        return;
      }
      if (reviewError) {
        reviewError.classList.add('hidden');
        reviewError.textContent = '';
      }
      reviewScriptBtn.disabled = true;
      const label = reviewScriptBtn.querySelector('span');
      if (label) label.textContent = 'Reviewing script...';
      scriptResultCard.classList.add('loading');
      try {
        const resp = await fetch('/api/script/review', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            script,
            platform: reviewPlatform ? reviewPlatform.value : 'tiktok',
            goal: reviewGoal ? reviewGoal.value.trim() : '',
            model: apiModel,
            profile: creatorProfile,
            analytics: tiktokAnalytics,
          }),
        });
        const data = await resp.json();
        if (!resp.ok) {
          if (reviewError) {
            reviewError.textContent = data.error || 'Could not review script.';
            reviewError.classList.remove('hidden');
          }
          return;
        }
        renderScriptResult(data);
        showToast('Script reviewed & improved version ready');
      } catch {
        if (reviewError) {
          reviewError.textContent = 'Could not reach /api/script/review.';
          reviewError.classList.remove('hidden');
        }
      } finally {
        reviewScriptBtn.disabled = false;
        if (label) label.textContent = 'Review my script';
        scriptResultCard.classList.remove('loading');
      }
    });
  }

  if (copyScriptBtn) {
    copyScriptBtn.addEventListener('click', async () => {
      if (!lastScriptResult) return;
      const text =
        lastScriptResult.full_script ||
        (lastScriptResult.sections || []).map((s) => `${s.beat}: ${s.spoken}`).join('\n\n');
      try {
        await navigator.clipboard.writeText(text);
        showToast('Full script copied to clipboard');
      } catch {
        showToast('Select the script text to copy');
      }
    });
  }

  if (sendHookBtn) {
    sendHookBtn.addEventListener('click', () => {
      if (!lastScriptResult || !lastScriptResult.hook) return;
      currentPlatform = lastScriptResult.platform in PLATFORMS ? lastScriptResult.platform : 'tiktok';
      syncPlatformButtons();
      hookInput.value = lastScriptResult.hook;
      updateEditorStats();
      switchMode('hook');
      runAnalysis();
    });
  }

  // Creator Onboarding & Supabase Profile Sync
  const profileBtn = document.getElementById('profileBtn');
  const profileBtnLabel = document.getElementById('profileBtnLabel');
  const onboardingModal = document.getElementById('onboardingModal');
  const obCloseBtn = document.getElementById('obCloseBtn');
  const obStepBadge = document.getElementById('obStepBadge');
  const obTitle = document.getElementById('obTitle');
  const obProgressBar = document.getElementById('obProgressBar');
  const obForm = document.getElementById('obForm');
  const obError = document.getElementById('obError');
  const obDbNote = document.getElementById('obDbNote');
  const obSkipBtn = document.getElementById('obSkipBtn');
  const obBackBtn = document.getElementById('obBackBtn');
  const obNextBtn = document.getElementById('obNextBtn');
  const obSaveBtn = document.getElementById('obSaveBtn');

  const obHandle = document.getElementById('obHandle');
  const obDisplayName = document.getElementById('obDisplayName');
  const obFollowers = document.getElementById('obFollowers');
  const obNiche = document.getElementById('obNiche');
  const obAbout = document.getElementById('obAbout');
  const obAudience = document.getElementById('obAudience');
  const obTone = document.getElementById('obTone');
  const obPrimaryGoal = document.getElementById('obPrimaryGoal');
  const obGoalTarget = document.getElementById('obGoalTarget');
  const obPostFreq = document.getElementById('obPostFreq');
  const obBottleneck = document.getElementById('obBottleneck');

  let obStep = 1;
  const OB_TITLES = {
    1: 'Link your <span>TikTok</span>',
    2: 'About your <span>account</span>',
    3: 'Set your <span>goals</span>',
  };

  function setObStep(step) {
    obStep = Math.max(1, Math.min(3, step));
    if (obStepBadge) obStepBadge.textContent = `Step ${obStep} of 3`;
    if (obTitle) obTitle.innerHTML = OB_TITLES[obStep];
    if (obProgressBar) obProgressBar.style.width = `${(obStep / 3) * 100}%`;
    document.querySelectorAll('.ob-step').forEach((el) => {
      el.classList.toggle('hidden', Number(el.dataset.step) !== obStep);
    });
    if (obBackBtn) obBackBtn.classList.toggle('hidden', obStep === 1);
    if (obNextBtn) obNextBtn.classList.toggle('hidden', obStep === 3);
    if (obSaveBtn) obSaveBtn.classList.toggle('hidden', obStep !== 3);
    if (obError) {
      obError.classList.add('hidden');
      obError.textContent = '';
    }
  }

  function populateOnboardingForm(p) {
    if (!p) return;
    if (obHandle) obHandle.value = p.tiktok_handle || '';
    if (obDisplayName) obDisplayName.value = p.display_name || '';
    if (obFollowers && p.follower_range) obFollowers.value = p.follower_range;
    if (obNiche) obNiche.value = p.niche || '';
    if (obAbout) obAbout.value = p.about || '';
    if (obAudience) obAudience.value = p.audience || '';
    if (obTone && p.tone) obTone.value = p.tone;
    if (obPrimaryGoal) obPrimaryGoal.value = p.primary_goal || '';
    if (obGoalTarget) obGoalTarget.value = p.goal_target || '';
    if (obPostFreq && p.post_frequency) obPostFreq.value = p.post_frequency;
    if (obBottleneck) obBottleneck.value = p.bottleneck || '';
    // Also prefill Script Maker audience if empty
    if (scriptAudience && !scriptAudience.value && p.audience) {
      scriptAudience.value = p.audience;
    }
  }

  function updateProfileButton(p) {
    if (!profileBtnLabel) return;
    if (p && p.tiktok_handle) {
      profileBtnLabel.textContent = p.tiktok_handle;
    } else {
      profileBtnLabel.textContent = 'Link TikTok';
    }
  }

  function openOnboarding(startStep = 1) {
    populateOnboardingForm(creatorProfile);
    setObStep(startStep);
    onboardingModal?.classList.remove('hidden');
  }

  function closeOnboarding() {
    onboardingModal?.classList.add('hidden');
  }

  async function loadProfile() {
    let localProf = null;
    try {
      const raw = localStorage.getItem(PROFILE_STORAGE_KEY);
      localProf = raw ? JSON.parse(raw) : null;
    } catch {
      localProf = null;
    }

    try {
      const resp = await fetch('/api/profile?id=default', { cache: 'no-store' });
      if (!resp.ok) throw new Error('profile fetch failed');
      const data = await resp.json();
      if (obDbNote) {
        obDbNote.textContent =
          data.storage === 'supabase'
            ? 'Database: Supabase connected'
            : data.storage === 'local-file'
            ? 'Database: local file (data/ariom_db.json) · add SUPABASE_URL to sync'
            : 'Database: browser storage · add SUPABASE_URL to Vercel to sync';
      }
      if (data.profile && data.profile.tiktok_handle) {
        creatorProfile = data.profile;
        try {
          localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(creatorProfile));
        } catch {
          // ignore
        }
      } else if (localProf) {
        creatorProfile = localProf;
      }
    } catch {
      creatorProfile = localProf;
      if (obDbNote) obDbNote.textContent = 'Database: browser storage (offline mode)';
    }

    updateProfileButton(creatorProfile);
    if (creatorProfile && scriptAudience && !scriptAudience.value && creatorProfile.audience) {
      scriptAudience.value = creatorProfile.audience;
    }

    // Auto-open onboarding once for first-time visitors with no linked TikTok yet
    let skipped = false;
    try {
      skipped = localStorage.getItem(ONBOARD_SKIP_KEY) === '1';
    } catch {
      skipped = false;
    }
    if ((!creatorProfile || !creatorProfile.tiktok_handle) && !skipped) {
      openOnboarding(1);
    }
  }

  async function loadServerHistory() {
    try {
      const resp = await fetch('/api/history?profile_id=default', { cache: 'no-store' });
      if (!resp.ok) return;
      const data = await resp.json();
      if (Array.isArray(data.items) && data.items.length > 0) {
        history = data.items;
        saveHistory();
        renderHistory();
      }
    } catch {
      // keep local history
    }
  }

  profileBtn?.addEventListener('click', () => openOnboarding(1));
  obCloseBtn?.addEventListener('click', closeOnboarding);
  obSkipBtn?.addEventListener('click', () => {
    try {
      localStorage.setItem(ONBOARD_SKIP_KEY, '1');
    } catch {
      // ignore
    }
    closeOnboarding();
  });
  obBackBtn?.addEventListener('click', () => setObStep(obStep - 1));
  obNextBtn?.addEventListener('click', () => {
    if (obStep === 1 && !(obHandle?.value || '').trim()) {
      if (obError) {
        obError.textContent = 'Enter your TikTok @handle (or click Skip for now).';
        obError.classList.remove('hidden');
      }
      obHandle?.focus();
      return;
    }
    setObStep(obStep + 1);
  });

  onboardingModal?.addEventListener('click', (e) => {
    if (e.target === onboardingModal) closeOnboarding();
  });

  obForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const rawHandle = (obHandle?.value || '').trim();
    if (!rawHandle) {
      setObStep(1);
      if (obError) {
        obError.textContent = 'Enter your TikTok @handle first.';
        obError.classList.remove('hidden');
      }
      return;
    }
    const cleanHandle = rawHandle
      .replace(/^https?:\/\/(www\.)?tiktok\.com\/@?/i, '')
      .split(/[/?#]/)[0]
      .replace(/^@+/, '');

    const payload = {
      id: 'default',
      tiktok_handle: cleanHandle ? `@${cleanHandle}` : '',
      display_name: (obDisplayName?.value || '').trim(),
      follower_range: obFollowers?.value || '',
      niche: (obNiche?.value || '').trim(),
      about: (obAbout?.value || '').trim(),
      audience: (obAudience?.value || '').trim(),
      tone: obTone?.value || 'Punchy & direct',
      primary_goal: (obPrimaryGoal?.value || '').trim(),
      goal_target: (obGoalTarget?.value || '').trim(),
      post_frequency: obPostFreq?.value || '',
      bottleneck: (obBottleneck?.value || '').trim(),
    };

    if (obSaveBtn) {
      obSaveBtn.disabled = true;
      obSaveBtn.textContent = 'Saving...';
    }
    try {
      const resp = await fetch('/api/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await resp.json();
      if (!resp.ok) {
        if (obError) {
          obError.textContent = data.error || 'Could not save profile.';
          obError.classList.remove('hidden');
        }
        return;
      }
      creatorProfile = data.profile || payload;
      try {
        localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(creatorProfile));
        localStorage.removeItem(ONBOARD_SKIP_KEY);
      } catch {
        // ignore
      }
      updateProfileButton(creatorProfile);
      if (ttPublicHandle) ttPublicHandle.value = creatorProfile.tiktok_handle || '';
      if (scriptAudience && !scriptAudience.value && creatorProfile.audience) {
        scriptAudience.value = creatorProfile.audience;
      }
      closeOnboarding();
      showToast(
        data.storage === 'supabase'
          ? `Saved ${creatorProfile.tiktok_handle} to Supabase`
          : `Saved ${creatorProfile.tiktok_handle}`
      );
      // Auto-sync Analytics to match the onboarding account
      const wanted = normalizeHandle(creatorProfile.tiktok_handle);
      const current = normalizeHandle(tiktokAnalytics?.connection?.username);
      if (wanted && wanted !== current) {
        syncPublicHandle(creatorProfile.tiktok_handle);
      }
    } catch {
      creatorProfile = payload;
      try {
        localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(creatorProfile));
      } catch {
        // ignore
      }
      updateProfileButton(creatorProfile);
      closeOnboarding();
      showToast(`Saved ${creatorProfile.tiktok_handle} locally`);
    } finally {
      if (obSaveBtn) {
        obSaveBtn.disabled = false;
        obSaveBtn.textContent = 'Save & start';
      }
    }
  });

  // Also sync newly saved history items to /api/history when available
  saveSnapshotBtn.addEventListener('click', () => {
    if (!lastResult) return;
    const latest = history[0];
    if (!latest) return;
    fetch('/api/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...latest, profile_id: 'default', model: lastResult.model || apiModel }),
    }).catch(() => {});
  });

  function normalizeHandle(raw) {
    return String(raw || '')
      .trim()
      .replace(/^https?:\/\/(www\.)?tiktok\.com\/@?/i, '')
      .split(/[/?#]/)[0]
      .replace(/^@+/, '')
      .toLowerCase();
  }

  function renderTikTokAnalytics(data) {
    tiktokAnalytics = data && data.connected ? data : null;
    if (ttPublicHandle && creatorProfile?.tiktok_handle && !ttPublicHandle.value) {
      ttPublicHandle.value = creatorProfile.tiktok_handle;
    }
    if (ttOauthNote) {
      ttOauthNote.textContent = creatorProfile?.tiktok_handle
        ? `Using onboarding account ${creatorProfile.tiktok_handle} · edit in onboarding to switch.`
        : data?.supabase_configured
        ? 'No OAuth needed · public stats save straight to Supabase.'
        : 'No OAuth needed · enter your @handle on localhost:8080 to sync.';
    }

    if (!data || !data.connected || !data.connection) {
      ttDisconnectedCard?.classList.remove('hidden');
      ttConnectedWrap?.classList.add('hidden');
      return;
    }

    ttDisconnectedCard?.classList.add('hidden');
    ttConnectedWrap?.classList.remove('hidden');
    const c = data.connection;
    const s = data.summary || {};

    if (ttAvatar) {
      if (c.avatar_url) {
        ttAvatar.src = c.avatar_url;
        ttAvatar.classList.remove('hidden');
      } else {
        ttAvatar.classList.add('hidden');
      }
    }
    if (ttDisplayName) ttDisplayName.textContent = c.display_name || c.username || 'TikTok Creator';
    if (ttUsername) ttUsername.textContent = c.username ? `@${String(c.username).replace(/^@/, '')}` : 'Connected';
    if (ttBio) ttBio.textContent = c.bio_description || '';
    if (ttKpiFollowers) ttKpiFollowers.textContent = formatCompact(c.follower_count);
    if (ttKpiLikes) ttKpiLikes.textContent = formatCompact(c.likes_count);
    if (ttKpiVideos) ttKpiVideos.textContent = formatCompact(c.video_count);
    if (ttKpiAvgViews) ttKpiAvgViews.textContent = formatCompact(s.avg_views || 0);

    const videos = Array.isArray(data.videos) ? data.videos : [];
    if (ttVideoCount) ttVideoCount.textContent = `${videos.length} ${videos.length === 1 ? 'video' : 'videos'}`;
    if (ttVideosList) {
      if (videos.length === 0) {
        ttVideosList.innerHTML =
          '<div class="history-empty">No videos synced yet. Make sure the <code>video.list</code> scope is enabled in your TikTok Developer App, then click <strong>Sync now</strong>.</div>';
      } else {
        ttVideosList.innerHTML = videos
          .map((v, idx) => {
            const views = Number(v.view_count || 0);
            const likes = Number(v.like_count || 0);
            const comments = Number(v.comment_count || 0);
            const shares = Number(v.share_count || 0);
            const eng = views > 0 ? (((likes + comments + shares) / views) * 100).toFixed(1) : '0.0';
            const title = v.title || 'Untitled TikTok';
            return `
              <div class="tt-video-row">
                ${v.cover_image_url ? `<img class="tt-video-thumb" src="${escapeHtml(v.cover_image_url)}" alt="" />` : '<div class="tt-video-thumb"></div>'}
                <div>
                  <div class="tt-video-title">${escapeHtml(title)}</div>
                  <div class="tt-video-stats">
                    <span>${formatCompact(views)} views</span>
                    <span>${formatCompact(likes)} likes</span>
                    <span>${formatCompact(comments)} comments</span>
                    <span>${formatCompact(shares)} shares</span>
                    <span>${eng}% eng</span>
                  </div>
                </div>
                <button class="btn-secondary tt-analyze-btn" type="button" data-vid-idx="${idx}">Analyze hook →</button>
              </div>
            `;
          })
          .join('');
        ttVideosList.querySelectorAll('.tt-analyze-btn').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const v = videos[Number(btn.dataset.vidIdx)];
            if (!v) return;
            const origText = btn.textContent;
            btn.disabled = true;
            btn.textContent = 'Watching 0–5s...';
            let grabbedHook = v.title || '';
            let hookSource = 'caption';
            try {
              if (v.share_url) {
                const resp = await fetch(mediaApiUrl('/api/tiktok/extract-hook'), {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ url: v.share_url, caption: v.title || '', browser_cookies: getCookieBrowser() }),
                });
                if (resp.ok) {
                  const data = await resp.json();
                  if (data.hook) grabbedHook = data.hook;
                  if (data.source) hookSource = data.source;
                }
              }
            } catch {
              // fallback to caption if local server endpoint isn't reachable
            } finally {
              btn.disabled = false;
              btn.textContent = origText;
            }
            if (!grabbedHook) return;
            currentPlatform = 'tiktok';
            syncPlatformButtons();
            hookInput.value = grabbedHook;
            updateEditorStats();
            switchMode('hook');
            showToast(`Hook grabbed from ${hookSource}`);
            runAnalysis();
          });
        });
      }
    }
  }

  let autoSyncInFlight = false;
  async function loadTikTokAnalytics() {
    try {
      const resp = await fetch('/api/tiktok/analytics', { cache: 'no-store' });
      if (!resp.ok) return;
      const data = await resp.json();
      renderTikTokAnalytics(data);

      // Automatically sync Analytics to the onboarding TikTok @handle if empty or changed
      const wanted = normalizeHandle(creatorProfile?.tiktok_handle);
      const current = normalizeHandle(data?.connection?.username);
      if (wanted && wanted !== current && !autoSyncInFlight) {
        autoSyncInFlight = true;
        try {
          await syncPublicHandle(creatorProfile.tiktok_handle);
        } finally {
          autoSyncInFlight = false;
        }
      }
    } catch {
      // ignore offline
    }
  }

  const ttPublicHandle = document.getElementById('ttPublicHandle');
  const ttPublicSyncBtn = document.getElementById('ttPublicSyncBtn');

  async function syncPublicHandle(rawHandle) {
    const handle = String(rawHandle || '').trim();
    if (!handle) {
      if (ttStatusBanner) {
        ttStatusBanner.textContent = 'Enter your TikTok @handle first.';
        ttStatusBanner.classList.remove('hidden');
      }
      ttPublicHandle?.focus();
      return;
    }
    ttStatusBanner?.classList.add('hidden');
    if (ttPublicSyncBtn) {
      ttPublicSyncBtn.disabled = true;
      ttPublicSyncBtn.textContent = 'Syncing...';
    }
    if (ttSyncBtn) {
      ttSyncBtn.disabled = true;
      ttSyncBtn.textContent = 'Syncing...';
    }
    try {
      const resp = await fetch(mediaApiUrl('/api/tiktok/public'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ handle, browser_cookies: getCookieBrowser() }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        if (ttStatusBanner) {
          ttStatusBanner.textContent = data.error || 'Could not sync public TikTok stats.';
          ttStatusBanner.classList.remove('hidden');
        }
        return;
      }
      renderTikTokAnalytics(data);
      showToast(`Synced ${data.videos?.length || 0} public TikTok videos!`);
    } catch {
      if (ttStatusBanner) {
        ttStatusBanner.textContent = 'Public TikTok sync runs on your local server (http://localhost:8080).';
        ttStatusBanner.classList.remove('hidden');
      }
    } finally {
      if (ttPublicSyncBtn) {
        ttPublicSyncBtn.disabled = false;
        ttPublicSyncBtn.textContent = 'Sync stats →';
      }
      if (ttSyncBtn) {
        ttSyncBtn.disabled = false;
        ttSyncBtn.textContent = 'Sync now';
      }
    }
  }

  ttPublicSyncBtn?.addEventListener('click', () => syncPublicHandle(ttPublicHandle?.value || creatorProfile?.tiktok_handle || ''));

  ttSyncBtn?.addEventListener('click', () => {
    const handle = tiktokAnalytics?.connection?.username || creatorProfile?.tiktok_handle || ttPublicHandle?.value || '';
    syncPublicHandle(handle);
  });

  ttDisconnectBtn?.addEventListener('click', async () => {
    try {
      await fetch('/api/tiktok/analytics', { method: 'DELETE' });
      renderTikTokAnalytics({ oauth_configured: true, supabase_configured: true, connected: false, videos: [] });
      showToast('Disconnected TikTok account');
    } catch {
      showToast('Could not disconnect account');
    }
  });

  function handleTikTokQueryParams() {
    const params = new URLSearchParams(window.location.search);
    const ttState = params.get('tiktok');
    if (!ttState) return;
    if (ttState === 'connected') {
      switchMode('analytics');
      showToast('TikTok connected & synced!');
    } else if (ttState === 'error') {
      switchMode('analytics');
      const reason = params.get('reason') || 'Authorization failed';
      if (ttStatusBanner) {
        ttStatusBanner.textContent = `TikTok connection error: ${reason}`;
        ttStatusBanner.classList.remove('hidden');
      }
    }
    window.history.replaceState({}, '', window.location.pathname);
  }

  // Initial state
  updateEditorStats();
  renderHistory();
  checkApiStatus();
  loadServerHistory();
  handleTikTokQueryParams();
  loadProfile().then(() => loadTikTokAnalytics());
})();
