import {createAffectDriver} from './affect-driver.mjs';
import {createIdlePerformance} from './idle-performance.mjs';
import {soundBell} from './window-knock.mjs';
import {createSpeech} from '../speech.mjs';
import {bindRubSurface} from '../rub-surface.mjs';
import {replyStickerUrl} from '../../../build/chat/expression.js';

const api = window.companionPet;
const art = new URLSearchParams(location.search);
let portraitMode = art.get('body') === 'portrait' || !art.has('model');
const portrait = document.querySelector('.portrait');
let canvas = document.querySelector('#live2d-canvas');
const status = document.querySelector('#pet-status');
const speechNode = document.querySelector('#pet-speech');
const selection = document.querySelector('#pet-pose');
const touchCue = document.querySelector('#pet-touch');
const menu = document.querySelector('#pet-menu');
const more = document.querySelector('#pet-more');
const zoom = document.querySelector('#pet-zoom');
const roomButton = document.querySelector('#pet-room');
const summonBell = document.querySelector('#summon-bell');
const summonFeedback = document.querySelector('#summon-feedback');
const awaySign = document.querySelector('#away-sign');
const awayPlace = document.querySelector('#away-place');
const awayActivity = document.querySelector('#away-activity');
const driver = createAffectDriver();
const applyIdle = createIdlePerformance();
const actions = ['idle', 'home', 'nod', 'tilt', 'shake', ...(portraitMode ? [] : ['wave'])];
if(portraitMode)selection.querySelector('[value="wave"]')?.remove();
const labels = {idle:'轻轻呼吸', home:'回正休息', nod:'点头', tilt:'歪头', shake:'摇头', wave:'举手示意'};
const speech = createSpeech(text => { speechNode.textContent = text; speechNode.hidden = !text; });
let model, application, alive = true, ready = false, gesture = null, command = null;
let contact = 'none', rubPressure = 0, frame = 0, elapsed = 0, previousTime = 0, frames = 0;
let touchSide = 0, touchHeight = 0, pushX = 0, pushY = 0, lean = 0, dip = 0, lastStrokeAt = 0;
let activity = {}, lastDisplay, cancelMotion, renderedParameters;
let summonJourney = null;
let cursorAim = null;
let motionRevision = 0, recovery = null;
const subscriptions = [];
const soundToggle = document.querySelector('#knock-sound');
let bellAudio, readyBellRoute = null, lastInvitation;
function atWindow(p) {
  return p?.target === 'desktop' && p.atDesktop && !p.routePending && !p.routeFailed && !p.moving && p.supportId === 'desktop-chair';
}
function syncBellReadiness() {
  const p = activity.presence;
  const routeId = ready && atWindow(p) && !document.hidden && !gesture && !command && contact === 'none' && gallery.hidden ? p.routeId ?? null : null;
  if (routeId === readyBellRoute) return;
  readyBellRoute = routeId;
  void api.action('knock-ready', routeId);
}
subscriptions.push(api.onKnock(({id, sound}) => {
  if (!id || id === lastInvitation || id !== activity.presence?.routeId || !atWindow(activity.presence) || document.hidden) return;
  lastInvitation = id;
  showSummonFeedback('inviting', '大肥鱼摇了摇铃');
  ringBell(sound);
  if (ready && !gesture && !command && contact === 'none') void perform('wave');
}));
soundToggle.addEventListener('change', () => {
  if (!soundToggle.checked) bellAudio?.abort();
  void api.action('knock-sound', soundToggle.checked);
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) bellAudio?.abort();
  syncBellReadiness();
});

function report(error) {
  syncBellReadiness();
  api.body({type:'state', renderer:portraitMode?'portrait':'live2d', availableActions:ready && !isAway() ? actions : [],
    mode:'home', pose:'home', motion:gesture?.recovering ? 'lower' : gesture?.action ?? 'idle',
    motionLabel:gesture?.recovering ? '收回举手' : labels[gesture?.action ?? 'idle'], selection:'auto', contact,
    ...(error ? {error} : {})});
}

function endCommand(state, detail) {
  if (!command) return;
  api.body({type:'done', id:command.id, state, ...(detail ? {detail} : {})});
  command = null;
}

function interrupt() {
  motionRevision++;
  endCommand('interrupted');
  selection.value = 'idle';
  if (recovery && alive && ready) return recovery;
  const arm=gesture?.action, lower=arm==='wave'?'Lower':null;
  cancelMotion?.();
  model?.internalModel.motionManager.stopAllMotions();
  gesture = null;
  if (!lower || !alive || !ready) return Promise.resolve(true);
  const returning = {action:arm, recovering:true};
  gesture = returning;
  report();
  recovery = playMotion(lower).then(() => true, error => {
    if (alive) report(error.message);
    return false;
  }).finally(() => {
    recovery = null;
    if (gesture === returning) {
      gesture = null;
      if (alive) report();
    }
  });
  return recovery;
}

function playMotion(group) {
  return new Promise(async (resolve, reject) => {
    const manager = model.internalModel.motionManager;
    let settled = false;
    const finish = error => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      manager.off('motionFinish', complete);
      cancelMotion = null;
      error ? reject(error) : resolve();
    };
    const complete = () => finish();
    const timer = setTimeout(() => finish(Error('live2d_motion_timeout')), 18000);
    cancelMotion = () => finish(Error('live2d_motion_interrupted'));
    try {
      const motion = await manager.loadMotion(group, 0);
      if (settled) return;
      if (!motion) throw Error('live2d_motion_missing');
      motion.setIsLoop(false);
      manager.on('motionFinish', complete);
      if (!await model.motion(group, 0, 3)) throw Error('live2d_motion_rejected');
    } catch (error) { finish(error); }
  });
}

async function perform(action, incoming) {
  const restoring = interrupt();
  const revision = motionRevision;
  command = incoming ?? null;
  const restored = await restoring;
  if (revision !== motionRevision) return;
  if (!restored) {
    endCommand('failed', 'live2d_hand_recovery_failed');
    return;
  }
  if (!ready || isAway() || !actions.includes(action) || contact !== 'none') {
    endCommand('failed', 'live2d_action_unavailable');
    return;
  }
  if (action === 'idle' || action === 'home') {
    endCommand('completed');
    report();
    return;
  }
  const current = {action, startedAt:elapsed, duration:action === 'tilt' ? 3.6 : 2.2};
  gesture = current;
  selection.value = action;
  report();
  if (action !== 'wave') return;
  try {
    await playMotion('Raise');
    if (gesture !== current) return;
    await playMotion('Emphasize');
    if (gesture !== current) return;
    await playMotion('Lower');
    if (gesture !== current) return;
    gesture = null;
    selection.value = 'idle';
    endCommand('completed');
    report();
  } catch (error) {
    if (gesture !== current) return;
    gesture = null;
    selection.value = 'idle';
    endCommand('failed', error.message);
    report(error.message);
  }
}

function isAway() { return activity.presence?.atDesktop === false; }
function updateActivity(value) {
  const previouslyAway = isAway();
  activity = value;
  driver.update(value.feeling);
  const away = isAway();
  if (away) {
    awayPlace.textContent = value.presence.label || '在小屋里';
    const detail = value.presence.activityDetail || '';
    awayActivity.textContent = detail;
    awayActivity.hidden = !detail;
    awayActivity.title = detail;
  }
  awaySign.hidden = !away;
  portrait.parentElement.toggleAttribute('data-away', away);
  portrait.inert = away;
  selection.disabled = away;
  observeSummon(value.presence);
  syncBellReadiness();
  if (previouslyAway !== away) {
    if (away) { speech.stop(); cursorAim = null; if (gesture || command) void interrupt(); }
    report();
  }
}
subscriptions.push(api.onActivity(updateActivity));
subscriptions.push(api.onSpeech(value => { if (!isAway()) speech.say(value.text); }));
subscriptions.push(api.onCommand(value => void perform(value.action, value)));
subscriptions.push(api.onCursor(point => {
  if (!point || isAway()) { cursorAim = null; return; }
  const r = portrait.getBoundingClientRect();
  // Eye line in the close-up framing. A distant pointer still has direction:
  // normalizing the pair avoids locking both axes at their separate limits.
  const dx = point.x - (r.left + .5 * r.width), dy = (r.top + .34 * r.height) - point.y;
  const distance = Math.hypot(dx, dy, .51 * r.width);
  cursorAim = {x:dx / distance, y:dy / distance};
}));
document.querySelector('#pet-chat').addEventListener('click', () => { menu.hidePopover(); api.action('chat'); });
async function visitRoom() {
  if (menu.matches(':popover-open')) menu.hidePopover();
  try { await api.action('room'); }
  catch { status.hidden = false; status.textContent = '小屋暂时打不开，点牌子可以重试。'; }
}
awaySign.addEventListener('click', visitRoom);
roomButton.addEventListener('click', visitRoom);
let lastRingAt = -Infinity, summoning = false, feedbackTimer;
function showSummonFeedback(state, text) {
  clearTimeout(feedbackTimer);
  summonFeedback.dataset.status = state;
  summonFeedback.textContent = text;
  feedbackTimer = setTimeout(() => {
    delete summonFeedback.dataset.status;
    summonFeedback.textContent = '';
  }, 3600);
}
function observeSummon(presence) {
  if (!summonJourney || !presence?.routeId) return;
  if (presence.routeId === summonJourney.id) {
    if (presence.routeFailed) {
      showSummonFeedback('unavailable', '这次没能回到窗边，可以再摇铃');
    } else {
      if (!atWindow(presence)) return;
      showSummonFeedback('here', '她回到窗边了');
    }
  } else {
    // The last frame from before the ring may still be on screen until the house walks its next step.
    if (presence.routeId === summonJourney.previous) return;
    if (summonFeedback.dataset.status === 'returning') showSummonFeedback('redirected', '她改去别处了');
  }
  summonJourney = null;
}
function ringBell(sound) {
  if (summonBell.classList.contains('ringing')) return;
  summonBell.classList.add('ringing');
  setTimeout(() => summonBell.classList.remove('ringing'), 500);
  if (sound && soundToggle.checked) {
    bellAudio?.abort();
    bellAudio = new AbortController();
    void soundBell(bellAudio.signal).catch(e => console.warn('bell_audio_unavailable', e.message));
  }
}
summonBell.addEventListener('click', async () => {
  const now = performance.now();
  if (summoning || now - lastRingAt < 650) return;
  summoning = true;
  lastRingAt = now;
  ringBell(true);
  const previous = activity.presence?.routeId;
  try {
    const result = await api.action('summon');
    switch (result?.status) {
      case 'here':
        summonJourney = null;
        showSummonFeedback('here', '她就在窗边');
        if (ready && !isAway() && !gesture && !command && contact === 'none') void perform('wave');
        break;
      case 'returning':
        showSummonFeedback('returning', '她正往窗边来');
        summonJourney = {id: result.routeId, previous};
        observeSummon(activity.presence);
        break;
      default:
        showSummonFeedback('unavailable', '暂时联系不上小屋');
    }
  } catch {
    showSummonFeedback('unavailable', '暂时联系不上小屋');
  } finally {
    summoning = false;
  }
});
api.action('state').then(initial => {
  soundToggle.checked=initial.knockSound!==false;
  roomButton.hidden = !initial.hasRoom;
  summonBell.hidden = !initial.canSummon;
  zoomLabel(initial.enlarged);
  if (!activity.feeling) updateActivity(initial);
}).catch(error => console.error('pet_state_unavailable', error.message));
const zoomLabel = enlarged => { zoom.textContent = enlarged ? '还原大小' : '放大'; };
zoom.addEventListener('click', async () => { menu.hidePopover(); zoomLabel((await api.action('zoom')).enlarged); });
selection.addEventListener('change', () => { menu.hidePopover(); void perform(selection.value); });
function updateTouch(rubbing) {
  const next = rubbing ? 'rubbed' : 'none';
  if (next === contact) return;
  contact = next;
  if (rubbing) void interrupt();
  touchCue.hidden = !rubbing;
  report();
}
const signedUnit = value => Math.max(-1, Math.min(1, value));
function placeTouch(event, dx = 0, dy = 0) {
  const bounds = portrait.getBoundingClientRect();
  const x = Number.isFinite(event?.clientX) ? event.clientX : bounds.left + .5 * bounds.width;
  const y = Number.isFinite(event?.clientY) ? event.clientY : bounds.top + .3 * bounds.height;
  touchSide = signedUnit((x - bounds.left) / bounds.width * 2 - 1);
  touchHeight = signedUnit((y - bounds.top) / bounds.height * 2 - 1);
  const now = performance.now(), ms = Math.max(8, now - lastStrokeAt);
  lastStrokeAt = now;
  pushX = signedUnit(dx / bounds.width * 1200 / ms);
  pushY = signedUnit(dy / bounds.height * 1200 / ms);
  touchCue.style.left = Math.max(bounds.left + 10, Math.min(bounds.right - 21, x + 5)) + 'px';
  touchCue.style.top = Math.max(bounds.top + 5, Math.min(bounds.bottom - 25, y - 24)) + 'px';
}
const releaseTouch = bindRubSurface(portrait, {
  keyboard:true,
  accepts:event => {
    if (!ready || isAway()) return false;
    const r = canvas.getBoundingClientRect();
    if(portraitMode){
      const x=Math.floor((event.clientX-r.left)*canvas.width/r.width),y=Math.floor((event.clientY-r.top)*canvas.height/r.height);
      return x>=0&&y>=0&&x<canvas.width&&y<canvas.height&&canvas.getContext('2d').getImageData(x,y,1,1).data[3]>=20;
    }
    const gl = application.renderer.gl;
    const x = Math.floor((event.clientX - r.left) / r.width * gl.drawingBufferWidth);
    const y = gl.drawingBufferHeight - 1 - Math.floor((event.clientY - r.top) / r.height * gl.drawingBufferHeight);
    if (x < 0 || y < 0 || x >= gl.drawingBufferWidth || y >= gl.drawingBufferHeight) return false;
    // The room is a CSS backdrop; only the character paints into this transparent buffer.
    // Read one pixel on press, before the compositor clears the WebGL drawing buffer.
    application.renderer.render(application.stage);
    const pixel = new Uint8Array(4);
    gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    return pixel[3] >= 20;
  },
  start:event => { placeTouch(event); updateTouch(true); },
  move:placeTouch,
  end:() => updateTouch(false),
  stroke:value => api.stroke(value),
});

let stickers, stickerGroup = 'square';
const gallery = document.querySelector('#stickers');
const search = document.querySelector('#sticker-search');
const grid = document.querySelector('#sticker-grid');
const feedback = document.querySelector('#sticker-feedback');
function showStickers() {
  const query = search.value.trim().toLocaleLowerCase();
  grid.replaceChildren();
  for (const [id, item] of Object.entries(stickers ?? {})) {
    if (query && !`${id} ${item.label}`.toLocaleLowerCase().includes(query)) continue;
    const button = document.createElement('button');
    button.type = 'button';
    button.title = `${item.label} · ${id}`;
    const image = document.createElement('img');
    image.src = stickerGroup === 'square' ? replyStickerUrl(id).href :
      stickerGroup === 'full' ? `stickers-full/thumb/${encodeURIComponent(id)}.webp` : `expressions-h2/${encodeURIComponent(item.file)}`;
    image.alt = item.label;
    image.loading = 'lazy';
    const label = document.createElement('span');
    label.textContent = item.label;
    button.append(image, label);
    button.addEventListener('click', async () => {
      try {
        await api.action('copy-sticker', {group:stickerGroup, id});
        feedback.textContent = `已复制「${item.label}」`;
      } catch { feedback.textContent = '复制失败，请重新点击'; }
    });
    grid.append(button);
  }
}
document.querySelector('#pet-stickers').addEventListener('click', async () => {
  menu.hidePopover();
  try {
    stickers ??= await api.action('stickers');
    showStickers();
    gallery.hidden = false;
    syncBellReadiness();
    search.focus();
  } catch { status.hidden = false; status.textContent = '表情包暂时无法读取'; }
});
for (const button of gallery.querySelectorAll('[data-group]')) button.addEventListener('click', () => {
  stickerGroup = button.dataset.group;
  for (const item of gallery.querySelectorAll('[data-group]')) item.setAttribute('aria-pressed', String(item === button));
  feedback.textContent = '点击图片可复制，随后粘贴使用';
  showStickers();
});
function closeStickers() { gallery.hidden = true; syncBellReadiness(); more.focus(); }
document.querySelector('#stickers-close').addEventListener('click', closeStickers);
search.addEventListener('input', showStickers);
document.addEventListener('keydown', event => { if (event.key === 'Escape' && !gallery.hidden) closeStickers(); });

async function load() {
  if(portraitMode){
    const {animatePortrait}=await import('./portrait-body.mjs');
    const body=await animatePortrait(canvas,()=>{
      if(gesture&&performance.now()/1000>=gesture.startedAt+gesture.duration){
        gesture=null;selection.value='idle';endCommand('completed');report();
      }
      elapsed=performance.now()/1000;
      return {feeling:activity.feeling,action:gesture,elapsed,contact,touchSide,away:isAway()};
    });
    subscriptions.push(body.close);
    ready=true;status.hidden=true;report();syncBellReadiness();
    window.companionPortraitState=()=>({ready,renderer:'portrait',...body.state()});
    return;
  }
  for(const url of [art.get('core')||'live2d/vendor/live2dcubismcore.min.js','live2d/vendor/pixi.min.js','live2d/vendor/cubism4.min.js','live2d/vendor/cubism-color.js']){
    await new Promise((resolve,reject)=>{const script=document.createElement('script');script.src=url;script.onload=resolve;script.onerror=()=>reject(Error('Live2D 渲染组件未加载'));document.head.append(script);});
  }
  const modelURL = new URL(art.get('model'), import.meta.url);
  const settings = await fetch(modelURL).then(response => response.json());
  settings.url = modelURL.href;
  settings.FileReferences.Motions = {
    FaceDetails:[{File:'Animation/IDLE.motion3.json'}],
    Raise:[{File:'Animation/默认手切举手.motion3.json', FadeInTime:.2, FadeOutTime:.2}],
    Emphasize:[{File:'Animation/举手保持强调.motion3.json', FadeInTime:.2, FadeOutTime:.2}],
    Lower:[{File:'Animation/举手切默认手.motion3.json', FadeInTime:.2, FadeOutTime:.2}],
  };
  application = new PIXI.Application({view:canvas, backgroundAlpha:0, antialias:true,
    autoStart:false, resolution:Math.min(devicePixelRatio, 2), autoDensity:true});
  model = await PIXI.live2d.Live2DModel.from(settings, {autoUpdate:false, autoInteract:false, motionPreload:'ALL'});
  if (!alive) { model.destroy(); return; }
  application.stage.addChild(model);
  model.anchor.set(.5, 0);
  const nativeWidth = model.width, nativeHeight = model.height;
  const resize = () => {
    const width = portrait.clientWidth, height = portrait.clientHeight;
    application.renderer.resize(width, height);
    const scale = Math.min(width / nativeWidth * 1.95, height / nativeHeight * 2.9);
    model.scale.set(scale);
    model.position.set(width / 2, -nativeHeight * scale * .085);
  };
  const observer = new ResizeObserver(resize);
  observer.observe(portrait);
  resize();
  subscriptions.push(() => observer.disconnect());
  const internal = model.internalModel, core = internal.coreModel;
  // The author's idle clip animates tear drops, sweat, and highlights. Run it
  // underneath the foreground motion so raising a hand cannot restart a tear.
  const faceMotion = await internal.motionManager.loadMotion('FaceDetails', 0);
  if (!alive) return;
  if (!faceMotion) throw Error('live2d_face_details_missing');
  faceMotion.setIsLoop(true);
  const detailQueue = new PIXI.live2d.CubismMotionQueueManager();
  detailQueue.startMotion(faceMotion, false, 0);
  subscriptions.push(() => detailQueue.release());
  const parameterIds = core._model.parameters.ids;
  const indexById = new Map(parameterIds.map((id, index) => [id, index]));
  internal.eyeBlink = null;
  internal.breath = null;
  internal.renderer?.setClippingMaskBufferSize?.(1024);
  const write = (id, value) => {
    const index = indexById.get(id);
    if (index === undefined) return;
    const bounded = Math.min(core.getParameterMaximumValue(index), Math.max(core.getParameterMinimumValue(index), value));
    core.setParameterValueByIndex(index, bounded);
  };
  function applyExpression() {
    const display = driver.sample(Math.min(.1, frameDelta));
    lastDisplay = display;
    const parameters = display.parameters;
    applyIdle(display, frameDelta, activity.listening || !speechNode.hidden, contact === 'none' ? cursorAim : null);
    if (gesture && gesture.action !== 'wave') {
      const phase = Math.min(1, (elapsed - gesture.startedAt) / gesture.duration);
      const envelope = Math.sin(Math.PI * phase);
      if (gesture.action === 'nod') parameters.AngleY -= Math.sin(phase * Math.PI * 4) * envelope * 12;
      if (gesture.action === 'shake') parameters.AngleX += Math.sin(phase * Math.PI * 4) * envelope * 16;
      if (gesture.action === 'tilt') parameters.AngleZ += envelope * 15;
      if (phase === 1) { gesture = null; selection.value = 'idle'; endCommand('completed'); report(); }
    }
    const rubbing = contact === 'rubbed';
    rubPressure += ((rubbing ? 1 : 0) - rubPressure) * (1 - Math.exp(-frameDelta * (rubbing ? 14 : 6)));
    if (rubPressure > .001) {
      // Use the displayed mouth as well as PAD: fresh worry can precede a drop in pleasure.
      const ease = Math.max(0, Math.min(1, .40 + .40 * display.p / 100 + .68 * parameters.ParamMouthForm));
      const guard = 1 - ease;
      const settle = 1 - Math.exp(-frameDelta * 13);
      const follow = touchSide * (2 * ease - 1);
      lean += (follow * .40 + pushX - lean) * settle;
      dip += (pushY - dip) * settle;
      pushX *= Math.exp(-frameDelta * 3.8);
      pushY *= Math.exp(-frameDelta * 3.8);
      parameters.AngleX += rubPressure * (lean * 18 + follow * 8);
      parameters.AngleZ += rubPressure * (lean * 19 + 4 * ease);
      parameters.AngleY += rubPressure * (-7 - 9 * guard + 6 * touchHeight - dip * 13);
      // The original rig propagates these inputs to shoulders, hips and then hair.
      // The head responds first; secondary motion settles through Cubism's own springs.
      parameters.PositionX += rubPressure * (lean * 10 + follow * 3);
      parameters.PositionY -= rubPressure * (3 + dip * 5);
      parameters.PositionZ += rubPressure * lean * 7;
      parameters.LeanInput += rubPressure * (guard * 15 - ease * 6);
      parameters.ParamEyeBallX += rubPressure * touchSide * (.48 + .26 * guard);
      const close = .46 + .48 * ease;
      parameters.ParamEyeLOpen *= 1 - rubPressure * Math.min(.98, close + touchSide * .15);
      parameters.ParamEyeROpen *= 1 - rubPressure * Math.min(.98, close - touchSide * .15);
      parameters.EyeSmile += rubPressure * (.68 * ease - .25 * guard);
      parameters.ParamMouthForm += rubPressure * (.55 * ease - .35 * guard);
      parameters.ParamMouthOpenY += rubPressure * (.13 + display.a / 100 * .15);
      parameters.Mouthpucker += rubPressure * guard * .45;
      parameters.BrowInnerUp += rubPressure * guard * .28;
      parameters.key7 += rubPressure * ease * .37;
      if (rubbing) {
        const mark = ease >= .55 ? '♡' : '·';
        if (mark !== touchCue.textContent) touchCue.textContent = mark;
      }
    }
    for (const [id, value] of Object.entries(parameters)) write(id, value);
  }
  // Inputs such as AngleX feed the author's physics. Apply expression before
  // physics instead of overwriting the resulting head and hair movement.
  if (internal.physics) {
    const physics = internal.physics, evaluate = physics.evaluate.bind(physics);
    physics.evaluate = (target, delta) => { applyExpression(); evaluate(target, delta); };
  } else internal.on('beforeModelUpdate', applyExpression);
  let diagnosticInputs;
  renderedParameters = {};
  internal.on('beforeModelUpdate', () => {
    if (!lastDisplay) return;
    if (!diagnosticInputs) {
      const ids = [...Object.keys(lastDisplay.parameters), 'ParamAngleX', 'ParamAngleY', 'Movement2', 'Param59', 'Param60',
        'RCry', 'LCry', 'SweatBurst1', 'Startwinkle', 'ShoulderY', 'HipAngleX', 'HipAngleZ'];
      diagnosticInputs = ids.map(id => [id, indexById.get(id)]).filter(([, index]) => index !== undefined);
    }
    for (const [id, index] of diagnosticInputs) renderedParameters[id] = core.getParameterValueByIndex(index);
  });
  ready = true;
  status.hidden = true;
  report();
  let frameDelta = 1 / 60;
  const draw = now => {
    if (!alive) return;
    if (isAway()) { previousTime = now; frame = requestAnimationFrame(draw); return; }
    frameDelta = previousTime ? Math.min((now - previousTime) / 1000, .1) : 1 / 60;
    previousTime = now;
    elapsed += frameDelta;
    detailQueue.doUpdateMotion(core, elapsed);
    model.update(frameDelta * 1000);
    application.renderer.render(application.stage);
    frames++;
    frame = requestAnimationFrame(draw);
  };
  frame = requestAnimationFrame(draw);
  // Read-only diagnostic data supports real-window verification.
  window.companionLive2DState = () => ({ready, renderer:'live2d', frames, trackingCursor:cursorAim !== null,
    expression:lastDisplay?.expressionId, affect:lastDisplay ? {p:lastDisplay.p,a:lastDisplay.a,d:lastDisplay.d} : null,
    action:gesture?.action ?? 'idle', recovering:!!gesture?.recovering, contact, parameterCount:parameterIds.length,
    parameters:{...renderedParameters},
    bounds:{width:application.renderer.width,height:application.renderer.height},
    modelBounds:model.getBounds(), missingParameters:Object.keys(lastDisplay?.parameters ?? {}).filter(id => !indexById.has(id))});
}

window.addEventListener('pagehide', () => {
  alive = false;
  bellAudio?.abort();
  ready = false;
  syncBellReadiness();
  interrupt();
  releaseTouch();
  speech.stop();
  cancelAnimationFrame(frame);
  for (const unsubscribe of subscriptions) unsubscribe?.();
  application?.destroy(false, {children:true, texture:true, baseTexture:true});
});

async function loadBody() {
  try {
    await load();
  } catch (error) {
    if (!alive || portraitMode) throw error;
    console.warn('live2d_load_failed', error);
    application?.destroy(false, {children:true, texture:true, baseTexture:true});
    application = null;
    model = null;
    const replacement = canvas.cloneNode(false);
    canvas.replaceWith(replacement);
    canvas = replacement;
    portraitMode = true;
    actions.splice(actions.indexOf('wave'), 1);
    selection.querySelector('[value="wave"]')?.remove();
    await load();
  }
}
loadBody().catch(error => {
  if (!alive) return;
  ready = false;
  status.hidden = false;
  status.textContent = `小人加载失败，${error.message}`;
  report('body_load_failed');
  console.error(error);
});
