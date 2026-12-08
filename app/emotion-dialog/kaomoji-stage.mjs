import {KAOMOJI_ENTRIES} from './kaomoji-cute.mjs';
import {kaomojiFor, portraitFor} from './h2-portrait.mjs';
import {bindRubSurface} from './rub-surface.mjs';

export {KAOMOJI_ENTRIES};

export function createKaomojiStage(box) {
  const doc = box.ownerDocument;
  const span = (className, text = '') => {
    const el = doc.createElement('span');
    el.className = className;
    el.textContent = text;
    return el;
  };
  box.classList.add('kaomoji-stage');
  const float = span('kaomoji-float'), glyph = span('kaomoji-glyph');
  const motes = span('kaomoji-motes');
  motes.setAttribute('aria-hidden', 'true');
  for (const mark of ['✦', '·', '♡', '✧']) motes.append(span('kaomoji-mote', mark));
  glyph.dir = 'ltr';
  float.append(glyph);
  box.replaceChildren(motes, float);

  const clusters = new Intl.Segmenter('zh', {granularity:'grapheme'});
  const clamp = (n, low, high) => Math.max(low, Math.min(high, n));
  let pullX = 0, pullY = 0, lastMove = 0;
  function press(event) {
    const rect = glyph.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = clamp(event.clientX - rect.left, 0, rect.width);
    const y = clamp((event.clientY - rect.top) / rect.height, 0, 1);
    const radius = rect.height;
    for (const part of glyph.children) {
      // Use the resting line. A shared squash and pull keep the face together,
      // with an extra indentation near the finger.
      const offset = part.offsetLeft + part.offsetWidth / 2 - x;
      const local = Math.exp(-1.8 * (offset / radius) ** 2);
      const shiftX = offset * .023 + pullX * (.33 + .47 * local) + 8 * offset / radius * local;
      const shiftY = 2 + pullY * .32 + (5 + (.5 - y) * 8 + pullY * .42) * local;
      part.style.transform = `translate(${shiftX}px,${shiftY}px) scale(${1.023 + .24 * local},${.92 - .28 * local})`;
    }
  }
  const stopRub = bindRubSurface(box, {
    start(event) {
      pullX = pullY = 0;
      lastMove = event.timeStamp;
      box.classList.add('kaomoji-touching');
      press(event);
    },
    move(event, dx, dy) {
      if (!dx && !dy) return;
      // Combine short high-frequency samples into the same pull as a slower mouse.
      const decay = Math.exp(-(event.timeStamp - lastMove) / 65);
      pullX = clamp(pullX * decay + dx, -17, 17);
      pullY = clamp(pullY * decay + dy, -10, 10);
      lastMove = event.timeStamp;
      box.classList.add('kaomoji-rubbing');
      press(event);
    },
    end() {
      box.classList.remove('kaomoji-touching', 'kaomoji-rubbing');
      for (const part of glyph.children) part.style.removeProperty('transform');
    },
    stroke:value => window.emotionDialog.stroke(value),
  });

  function paint(code, text, label, mode) {
    box.dataset.mode = mode;
    if (box.dataset.shown === code) return;
    glyph.replaceChildren(...Array.from(clusters.segment(text), ({segment}) => span('kaomoji-part', segment)));
    box.dataset.shown = code;
    box.dataset.resource = code;
    box.setAttribute('aria-label', label);
    box.title = label;
  }
  return {
    show(feeling) {
      const face = portraitFor(feeling);
      paint(face.shown, face.glyph, face.label, '真实对话');
      return face;
    },
    preview(code) {
      const entry = kaomojiFor(code);
      if (entry) paint(code, entry.glyph, entry.label, '颜文字预览');
      return entry;
    },
    destroy:stopRub,
  };
}
