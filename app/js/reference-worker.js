import {matchReference} from "./reference-core.js";
let reference;
self.onmessage = ({data}) => {
  if (data.reference) { reference = data.reference; return; }
  if (!reference) return;
  const result = matchReference(reference, data.live, data.hint);
  self.postMessage({result,at:data.at});
};
