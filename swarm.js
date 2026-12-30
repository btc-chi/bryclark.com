/* swarm.js: one draw call, up to 400,000 dots.
   Every scene is a list of target positions. The GPU moves the dots there.
   When a scene is a film, each dot reads its colour from the live video frame. */
(function () {
  'use strict';
  const N = 400000;

  const VERT = `
  precision highp float;
  attribute vec4 pA, pB; attribute vec4 cA, cB; attribute float s;
  uniform vec2 uRes, uPtr; uniform float uT, uTime, uDpr, uF, uSwirl, uStat;
  uniform vec2 uSize, uDrift, uTexOn, uRA, uRB;
  uniform sampler2D tA, tB;
  varying vec4 v; varying float vS;
  vec3 rot(vec3 p, vec2 r){
    float c=cos(r.x), n=sin(r.x); p=vec3(c*p.x+n*p.z, p.y, c*p.z-n*p.x);
    c=cos(r.y); n=sin(r.y); return vec3(p.x, c*p.y-n*p.z, n*p.y+c*p.z);
  }
  float h(float x){ return fract(sin(x*127.1)*43758.5453); }
  void main(){
    float t=clamp((uT-s*.45)/.55,0.,1.), e=t*t*(3.-2.*t);
    vec3 p=mix(rot(pA.xyz,uRA),rot(pB.xyz,uRB),e);
    float k=sin(3.14159*e)*uSwirl, a=s*251.;
    p.xy+=k*vec2(cos(a+p.y*.006+e*3.),sin(a*1.7+p.x*.006+e*3.))*(.35+h(s));
    p.xy+=mix(uDrift.x,uDrift.y,e)*vec2(sin(uTime*.9+s*411.),cos(uTime*.8+s*733.));
    vec2 q=p.xy-uPtr; float l=length(q);
    p.xy+=q/(l+.5)*uF*exp(-l*l/9000.)*(.6+.6*h(s+.3));
    vec4 a4=cA, b4=cB;
    if(uTexOn.x>.5) a4=vec4(texture2D(tA,cA.xy).rgb,cA.a);
    if(uTexOn.y>.5) b4=vec4(texture2D(tB,cB.xy).rgb,cB.a);
    v=mix(a4,b4,e);
    if(uStat>0.){
      float r=h(s+floor(uTime*24.)*.013);
      v.rgb=mix(v.rgb,vec3(r*r),uStat);
      p.x+=(h(floor(p.y/7.)+floor(uTime*24.))-.5)*60.*uStat;
    }
    float w=1100./(1100.+p.z);
    gl_Position=vec4(p.xy*w/(uRes*.5)*vec2(1.,-1.),clamp(p.z/4000.,-.9,.9),1.);
    v.rgb*=1.-clamp(p.z/1500.,0.,.55);
    vS=max(1.,mix(uSize.x*pA.w,uSize.y*pB.w,e)*w*uDpr);
    gl_PointSize=vS;
  }`;
  const FRAG = `
  precision mediump float; uniform float uSq; varying vec4 v; varying float vS;
  void main(){
    float a=v.a;
    if(vS>3.5 && uSq<.5){ float d=length(gl_PointCoord-.5)*vS; a*=clamp(vS*.5-d,0.,1.); }
    if(a<.02) discard;
    gl_FragColor=vec4(v.rgb*a,a);
  }`;

  function Swarm(canvas) {
    const gl = canvas.getContext('webgl', { alpha: true, antialias: false, premultipliedAlpha: true, powerPreference: 'high-performance' });
    if (!gl || gl.getParameter(gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS) < 2) return null;
    const sh = (type, src) => { const o = gl.createShader(type); gl.shaderSource(o, src); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
    const prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog); gl.useProgram(prog);
    const U = {}, A = {};
    ['uSq', 'uRes', 'uPtr', 'uT', 'uTime', 'uDpr', 'uF', 'uSwirl', 'uStat', 'uSize', 'uDrift', 'uTexOn', 'uRA', 'uRB', 'tA', 'tB'].forEach(n => U[n] = gl.getUniformLocation(prog, n));
    ['pA', 'pB', 'cA', 'cB', 's'].forEach(n => { A[n] = gl.getAttribLocation(prog, n); gl.enableVertexAttribArray(A[n]); });
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform1i(U.tA, 0); gl.uniform1i(U.tB, 1);

    const seeds = new Float32Array(N);
    for (let i = 0; i < N; i++) seeds[i] = Math.random();
    seeds[0] = 0;
    const mk = data => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW); return b; };
    const side = () => { const p = new Float32Array(N * 4), c = new Uint16Array(N * 4); return { p, c, pb: mk(p), cb: mk(c), n: 0, size: 1, drift: 0, tex: null, rot: [0, 0], spin: false }; };
    let a = side(), b = side();
    const sb = mk(seeds);
    const blank = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, blank);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array([20, 14, 14]));

    const me = { N, W: 0, H: 0, stat: 0, ptr: [0, 0], force: 0, yaw: 0, pitch: 0, still: false, limit: 0, get count() { return Math.round(Math.min(b.n, shown || b.n)); } };
    let shown = 0; // me.limit > 0 draws only the first dots, bigger, so few dots still read as a picture
    let T = 1, dur = 1, swirl = 0, dpr = 1, maxDpr = 2, last = 0, slow = 0, frames = 0;

    me.resize = function () {
      me.W = canvas.clientWidth; me.H = canvas.clientHeight;
      dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
      canvas.width = Math.round(me.W * dpr); canvas.height = Math.round(me.H * dpr);
      gl.viewport(0, 0, canvas.width, canvas.height);
    };

    /* Films and photos: a poster first, then live video frames in the same texture */
    me.media = function (poster, video) {
      const m = { tex: gl.createTexture(), w: 16, h: 9, el: null, on: false, src: video, onsize: null };
      gl.bindTexture(gl.TEXTURE_2D, m.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array([40, 28, 28]));
      for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      const img = new Image();
      m.ready = new Promise(res => {
        img.onload = () => { m.w = img.naturalWidth; m.h = img.naturalHeight; if (!m.live) put(m, img); res(); };
        img.onerror = () => res();
      });
      img.src = poster;
      m.play = () => {
        m.on = true;
        if (!m.src) return;
        if (!m.el) {
          const v = m.el = document.createElement('video');
          v.muted = v.loop = v.playsInline = true; v.setAttribute('muted', ''); v.setAttribute('playsinline', '');
          v.preload = 'auto'; v.src = m.src; v.className = 'feed'; v.tabIndex = -1;
          document.body.appendChild(v);
        }
        m.el.play().catch(() => {});
      };
      m.stop = () => { m.on = false; if (m.el) m.el.pause(); };
      return m;
    };
    function put(m, src) {
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, m.tex);
      try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, src); } catch (e) { /* frame not decodable yet */ }
    }

    const R = (p, r) => { // same rotation as the shader
      let c = Math.cos(r[0]), n = Math.sin(r[0]); let x = c * p[0] + n * p[2], z = c * p[2] - n * p[0], y = p[1];
      c = Math.cos(r[1]); n = Math.sin(r[1]); return [x, c * y - n * z, n * y + c * z];
    };
    function bake() { // freeze a half-finished move so the next one starts from where the dots are
      const n = Math.max(a.n, b.n), p = [0, 0, 0], q = [0, 0, 0], ra = rotOf(a), rb = rotOf(b);
      for (let i = 0; i < n; i++) {
        const j = i * 4; let t = Math.min(1, Math.max(0, (T - seeds[i] * .45) / .55)); t = t * t * (3 - 2 * t);
        for (let k = 0; k < 3; k++) { p[k] = a.p[j + k]; q[k] = b.p[j + k]; }
        const P = R(p, ra), Q = R(q, rb);
        for (let k = 0; k < 3; k++) b.p[j + k] = P[k] + (Q[k] - P[k]) * t;
        b.p[j + 3] = a.p[j + 3] + (b.p[j + 3] - a.p[j + 3]) * t;
      }
      b.size = a.size + (b.size - a.size) * T; b.n = n; b.rot = [0, 0]; b.spin = false;
    }
    const rotOf = o => o.spin ? [me.yaw, me.pitch] : o.rot;

    /* spec: { n, size, fill(i, p, c, j), media, drift, dur, swirl, spin } */
    me.to = function (spec) {
      if (T < 1) bake(); else b.rot = rotOf(b);
      b.spin = false;
      const t = a; a = b; b = t;
      const n = Math.min(N, spec.n), was = a.n || 1;
      // New dots are born from existing ones
      for (let i = was; i < n; i++) { const j = i * 4, k = (i % was) * 4; for (let x = 0; x < 4; x++) { a.p[j + x] = a.p[k + x]; a.c[j + x] = a.c[k + x]; } }
      for (let i = 0; i < n; i++) { b.p[i * 4 + 3] = 1; b.p[i * 4 + 2] = 0; b.c[i * 4 + 3] = 65535; spec.fill(i, b.p, b.c, i * 4); }
      // Spare dots fold back into the ones that stay
      for (let i = n; i < was; i++) { const j = i * 4, k = (i % n) * 4; for (let x = 0; x < 4; x++) { b.p[j + x] = b.p[k + x]; b.c[j + x] = b.c[k + x]; } }
      b.n = n; b.size = spec.size; b.drift = spec.drift || 0; b.tex = spec.media || null; b.spin = !!spec.spin; b.rot = [0, 0];
      const m = Math.max(n, was);
      up(a, m); up(b, m);
      T = me.still ? 1 : 0; dur = spec.dur || 1.6; swirl = me.still ? 0 : (spec.swirl == null ? 70 : spec.swirl);
    };
    function up(o, n) {
      gl.bindBuffer(gl.ARRAY_BUFFER, o.pb); gl.bufferSubData(gl.ARRAY_BUFFER, 0, o.p.subarray(0, n * 4));
      gl.bindBuffer(gl.ARRAY_BUFFER, o.cb); gl.bufferSubData(gl.ARRAY_BUFFER, 0, o.c.subarray(0, n * 4));
    }
    const at = (loc, buf, n, type, norm) => { gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.vertexAttribPointer(loc, n, type, norm, 0, 0); };

    me.frame = function (now) {
      const dt = Math.min(.05, (now - last) / 1000 || 0), raw = now - last; last = now;
      // Drop resolution, never dots, when a device can't keep up
      if (raw < 400) { frames++; slow += raw; if (frames === 50) { if (slow / 50 > 30 && maxDpr > .75) { maxDpr = Math.max(.75, dpr * .72); me.resize(); } frames = slow = 0; } }
      T = Math.min(1, T + dt / dur);
      me.stat = Math.max(0, me.stat - dt * 2.4);
      for (const o of [a, b]) {
        const m = o.tex;
        if (m && m.on && m.el && m.el.readyState >= 2 && (o === b || T < 1)) { m.live = true; put(m, m.el); }
      }
      if (me.limit || shown) {
        const goal = me.limit || b.n;
        shown = me.still || !shown ? goal : Math.exp(Math.log(shown) + (Math.log(goal) - Math.log(shown)) * Math.min(1, dt * 9));
        if (Math.abs(shown - goal) < goal * .004) shown = goal;
        if (!me.limit && shown > b.n * .98) shown = 0;
      }
      const grow = shown ? Math.min(9, Math.sqrt(b.n / Math.max(1, shown))) : 1;
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      at(A.pA, a.pb, 4, gl.FLOAT, false); at(A.pB, b.pb, 4, gl.FLOAT, false);
      at(A.cA, a.cb, 4, gl.UNSIGNED_SHORT, true); at(A.cB, b.cb, 4, gl.UNSIGNED_SHORT, true);
      at(A.s, sb, 1, gl.FLOAT, false);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, a.tex ? a.tex.tex : blank);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, b.tex ? b.tex.tex : blank);
      gl.uniform2f(U.uRes, me.W, me.H); gl.uniform2f(U.uPtr, me.ptr[0], me.ptr[1]);
      gl.uniform1f(U.uT, T); gl.uniform1f(U.uTime, (now / 1000) % 600); gl.uniform1f(U.uDpr, dpr);
      gl.uniform1f(U.uF, me.still ? 0 : me.force); gl.uniform1f(U.uSwirl, swirl); gl.uniform1f(U.uStat, me.still ? 0 : me.stat);
      gl.uniform2f(U.uSize, a.size, b.size * grow); gl.uniform1f(U.uSq, b.spin && T > .6 ? 1 : 0); // square dots close the gaps on app screens
      gl.uniform2f(U.uDrift, me.still ? 0 : a.drift, me.still ? 0 : b.drift);
      gl.uniform2f(U.uTexOn, a.tex ? 1 : 0, b.tex ? 1 : 0);
      gl.uniform2fv(U.uRA, rotOf(a)); gl.uniform2fv(U.uRB, rotOf(b));
      const n = T < 1 ? Math.max(a.n, b.n) : b.n;
      gl.drawArrays(gl.POINTS, 0, shown ? Math.min(n, Math.ceil(shown)) : n);
    };
    me.settled = () => T >= 1; me.progress = () => T;
    me.resize();
    return me;
  }
  window.Swarm = Swarm;
})();
