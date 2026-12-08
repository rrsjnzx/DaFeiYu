import {replyStickerUrl} from '../../../build/chat/expression.js';
import {KAOMOJI_ENTRIES} from '../kaomoji-cute.mjs';

const faces = new Map(KAOMOJI_ENTRIES.map(({code, glyph}) => [code, glyph]));

// Both desktop bodies follow the same room, speech, contact and emotion events.
// The bundled portrait can breathe, nod and tilt without a separately licensed rig.
export async function animatePortrait(canvas,read) {
  const paint=canvas.getContext('2d',{willReadFrequently:true});
  const first='B-P5A2D3';
  const picture=id=>{const image=new Image();image.src=replyStickerUrl(id).href;return image;};
  let current=picture(first),wanted=first,shown=first,frame=0,last=-Infinity,count=0,closed=false;
  const unavailable = new Set();
  try { await current.decode(); }
  catch { unavailable.add(first); current = null; }
  function update(now){
    if(closed)return;
    frame=requestAnimationFrame(update);
    if(now-last<60)return;
    last=now;
    const {feeling,action,elapsed,contact,touchSide,away}=read();
    if(away)return;
    const candidate=feeling?.presentation?.shownId;
    if(candidate!==wanted&&replyStickerUrl(candidate)){
      wanted=candidate;
      shown=candidate; current=null;
      if (!unavailable.has(candidate)) {
        const image=picture(candidate);
        image.decode().then(()=>{if(!closed&&wanted===candidate) current=image;})
          .catch(()=>unavailable.add(candidate));
      }
    }
    const rect=canvas.getBoundingClientRect(),pixelRatio=Math.min(2,devicePixelRatio);
    const w=Math.max(1,Math.round(rect.width*pixelRatio)),h=Math.max(1,Math.round(rect.height*pixelRatio));
    if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
    const phase=action?Math.min(1,Math.max(0,(elapsed-action.startedAt)/action.duration)):0;
    const envelope=Math.sin(phase*Math.PI);
    const tilt=action?.action==='tilt'?envelope*.13:action?.action==='shake'?Math.sin(phase*Math.PI*4)*envelope*.11:0;
    const nod=action?.action==='nod'?Math.sin(phase*Math.PI*4)*envelope*.025:0;
    const breathe=Math.sin(now/820)*.0035;
    const size=Math.min(w*1.16,h*1.1);
    paint.clearRect(0,0,w,h);paint.save();
    paint.translate(w*.5,h*(.99+breathe+nod));paint.rotate(tilt+(contact==='rubbed'?touchSide*.055:0));
    if (current) {
      paint.drawImage(current,-size/2,-size,size,size);
    } else {
      paint.font = '600 '+Math.round(w*.14)+'px sans-serif';
      paint.textAlign = 'center';
      paint.textBaseline = 'middle';
      paint.lineWidth = Math.max(2, w*.016);
      paint.strokeStyle = '#fbfaff';
      paint.fillStyle = '#354269';
      const glyph = faces.get(shown) ?? faces.get(first) ?? '◕‿◕';
      paint.strokeText(glyph,0,-h*.48,w*.93);
      paint.fillText(glyph,0,-h*.48,w*.93);
    }
    paint.restore();count++;
  }
  frame=requestAnimationFrame(update);
  return {close(){closed=true;cancelAnimationFrame(frame);},state:()=>({frames:count,face:shown})};
}
