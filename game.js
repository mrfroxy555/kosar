(() => {
  'use strict';

  /** @type {HTMLCanvasElement} */
  const canvas = document.getElementById('game');
  /** @type {CanvasRenderingContext2D} */
  const ctx = canvas.getContext('2d', { alpha: false });

  // --- Assets
  const ballImg = new Image();
  ballImg.decoding = 'async';
  ballImg.loading = 'eager';
  ballImg.src = 'basketball-png-1.png';
  let ballImgReady = false;
  ballImg.onload = () => { ballImgReady = true; };
  ballImg.onerror = () => { ballImgReady = false; };

  const netImg = new Image();
  netImg.decoding = 'async';
  netImg.loading = 'eager';
  netImg.src = 'kosar.png';
  let netImgReady = false;
  netImg.onload = () => { netImgReady = true; };
  netImg.onerror = () => { netImgReady = false; };

  // hoop image alignment (tweakable constants)
  // These ratios describe where the physical rim is inside the image.
  // rimX/rimY: rim center position within the image (0..1)
  // rimW: rim width relative to the image width (0..1)
  const HOOP_IMG = {
    rimX: 0.43,
    rimY: 0.33,
    rimW: 0.52,
  };

  const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));
  const ui = {
    score: $('score'),
    best: $('best'),
    time: $('time'),
    shots: $('shots'),
    acc: $('acc'),
    toast: $('toast'),
    help: $('help'),
    gameOver: $('gameOver'),
    overScore: $('overScore'),
    overShots: $('overShots'),
    overAcc: $('overAcc'),
    btnNew: $('btnNew'),
    btnSound: $('btnSound'),
    btnHelp: $('btnHelp'),
    btnCloseHelp: $('btnCloseHelp'),
    btnRestart: $('btnRestart'),
  };

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const len = (x, y) => Math.hypot(x, y);

  function now() { return performance.now(); }

  // --- Audio (simple WebAudio bips)
  const Audio = (() => {
    let enabled = true;
    /** @type {AudioContext | null} */
    let ac = null;

    function ensure() {
      if (!ac) ac = new (window.AudioContext || window.webkitAudioContext)();
      if (ac.state === 'suspended') ac.resume().catch(() => {});
      return ac;
    }

    function beep({ freq = 440, dur = 0.06, type = 'sine', gain = 0.035 } = {}) {
      if (!enabled) return;
      const a = ensure();
      const t0 = a.currentTime;
      const osc = a.createOscillator();
      const g = a.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(gain, t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g);
      g.connect(a.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.02);
    }

    function rim() {
      beep({ freq: 220, dur: 0.07, type: 'triangle', gain: 0.04 });
      setTimeout(() => beep({ freq: 140, dur: 0.08, type: 'triangle', gain: 0.03 }), 25);
    }

    function swish() {
      beep({ freq: 660, dur: 0.06, type: 'sine', gain: 0.03 });
      setTimeout(() => beep({ freq: 880, dur: 0.05, type: 'sine', gain: 0.028 }), 45);
    }

    function click() {
      beep({ freq: 520, dur: 0.03, type: 'square', gain: 0.02 });
    }

    function setEnabled(v) { enabled = !!v; }
    function isEnabled() { return enabled; }

    return { rim, swish, click, setEnabled, isEnabled, ensure };
  })();

  // --- Game constants
  const G = {
    gravity: 1450,     // px/s^2 (könnyebb dobni)
    air: 0.998,        // kisebb légellenállás
    restitution: 0.62,
    friction: 0.985,
  };

  // --- World state
  const state = {
    w: 0,
    h: 0,
    dpr: 1,

    score: 0,
    shots: 0,
    best: 0,

    running: false,
    timeLimit: 60.0,
    timeLeft: 60.0,

    // input
    dragging: false,
    dragStart: { x: 0, y: 0 },
    dragNow: { x: 0, y: 0 },

    toastUntil: 0,
    toastText: '',

    // used to avoid double-scoring
    scoredThisShot: false,

    // for game loop
    lastT: 0,
  };

  const bestKey = 'kosar_best_v1';

  function loadBest() {
    const v = Number(localStorage.getItem(bestKey));
    state.best = Number.isFinite(v) ? v : 0;
    ui.best.textContent = String(state.best);
  }

  function saveBest() {
    localStorage.setItem(bestKey, String(state.best));
  }

  // --- Entities
  const ball = {
    r: 16,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    prevX: 0,
    prevY: 0,
    held: true,

    reset() {
      // start position near bottom-left
      this.r = clamp(Math.min(state.w, state.h) * 0.022, 13, 18);
      this.x = state.w * 0.22;
      this.y = state.h * 0.78;
      this.vx = 0;
      this.vy = 0;
      this.prevX = this.x;
      this.prevY = this.y;
      this.held = true;
    },
  };

  const hoop = {
    // computed on resize
    rimY: 0,
    rimLeftX: 0,
    rimRightX: 0,
    rimPostR: 8,
    backboard: { x: 0, y: 0, w: 18, h: 110 },

    // movement
    phase: 0,
    baseCenterX: 0,
    amp: 0,
    speed: 0,

    setup() {
      const rimW = clamp(state.w * 0.12, 54, 92);
      this.rimY = state.h * 0.28; // lejjebb a kosár, hogy kényelmesebben elérhető legyen
      const centerX = state.w * 0.72;
      this.baseCenterX = centerX;
      this.rimLeftX = centerX - rimW * 0.5;
      this.rimRightX = centerX + rimW * 0.5;
      this.rimPostR = clamp(state.w * 0.011, 6, 10);

      this.backboard.w = clamp(state.w * 0.02, 14, 22);
      this.backboard.h = clamp(state.h * 0.20, 95, 140);
      this.backboard.x = this.rimRightX + 14;
      this.backboard.y = this.rimY - this.backboard.h * 0.52;

      // movement increases after a few points
      const t = clamp((state.score - 3) / 10, 0, 1);
      this.amp = lerp(0, state.w * 0.08, t);
      this.speed = lerp(0, 1.6, t);
    },

    update(dt) {
      if (this.amp <= 0 || this.speed <= 0) return;
      this.phase += dt * this.speed;
      const offset = Math.sin(this.phase) * this.amp;

      const rimW = this.rimRightX - this.rimLeftX;
      const centerX = this.baseCenterX + offset;
      this.rimLeftX = centerX - rimW * 0.5;
      this.rimRightX = centerX + rimW * 0.5;

      this.backboard.x = this.rimRightX + 14;
    },
  };

  // --- Resize / coordinate helpers
  function resize() {
    const dpr = Math.max(1, Math.min(2.25, window.devicePixelRatio || 1));
    const w = Math.floor(window.innerWidth);
    const h = Math.floor(window.innerHeight);

    state.dpr = dpr;
    state.w = w;
    state.h = h;

    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    hoop.setup();
    ball.reset();
  }

  function screenToWorld(e) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left),
      y: (e.clientY - rect.top),
    };
  }

  // --- Input
  function canGrabBall(p) {
    return len(p.x - ball.x, p.y - ball.y) <= ball.r * 1.9;
  }

  function pointerDown(e) {
    if (!state.running) return;
    Audio.ensure();

    const p = screenToWorld(e);
    if (ball.held && canGrabBall(p)) {
      state.dragging = true;
      state.dragStart = { x: ball.x, y: ball.y };
      state.dragNow = { x: p.x, y: p.y };
      e.preventDefault();
    }
  }

  function pointerMove(e) {
    if (!state.dragging) return;
    const p = screenToWorld(e);
    state.dragNow = { x: p.x, y: p.y };
    e.preventDefault();
  }

  function pointerUp(e) {
    if (!state.dragging) return;
    const p = screenToWorld(e);
    state.dragNow = { x: p.x, y: p.y };
    state.dragging = false;

    // Launch opposite to drag direction (slingshot)
    const dx = state.dragStart.x - state.dragNow.x;
    const dy = state.dragStart.y - state.dragNow.y;
    const d = len(dx, dy);

    const maxPull = Math.min(state.w, state.h) * 0.58;
    const pull = clamp(d, 0, maxPull);
    if (pull < 10) return;

    const nx = dx / (d || 1);
    const ny = dy / (d || 1);

    const speed = lerp(900, 2600, pull / maxPull);
    ball.vx = nx * speed;
    ball.vy = ny * speed;
    ball.held = false;

    state.shots += 1;
    state.scoredThisShot = false;
    updateHud();

    Audio.click();
    e.preventDefault();
  }

  canvas.addEventListener('pointerdown', pointerDown, { passive: false });
  window.addEventListener('pointermove', pointerMove, { passive: false });
  window.addEventListener('pointerup', pointerUp, { passive: false });
  window.addEventListener('pointercancel', pointerUp, { passive: false });

  // --- Game flow
  function toast(text, ms = 900) {
    state.toastText = text;
    state.toastUntil = now() + ms;
    ui.toast.textContent = text;
    ui.toast.classList.add('toast--show');
  }

  function hideToastIfNeeded(t) {
    if (state.toastUntil && t > state.toastUntil) {
      ui.toast.classList.remove('toast--show');
      state.toastUntil = 0;
    }
  }

  function startNewGame() {
    state.score = 0;
    state.shots = 0;
    state.timeLeft = state.timeLimit;
    state.running = true;
    state.scoredThisShot = false;

    hoop.phase = 0;
    hoop.setup();
    ball.reset();

    ui.gameOver.hidden = true;
    updateHud();
    toast('Húzd és engedd el a dobáshoz!', 1200);
  }

  function endGame() {
    state.running = false;

    // best
    if (state.score > state.best) {
      state.best = state.score;
      ui.best.textContent = String(state.best);
      saveBest();
    }

    ui.overScore.textContent = String(state.score);
    ui.overShots.textContent = String(state.shots);
    ui.overAcc.textContent = formatAcc();
    ui.gameOver.hidden = false;
  }

  function formatAcc() {
    const acc = state.shots > 0 ? (state.score / state.shots) : 0;
    return Math.round(acc * 100) + '%';
  }

  function updateHud() {
    ui.score.textContent = String(state.score);
    ui.shots.textContent = String(state.shots);
    ui.acc.textContent = formatAcc();
    ui.time.textContent = state.timeLeft.toFixed(1);
  }

  // --- Physics & collisions
  function circleVsCircleResolve(ax, ay, ar, bx, by, br) {
    const dx = ax - bx;
    const dy = ay - by;
    const d = Math.hypot(dx, dy);
    const minD = ar + br;
    if (d <= 0 || d >= minD) return null;
    const nx = dx / d;
    const ny = dy / d;
    return { nx, ny, penetration: (minD - d) };
  }

  function reflectVelocity(vx, vy, nx, ny, restitution) {
    // reflect v around normal
    const dot = vx * nx + vy * ny;
    const rvx = vx - (1 + restitution) * dot * nx;
    const rvy = vy - (1 + restitution) * dot * ny;
    return { vx: rvx, vy: rvy };
  }

  function resolveWorldBounds() {
    // left/right/top
    if (ball.x - ball.r < 0) {
      ball.x = ball.r;
      ball.vx = Math.abs(ball.vx) * G.restitution;
      Audio.rim();
    }
    if (ball.x + ball.r > state.w) {
      ball.x = state.w - ball.r;
      ball.vx = -Math.abs(ball.vx) * G.restitution;
      Audio.rim();
    }
    if (ball.y - ball.r < 0) {
      ball.y = ball.r;
      ball.vy = Math.abs(ball.vy) * G.restitution;
      Audio.rim();
    }

    // floor
    const floorY = getFloorY();
    if (ball.y + ball.r > floorY) {
      ball.y = floorY - ball.r;
      ball.vy = -Math.abs(ball.vy) * (G.restitution * 0.92);
      ball.vx *= G.friction;
      if (Math.abs(ball.vy) < 180) {
        // settle & reset
        ball.vx = 0;
        ball.vy = 0;
        ball.held = true;
        ball.x = state.w * 0.22;
        ball.y = state.h * 0.78;
      }
    }
  }

  function resolveBackboard() {
    const b = hoop.backboard;
    // AABB collision (ball vs rectangle)
    const closestX = clamp(ball.x, b.x, b.x + b.w);
    const closestY = clamp(ball.y, b.y, b.y + b.h);
    const dx = ball.x - closestX;
    const dy = ball.y - closestY;
    const dist2 = dx * dx + dy * dy;
    if (dist2 > ball.r * ball.r) return;

    // determine normal by which side is deeper
    const leftPen = (ball.x + ball.r) - b.x;
    const rightPen = (b.x + b.w) - (ball.x - ball.r);
    const topPen = (ball.y + ball.r) - b.y;
    const botPen = (b.y + b.h) - (ball.y - ball.r);

    const minPen = Math.min(leftPen, rightPen, topPen, botPen);
    let nx = 0, ny = 0;
    if (minPen === leftPen) nx = -1;
    else if (minPen === rightPen) nx = 1;
    else if (minPen === topPen) ny = -1;
    else ny = 1;

    ball.x += nx * (minPen + 0.5);
    ball.y += ny * (minPen + 0.5);

    const r = reflectVelocity(ball.vx, ball.vy, nx, ny, G.restitution);
    ball.vx = r.vx;
    ball.vy = r.vy;
    Audio.rim();
  }

  function resolveRimPosts() {
    const r = hoop.rimPostR;
    const posts = [
      { x: hoop.rimLeftX, y: hoop.rimY },
      { x: hoop.rimRightX, y: hoop.rimY },
    ];

    for (const p of posts) {
      const res = circleVsCircleResolve(ball.x, ball.y, ball.r, p.x, p.y, r);
      if (!res) continue;

      ball.x += res.nx * (res.penetration + 0.6);
      ball.y += res.ny * (res.penetration + 0.6);
      const rv = reflectVelocity(ball.vx, ball.vy, res.nx, res.ny, G.restitution);
      ball.vx = rv.vx;
      ball.vy = rv.vy;
      Audio.rim();
    }
  }

  function checkScore() {
    if (state.scoredThisShot) return;
    // crossing rim line downward between posts
    const y0 = ball.prevY;
    const y1 = ball.y;
    const rimY = hoop.rimY;
    if (!(y0 < rimY && y1 >= rimY)) return;

    const left = hoop.rimLeftX + ball.r * 0.55;
    const right = hoop.rimRightX - ball.r * 0.55;
    if (ball.x < left || ball.x > right) return;
    if (ball.vy < 120) return;

    state.scoredThisShot = true;
    state.score += 1;

    hoop.setup();
    updateHud();

    Audio.swish();
    toast('KOSÁR!', 650);
  }

  // --- Rendering
  function drawBackground() {
    // dark gradient
    const g = ctx.createLinearGradient(0, 0, 0, state.h);
    g.addColorStop(0, '#080b16');
    g.addColorStop(1, '#0b1633');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, state.w, state.h);

    // subtle court floor
    const floorY = getFloorY();
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fillRect(0, floorY, state.w, state.h - floorY);

    // arc lines
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(state.w * 0.22, floorY, state.h * 0.18, Math.PI, Math.PI * 1.55);
    ctx.stroke();
  }

  function getHoopImageRect() {
    const rimW = hoop.rimRightX - hoop.rimLeftX;

    // scale image so that its rim width matches our physical rim width
    const imgW = rimW / clamp(HOOP_IMG.rimW, 0.15, 0.95);

    // use natural ratio if available, otherwise a sane default
    const ratio = (netImgReady && netImg.naturalWidth > 0)
      ? (netImg.naturalHeight / netImg.naturalWidth)
      : 0.8;

    const imgH = clamp(imgW * ratio, 120, state.h * 0.55);

    const rimCx = (hoop.rimLeftX + hoop.rimRightX) * 0.5;
    const x = rimCx - imgW * HOOP_IMG.rimX;
    const y = hoop.rimY - imgH * HOOP_IMG.rimY;

    return { x, y, w: imgW, h: imgH };
  }

  function getFloorY() {
    return state.h * 0.88;
  }

  function drawStandAndBackboard() {
    // Use the physics backboard rect as our visual anchor.
    const b = hoop.backboard;
    const floorY = getFloorY();

    // Pole position (a bit to the right of the board)
    const poleX = b.x + b.w + clamp(state.w * 0.05, 26, 56);
    const poleTopY = Math.max(18, b.y - 18);

    // Base
    const baseW = clamp(state.w * 0.14, 120, 190);
    const baseH = clamp(state.h * 0.032, 18, 30);
    const baseX = poleX - baseW * 0.55;
    const baseY = floorY - baseH;

    // Pole
    const poleW = clamp(state.w * 0.016, 10, 16);

    // Arm
    const armY = hoop.rimY - clamp(state.h * 0.05, 26, 44);
    const armX0 = poleX - poleW * 0.5;
    const armX1 = b.x + b.w + clamp(state.w * 0.018, 10, 18);

    // Styles
    const metal = ctx.createLinearGradient(poleX - 30, 0, poleX + 30, 0);
    metal.addColorStop(0, 'rgba(255,255,255,0.10)');
    metal.addColorStop(0.5, 'rgba(255,255,255,0.26)');
    metal.addColorStop(1, 'rgba(255,255,255,0.10)');

    // base shadow
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    roundRect(baseX + 8, baseY + 6, baseW, baseH, 12);
    ctx.fill();

    // base
    ctx.fillStyle = 'rgba(12,16,28,0.85)';
    roundRect(baseX, baseY, baseW, baseH, 12);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.10)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // pole
    ctx.fillStyle = metal;
    roundRect(poleX - poleW * 0.5, poleTopY, poleW, floorY - poleTopY - baseH + 2, 10);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // arm (thick line)
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = clamp(state.w * 0.008, 5, 8);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(armX0, armY);
    ctx.lineTo(armX1, b.y + b.h * 0.42);
    ctx.stroke();

    // diagonal brace
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = clamp(state.w * 0.006, 4, 6);
    ctx.beginPath();
    ctx.moveTo(poleX - poleW * 0.4, armY + 10);
    ctx.lineTo(armX1 - 8, b.y + b.h * 0.72);
    ctx.stroke();

    // backboard (glass)
    ctx.fillStyle = 'rgba(230,245,255,0.14)';
    roundRect(b.x, b.y, b.w, b.h, 10);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // target square
    const sq = clamp(Math.min(state.w, state.h) * 0.06, 40, 58);
    ctx.strokeStyle = 'rgba(255,255,255,0.20)';
    ctx.lineWidth = 3;
    ctx.strokeRect(b.x - sq * 0.55, hoop.rimY - sq * 0.55, sq, sq);
  }

  function drawHoopBack() {
    // Stand/backboard are always drawn.
    drawStandAndBackboard();

    // Then the user's hoop image (rim+net) if available.
    if (!netImgReady) return;
    const r = getHoopImageRect();
    ctx.save();
    ctx.globalAlpha = 0.98;
    ctx.drawImage(netImg, r.x, r.y, r.w, r.h);
    ctx.restore();
  }

  function drawHoopFront() {
    if (!netImgReady) return;
    const r = getHoopImageRect();

    // draw only the part below the rim on top of the ball (net effect)
    const clipY = hoop.rimY - 2;
    ctx.save();
    ctx.beginPath();
    ctx.rect(r.x, clipY, r.w, (r.y + r.h) - clipY);
    ctx.clip();
    ctx.globalAlpha = 0.98;
    ctx.drawImage(netImg, r.x, r.y, r.w, r.h);
    ctx.restore();
  }

  function drawBall() {
    // shadow
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.beginPath();
    ctx.ellipse(ball.x + 6, ball.y + 10, ball.r * 0.9, ball.r * 0.55, 0, 0, Math.PI * 2);
    ctx.fill();

    // ball (texture if available)
    ctx.save();
    ctx.beginPath();
    ctx.arc(ball.x, ball.y, ball.r, 0, Math.PI * 2);
    ctx.clip();

    if (ballImgReady) {
      ctx.drawImage(ballImg, ball.x - ball.r, ball.y - ball.r, ball.r * 2, ball.r * 2);
      // slight shading so it blends with the scene
      const shade = ctx.createRadialGradient(
        ball.x - ball.r * 0.35,
        ball.y - ball.r * 0.35,
        ball.r * 0.2,
        ball.x,
        ball.y,
        ball.r * 1.25
      );
      shade.addColorStop(0, 'rgba(255,255,255,0.18)');
      shade.addColorStop(1, 'rgba(0,0,0,0.18)');
      ctx.fillStyle = shade;
      ctx.fillRect(ball.x - ball.r, ball.y - ball.r, ball.r * 2, ball.r * 2);
    } else {
      // fallback gradient
      const grad = ctx.createRadialGradient(
        ball.x - ball.r * 0.35,
        ball.y - ball.r * 0.35,
        ball.r * 0.2,
        ball.x,
        ball.y,
        ball.r * 1.25
      );
      grad.addColorStop(0, '#ffb86b');
      grad.addColorStop(1, '#d7621f');
      ctx.fillStyle = grad;
      ctx.fill();
    }

    ctx.restore();

    // outline
    ctx.strokeStyle = 'rgba(60,20,0,0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(ball.x, ball.y, ball.r * 0.98, 0, Math.PI * 2);
    ctx.stroke();

    // seams (only for fallback/extra style)
    if (!ballImgReady) {
      ctx.strokeStyle = 'rgba(35,12,0,0.55)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(ball.x - ball.r, ball.y);
      ctx.lineTo(ball.x + ball.r, ball.y);
      ctx.moveTo(ball.x, ball.y - ball.r);
      ctx.lineTo(ball.x, ball.y + ball.r);
      ctx.stroke();
    }
  }

  function drawAim() {
    if (!state.running || !ball.held || !state.dragging) return;

    const dx = state.dragStart.x - state.dragNow.x;
    const dy = state.dragStart.y - state.dragNow.y;
    const d = len(dx, dy);
    const maxPull = Math.min(state.w, state.h) * 0.58;
    const pull = clamp(d, 0, maxPull);

    // line
    ctx.strokeStyle = 'rgba(124,92,255,0.6)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(state.dragStart.x, state.dragStart.y);
    ctx.lineTo(state.dragNow.x, state.dragNow.y);
    ctx.stroke();

    // power ring
    ctx.strokeStyle = 'rgba(40,214,198,0.6)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(ball.x, ball.y, ball.r * 2.0, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2) * (pull / maxPull));
    ctx.stroke();

    // trajectory preview (no collisions)
    const nx = dx / (d || 1);
    const ny = dy / (d || 1);
    const speed = lerp(900, 2600, pull / maxPull);
    let tx = ball.x;
    let ty = ball.y;
    let tvx = nx * speed;
    let tvy = ny * speed;
    const step = 1 / 90; // finomabb minta

    // hosszabb, jobban látható "előrejelzés"
    const maxSteps = 120;
    for (let i = 0; i < maxSteps; i++) {
      tvy += G.gravity * step;
      tvx *= 0.998;
      tvy *= 0.998;
      tx += tvx * step;
      ty += tvy * step;
      if (tx < -60 || tx > state.w + 60 || ty > state.h + 80) break;

      if (i % 3 === 0) {
        const t = i / maxSteps;
        const a = 0.55 * (1 - t) + 0.12; // halványodik előre
        const r = 3.0 * (1 - t) + 1.6;
        ctx.fillStyle = `rgba(255,255,255,${a.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(tx, ty, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  function roundRect(x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function drawGameOverOverlay() {
    if (state.running) return;
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(0, 0, state.w, state.h);
  }

  // --- Loop
  function step(t) {
    const dt = Math.min(1 / 30, Math.max(1 / 240, (t - state.lastT) / 1000 || 0));
    state.lastT = t;

    // update timer
    if (state.running) {
      state.timeLeft = Math.max(0, state.timeLeft - dt);
      if (state.timeLeft === 0) {
        updateHud();
        endGame();
      } else {
        // update UI at ~30Hz
        if ((t | 0) % 33 < 16) updateHud();
      }
    }

    // physics
    if (state.running && !ball.held) {
      ball.prevX = ball.x;
      ball.prevY = ball.y;

      ball.vy += G.gravity * dt;
      ball.vx *= Math.pow(G.air, dt * 60);
      ball.vy *= Math.pow(G.air, dt * 60);

      ball.x += ball.vx * dt;
      ball.y += ball.vy * dt;

      hoop.update(dt);
      resolveBackboard();
      resolveRimPosts();
      resolveWorldBounds();
      checkScore();

      // if ball got too slow in the air, reset on the ground logic will handle
      if (ball.y > state.h + 200) {
        ball.reset();
      }
    } else if (state.running && ball.held) {
      hoop.update(dt);
      // keep ball in place if held
      if (!state.dragging) {
        ball.x = lerp(ball.x, state.w * 0.22, 0.08);
        ball.y = lerp(ball.y, state.h * 0.78, 0.08);
      }
    }

    // draw
    drawBackground();
    drawHoopBack();
    drawAim();
    drawBall();
    drawHoopFront();
    drawGameOverOverlay();

    hideToastIfNeeded(t);
    requestAnimationFrame(step);
  }

  // --- UI bindings
  ui.btnNew.addEventListener('click', () => {
    Audio.ensure();
    Audio.click();
    startNewGame();
  });

  ui.btnRestart.addEventListener('click', () => {
    Audio.ensure();
    Audio.click();
    startNewGame();
  });

  ui.btnHelp.addEventListener('click', () => {
    Audio.ensure();
    Audio.click();
    ui.help.hidden = false;
  });

  ui.btnCloseHelp.addEventListener('click', () => {
    Audio.ensure();
    Audio.click();
    ui.help.hidden = true;
  });

  ui.btnSound.addEventListener('click', () => {
    Audio.ensure();
    const next = !Audio.isEnabled();
    Audio.setEnabled(next);
    ui.btnSound.textContent = next ? 'Hang: be' : 'Hang: ki';
    ui.btnSound.setAttribute('aria-pressed', String(next));
    Audio.click();
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!ui.help.hidden) ui.help.hidden = true;
    }
    if (e.key === 'r' || e.key === 'R') {
      startNewGame();
    }
  });

  window.addEventListener('resize', () => resize());

  // --- Init
  loadBest();
  resize();
  startNewGame();
  state.lastT = now();
  requestAnimationFrame(step);
})();
