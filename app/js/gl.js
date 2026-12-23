// The little WebGL that full-screen shader scenes need.
export function fullscreenShader(canvas, fragment, uniforms) {
  const gl = canvas.getContext("webgl", { alpha: false, antialias: false });
  if (!gl) throw new Error("This browser has no WebGL");
  const compile = (type, source) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, source);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error("Shader: " + gl.getShaderInfoLog(s));
    return s;
  };
  const program = gl.createProgram();
  gl.attachShader(
    program,
    compile(gl.VERTEX_SHADER, "attribute vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }"),
  );
  gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragment));
  gl.linkProgram(program);
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const at = gl.getAttribLocation(program, "p");
  gl.enableVertexAttribArray(at);
  gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
  const u = Object.fromEntries(uniforms.split(" ").map((n) => [n, gl.getUniformLocation(program, n)]));
  return {
    gl,
    u,
    texture(unit) {
      const t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, t);
      for (const f of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, f, gl.LINEAR);
      for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, w, gl.CLAMP_TO_EDGE);
      return t;
    },
    draw() {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose: () => gl.getExtension("WEBGL_lose_context")?.loseContext(),
  };
}

// WebGL 2, for scenes that need more than one pass or a mesh.
//   program(fragment, vertex)  { use(), u }; u finds uniforms by name. Without a vertex shader it fills the screen
//   target(w, h, format, type) a picture to draw into: { texture, frame, w, h }
//   fill(target)               draw over all of it, or over the canvas when there is none
export function modern(canvas, { antialias = false } = {}) {
  const gl = canvas.getContext("webgl2", { alpha: false, antialias, depth: antialias, stencil: false });
  if (!gl) throw new Error("This browser has no WebGL 2");
  const SCREEN = `#version 300 es
in vec2 p; out vec2 uv; void main(){ uv = p * .5 + .5; gl_Position = vec4(p, 0., 1.); }`;
  const compile = (type, source) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, source);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error("Shader: " + gl.getShaderInfoLog(s));
    return s;
  };
  const corner = gl.createBuffer(),
    flat = gl.createVertexArray();
  gl.bindVertexArray(flat);
  gl.bindBuffer(gl.ARRAY_BUFFER, corner);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  return {
    gl,
    program(fragment, vertex) {
      const id = gl.createProgram();
      gl.attachShader(id, compile(gl.VERTEX_SHADER, vertex ? "#version 300 es\n" + vertex : SCREEN));
      gl.attachShader(id, compile(gl.FRAGMENT_SHADER, "#version 300 es\nprecision highp float;\n" + fragment));
      if (!vertex) gl.bindAttribLocation(id, 0, "p");
      gl.linkProgram(id);
      if (!gl.getProgramParameter(id, gl.LINK_STATUS)) throw new Error("Shader: " + gl.getProgramInfoLog(id));
      const found = {};
      return {
        id,
        use: () => gl.useProgram(id),
        u: new Proxy({}, { get: (_, name) => (found[name] ??= gl.getUniformLocation(id, name)) }),
      };
    },
    texture({ wrap = gl.CLAMP_TO_EDGE, min = gl.LINEAR } = {}) {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
      return t;
    },
    target(w, h, inside, format, type) {
      const texture = this.texture(),
        frame = gl.createFramebuffer();
      gl.texImage2D(gl.TEXTURE_2D, 0, inside, w, h, 0, format, type, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
        throw new Error("This graphics chip can’t draw into the pictures this needs");
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return { texture, frame, w, h };
    },
    bind(unit, texture) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
    },
    fill(target) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target?.frame || null);
      gl.viewport(0, 0, target?.w || canvas.width, target?.h || canvas.height);
      gl.bindVertexArray(flat);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose: () => gl.getExtension("WEBGL_lose_context")?.loseContext(),
  };
}
