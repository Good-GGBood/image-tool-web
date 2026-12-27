import { recode } from "../core/recode.js";

// 一个 Worker 只处理一份任务，结束、切图或关闭面板后由调用方释放。
self.onmessage = async ({ data: { kind, source } }) => {
  try {
    if (kind !== "oxipng") {
      const canvas = new OffscreenCanvas(source.width, source.height);
      canvas.getContext("2d", { willReadFrequently: true }).drawImage(source, 0, 0);
      source.close();
      source = canvas;
    }
    self.postMessage({ result: await recode(kind, source) });
  } catch (error) {
    self.postMessage({ error: error.message || String(error) });
  }
};
