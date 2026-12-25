import * as THREE from 'three';
import { noiseTexture, branchTexture } from './textures.js';

export const SUN = new THREE.Vector3(0.74, 0.345, 0.46).normalize();
export const shared = { tNoise: { value: null }, uTime: { value: 0 } };

const HEAD = /* glsl */`
uniform sampler2D tNoise; uniform float uTime;
varying vec3 vW; varying float vLat; varying float vTop;
vec4 tri(vec3 p, vec3 n, float s){ vec3 w = pow(abs(n), vec3(4.)); w /= w.x+w.y+w.z;
  return texture2D(tNoise, p.zy*s)*w.x + texture2D(tNoise, p.xz*s)*w.y + texture2D(tNoise, p.xy*s)*w.z; }
`;
const VERT = /* glsl */`
attribute float aLat; attribute float aTop;
varying vec3 vW; varying float vLat; varying float vTop;`;

// `solid`: faces turned away from the sun stay dark, however much the relief tips them towards it
function surface(mat, albedo, relief, solid = false) {
  mat.onBeforeCompile = (s) => {
    s.uniforms.tNoise = shared.tNoise; s.uniforms.uTime = shared.uTime;
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${VERT}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vW = (modelMatrix * instanceMatrix * vec4(position,1.)).xyz;
        #else
          vW = (modelMatrix * vec4(position,1.)).xyz;
        #endif
        vLat = aLat; vTop = aTop;`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${HEAD}\n${relief}\n${albedo}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 gN = inverseTransformDirection(normalize(vNormal), viewMatrix);
        float sRough = .95; float sAO = 1.;
        diffuseColor.rgb = albedo(vW, gN, sRough, sAO);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = sRough;')
      .replace('#include <normal_fragment_maps>', `
        { float dist = length(vViewPosition); float k = 1. / (1. + dist * .012);
          float h0 = relief(vW, gN);
          vec3 dpx = -dFdx(vViewPosition), dpy = -dFdy(vViewPosition); vec3 nn = normal;
          float dhx = dFdx(h0), dhy = dFdy(h0);
          vec3 r1 = cross(dpy, nn), r2 = cross(nn, dpx); float det = dot(dpx, r1);
          vec3 grad = sign(det) * (dhx * r1 + dhy * r2);
          normal = normalize(max(abs(det),1e-7) * nn - clamp(k,0.,1.) * grad); }`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        reflectedLight.indirectDiffuse *= sAO; reflectedLight.indirectSpecular *= sAO*sAO; reflectedLight.directDiffuse *= mix(1., sAO, .5);${solid ? `
        { float lit = smoothstep(-.03, .10, dot(gN, vec3(${SUN.toArray().map((v) => v.toFixed(4)).join(',')}))); reflectedLight.directDiffuse *= lit; reflectedLight.directSpecular *= lit; }` : ''}`);
  };
  mat.customProgramCacheKey = () => albedo + relief + solid;
  return mat;
}

const STRATA = /* glsl */`
// layered sandstone: soft horizontal bands that wander, plus broad weathering
float bands(vec3 p, vec4 lo){ float y = p.y + (lo.r-.5)*5.; return texture2D(tNoise, vec2(y*.031, .13)).r*.55 + texture2D(tNoise, vec2(y*.105, .47 + p.x*.002)).b*.45; }`;
const EARTH_RELIEF = STRATA + /* glsl */`
float ruts(float x){ float a = abs(x) - 1.06; return exp(-a*a*9.); }
float relief(vec3 p, vec3 n){
  float road = 1. - smoothstep(3., 5., abs(vLat));
  float steep = 1. - smoothstep(.52, .76, n.y);
  vec4 a = tri(p, n, .11), b = tri(p, n, .43), c = tri(p, n, .031);
  float soil = b.b*.045 + a.b*.12 + a.r*.25 + texture2D(tNoise, vec2(p.z*.62, p.x*.085+p.y*.05)).b*.16*smoothstep(6.,11.,abs(vLat));
  float rock = bands(p, c)*.9 + c.r*2.2 + a.r*.8 + b.b*.12;
  return mix(mix(soil, soil*.2 - ruts(vLat)*.06, road), rock, steep);
}`;
const EARTH = /* glsl */`
vec3 albedo(vec3 p, vec3 n, inout float rough, inout float ao){
  vec4 big = texture2D(tNoise, p.xz*.0061), mid = texture2D(tNoise, p.xz*.043), fine = texture2D(tNoise, p.xz*.37), grit = texture2D(tNoise, p.xz*1.7);
  float al = abs(vLat);
  // packed dirt road
  vec3 dust = mix(vec3(.255,.170,.104), vec3(.385,.272,.176), fine.b*.3+mid.r*.7); dust *= .9 + .22*texture2D(tNoise, vec2(vLat*.42, p.z*.018)).b;
  float r = ruts(vLat + (mid.b-.5)*.22);
  dust = mix(dust, vec3(.105,.070,.045), r*.85);
  dust *= .92 + .13*grit.b;
  // bare soil with olive and ochre patches, never a full carpet of grass
  vec3 soil = mix(vec3(.165,.115,.068), vec3(.33,.232,.135), mid.r*.65 + fine.b*.4);
  vec3 turf = mix(vec3(.078,.086,.032), vec3(.235,.195,.070), mid.b*.5 + fine.r*.55);
  float t = smoothstep(.40,.66, mid.g*.55 + big.r*.35 + fine.b*.22);
  vec3 side = mix(soil, turf, t*.78) * (.50 + .66*fine.b) * mix(1., .72, smoothstep(.45,.7,mid.g));
  // moss creeping down the flanks
  float comb = texture2D(tNoise, vec2(p.z*.62, p.x*.085+p.y*.05)).b; vec3 moss = mix(vec3(.052,.058,.018), vec3(.215,.205,.062), comb*.75 + mid.r*.45 - .1);
  side = mix(side, moss*(.7+.55*grit.b), smoothstep(6., 11., al + (mid.r-.5)*7.)*smoothstep(.22,.46, big.g*.4+mid.g*.6));
  vec3 col = mix(dust, side, smoothstep(2.5, 4.3, al + (fine.r-.5)*1.1 + (mid.b-.5)*1.4));
  // sandstone where it is steep
  vec4 lo = tri(p, n, .031), c2 = tri(p, n, .15), c3 = tri(p, n, .6);
  float far = 1./(1.+length(vViewPosition)*.006); c2 = mix(vec4(.5), c2, clamp(far*1.6,0.,1.)); c3 = mix(vec4(.5), c3, clamp(far*1.2,0.,1.));
  float s = smoothstep(.76, .55, n.y + (mid.r-.5)*.30 + (c2.r-.5)*.16 + vTop*(.24 + (lo.g-.5)*.5));
  float b = bands(p, lo);
  vec3 rock = mix(vec3(.185,.095,.060), vec3(.45,.250,.160), clamp(b*.75 + lo.r*.45 - .08,0.,1.));
  rock *= .66 + .38*c2.b + .24*c3.b; rock = mix(rock, rock*vec3(.62,.60,.62), smoothstep(.55,.8,c2.g)*.6);
  rock = mix(rock, moss, smoothstep(.50,.74, n.y + c2.r*.32)*.7); rock *= mix(vec3(1.), vec3(.30,.33,.39), vTop);
  col = mix(mix(col, vec3(.024,.030,.018), vTop*.94), rock, s);
  ao = mix(mix(.66,1.,fine.b), mix(.62,1.,c2.r*.6+b*.5), s);
  rough = .96; return col;
}`;

// Boulders are smooth weathered terracotta; spires (vTop = 1) carry fine horizontal striations
const ROCK_RELIEF = STRATA + /* glsl */`
float ribs(vec3 p, vec4 c){ float y = p.y*1.25 + (c.r-.5)*4.; return texture2D(tNoise, vec2(y*.12, .31 + (p.x+p.z)*.004)).b*.6 + texture2D(tNoise, vec2(y*.36, .77 + (p.x-p.z)*.010)).b*.4; }
float relief(vec3 p, vec3 n){ vec4 c = tri(p, n, .045), a = tri(p, n, .2), b = tri(p, n, .7);
  return mix(c.r*.6 + a.r*.12 + a.b*.05 + b.b*.04, c.r*.8 + a.r*.3 + b.b*.05 + ribs(p, c)*.34, vTop); }`;
const ROCK = /* glsl */`
vec3 albedo(vec3 p, vec3 n, inout float rough, inout float ao){
  vec4 c = tri(p, n, .045), a = tri(p, n, .2), g = tri(p, n, .7); float b = mix(a.r, ribs(p, c), vTop);
  vec3 col = mix(vec3(.165,.086,.052), vec3(.345,.190,.114), clamp(b*.65 + c.r*.5 - .08,0.,1.));
  col = mix(col, col*vec3(.80,.78,.80), vTop*.6);
  col *= .78 + .24*a.b + .18*g.b; col = mix(col, col*vec3(.58,.54,.54), smoothstep(.62,.86,a.g)*.4);
  col = mix(col, vec3(.23,.155,.095), smoothstep(.72,1.,n.y)*.35);
  ao = mix(.7,1.,a.r) * mix(.55,1.,smoothstep(-.75,.1,n.y)); rough = .9; return col;
}`;

// The giants: weathered brown plates split by dark cracks, with moss creeping out of the deep ones.
// Below zero, vTop says how deep in a fold of skin the spot is.
const HIDE_RELIEF = /* glsl */`
vec3 h33(vec3 p){ p = fract(p*vec3(.1031,.1030,.0973)); p += dot(p, p.yxz+33.33); return fract((p.xxy+p.yxx)*p.zyx); }
vec2 cracks(vec3 p){ vec3 i=floor(p), f=fract(p); float a=9., b=9., id=0.;
  for(int z=-1;z<=1;z++)for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ vec3 g=vec3(x,y,z); vec3 h=h33(i+g), r=g+h-f; float d=dot(r,r); if(d<a){b=a;a=d;id=h.x;}else if(d<b)b=d; }
  return vec2(sqrt(b)-sqrt(a), id); }
// only the smooth part of the noise bends the cracks, so they curve instead of fraying
vec4 triL(vec3 p, vec3 n, float s, float l){ vec3 w = pow(abs(n), vec3(4.)); w /= w.x+w.y+w.z; return textureLod(tNoise, p.zy*s, l)*w.x + textureLod(tNoise, p.xz*s, l)*w.y + textureLod(tNoise, p.xy*s, l)*w.z; }
vec3 warp(vec3 p, vec3 n){ return p + (vec3(triL(p,n,.021,3.5).r, triL(p+31.,n,.024,3.5).r, triL(p+67.,n,.019,3.5).r)-.5)*3.6 + (vec3(triL(p,n,.10,3.).r, triL(p+11.,n,.11,3.).r, triL(p+23.,n,.09,3.).r)-.5)*1.0 + (vec3(triL(p,n,.31,2.).r, triL(p+5.,n,.33,2.).r, triL(p+17.,n,.29,2.).r)-.5)*.22; }
vec4 gCr = vec4(-1.);
vec4 hide(vec3 p, vec3 n){ if(gCr.x<0.){ vec3 q = warp(p,n); gCr = vec4(cracks(q*vec3(.19,.22,.16)), cracks(q*vec3(.47,.55,.42)+7.)); } return gCr; }
float relief(vec3 p, vec3 n){ float d = max(vTop,0.) * (1.-smoothstep(7.8,10.6,abs(vLat))); vec4 b = tri(p, n, .23), m = tri(p, n, .05); vec4 c = hide(p,n);
  float skin = smoothstep(0.,.05+.07*m.g,c.x)*.30 + smoothstep(0.,.45,c.x)*.12 + smoothstep(0.,.075,c.z)*.16 + smoothstep(0.,.4,c.z)*.13 + b.r*.20 + b.b*.045;
  return mix(skin, b.b*.05 + b.r*.16, d); }`;
const HIDE = /* glsl */`
vec3 albedo(vec3 p, vec3 n, inout float rough, inout float ao){
  vec4 c = hide(p, n); vec4 b = tri(p, n, .23), m = tri(p, n, .027), k = tri(p, n, .07), g = tri(p, n, .9); float fold = max(-vTop, 0.);
  float grain = tri(p*vec3(1.,.42,1.), n, .55).b;
  vec3 col = mix(vec3(.228,.136,.110), vec3(.452,.296,.258), clamp(b.r*.42 + m.r*.38 + c.w*.34 - .10,0.,1.));
  col *= .60 + .46*grain + .22*g.b; col = mix(col, col*vec3(.70,.66,.66), smoothstep(.55,.9,k.r)*.45);
  col *= mix(.66, 1.08, smoothstep(0.,.34,c.z)) * mix(.74, 1.04, smoothstep(0.,.30,c.x));        // plates darken towards their edges
  float wide = .035 + .085*smoothstep(.3,.8,k.r);
  vec3 moss = mix(vec3(.040,.038,.017), vec3(.120,.110,.042), b.b);
  col = mix(col, moss, (1.-smoothstep(wide*.6, wide*2.6, c.x + (b.r-.5)*.09))*.66);           // olive halo
  col = mix(col, moss, smoothstep(.80,1.05, m.g + n.y*.10 + (b.r-.5)*.3)*.30);
  col = mix(vec3(.014,.012,.009), col, smoothstep(wide*.30, wide*1.05, c.x));                    // deep creases
  col = mix(vec3(.026,.018,.012), col, .10+.90*smoothstep(.008, .056*(.45+m.b), c.z + (b.b-.5)*.03)); // thin cracks
  col = mix(col, moss*.55, smoothstep(.25,.75,fold)*.45) * (1. - .80*fold);                       // folds and sockets fall into shadow
  float d = max(vTop,0.) * (1.-smoothstep(7.4, 11.2, abs(vLat) + (m.b-.5)*3. + (b.r-.5)*3.));
  vec3 dust = mix(vec3(.165,.100,.061), vec3(.285,.182,.112), b.r*.35 + b.b*.15 + m.r*.5);
  float a = abs(vLat)-1.06; dust *= 1. - .5*exp(-a*a*6.)*(.6+.5*b.b);
  dust = mix(dust, dust*.62, smoothstep(.55,.8,k.g)*.5);
  col = mix(col, dust, d);
  ao = mix(mix(.35,1.,smoothstep(0.,.10,c.x))*mix(.6,1.,smoothstep(0.,.14,c.z)), 1., d) * mix(.42, 1., smoothstep(-.9,.1,n.y)) * (1.-.72*fold); rough = .88; return col;
}`;

const BARK_RELIEF = /* glsl */`float relief(vec3 p, vec3 n){ return tri(p, n, .28).r*.22 + tri(p*vec3(1.,.4,1.), n, .6).b*.05; }`;
const BARK = /* glsl */`
vec3 albedo(vec3 p, vec3 n, inout float rough, inout float ao){ vec4 a = tri(p*vec3(1.,.4,1.), n, .5), b = tri(p,n,.13);
  vec3 col = mix(vec3(.175,.092,.062), vec3(.43,.248,.176), clamp(a.b*.55+b.r*.6-.06,0.,1.)); col *= .82+.3*tri(p,n,.9).b;
  col = mix(col, vec3(.105,.098,.036), smoothstep(.62,.98, n.y*.7 + b.g*.5)*.7);                 // moss settles on top
  rough=.88; ao = mix(.6,1.,smoothstep(-.8,.2,n.y)); return col; }`;

export function createMaterials() {
  shared.tNoise.value = noiseTexture();
  const std = () => new THREE.MeshStandardMaterial({ roughness: 0.95 });
  const tree = new THREE.MeshLambertMaterial({ map: branchTexture(), alphaTest: 0.36, side: THREE.DoubleSide, vertexColors: true });
  tree.onBeforeCompile = (s) => {        // foliage uses soft, rounded normals regardless of card facing
    s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', 'float faceDirection = 1.0; vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;');
  };
  const grass = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  grass.onBeforeCompile = (s) => {
    s.uniforms.uTime = shared.uTime;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        { vec4 q = instanceMatrix * vec4(0.,0.,0.,1.); float w = sin(uTime*2.1 + q.x*.4 + q.z*.23) + .5*sin(uTime*4.3 + q.z*.9);
          transformed.x += w * .07 * position.y; transformed.z += w * .05 * position.y; }`);
    s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', 'float faceDirection = 1.0; vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;');
  };
  const moss = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 1 });
  moss.onBeforeCompile = (s) => {
    s.uniforms.uTime = shared.uTime;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime; attribute float aSway;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.x += sin(uTime*1.1 + position.z*.35)*aSway*.5; transformed.z += sin(uTime*.8 + position.x*.5)*aSway*.35;');
    s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', 'float faceDirection = 1.0; vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;');
  };
  return {
    earth: surface(std(), EARTH, EARTH_RELIEF), rock: surface(std(), ROCK, ROCK_RELIEF),
    hide: surface(std(), HIDE, HIDE_RELIEF, true), antler: surface(std(), BARK, BARK_RELIEF, true), tree, grass, moss,
  };
}

export function eyeMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uOpen: { value: 0 }, uTime: shared.uTime },
    vertexShader: 'varying vec3 vP; varying vec3 vN; void main(){ vP = normalize(position); vN = normalize(mat3(modelMatrix)*normal); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: /* glsl */`uniform float uOpen, uTime; varying vec3 vP; varying vec3 vN;
      void main(){ vec3 p = vP; float zz = p.z*1.1 + p.y*.14; float lid = uOpen*1.12*pow(max(0.,1.-zz*zz),.45);
        float r = length(vec2(p.y, p.z*1.18)), q = clamp(p.y/.56,-1.,1.), sun = max(0.,dot(vN,vec3(.74,.345,.46)));
        float slit = smoothstep(.0,.05, abs(p.z*1.05 + p.y*.18) - .150*(1.-q*q) + .06*smoothstep(.75,1.,q*q));
        float rays = .95+.05*sin(atan(p.y,p.z)*46.+sin(r*30.));
        vec3 iris = mix(vec3(1.22,.49,.26), vec3(1.05,.30,.075), smoothstep(.25,.80,r))*rays; iris = mix(iris, vec3(.16,.040,.012), smoothstep(.78,.98,r));
        iris = mix(vec3(.014,.013,.016), iris, slit);
        iris *= mix(.25,1.,smoothstep(0.,.30, lid-abs(p.y))) * mix(1.,.5,smoothstep(.35,.85,p.y)) * (.55+.6*sun);       // shade under the lids
        iris += vec3(1.2,1.15,1.05)*exp(-dot(vec2(p.y-.02,p.z*1.2),vec2(p.y-.02,p.z*1.2))*34.)*.75;             // soft sky glint
        vec3 skin = vec3(.105,.058,.040)*(.25+.9*sun)*(.7+.3*sin(p.y*30.));
        gl_FragColor = vec4(mix(skin, iris, step(abs(p.y), lid)), 1.); }`,
  });
}
