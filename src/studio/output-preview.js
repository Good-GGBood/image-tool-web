// 压缩和转换的体积估算已经编码了完整文件，下载可以复用同一份结果。
// 一次只保留当前设置的小文件。过期的原生编码可能仍在运行，新任务等它结束再开始。
export function createOutputPreview(encode, { delay = 230, maxBytes = 8 * 1024 ** 2 } = {}) {
  let timer;
  let cached = null;
  let current = null;
  let idle = Promise.resolve();
  let disposed = false;

  function invalidate() {
    clearTimeout(timer);
    cached = null;
    current?.controller.abort();
    current = null;
  }

  async function read(signal) {
    signal?.throwIfAborted();
    if (disposed) throw new DOMException("面板已关闭", "AbortError");
    clearTimeout(timer);
    if (cached) return cached;
    if (!current) {
      const controller = new AbortController();
      const ready = idle.then(async () => {
        controller.signal.throwIfAborted();
        const result = await encode(controller.signal);
        controller.signal.throwIfAborted();
        if (result.blob.size <= maxBytes) cached = result;
        return result;
      }).finally(() => {
        if (current?.controller === controller) current = null;
      });
      current = { controller, ready };
      // 队列只等待完成，不能通过已兑现的 Promise 持有大文件。
      idle = ready.then(() => {}, () => {});
    }
    const { controller, ready } = current;
    // 重试要排在旧编码之后，而不是再次等待已取消的同一个 Promise。
    const abort = () => {
      if (current?.controller === controller) invalidate();
    };
    signal?.addEventListener("abort", abort, { once: true });
    try {
      return await ready;
    } finally {
      signal?.removeEventListener("abort", abort);
    }
  }

  return {
    read,
    invalidate,
    schedule() {
      if (disposed) return;
      invalidate();
      // 编码函数在面板上汇报错误。下载调用方仍然能收到原始异常。
      timer = setTimeout(() => read().catch(() => {}), delay);
    },
    dispose() {
      disposed = true;
      invalidate();
    },
  };
}
