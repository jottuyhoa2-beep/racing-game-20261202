// Sunset Sprint: a top down 2D canvas racer. Original code, no libraries, no network.
// One closed loop track with an S-curve and a hairpin, 4 cars, 3 laps, checkpoints.
(function () {
  'use strict';

  var W = 1280, H = 720;
  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d');

  // ---------- tiny seeded RNG so every run and every screenshot is identical ----------
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  var rng = mulberry32(20261202);

  // ---------- track: closed loop, start/finish straight along the bottom ----------
  // Shape: long bottom straight, hairpin top right, sweeper through the middle,
  // S-curve top left, fast left side back to the line.
  var CTRL = [
    [200, 600], [600, 600], [1000, 600], [1140, 520], [1150, 360],
    [1080, 230], [960, 190], [880, 280], [900, 400], [820, 470],
    [640, 430], [480, 380], [380, 280], [300, 180], [180, 300],
    [170, 460], [200, 560]
  ];
  var HALF_W = 50;          // half track width in px
  var SEG = 42;             // samples per control segment

  function catmull(p0, p1, p2, p3, t) {
    var t2 = t * t, t3 = t2 * t;
    return 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
  }

  var pts = [];   // centreline samples {x, y}
  (function buildTrack() {
    var n = CTRL.length;
    for (var i = 0; i < n; i++) {
      var p0 = CTRL[(i - 1 + n) % n], p1 = CTRL[i], p2 = CTRL[(i + 1) % n], p3 = CTRL[(i + 2) % n];
      for (var s = 0; s < SEG; s++) {
        var t = s / SEG;
        pts.push({ x: catmull(p0[0], p1[0], p2[0], p3[0], t), y: catmull(p0[1], p1[1], p2[1], p3[1], t) });
      }
    }
  })();
  var N = pts.length;

  // rotate the samples so index 0, the start/finish line, sits mid straight
  // at (600,600) instead of at the corner where the loop closes
  (function rotateToStart() {
    var best = 0, bestD = Infinity;
    for (var i = 0; i < N; i++) {
      var dx = pts[i].x - 600, dy = pts[i].y - 600;
      var d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = i; }
    }
    if (best !== 0) pts = pts.slice(best).concat(pts.slice(0, best));
  })();

  // tangents, normals, curvature per sample
  var tang = [], norm = [], curv = [];
  for (var i = 0; i < N; i++) {
    var a = pts[(i - 1 + N) % N], b = pts[(i + 1) % N];
    var dx = b.x - a.x, dy = b.y - a.y;
    var len = Math.hypot(dx, dy) || 1;
    tang.push({ x: dx / len, y: dy / len });
    norm.push({ x: -dy / len, y: dx / len });
  }
  for (var j = 0; j < N; j++) {
    var a1 = Math.atan2(tang[(j + 1) % N].y, tang[(j + 1) % N].x);
    var a0 = Math.atan2(tang[(j - 1 + N) % N].y, tang[(j - 1 + N) % N].x);
    var d = a1 - a0;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    var segLen = Math.hypot(pts[(j + 1) % N].x - pts[j].x, pts[(j + 1) % N].y - pts[j].y) || 1;
    curv.push(Math.abs(d) / (2 * segLen));
  }

  function nearestSample(x, y, hint) {
    var best = hint, bestD = Infinity;
    var lo = hint - 70, hi = hint + 70;
    for (var k = lo; k <= hi; k++) {
      var idx = ((k % N) + N) % N;
      var dx = pts[idx].x - x, dy = pts[idx].y - y;
      var d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = idx; }
    }
    // if the hint was stale (teleport / first frame), fall back to a full scan
    if (bestD > 120 * 120) {
      for (var m = 0; m < N; m++) {
        var ddx = pts[m].x - x, ddy = pts[m].y - y;
        var dd = ddx * ddx + ddy * ddy;
        if (dd < bestD) { bestD = dd; best = m; }
      }
    }
    return { idx: best, dist: Math.sqrt(bestD) };
  }

  // ---------- scenery, precomputed once ----------
  var grassPatches = [];
  for (var g = 0; g < 90; g++) {
    grassPatches.push({ x: rng() * W, y: rng() * H, r: 20 + rng() * 55, light: rng() > 0.5 });
  }
  var trees = [];
  var treeTries = 0;
  while (trees.length < 46 && treeTries < 900) {
    treeTries++;
    var tx = 20 + rng() * (W - 40), ty = 20 + rng() * (H - 40);
    var near = nearestSample(tx, ty, 0);
    if (near.dist < HALF_W + 42) continue;
    if (ty > 640 && tx > 420 && tx < 860) continue; // keep the grandstand clear
    trees.push({ x: tx, y: ty, r: 11 + rng() * 9, shade: rng() });
  }
  // kerb blocks where the track bends hard
  var kerbs = [];
  for (var k = 0; k < N; k += 3) {
    if (curv[k] > 0.0042) kerbs.push(k);
  }

  // ---------- cars ----------
  var MAX_SPEED = 430;      // px per second on asphalt
  var OFF_MAX = 150;        // px per second on grass
  var CAR_LEN = 34, CAR_WID = 18;

  function makeCar(def, idxOnGrid) {
    var startIdx = (N - 6 - idxOnGrid * 10 + N) % N;
    var lat = (idxOnGrid % 2 === 0 ? -22 : 22);
    return {
      name: def.name, color: def.color, stripe: def.stripe, isPlayer: !!def.player,
      factor: def.factor || 1, lateral: def.lateral || 0,
      x: pts[startIdx].x + norm[startIdx].x * lat,
      y: pts[startIdx].y + norm[startIdx].y * lat,
      angle: Math.atan2(tang[startIdx].y, tang[startIdx].x),
      speed: 0, sampleIdx: startIdx, maxProgress: 0, totalProgress: 0,
      lap: 1, nextCp: 0, lapStartTime: 0, lastLap: null, bestLap: null,
      finished: false, finishTime: null, topSpeed: 0, wrongWay: 0, offTrack: false,
      gridIdx: idxOnGrid
    };
  }

  var CAR_DEFS = [
    { name: 'YOU', color: '#e5322b', stripe: '#ffd23e', player: true },
    { name: 'AZURE', color: '#2563eb', stripe: '#dbeafe', factor: 0.985, lateral: -18 },
    { name: 'JADE', color: '#16a34a', stripe: '#dcfce7', factor: 0.96, lateral: 18 },
    { name: 'EMBER', color: '#f97316', stripe: '#ffedd5', factor: 0.935, lateral: -6 }
  ];

  var cars = [];
  var state = 'menu';       // menu | countdown | race | paused | finished
  var countdownT = 0, lastCount = 4;
  var raceTime = 0;
  var shotMode = false;
  var flashMsg = '', flashT = 0;
  var keys = {};
  var muted = false;

  function resetRace() {
    cars = CAR_DEFS.map(function (d, i) { return makeCar(d, i); });
    raceTime = 0;
    flashMsg = ''; flashT = 0;
    for (var i = 0; i < cars.length; i++) {
      cars[i].lapStartTime = 0;
    }
  }

  function player() { return cars[0]; }

  // ---------- audio: WebAudio only, no files ----------
  var audioCtx = null, engineOsc = null, engineGain = null, engineFilter = null;
  function ensureAudio() {
    if (audioCtx || muted) return;
    try {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      engineOsc = audioCtx.createOscillator();
      engineOsc.type = 'sawtooth';
      engineOsc.frequency.value = 60;
      engineFilter = audioCtx.createBiquadFilter();
      engineFilter.type = 'lowpass'; engineFilter.frequency.value = 700;
      engineGain = audioCtx.createGain(); engineGain.gain.value = 0.0;
      engineOsc.connect(engineFilter); engineFilter.connect(engineGain); engineGain.connect(audioCtx.destination);
      engineOsc.start();
    } catch (e) { audioCtx = null; }
  }
  function beep(freq, dur, vol) {
    if (!audioCtx || muted) return;
    try {
      var o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = 'sine'; o.frequency.value = freq;
      g.gain.setValueAtTime(vol || 0.15, audioCtx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
      o.connect(g); g.connect(audioCtx.destination);
      o.start(); o.stop(audioCtx.currentTime + dur);
    } catch (e) { /* no sound, game goes on */ }
  }
  function setMuted(m) {
    muted = m;
    document.getElementById('soundBtn').textContent = muted ? 'Sound: Off' : 'Sound: On';
    if (engineGain) engineGain.gain.value = 0;
  }

  // ---------- physics ----------
  function stepCar(car, input, dt) {
    var near = nearestSample(car.x, car.y, car.sampleIdx);
    var idx = near.idx;
    var delta = idx - car.sampleIdx;
    if (delta > N / 2) delta -= N;
    if (delta < -N / 2) delta += N;
    car.sampleIdx = idx;
    car.totalProgress += delta;
    if (car.totalProgress > car.maxProgress) car.maxProgress = car.totalProgress;
    car.offTrack = near.dist > HALF_W - 4;

    // wrong way: moving backwards along the track while going fast
    if (car.speed > 80 && delta < -1) car.wrongWay += dt; else car.wrongWay = Math.max(0, car.wrongWay - dt * 2);

    var maxSpd = car.offTrack ? OFF_MAX : MAX_SPEED;
    if (input.throttle) car.speed += (car.offTrack ? 130 : 300) * dt;
    if (input.brake) car.speed -= 520 * dt;
    if (input.handbrake) car.speed -= 750 * dt;
    car.speed -= car.speed * (car.offTrack ? 0.9 : 0.22) * dt; // drag, heavy on grass
    if (car.speed < 0) car.speed = Math.max(car.speed, -90);  // limited reverse
    if (car.speed > maxSpd) car.speed = Math.max(maxSpd, car.speed - 600 * dt);

    var steerAuthority = Math.min(1, Math.abs(car.speed) / 110) * (car.speed < 0 ? -1 : 1);
    var steerRate = 2.9 / (1 + Math.abs(car.speed) / 520) * (input.handbrake ? 1.7 : 1);
    car.angle += input.steer * steerRate * steerAuthority * dt;

    car.x += Math.cos(car.angle) * car.speed * dt;
    car.y += Math.sin(car.angle) * car.speed * dt;

    // walls: the tyre line. Only when the car is just outside the edge; deep in
    // the grass there is no wall, just slow going.
    var near2 = nearestSample(car.x, car.y, car.sampleIdx);
    if (near2.dist > HALF_W - 8 && near2.dist < HALF_W + 40) {
      var p = pts[near2.idx], n = norm[near2.idx];
      var over = near2.dist - (HALF_W - 8);
      var side = ((car.x - p.x) * n.x + (car.y - p.y) * n.y) > 0 ? 1 : -1;
      car.x -= n.x * side * over;
      car.y -= n.y * side * over;
      if (Math.abs(car.speed) > 60) {
        car.speed *= 0.55;
        if (car.isPlayer) beep(140, 0.12, 0.12);
      } else {
        car.speed *= 0.8;
      }
    }
    if (car.speed > car.topSpeed) car.topSpeed = car.speed;

    // checkpoints then finish line: a lap only counts in order
    if (!car.finished) {
      var lapBase = (car.lap - 1) * N;
      var cpAt = [0.25, 0.5, 0.75];
      while (car.nextCp < 3 && car.maxProgress >= lapBase + cpAt[car.nextCp] * N) {
        car.nextCp++;
        if (car.isPlayer) { flashMsg = 'CHECKPOINT ' + car.nextCp + ' / 3'; flashT = 1.1; beep(660, 0.12, 0.12); }
      }
      if (car.nextCp === 3 && car.maxProgress >= lapBase + N) {
        var lapTime = raceTime - car.lapStartTime;
        car.lastLap = lapTime;
        if (car.bestLap === null || lapTime < car.bestLap) car.bestLap = lapTime;
        if (car.lap >= 3) {
          car.finished = true;
          car.finishTime = raceTime;
          if (car.isPlayer) { beep(880, 0.3, 0.18); setTimeout(function () { beep(1174, 0.4, 0.18); }, 160); }
        } else {
          car.lap++;
          car.lapStartTime = raceTime;
          car.nextCp = 0;
          if (car.isPlayer) {
            flashMsg = car.lap === 3 ? 'FINAL LAP' : 'LAP ' + car.lap + ' / 3';
            flashT = 1.4; beep(880, 0.18, 0.15);
          }
        }
      }
    }
  }

  // ---------- AI and autopilot: follow the racing line ----------
  function aiInput(car, dt) {
    var look = (car.sampleIdx + 16) % N;
    var tx = pts[look].x + norm[look].x * car.lateral;
    var ty = pts[look].y + norm[look].y * car.lateral;
    var want = Math.atan2(ty - car.y, tx - car.x);
    var diff = want - car.angle;
    while (diff > Math.PI) diff -= 2 * Math.PI;
    while (diff < -Math.PI) diff += 2 * Math.PI;
    var steer = Math.max(-1, Math.min(1, diff * 2.4));
    var maxCurv = 0;
    for (var s = 4; s < 30; s++) {
      var c = curv[(car.sampleIdx + s) % N];
      if (c > maxCurv) maxCurv = c;
    }
    var target = Math.max(150, Math.min(MAX_SPEED, Math.sqrt(1150 / Math.max(maxCurv, 0.0004)))) * car.factor;
    return {
      steer: steer,
      throttle: car.speed < target ? 1 : 0,
      brake: car.speed > target + 35 ? 1 : 0,
      handbrake: 0
    };
  }

  function playerInput() {
    var up = keys['ArrowUp'] || keys['KeyW'];
    var down = keys['ArrowDown'] || keys['KeyS'];
    var left = keys['ArrowLeft'] || keys['KeyA'];
    var right = keys['ArrowRight'] || keys['KeyD'];
    return {
      steer: (left ? -1 : 0) + (right ? 1 : 0),
      throttle: up ? 1 : 0,
      brake: down ? 1 : 0,
      handbrake: keys['Space'] ? 1 : 0
    };
  }

  // ---------- position ----------
  function positionOf(car) {
    var pos = 1;
    for (var i = 0; i < cars.length; i++) {
      if (cars[i] === car) continue;
      var a = cars[i].finished ? 1e9 + (1e6 - (cars[i].finishTime || 0)) : cars[i].maxProgress;
      var b = car.finished ? 1e9 + (1e6 - (car.finishTime || 0)) : car.maxProgress;
      if (a > b) pos++;
    }
    return pos;
  }

  // ---------- formatting ----------
  function fmt(t) {
    if (t === null || t === undefined || !isFinite(t)) return '--:--.--';
    var m = Math.floor(t / 60), s = t - m * 60;
    return m + ':' + (s < 10 ? '0' : '') + s.toFixed(2);
  }
  function kmh(car) { return Math.round(Math.max(0, car.speed) * 0.55); }

  // ---------- drawing ----------
  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawTrack() {
    // grass with mow stripes and patches
    ctx.fillStyle = '#3d9a49';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(255,255,255,0.05)';
    for (var s = 0; s < W; s += 120) ctx.fillRect(s, 0, 60, H);
    for (var i = 0; i < grassPatches.length; i++) {
      var gp = grassPatches[i];
      ctx.fillStyle = gp.light ? 'rgba(255,255,255,0.06)' : 'rgba(0,60,0,0.10)';
      ctx.beginPath(); ctx.arc(gp.x, gp.y, gp.r, 0, Math.PI * 2); ctx.fill();
    }

    // asphalt
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (var j = 1; j < N; j++) ctx.lineTo(pts[j].x, pts[j].y);
    ctx.closePath();
    ctx.strokeStyle = '#3a3f47'; ctx.lineWidth = HALF_W * 2; ctx.stroke();
    ctx.strokeStyle = '#434954'; ctx.lineWidth = HALF_W * 2 - 10; ctx.stroke();

    // kerbs on the hard corners
    for (var k = 0; k < kerbs.length; k++) {
      var idx = kerbs[k];
      var block = Math.floor(idx / 3) % 2 === 0;
      ctx.fillStyle = block ? '#e5322b' : '#f5f5f5';
      for (var side = -1; side <= 1; side += 2) {
        var nx = pts[idx].x + norm[idx].x * side * (HALF_W - 4);
        var ny = pts[idx].y + norm[idx].y * side * (HALF_W - 4);
        ctx.save();
        ctx.translate(nx, ny);
        ctx.rotate(Math.atan2(tang[idx].y, tang[idx].x));
        ctx.fillRect(-4, -5, 8, 10);
        ctx.restore();
      }
    }

    // white edge lines
    ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 3;
    for (var e = -1; e <= 1; e += 2) {
      ctx.beginPath();
      for (var m = 0; m <= N; m++) {
        var q = pts[m % N], nn = norm[m % N];
        var ex = q.x + nn.x * e * (HALF_W - 7), ey = q.y + nn.y * e * (HALF_W - 7);
        if (m === 0) ctx.moveTo(ex, ey); else ctx.lineTo(ex, ey);
      }
      ctx.stroke();
    }

    // dashed centre line
    ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 3;
    ctx.setLineDash([18, 26]);
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (var d2 = 1; d2 < N; d2++) ctx.lineTo(pts[d2].x, pts[d2].y);
    ctx.closePath(); ctx.stroke();
    ctx.setLineDash([]);

    // direction chevrons
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    for (var c = 0; c < N; c += 60) {
      ctx.save();
      ctx.translate(pts[c].x, pts[c].y);
      ctx.rotate(Math.atan2(tang[c].y, tang[c].x));
      ctx.beginPath();
      ctx.moveTo(10, 0); ctx.lineTo(-6, -9); ctx.lineTo(-6, 9); ctx.closePath(); ctx.fill();
      ctx.restore();
    }

    // checkered start / finish line across the track at sample 0
    var p0 = pts[0], n0 = norm[0], t0 = tang[0];
    var cell = (HALF_W * 2) / 8, rows = 2, cw = 9;
    for (var r = 0; r < rows; r++) {
      for (var cc = 0; cc < 8; cc++) {
        ctx.fillStyle = (r + cc) % 2 === 0 ? '#111111' : '#ffffff';
        var bx = p0.x + n0.x * (-HALF_W + cc * cell) + t0.x * (r * cw - cw);
        var by = p0.y + n0.y * (-HALF_W + cc * cell) + t0.y * (r * cw - cw);
        ctx.save();
        ctx.translate(bx, by);
        ctx.rotate(Math.atan2(t0.y, t0.x));
        ctx.fillRect(0, 0, cw, cell);
        ctx.restore();
      }
    }

    // start gantry posts at the line (the banner sign sits on the grandstand,
    // so no sign ever covers a car on the grid)
    ctx.fillStyle = '#22262e';
    ctx.fillRect(p0.x + n0.x * (HALF_W + 2) - 4, p0.y + n0.y * (HALF_W + 2) - 4, 8, 8);
    ctx.fillRect(p0.x - n0.x * (HALF_W + 2) - 4, p0.y - n0.y * (HALF_W + 2) - 4, 8, 8);
  }

  function drawScenery() {
    // tyre walls outside the hard corners
    ctx.fillStyle = '#23262c';
    for (var k = 0; k < kerbs.length; k += 2) {
      var idx = kerbs[k];
      var side = curv[idx] > 0 ? 1 : -1;
      // outside of the bend: use the normal that points away from the turn centre
      var tx = pts[idx].x + norm[idx].x * side * (HALF_W + 12);
      var ty = pts[idx].y + norm[idx].y * side * (HALF_W + 12);
      ctx.beginPath(); ctx.arc(tx, ty, 7, 0, Math.PI * 2); ctx.fill();
    }
    // trees
    for (var i = 0; i < trees.length; i++) {
      var tr = trees[i];
      ctx.fillStyle = '#7a5230';
      ctx.fillRect(tr.x - 2, tr.y - 2, 4, 6);
      ctx.fillStyle = tr.shade > 0.5 ? '#1f7a2e' : '#2a9a3a';
      ctx.beginPath(); ctx.arc(tr.x, tr.y - 4, tr.r, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.14)';
      ctx.beginPath(); ctx.arc(tr.x - tr.r * 0.3, tr.y - 4 - tr.r * 0.3, tr.r * 0.45, 0, Math.PI * 2); ctx.fill();
    }
    // grandstand under the start straight, with the race name on its roof
    ctx.save();
    ctx.fillStyle = '#5b6470';
    roundRect(470, 668, 340, 44, 6); ctx.fill();
    ctx.fillStyle = '#ffd23e';
    ctx.fillRect(470, 668, 340, 18);
    ctx.fillStyle = '#1a1200';
    ctx.font = 'bold 13px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('SUNSET SPRINT  -  GRANDSTAND', 640, 681);
    ctx.fillStyle = '#39404c';
    for (var row = 0; row < 2; row++) ctx.fillRect(478, 692 + row * 11, 324, 8);
    var crowd = ['#ffd23e', '#e5322b', '#2563eb', '#ffffff', '#f97316', '#16a34a'];
    for (var c2 = 0; c2 < 40; c2++) {
      ctx.fillStyle = crowd[c2 % crowd.length];
      ctx.beginPath();
      ctx.arc(486 + (c2 % 20) * 16, 696 + Math.floor(c2 / 20) * 11, 3.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawCar(car) {
    ctx.save();
    ctx.translate(car.x, car.y);
    ctx.rotate(car.angle);
    // shadow
    ctx.fillStyle = 'rgba(0,0,0,0.30)';
    roundRect(-CAR_LEN / 2 + 2, -CAR_WID / 2 + 3, CAR_LEN, CAR_WID, 7); ctx.fill();
    // body
    ctx.fillStyle = car.color;
    roundRect(-CAR_LEN / 2, -CAR_WID / 2, CAR_LEN, CAR_WID, 7); ctx.fill();
    // nose stripe
    ctx.fillStyle = car.stripe;
    ctx.fillRect(-CAR_LEN / 2 + 4, -3, CAR_LEN - 8, 6);
    // windshield and roof
    ctx.fillStyle = '#1c2733';
    roundRect(2, -6, 9, 12, 3); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    roundRect(-8, -6, 7, 12, 3); ctx.fill();
    // spoiler
    ctx.fillStyle = '#14181f';
    ctx.fillRect(-CAR_LEN / 2 - 2, -CAR_WID / 2 - 1, 4, CAR_WID + 2);
    // headlights
    ctx.fillStyle = '#fff6b0';
    ctx.fillRect(CAR_LEN / 2 - 2, -7, 2, 4);
    ctx.fillRect(CAR_LEN / 2 - 2, 3, 2, 4);
    ctx.restore();
  }

  // Name tags, drawn in their own pass so they can be de-overlapped: YOU
  // first, then rivals top to bottom. A label is pushed down until it
  // clears every label already placed; a rival label pushed too far is
  // hidden instead of stacking unreadably on another label.
  function drawLabels() {
    var placed = [];
    var ordered = cars.slice().sort(function (a, b) {
      if (a.isPlayer !== b.isPlayer) return a.isPlayer ? -1 : 1;
      return a.y - b.y;
    });
    ctx.font = 'bold 11px Arial, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    for (var i = 0; i < ordered.length; i++) {
      var car = ordered[i];
      var w = ctx.measureText(car.name).width + 6;
      var baseY = car.y - CAR_WID / 2 - 5;
      var ly = baseY, hidden = false;
      for (var t = 0; t < 12; t++) {
        var clash = false;
        for (var p = 0; p < placed.length; p++) {
          var b = placed[p];
          if (Math.abs(car.x - b.x) < (w + b.w) / 2 && Math.abs(ly - b.y) < 14) { clash = true; break; }
        }
        if (!clash) break;
        ly += 14;
        if (!car.isPlayer && ly - baseY > 56) { hidden = true; break; }
      }
      if (hidden) continue;
      placed.push({ x: car.x, y: ly, w: w });
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillText(car.name, car.x + 1, ly + 1);
      ctx.fillStyle = car.isPlayer ? '#ffd23e' : '#ffffff';
      ctx.fillText(car.name, car.x, ly);
    }
  }

  function drawHUD() {
    var p = player();
    var pos = positionOf(p);
    // top left race panel
    ctx.fillStyle = 'rgba(10,14,24,0.72)';
    roundRect(14, 12, 250, 128, 10); ctx.fill();
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#ffd23e';
    ctx.font = 'bold 30px Arial, sans-serif';
    ctx.fillText('LAP ' + Math.min(p.lap, 3) + '/3', 28, 46);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 20px Arial, sans-serif';
    ctx.fillText('POS  ' + pos + '/4', 150, 46);
    ctx.font = '17px Arial, sans-serif';
    ctx.fillStyle = '#d5dae6';
    ctx.fillText('TIME  ' + fmt(raceTime), 28, 74);
    ctx.fillText('BEST LAP  ' + fmt(p.bestLap), 28, 98);
    if (p.lastLap !== null) {
      ctx.fillText('LAST LAP  ' + fmt(p.lastLap), 28, 122);
    }

    // speedometer bottom right
    var cx = W - 105, cy = H - 105;
    ctx.fillStyle = 'rgba(10,14,24,0.72)';
    ctx.beginPath(); ctx.arc(cx, cy, 88, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#ffd23e'; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.arc(cx, cy, 88, 0, Math.PI * 2); ctx.stroke();
    var frac = Math.max(0, p.speed) / MAX_SPEED;
    ctx.strokeStyle = '#e5322b'; ctx.lineWidth = 9;
    ctx.beginPath(); ctx.arc(cx, cy, 76, -Math.PI * 0.75, -Math.PI * 0.75 + frac * Math.PI * 1.5); ctx.stroke();
    // needle
    var na = -Math.PI * 0.75 + frac * Math.PI * 1.5;
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(na) * 62, cy + Math.sin(na) * 62); ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 40px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(String(kmh(p)), cx, cy + 8);
    ctx.font = 'bold 14px Arial, sans-serif';
    ctx.fillStyle = '#ffd23e';
    ctx.fillText('km/h', cx, cy + 32);
    ctx.font = '12px Arial, sans-serif';
    ctx.fillStyle = '#d5dae6';
    ctx.fillText('SPEED', cx, cy - 44);

    // speed bar under the dial
    ctx.fillStyle = 'rgba(10,14,24,0.72)';
    roundRect(W - 260, H - 22, 246, 12, 6); ctx.fill();
    ctx.fillStyle = '#ffd23e';
    roundRect(W - 260, H - 22, Math.max(8, 246 * frac), 12, 6); ctx.fill();

    // checkpoint dots top centre
    for (var cp = 0; cp < 3; cp++) {
      ctx.beginPath();
      ctx.arc(W / 2 - 24 + cp * 24, 26, 8, 0, Math.PI * 2);
      ctx.fillStyle = cp < p.nextCp ? '#ffd23e' : 'rgba(255,255,255,0.25)';
      ctx.fill();
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2; ctx.stroke();
    }
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 12px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('CHECKPOINTS', W / 2, 48);

    // flash message
    if (flashT > 0) {
      ctx.globalAlpha = Math.min(1, flashT);
      ctx.fillStyle = '#ffd23e';
      ctx.font = 'bold 34px Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(flashMsg, W / 2, 120);
      ctx.globalAlpha = 1;
    }

    // wrong way warning
    if (p.wrongWay > 0.8 && state === 'race') {
      ctx.fillStyle = '#e5322b';
      ctx.font = 'bold 34px Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('WRONG WAY!', W / 2, 160);
    }

    // countdown
    if (state === 'countdown') {
      var n = Math.ceil(countdownT);
      ctx.fillStyle = 'rgba(10,14,24,0.45)';
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#ffd23e';
      ctx.font = 'bold 120px Arial, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(n > 0 ? String(n) : 'GO!', W / 2, H / 2 - 40);
      if (n > 0) {
        ctx.font = 'bold 26px Arial, sans-serif';
        ctx.fillStyle = '#ffffff';
        ctx.fillText('Get ready...', W / 2, H / 2 + 60);
      }
      ctx.textBaseline = 'alphabetic';
    }
  }

  function draw() {
    drawTrack();
    drawScenery();
    // draw rivals first, player last so the player car is on top
    var order = cars.slice().sort(function (a, b) { return (a.isPlayer ? 1 : 0) - (b.isPlayer ? 1 : 0); });
    for (var i = 0; i < order.length; i++) drawCar(order[i]);
    drawLabels();
    if (state !== 'menu') drawHUD();
  }

  // ---------- game flow ----------
  var menuEl = document.getElementById('menu');
  var resultsEl = document.getElementById('results');
  var pausedEl = document.getElementById('paused');

  function show(el, on) { el.classList.toggle('hidden', !on); }

  function startRace() {
    ensureAudio();
    resetRace();
    show(menuEl, false); show(resultsEl, false); show(pausedEl, false);
    state = 'countdown';
    countdownT = 3.0; lastCount = 4;
    beep(440, 0.15, 0.15);
  }

  function finishRace() {
    state = 'finished';
    var p = player();
    var pos = positionOf(p);
    document.getElementById('resultTitle').textContent = pos === 1 ? 'YOU WIN!' : 'FINISH!';
    document.getElementById('resultLine').textContent =
      pos === 1 ? 'First across the line. Sunset champion.' : 'You finished ' + pos + ' of 4. Race again and chase the win.';
    document.getElementById('resPos').textContent = pos + ' / 4';
    document.getElementById('resTotal').textContent = fmt(p.finishTime);
    document.getElementById('resBest').textContent = fmt(p.bestLap);
    document.getElementById('resTop').textContent = kmh({ speed: p.topSpeed }) + ' km/h';
    show(resultsEl, true);
    if (engineGain) engineGain.gain.value = 0;
  }

  function togglePause() {
    if (state === 'race') { state = 'paused'; show(pausedEl, true); }
    else if (state === 'paused') { state = 'race'; show(pausedEl, false); }
  }

  document.getElementById('startBtn').addEventListener('click', startRace);
  document.getElementById('againBtn').addEventListener('click', startRace);
  document.getElementById('resumeBtn').addEventListener('click', togglePause);
  document.getElementById('soundBtn').addEventListener('click', function () { setMuted(!muted); });

  window.addEventListener('keydown', function (e) {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].indexOf(e.code) >= 0) e.preventDefault();
    keys[e.code] = true;
    if (e.code === 'KeyR' && (state === 'race' || state === 'paused' || state === 'finished')) startRace();
    if (e.code === 'KeyP') togglePause();
    if (e.code === 'KeyM') setMuted(!muted);
    if (e.code === 'Enter' && state === 'menu') startRace();
    if (e.code === 'Enter' && state === 'finished') startRace();
  });
  window.addEventListener('keyup', function (e) { keys[e.code] = false; });
  window.addEventListener('blur', function () { keys = {}; });

  // ---------- main loop ----------
  var last = performance.now();
  function frame(now) {
    var dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (!shotMode) {
      if (state === 'countdown') {
        countdownT -= dt;
        var n = Math.ceil(countdownT);
        if (n !== lastCount && n > 0) { lastCount = n; beep(440, 0.15, 0.15); }
        if (countdownT <= 0) {
          state = 'race';
          flashMsg = 'GO!'; flashT = 1.0;
          beep(880, 0.3, 0.18);
        }
      } else if (state === 'race') {
        raceTime += dt;
        stepCar(player(), playerInput(), dt);
        for (var i = 1; i < cars.length; i++) stepCar(cars[i], aiInput(cars[i], dt), dt);
        if (flashT > 0) flashT -= dt;
        if (player().finished) finishRace();
        // engine hum follows speed
        if (engineOsc && engineGain && !muted) {
          engineOsc.frequency.value = 55 + Math.abs(player().speed) * 0.55;
          engineGain.gain.value = 0.035 + Math.abs(player().speed) / MAX_SPEED * 0.03;
        }
      } else if (state === 'finished') {
        // coast to a stop so the speedometer reads 0 on the results screen
        var pp = player();
        if (pp.speed > 0) pp.speed = Math.max(0, pp.speed - 500 * dt);
      }
    }
    draw();
    requestAnimationFrame(frame);
  }

  // ---------- deterministic screenshot staging ----------
  // ?shot=start | mid | battle | finish : play the real rules forward with an
  // autopilot driving the player, then freeze the frame. Same code as the game.
  function runSim(seconds, stopFn) {
    var steps = Math.floor(seconds * 60);
    var dt = 1 / 60;
    for (var s = 0; s < steps; s++) {
      raceTime += dt;
      stepCar(player(), aiInput(player(), dt), dt);
      for (var i = 1; i < cars.length; i++) stepCar(cars[i], aiInput(cars[i], dt), dt);
      if (player().finished) break;
      if (stopFn && stopFn()) break;
    }
  }

  function stageShot(name) {
    shotMode = true;
    show(menuEl, false); show(resultsEl, false); show(pausedEl, false);
    resetRace();
    if (name === 'start') {
      state = 'countdown';
      countdownT = 0; // frozen on the GO moment, cars on the grid
      return;
    }
    state = 'race';
    if (name === 'mid') {
      runSim(90, function () {
        return player().lap === 2 && player().sampleIdx > N * 0.30 && player().sampleIdx < N * 0.62;
      });
    } else if (name === 'battle') {
      runSim(90, function () {
        if (player().lap < 2) return false;
        for (var i = 1; i < cars.length; i++) {
          var d = Math.hypot(cars[i].x - player().x, cars[i].y - player().y);
          if (d < 190) return true;
        }
        return false;
      });
      // guarantee a close fight for the frame: bring the nearest rival alongside
      var nearest = null, nd = Infinity;
      for (var j = 1; j < cars.length; j++) {
        var dd = Math.hypot(cars[j].x - player().x, cars[j].y - player().y);
        if (dd < nd) { nd = dd; nearest = cars[j]; }
      }
      if (nearest && nd > 170) {
        var ahead = (player().sampleIdx + 26) % N;
        nearest.x = pts[ahead].x + norm[ahead].x * -24;
        nearest.y = pts[ahead].y + norm[ahead].y * -24;
        nearest.angle = Math.atan2(tang[ahead].y, tang[ahead].x);
        nearest.sampleIdx = ahead;
        nearest.speed = player().speed;
      }
    } else if (name === 'finish') {
      runSim(240, function () { return player().finished; });
      if (player().finished) {
        state = 'finished';
        player().speed = 0; // stopped at the line, so the dial reads 0 km/h
        finishRace();
      }
    }
  }

  // ---------- boot ----------
  resetRace();
  var params = new URLSearchParams(window.location.search);
  var shot = params.get('shot');
  if (shot) {
    stageShot(shot);
  } else {
    state = 'menu';
    draw();
  }
  requestAnimationFrame(frame);

  // test hooks for playtesting (not part of the visible game)
  window.__game = {
    get state() { return state; },
    get cars() { return cars; },
    get raceTime() { return raceTime; },
    player: player,
    positionOf: positionOf,
    startRace: startRace,
    stageShot: stageShot,
    fmt: fmt
  };
})();
