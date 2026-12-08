try {
  await import('./scene.mjs');
} catch (error) {
  const main = document.querySelector('main');
  const title = document.createElement('h1');
  title.textContent = '小屋场景尚未载入';
  const help = document.createElement('p');
  help.textContent = '使用源码版时，请先补齐有权使用的小屋背景和角色图集，再重新进入。你仍然可以在桌面对话框里聊天。';
  const panel = document.createElement('section');
  panel.style.cssText = 'margin:8vh auto;padding:1.5rem;max-width:32rem;background:#faf7f1;color:#253855;border-radius:.8rem';
  panel.setAttribute('role', 'status');
  panel.append(title, help);
  main.replaceChildren(panel);
  console.error('小屋场景初始化失败', error);
}
