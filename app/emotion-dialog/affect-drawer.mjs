import {validAxes} from '../../build/chat/expression.js';
import {createFeelingJournal,orbitArt,paintOrbits} from '../../life-room-fixed-v3.2/feeling-journal.mjs';

const axes = [
  ['p', '愉悦', -100],
  ['a', '唤醒', 0],
  ['d', '掌控', -100],
];

export function createAffectDrawer(drawer) {
  const card = drawer.parentElement;
  const menu = drawer.querySelector('#chat-menu');
  const heading = card.querySelector('.chat-heading');
  const composer = card.querySelector('footer');
  const clip = document.createElement('div');
  clip.id = 'affect-readings';
  clip.className = 'affect-clip';
  clip.innerHTML = '<div class="affect-sheet"><button type="button" class="affect-title affect-open" aria-haspopup="dialog" title="查看心绪手记">心绪 ↗</button><div class="affect-constellation"><div class="affect-dial">'+orbitArt()+'<div class="affect-meters"></div></div><div class="affect-values"></div></div></div>';
  const journal=createFeelingJournal(window.emotionDialog.emotionalHistory,j=>{
    paintOrbits(clip,j.axes);
    paintMeters(j.affect);
  });
  clip.querySelector('.affect-open').onclick=journal.open;
  clip.querySelector('.affect-constellation').onclick=journal.open;
  const meters = axes.map(([axis, label, min]) => {
    const meter = document.createElement('div');
    meter.className = 'affect-meter';
    meter.dataset.axis = axis;
    meter.setAttribute('role', 'meter');
    meter.setAttribute('aria-label', label);
    meter.setAttribute('aria-valuemin', min);
    meter.setAttribute('aria-valuemax', '100');
    meter.title = label + (min < 0 ? '（−100 至 +100）' : '（0 至 100）');
    meter.innerHTML = '<span class="affect-track"><i class="affect-fill"></i></span>';
    const reading=document.createElement('div');
    reading.innerHTML='<span class="affect-label">'+label+'</span><span class="affect-number">—</span>';
    clip.querySelector('.affect-values').append(reading);
    clip.querySelector('.affect-meters').append(meter);
    return {axis, min, meter, number:reading.querySelector('.affect-number'), fill:meter.querySelector('.affect-fill')};
  });
  const grip = document.createElement('button');
  grip.type = 'button';
  grip.className = 'affect-grip';
  grip.setAttribute('aria-controls', clip.id);
  drawer.prepend(grip, clip);

  let width = 119, travel = 119, restingInset = 0, fraction = 0, open = false, drag = null, ignoreClick = false;
  function reveal(part) {
    fraction = Math.max(0, Math.min(1, part));
    const shown = fraction * width;
    drawer.style.setProperty('--drawer-reveal', shown + 'px');
    // In a narrow window the sheet can cross the card edge. The handle itself
    // follows the pointer over exactly the distance it has on screen.
    drawer.style.setProperty('--drawer-inset', (restingInset + fraction * (width - travel)) + 'px');
    const complete = fraction === 1;
    menu.hidden = !complete;
    if (!complete) menu.open = false;
    clip.setAttribute('aria-hidden', !complete);
  }
  function settle(next) {
    open = next;
    reveal(open ? 1 : 0);
    clip.inert=!open;
    journal.watchDrawer(open);
    grip.setAttribute('aria-expanded', open);
    grip.setAttribute('aria-label', open ? '收起情绪面板' : '展开情绪面板');
    grip.title = open ? '向左拖动或点击收起' : '向右拖动或点击查看心情';
  }
  function measure() {
    const cardBounds = card.getBoundingClientRect();
    const free = innerWidth - cardBounds.right;
    const overlaysCard = free < 130;
    drawer.classList.toggle('overlays-card', overlaysCard);
    let compactHeight=0;
    if (overlaysCard) {
      const bar = heading.getBoundingClientRect();
      const chatSpace = composer.getBoundingClientRect().top - bar.bottom - 12;
      const belowBar = chatSpace >= 132;
      const height = Math.min(174, belowBar ? chatSpace : Math.max(90, bar.top - 14));
      compactHeight=height;
      const top = belowBar ? bar.bottom + 6 : Math.max(4, bar.top - height - 6);
      drawer.style.setProperty('--compact-top', (top - cardBounds.top) + 'px');
      drawer.style.setProperty('--compact-height', height + 'px');
    }
    drawer.classList.toggle('short-sheet',overlaysCard && compactHeight<143);
    const available = free - grip.offsetWidth - 4;
    width = overlaysCard ? 136 : Math.min(119, available);
    travel = Math.min(width, Math.max(24, available));
    restingInset = Math.max(0, travel - available);
    drawer.style.setProperty('--drawer-width', width + 'px');
    reveal(fraction);
    if (menu.open) measureMenu();
  }
  function measureMenu() {
    const anchor = menu.querySelector('summary').getBoundingClientRect();
    const body = menu.querySelector('.menu-body');
    const menuWidth = body.getBoundingClientRect().width;
    const left = Math.max(8, Math.min(anchor.right - menuWidth, innerWidth - menuWidth - 8));
    menu.style.setProperty('--settings-right', (anchor.right - menuWidth - left) + 'px');
    const below = innerHeight - anchor.bottom - 14;
    const above = anchor.top - 14;
    const upward = below < 220 && above > below;
    menu.classList.toggle('opens-up', upward);
    menu.style.setProperty('--settings-space', Math.max(74, upward ? above : below) + 'px');
  }
  menu.addEventListener('toggle', () => { if (menu.open) measureMenu(); });
  drawer.addEventListener('transitionend', event => { if (event.target === drawer && menu.open) measureMenu(); });
  grip.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    ignoreClick = false;
    drag = {id:event.pointerId, x:event.clientX, start:fraction, moved:false};
    grip.setPointerCapture(event.pointerId);
  });
  function track(event) {
    if (event.pointerId !== drag?.id) return;
    const diff = event.clientX - drag.x;
    if (!drag.moved && Math.abs(diff) < 3) return;
    drag.moved = true;
    drawer.classList.add('pulling');
    reveal(drag.start + diff / travel);
  }
  window.addEventListener('pointermove', track);
  function endDrag(event) {
    if (event.pointerId !== drag?.id) return;
    if (event.type === 'pointerup') track(event);
    const moved = drag.moved;
    drag = null;
    drawer.classList.remove('pulling');
    ignoreClick = moved;
    if (moved) settle(event.type === 'pointerup' ? fraction >= .5 : open);
  }
  for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, endDrag);
  grip.addEventListener('lostpointercapture', endDrag);
  window.addEventListener('blur', () => {
    if (drag) endDrag({type:'pointercancel',pointerId:drag.id});
  });
  grip.addEventListener('click', event => {
    if (!ignoreClick || event.detail === 0) settle(!open);
    ignoreClick = false;
  });
  grip.addEventListener('keydown', event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    settle(event.key === 'ArrowRight');
  });
  drawer.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    if (menu.open) { menu.open = false; menu.querySelector('summary').focus(); }
    else { settle(false); grip.focus(); }
  });
  document.addEventListener('pointerdown', event => {
    if (menu.open && !menu.contains(event.target)) menu.open = false;
  });
  const resize = new ResizeObserver(measure);
  resize.observe(card);
  resize.observe(composer);
  window.addEventListener('resize', measure);
  measure();
  settle(false);

  function paintMeters(affect) {
    const ready = validAxes(affect);
    for (const {axis, min, meter, number, fill} of meters) {
      if (!ready) {
        number.textContent = '—';
        fill.style.visibility = 'hidden';
        meter.removeAttribute('aria-valuenow');
        meter.setAttribute('aria-valuetext', '尚未同步');
        continue;
      }
      const value = Number(affect[axis].toFixed(1)) || 0;
      const label = (min < 0 && value > 0 ? '+' : '') + value.toFixed(1);
      const amount = Math.abs(affect[axis]) / (100 - min) * 100;
      fill.style.visibility = '';
      fill.style.bottom = ((min < 0 ? 50 : 0) - (affect[axis] < 0 ? amount : 0)) + '%';
      fill.style.height = amount + '%';
      number.textContent = label;
      meter.setAttribute('aria-valuenow', value);
      meter.setAttribute('aria-valuetext', label);
    }
  }
  return affect => {journal.updateAxes(affect);paintMeters(affect);};
}
