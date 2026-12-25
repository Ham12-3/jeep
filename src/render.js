// Frame pipeline: opaque scene -> ray-marched cloud sea + haze -> dust -> motion blur -> bloom -> grade
import * as THREE from 'three';
import { SUN, shared } from './materials.js';
import { puffTexture } from './textures.js';
import { rng, LITE } from './noise.js';

const SKY = /* glsl */`
uniform vec3 uSun;
vec3 skyBase(vec3 d){
  float y = max(d.y, 0.);
  vec3 zen = vec3(.125,.240,.395), mid = vec3(.285,.455,.630), hor = vec3(.84,.79,.62);
  vec3 c = mix(hor, mid, 1.-exp(-y*6.5)); c = mix(c, zen, smoothstep(.12,.85,y));
  float s = max(dot(d, uSun), 0.);
  c += vec3(1.,.62,.28)*(pow(s,5.)*.22 + pow(s,48.)*.6);
  return c;
}`;
const FULL = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }';

// Quality ladder, best first: resolution, cloud steps, contact-shading samples, blur samples, reach of scenery detail, shadows every n frames
const LEVELS = [[1, 52, 10, 12, 1, 1], [0.86, 52, 10, 12, 1, 1], [0.74, 44, 8, 10, 0.85, 1], [0.62, 36, 6, 8, 0.7, 1], [0.52, 30, 5, 6, 0.55, 2], [0.42, 24, 4, 5, 0.42, 2]];
export const LOWEST = LEVELS.length - 1;

// Some browsers' graphics (seen in iPhone Safari) answer "in shadow" to every built-in depth comparison. Ask one
// question with a known answer: is .5 in front of an empty shadow map? If that fails, shadows compare depths by hand.
function depthCompareWorks(r) {
  if (location.hash === '#plain-shadows') return false;
  const dt = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType); dt.compareFunction = THREE.LessEqualCompare; dt.minFilter = dt.magFilter = THREE.LinearFilter;
  const a = new THREE.WebGLRenderTarget(4, 4, { depthTexture: dt }), b = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false }), px = new Uint8Array(4), s = new THREE.Scene(), c = new THREE.Camera();
  const m = new THREE.ShaderMaterial({ uniforms: { t: { value: dt } }, vertexShader: FULL, fragmentShader: 'uniform highp sampler2DShadow t; void main(){ gl_FragColor = vec4(texture(t, vec3(.5,.5,.5)),0.,0.,1.); }', depthTest: false, depthWrite: false });
  const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m); q.frustumCulled = false; s.add(q);
  r.setRenderTarget(a); r.clear(); r.setRenderTarget(b); r.render(s, c); r.readRenderTargetPixels(b, 0, 0, 1, 1, px); r.setRenderTarget(null); for (const o of [a, b, dt, m, q.geometry]) o.dispose();
  return px[0] > 200;
}
function plainShadows() {
  const k = 'shadowmap_pars_fragment', src = THREE.ShaderChunk[k], from = src.indexOf('float depth = textureLod( shadowMap, shadowCoord.xy, 0.0 ).r;'), to = src.indexOf('#endif', from); if (from < 0 || to < 0) return;
  THREE.ShaderChunk[k] = src.slice(0, from) + `float phi = 6.2831853 * fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( .06711056, .00583715 ) ) ) ); shadow = 0.;
    for ( int i = 0; i < 5; i ++ ) { float a = phi + float( i ) * 2.3999632; shadow += step( shadowCoord.z, textureLod( shadowMap, shadowCoord.xy + vec2( cos( a ), sin( a ) ) * sqrt( ( float( i ) + .5 ) / 5. ) * shadowRadius / shadowMapSize, 0. ).r ) * .2; }
    ` + src.slice(to + 6);
}

export class Renderer {
  constructor(canvas) {
    const r = this.r = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    r.toneMapping = THREE.NoToneMapping; r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.autoClear = false; r.info.autoReset = false;
    this.compare = depthCompareWorks(r); if (!this.compare) { r.shadowMap.type = THREE.BasicShadowMap; plainShadows(); }
    this.scene = new THREE.Scene(); this.fx = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(62, 1, 0.4, 7000);
    this.scale = 1; this.level = 0; this.reach = 1; this.shadowEvery = 1; this.n = 0; this.time = 0; this.blur = 1;
    this.prevVP = new THREE.Matrix4(); this.vp = new THREE.Matrix4(); this.first = true;

    const sun = this.sun = new THREE.DirectionalLight('#ffbf86', 8.6); sun.castShadow = true; sun.shadow.mapSize.set(LITE ? 2048 : 4096, LITE ? 2048 : 4096);
    const c = sun.shadow.camera; c.left = c.bottom = -105; c.right = c.top = 105; c.near = 1; c.far = 620; sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.09; sun.shadow.radius = 2.2;
    this.scene.add(sun, sun.target);
    this.scene.add(new THREE.HemisphereLight('#8fb4e6', '#5d4634', 0.42));
    this.tri = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); this.tri.frustumCulled = false; this.qs = new THREE.Scene(); this.qs.add(this.tri); this.qc = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.makeSky(); this.makePasses(); this.makeDust();
  }

  makeSky() {
    const m = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, depthTest: false,
      uniforms: { uSun: { value: SUN }, tNoise: shared.tNoise },
      vertexShader: 'varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix*vec4(mat3(viewMatrix)*position,1.); gl_Position = p.xyww; }',
      fragmentShader: /* glsl */`varying vec3 vD; uniform sampler2D tNoise; ${SKY}
      vec3 moon(vec3 c, vec3 d, vec3 m, float R, vec3 lit, float amt){
        vec3 r = normalize(cross(m, vec3(0.,1.,0.))), u = cross(r, m); vec2 q = vec2(dot(d,r), dot(d,u))/R; float l = dot(q,q); if(l>1. || dot(d,m)<0.) return c;
        vec3 n = vec3(q, sqrt(1.-l)); float k = max(0., dot(n, normalize(lit))); float t = texture2D(tNoise, q*.19+.3).r*.6 + texture2D(tNoise, q*.5).g*.4;
        return c + vec3(.86,.90,.95)*smoothstep(0.,.55,k)*(.55+.6*t)*amt*smoothstep(1.,.985,l); }
      void main(){ vec3 d = normalize(vD); vec3 c = skyBase(d);
        if(d.y>0.){ vec2 p = d.xz/(d.y+.16); float a = texture2D(tNoise, p*vec2(.035,.13)+.2).r, b = texture2D(tNoise, p*vec2(.16,.5)).b;
          float ci = smoothstep(.52,.95,a*.75+b*.35)*smoothstep(.03,.3,d.y); c = mix(c, vec3(1.02,.93,.84), ci*.34); }
        c = moon(c, d, normalize(vec3(.31,.30,-1.)), .105, vec3(.75,.4,.5), .34);
        c = moon(c, d, normalize(vec3(.03,.40,-1.)), .019, vec3(.95,.25,.08), .75);
        gl_FragColor = vec4(c, 1.); }`,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), m); this.sky.frustumCulled = false; this.sky.renderOrder = -10; this.scene.add(this.sky);

    const env = new THREE.Scene(); env.add(new THREE.Mesh(new THREE.SphereGeometry(10, 48, 32), new THREE.ShaderMaterial({
      side: THREE.BackSide, uniforms: { uSun: { value: SUN } }, vertexShader: 'varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: `varying vec3 vD; ${SKY} void main(){ vec3 d = normalize(vD); vec3 c = skyBase(d); if(d.y<0.) c = mix(vec3(.72,.70,.70), vec3(.22,.13,.07), smoothstep(0.,-.35,d.y)); gl_FragColor = vec4(c,1.); }` })));
    const pm = new THREE.PMREMGenerator(this.r); this.scene.environment = pm.fromScene(env, 0.02).texture; this.scene.environmentIntensity = 0.5;

    // Cumulus towers: real volumes, ray-marched once at start-up into pictures lit from the true sun direction
    this.towers = new THREE.Group(); const r = rng(77), views = [0, 1, 2].flatMap((v) => [0, 1].map((k) => this.cumulus(v * 2 + k + 1, [0, -1.57, 1.57][v])));
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * 6.283 + r() * 0.2, near = Math.atan2(Math.sin(a), Math.cos(a)), v = Math.abs(near) < 0.8 ? 0 : near < 0 ? 1 : 2, D = 4200 + r() * 900, S = 640 + Math.pow(r(), 1.5) * 1150;
      const s = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: views[v * 2 + (i % 2)], transparent: true, depthWrite: false, opacity: 0.93 }));
      s.position.set(Math.sin(a) * D, S * 0.38 - 90, -Math.cos(a) * D); s.scale.set(S * 1.25, S, 1); s.rotation.y = -a; s.renderOrder = -5; s.frustumCulled = false; this.towers.add(s);
    }
    this.scene.add(this.towers);
  }

  cumulus(seed, az) {
    const r = rng(seed * 31 + 5), N = LITE ? 256 : 640, balls = [], ball = (x, y, z, q) => balls.push(new THREE.Vector4(x, y, z, q));
    const lean = (r() - 0.5) * 0.3, tall = 1.0 + r() * 0.35;                         // one main tower, shoulders and a broad foot
    for (let i = 0; i < 9; i++) { const t = i / 8; ball(lean * t + (r() - 0.5) * 0.22 * (1 - t * 0.4), 0.16 + t * tall, (r() - 0.5) * 0.2, 0.33 * (1 - t * 0.52) * (0.85 + r() * 0.35)); }
    for (let i = 0; i < 11; i++) { const s = i % 2 ? 1 : -1, t = r(); ball(s * (0.28 + t * 0.5), 0.10 + r() * (0.62 - t * 0.45), (r() - 0.5) * 0.3, 0.14 + r() * 0.13); }
    const sx = SUN.x * Math.cos(az) + SUN.z * Math.sin(az), sz = -SUN.x * Math.sin(az) + SUN.z * Math.cos(az);
    const mat = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { uB: { value: balls }, uL: { value: new THREE.Vector3(Math.sign(sx) * Math.max(Math.abs(sx), 0.62), SUN.y + 0.08, sz * 0.12).normalize() }, uS: { value: seed * 7.3 } }, vertexShader: FULL, fragmentShader: /* glsl */`
      varying vec2 vUv; uniform vec4 uB[20]; uniform vec3 uL; uniform float uS;
      vec3 h3(vec3 p){ p = fract(p*vec3(.1031,.1030,.0973)); p += dot(p, p.yxz+33.33); return fract((p.xxy+p.yxx)*p.zyx); }
      float wor(vec3 p){ vec3 i=floor(p), f=fract(p); float a=1.; for(int z=-1;z<=1;z++)for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ vec3 g=vec3(x,y,z), v=g+h3(i+g)-f; a=min(a,dot(v,v)); } return sqrt(a); }
      float shape(vec3 p){ float s = 0.; for(int i=0;i<20;i++){ vec3 v = p-uB[i].xyz; s += exp(-22.*(length(v)-uB[i].w)); } return -log(max(s,1e-9))/22.; }
      float dens(vec3 p, bool fine){ float d = shape(p); if(d>.12) return -d; p += uS; float w = (wor(p*5.2)-.45)*.115 + (wor(p*11.7)-.45)*.055; if(fine) w += (wor(p*26.)-.45)*.026; return -(d+w); }
      void main(){ vec2 u = vec2((vUv.x-.5)*2.1, vUv.y*1.68-.06); vec3 p = vec3(u, .62); float T = 1., have = 0.; vec3 acc = vec3(0.), lit = vec3(.7,.75,.8); float j = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898,78.233)))*43758.5453); p.z -= j*.012; int c = 0;
        for(int i=0;i<110;i++){ if(p.z<-.6 || T<.02) break; float d = dens(p, true);
          if(d<=0.){ p.z -= max(.007, -d*.62); continue; }
          if(c%4==0){ float s = 0.; for(int k=1;k<=5;k++){ float g = .018*float(k*k)*.55+.012; s += clamp(dens(p+uL*g, k<2)*9.,0.,1.)*(.22+.06*float(k)); }
            float up = clamp(dens(p+vec3(0.,.10,.03), false)*7.,0.,1.), sun = exp(-s*2.7), ht = smoothstep(0.,1.3,p.y);
            vec3 amb = mix(vec3(.40,.46,.53), vec3(.42,.51,.62), ht)*(1.-.45*up); lit = amb*.58 + vec3(.80,.665,.50)*sun*mix(.6,1.,ht); }
          c++; float a = 1.-exp(-min(d*55.,1.)*1.15); acc += T*a*lit; T *= 1.-a; p.z -= .010; }
        float A = 1.-T; vec3 col = A>.001 ? acc/A : lit; float foot = smoothstep(.02,.62,u.y);
        col = mix(vec3(.72,.71,.63), col, .35+.65*foot); A *= smoothstep(.0,.45,u.y)*smoothstep(1.05,.92,abs(u.x)); gl_FragColor = vec4(col, A); }` });
    const rt = new THREE.WebGLRenderTarget(N, N, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    this.tri.material = mat; this.r.setRenderTarget(rt); this.r.render(this.qs, this.qc); this.r.setRenderTarget(null); mat.dispose(); return rt.texture;
  }

  makePasses() {
    const half = (o = {}) => new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false, ...o });
    this.rt0 = half({ depthBuffer: true, samples: 4 }); this.rt0.depthTexture = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType);
    this.rt1 = half(); this.rt2 = half(); this.bloom = [0, 1, 2, 3, 4].map(() => [half(), half()]);
    const pass = (uniforms, fragmentShader) => new THREE.ShaderMaterial({ uniforms, vertexShader: FULL, fragmentShader, depthTest: false, depthWrite: false });
    const U = this.U = { tColor: { value: this.rt0.texture }, tDepth: { value: this.rt0.depthTexture }, tNoise: shared.tNoise, uTime: shared.uTime, uInv: { value: new THREE.Matrix4() }, uCam: { value: new THREE.Vector3() }, uSun: { value: SUN }, uPrev: { value: this.prevVP }, uSteps: { value: 52 }, uAO: { value: 10 }, uPr: { value: new THREE.Vector2(1, 1) } };

    this.clouds = pass(U, /* glsl */`
      varying vec2 vUv; uniform sampler2D tColor, tNoise; uniform highp sampler2D tDepth; uniform mat4 uInv; uniform vec3 uCam; uniform float uTime; uniform int uSteps, uAO; uniform vec2 uPr; ${SKY}
      vec3 at(vec2 u){ vec4 q = uInv*vec4(u*2.-1., texture2D(tDepth,u).r*2.-1., 1.); return q.xyz/q.w; }
      float H(vec2 p, float l){
        vec2 w = vec2(uTime*1.3, uTime*.5);
        float a = textureLod(tNoise, (p+w)/1750., max(0.,l-1.8)).g, b = textureLod(tNoise, (p+w*1.6)/520.+.37, l).g, c = textureLod(tNoise, (p+w*2.2)/163.+.71, l+1.7).g, d = textureLod(tNoise, (p+w*2.6)/54., l+3.2).r;
        a = a*a*(3.-2.*a); b = 1.-(1.-b)*(1.-b); return -86. + a*43. + b*27. + c*13. + d*2.2; }
      void main(){
        vec4 src = texture2D(tColor, vUv); float z = texture2D(tDepth, vUv).r;
        vec4 q = uInv*vec4(vUv*2.-1., z*2.-1., 1.); vec3 wp = q.xyz/q.w; vec3 rd = normalize(wp-uCam); float ts = z>=1. ? 1e5 : length(wp-uCam);
        vec3 col = src.rgb; float jit = fract(sin(dot(gl_FragCoord.xy, vec2(39.346,11.135)))*43758.5453);
        if(ts<170.){   // contact shading so wheels, rocks and trunks sit in the ground
          vec3 N = normalize(cross(dFdx(wp), dFdy(wp))); N *= sign(dot(N, uCam-wp)); float o = 0.;
          for(int i=0;i<uAO;i++){ float a = (float(i)+jit)*2.399, rr = 2.3*sqrt((float(i)+.6)/float(uAO)); vec3 v = at(vUv + vec2(cos(a),sin(a))*rr*uPr/ts) - wp; float l = length(v)+1e-4; o += max(0., dot(N,v)/l - .1)*smoothstep(3.6,.6,l); }
          col *= mix(1., clamp(1.-o*1.7/float(uAO),.28,1.), smoothstep(170.,90.,ts)); }
        vec3 hd = normalize(vec3(rd.x, max(rd.y,.0)*.4+.015, rd.z)); vec3 haze = skyBase(hd); haze = mix(haze, vec3(.46,.58,.72), .55);
        if(z<1.){ float f = 1.-exp(-ts*.00030 - max(0.,ts-350.)*.00046); f *= mix(1., .7, smoothstep(0.,120.,wp.y)); col = mix(col, haze, clamp(f,0.,.94)); }
        // cloud sea
        const float top = -5., bot = -90.; float t0 = 0., t1 = ts;
        if(uCam.y>top){ t0 = rd.y<-1e-4 ? (top-uCam.y)/rd.y : 1e6; }
        if(rd.y<-1e-4) t1 = min(ts, (bot-uCam.y)/rd.y); else if(rd.y>1e-4) t1 = min(ts, (top-uCam.y)/rd.y);
        if(t0<t1){
          float t = t0 + .4*fract(sin(dot(gl_FragCoord.xy, vec2(12.9898,78.233)))*43758.5453), T = 1.; vec3 acc = vec3(0.); vec3 lit = vec3(0.); bool have = false; float tl = 0.;
          for(int i=0;i<uSteps;i++){
            if(t>=t1 || T<.02) break; vec3 p = uCam+rd*t; float l = log2(1.+t/420.); float d = p.y - H(p.xz, l);
            float st;
            if(d<0.){
              st = 1.1 + t*.010; st = min(st, t1-t+.01);
              if(!have || t-tl>14.+t*.03){ have = true; tl = t; float e = 3.5 + t*.012; float h0 = H(p.xz,l), hx = H(p.xz+vec2(e,0.),l)-H(p.xz-vec2(e,0.),l), hz = H(p.xz+vec2(0.,e),l)-H(p.xz-vec2(0.,e),l);
                vec3 n = normalize(vec3(-hx, 2.*e*.55, -hz)); float df = pow(clamp(dot(n,uSun)*.62+.38,0.,1.),1.55); float sh = 0.; for(int k=1;k<4;k++){ float g = float(k)*(11.+t*.01); sh += smoothstep(0.,14., H(p.xz+uSun.xz*g,l) - h0 - uSun.y*g*.62)*.36; }
                float ht = smoothstep(-60.,-20.,h0);
                vec3 amb = mix(vec3(.17,.265,.44), vec3(.31,.42,.59), ht); vec3 sun = vec3(1.16,.925,.70)*df*(1.-.85*sh); lit = amb*.88 + sun*mix(.4,1.,ht); }
              float a = 1.-exp(-st*(.07+.16*clamp(-d*.16,0.,1.3)));
              acc += T*a*lit; T *= 1.-a; t += st;
            } else { st = max(d/(abs(rd.y)+.62), .7+t*.008); t += st; }
          }
          if(T>.02 && t<t1 && ts>t1) { acc += T*vec3(.55,.62,.72); T = 0.; }          // ran out of steps far away
          if(ts>=t1 && rd.y<0. && t>=t1 && ts>1e4){ acc += T*lit; T = 0.; }
          float fd = have ? tl : t0; float f = 1.-exp(-fd*.00022); f = clamp(f,0.,1.); f = mix(f,1.,smoothstep(2200.,6500.,fd));
          vec3 cl = acc; float A = 1.-T; cl = mix(cl, mix(vec3(.50,.585,.72), mix(haze, vec3(.62,.67,.74), .35), smoothstep(900.,5000.,fd))*A, f);
          cl *= mix(.80, 1., clamp(-rd.y*3.5,0.,1.)); col = col*T + cl;
        }
        gl_FragColor = vec4(col, src.a); }`);

    this.motion = pass({ tA: { value: this.rt1.texture }, tMask: { value: this.rt0.texture }, tDepth: U.tDepth, uInv: U.uInv, uPrev: U.uPrev, uK: { value: 0.5 }, uN: { value: 12 } }, /* glsl */`
      varying vec2 vUv; uniform sampler2D tA, tMask; uniform highp sampler2D tDepth; uniform mat4 uInv, uPrev; uniform float uK; uniform int uN;
      void main(){ vec4 c = texture2D(tA, vUv); float m = texture2D(tMask, vUv).a; float z = texture2D(tDepth, vUv).r;
        vec4 q = uInv*vec4(vUv*2.-1., z*2.-1., 1.); q /= q.w; vec4 p = uPrev*q; vec2 v = (vUv - (p.xy/p.w*.5+.5))*uK; if(p.w<=0.) v = vec2(0.);
        float l = length(v); v *= min(1., .055/max(l,1e-5));
        if(m<.5 || l<.0004){ gl_FragColor = vec4(c.rgb,1.); return; }
        float j = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898,78.233)))*43758.5453)-.5; vec3 s = c.rgb; float w = 1.;
        for(int i=0;i<uN;i++){ float k = (float(i)+j+.5)/float(uN)-.5; vec2 u = vUv+v*k; float mm = step(.5, texture2D(tMask,u).a)*step(0.,u.x)*step(u.x,1.)*step(0.,u.y)*step(u.y,1.); s += min(texture2D(tA,u).rgb,vec3(8.))*mm; w += mm; }
        gl_FragColor = vec4(s/w,1.); }`);
    this.bright = pass({ tA: { value: null }, uPx: { value: new THREE.Vector2() }, uTh: { value: 1 } }, /* glsl */`
      varying vec2 vUv; uniform sampler2D tA; uniform vec2 uPx; uniform float uTh;
      void main(){ vec3 c = vec3(0.); for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ vec3 s = min(texture2D(tA, vUv+vec2(x,y)*uPx).rgb, vec3(12.)); float l = max(s.r,max(s.g,s.b)); c += s*mix(1., smoothstep(1.05,2.6,l), uTh); } gl_FragColor = vec4(c/9.,1.); }`);
    this.gauss = pass({ tA: { value: null }, uD: { value: new THREE.Vector2() } }, /* glsl */`
      varying vec2 vUv; uniform sampler2D tA; uniform vec2 uD;
      void main(){ vec3 c = texture2D(tA,vUv).rgb*.227; c += (texture2D(tA,vUv+uD*1.385).rgb+texture2D(tA,vUv-uD*1.385).rgb)*.316; c += (texture2D(tA,vUv+uD*3.231).rgb+texture2D(tA,vUv-uD*3.231).rgb)*.0703; gl_FragColor = vec4(c,1.); }`);
    this.final = pass({ tA: { value: this.rt2.texture }, b0: { value: this.bloom[0][0].texture }, b1: { value: this.bloom[1][0].texture }, b2: { value: this.bloom[2][0].texture }, b3: { value: this.bloom[3][0].texture }, b4: { value: this.bloom[4][0].texture }, uTime: shared.uTime, uFade: { value: 1 }, uAsp: { value: 1 }, uFx: { value: 0 }, uPx: { value: new THREE.Vector2() } }, /* glsl */`
      varying vec2 vUv; uniform sampler2D tA,b0,b1,b2,b3,b4; uniform float uTime,uFade,uAsp,uFx; uniform vec2 uPx;
      vec3 aces(vec3 x){ return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.); }
      void main(){ vec2 d = vUv-.5;
        vec3 c = vec3(texture2D(tA,vUv-d*.0004*(1.+uFx*1.5)).r, texture2D(tA,vUv).g, texture2D(tA,vUv+d*.0004*(1.+uFx*1.5)).b);
        vec3 s = (texture2D(tA,vUv+uPx*vec2(1.,0.)).rgb+texture2D(tA,vUv-uPx*vec2(1.,0.)).rgb+texture2D(tA,vUv+uPx*vec2(0.,1.)).rgb+texture2D(tA,vUv-uPx*vec2(0.,1.)).rgb)*.25; c = max(c + (c-s)*.22, 0.);
        c += (texture2D(b0,vUv).rgb+texture2D(b1,vUv).rgb+texture2D(b2,vUv).rgb+texture2D(b3,vUv).rgb+texture2D(b4,vUv).rgb)*.075;
        c = aces(c*.84); float l = dot(c, vec3(.2126,.7152,.0722));
        c = mix(vec3(l), c, .96); c = mix(c*vec3(.95,.995,1.05), c*vec3(1.04,1.,.95), smoothstep(.08,.62,l)); c = mix(c, c*c*(3.-2.*c), .28);
        c *= 1. - dot(d*vec2(min(uAsp,1.8)*.62,1.), d*vec2(min(uAsp,1.8)*.62,1.))*.85;
        c = pow(max(c,0.), vec3(1./2.2)); c += (fract(sin(dot(gl_FragCoord.xy+fract(uTime)*61.7, vec2(12.9898,78.233)))*43758.5453)-.5)*.026;
        gl_FragColor = vec4(c*uFade,1.); }`);
  }

  // --- dust, smoke and debris --------------------------------------------------------------
  makeDust() {
    const MAX = this.maxDust = 620, g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    const A = (n, s) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(MAX * s), s); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(n, a); return a; };
    this.dA = A('aP', 4); this.dB = A('aC', 4); this.dR = A('aR', 1); g.instanceCount = 0;
    this.dust = []; this.dustGeo = g;
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, depthTest: false, premultipliedAlpha: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      uniforms: { tPuff: { value: puffTexture() }, tDepth: { value: this.rt0.depthTexture }, uRes: { value: new THREE.Vector2() }, uNF: { value: new THREE.Vector2() }, tSh: { value: null }, uSh: { value: new THREE.Matrix4() } },
      vertexShader: `uniform highp ${this.compare ? 'sampler2DShadow' : 'sampler2D'} tSh; uniform mat4 uSh; attribute vec4 aP, aC; attribute float aR; varying vec2 vU; varying vec4 vC; varying float vZ; varying float vS;
        void main(){ vec4 v = viewMatrix*vec4(aP.xyz,1.); float c = cos(aR), s = sin(aR); vec2 q = mat2(c,s,-s,c)*position.xy; v.xy += q*aP.w; vU = position.xy*.5+.5; vC = aC; vec4 q4 = uSh*vec4(aP.xyz+vec3(0.,.4,0.),1.); vec3 sc = q4.xyz/q4.w; float li = 0.; for(int i=0;i<4;i++){ vec2 o = vec2(float(i&1)*2.-1., float(i>>1)*2.-1.)*aP.w*.0032; li += ${this.compare ? 'texture(tSh, vec3(sc.xy+o, sc.z-.001))' : 'step(sc.z-.001, textureLod(tSh, sc.xy+o, 0.).r)'}; } if(sc.x<0.||sc.x>1.||sc.y<0.||sc.y>1.) li = 4.; vC.rgb *= mix(vec3(.20,.23,.29), vec3(1.06,1.,.94), li*.25); vZ = -v.z; vS = aP.w; gl_Position = projectionMatrix*v; }`,
      fragmentShader: `uniform sampler2D tPuff; uniform highp sampler2D tDepth; uniform vec2 uRes, uNF; varying vec2 vU; varying vec4 vC; varying float vZ, vS;
        void main(){ vec4 p = texture2D(tPuff, vU); float z = texture2D(tDepth, gl_FragCoord.xy/uRes).r*2.-1.; float sd = 2.*uNF.x*uNF.y/(uNF.y+uNF.x-z*(uNF.y-uNF.x));
          float f = clamp((sd-vZ)/(vS*.6+.02),0.,1.)*smoothstep(1.2,4.5,vZ+step(vS,.3)*5.); float a = p.a*vC.a*f; vec3 c = vC.rgb*mix(.55,1.35,p.r); gl_FragColor = vec4(c*a, a); }`,
    });
    this.dustMesh = new THREE.Mesh(g, m); this.dustMesh.frustumCulled = false; this.fx.add(this.dustMesh);
  }

  // o: {x,y,z, vx,vy,vz, size, grow, life, a, r,g,b, grav, drag}
  puff(o) { if (this.dust.length >= this.maxDust) this.dust.shift(); o.t = 0; o.rot = Math.random() * 6.28; o.vr = (Math.random() - 0.5) * 0.9; this.dust.push(o); }
  stepDust(dt) {
    const D = this.dust; let n = 0;
    for (let i = 0; i < D.length; i++) {
      const p = D[i]; p.t += dt; if (p.t >= p.life) continue;
      const k = Math.exp(-(p.drag ?? 1.4) * dt); p.vx *= k; p.vz *= k; p.vy = p.vy * k - (p.grav || 0) * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.rot += p.vr * dt; D[n++] = p;
    }
    D.length = n;
    const c = this.camera.position; D.sort((a, b) => ((b.x - c.x) ** 2 + (b.z - c.z) ** 2) - ((a.x - c.x) ** 2 + (a.z - c.z) ** 2));
    for (let i = 0; i < n; i++) { const p = D[i], t = p.t / p.life; this.dA.setXYZW(i, p.x, p.y, p.z, p.size + p.grow * Math.sqrt(p.t)); this.dB.setXYZW(i, p.r, p.g, p.b, p.a * Math.min(1, p.t * 14) * (1 - t) * (1 - t * 0.4)); this.dR.setX(i, p.rot); }
    this.dustGeo.instanceCount = n; this.dA.needsUpdate = this.dB.needsUpdate = this.dR.needsUpdate = true;
  }

  setLevel(l) {
    this.level = l; let ao, blur; [this.scale, this.U.uSteps.value, ao, blur, this.reach, this.shadowEvery] = LEVELS[l]; this.U.uAO.value = ao; this.motion.uniforms.uN.value = blur;
    this.resize(this.w || innerWidth, this.h || innerHeight);
  }

  resize(w, h) {
    this.w = w; this.h = h; const pr = Math.min(devicePixelRatio || 1, LITE ? 1.5 : 1.6) * this.scale; this.r.setPixelRatio(pr); this.r.setSize(w, h, false);
    const W = Math.max(8, Math.floor(w * pr)), Hh = Math.max(8, Math.floor(h * pr)); this.W = W; this.H = Hh;
    this.rt0.setSize(W, Hh); this.rt1.setSize(W, Hh); this.rt2.setSize(W, Hh);
    this.bloom.forEach((b, i) => { for (const t of b) t.setSize(Math.max(2, W >> (i + 1)), Math.max(2, Hh >> (i + 1))); });
    this.camera.aspect = w / h; this.dustMesh.material.uniforms.uRes.value.set(W, Hh); this.final.uniforms.uAsp.value = w / h; this.final.uniforms.uPx.value.set(1 / W, 1 / Hh);
    this.first = true;
  }

  draw(mat, target) { this.tri.material = mat; this.r.setRenderTarget(target); this.r.render(this.qs, this.qc); }

  focusSun(p, ahead) {
    const s = this.sun, T = 210 / s.shadow.mapSize.x, t = s.target.position; t.set(p.x + ahead.x * 62, p.y - 4, p.z + ahead.z * 62);
    // snap to shadow texels so edges do not crawl
    const right = this._r ||= new THREE.Vector3(0, 1, 0).cross(SUN).normalize(), up = this._u ||= new THREE.Vector3().crossVectors(SUN, right).normalize();
    const a = t.dot(right), b = t.dot(up); t.addScaledVector(right, Math.round(a / T) * T - a).addScaledVector(up, Math.round(b / T) * T - b);
    s.position.copy(t).addScaledVector(SUN, 320);
  }

  render(dt, slow = 1) {
    const { r, camera: c, U } = this; r.info.reset();
    c.updateProjectionMatrix(); c.updateMatrixWorld(); this.vp.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
    if (this.first) { this.prevVP.copy(this.vp); this.first = false; }
    { const f = 0.5 / Math.tan(c.fov * Math.PI / 360); U.uPr.value.set(f / c.aspect, f); }
    U.uInv.value.copy(this.vp).invert(); U.uCam.value.copy(c.position); this.motion.uniforms.uK.value = Math.min(1.6, (1 / 60) / Math.max(dt, 0.004)) * 0.62 * this.blur;
    this.dustMesh.material.uniforms.uNF.value.set(c.near, c.far);
    this.towers.position.set(c.position.x, 0, c.position.z);
    r.shadowMap.autoUpdate = false; r.shadowMap.needsUpdate = this.n++ % this.shadowEvery === 0;
    r.setRenderTarget(this.rt0); r.setClearColor(0x000000, 1); r.clear(); r.render(this.scene, c);
    this.draw(this.clouds, this.rt1);
    const sh = this.sun.shadow, du = this.dustMesh.material.uniforms; if (sh.map && sh.map.depthTexture) { du.tSh.value = sh.map.depthTexture; du.uSh.value.copy(sh.matrix); this.dustMesh.visible = true; } else this.dustMesh.visible = false;
    r.setRenderTarget(this.rt1); r.render(this.fx, c);
    this.draw(this.motion, this.rt2);
    let src = this.rt2.texture;
    this.bloom.forEach(([a, b], i) => {
      this.bright.uniforms.tA.value = src; this.bright.uniforms.uTh.value = i ? 0 : 1; this.bright.uniforms.uPx.value.set(1 / a.width / 2, 1 / a.height / 2); this.draw(this.bright, a);
      this.gauss.uniforms.tA.value = a.texture; this.gauss.uniforms.uD.value.set(1 / a.width, 0); this.draw(this.gauss, b);
      this.gauss.uniforms.tA.value = b.texture; this.gauss.uniforms.uD.value.set(0, 1 / a.height); this.draw(this.gauss, a); src = a.texture;
    });
    this.draw(this.final, null);
    this.prevVP.copy(this.vp);
  }
}
