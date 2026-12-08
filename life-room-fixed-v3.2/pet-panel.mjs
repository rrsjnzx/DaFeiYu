const stages={full:'饱足',hungry:'找食中',weak:'虚弱',fainted:'饿晕'};

export function createPetPanel({read,feed,visit}){
  const el=id=>document.getElementById(id);
  const panel=el('dish-panel'),toggle=el('dish-toggle'),slots=el('dish-slots');
  const add=el('dish-add'),check=el('dish-visit'),feedback=el('dish-feedback');
  let latest=null,pending=null,observation=0;

  function message(text){
    feedback.textContent=text;feedback.hidden=!text;
  }
  function update(life){
    latest=life;
    if(panel.hidden)return;
    const {capacity,bowl,hunger,stage}=life;
    el('dish-amount').textContent=bowl+' / '+capacity+' 餐';
    while(slots.childElementCount<capacity)slots.append(document.createElement('i'));
    [...slots.children].forEach((slot,i)=>slot.classList.toggle('filled',i<bowl));
    el('dish-condition').textContent=stages[stage]+' · '+hunger+'%';
    const meter=el('dish-hunger');meter.value=hunger;meter.dataset.urgent=String(stage==='fainted'||stage==='weak');
    meter.setAttribute('aria-valuetext',stages[stage]+'，饥饿度 '+hunger+'%');
    add.textContent=stage==='fainted'?'扶起喂食':'添一餐';
    add.disabled=!!pending||bowl>=capacity;check.disabled=!!pending;
  }
  async function open(){
    panel.hidden=false;toggle.setAttribute('aria-expanded','true');if(!pending)message('');
    if(latest)update(latest);
    const id=++observation;
    try{const state=await read();if(id===observation)update(state);}
    catch{if(id===observation)message('暂时没读到食盆状态。');}
  }
  function close(){observation++;panel.hidden=true;toggle.setAttribute('aria-expanded','false');}
  async function act(stock){
    if(pending||!latest)return;
    const id=crypto.randomUUID();pending=id;update(latest);
    try{
      const r=await (stock?feed(latest.stage,id):visit(id));
      if(r?.error||r?.status==='rejected')throw Error(r.error);
      if(r?.status==='completed')settled(r);
      else if(pending===id)message(stock?'大肥鱼正在去照料小鲸宠。':'大肥鱼正在查看食盆和小鲸宠。');
    }catch(e){if(pending===id)pending=null;message(e.message==='busy'?'她手上的动作还没有结束。':'这次没有开始，请稍后再试。');update(latest);}
  }
  function settled(r){
    if(pending!==r.request_id||['running','queued'].includes(r.status))return;
    pending=null;update(latest);
    message(r.status==='completed'?'':r.status==='cancelled'?'她停下了。':'她这次没能完成。');
  }
  toggle.onclick=()=>panel.hidden?open():close();
  el('dish-close').onclick=()=>{close();toggle.focus();};
  panel.onkeydown=e=>{if(e.key==='Escape'){close();toggle.focus();}};
  add.onclick=()=>act(true);check.onclick=()=>act(false);
  return {open,update,settled};
}
