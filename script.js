'use strict';

// ---------- DOM ----------
const playerEls = [document.querySelector('.player--0'), document.querySelector('.player--1')];
const scoreEls = [document.getElementById('score--0'), document.getElementById('score--1')];
const currentEls = [document.getElementById('current--0'), document.getElementById('current--1')];
const statsEls = [document.getElementById('stats--0'), document.getElementById('stats--1')];
const nameEls = [document.getElementById('name--0'), document.getElementById('name--1')];

const diceEls = [document.getElementById('dice-1'), document.getElementById('dice-2')];
const btnNew = document.getElementById('btn-new');
const btnRoll = document.getElementById('btn-roll');
const btnHold = document.getElementById('btn-hold');
const btnUndo = document.getElementById('btn-undo');

const winScoreSelect = document.getElementById('win-score');
const twoDiceCheckbox = document.getElementById('two-dice');
const vsAiCheckbox = document.getElementById('vs-ai');
const timerToggle = document.getElementById('timer-toggle');
const muteBtn = document.getElementById('mute-btn');

const timerEl = document.getElementById('timer');
const overlay = document.getElementById('overlay');
const overlayTitle = document.getElementById('overlay-title');
const overlaySub = document.getElementById('overlay-sub');
const btnPlayAgain = document.getElementById('btn-play-again');

// ---------- STATE ----------
let scores, currentScore, activePlayer, playing;
let winScore = 100;
let twoDice = false;
let vsAi = false;
let timerEnabled = false;
let previousCurrentScore = 0;
let undoUsed = false;
let turnTimer = null;
let timeLeft = 30;
let muted = false;

// Stats persisted across games
let stats = { p0: 0, p1: 0 };

// ---------- AUDIO ----------
const audioCtx = window.AudioContext || window.webkitAudioContext;
let ctx = null;

function beep(freq, duration = 0.1, type = 'sine', gainVal = 0.15) {
  if (muted) return;
  try {
    if (!ctx) ctx = new audioCtx();
    if (ctx.state === 'suspended') ctx.resume();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(gainVal, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + duration);
  } catch (e) { /* ignore audio errors */ }
}

const sounds = {
  roll: () => beep(420, 0.08, 'triangle'),
  switch: () => beep(220, 0.18, 'sawtooth', 0.12),
  hold: () => beep(660, 0.12, 'sine'),
  win: () => { beep(523, 0.15); setTimeout(() => beep(659, 0.15), 120); setTimeout(() => beep(784, 0.3), 240); },
  undo: () => beep(300, 0.1, 'square', 0.1),
};

// ---------- PERSISTENCE ----------
const STORAGE_KEY = 'pig-game-state-v1';

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      scores, currentScore, activePlayer, playing,
      winScore, twoDice, vsAi, timerEnabled,
      stats,
    }));
  } catch (e) { /* ignore */ }
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (e) { return null; }
}

function saveStats() {
  try { localStorage.setItem('pig-stats', JSON.stringify(stats)); } catch (e) {}
}
function loadStats() {
  try {
    const raw = localStorage.getItem('pig-stats');
    if (raw) stats = JSON.parse(raw);
  } catch (e) {}
}

// ---------- RENDER ----------
function render() {
  scoreEls[0].textContent = scores[0];
  scoreEls[1].textContent = scores[1];
  currentEls[0].textContent = activePlayer === 0 ? currentScore : 0;
  currentEls[1].textContent = activePlayer === 1 ? currentScore : 0;
  statsEls[0].textContent = `Wins: ${stats.p0}`;
  statsEls[1].textContent = `Wins: ${stats.p1}`;

  playerEls[0].classList.toggle('player--active', activePlayer === 0 && playing);
  playerEls[1].classList.toggle('player--active', activePlayer === 1 && playing);

  btnRoll.disabled = !playing || (vsAi && activePlayer === 1);
  btnHold.disabled = !playing || (vsAi && activePlayer === 1);
  btnUndo.disabled = undoUsed || !playing || currentScore === 0 || (vsAi && activePlayer === 1);
  btnUndo.classList.toggle('hidden', currentScore === 0 || !playing);

  timerEl.classList.toggle('hidden', !timerEnabled || !playing);

  // Winner visual
  playerEls.forEach((p, i) => p.classList.toggle('player--winner', !playing && scores[i] >= winScore));
}

// ---------- GAME LOGIC ----------
function init() {
  scores = [0, 0];
  currentScore = 0;
  activePlayer = 0;
  playing = true;
  previousCurrentScore = 0;
  undoUsed = false;

  diceEls.forEach(d => d.classList.add('hidden'));
  playerEls.forEach(p => p.classList.remove('player--winner'));
  overlay.classList.add('hidden');

  winScore = +winScoreSelect.value;
  twoDice = twoDiceCheckbox.checked;
  vsAi = vsAiCheckbox.checked;
  timerEnabled = timerToggle.checked;

  stopTimer();
  if (timerEnabled) startTimer();

  render();
  saveState();

  if (vsAi && activePlayer === 1) setTimeout(aiTurn, 700);
}

function switchPlayer() {
  document.getElementById(`current--${activePlayer}`).textContent = 0;
  currentScore = 0;
  previousCurrentScore = 0;
  undoUsed = false;
  activePlayer = activePlayer === 0 ? 1 : 0;
  sounds.switch();
  stopTimer();
  if (timerEnabled && playing) startTimer();
  render();
  saveState();

  if (vsAi && activePlayer === 1 && playing) setTimeout(aiTurn, 700);
}

function rollDice() {
  if (!playing) return;
  if (vsAi && activePlayer === 1) return;

  const count = twoDice ? 2 : 1;
  const dice = [];
  for (let i = 0; i < count; i++) {
    dice.push(Math.trunc(Math.random() * 6) + 1);
  }

  // Animate
  diceEls.forEach((el, i) => {
    el.classList.remove('hidden', 'dice--roll');
    if (i < count) {
      el.src = `dice-${dice[i]}.png`;
      void el.offsetWidth;
      el.classList.add('dice--roll');
    } else {
      el.classList.add('hidden');
    }
  });

  sounds.roll();
  previousCurrentScore = currentScore;
  undoUsed = false;

  const hasOne = dice.includes(1);

  if (!hasOne) {
    currentScore += dice.reduce((a, b) => a + b, 0);
    render();
    saveState();
  } else {
    // If two dice and both are 1 → lose accumulated score too
    if (twoDice && dice.every(d => d === 1)) {
      scores[activePlayer] = Math.max(0, scores[activePlayer] - currentScore);
    }
    switchPlayer();
  }
}

function hold() {
  if (!playing) return;
  if (vsAi && activePlayer === 1) return;

  scores[activePlayer] += currentScore;
  sounds.hold();

  if (scores[activePlayer] >= winScore) {
    finishGame();
  } else {
    switchPlayer();
  }
}

function undo() {
  if (!playing || undoUsed || currentScore === 0) return;
  currentScore = previousCurrentScore;
  undoUsed = true;
  sounds.undo();
  render();
  saveState();
}

function finishGame() {
  playing = false;
  stopTimer();
  diceEls.forEach(d => d.classList.add('hidden'));

  if (activePlayer === 0) stats.p0++;
  else stats.p1++;
  saveStats();

  const winnerName = nameEls[activePlayer].textContent;
  overlayTitle.textContent = `${winnerName} wins!`;
  overlaySub.textContent = `Final score: ${scores[0]} – ${scores[1]}`;
  overlay.classList.remove('hidden');
  sounds.win();

  render();
  saveState();
  saveStats();
}

// ---------- AI ----------
function aiTurn() {
  if (!playing || activePlayer !== 1 || !vsAi) return;
  const threshold = Math.min(20, winScore - scores[1] - 10);
  const holdAt = Math.max(10, threshold);

  if (currentScore >= holdAt || scores[1] + currentScore >= winScore) {
    setTimeout(() => { if (playing && activePlayer === 1) hold(); }, 500);
  } else {
    setTimeout(() => { if (playing && activePlayer === 1) rollDice(); }, 500);
  }
}

// ---------- TIMER ----------
function startTimer() {
  stopTimer();
  timeLeft = 30;
  updateTimerDisplay();
  turnTimer = setInterval(() => {
    timeLeft--;
    updateTimerDisplay();
    if (timeLeft <= 0) {
      stopTimer();
      if (playing) hold(); // auto-hold on timeout
    }
  }, 1000);
}

function stopTimer() {
  if (turnTimer) { clearInterval(turnTimer); turnTimer = null; }
}

function updateTimerDisplay() {
  timerEl.textContent = `⏱ ${timeLeft}`;
  timerEl.classList.toggle('timer--warn', timeLeft <= 10);
}

// ---------- EVENTS ----------
btnRoll.addEventListener('click', rollDice);
btnHold.addEventListener('click', hold);
btnUndo.addEventListener('click', undo);

btnNew.addEventListener('click', () => {
  if (playing && (scores[0] > 0 || scores[1] > 0 || currentScore > 0)) {
    if (!confirm('Restart game?')) return;
  }
  init();
});

btnPlayAgain.addEventListener('click', init);

winScoreSelect.addEventListener('change', () => {
  winScore = +winScoreSelect.value;
  saveState();
});
twoDiceCheckbox.addEventListener('change', () => {
  twoDice = twoDiceCheckbox.checked;
  saveState();
});
vsAiCheckbox.addEventListener('change', () => {
  vsAi = vsAiCheckbox.checked;
  saveState();
});
timerToggle.addEventListener('change', () => {
  timerEnabled = timerToggle.checked;
  if (timerEnabled && playing) startTimer(); else stopTimer();
  render();
  saveState();
});

muteBtn.addEventListener('click', () => {
  muted = !muted;
  muteBtn.textContent = muted ? '🔇' : '🔊';
});

// Keyboard shortcuts
document.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'SELECT' || e.target.tagName === 'INPUT') return;
  const key = e.key.toLowerCase();
  if (key === 'r') { e.preventDefault(); rollDice(); }
  if (key === 'h') { e.preventDefault(); hold(); }
  if (key === 'n') { e.preventDefault(); btnNew.click(); }
  if (key === 'u') { e.preventDefault(); undo(); }
});

// ---------- BOOT ----------
loadStats();
const saved = loadState();
if (saved && saved.playing) {
  // Restore in-progress game
  scores = saved.scores;
  currentScore = saved.currentScore;
  activePlayer = saved.activePlayer;
  playing = saved.playing;
  winScore = saved.winScore ?? 100;
  twoDice = saved.twoDice ?? false;
  vsAi = saved.vsAi ?? false;
  timerEnabled = saved.timerEnabled ?? false;

  winScoreSelect.value = winScore;
  twoDiceCheckbox.checked = twoDice;
  vsAiCheckbox.checked = vsAi;
  timerToggle.checked = timerEnabled;

  render();
  if (timerEnabled) startTimer();
} else {
  init();
}
