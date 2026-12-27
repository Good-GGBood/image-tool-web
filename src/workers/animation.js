import { encodeAnimation } from "../core/animation-output.js";

self.onmessage = async ({ data: { frames, options } }) => {
  try {
    self.postMessage({ result: await encodeAnimation(frames, options) });
  } catch (error) {
    self.postMessage({ error: error.message || String(error) });
  }
};
