// Small local plugin ABI. Every plugin runs inside Fidelity's own origin and
// must be explicitly imported in visual-packs.js. Never eval downloaded scripts.
const validId=/^[a-z][a-z0-9-]{1,47}$/;
export function validateVisual(scene) {
  if(!scene || !validId.test(scene.id || "") || typeof scene.name !== "string" ||
    scene.name.length > 64 || typeof scene.create !== "function" ||
    !Number.isFinite(scene.height) || scene.height < 180 || scene.height > 2160 ||
    !Number.isFinite(scene.energy) || scene.energy < 0 || scene.energy > 1)
    throw new TypeError("Invalid Fidelity visual plugin");
  return scene;
}
export function extendVisuals(builtin, packs=[]) {
  const scenes=[...builtin], names=new Set(builtin.map(v=>v.id));
  for(const pack of packs) {
    if(pack?.enabled===false)continue;
    for(const scene of pack?.visuals || []) {
      validateVisual(scene);
      if(names.has(scene.id))throw new Error("Duplicate visual id: "+scene.id);
      names.add(scene.id);scenes.push({...scene,pack:pack.id||"local"});
    }
  }
  return scenes;
}
