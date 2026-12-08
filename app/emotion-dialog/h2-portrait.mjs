import {expressionView, neutralFace, validAxes} from '../../build/chat/expression.js';
import {KAOMOJI_ENTRIES} from './kaomoji-cute.mjs';

const byCode = new Map(KAOMOJI_ENTRIES.map(entry => [entry.code, entry]));
const valence = ['难过', '低落', '不快', '平静', '轻松愉快', '快乐', '喜悦'];

export function kaomojiFor(code) {
  return byCode.get(code);
}

const signed = value => {
  const rounded = Math.round(value);
  return rounded > 0 ? '+' + rounded : String(rounded || 0);
};

export function portraitFor(feeling) {
  const axes = feeling?.affect;
  const view = feeling?.presentation ?? expressionView(undefined, axes, axes?.at ?? 0);
  const ready = view.ready && validAxes(axes);
  const selected = byCode.get(view.shownId) ?? byCode.get(view.baseId) ?? byCode.get(neutralFace);
  const {code, label, glyph} = selected;
  let tendency = '';
  if (ready) {
    const p = Number(view.baseId[3]), a = Number(view.baseId[5]);
    const baseTendency = a >= 4 && p >= 4 && p <= 6 ? ['紧张','雀跃','兴奋'][p-4] : valence[p-1];
    tendency = '倾向于' + (code.startsWith('B-') ? baseTendency : label);
  }
  return {shown:code, base:view.baseId, label, glyph, resource:code, description:label, reason:view.reason, tendency,
    caption:ready ? `愉悦 ${signed(axes.p)} · 激活 ${Math.round(axes.a)} · 掌控 ${signed(axes.d)}` : '情绪数值待同步'};
}
