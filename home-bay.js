(() => {
  'use strict';

  const times = {
    day: {
      name: '白天',
      icon: 'M13 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM10 2v2m0 12v2M2 10h2m12 0h2M4.3 4.3l1.4 1.4m8.6 8.6 1.4 1.4m0-11.4-1.4 1.4m-8.6 8.6-1.4 1.4',
    },
    dusk: {
      name: '黄昏',
      icon: 'M2 13h16M5 16h10M6 12a4 4 0 1 1 8 0M10 3v2M4 6l1.5 1.5M16 6l-1.5 1.5',
      image: 'assets/home-bay-dusk-v2.webp',
    },
    night: {
      name: '傍晚',
      icon: 'M15.9 12a6 6 0 0 1-7.9-7.9A6.7 6.7 0 1 0 15.9 12Z',
      image: 'assets/home-bay-night-v2.webp',
    },
  };
  const timeOrder = Object.keys(times);
  let disposeScene = () => {};

  function markup() {
    return `<section class="workspace-bay-hero" id="housingHero" data-time="day" aria-labelledby="workspaceBayTitle">
      <h1 class="workspace-bay-title" id="workspaceBayTitle">可研报告工坊</h1>
      <div class="workspace-bay-brand" aria-label="深安居 Shenzhen Public Housing">
        <span class="workspace-bay-symbol" aria-hidden="true">
          <img src="assets/anju-construction-group.png" alt="" width="418" height="112">
        </span>
        <div><b>深安居</b><small>SHENZHEN PUBLIC HOUSING</small></div>
      </div>
      <div class="workspace-bay-skyline" aria-hidden="true">
        <img data-bay-image="day" src="assets/home-bay-live.png" alt="" width="3072" height="768" fetchpriority="high">
        <canvas></canvas>
      </div>
      <div class="workspace-bay-time-layer" data-art-time="dusk" aria-hidden="true">
        <div class="workspace-bay-time-skyline"><img data-bay-image="dusk" alt="" width="3072" height="768"></div>
      </div>
      <div class="workspace-bay-time-layer" data-art-time="night" aria-hidden="true">
        <div class="workspace-bay-time-skyline"><img data-bay-image="night" alt="" width="3072" height="768"></div>
      </div>
      <button type="button" class="workspace-bay-time-toggle" hidden>
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="${times.dusk.icon}"/></svg>
        <span>切换黄昏</span>
      </button>
    </section>`;
  }

  function destroy() {
    disposeScene();
    disposeScene = () => {};
  }

  function mount() {
    destroy();
    const hero = document.getElementById('housingHero');
    if (!hero) return;

    const skyline = hero.querySelector('.workspace-bay-skyline');
    const timeToggle = hero.querySelector('.workspace-bay-time-toggle');
    if (!skyline || !timeToggle) return;
    const toggleLabel = timeToggle.querySelector('span');
    const toggleIcon = timeToggle.querySelector('path');
    const lifetime = new AbortController();
    const { signal } = lifetime;
    const readyTimes = new Set(['day']);
    const unavailableTimes = new Set();
    let currentTime = 'day';
    let requestedTime = currentTime;
    let redrawStillScene = () => {};
    disposeScene = () => lifetime.abort();
    hero.dataset.time = currentTime;
    delete hero.dataset.fromTime;

    function nextTime() {
      const available = timeOrder.filter((time) => !unavailableTimes.has(time));
      return available[(available.indexOf(requestedTime) + 1) % available.length];
    }

    function showTime() {
      if (readyTimes.has(requestedTime) && currentTime !== requestedTime) {
        hero.dataset.fromTime = currentTime;
        currentTime = requestedTime;
        hero.dataset.time = currentTime;
      }
      const label = currentTime === requestedTime ? `切换${times[nextTime()].name}` : `${times[requestedTime].name}加载中`;
      timeToggle.hidden = unavailableTimes.size === timeOrder.length - 1;
      toggleLabel.textContent = label;
      toggleIcon.setAttribute('d', times[nextTime()].icon);
      timeToggle.setAttribute('aria-label', `当前${times[currentTime].name}，${label}`);
      redrawStillScene();
    }

    for (const layer of hero.querySelectorAll('.workspace-bay-time-layer')) {
      const time = layer.dataset.artTime;
      const art = layer.querySelector('img');
      art.addEventListener('load', () => {
        layer.dataset.ready = 'true';
        readyTimes.add(time);
        showTime();
      }, { once: true, signal });
      art.addEventListener('error', () => {
        unavailableTimes.add(time);
        if (requestedTime === time) requestedTime = currentTime;
        showTime();
      }, { once: true, signal });
      art.src = times[time].image;
    }
    hero.addEventListener('click', () => {
      requestedTime = nextTime();
      showTime();
    }, { signal });
    showTime();

    const canvas = skyline.querySelector('canvas');
    const context = canvas.getContext('2d');
    if (!context || typeof Path2D !== 'function') return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const buildingLights = [];
    const driftingLights = [];
    const waterLights = [];
    let randomSeed = 27183;
    const random = () => {
      randomSeed = (Math.imul(randomSeed, 1664525) + 1013904223) >>> 0;
      return randomSeed / 4294967296;
    };

    function point(x, y, scale = 1) {
      return { x, y, size: (.55 + random() * .85) * scale, phase: random() * Math.PI * 2 };
    }

    // Each box follows a group of façades in the uncropped source image.
    const buildingGroups = [
      [.042, .175, .475, .744], [.183, .224, .405, .733], [.280, .318, .57, .735],
      [.351, .386, .208, .725], [.398, .453, .486, .706], [.465, .526, .449, .710],
      [.550, .587, .475, .711], [.605, .684, .542, .704], [.698, .728, .469, .715],
      [.735, .767, .370, .702], [.810, .874, .548, .706], [.919, .975, .489, .701]
    ];
    for (const [left, right, top, bottom] of buildingGroups) {
      for (let column = 0; column < 3; column++) {
        const x = left + (right - left) * (column + 1) / 4;
        for (let row = 0; row < 5; row++) {
          const y = top + (bottom - top) * (row + .55 + random() * .40) / 5;
          buildingLights.push(point(x, y * 768 / 718));
        }
      }
      driftingLights.push(point((left + right) / 2, top * 768 / 718 - .024, 1.25));
    }
    for (let i = 0; i < 95; i++) {
      waterLights.push({
        x: random(), y: .802 + random() * .19,
        length: 2 + random() * 17, speed: .008 + random() * .028,
        phase: random() * Math.PI * 2,
      });
    }

    const pointer = { x: 0, y: 0, active: false, intensity: 0 };
    const ripples = [];
    let inView = true;
    let frameId = 0;
    let lastDraw = 0;
    let elapsed = 0;
    let width = 0;
    let height = 0;

    const fadeByDistance = (distance, radius) => Math.max(0, 1 - distance / radius);

    function pointerStrength(x, y) {
      if (pointer.intensity < .01) return 0;
      return fadeByDistance(Math.hypot(x - pointer.x, y - pointer.y), Math.min(156, width * .26)) * pointer.intensity;
    }

    function pulseStrength(x, y) {
      let glow = 0;
      for (const ripple of ripples) {
        const distance = Math.hypot(x - ripple.x, (y - ripple.y) / ripple.heightRatio);
        glow = Math.max(glow, fadeByDistance(Math.abs(distance - ripple.radius), 29) * ripple.alpha);
      }
      return glow;
    }

    function drawBuildingLights(time) {
      context.fillStyle = '#f3fdff';
      for (const light of buildingLights) {
        const x = light.x * width;
        const y = light.y * height;
        const focus = pointerStrength(x, y);
        const pulse = pulseStrength(x, y);
        const twinkle = (.5 + Math.sin(time * 1.15 + light.phase) * .5) ** 3;
        const lit = focus * .57 + pulse * .8;
        context.globalAlpha = Math.min(.96, .065 + twinkle * .49 + lit);
        const size = light.size + lit * 1.28;
        context.fillRect(x - size / 2, y - size / 2, size * 1.32, size);
      }
    }

    function drawDrift(time) {
      context.fillStyle = '#e4fcff';
      for (const light of driftingLights) {
        const x = light.x * width + Math.sin(time * .72 + light.phase) * 7;
        const y = light.y * height + Math.cos(time * .48 + light.phase) * 9;
        const focus = pointerStrength(x, y);
        const pulse = pulseStrength(x, y);
        const twinkle = .5 + Math.sin(time * 1.8 + light.phase) * .5;
        const shiftX = (x - pointer.x) * focus * .25;
        const shiftY = -focus * 25 - pulse * 14;
        context.globalAlpha = Math.min(.95, .17 + twinkle * .42 + focus * .58 + pulse * .47);
        context.beginPath();
        context.arc(x + shiftX, y + shiftY, light.size + focus * 1.64 + pulse, 0, Math.PI * 2);
        context.fill();
      }
    }

    function drawWater(time) {
      context.lineCap = 'round';
      context.strokeStyle = '#e4ffff';
      for (const light of waterLights) {
        const x = ((light.x + time * light.speed) % 1) * width;
        const y = light.y * height + Math.sin(time * 1.22 + light.phase) * 2.2;
        const focus = pointerStrength(x, y);
        const pulse = pulseStrength(x, y);
        const twinkle = (.5 + Math.sin(time * 2.3 + light.phase) * .5) ** 3;
        const size = (light.length + focus * 24 + pulse * 19) * Math.min(1, width / 730);
        context.globalAlpha = Math.min(.88, .045 + twinkle * .43 + focus * .47 + pulse * .6);
        context.lineWidth = .55 + (twinkle + focus) * .75;
        context.beginPath();
        context.moveTo(x, y);
        context.lineTo(x + size, y);
        context.stroke();
      }
    }

    function drawPointerLight() {
      if (pointer.intensity < .02) return;
      const radius = Math.min(141, width * .31);
      const light = context.createRadialGradient(pointer.x, pointer.y, 1, pointer.x, pointer.y, radius);
      light.addColorStop(0, '#d3ffff70');
      light.addColorStop(.34, '#80d9ff4c');
      light.addColorStop(1, '#80d9ff00');
      context.globalAlpha = pointer.intensity * .75;
      context.fillStyle = light;
      context.fillRect(pointer.x - radius, pointer.y - radius, radius * 2, radius * 2);
    }

    function drawRipples(now) {
      for (let i = ripples.length - 1; i >= 0; i--) {
        const ripple = ripples[i];
        const progress = (now - ripple.start) / 1100;
        if (progress >= 1) {
          ripples.splice(i, 1);
          continue;
        }
        ripple.alpha = (1 - progress) ** 1.18;
        ripple.radius = 8 + Math.min(width * .35, 215) * progress ** .74;
        context.strokeStyle = ripple.heightRatio === 1 ? '#dcf7ff' : '#f1fffe';
        for (let ring = 0; ring < 2; ring++) {
          const radius = ripple.radius * (ring === 0 ? 1 : .73);
          context.globalAlpha = ripple.alpha * (ring === 0 ? .59 : .31);
          context.lineWidth = ring === 0 ? 1.25 : .8;
          context.beginPath();
          context.ellipse(ripple.x, ripple.y, radius, radius * ripple.heightRatio, 0, 0, Math.PI * 2);
          context.stroke();
        }
      }
    }

    const sailboats = [
      { centerX: .36, span: .23, y: .929, pace: .103, phase: .22, size: 1.02 },
      { centerX: .69, span: .23, y: .865, pace: .131, phase: 3.56, size: .69 }
    ];
    const gulls = [
      { centerX: .29, span: .25, y: .29, pace: .203, phase: .45, size: 1.05 },
      { centerX: .69, span: .20, y: .26, pace: .164, phase: 3.38, size: .83 }
    ];

    function route(actor, time) {
      const angle = time * actor.pace + actor.phase;
      const drift = time * actor.pace * .58 - actor.phase;
      const x = actor.centerX + Math.sin(angle) * actor.span + Math.sin(drift) * .035;
      const velocity = Math.cos(angle) * actor.span + Math.cos(drift) * .0203;
      return { x: x * width, heading: Math.tanh(velocity * 12), angle };
    }

    function paintShape(color, path) {
      context.fillStyle = color;
      context.fill(path);
    }

    const hull = new Path2D('M-37 0 Q-1 4 37 -3 Q27 12 -9 11 Q-30 10 -37 0Z');
    const deck = new Path2D('M-37 0 Q-8 -4 37 -3 Q27 3 -16 5 Q-29 4 -37 0Z');
    const foresail = new Path2D('M-2 -61 Q19 -39 33 -5 Q11 -9 -1 -6Z');
    const mainsail = new Path2D('M-6 -55 Q-13 -32 -31 -8 Q-18 -10 -7 -5Z');
    const sailSeam = new Path2D('M-1 -59 1 -8 M-8 -49 Q-16 -24 -24 -13 M4 -48 23 -13');
    const mast = new Path2D('M-4 0 -4 -64 M-27 0 -4 -63 34 -2');

    function drawSailboat(boat, time) {
      const { x, heading, angle } = route(boat, time);
      const y = (boat.y + Math.sin(angle * 1.4) * .012) * height;
      const size = width / 1250 * boat.size;
      context.save();
      context.translate(x, y);
      context.scale(size, size);
      context.globalAlpha = .21;
      context.fillStyle = '#257d99';
      context.beginPath();
      context.ellipse(0, 7, 40, 4, 0, 0, Math.PI * 2);
      context.fill();
      const broadside = .15 + Math.abs(heading) * .85;
      context.scale(heading < 0 ? -broadside : broadside, 1);
      context.strokeStyle = '#f2ffff';
      context.lineWidth = 1.25;
      for (let i = 0; i < 4; i++) {
        const x = -26 - i * 15;
        const sway = Math.sin(time * 2.5 - i * .9 + boat.phase) * (1.2 + i * .45);
        context.globalAlpha = (.67 - i * .135) * Math.abs(heading);
        context.beginPath();
        context.moveTo(x + 12, 7 + sway);
        context.quadraticCurveTo(x, 7 + sway * 1.7, x - 14, 10 + sway);
        context.moveTo(x + 7, 10 - sway);
        context.quadraticCurveTo(x - 7, 12 - sway, x - 17, 14 + i * 1.4);
        context.stroke();
      }
      context.translate(0, Math.sin(time * 2.1 + boat.phase) * 1.7);
      context.rotate(Math.sin(time * 1.6 + boat.phase) * .028);
      context.globalAlpha = 1;
      const sail = context.createLinearGradient(-27, -6, 23, -42);
      sail.addColorStop(0, '#bcdfde');
      sail.addColorStop(.54, '#fff9dc');
      sail.addColorStop(1, '#fffdf2');
      paintShape(sail, mainsail);
      paintShape(sail, foresail);
      context.lineWidth = .72;
      context.strokeStyle = '#a6947099';
      context.stroke(sailSeam);
      context.strokeStyle = '#47384cbd';
      context.stroke(mast);
      paintShape('#7b4945', hull);
      paintShape('#e5bd84', deck);
      context.restore();
    }

    function drawGull(gull, time) {
      const { x, heading, angle } = route(gull, time);
      const y = (gull.y + Math.sin(angle * 1.6 + gull.phase) * .067 + Math.sin(time * .41 + gull.phase) * .026) * height;
      const size = width / 1320 * gull.size;
      const bank = Math.sin(angle * 1.35 + gull.phase) * .23;
      const glide = .22 + (.5 + .5 * Math.sin(time * .64 + gull.phase)) ** 2 * .78;
      const flap = Math.sin(time * 10.1 + gull.phase) * 8.3 * glide;
      context.save();
      context.translate(x, y);
      context.rotate(bank);
      context.scale(size * Math.abs(heading * .41) + size * .57, size);
      const feather = context.createLinearGradient(0, -12 + flap, 0, 5);
      feather.addColorStop(0, '#fffff5');
      feather.addColorStop(1, '#9bbdcf');
      context.fillStyle = feather;
      context.strokeStyle = '#4c779b90';
      context.globalAlpha = .98;
      context.lineWidth = .8;
      context.beginPath();
      context.moveTo(-22, -6 + flap);
      context.bezierCurveTo(-15, -8 + flap, -8, -5 + flap * .65, -1, 1);
      context.bezierCurveTo(5, -5 + flap * .5, 14, -8 + flap, 22, -7 + flap);
      context.bezierCurveTo(14, -3 + flap, 10, 3 + flap * .7, 2, 5);
      context.quadraticCurveTo(-1, 8, -4, 4);
      context.bezierCurveTo(-11, .5 + flap * .46, -19, 0 + flap, -22, -6 + flap);
      context.closePath();
      context.fill();
      context.stroke();
      context.restore();
    }

    function draw(now, still = false) {
      const time = still ? 0 : elapsed;
      if (still) {
        pointer.intensity = 0;
        ripples.length = 0;
      } else {
        pointer.intensity += ((pointer.active ? 1 : 0) - pointer.intensity) * .19;
      }
      context.clearRect(0, 0, width, height);
      if (!still) {
        drawPointerLight();
        drawRipples(now);
      }
      drawBuildingLights(time);
      drawWater(time);
      drawDrift(time);
      context.globalAlpha = 1;
      for (const boat of sailboats) drawSailboat(boat, time);
      for (const gull of gulls) drawGull(gull, time);
    }

    function animate(now) {
      if (signal.aborted) return;
      if (now - lastDraw >= 31 && width > 0) {
        elapsed += Math.min(58, lastDraw ? now - lastDraw : 0) / 1000;
        draw(now);
        lastDraw = now;
      }
      frameId = requestAnimationFrame(animate);
    }

    function updateMotion() {
      if (signal.aborted) return;
      if (reducedMotion.matches || document.hidden || !inView) {
        cancelAnimationFrame(frameId);
        frameId = 0;
        lastDraw = 0;
        context.clearRect(0, 0, width, height);
        if (reducedMotion.matches && inView && !document.hidden && width > 0) draw(performance.now(), true);
      } else if (!frameId) {
        frameId = requestAnimationFrame(animate);
      }
    }

    function resize() {
      const size = skyline.getBoundingClientRect();
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      width = size.width;
      height = size.height;
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      context.setTransform(scale, 0, 0, scale, 0, 0);
      if (reducedMotion.matches) updateMotion();
    }

    function setPointer(event) {
      const bounds = skyline.getBoundingClientRect();
      pointer.x = event.clientX - bounds.left;
      pointer.y = event.clientY - bounds.top;
      return pointer.y >= -45;
    }

    hero.addEventListener('pointermove', (event) => {
      if (event.pointerType === 'mouse' || event.pointerType === 'pen') pointer.active = setPointer(event);
    }, { passive: true, signal });
    hero.addEventListener('pointerleave', () => { pointer.active = false; }, { signal });
    hero.addEventListener('pointerdown', (event) => {
      if (reducedMotion.matches || timeToggle.contains(event.target) || !setPointer(event)) return;
      const heightRatio = pointer.y / height >= .79 ? .32 : 1;
      ripples.push({ x: pointer.x, y: pointer.y, start: performance.now(), heightRatio });
      if (ripples.length > 4) ripples.shift();
    }, { passive: true, signal });

    redrawStillScene = () => {
      if (reducedMotion.matches) updateMotion();
    };
    reducedMotion.addEventListener('change', updateMotion, { signal });
    document.addEventListener('visibilitychange', updateMotion, { signal });

    let intersectionObserver;
    let resizeObserver;
    if ('IntersectionObserver' in window) {
      intersectionObserver = new IntersectionObserver(([entry]) => {
        inView = entry.isIntersecting;
        updateMotion();
      });
      intersectionObserver.observe(skyline);
    }
    if ('ResizeObserver' in window) {
      resizeObserver = new ResizeObserver(resize);
      resizeObserver.observe(skyline);
    } else {
      window.addEventListener('resize', resize, { signal });
    }

    disposeScene = () => {
      lifetime.abort();
      intersectionObserver?.disconnect();
      resizeObserver?.disconnect();
      cancelAnimationFrame(frameId);
    };
    resize();
    updateMotion();
  }

  window.WorkspaceBayHome = { markup, mount, destroy };
})();
