import {validAxes, baseFace} from '../../../build/chat/expression.js';
import {emotionKey} from '../../../build/chat/emotion-language.js';

const clamp = (value, min = 0, max = 1) => Math.max(min, Math.min(max, value));
const ramp = (value, start, end) => clamp((value - start) / (end - start));
const symbolEyes = ['key3','key4','key5','key6'];
const baseline = {p:12, a:25, d:10};

// H2 has already established the evidence for these short-lived expressions.
// These accents affect the drawing only; the shared emotional state owns PAD.
const contextAccents = {
  T01:{reserve:.5}, T02:{sad:.65, surprise:.4}, T03:{sad:.45, resolve:.6},
  T04:{anger:.35}, T05:{sad:.7, tears:.55}, T06:{warm:.6, tears:.4},
  T07:{relief:.7}, T08:{warm:.3, sad:.2}, T09:{relief:.5, warm:.5},
  T10:{relief:.6},
  C01:{sad:.55}, C02:{sad:.3, warm:.2}, C03:{fear:.4, resolve:.4},
  C04:{fear:.7}, C05:{anger:.8}, C06:{anger:.4, sad:.6, tears:.25},
  C07:{shy:.75, warm:.45}, C08:{resolve:.65, warm:.5, pride:.7}, C09:{resolve:.65},
  C10:{surprise:.3, warm:.45}, C11:{surprise:.85}, C12:{sad:.5, reserve:.3},
  C13:{warm:.7}, C14:{resolve:.6}, C15:{playful:.7, warm:.45},
};

const moodAccents = {
  angry:{anger:1}, irritated:{anger:.7}, disgusted:{anger:.45, reserve:.6},
  hurt:{sad:.8, flinch:1}, sad:{sad:1}, disappointed:{sad:.7}, lonely:{sad:.6},
  helpless:{sad:.7}, frustrated:{anger:.45,sad:.5}, regretful:{sad:.55},
  afraid:{fear:1}, worried:{fear:.6}, anxious:{fear:.8},
  shy:{shy:1}, embarrassed:{shy:.6}, affectionate:{warm:1}, tender:{warm:.7},
  moved:{warm:.8}, proud:{resolve:.8, pride:1}, determined:{resolve:.7},
  happy:{joy:1}, cheerful:{joy:.9}, excited:{joy:1},
  playful:{playful:.8}, surprised:{surprise:1}, relieved:{relief:.8},
  bored:{reserve:.7}, numb:{reserve:1}, guilty:{sad:.5}, ashamed:{sad:.4, shy:.5},
};

/** Absolute semantic inputs for the author's DeepSeek-chan rig. */
export function affectTargets(feeling, wallNow = Date.now(), eventPleasureChange = 0) {
  const ready = validAxes(feeling?.affect);
  const {p, a, d} = ready ? feeling.affect : baseline;
  // A moderate shift must still read on a face only a few dozen pixels wide.
  const strength = Math.abs(p / 100) * (1.8 - .8 * Math.abs(p / 100));
  const positive = p > 0 ? strength : 0, negative = p < 0 ? strength : 0;
  const energy = a / 100, confidence = (d + 100) / 200;
  const label = ready ? emotionKey(feeling.emotion ?? feeling.affect.feeling ?? '') : null;
  const mood = moodAccents[label] ?? {};
  const view = feeling?.presentation;
  const transient = view?.shownId?.startsWith('T') || view?.shownId?.startsWith('C');
  const active = ready && view?.ready && (!transient || Number.isFinite(view.expiresAt) && view.expiresAt > wallNow);
  const expressionId = active ? view.shownId : baseFace({p, a, d});
  const cue = contextAccents[expressionId] ?? {};

  // eventAt belongs to the appraisal. Clock updates to affect.at do not replay it.
  const age = (wallNow - feeling?.affect?.eventAt) / 1000;
  const accent = age >= 0 ? 1 - ramp(age, 2.3, 4.1) : 0;
  const loss = ramp(-eventPleasureChange, 2, 20);
  const reaction = Math.max(negative, accent * (.42 + .35 * loss + .18 * energy));
  const sadness = Math.max(negative * (1 - confidence) * (1 - .8 * energy), reaction * (mood.sad ?? 0), cue.sad ?? 0);
  const anger = Math.max(negative * energy * confidence, reaction * (mood.anger ?? 0), cue.anger ?? 0);
  const fear = Math.max(negative * energy * (1 - confidence), reaction * (mood.fear ?? 0), cue.fear ?? 0);
  const distress = Math.max(sadness, anger, fear);
  const recentDistress = accent * Math.max(mood.sad ?? 0, mood.anger ?? 0, mood.fear ?? 0);
  const warmth = Math.max(positive * (1 - recentDistress), cue.warm ?? 0) * (1 - distress);
  const affection = positive * (mood.warm ?? 0);
  const shyness = Math.max(positive * (1 - confidence) * (mood.shy ?? 0), cue.shy ?? 0);
  const resolve = Math.max(clamp(d / 100) * (mood.resolve ?? 0), cue.resolve ?? 0);
  const pride = Math.max(positive * (mood.pride ?? 0) * confidence, cue.pride ?? 0);
  const surprise = Math.max((.55 + .45 * energy) * (mood.surprise ?? 0) * accent, cue.surprise ?? 0);
  const startle = Math.min(1, surprise * Math.max(loss, negative) * 1.3);
  const flinch = (mood.flinch ?? 0) * Math.max(accent * sadness, negative * energy);
  const relief = Math.max(positive * (mood.relief ?? 0), cue.relief ?? 0);
  const playful = Math.max(positive * (mood.playful ?? 0), cue.playful ?? 0);
  const reserve = Math.max((1 - energy) * (mood.reserve ?? 0), cue.reserve ?? 0);
  const tears = Math.max(ramp(sadness, .45, .85) * (1 - .45 * confidence), cue.tears ?? 0);
  // Keep the relaxed smile on the positive side of PAD. A supported emotional
  // cue also moves the mouth and eyes, including while PAD changes gradually.
  // Tears are independent, so an explicitly warm, tearful expression can smile.
  const baselineSmile = clamp(p / baseline.p) * (1 - recentDistress);
  const smile = clamp(.16 * baselineSmile + .94 * warmth - .90 * negative - .77 * distress - .33 * reserve + .20 * relief - .87 * startle, -1, 1);
  const delight = positive * energy;
  const joy = positive * (mood.joy ?? 0);
  const eyeOpen = clamp(.91 + .16 * energy + .35 * surprise + .40 * fear + .30 * flinch - .68 * sadness - .38 * anger - .27 * relief - .42 * reserve - .24 * joy, .28, 1.45);
  const brow = clamp(.30 * warmth + .55 * surprise + .68 * fear - 1.05 * anger - .35 * sadness - .20 * resolve, -1, 1);
  const squint = clamp(.55 * anger + .30 * delight + .26 * reserve);

  let eyeSymbol, eyeIntensity = 0;
  if (label === 'dizzy') {
    eyeSymbol = 'key3'; eyeIntensity = .95;
  } else if (affection > .46) {
    eyeSymbol = 'key4'; eyeIntensity = ramp(affection, .46, .80);
  } else if (label === 'excited' || label === 'happy' || shyness > .55) {
    eyeSymbol = 'key5'; eyeIntensity = ramp(Math.max(delight, shyness * energy), .48, .79);
  } else if (playful || label === 'disgusted') {
    eyeSymbol = 'key6'; eyeIntensity = ramp(Math.max(playful * confidence, label === 'disgusted' ? negative * confidence : 0), .27, .60);
  }
  const teeth = accent * ramp(pride, .42, .73);

  return {p, a, d, expressionId, ready, parameters:{
    AngleX: -11 * shyness + 6 * playful - 4 * fear - 9 * flinch,
    AngleY: 5 * warmth - 15 * sadness - 6 * reserve + 5 * resolve + 4 * surprise,
    AngleZ: 7 * shyness - 6 * sadness + 5 * playful,
    LeanInput: -7 * (anger + surprise) + 9 * fear + 5 * reserve,
    ParamEyeBallX: -.48 * shyness + .27 * playful - .12 * fear - .33 * flinch,
    ParamEyeBallY: -.40 * sadness - .18 * reserve + .18 * surprise,
    ParamEyeLOpen: eyeOpen,
    ParamEyeROpen: clamp(eyeOpen - .35 * playful, .3, 1.3),
    LEyeSquint: squint,
    REyeSquint: clamp(squint + .25 * playful),
    EyeSmile: clamp(.15 * baselineSmile + .78 * warmth - .59 * negative - .56 * distress + .2 * relief - .85 * startle, -1, 1),
    ParamMouthForm: smile,
    ParamMouthOpenY: clamp(.56 * warmth * energy + .54 * joy + .60 * surprise + .35 * fear + .15 * teeth + .34 * flinch),
    MouthFunnel: clamp(.76 * startle + .30 * fear),
    MouthSmile_L: clamp(Math.max(0, smile) * .78),
    MouthSmile_R: clamp(Math.max(0, smile) * .78 + .18 * playful),
    MouthX: .29 * playful - .19 * shyness,
    Mouthpucker: clamp(.42 * sadness + .30 * anger),
    ParamBrowLY: brow,
    ParamBrowRY: clamp(brow + .12 * playful, -1, 1),
    BrowInnerUp: clamp(1.2 * sadness + .70 * fear),
    CheeckPuff: clamp(.87 * anger * (1 - fear)),
    key1: .78 * ramp(anger, .46, .88),
    key2: clamp(tears),
    key3: eyeSymbol === 'key3' ? eyeIntensity * accent : 0,
    key4: eyeSymbol === 'key4' ? eyeIntensity * accent : 0,
    key5: eyeSymbol === 'key5' ? eyeIntensity * accent : 0,
    key6: eyeSymbol === 'key6' ? eyeIntensity * accent : 0,
    key7: clamp(.87 * shyness + .45 * affection + .12 * ramp(warmth,.50,.85)),
    key9: teeth,
    key13: .90 * ramp(fear, .30, .80),
  }};
}

/** Smooth only the display; never decay or write back the authoritative PAD. */
export function createAffectDriver() {
  let feeling, current, eventPleasureChange = 0;
  return {
    update(next) {
      if (!validAxes(next?.affect)) return false;
      if (feeling && Number.isFinite(next.affect.at) && Number.isFinite(feeling.affect.at) && next.affect.at < feeling.affect.at) return false;
      if (feeling && next.affect.eventAt > feeling.affect.eventAt) {
        // A provisional appraisal and its commit may be a few milliseconds apart.
        const change = next.affect.p - feeling.affect.p;
        if (Math.abs(change) > .5 || next.emotion !== feeling.emotion || next.affect.eventAt - feeling.affect.eventAt > 4100) eventPleasureChange = change;
      }
      feeling = {emotion:next.emotion, affect:{...next.affect}, presentation:next.presentation ? {...next.presentation} : undefined};
      return true;
    },
    sample(deltaSeconds, wallNow = Date.now()) {
      const target = affectTargets(feeling, wallNow, eventPleasureChange);
      if (!current) current = {...target.parameters};
      const seconds = Number.isFinite(deltaSeconds) ? clamp(deltaSeconds, 0, 1) : 0;
      const weight = 1 - Math.exp(-seconds / .38);
      // Allow the old replacement eyes to clear before revealing another pair.
      const fadingEye = symbolEyes.find(id => target.parameters[id] === 0 && current[id] > .025);
      const eyeFade = 1 - Math.exp(-seconds / .090);
      for (const [id, value] of Object.entries(target.parameters)) {
        let goal = value;
        if (symbolEyes.includes(id)) {
          if (fadingEye && id !== fadingEye) goal = 0;
          if (goal === 0 && current[id] <= .025) current[id] = 0;
        }
        current[id] += (goal - current[id]) * (id === fadingEye ? eyeFade : weight);
      }
      return {...target, parameters:{...current}};
    },
  };
}
