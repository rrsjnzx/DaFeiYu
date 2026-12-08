import {windowDrag} from './window-drag.mjs';

const api = window.emotionDialog;
const heading = document.querySelector('.chat-heading');
function bindGrip(selector, startPhase) {
  windowDrag((phase, point) => {
    if (phase === 'start') {
      const {left, top, width, height} = heading.getBoundingClientRect();
      api.drag(startPhase, {...point, header: {x:left, y:top, width, height}});
    } else api.drag(phase, point);
  }, selector);
}
bindGrip('.dialog-handle, .dialog-crest', 'start');
bindGrip('#dialog-resize', 'resize-start');
for (const action of ['minimize', 'close']) {
  document.getElementById(action + '-window').addEventListener('click', () => api.window(action));
}

const compact = document.getElementById('compact-window');
function showSize(compacted) {
  compact.setAttribute('aria-pressed', String(compacted));
  compact.setAttribute('aria-label', compact.title = compacted ? '恢复原大小' : '缩小对话框');
  compact.textContent = compacted ? '↖' : '↘';
}
compact.addEventListener('click', async () => {
  if(document.documentElement.classList.contains('game-dialog'))await api.compact('game-toggle');
  else showSize(await api.compact('toggle'));
});
showSize(await api.compact('state'));
const gameView=async active=>{
  document.documentElement.classList.toggle('game-dialog',active);
  if(active){compact.title='收起游戏陪聊';compact.setAttribute('aria-label',compact.title);compact.textContent='‹';}
  else{document.documentElement.classList.remove('game-pocket');showSize(await api.compact('state'));}
};
api.onGameView(gameView);
gameView(await api.compact('game'));
const pocket=active=>document.documentElement.classList.toggle('game-pocket',active);
api.onGamePocket(pocket);
pocket(await api.compact('game-pocket'));
document.getElementById('game-chat-tab').onclick=()=>api.compact('game-toggle');
