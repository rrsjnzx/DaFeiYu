// Both surfaces belong to one body. Nearby strokes share one character turn.
function connectTouch({desktop, ipcMain, trial}) {
  let pending, timer, nextTurnAt = 0;
  const seen = new Set();
  function schedule(delay) {
    clearTimeout(timer);
    timer = setTimeout(flush, delay);
  }
  function flush() {
    if (!pending) return;
    const now = Date.now();
    if (pending.conversation !== trial.conversationId) {
      pending = undefined;
      return;
    }
    if (trial.busy || now < nextTurnAt) {
      schedule(Math.max(250, nextTurnAt - now));
      return;
    }
    const batch = pending;
    pending = undefined;
    nextTurnAt = now + 15000;
    const {id, last, durationMs, strokes, surface, kind} = batch;
    void trial.touch(id, {at:new Date(last).toISOString(), durationMs, strokes, surface, kind})
      .catch(error => console.error('desktop_touch_failed', error.message));
  }
  function receive(event, gesture) {
    const surface = desktop.trustedPet(event) ? 'live2d' : desktop.trusted(event) ? 'kaomoji' : null;
    if (!surface || typeof gesture?.id !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(gesture.id) ||
        !['tap','hold','rub'].includes(gesture.kind) || !Number.isSafeInteger(gesture.durationMs) || gesture.durationMs < 0 || seen.has(gesture.id)) return;
    seen.add(gesture.id);
    if (seen.size > 128) seen.delete(seen.values().next().value);
    const now = Date.now(), conversation = trial.conversationId;
    if (!pending || pending.conversation !== conversation) {
      pending = {conversation,id:gesture.id,first:now,surface,kind:gesture.kind,durationMs:0,strokes:0};
    }
    pending.last = now;
    pending.durationMs += gesture.durationMs;
    pending.strokes++;
    if (surface !== pending.surface) pending.surface = 'both';
    if (gesture.kind !== pending.kind) pending.kind = 'mixed';
    schedule(Math.max(0, nextTurnAt - now, Math.min(480, pending.first + 1800 - now)));
  }
  ipcMain.on('desktop:stroke', receive);
  return () => { clearTimeout(timer); pending = undefined; ipcMain.off('desktop:stroke', receive); };
}
module.exports = {connectTouch};
