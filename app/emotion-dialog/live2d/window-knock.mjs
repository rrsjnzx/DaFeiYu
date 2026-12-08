let context, chime;

export async function soundBell(signal) {
  context ??= new AudioContext();
  if (context.state !== 'running') await context.resume();
  if (signal.aborted || context.state !== 'running') return;
  if (!chime) {
    chime = context.createBuffer(1, Math.ceil(context.sampleRate * .74), context.sampleRate);
    const samples = chime.getChannelData(0);
    // One handbell: the clapper strikes once, then rebounds twice into the ringing metal.
    for (const [onset, strength] of [[0, 1], [.17, .78], [.31, .63]]) {
      const first = Math.round(onset * chime.sampleRate);
      for (let i = first; i < samples.length; i++) {
        const t = (i - first) / chime.sampleRate, phase = 2 * Math.PI * t;
        const attack = 1 - Math.exp(-t * 850);
        samples[i] += strength * attack * (
          .14 * Math.exp(-t * 12) * Math.sin(1175 * phase)
          + .048 * Math.exp(-t * 19) * Math.sin(3023 * phase)
          + .019 * Math.exp(-t * 42) * Math.sin(4820 * phase)
        );
      }
    }
    const fade = Math.round(.025 * chime.sampleRate);
    for (let i = 0; i < fade; i++) samples[samples.length - 1 - i] *= i / fade;
  }
  const source = context.createBufferSource();
  source.buffer = chime;
  source.connect(context.destination);
  const stop = () => source.stop();
  signal.addEventListener('abort', stop, {once:true});
  source.onended = () => { signal.removeEventListener('abort', stop); source.disconnect(); };
  source.start();
}
