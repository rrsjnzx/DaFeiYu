// Small movements are relative to the gaze and posture chosen by the expression.
// Each fixation is held. Eyes arrive first and the head follows more slowly.
export function createIdlePerformance(random = Math.random) {
  let elapsed = 0, breathPhase = 0, nextLook = 1 + random() * 1.5;
  let nextBlink = 2.5 + random() * 2.5, blinkStart = -2, blinkLength = .2;
  let targetX = 0, targetY = 0, eyeX = 0, eyeY = 0, headX = 0, headY = 0;
  let attention = 0, breathAmplitude = .35, tracking = 0;

  return function applyIdle(display, dt, attending, cursor = null) {
    const face = display.parameters;
    const energy = display.a / 100;
    const uncertainty = Math.max(0, -display.d / 100);
    const tension = Math.max(0, -display.p / 100) * energy;
    elapsed += dt;
    attention += ((attending ? 1 : 0) - attention) * (1 - Math.exp(-dt * 4));

    if (elapsed >= nextLook) {
      const reach = .17 + .23 * uncertainty + .12 * energy;
      targetX = (random() * 2 - 1) * reach;
      targetY = (random() * 2 - 1) * reach * .55;
      nextLook = elapsed + (2.6 + random() * 3.2) * (1 - .35 * energy);
    }
    const focus = 1 - .82 * attention;
    const eyeSpeed = 1 - Math.exp(-dt * (11 + 7 * energy));
    const headSpeed = 1 - Math.exp(-dt * 2.4);
    tracking += ((cursor ? 1 : 0) - tracking) * (1 - Math.exp(-dt * 5));
    eyeX += ((cursor ? cursor.x * .90 : targetX * focus) - eyeX) * eyeSpeed;
    eyeY += ((cursor ? cursor.y * .78 : targetY * focus) - eyeY) * eyeSpeed;
    headX += (eyeX - headX) * headSpeed;
    headY += (eyeY - headY) * headSpeed;
    // Redirect the gaze, but keep the expression's tilt and don't reset its blink or breath.
    face.ParamEyeBallX = face.ParamEyeBallX * (1 - .76 * tracking) + eyeX;
    face.ParamEyeBallY = face.ParamEyeBallY * (1 - .76 * tracking) + eyeY;
    face.AngleX += headX * (14 + 9 * tracking);
    face.AngleY += headY * (12 + 8 * tracking);
    face.AngleZ += 1.6 * attention + 3 * headX;

    if (elapsed >= nextBlink) {
      blinkStart = elapsed;
      blinkLength = .17 + .07 * (1 - energy);
      nextBlink = elapsed + 3.2 + random() * 3.5 + .9 * attention;
    }
    const phase = (elapsed - blinkStart) / blinkLength;
    if (phase >= 0 && phase < 1) {
      const open = phase < .35 ? 1 - phase / .35 : Math.max(0, (phase - .46) / .54);
      const eased = open * open * (3 - 2 * open);
      face.ParamEyeLOpen *= eased;
      face.ParamEyeROpen *= eased;
    }

    // Integrate the rate so a sudden change of mood cannot jump to a new breath.
    const cycleSeconds = 5.7 - 1.7 * energy - .6 * tension;
    breathPhase = (breathPhase + dt * 2 * Math.PI / cycleSeconds) % (2 * Math.PI);
    const inhale = Math.sin(breathPhase);
    breathAmplitude += (.35 - .09 * tension - breathAmplitude) * (1 - Math.exp(-dt * 1.5));
    face.ParamBreath = .5 + inhale * breathAmplitude;
    face.AngleY += 1.35 * inhale;
    // Position inputs feed the author's shoulder and hip physics. Keep the feet planted.
    face.PositionY = 1.7 * inhale;
    face.PositionX = .65 * Math.sin(breathPhase - .55);
    face.PositionZ = 0;
  };
}
