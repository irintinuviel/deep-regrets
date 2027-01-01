/**
 * Efekty rozgrywki: dźwięki (syntezowane w przeglądarce, bez plików), cząstki,
 * ruch kart i czerwony ekran przy Regret. `Fx.onState` porównuje kolejne stany
 * gry, więc efekty widzą wszyscy gracze, a nie tylko wykonujący akcję.
 */
const Fx = (() => {
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const settings = { muted: localStorage.getItem('fxMuted') === '1', volume: Number(localStorage.getItem('fxVolume') ?? 0.6) };

  // ── Dźwięk ──────────────────────────────────────────────────────────────
  let ctx = null;
  let master = null;
  let noiseBuffer = null;
  let sea = null;
  const lastPlayed = {};

  function applyVolume() {
    if (master) master.gain.setTargetAtTime(settings.muted ? 0 : settings.volume, ctx.currentTime, 0.03);
  }

  /** Przeglądarka pozwala grać dopiero po pierwszym kliknięciu gracza. */
  function unlock() {
    if (!ctx) {
      ctx = new AudioContext();
      master = ctx.createGain();
      master.gain.value = settings.muted ? 0 : settings.volume;
      const limiter = ctx.createDynamicsCompressor();
      master.connect(limiter).connect(ctx.destination);
      noiseBuffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === 'suspended') ctx.resume();
  }

  function envelope(gain, at, attack, length) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(gain, at + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, at + length);
    g.connect(master);
    return g;
  }

  function tone(at, freq, length, gain, { type = 'sine', to = freq, attack = 0.005, lowpass = 0 } = {}) {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, at);
    osc.frequency.exponentialRampToValueAtTime(to, at + length);
    let out = osc;
    if (lowpass) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = lowpass;
      out = osc.connect(f);
    }
    out.connect(envelope(gain, at, attack, length));
    osc.start(at);
    osc.stop(at + length + 0.05);
  }

  function noise(at, length, gain, { filter = 'bandpass', from = 1000, to = from, q = 1, attack = 0.005 } = {}) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = filter;
    f.Q.value = q;
    f.frequency.setValueAtTime(from, at);
    f.frequency.exponentialRampToValueAtTime(to, at + length);
    src.connect(f).connect(envelope(gain, at, attack, length));
    src.start(at, Math.random());
    src.stop(at + length + 0.05);
  }

  const bell = (at, base, gain, length) => [1, 2.41, 3.9, 5.3].forEach((k, i) => tone(at, base * k, length / (1 + i * 0.7), gain / (1 + i * 1.4)));
  const bubbles = (at, count, gain, step = 0.07) => {
    for (let i = 0; i < count; i++) {
      const f = 260 + Math.random() * 500;
      tone(at + i * step + Math.random() * 0.03, f, 0.09, gain, { to: f * 1.9 });
    }
  };

  const SOUNDS = {
    regret(t, v) {
      tone(t, 104, 1.5, 0.3 * v, { type: 'sawtooth', to: 48, lowpass: 420, attack: 0.02 });
      tone(t, 110.5, 1.5, 0.24 * v, { type: 'sawtooth', to: 51, lowpass: 420, attack: 0.02 });
      tone(t + 0.05, 311, 1.1, 0.07 * v, { to: 294 });
      tone(t + 0.05, 329, 1.1, 0.07 * v, { to: 278 });
      for (const beat of [0.1, 0.32, 0.95, 1.17]) tone(t + beat, 72, 0.17, 0.55 * v, { to: 38 });
    },
    relief(t, v) { [392, 494, 587].forEach((f, i) => tone(t + i * 0.09, f, 0.7, 0.1 * v, { attack: 0.04 })); },
    reveal(t, v) {
      noise(t, 0.32, 0.22 * v, { from: 500, to: 2600, attack: 0.12 });
      tone(t + 0.24, 520, 0.4, 0.12 * v);
    },
    foul(t, v) {
      SOUNDS.reveal(t, v);
      tone(t + 0.24, 185, 0.9, 0.12 * v, { type: 'triangle', to: 170 });
      tone(t + 0.24, 262, 0.9, 0.09 * v, { type: 'triangle', to: 248 });
    },
    caught(t, v) {
      noise(t, 0.55, 0.5 * v, { filter: 'lowpass', from: 3600, to: 320 });
      noise(t + 0.05, 0.4, 0.14 * v, { from: 4200, to: 2200, q: 2 });
      [330, 440, 554, 740].forEach((f, i) => tone(t + 0.22 + i * 0.075, f, 0.45, 0.13 * v, { type: 'triangle' }));
    },
    escaped(t, v) {
      noise(t, 0.35, 0.22 * v, { filter: 'lowpass', from: 1800, to: 240 });
      tone(t + 0.1, 330, 0.5, 0.1 * v, { type: 'triangle', to: 150 });
      bubbles(t + 0.15, 5, 0.06 * v);
    },
    dive(t, v) {
      tone(t, 210, 1.1, 0.22 * v, { to: 52, attack: 0.05 });
      noise(t, 1, 0.24 * v, { filter: 'lowpass', from: 1700, to: 160, attack: 0.06 });
      bubbles(t + 0.25, 11, 0.07 * v);
    },
    dice(t, v) {
      let at = t;
      for (let i = 0; i < 7; i++) {
        noise(at, 0.045, (0.9 - i * 0.1) * v, { from: 1500 + Math.random() * 1700, q: 5 });
        at += 0.04 + i * 0.012 + Math.random() * 0.02;
      }
    },
    coins(t, v) { [0, 0.07, 0.16].forEach((d, i) => bell(t + d, 1650 + i * 210, 0.07 * v, 0.4)); },
    pay(t, v) { [0, 0.08].forEach((d, i) => bell(t + d, 1180 - i * 190, 0.06 * v, 0.26)); },
    dink(t, v) {
      tone(t, 240, 0.09, 0.3 * v, { to: 900 });
      noise(t + 0.07, 0.05, 0.2 * v, { from: 2400 });
    },
    turn(t, v) { bell(t, 587, 0.17 * v, 1.3); bell(t + 0.24, 587, 0.13 * v, 1.5); },
    day(t, v) {
      tone(t, 98, 1.7, 0.2 * v, { type: 'sawtooth', lowpass: 360, attack: 0.16 });
      tone(t, 131, 1.7, 0.14 * v, { type: 'sawtooth', lowpass: 360, attack: 0.16 });
      noise(t + 0.3, 2.4, 0.13 * v, { filter: 'lowpass', from: 420, to: 1300, attack: 1.1 });
    },
    win(t, v) {
      [[0, 294], [0.16, 370], [0.32, 440], [0.52, 370], [0.68, 587]].forEach(([d, f]) => {
        tone(t + d, f, 0.75, 0.15 * v, { type: 'triangle' });
        tone(t + d, f / 2, 0.75, 0.1 * v);
      });
    },
    lose(t, v) { [330, 294, 247, 196].forEach((f, i) => tone(t + i * 0.24, f, 0.7, 0.13 * v, { type: 'triangle' })); },
    /** Coś dużego wyskakuje z wody: narastający pomruk, uderzenie i plusk. */
    surge(t, v) {
      tone(t, 45, 0.42, 0.4 * v, { type: 'sawtooth', to: 130, lowpass: 300, attack: 0.2 });
      noise(t, 0.4, 0.22 * v, { filter: 'lowpass', from: 200, to: 1500, attack: 0.3 });
      tone(t + 0.36, 120, 0.5, 0.5 * v, { to: 40 });
      noise(t + 0.36, 0.9, 0.55 * v, { filter: 'lowpass', from: 4200, to: 300 });
      noise(t + 0.7, 0.7, 0.12 * v, { from: 3800, to: 1800, q: 2 });
    },
    click(t, v) { noise(t, 0.025, 0.09 * v, { from: 1900, q: 3 }); },
  };

  function play(name, loudness = 1) {
    if (!ctx || settings.muted || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    if (now - (lastPlayed[name] ?? -1) < 0.12) return; // kilka patchy naraz to jeden dźwięk
    lastPlayed[name] = now;
    SOUNDS[name](now + 0.01, loudness);
  }

  /** Cichy szum morza: im głębiej, tym ciemniejszy. W Porcie prawie go nie słychać. */
  function setSea(level, cutoff) {
    if (!ctx) return;
    if (!sea) {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuffer;
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      const gain = ctx.createGain();
      gain.gain.value = 0;
      const swell = ctx.createOscillator();
      const swellDepth = ctx.createGain();
      swell.frequency.value = 0.11;
      swellDepth.gain.value = 90;
      swell.connect(swellDepth).connect(filter.frequency);
      src.connect(filter).connect(gain).connect(master);
      src.start();
      swell.start();
      sea = { filter, gain };
    }
    sea.gain.gain.setTargetAtTime(level, ctx.currentTime, 0.8);
    sea.filter.frequency.setTargetAtTime(cutoff, ctx.currentTime, 0.8);
  }

  // ── Obraz ───────────────────────────────────────────────────────────────
  const layer = document.createElement('div');
  layer.id = 'fxLayer';
  layer.setAttribute('aria-hidden', 'true');
  layer.innerHTML = '<div id="fxMadness"></div><div id="fxRegret"></div><canvas></canvas>';
  document.body.appendChild(layer);
  const canvas = layer.querySelector('canvas');
  const paint = canvas.getContext('2d');
  let particles = [];
  let running = false;

  function frame() {
    paint.clearRect(0, 0, canvas.width, canvas.height);
    particles = particles.filter((p) => (p.life -= 1 / 60) > 0);
    for (const p of particles) {
      p.vy += p.gravity;
      p.x += p.vx;
      p.y += p.vy;
      paint.globalAlpha = Math.min(1, p.life * 2);
      paint.beginPath();
      paint.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      if (p.hollow) {
        paint.strokeStyle = p.color;
        paint.lineWidth = 2;
        paint.stroke();
      } else {
        paint.fillStyle = p.color;
        paint.fill();
      }
    }
    running = particles.length > 0;
    if (running) requestAnimationFrame(frame);
    else paint.clearRect(0, 0, canvas.width, canvas.height);
  }

  function burst(x, y, count, colors, { speed = 6, lift = 5, gravity = 0.28, size = 5, life = 1, hollow = false, spread = 20 } = {}) {
    if (calm.matches) return;
    if (!running) {
      canvas.width = innerWidth;
      canvas.height = innerHeight;
    }
    for (let i = 0; i < count; i++) {
      particles.push({
        x: x + (Math.random() - 0.5) * spread, y,
        vx: (Math.random() - 0.5) * speed * 2, vy: -Math.random() * speed - lift * Math.random(),
        gravity, r: 1.5 + Math.random() * size, life: life * (0.5 + Math.random() * 0.7),
        color: colors[i % colors.length], hollow,
      });
    }
    if (!running) {
      running = true;
      requestAnimationFrame(frame);
    }
  }

  const center = (rect) => [rect.left + rect.width / 2, rect.top + rect.height / 2];
  const visibleRect = (el) => {
    const rect = el?.getBoundingClientRect();
    return rect && rect.width > 0 ? rect : null;
  };
  const playerCard = (id) => document.querySelector(`.player-card[data-player-id="${id}"]`);
  const shoalEl = (i) => document.querySelectorAll('#seaBoard .shoals > *')[i];

  // renderState buduje planszę od nowa, więc trwająca animacja karty musi
  // przejść na nowy element w tym samym miejscu odtwarzania.
  let cardAnimations = [];
  function animateCard(find, keyframes, duration) {
    if (calm.matches) return;
    cardAnimations.push({ find, keyframes, duration, start: performance.now() });
  }
  function resumeCardAnimations() {
    const now = performance.now();
    cardAnimations = cardAnimations.filter((a) => now - a.start < a.duration);
    for (const a of cardAnimations) {
      const el = a.find();
      if (!el || a.el === el) continue;
      a.el = el;
      el.animate(a.keyframes, { duration: a.duration, easing: 'ease-out' }).currentTime = now - a.start;
    }
  }

  function shake(strength) {
    if (calm.matches) return;
    const steps = [1, -0.9, 0.7, -0.5, 0.3, 0].map((k, i) => ({ transform: `translate(${k * strength}px, ${(i % 2 ? -k : k) * strength * 0.5}px)` }));
    for (const id of ['seaBoard', 'players', 'portPanel']) document.getElementById(id)?.animate([{ transform: 'none' }, ...steps], { duration: 480 });
  }

  function floatText(id, text, kind) {
    const rect = visibleRect(playerCard(id));
    if (!rect) return;
    const el = document.createElement('div');
    el.className = `fx-float ${kind}`;
    el.textContent = text;
    el.style.left = `${rect.left + rect.width * 0.6}px`;
    const stacked = layer.querySelectorAll(`.fx-float[data-player="${id}"]`).length;
    el.dataset.player = id;
    el.style.top = `${Math.max(70, rect.top + rect.height * 0.25) + stacked * 34}px`;
    layer.appendChild(el);
    const rise = calm.matches ? 0 : -60;
    el.animate([
      { opacity: 0, transform: 'translate(-50%, 10px) scale(0.7)' },
      { opacity: 1, transform: 'translate(-50%, 0) scale(1.15)', offset: 0.2 },
      { opacity: 1, transform: `translate(-50%, ${rise * 0.6}px) scale(1)`, offset: 0.7 },
      { opacity: 0, transform: `translate(-50%, ${rise}px) scale(1)` },
    ], { duration: 1500, easing: 'ease-out' }).onfinish = () => el.remove();
  }

  function redScreen(gained) {
    document.getElementById('fxRegret').animate(
      [{ opacity: 0 }, { opacity: Math.min(1, 0.7 + gained * 0.1), offset: 0.12 }, { opacity: 0.45, offset: 0.5 }, { opacity: 0 }],
      { duration: 1300 + Math.min(gained, 4) * 150, easing: 'ease-out' },
    );
    shake(5 + Math.min(gained, 4) * 2);
  }

  let lastFlight = -Infinity;
  const flewRecently = () => performance.now() - lastFlight < 1200;
  const noteFlight = () => { lastFlight = performance.now(); };

  function flyFish(fish, from, playerId) {
    const to = visibleRect(playerCard(playerId));
    if (!from || !to || calm.matches || flewRecently()) return;
    noteFlight();
    const img = document.createElement('img');
    img.className = 'fx-fish';
    img.src = `/assets/fish/${fish.id}.png`;
    img.alt = '';
    img.style.cssText = `left:${from.left}px; top:${from.top}px; width:${from.width}px; height:${from.height}px;`;
    layer.appendChild(img);
    const [x0, y0] = center(from);
    const [x1, y1] = center(to);
    const dx = x1 - x0;
    const dy = y1 - y0;
    img.animate([
      { transform: 'none', opacity: 1 },
      { transform: `translate(${dx * 0.35}px, ${dy * 0.35 - 110}px) scale(0.85) rotate(9deg)`, opacity: 1, offset: 0.45 },
      { transform: `translate(${dx}px, ${dy}px) scale(0.18) rotate(-6deg)`, opacity: 0.6 },
    ], { duration: 850, easing: 'ease-in-out' }).onfinish = () => img.remove();
  }

  /** Ryba, która działa sama od razu po odkryciu, wyskakuje z wody w okienku. */
  function leap(card, fish) {
    play('surge');
    if (fish.type === 'foul') play('foul', 0.7);
    if (calm.matches) return;
    card.animate([
      { transform: 'translateY(95vh) rotate(-22deg) scale(0.7)' },
      { transform: 'translateY(-9vh) rotate(9deg) scale(1.08)', offset: 0.5, easing: 'ease-in' },
      { transform: 'translateY(1.5vh) rotate(-3deg) scale(0.98)', offset: 0.78 },
      { transform: 'none' },
    ], { duration: 950, easing: 'cubic-bezier(0.2, 0.8, 0.4, 1)' });
    const colors = fish.type === 'foul' ? ['#ffffff', '#b98be0', '#6b2f8f', '#8fd8e0'] : ['#ffffff', '#bdf3fb', '#5cc3d6'];
    setTimeout(() => {
      for (const x of [0.38, 0.5, 0.62]) burst(innerWidth * x, innerHeight * 0.95, 45, colors, { speed: 8, lift: 15, size: 7, life: 1.5, spread: 160 });
      const ring = document.createElement('div');
      ring.className = `fx-ring${fish.type === 'foul' ? ' foul' : ''}`;
      layer.appendChild(ring);
      ring.animate([{ transform: 'scale(0.2)', opacity: 0.9 }, { transform: 'scale(1)', opacity: 0 }], { duration: 900, easing: 'ease-out' }).onfinish = () => ring.remove();
    }, 300);
  }

  /** Karty odsłaniane w okienku jedna po drugiej. */
  function dealCards(cards, delay = 0) {
    play('dink');
    if (calm.matches) return;
    [...cards].forEach((card, i) => card.animate(
      [{ transform: 'rotateY(90deg) scale(0.6)', opacity: 0 }, { transform: 'rotateY(-10deg) scale(1.06)', opacity: 1, offset: 0.7 }, { transform: 'none', opacity: 1 }],
      { duration: 500, delay: delay + i * 160, easing: 'ease-out', fill: 'backwards' },
    ));
  }

  // ── Porównanie stanów ───────────────────────────────────────────────────
  let before = null;
  let coinsInAir = 0;

  /** Skutki rzutu monetą (pieniądze, Regret) pokazujemy dopiero, gdy moneta upadnie. */
  function coinTossed() { coinsInAir++; }
  function coinLanded(state, myId) { if (--coinsInAir === 0) onState(state, myId); }

  function snapshot(state) {
    return {
      day: state.day,
      phase: state.phase,
      active: state.activePlayerId,
      shoals: state.shoals.map((s) => ({ name: s.revealedFishName, json: s.revealedFishJson })),
      players: new Map([...state.players.entries()].map(([id, p]) => [id, {
        regrets: p.regretCardCount, money: p.fishbucks, fish: p.handFishCount + JSON.parse(p.attachedFishJson).length, dinks: p.handDinksCount,
        mounted: p.mountedFish.length, depth: p.boatDepth, location: p.location, dice: [...p.devVisibleFreshDice],
      }])),
    };
  }

  /** Czy doszła kość albo zmieniła się wartość (a nie tylko ubyło kości). */
  function diceRolled(old, now) {
    const rest = [...old];
    return now.some((value) => {
      const i = rest.indexOf(value);
      if (i === -1) return true;
      rest.splice(i, 1);
      return false;
    });
  }

  function parseFish(json) {
    try { return JSON.parse(json); } catch (e) { return {}; }
  }

  function onState(state, myId) {
    const old = before;
    const now = snapshot(state);
    if (coinsInAir && old) {
      for (const [id, p] of now.players) {
        const was = old.players.get(id);
        if (was) Object.assign(p, { regrets: was.regrets, money: was.money });
      }
    }
    before = now;
    const mine = now.players.get(myId);
    if (mine && now.phase !== 'lobby') {
      document.getElementById('fxMadness').style.opacity = Math.min(1, Math.max(0, mine.regrets - 3) / 10);
      if (mine.location === 'sea') setSea(0.05, [900, 480, 260][mine.depth - 1] ?? 480);
      else setSea(0.015, 700);
    }
    if (!old || now.phase === 'lobby') return;

    const newDay = old.day !== now.day || old.phase === 'lobby';
    if (newDay) play('day');
    else if (now.active === myId && old.active !== myId && now.phase.startsWith('action')) play('turn');

    let catcher = null;
    for (const [id, p] of now.players) {
      const was = old.players.get(id);
      if (!was) continue;
      const isMe = id === myId;
      const loud = isMe ? 1 : 0.35;
      const gained = p.regrets - was.regrets;
      if (gained > 0) {
        if (isMe) redScreen(gained);
        play('regret', loud);
        floatText(id, `+${gained} Regret`, 'bad');
      } else if (gained < 0) {
        play('relief', loud);
        floatText(id, `−${-gained} Regret`, 'good');
      }
      const money = p.money - was.money;
      if (money !== 0) {
        play(money > 0 ? 'coins' : 'pay', loud);
        floatText(id, `${money > 0 ? '+' : '−'}${Math.abs(money)} $`, money > 0 ? 'gold' : 'bad');
        const rect = visibleRect(playerCard(id));
        if (money > 0 && rect) burst(rect.left + rect.width * 0.6, rect.top + rect.height * 0.3, 6 + money * 3, ['#f4c542', '#ffe28a', '#c98a1c'], { size: 4 });
      }
      if (p.dinks > was.dinks) play('dink', loud);
      if (diceRolled(was.dice, p.dice)) play('dice', loud);
      if (p.location === 'sea' && was.location === 'sea' && p.depth > was.depth) {
        play('dive', loud);
        const row = isMe && visibleRect(document.querySelector(`.depth-row-${p.depth}`));
        if (row) burst(row.left + row.width / 2, Math.min(innerHeight, row.bottom), 46, ['#d6fbff', '#8fd8e0'], { speed: 1.4, lift: 6, gravity: -0.05, size: 8, life: 1.6, hollow: true, spread: row.width });
      }
      if (p.fish > was.fish || p.mounted > was.mounted) catcher ??= id;
    }

    now.shoals.forEach((s, i) => {
      const was = old.shoals[i];
      if (!was || was.name === s.name) return;
      const rect = visibleRect(shoalEl(i));
      if (s.name) {
        play(parseFish(s.json).type === 'foul' ? 'foul' : 'reveal');
        animateCard(() => shoalEl(i), [
          { transform: 'perspective(900px) rotateY(90deg) scale(1.05)' },
          { transform: 'perspective(900px) rotateY(-12deg) scale(1.08)', offset: 0.65 },
          { transform: 'none' },
        ], 520);
      } else if (catcher) {
        play('caught', catcher === myId ? 1 : 0.5);
        if (rect) {
          const [x, y] = center(rect);
          burst(x, y, 60, ['#ffffff', '#bdf3fb', '#5cc3d6'], { speed: 7, lift: 8, spread: rect.width * 0.7 });
          flyFish(parseFish(was.json), rect, catcher);
        }
      } else if (!newDay) {
        play('escaped');
        if (rect) burst(...center(rect), 22, ['#d6fbff', '#8fd8e0'], { speed: 1.5, lift: 4, gravity: -0.03, size: 7, life: 1.3, hollow: true, spread: rect.width * 0.7 });
      }
    });
    resumeCardAnimations();
  }

  function finale(won) {
    play(won ? 'win' : 'lose');
    if (!won) return;
    for (let i = 0; i < 6; i++) {
      setTimeout(() => burst(innerWidth * (0.15 + Math.random() * 0.7), innerHeight * 0.45, 40, ['#c9d436', '#f4c542', '#5cc3d6', '#f3ead0', '#e0603a'], { speed: 7, lift: 9, life: 1.8 }), i * 260);
    }
  }

  // ── Sterowanie ──────────────────────────────────────────────────────────
  const toggle = document.getElementById('soundToggle');
  const slider = document.getElementById('soundVolume');
  function syncControls() {
    toggle.textContent = settings.muted ? 'Sound off' : 'Sound on';
    toggle.setAttribute('aria-pressed', String(!settings.muted));
    slider.value = settings.volume;
    slider.disabled = settings.muted;
    applyVolume();
  }
  toggle.addEventListener('click', () => {
    settings.muted = !settings.muted;
    localStorage.setItem('fxMuted', settings.muted ? '1' : '0');
    syncControls();
  });
  slider.addEventListener('input', () => {
    settings.volume = Number(slider.value);
    localStorage.setItem('fxVolume', slider.value);
    applyVolume();
  });
  slider.addEventListener('change', () => play('coins'));
  addEventListener('pointerdown', unlock, true);
  addEventListener('keydown', unlock, true);
  addEventListener('click', (ev) => { if (ev.target.closest?.('button')) play('click'); }, true);
  syncControls();

  return { coinTossed, coinLanded, onState, play, leap, dealCards, finale, flewRecently, noteFlight, sounds: Object.keys(SOUNDS), debug: () => ({ audio: ctx?.state, particles: particles.length, lastPlayed: { ...lastPlayed } }) };
})();
