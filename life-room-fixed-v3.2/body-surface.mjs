import {seatFaceBands,seatFaceBandHeight,facePaintAtlas,standingExpression,faceSheet,nativeLipBase} from './seat-expression.mjs';

// One intact sprite texture, deformed as a continuous surface. Coordinates in
// rig/motion/map are relative to the source cell (normally 288 x 288 pixels).
// No body-part images, frame blends, blur pass or intermediate scaled bitmap.
const GRID = 96;
const VERTEX = `
precision highp float;
attribute vec2 aUV;
uniform vec2 uSize;
uniform vec2 uViewport;
uniform vec4 uDestination;
uniform vec4 uBody;       // head x, neck y, hip/support y, source anchor x
uniform float uHeadFollow; // rigid head follows the chest; 0 pins raised hands/head
uniform vec4 uMotion;     // lift, expansion ratio, sway, hair displacement
uniform vec2 uSecondary;  // tail displacement, blink closure
uniform vec4 uTail;       // centre x/y, radius x/y
uniform vec3 uMap;        // joint y, lower-body shear, lower-body stretch
varying vec2 vSource;

void main() {
  vec2 source = aUV * uSize;
  vSource = source;
  vec2 p = source;

  float headX = uBody.x;
  float neck = uBody.y;
  float hip = max(neck + 1.0, uBody.z);
  float upper = 1.0 - smoothstep(neck, hip, source.y);
  float shoulder = 1.0 - smoothstep(neck + 8.0, hip, source.y);
  float head = 1.0 - smoothstep(neck - 7.0, neck + 8.0, source.y);
  // Keep the cranium stable while the shoulders/chest breathe beneath it.
  // The complete head still translates rigidly; it is never stretched.
  // All vertical motion tapers out before the support band.
  p.y -= uMotion.x * shoulder * (1.0 - (1.0-uHeadFollow) * head);
  p.x += uMotion.z * upper;
  float chestT = clamp((source.y - neck) / (hip - neck), 0.0, 1.0);
  float torso = sin(chestT * 3.14159265359);
  float torsoWidth = 1.0 - smoothstep(35.0, 65.0, abs(source.x - uBody.w));
  p.x += (source.x - uBody.w) * uMotion.y * torso * torsoWidth;

  float side = source.x < headX ? -1.0 : 1.0;
  float hairSide = smoothstep(28.0, 53.0, abs(source.x - headX));
  float hairTop = smoothstep(neck - 10.0, neck + 20.0, source.y);
  float hairBottom = 1.0 - smoothstep(hip + 5.0, hip + 32.0, source.y);
  float hairWeight = hairSide * hairTop * hairBottom;
  p += vec2(side, 0.23) * uMotion.w * hairWeight;

  vec2 tailD = (source - uTail.xy) / max(uTail.zw, vec2(1.0));
  float tailSide = uTail.x < headX ? -1.0 : 1.0;
  float rootX = uTail.x - tailSide * uTail.z * 0.85;
  float tailRoot = smoothstep(0.0, uTail.z * 0.9, tailSide * (source.x - rootX));
  float tailWeight = (1.0 - smoothstep(0.08, 1.0, length(tailD))) * tailRoot;
  p += vec2(tailSide * 0.20, -1.0) * uSecondary.x * tailWeight;

  // Existing sofa contact interpolation, applied to the same intact surface.
  // The formula is continuous at jointY and has no texture split there.
  float lower = max(0.0, p.y - uMap.x);
  p.x += uMap.y * lower;
  p.y += (uMap.z - 1.0) * lower;
  vec2 pixel = uDestination.xy + p / uSize * uDestination.zw;
  gl_Position = vec4(pixel.x / uViewport.x * 2.0 - 1.0,
                     1.0 - pixel.y / uViewport.y * 2.0, 0.0, 1.0);
}`;

const FRAGMENT = `
precision highp float;
uniform sampler2D uTexture;
uniform vec2 uTextureSize;
uniform vec4 uSourceRect;
uniform vec2 uSecondary;
uniform vec4 uEye0;
uniform vec4 uEye1;
uniform vec2 uSkin0;
uniform vec2 uSkin1;
uniform sampler2D uSeatBands;
uniform vec2 uSeatRow; // active row and offset to authored eyelash samples
uniform vec4 uSeatFace; // gaze x/y and blink closure
uniform sampler2D uPaint;
uniform vec4 uPaintAtlas; // atlas dimensions, then the dimensions of one local patch
uniform vec4 uPaintRect; // source origin, atlas origin
uniform vec4 uMouthZone;
uniform vec3 uSmileAnchor;
uniform vec4 uLip; // centre, relaxed half-width and signed view (2 = profile)
uniform vec4 uEyeBoxA;
uniform vec4 uEyeBoxB;
uniform vec4 uMood; // mouth downturn, parted lips, cheek colour, inward brow
uniform vec2 uTender; // inner brow lift and tears
uniform float uRoundMouth;
varying vec2 vSource;

vec4 sourceAt(vec2 p) {
  vec2 source = clamp(p, vec2(0.5), uSourceRect.zw - vec2(0.5));
  return texture2D(uTexture, (uSourceRect.xy + source) / uTextureSize);
}

vec4 eyelid(vec4 original, vec4 eye, vec2 skinPoint) {
  float closure = clamp(uSecondary.y, 0.0, 1.0);
  if (closure <= 0.0 || eye.z <= 0.0 || eye.w <= 0.0) return original;
  vec2 q = (vSource - eye.xy) / eye.zw;
  if (dot(q,q) > 1.0) return original;
  float edge = sqrt(max(0.0, 1.0 - q.x*q.x));
  // The eye aperture closes inside its own material mask. Vertices, bangs,
  // eyebrows, cheek and face contour do not move or stretch when blinking.
  float closedCurve = 0.10 + 0.18 * (1.0-q.x*q.x);
  float upper = mix(-edge, closedCurve, closure);
  float lower = mix(edge, closedCurve, closure);
  vec4 skin = sourceAt(skinPoint);
  vec4 color = q.y < upper || q.y > lower ? skin : original;
  float lineDistance = abs((q.y-upper)*eye.w);
  // A crisp moving upper lid. No blurred patch or compressed blue iris.
  if (abs(q.x)<0.94 && lineDistance<1.2) {
    color = vec4(vec3(0.085,0.135,0.285)*skin.a,skin.a);
  }
  return color;
}

vec4 featureAt(vec2 source, float layer) {
  vec2 p=source-uPaintRect.xy;
  if(any(lessThan(p,vec2(.5))) || any(greaterThan(p,uPaintAtlas.zw-vec2(.5))))return vec4(0.);
  vec4 paint=texture2D(uPaint,(uPaintRect.zw+p+vec2(layer*uPaintAtlas.z,0.))/uPaintAtlas.xy);
  // Interpolate coverage-weighted pigment, then recover its colour for the
  // coverage mix. Otherwise empty black texels outline the cheek at room scale.
  return vec4(paint.rgb/max(paint.a,.00001),paint.a);
}

vec4 paintedFace(vec4 original) {
  float x=vSource.x,y=vSource.y;
  vec4 local=featureAt(vSource,0.);
  float smile=uSeatFace.z;
  bool mouthArea=uLip.z>0. && abs(x-uLip.x)<max(uLip.z,uSmileAnchor.y)+3.
    && y>=uSmileAnchor.z-1. && y<uSmileAnchor.z+18.;
  if(mouthArea){
    // Original cheek, outline and coverage are always the intact native cel.
    // Interpolate only the two traced ink shapes in the original B drawings.
    if(original.a<.985 || original.r<.70 || original.g<.44 || original.r-original.b<.09)return original;
    float s=smile,halfWidth=mix(uLip.z,uSmileAnchor.y,s);
    float u=(x-mix(uLip.x,uSmileAnchor.x,s))/(2.*halfWidth)+.5;
    if(u<=0. || u>=1.)return original;
    float col=clamp(u*40.-.5,0.,39.);
    float row=uSeatRow.x+uSeatRow.y;
    vec4 a=texture2D(uSeatBands,vec2((floor(col)+.5)/288.,row));
    vec4 b=texture2D(uSeatBands,vec2((min(39.,floor(col)+1.)+.5)/288.,row));
    vec4 bounds=mix(a,b,fract(col))*(255./8.)+uSmileAnchor.z;
    float lobe=1.-pow(abs(2.*u-1.),2.);
    float middle=mix((bounds.x+bounds.y)*.5,(bounds.z+bounds.w)*.5,s) + (1.-1.7*lobe)*uMood.x*2.8;
    float thickness=mix(bounds.y-bounds.x,bounds.w-bounds.z,s*s)+2.8*uMood.y*lobe;
    float v=(y-middle)/max(.55,thickness)+.5;
    if(v<-.8 || v>1.8)return original;
    vec4 relaxed=featureAt(vec2(uLip.x+(2.*u-1.)*uLip.z,mix(bounds.x,bounds.y,v)),1.);
    vec4 fond=featureAt(vec2(uSmileAnchor.x+(2.*u-1.)*uSmileAnchor.y,mix(bounds.z,bounds.w,v)),0.);
    float openness=s*s;
    vec4 ink=mix(vec4(relaxed.rgb*relaxed.a,relaxed.a),vec4(fond.rgb*fond.a,fond.a),openness);
    return vec4(original.rgb*(1.-ink.a)+ink.rgb,original.a);
  }
  bool second=uEyeBoxB.z>0. && abs(x-uEyeBoxB.x)<abs(x-uEyeBoxA.x);
  vec4 box=second?uEyeBoxB:uEyeBoxA;
  vec2 edge=abs(vSource-box.xy)-box.zw;
  if(box.z<=0. || edge.x>2. || edge.y>2.)return original;
  vec2 band=floor(texture2D(uSeatBands,vec2((floor(x)+.5)/288.,uSeatRow.x)).rg*255.+.5);
  float gazeWeight=0.;
  if(band.x>0. && y>=band.x && y<band.y){
    float t=clamp((y-band.x)/max(1.,band.y-band.x),0.,1.);
    float u=clamp((x-box.x+box.z)/(2.*box.z),0.,1.);
    gazeWeight=smoothstep(0.,.21,t)*(1.-smoothstep(.80,1.,t))*sin(3.14159*u);
  }
  vec4 result=sourceAt(vSource-uSeatFace.xy*gazeWeight);
  float w=uSeatFace.w;
  float towardsNose=clamp((x-box.x)/max(1.,box.z)*sign(uLip.x-box.x),-1.,1.);
  w=clamp(w + .31*uMood.w*(.5+.5*towardsNose) + .23*uTender.x*(.6-.4*towardsNose),0.,1.);
  float happyLid=smoothstep(box.y+box.w*(1.01-.24*smile),box.y+box.w*(1.12-.24*smile),y);
  result=mix(result,vec4(local.rgb,1.),local.a*happyLid*smile);
  if(w<=.001)return result;
  // Move the genuine painted lash over the opening. It retains its original
  // tapered ends, colour and curve as the eyelid closes.
  float shut=box.y+1.;
  float eyeQ=clamp(abs((x-box.x)/box.z),0.,1.);
  float top=box.y-box.w*(.93-.58*eyeQ*eyeQ);
  float upper=mix(top,shut,w),lower=mix(box.y+box.w+1.,shut,w);
  float cover=max(1.-smoothstep(upper-.7,upper+.7,y),smoothstep(lower-.4,lower+.6,y));
  cover=max(cover,smoothstep(.82,.98,w));
  result=mix(result,vec4(local.rgb,1.),local.a*cover*smoothstep(.005,.12,w));
  vec4 stroke=featureAt(vSource+vec2(0.,shut-upper),1.);
  return mix(result,vec4(stroke.rgb,1.),stroke.a*smoothstep(.01,.22,w));
}

vec4 seatedFace(vec4 original) {
  vec4 result=paintedFace(original);
  // Use the traced eyes as local coordinates for the brow pencil. At the
  // scale of the hallway a two-pixel inward tip carries more than a tiny lid
  // change. The skin mask leaves hair, side silhouettes and ears untouched.
  bool second=uEyeBoxB.z>0. && abs(vSource.x-uEyeBoxB.x)<abs(vSource.x-uEyeBoxA.x);
  vec4 nearest=second?uEyeBoxB:uEyeBoxA;
  bool skin=original.a>.97 && original.r>.64 && original.r-original.b>.08 && original.g>.39;
  float brow=max(uMood.w,uTender.x);
  if(nearest.z>0. && skin && brow>.08){
    float across=(vSource.x-nearest.x)/nearest.z;
    float inward=across*sign(uLip.x-nearest.x);
    float line=nearest.y-nearest.w*.82-2.+inward*(5.2*uMood.w-4.4*uTender.x);
    float stroke=(1.-smoothstep(.7,1.8,abs(vSource.y-line)))*(1.-smoothstep(.48,.87,abs(across)));
    result.rgb=mix(result.rgb,vec3(.23,.27,.41),stroke*brow);
  }
  if(uRoundMouth>.01 && uLip.z>0. && skin){
    vec2 q=(vSource-vec2(uLip.x,uLip.y+1.5))/vec2(max(2.,uLip.z*.53),max(2.1,uLip.z*.43));
    float inside=1.-smoothstep(.74,1.10,length(q));
    vec3 ink=mix(vec3(.49,.25,.34),vec3(.91,.52,.53),smoothstep(.0,.70,q.y));
    result.rgb=mix(result.rgb,ink,inside*uRoundMouth);
  }
  if(uSeatFace.z<=0. || uLip.z<=0. || result.r-result.b<.12 || result.r<.78)return result;
  vec2 cheeks=vec2(uLip.z*2.3,uLip.y-2.9);
  vec2 p=vec2(abs(vSource.x-uLip.x)-cheeks.x,vSource.y-cheeks.y)/vec2(9.,4.3);
  float flush=(.18*uSeatFace.z+.58*uMood.z)*(1.-smoothstep(0.,1.,length(p)));
  vec3 pigment=mix(result.rgb,vec3(.98,.48,.49),flush);
  vec4 eye=uEyeBoxA.z>0.?uEyeBoxA:uEyeBoxB;
  if(eye.z>0. && uTender.y>.08){
    vec2 droplet=eye.xy+vec2(sign(eye.x-uLip.x)*eye.z*.62,eye.w*(.95+.13*uTender.y));
    float wet=1.-smoothstep(.52,1.,length((vSource-droplet)/vec2(2.35,4.4)));
    pigment=mix(pigment,vec3(.63,.86,.99),wet*uTender.y);
  }
  return vec4(pigment,result.a);
}

void main() {
  vec4 color=sourceAt(vSource);
  float silhouette=color.a;
  if(uSeatRow.x>=0.)color=seatedFace(color);
  else {
    color=eyelid(color,uEye0,uSkin0);
    color=eyelid(color,uEye1,uSkin1);
  }
  // Painted features may change the pigment, never the body's original
  // antialiased silhouette, including a cheek seen in profile.
  gl_FragColor=vec4(color.rgb*(silhouette/max(color.a,.00001)),silhouette);
}`;

function shader(gl, type, source) {
  const compiled = gl.createShader(type);
  gl.shaderSource(compiled, source);
  gl.compileShader(compiled);
  if (!gl.getShaderParameter(compiled, gl.COMPILE_STATUS)) {
    const error = gl.getShaderInfoLog(compiled);
    gl.deleteShader(compiled);
    throw Error('Body surface shader: ' + error);
  }
  return compiled;
}

/**
 * createBodySurface().draw(ctx, image, rect, {rig, motion, map})
 *
 * rect: {sx, sy, sw, sh, dx, dy, dw, dh}; source cell and scene destination.
 * rig:  {anchor:[x,y], head:[x,y], neckY, seated, facing, hipY?, headFollow?,
 *        eyes?:[{center:[x,y], radius:[rx,ry], maskRadius?:[rx,ry],
 *                skin?:[x,y]}, ...],
 *        tail?:{center:[x,y], radius:[rx,ry]}}
 * motion: {lift, expand, sway, hair, tail, blink}; displacement is SOURCE px,
 *         expand is a ratio, blink is 0..1. All default to zero.
 * map: {jointY, shear, stretch}; existing lower-body contact transform.
 *
 * Head, eyes and anchors all refer to the original cell. The caller owns
 * timing, contact placement, clipping and visibility. Static image textures
 * are cached. The output is rendered at scene resolution and copied 1:1 at
 * integer coordinates, so fractional placement is sampled only on the GPU.
 */
export function createBodySurface(stanceArt={},currentSmile=()=>0,currentFace=()=>null) {
  const canvas = document.createElement('canvas');
  canvas.width=canvas.height=1;
  const gl = canvas.getContext('webgl', {
    alpha: true, premultipliedAlpha: true, antialias: false,
    depth: false, stencil: false, preserveDrawingBuffer: true
  });
  if (!gl) throw Error('Body surface requires WebGL');
  const vertex = shader(gl, gl.VERTEX_SHADER, VERTEX);
  const fragment = shader(gl, gl.FRAGMENT_SHADER, FRAGMENT);
  const program = gl.createProgram();
  gl.attachShader(program, vertex);gl.attachShader(program, fragment);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw Error('Body surface program: ' + gl.getProgramInfoLog(program));
  }
  gl.deleteShader(vertex);gl.deleteShader(fragment);

  const vertices = new Float32Array((GRID + 1) ** 2 * 2);
  const indices = new Uint16Array(GRID * GRID * 6);
  for (let y=0, v=0, i=0; y<=GRID; y++) {
    for (let x=0; x<=GRID; x++) {
      vertices[v++] = x / GRID;vertices[v++] = y / GRID;
      if (x===GRID || y===GRID) continue;
      const a=y*(GRID+1)+x, b=a+1, c=a+GRID+1, d=c+1;
      indices[i++]=a;indices[i++]=c;indices[i++]=b;
      indices[i++]=b;indices[i++]=c;indices[i++]=d;
    }
  }
  const vertexBuffer = gl.createBuffer(), indexBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
  const names = ['uSize','uViewport','uDestination','uBody','uHeadFollow','uMotion','uSecondary',
    'uTail','uEye0','uEye1','uSkin0','uSkin1','uSeatBands','uSeatRow','uSeatFace','uPaint','uPaintAtlas','uPaintRect','uMouthZone','uLip','uSmileAnchor','uEyeBoxA','uEyeBoxB','uMood','uTender','uRoundMouth','uMap','uTexture','uTextureSize','uSourceRect'];
  const uniforms = Object.fromEntries(names.map(name=>[name,gl.getUniformLocation(program,name)]));
  const position = gl.getAttribLocation(program,'aUV');
  const textures = new WeakMap(), allocated = new Set();
  const bands=gl.createTexture();
  gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,bands);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,288,seatFaceBandHeight,0,gl.RGBA,gl.UNSIGNED_BYTE,seatFaceBands);
  gl.useProgram(program);gl.uniform1i(uniforms.uSeatBands,1);
  const paint=gl.createTexture();
  gl.activeTexture(gl.TEXTURE2);gl.bindTexture(gl.TEXTURE_2D,paint);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(4));
  gl.uniform1i(uniforms.uPaint,2);
  gl.uniform4f(uniforms.uPaintAtlas,...facePaintAtlas);
  const paintedLids=new Image();
  paintedLids.src=new URL('./assets/interactions/face-material.png',import.meta.url).href;
  const ready=paintedLids.decode().then(()=>{
    gl.activeTexture(gl.TEXTURE2);gl.bindTexture(gl.TEXTURE_2D,paint);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,paintedLids);
    gl.activeTexture(gl.TEXTURE0);
  });
  gl.activeTexture(gl.TEXTURE0);

  function textureFor(image) {
    let entry = textures.get(image);
    if (entry) return entry;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    const stance=faceSheet(image)??Object.keys(stanceArt).find(key=>stanceArt[key]===image);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,nativeLipBase(image,stance));
    entry = {texture, stance, width:image.naturalWidth || image.width,
      height:image.naturalHeight || image.height};
    textures.set(image, entry);allocated.add(texture);
    return entry;
  }

  // These are drawing controls from the desktop's shared affect driver. Ease
  // transitions on the pixel body only; no rendering step changes her mood.
  const pose={ParamMouthForm:0,ParamMouthOpenY:0,MouthFunnel:0,key7:0,CheeckPuff:0,BrowInnerUp:0,key2:0,
    ParamEyeLOpen:1,ParamEyeBallX:0,ParamEyeBallY:0,AngleX:0,AngleY:0};
  let lastFaceTime;
  function draw(ctx, image, rect, {rig={},motion={},map={}}={}) {
    const target=currentFace(),time=performance.now();
    if(target){
      const gain=lastFaceTime==null?1:1-Math.exp(-(time-lastFaceTime)/330);
      for(const key of Object.keys(pose))pose[key]+=((target[key]??pose[key])-pose[key])*gain;
    }
    lastFaceTime=time;
    const {sx,sy,sw,sh,dx,dy,dw,dh}=rect;
    const anchor=rig.anchor ?? [sw/2,sh*.9375];
    const head=rig.head ?? [sw/2,sh*.38];
    const neck=rig.neckY ?? head[1]+36;
    const hip=rig.hipY ?? anchor[1]-(rig.seated?8:48);
    const side=rig.facing===1 || rig.facing===3 ? -1 : 1;
    const tail=rig.tail ?? {center:[head[0]+side*80,hip+8],radius:[40,27]};
    const joint=map.jointY ?? sh, shear=map.shear ?? 0, stretch=map.stretch ?? 1;
    const lift=(motion.lift ?? 0)+pose.AngleY*.16, expand=motion.expand ?? 0, sway=(motion.sway ?? 0)+pose.AngleX*.24;
    const hair=motion.hair ?? 0, tailMotion=motion.tail ?? 0, blink=motion.blink ?? 0;
    const deformation=Math.abs(lift)+Math.abs(sway)+Math.abs(hair)*1.25+
      Math.abs(tailMotion)*1.25+Math.abs(expand)*sw*.5+
      (Math.abs(shear)+Math.abs(stretch-1))*Math.max(0,sh-joint);
    const pad=Math.ceil(3+deformation*Math.max(dw/sw,dh/sh));
    const left=Math.floor(dx-pad), top=Math.floor(dy-pad);
    const width=Math.ceil(dx+dw+pad)-left, height=Math.ceil(dy+dh+pad)-top;
    // Grow in blocks and reuse the backing store. The breath's changing bounds
    // must not cause a GPU framebuffer allocation on every animation frame.
    if(canvas.width<width)canvas.width=Math.ceil(width/64)*64;
    if(canvas.height<height)canvas.height=Math.ceil(height/64)*64;
    gl.viewport(0,0,canvas.width,canvas.height);
    gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER,vertexBuffer);
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position,2,gl.FLOAT,false,0,0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,indexBuffer);
    const texture=textureFor(image);
    gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,texture.texture);
    gl.uniform1i(uniforms.uTexture,0);
    gl.uniform2f(uniforms.uTextureSize,texture.width,texture.height);
    gl.uniform4f(uniforms.uSourceRect,sx,sy,sw,sh);
    gl.uniform2f(uniforms.uSize,sw,sh);
    gl.uniform2f(uniforms.uViewport,canvas.width,canvas.height);
    gl.uniform4f(uniforms.uDestination,dx-left,dy-top,dw,dh);
    gl.uniform4f(uniforms.uBody,head[0],neck,hip,anchor[0]);
    gl.uniform1f(uniforms.uHeadFollow,rig.headFollow??.42);
    gl.uniform4f(uniforms.uMotion,lift,expand,sway,hair);
    gl.uniform2f(uniforms.uSecondary,tailMotion,blink);
    const face=rig.seatExpression||(texture.stance&&standingExpression(texture.stance,sy/288,sx/288,motion.faceTime,blink,motion.faceGain));
    gl.uniform2f(uniforms.uSeatRow,face?(face.row+.5)/seatFaceBandHeight:-1,1/seatFaceBandHeight);
    if(face){
      gl.uniform4f(uniforms.uPaintRect,...face.paint);
      gl.uniform4f(uniforms.uMouthZone,...face.mouth);
      gl.uniform4f(uniforms.uLip,...face.lip);
      gl.uniform3f(uniforms.uSmileAnchor,...face.strong);
      gl.uniform4f(uniforms.uEyeBoxA,...(face.boxes[0]??[0,0,0,0]));
      gl.uniform4f(uniforms.uEyeBoxB,...(face.boxes[1]??[0,0,0,0]));
      const smile=Math.min(1,Math.max(0,pose.ParamMouthForm,motion.smile??rig.smile??currentSmile()));
      const closure=Math.max(face.closure,(1-pose.ParamEyeLOpen)*.73);
      gl.uniform4f(uniforms.uSeatFace,face.gaze[0]+pose.ParamEyeBallX*4,face.gaze[1]-pose.ParamEyeBallY*4,smile,closure);
      gl.uniform4f(uniforms.uMood,Math.max(0,-pose.ParamMouthForm),pose.ParamMouthOpenY,pose.key7,pose.CheeckPuff);
      gl.uniform2f(uniforms.uTender,pose.BrowInnerUp,pose.key2);
      gl.uniform1f(uniforms.uRoundMouth,Math.min(1,Math.max(pose.MouthFunnel,(pose.ParamEyeLOpen-1)*4*pose.ParamMouthOpenY)));
    }
    gl.uniform4f(uniforms.uTail,...tail.center,...tail.radius);
    for(let i=0;i<2;i++) {
      const eye=rig.eyes?.[i];
      const mask=eye?.maskRadius ?? eye?.radius.map((r,j)=>r*(j===0?.90:.84));
      const skin=eye?.skin ?? (eye?[eye.center[0],eye.center[1]+eye.radius[1]+3]:[0,0]);
      gl.uniform4f(uniforms['uEye'+i],...(eye?[...eye.center,...mask]:[0,0,0,0]));
      gl.uniform2f(uniforms['uSkin'+i],...skin);
    }
    gl.uniform3f(uniforms.uMap,joint,shear,stretch);
    gl.drawElements(gl.TRIANGLES,indices.length,gl.UNSIGNED_SHORT,0);
    ctx.drawImage(canvas,0,0,width,height,left,top,width,height);
  }

  function dispose() {
    gl.deleteTexture(paint);
    gl.deleteTexture(bands);
    for(const texture of allocated)gl.deleteTexture(texture);
    allocated.clear();gl.deleteBuffer(vertexBuffer);gl.deleteBuffer(indexBuffer);
    gl.deleteProgram(program);
  }
  return {draw,dispose,ready,preload:images=>{for(const image of images)textureFor(image);}};
}
