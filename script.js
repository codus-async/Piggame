'use strict';

// ---------- CONSTANTS ----------
const STORAGE_KEY = 'pig-game-v3';
const PREV_STORAGE_KEY = 'pig-game-v2';
const LEGACY_STATS_KEY = 'pig-stats';
const MODES = ['light', 'dark'];
const ACCENTS = ['rose', 'zinc', 'blue', 'emerald'];
const MAX_HISTORY = 30;

const PIP_LAYOUTS = {
  1: [[50, 50]],
  2: [
    [28, 28],
    [72, 72],
  ],
  3: [
    [28, 28],
    [50, 50],
    [72, 72],
  ],
  4: [
    [28, 28],
    [72, 28],
    [28, 72],
    [72, 72],
  ],
  5: [
    [28, 28],
    [72, 28],
    [50, 50],
    [28, 72],
    [72, 72],
  ],
  6: [
    [28, 24],
    [72, 24],
    [28, 50],
    [72, 50],
    [28, 76],
    [72, 76],
  ],
};

const prefersReducedMotion = () =>
  window.matchMedia &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- DOM ----------
const dom = {
  root: document.documentElement,
  confettiCanvas: document.getElementById('confetti-canvas'),

  btnNew: document.getElementById('btn-new'),
  targetLabel: document.getElementById('target-label'),
  activityBtn: document.getElementById('activity-btn'),
  muteBtn: document.getElementById('mute-btn'),
  settingsBtn: document.getElementById('settings-btn'),

  settingsPopover: document.getElementById('settings-popover'),
  modeButtons: document.querySelectorAll('[data-mode-choice]'),
  accentButtons: document.querySelectorAll('[data-accent-choice]'),
  winScoreSelect: document.getElementById('win-score'),
  twoDiceCheckbox: document.getElementById('two-dice'),
  doublesRow: document.getElementById('doubles-row'),
  doublesBonusCheckbox: document.getElementById('doubles-bonus'),
  vsAiCheckbox: document.getElementById('vs-ai'),
  aiDiffRow: document.getElementById('ai-diff-row'),
  aiDiffButtons: document.querySelectorAll('[data-diff]'),
  timerToggle: document.getElementById('timer-toggle'),
  timerDurRow: document.getElementById('timer-dur-row'),
  timerDurationSelect: document.getElementById('timer-duration'),

  playerEls: [
    document.getElementById('player-0'),
    document.getElementById('player-1'),
  ],
  progressPending: [
    document.getElementById('progress-pending-0'),
    document.getElementById('progress-pending-1'),
  ],
  progressBanked: [
    document.getElementById('progress-banked-0'),
    document.getElementById('progress-banked-1'),
  ],
  nameEls: [
    document.getElementById('name-0'),
    document.getElementById('name-1'),
  ],
  editNameBtns: [
    document.getElementById('edit-name-0'),
    document.getElementById('edit-name-1'),
  ],
  metaEls: [
    document.getElementById('meta-0'),
    document.getElementById('meta-1'),
  ],
  scoreEls: [
    document.getElementById('score-0'),
    document.getElementById('score-1'),
  ],
  currentBoxes: [
    document.getElementById('current-box-0'),
    document.getElementById('current-box-1'),
  ],
  currentEls: [
    document.getElementById('current-0'),
    document.getElementById('current-1'),
  ],

  timerDisplay: document.getElementById('timer-display'),
  timerText: document.getElementById('timer-text'),
  dieEls: [document.getElementById('die-1'), document.getElementById('die-2')],
  btnRoll: document.getElementById('btn-roll'),
  btnHold: document.getElementById('btn-hold'),
  btnUndo: document.getElementById('btn-undo'),

  toastContainer: document.getElementById('toast-container'),

  activityModal: document.getElementById('activity-modal'),
  closeActivityBtn: document.getElementById('close-activity-btn'),
  tabs: {
    history: document.getElementById('tab-history'),
    stats: document.getElementById('tab-stats'),
    rules: document.getElementById('tab-rules'),
  },
  panels: {
    history: document.getElementById('panel-history'),
    stats: document.getElementById('panel-stats'),
    rules: document.getElementById('panel-rules'),
  },
  historyList: document.getElementById('history-list'),
  clearHistoryBtn: document.getElementById('clear-history-btn'),
  statsGrid: document.getElementById('stats-grid'),
  resetStatsBtn: document.getElementById('reset-stats-btn'),

  confirmModal: document.getElementById('confirm-modal'),
  confirmCancel: document.getElementById('confirm-cancel'),
  confirmRestart: document.getElementById('confirm-restart'),

  victoryOverlay: document.getElementById('victory-overlay'),
  overlayTitle: document.getElementById('overlay-title'),
  overlaySub: document.getElementById('overlay-sub'),
  overlaySummary: document.getElementById('overlay-summary'),
  btnCloseVictory: document.getElementById('btn-close-victory'),
  btnPlayAgain: document.getElementById('btn-play-again'),
};

// ---------- FACTORIES ----------
function createPlayerStats() {
  return {
    wins: 0,
    streak: 0,
    bestStreak: 0,
    bestTurn: 0,
    totalRolls: 0,
    busts: 0,
    snakeEyes: 0,
  };
}

function createMatchStats() {
  return {
    turns: 1,
    rolls: 0,
    busts: 0,
    biggestTurn: 0,
    biggestTurnPlayer: 0,
  };
}

// ---------- STATE ----------
const state = {
  scores: [0, 0],
  currentScore: 0,
  activePlayer: 0,
  playing: true,
  winnerIndex: null,

  // Preferences
  mode: 'light',
  accent: 'rose',
  muted: false,
  winScore: 100,
  twoDice: false,
  doublesBonus: false,
  vsAi: false,
  aiDifficulty: 'medium',
  timerEnabled: false,
  timerDuration: 30,
  names: ['Player 1', 'Player 2'],

  // Dice & Undo snapshot
  lastDice: [],
  lastDiceBust: false,
  lastDiceDim: false,
  undoSnapshot: null,
  undoUsedThisTurn: false,

  // Timer & logs
  timeLeft: 30,
  activeTab: 'history',
  history: [],
  matchStats: createMatchStats(),
  stats: [createPlayerStats(), createPlayerStats()],
};

let isRolling = false;
let turnTimerId = null;
let aiTimeoutId = null;
let rollTimeoutId = null;
let confettiRafId = null;

// ---------- HELPERS ----------
function refreshIcons() {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function getDisplayName(index) {
  if (index === 1 && state.vsAi) return 'AI Bot';
  return state.names[index] || `Player ${index + 1}`;
}

function isAiTurn() {
  return state.vsAi && state.activePlayer === 1;
}

function isSettingsOpen() {
  return !dom.settingsPopover.classList.contains('hidden');
}

function isModalOpen() {
  return (
    !dom.activityModal.classList.contains('hidden') ||
    !dom.confirmModal.classList.contains('hidden') ||
    !dom.victoryOverlay.classList.contains('hidden')
  );
}

function isPaused() {
  return isSettingsOpen() || isModalOpen();
}

function clearTimers() {
  if (turnTimerId !== null) {
    clearInterval(turnTimerId);
    turnTimerId = null;
  }
  if (aiTimeoutId !== null) {
    clearTimeout(aiTimeoutId);
    aiTimeoutId = null;
  }
  if (rollTimeoutId !== null) {
    clearTimeout(rollTimeoutId);
    rollTimeoutId = null;
  }
  isRolling = false;
}

// ---------- AUDIO ----------
const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
let audioCtx = null;

function playTone(
  freq,
  duration = 0.09,
  type = 'sine',
  gainVal = 0.11,
  endFreq = null,
) {
  if (state.muted || !AudioContextCtor) return;
  try {
    if (!audioCtx) audioCtx = new AudioContextCtor();
    if (audioCtx.state === 'suspended') audioCtx.resume();

    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== null) {
      osc.frequency.exponentialRampToValueAtTime(
        Math.max(40, endFreq),
        now + duration,
      );
    }
    gain.gain.setValueAtTime(gainVal, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + duration);
  } catch {
    /* ignore audio errors */
  }
}

const sfx = {
  roll: () => {
    playTone(300, 0.05, 'triangle', 0.09);
    setTimeout(() => playTone(430, 0.05, 'triangle', 0.09), 50);
    setTimeout(() => playTone(520, 0.055, 'triangle', 0.08), 100);
  },
  hold: () => {
    playTone(523, 0.09, 'sine', 0.1);
    setTimeout(() => playTone(659, 0.14, 'sine', 0.1), 70);
  },
  double: () => {
    playTone(587, 0.09, 'triangle', 0.11);
    setTimeout(() => playTone(880, 0.16, 'triangle', 0.12), 75);
  },
  bust: () => playTone(230, 0.2, 'sawtooth', 0.09, 110),
  snakeEyes: () => {
    playTone(180, 0.18, 'sawtooth', 0.12, 90);
    setTimeout(() => playTone(120, 0.32, 'sawtooth', 0.12, 65), 140);
  },
  undo: () => playTone(380, 0.09, 'square', 0.06, 260),
  tick: () => playTone(760, 0.035, 'sine', 0.045),
  win: () => {
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
      setTimeout(
        () => playTone(freq, i === 3 ? 0.38 : 0.15, 'triangle', 0.11),
        i * 105,
      );
    });
  },
};

// ---------- PERSISTENCE ----------
function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* storage unavailable */
  }
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      if (p && Array.isArray(p.scores) && p.scores.length === 2) {
        Object.assign(state, {
          scores: p.scores.map(n => Math.max(0, Number(n) || 0)),
          currentScore: Math.max(0, Number(p.currentScore) || 0),
          activePlayer: p.activePlayer === 1 ? 1 : 0,
          playing: Boolean(p.playing),
          winnerIndex:
            p.winnerIndex === 0 || p.winnerIndex === 1 ? p.winnerIndex : null,
          mode: MODES.includes(p.mode) ? p.mode : 'light',
          accent: ACCENTS.includes(p.accent) ? p.accent : 'rose',
          muted: Boolean(p.muted),
          winScore: [50, 100, 150, 200].includes(Number(p.winScore))
            ? Number(p.winScore)
            : 100,
          twoDice: Boolean(p.twoDice),
          doublesBonus: Boolean(p.doublesBonus),
          vsAi: Boolean(p.vsAi),
          aiDifficulty: ['easy', 'medium', 'hard'].includes(p.aiDifficulty)
            ? p.aiDifficulty
            : 'medium',
          timerEnabled: Boolean(p.timerEnabled),
          timerDuration: [15, 30, 45, 60].includes(Number(p.timerDuration))
            ? Number(p.timerDuration)
            : 30,
          names:
            Array.isArray(p.names) && p.names.length === 2
              ? [
                  String(p.names[0]).slice(0, 16) || 'Player 1',
                  String(p.names[1]).slice(0, 16) || 'Player 2',
                ]
              : ['Player 1', 'Player 2'],
          lastDice: Array.isArray(p.lastDice)
            ? p.lastDice.filter(d => d >= 1 && d <= 6)
            : [],
          lastDiceBust: Boolean(p.lastDiceBust),
          lastDiceDim: Boolean(p.lastDiceDim),
          undoSnapshot:
            p.undoSnapshot && typeof p.undoSnapshot === 'object'
              ? p.undoSnapshot
              : null,
          undoUsedThisTurn: Boolean(p.undoUsedThisTurn),
          timeLeft: Math.max(1, Number(p.timeLeft) || 30),
          activeTab: ['history', 'stats', 'rules'].includes(p.activeTab)
            ? p.activeTab
            : 'history',
          history: Array.isArray(p.history)
            ? p.history.slice(0, MAX_HISTORY)
            : [],
          matchStats: p.matchStats
            ? { ...createMatchStats(), ...p.matchStats }
            : createMatchStats(),
          stats:
            Array.isArray(p.stats) && p.stats.length === 2
              ? [
                  { ...createPlayerStats(), ...p.stats[0] },
                  { ...createPlayerStats(), ...p.stats[1] },
                ]
              : [createPlayerStats(), createPlayerStats()],
        });
        return true;
      }
    }

    // Migrate from v2 if present
    const prevRaw = localStorage.getItem(PREV_STORAGE_KEY);
    if (prevRaw) {
      const prev = JSON.parse(prevRaw);
      if (prev && Array.isArray(prev.stats) && prev.stats.length === 2) {
        state.stats = [
          { ...createPlayerStats(), ...prev.stats[0] },
          { ...createPlayerStats(), ...prev.stats[1] },
        ];
      }
      if (prev && Array.isArray(prev.names) && prev.names.length === 2) {
        state.names = [
          String(prev.names[0]).slice(0, 16) || 'Player 1',
          String(prev.names[1]).slice(0, 16) || 'Player 2',
        ];
      }
      if (prev && typeof prev.muted === 'boolean') state.muted = prev.muted;
    } else {
      // Migrate from original v1 stats
      const legacy = localStorage.getItem(LEGACY_STATS_KEY);
      if (legacy) {
        const l = JSON.parse(legacy);
        if (l && typeof l.p0 === 'number') state.stats[0].wins = l.p0;
        if (l && typeof l.p1 === 'number') state.stats[1].wins = l.p1;
      }
    }
  } catch {
    /* ignore corrupted storage */
  }
  return false;
}

// ---------- SVG DICE ----------
function createDieSvg(value, { isBust = false, isPlaceholder = false } = {}) {
  const safeVal = Math.min(6, Math.max(1, Number(value) || 5));
  const cls = isBust ? 'die-svg--bust' : '';
  if (isPlaceholder) {
    return `
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <rect class="die-rect" x="4" y="4" width="92" height="92" rx="16" />
        <circle class="die-pip" cx="50" cy="50" r="7" opacity="0.22" />
      </svg>
    `;
  }
  const pips = PIP_LAYOUTS[safeVal]
    .map(([cx, cy]) => {
      const pipCls = safeVal === 1 ? 'die-pip die-pip--one' : 'die-pip';
      const r = safeVal === 1 ? 11 : 8.8;
      return `<circle class="${pipCls}" cx="${cx}" cy="${cy}" r="${r}" />`;
    })
    .join('');

  return `
    <svg class="${cls}" viewBox="0 0 100 100" role="img" aria-label="Die showing ${safeVal}">
      <rect class="die-rect" x="4" y="4" width="92" height="92" rx="16" />
      ${pips}
    </svg>
  `;
}

function renderDice({ animateRoll = false, animateBust = false } = {}) {
  const count = state.twoDice ? 2 : 1;
  const hasRealDice = state.lastDice.length > 0;

  dom.dieEls.forEach((slot, i) => {
    slot.classList.remove(
      'die-slot--roll',
      'die-slot--bust',
      'die-slot--dim',
      'die-slot--placeholder',
    );
    if (i < count) {
      slot.classList.remove('hidden');
      if (hasRealDice && i < state.lastDice.length) {
        const val = state.lastDice[i];
        slot.innerHTML = createDieSvg(val, {
          isBust: state.lastDiceBust && val === 1,
        });
        if (state.lastDiceDim) slot.classList.add('die-slot--dim');
        if (animateRoll || animateBust) {
          void slot.offsetWidth;
          slot.classList.add(animateBust ? 'die-slot--bust' : 'die-slot--roll');
        }
      } else {
        slot.classList.add('die-slot--placeholder');
        slot.innerHTML = createDieSvg(5, { isPlaceholder: true });
      }
    } else {
      slot.classList.add('hidden');
      slot.innerHTML = '';
    }
  });
}

// ---------- UI FEEDBACK ----------
function showToast(
  message,
  { variant = 'default', icon = 'info', duration = 2000 } = {},
) {
  const el = document.createElement('div');
  el.className = `toast ${variant !== 'default' ? `toast--${variant}` : ''}`;
  el.innerHTML = `<i data-lucide="${icon}"></i><span>${escapeHtml(message)}</span>`;
  dom.toastContainer.appendChild(el);
  refreshIcons();

  while (dom.toastContainer.children.length > 2) {
    dom.toastContainer.firstElementChild.remove();
  }

  setTimeout(() => {
    el.classList.add('toast--out');
    setTimeout(() => el.remove(), 180);
  }, duration);
}

function addHistory(text, type = 'roll') {
  state.history.unshift({ text, type });
  if (state.history.length > MAX_HISTORY) state.history.pop();
  renderHistory();
}

function renderHistory() {
  if (state.history.length === 0) {
    dom.historyList.innerHTML =
      '<li class="history-empty">No rolls yet. Start playing to log turns.</li>';
    return;
  }
  dom.historyList.innerHTML = state.history
    .map(
      item =>
        `<li class="history-item history-item--${item.type}">${escapeHtml(item.text)}</li>`,
    )
    .join('');
}

function renderStats() {
  dom.statsGrid.innerHTML = [0, 1]
    .map(i => {
      const s = state.stats[i];
      return `
        <div class="stats-card">
          <h3>${escapeHtml(getDisplayName(i))}</h3>
          <dl>
            <dt>Wins</dt><dd>${s.wins}</dd>
            <dt>Current streak</dt><dd>${s.streak}</dd>
            <dt>Best streak</dt><dd>${s.bestStreak}</dd>
            <dt>Best turn</dt><dd>${s.bestTurn}</dd>
            <dt>Total rolls</dt><dd>${s.totalRolls}</dd>
            <dt>Busts</dt><dd>${s.busts}</dd>
            <dt>Snake eyes</dt><dd>${s.snakeEyes}</dd>
          </dl>
        </div>
      `;
    })
    .join('');
}

function renderMuteIcon() {
  dom.muteBtn.innerHTML = `<i data-lucide="${state.muted ? 'volume-x' : 'volume-2'}"></i>`;
  dom.muteBtn.setAttribute('aria-pressed', String(state.muted));
  dom.muteBtn.title = state.muted ? 'Unmute audio (M)' : 'Mute audio (M)';
  refreshIcons();
}

function renderTimer() {
  const show = state.timerEnabled && state.playing && !isAiTurn();
  dom.timerDisplay.classList.toggle('is-hidden', !show);
  dom.timerText.textContent = `${state.timeLeft}s`;
  const warnAt = Math.min(8, Math.ceil(state.timerDuration / 3));
  dom.timerDisplay.classList.toggle(
    'timer-readout--warn',
    state.timeLeft <= warnAt,
  );
}

function setActivityTab(tabName) {
  state.activeTab = tabName;
  Object.keys(dom.tabs).forEach(key => {
    const active = key === tabName;
    dom.tabs[key].classList.toggle('is-active', active);
    dom.tabs[key].setAttribute('aria-selected', String(active));
    dom.panels[key].classList.toggle('hidden', !active);
  });
  if (tabName === 'stats') renderStats();
  saveState();
}

function render() {
  dom.root.setAttribute('data-mode', state.mode);
  dom.root.setAttribute('data-accent', state.accent);

  // Header caption
  const ruleBits = [`First to ${state.winScore}`];
  if (state.twoDice)
    ruleBits.push(state.doublesBonus ? '2 dice · ×2' : '2 dice');
  dom.targetLabel.textContent = ruleBits.join(' · ');

  // Settings popover controls
  dom.modeButtons.forEach(btn => {
    btn.classList.toggle('is-active', btn.dataset.modeChoice === state.mode);
  });
  dom.accentButtons.forEach(btn => {
    btn.classList.toggle(
      'is-active',
      btn.dataset.accentChoice === state.accent,
    );
  });
  dom.winScoreSelect.value = String(state.winScore);
  dom.twoDiceCheckbox.checked = state.twoDice;
  dom.doublesBonusCheckbox.checked = state.doublesBonus;
  dom.doublesBonusCheckbox.disabled = !state.twoDice;
  dom.doublesRow.classList.toggle('popover__row--disabled', !state.twoDice);
  dom.vsAiCheckbox.checked = state.vsAi;
  dom.aiDiffRow.classList.toggle('hidden', !state.vsAi);
  dom.aiDiffButtons.forEach(btn => {
    btn.classList.toggle('is-active', btn.dataset.diff === state.aiDifficulty);
  });
  dom.timerToggle.checked = state.timerEnabled;
  dom.timerDurRow.classList.toggle('hidden', !state.timerEnabled);
  dom.timerDurationSelect.value = String(state.timerDuration);

  // Player panels
  [0, 1].forEach(i => {
    const wins = state.stats[i].wins;
    const streak = state.stats[i].streak;
    const metaParts = [];
    if (i === 1 && state.vsAi) {
      const diffLabel =
        state.aiDifficulty.charAt(0).toUpperCase() +
        state.aiDifficulty.slice(1);
      metaParts.push(
        isAiTurn() && state.playing
          ? `AI (${diffLabel}) · thinking…`
          : `AI (${diffLabel})`,
      );
    }
    metaParts.push(`${wins} ${wins === 1 ? 'win' : 'wins'}`);
    if (streak >= 2) metaParts.push(`${streak} streak`);

    dom.nameEls[i].textContent = getDisplayName(i);
    dom.editNameBtns[i].classList.toggle('hidden', i === 1 && state.vsAi);
    dom.metaEls[i].textContent = metaParts.join(' · ');

    dom.scoreEls[i].textContent = state.scores[i];
    dom.currentEls[i].textContent =
      state.playing && state.activePlayer === i ? state.currentScore : 0;

    const bankedPct = Math.min(100, (state.scores[i] / state.winScore) * 100);
    const pendingVal =
      state.playing && state.activePlayer === i
        ? state.scores[i] + state.currentScore
        : state.scores[i];
    const pendingPct = Math.min(100, (pendingVal / state.winScore) * 100);
    dom.progressBanked[i].style.width = `${bankedPct}%`;
    dom.progressPending[i].style.width = `${pendingPct}%`;

    dom.playerEls[i].classList.toggle(
      'player--active',
      state.playing && state.activePlayer === i,
    );
    dom.playerEls[i].classList.toggle(
      'player--winner',
      !state.playing && state.winnerIndex === i,
    );
  });

  dom.playerEls[1].classList.toggle(
    'player--ai-thinking',
    state.playing && isAiTurn() && !isRolling,
  );

  // Floating controls
  const locked = !state.playing || isAiTurn() || isRolling;
  dom.btnRoll.disabled = locked;
  dom.btnHold.disabled = locked || state.currentScore === 0;

  const undoAvailable =
    state.playing &&
    !isAiTurn() &&
    !isRolling &&
    state.undoSnapshot !== null &&
    !state.undoUsedThisTurn &&
    state.currentScore > 0;
  dom.btnUndo.disabled = !undoAvailable;
  dom.btnUndo.classList.toggle('is-hidden', !undoAvailable);

  renderTimer();
  renderHistory();
}

// ---------- TIMER & FLOW ----------
function stopTurnTimer() {
  if (turnTimerId !== null) {
    clearInterval(turnTimerId);
    turnTimerId = null;
  }
}

function startTurnTimer(reset = true) {
  stopTurnTimer();
  if (!state.timerEnabled || !state.playing || isAiTurn()) {
    renderTimer();
    return;
  }
  if (reset) state.timeLeft = state.timerDuration;
  renderTimer();

  turnTimerId = setInterval(() => {
    if (!state.playing || isAiTurn() || isPaused() || isRolling) return;
    state.timeLeft -= 1;
    if (state.timeLeft <= 5 && state.timeLeft > 0) sfx.tick();
    renderTimer();
    saveState();

    if (state.timeLeft <= 0) {
      stopTurnTimer();
      if (state.currentScore > 0) {
        showToast(`Time's up — held +${state.currentScore}`, { icon: 'timer' });
        performHold({ fromTimer: true });
      } else {
        showToast("Time's up — turn skipped", {
          variant: 'danger',
          icon: 'timer',
        });
        addHistory(
          `${getDisplayName(state.activePlayer)} timed out (skipped).`,
          'bust',
        );
        switchPlayer();
      }
    }
  }, 1000);
}

function pauseFlow() {
  stopTurnTimer();
  if (aiTimeoutId !== null) {
    clearTimeout(aiTimeoutId);
    aiTimeoutId = null;
  }
}

function resumeFlow() {
  if (isPaused() || !state.playing) return;
  if (isAiTurn()) {
    scheduleAiTurn(550);
  } else {
    startTurnTimer(false);
  }
}

// ---------- CORE GAME LOGIC ----------
function resetGame() {
  clearTimers();
  stopConfetti();

  state.scores = [0, 0];
  state.currentScore = 0;
  state.activePlayer = 0;
  state.playing = true;
  state.winnerIndex = null;
  state.lastDice = [];
  state.lastDiceBust = false;
  state.lastDiceDim = false;
  state.undoSnapshot = null;
  state.undoUsedThisTurn = false;
  state.timeLeft = state.timerDuration;
  state.history = [];
  state.matchStats = createMatchStats();

  dom.victoryOverlay.classList.add('hidden');
  renderDice();
  render();
  startTurnTimer(true);
  saveState();
}

function switchPlayer() {
  if (aiTimeoutId !== null) {
    clearTimeout(aiTimeoutId);
    aiTimeoutId = null;
  }
  state.currentScore = 0;
  state.undoSnapshot = null;
  state.undoUsedThisTurn = false;
  state.activePlayer = state.activePlayer === 0 ? 1 : 0;
  state.matchStats.turns += 1;

  render();
  startTurnTimer(true);
  saveState();

  if (state.playing && isAiTurn()) {
    scheduleAiTurn(700);
  }
}

function performRoll({ fromAi = false } = {}) {
  if (!state.playing || isRolling || isPaused()) return;
  if (isAiTurn() && !fromAi) return;

  isRolling = true;
  render();

  const count = state.twoDice ? 2 : 1;
  const finalDice = Array.from(
    { length: count },
    () => Math.trunc(Math.random() * 6) + 1,
  );
  const prevDice = [...state.lastDice];
  const prevBust = state.lastDiceBust;
  const prevDim = state.lastDiceDim;
  const prevScore = state.currentScore;
  const animDelay = prefersReducedMotion() ? 0 : 250;

  if (!prefersReducedMotion()) {
    state.lastDice = Array.from(
      { length: count },
      () => Math.trunc(Math.random() * 6) + 1,
    );
    state.lastDiceBust = false;
    state.lastDiceDim = false;
    renderDice({ animateRoll: true });
    sfx.roll();
  }

  rollTimeoutId = setTimeout(() => {
    rollTimeoutId = null;
    isRolling = false;
    if (!state.playing) return;

    const p = state.activePlayer;
    const name = getDisplayName(p);
    const hasOne = finalDice.includes(1);
    const isSnakeEyes = state.twoDice && finalDice.every(d => d === 1);
    const isDoubles =
      state.twoDice && finalDice[0] === finalDice[1] && !isSnakeEyes;

    state.lastDice = finalDice;
    state.lastDiceBust = hasOne;
    state.lastDiceDim = false;
    state.stats[p].totalRolls += 1;
    state.matchStats.rolls += 1;

    if (isSnakeEyes) {
      state.scores[p] = 0;
      state.stats[p].busts += 1;
      state.stats[p].snakeEyes += 1;
      state.matchStats.busts += 1;
      renderDice({ animateBust: true });
      sfx.snakeEyes();
      showToast(`Snake eyes — ${name}'s bank reset`, {
        variant: 'danger',
        icon: 'flame',
        duration: 2500,
      });
      addHistory(`${name} rolled 1 & 1 (snake eyes) — bank reset`, 'bust');
      switchPlayer();
      return;
    }

    if (hasOne) {
      state.stats[p].busts += 1;
      state.matchStats.busts += 1;
      renderDice({ animateBust: true });
      sfx.bust();
      const label = finalDice.join(' & ');
      showToast(`${name} rolled ${label} — bust`, {
        variant: 'danger',
        icon: 'rotate-ccw',
      });
      addHistory(
        `${name} rolled ${label} — bust (lost ${state.currentScore})`,
        'bust',
      );
      switchPlayer();
      return;
    }

    const baseSum = finalDice.reduce((acc, v) => acc + v, 0);
    const gained = isDoubles && state.doublesBonus ? baseSum * 2 : baseSum;

    state.undoSnapshot = {
      currentScore: prevScore,
      lastDice: prevDice,
      lastDiceBust: prevBust,
      lastDiceDim: prevDim,
      delta: gained,
    };
    state.currentScore += gained;

    renderDice();

    dom.currentBoxes[p].classList.remove('current--bump');
    void dom.currentBoxes[p].offsetWidth;
    dom.currentBoxes[p].classList.add('current--bump');

    if (isDoubles) {
      sfx.double();
      const note = state.doublesBonus
        ? `doubles ×2 (+${gained})`
        : `doubles (+${gained})`;
      showToast(`${name}: ${note}`, { variant: 'accent', icon: 'zap' });
      addHistory(`${name} rolled ${finalDice.join(' & ')} — ${note}`, 'hold');
    } else {
      if (prefersReducedMotion()) sfx.roll();
      addHistory(
        `${name} rolled ${finalDice.join(' & ')} (+${gained})`,
        'roll',
      );
    }

    render();
    saveState();

    if (state.playing && isAiTurn()) {
      scheduleAiTurn(650);
    }
  }, animDelay);
}

function performHold({ fromAi = false, fromTimer = false } = {}) {
  if (!state.playing || isRolling) return;
  if (isAiTurn() && !fromAi) return;
  if (!fromTimer && isPaused()) return;
  if (state.currentScore === 0) return;

  const p = state.activePlayer;
  const banked = state.currentScore;
  const name = getDisplayName(p);

  state.scores[p] += banked;
  if (banked > state.stats[p].bestTurn) state.stats[p].bestTurn = banked;
  if (banked > state.matchStats.biggestTurn) {
    state.matchStats.biggestTurn = banked;
    state.matchStats.biggestTurnPlayer = p;
  }

  sfx.hold();
  addHistory(`${name} held +${banked} (total ${state.scores[p]})`, 'hold');
  if (!fromTimer) {
    showToast(`${name} held +${banked}`, {
      variant: 'accent',
      icon: 'piggy-bank',
      duration: 1400,
    });
  }

  if (state.scores[p] >= state.winScore) {
    state.lastDiceDim = false;
    finishGame(p);
  } else {
    state.lastDiceDim = true;
    renderDice();
    switchPlayer();
  }
}

function performUndo() {
  if (
    !state.playing ||
    isAiTurn() ||
    isRolling ||
    !state.undoSnapshot ||
    state.undoUsedThisTurn ||
    state.currentScore === 0
  ) {
    return;
  }

  const p = state.activePlayer;
  const snap = state.undoSnapshot;
  state.currentScore = snap.currentScore;
  state.lastDice = [...snap.lastDice];
  state.lastDiceBust = snap.lastDiceBust;
  state.lastDiceDim = snap.lastDiceDim;
  state.undoSnapshot = null;
  state.undoUsedThisTurn = true;
  state.stats[p].totalRolls = Math.max(0, state.stats[p].totalRolls - 1);
  state.matchStats.rolls = Math.max(0, state.matchStats.rolls - 1);

  sfx.undo();
  showToast(`Undid last roll (−${snap.delta})`, {
    icon: 'undo-2',
    duration: 1400,
  });
  addHistory(`${getDisplayName(p)} undid last roll (−${snap.delta})`, 'roll');

  renderDice();
  render();
  saveState();
}

function finishGame(winnerIdx) {
  clearTimers();
  state.playing = false;
  state.winnerIndex = winnerIdx;
  state.currentScore = 0;
  state.undoSnapshot = null;

  const loserIdx = winnerIdx === 0 ? 1 : 0;
  state.stats[winnerIdx].wins += 1;
  state.stats[winnerIdx].streak += 1;
  if (state.stats[winnerIdx].streak > state.stats[winnerIdx].bestStreak) {
    state.stats[winnerIdx].bestStreak = state.stats[winnerIdx].streak;
  }
  state.stats[loserIdx].streak = 0;

  dom.overlayTitle.textContent = `${getDisplayName(winnerIdx)} wins`;
  dom.overlaySub.textContent = `Final score: ${state.scores[0]} – ${state.scores[1]}`;

  const bestHolder = getDisplayName(state.matchStats.biggestTurnPlayer);
  dom.overlaySummary.innerHTML = `
    <div class="summary-tile"><span>Turns</span><strong>${state.matchStats.turns}</strong></div>
    <div class="summary-tile"><span>Rolls</span><strong>${state.matchStats.rolls}</strong></div>
    <div class="summary-tile"><span>Best turn</span><strong>+${state.matchStats.biggestTurn} (${escapeHtml(bestHolder)})</strong></div>
    <div class="summary-tile"><span>Busts</span><strong>${state.matchStats.busts}</strong></div>
  `;

  dom.victoryOverlay.classList.remove('hidden');
  sfx.win();
  launchConfetti();
  render();
  saveState();
}

// ---------- AI STRATEGY ----------
function scheduleAiTurn(delay = 650) {
  if (aiTimeoutId !== null) clearTimeout(aiTimeoutId);
  if (!state.playing || !isAiTurn() || isPaused()) return;
  aiTimeoutId = setTimeout(() => {
    aiTimeoutId = null;
    if (!state.playing || !isAiTurn() || isPaused()) return;
    aiDecide();
  }, delay);
}

function aiDecide() {
  const aiScore = state.scores[1];
  const oppScore = state.scores[0];
  const turn = state.currentScore;
  const remaining = state.winScore - aiScore;

  if (turn === 0) {
    performRoll({ fromAi: true });
    return;
  }
  if (aiScore + turn >= state.winScore) {
    performHold({ fromAi: true });
    return;
  }

  let holdTarget = 20;
  if (state.aiDifficulty === 'easy') {
    holdTarget = 11 + ((aiScore + state.matchStats.turns * 3) % 6);
  } else if (state.aiDifficulty === 'medium') {
    holdTarget = state.twoDice ? (state.doublesBonus ? 22 : 18) : 20;
    if (remaining < holdTarget) holdTarget = remaining;
  } else {
    if (state.twoDice) {
      const evBase = state.doublesBonus ? 240 : 200;
      holdTarget = Math.max(11, Math.round((evBase - aiScore) / 11));
    } else {
      holdTarget = 20;
    }
    const oppRemaining = state.winScore - oppScore;
    if (oppRemaining <= 20) {
      holdTarget = Math.max(
        holdTarget,
        remaining <= 28 ? remaining : holdTarget + 7,
      );
    } else if (aiScore - oppScore >= 25) {
      holdTarget = Math.max(10, holdTarget - 4);
    }
  }

  if (turn >= holdTarget) {
    performHold({ fromAi: true });
  } else {
    performRoll({ fromAi: true });
  }
}

// ---------- INLINE NAME EDIT ----------
function startNameEdit(index) {
  if (index === 1 && state.vsAi) return;
  const h2 = dom.nameEls[index];
  if (h2.querySelector('input')) return;

  const current = state.names[index];
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'name-input';
  input.maxLength = 16;
  input.value = current;
  input.setAttribute('aria-label', `Rename Player ${index + 1}`);

  h2.textContent = '';
  h2.appendChild(input);
  input.focus();
  input.select();

  const commit = () => {
    const clean = input.value.trim().slice(0, 16);
    state.names[index] = clean || `Player ${index + 1}`;
    render();
    saveState();
  };

  input.addEventListener('blur', commit, { once: true });
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') input.blur();
    if (e.key === 'Escape') {
      input.value = current;
      input.blur();
    }
  });
}

// ---------- CONFETTI ----------
function stopConfetti() {
  if (confettiRafId !== null) {
    cancelAnimationFrame(confettiRafId);
    confettiRafId = null;
  }
  const canvas = dom.confettiCanvas;
  canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
}

function launchConfetti() {
  if (prefersReducedMotion()) return;
  stopConfetti();

  const canvas = dom.confettiCanvas;
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const width = window.innerWidth;
  const height = window.innerHeight;
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const colors = [
    '#e11d48',
    '#2563eb',
    '#059669',
    '#f59e0b',
    '#71717a',
    '#18181b',
  ];
  const particles = Array.from({ length: 100 }, () => ({
    x: Math.random() * width,
    y: -20 - Math.random() * height * 0.35,
    w: 6 + Math.random() * 5,
    h: 4 + Math.random() * 4,
    vx: -1.8 + Math.random() * 3.6,
    vy: 2.5 + Math.random() * 3.5,
    rot: Math.random() * Math.PI * 2,
    vr: -0.12 + Math.random() * 0.24,
    color: colors[Math.floor(Math.random() * colors.length)],
    life: 150 + Math.random() * 70,
  }));

  function frame() {
    ctx.clearRect(0, 0, width, height);
    let alive = 0;
    for (const p of particles) {
      if (p.life <= 0) continue;
      alive += 1;
      p.life -= 1;
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vr;
      p.vy += 0.04;

      ctx.save();
      ctx.globalAlpha = Math.min(1, p.life / 40);
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    }
    if (alive > 0) {
      confettiRafId = requestAnimationFrame(frame);
    } else {
      confettiRafId = null;
      ctx.clearRect(0, 0, width, height);
    }
  }
  confettiRafId = requestAnimationFrame(frame);
}

// ---------- POPOVER & MODAL CONTROLS ----------
function toggleSettings(force) {
  const open =
    typeof force === 'boolean'
      ? force
      : dom.settingsPopover.classList.contains('hidden');
  dom.settingsPopover.classList.toggle('hidden', !open);
  dom.settingsBtn.setAttribute('aria-expanded', String(open));
  if (open) pauseFlow();
  else resumeFlow();
}

function openModal(el) {
  toggleSettings(false);
  el.classList.remove('hidden');
  pauseFlow();
}

function closeModal(el) {
  el.classList.add('hidden');
  resumeFlow();
}

// ---------- EVENTS ----------
dom.btnRoll.addEventListener('click', () => performRoll());
dom.btnHold.addEventListener('click', () => performHold());
dom.btnUndo.addEventListener('click', performUndo);

dom.btnNew.addEventListener('click', () => {
  const hasProgress =
    state.playing &&
    (state.scores[0] > 0 || state.scores[1] > 0 || state.currentScore > 0);
  if (hasProgress) openModal(dom.confirmModal);
  else resetGame();
});

dom.confirmCancel.addEventListener('click', () => closeModal(dom.confirmModal));
dom.confirmRestart.addEventListener('click', () => {
  dom.confirmModal.classList.add('hidden');
  resetGame();
});

dom.btnPlayAgain.addEventListener('click', () => resetGame());
dom.btnCloseVictory.addEventListener('click', () => {
  dom.victoryOverlay.classList.add('hidden');
  stopConfetti();
});

// Settings popover
dom.settingsBtn.addEventListener('click', e => {
  e.stopPropagation();
  toggleSettings();
});

document.addEventListener('click', e => {
  if (
    isSettingsOpen() &&
    !dom.settingsPopover.contains(e.target) &&
    !dom.settingsBtn.contains(e.target)
  ) {
    toggleSettings(false);
  }
});

dom.modeButtons.forEach(btn => {
  btn.addEventListener('click', () => {
    state.mode = btn.dataset.modeChoice;
    render();
    saveState();
  });
});

dom.accentButtons.forEach(btn => {
  btn.addEventListener('click', () => {
    state.accent = btn.dataset.accentChoice;
    render();
    saveState();
  });
});

dom.winScoreSelect.addEventListener('change', () => {
  state.winScore = Number(dom.winScoreSelect.value);
  render();
  saveState();
});

dom.twoDiceCheckbox.addEventListener('change', () => {
  state.twoDice = dom.twoDiceCheckbox.checked;
  if (!state.twoDice && state.lastDice.length > 1) {
    state.lastDice = [state.lastDice[0]];
  }
  renderDice();
  render();
  saveState();
});

dom.doublesBonusCheckbox.addEventListener('change', () => {
  state.doublesBonus = dom.doublesBonusCheckbox.checked;
  render();
  saveState();
});

dom.vsAiCheckbox.addEventListener('change', () => {
  state.vsAi = dom.vsAiCheckbox.checked;
  if (aiTimeoutId !== null) {
    clearTimeout(aiTimeoutId);
    aiTimeoutId = null;
  }
  render();
  saveState();
});

dom.aiDiffButtons.forEach(btn => {
  btn.addEventListener('click', () => {
    state.aiDifficulty = btn.dataset.diff;
    render();
    saveState();
  });
});

dom.timerToggle.addEventListener('change', () => {
  state.timerEnabled = dom.timerToggle.checked;
  state.timeLeft = state.timerDuration;
  renderTimer();
  render();
  saveState();
});

dom.timerDurationSelect.addEventListener('change', () => {
  state.timerDuration = Number(dom.timerDurationSelect.value);
  state.timeLeft = state.timerDuration;
  renderTimer();
  saveState();
});

// Mute
dom.muteBtn.addEventListener('click', () => {
  state.muted = !state.muted;
  renderMuteIcon();
  saveState();
});

// Activity dialog & tabs
dom.activityBtn.addEventListener('click', () => {
  setActivityTab(state.activeTab);
  openModal(dom.activityModal);
});

dom.closeActivityBtn.addEventListener('click', () =>
  closeModal(dom.activityModal),
);

Object.entries(dom.tabs).forEach(([key, btn]) => {
  btn.addEventListener('click', () => setActivityTab(key));
});

dom.clearHistoryBtn.addEventListener('click', () => {
  state.history = [];
  renderHistory();
  saveState();
});

dom.resetStatsBtn.addEventListener('click', () => {
  state.stats = [createPlayerStats(), createPlayerStats()];
  renderStats();
  render();
  saveState();
  showToast('Lifetime stats reset', { icon: 'trash-2' });
});

// Close dialogs on backdrop click
[dom.activityModal, dom.confirmModal].forEach(modal => {
  modal.addEventListener('click', e => {
    if (e.target === modal) closeModal(modal);
  });
});

// Inline name editing
[0, 1].forEach(i => {
  dom.nameEls[i].addEventListener('click', () => startNameEdit(i));
  dom.editNameBtns[i].addEventListener('click', () => startNameEdit(i));
});

// Keyboard shortcuts
document.addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const tag = e.target.tagName;
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;

  const key = e.key.toLowerCase();

  if (key === 'escape') {
    if (isSettingsOpen()) toggleSettings(false);
    else if (!dom.confirmModal.classList.contains('hidden'))
      closeModal(dom.confirmModal);
    else if (!dom.activityModal.classList.contains('hidden'))
      closeModal(dom.activityModal);
    else if (!dom.victoryOverlay.classList.contains('hidden')) {
      dom.victoryOverlay.classList.add('hidden');
      stopConfetti();
    }
    return;
  }

  if (key === 'm') {
    state.muted = !state.muted;
    renderMuteIcon();
    saveState();
    return;
  }

  if (key === 's' && !isModalOpen()) {
    e.preventDefault();
    toggleSettings();
    return;
  }

  if (!dom.victoryOverlay.classList.contains('hidden')) {
    if (key === 'enter' || key === 'n') {
      if (tag === 'BUTTON' && key === 'enter') return;
      e.preventDefault();
      resetGame();
    }
    return;
  }

  if (isPaused()) return;

  // Let focused buttons handle native Enter/Space activation
  if (tag === 'BUTTON' && (key === ' ' || key === 'enter')) return;

  if (key === 'r' || key === ' ') {
    e.preventDefault();
    performRoll();
  } else if (key === 'h' || key === 'enter') {
    e.preventDefault();
    performHold();
  } else if (key === 'u') {
    e.preventDefault();
    performUndo();
  } else if (key === 'n') {
    e.preventDefault();
    dom.btnNew.click();
  }
});

// ---------- BOOT ----------
const restored = loadState();
refreshIcons();
renderMuteIcon();
setActivityTab(state.activeTab);

if (restored && state.playing) {
  renderDice();
  render();
  if (isAiTurn()) {
    scheduleAiTurn(750);
  } else if (state.timerEnabled) {
    startTurnTimer(false);
  }
} else {
  resetGame();
}
