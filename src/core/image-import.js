import { decodeImage, releaseSource } from "./decode.js";

/**
 * 串行处理多次选择，避免慢图迟到后打乱列表。
 * 取消时释放本批已有位图，底层解码无法中断时也会释放迟到的结果。
 */
export function createImportQueue(decode = decodeImage) {
  let session = new AbortController();
  let tail = Promise.resolve();

  function add(files, { prepare, prepareFile, progress, failed, remaining, maxBytes = Infinity } = {}) {
    const list = Array.from(files);
    const { signal } = session;
    const job = tail.then(async () => {
      if (signal.aborted) return null;
      if (prepare && list.length) {
        try {
          await prepare();
        } catch (error) {
          if (signal.aborted) return null;
          failed?.(list[0], new Error("编辑模块载入失败，请联网刷新重试。" + error.message));
          return [];
        }
        if (signal.aborted) return null;
      }
      const images = [];
      const release = () => {
        for (const image of images) releaseSource(image.source);
        images.length = 0;
      };
      signal.addEventListener("abort", release, { once: true });
      try {
        for (const [index, file] of list.entries()) {
          if (signal.aborted) return null;
          if (remaining && images.length >= remaining()) {
            failed?.(file, new Error("已达到帧数上限，后续文件已跳过"));
            break;
          }
          progress?.(index + 1, list.length);
          try {
            if (file.size > maxBytes) throw new Error("文件过大，请先缩小图片");
            const sourceFile = prepareFile ? await prepareFile(file) : file;
            if (signal.aborted) return null;
            const image = await decode(sourceFile);
            if (signal.aborted) {
              releaseSource(image.source);
              return null;
            }
            images.push({ ...image, file: sourceFile });
          } catch (error) {
            if (signal.aborted) return null;
            failed?.(file, error);
          }
        }
        return images;
      } catch (error) {
        release();
        throw error;
      } finally {
        signal.removeEventListener("abort", release);
      }
    });
    // 原生解码可能很久才返回。取消时先放行调用方和排队批次；
    // job 仍持有旧 signal，负责关闭迟到的位图，不会回填新列表。
    let onCancel;
    const cancelled = new Promise(resolve => {
      onCancel = () => resolve(null);
      signal.addEventListener("abort", onCancel, { once: true });
    });
    const result = Promise.race([job, cancelled]).finally(() => {
      signal.removeEventListener("abort", onCancel);
    });
    tail = result.catch(() => {});
    return result;
  }

  function cancel() {
    session.abort();
    session = new AbortController();
    tail = Promise.resolve();
  }
  return { add, cancel };
}

/** 单张替换素材。重新选择、切图、清除或关面板后，旧解码结果不再生效。 */
export function createImagePicker(decode = decodeImage) {
  let version = 0;
  return {
    cancel() { version++; },
    async read(file) {
      const token = ++version;
      let image;
      try {
        image = await decode(file);
      } catch (error) {
        if (token !== version) return null;
        throw error;
      }
      if (token === version) return image;
      releaseSource(image.source);
      return null;
    },
  };
}
