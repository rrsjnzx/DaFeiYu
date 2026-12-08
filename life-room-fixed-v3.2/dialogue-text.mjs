// Keep the original message selectable. In particular, a combining eyebrow
// belongs to its eye even when Windows picks different fonts for the two.
const clusters = new Intl.Segmenter('zh', {granularity:'grapheme'});
const brows = {'\u0301':'´','\u0300':'`'};
const candidate = /[（(][^()（）\n]{1,36}[)）]/gu;
const faceSymbol = /[•˘˶˙´｀ˊˋᵔᵕ◡‿▽︿﹏ωД◕◠＾￣＞＜]|[TQ>]_?[TQ<]/u;

export function renderDialogueText(element, text) {
  if (element.textContent === text && element.childNodes.length) return;
  const parts = document.createDocumentFragment();
  let offset = 0;
  for (const match of text.matchAll(candidate)) {
    const face = match[0];
    if (!faceSymbol.test(face) || /[\p{Script=Han}a-z]{2,}/iu.test(face.slice(1,-1))) continue;
    parts.append(text.slice(offset, match.index));
    const word = document.createElement('bdi');
    word.className = 'inline-kaomoji';
    word.dir = 'ltr';
    for (const {segment} of clusters.segment(face)) {
      const accented = /^([^\p{M}\s])([\u0300\u0301])$/u.exec(segment);
      if (!accented) { word.append(segment); continue; }
      const eye = document.createElement('span');
      eye.className = 'accented-eye';
      eye.dataset.brow = brows[accented[2]];
      const mark = document.createElement('span');
      mark.className = 'original-accent';
      mark.textContent = accented[2];
      eye.append(accented[1], mark);
      word.append(eye);
    }
    parts.append(word);
    offset = match.index + face.length;
  }
  parts.append(text.slice(offset));
  element.replaceChildren(parts);
}
