// A captured stroke stays with this surface even when it crosses its edge.
export function bindRubSurface(element, {accepts, start, move, end, stroke, keyboard = false}) {
  let pointer = null, key = null, lastX, lastY, distance, started;
  const listeners = new AbortController();
  const options = {signal:listeners.signal};
  function finish(event) {
    if (pointer === null && key === null) return;
    if (event?.pointerId !== undefined && event.pointerId !== pointer) return;
    const id = pointer, durationMs = Math.round(performance.now() - started);
    const kind = key !== null || distance >= 8 ? 'rub' : durationMs >= 300 ? 'hold' : 'tap';
    pointer = null;
    key = null;
    if (id !== null && element.hasPointerCapture(id)) element.releasePointerCapture(id);
    end();
    if (event?.type === 'pointerup' || event?.type === 'keyup') {
      stroke?.({id:crypto.randomUUID(),durationMs,kind});
    }
  }
  element.addEventListener('pointerdown', event => {
    if (pointer !== null || key !== null || event.button !== 0 || (accepts && !accepts(event))) return;
    event.preventDefault();
    pointer = event.pointerId;
    started = performance.now();
    distance = 0;
    lastX = event.clientX;
    lastY = event.clientY;
    element.setPointerCapture(pointer);
    start(event);
  }, options);
  element.addEventListener('pointermove', event => {
    if (pointer === null || event.pointerId !== pointer) return;
    const dx = event.clientX - lastX, dy = event.clientY - lastY;
    distance += Math.hypot(dx, dy);
    move?.(event, dx, dy);
    lastX = event.clientX;
    lastY = event.clientY;
  }, options);
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) element.addEventListener(name, finish, options);
  window.addEventListener('blur', finish, options);
  if (keyboard) {
    element.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      if (key !== null || pointer !== null || event.repeat) return;
      key = event.key;
      started = performance.now();
      distance = 0;
      start(event);
    }, options);
    element.addEventListener('keyup', event => { if (key === event.key) finish(event); }, options);
    element.addEventListener('blur', finish, options);
  }
  return () => { finish(); listeners.abort(); };
}
