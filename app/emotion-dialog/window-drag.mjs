export function windowDrag(dispatch, selector) {
  for (const region of document.querySelectorAll(selector)) {
    let pointer = null, pending = null, frame = 0;
    const position = event => ({ x: event.screenX, y: event.screenY });
    const flush = () => {
      frame = 0;
      if (pending) dispatch('move', pending);
      pending = null;
    };
    const finish = event => {
      if (pointer === null || (event.pointerId != null && event.pointerId !== pointer)) return;
      if (event.type === 'pointerup') pending = position(event);
      cancelAnimationFrame(frame);
      flush();
      pointer = null;
      dispatch('end');
    };
    region.addEventListener('pointerdown', event => {
      if (event.button !== 0 || pointer !== null || event.target.closest('button,details,input,textarea,select,a')) return;
      event.preventDefault();
      pointer = event.pointerId;
      region.setPointerCapture(pointer);
      dispatch('start', position(event));
    });
    region.addEventListener('pointermove', event => {
      if (event.pointerId !== pointer) return;
      pending = position(event);
      if (!frame) frame = requestAnimationFrame(flush);
    });
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) region.addEventListener(name, finish);
    window.addEventListener('blur', finish);
  }
}
