import { createImportQueue } from "../core/image-import.js";

/** 堆栈工具只拥有自己另外导入的位图。清空和离开面板时取消尚未结束的导入。 */
export function frameImport(ws, input, { maxBytes, remaining, append }) {
  const queue = createImportQueue();
  input.onchange = async () => {
    const files = Array.from(input.files ?? []);
    input.value = "";
    if (!files.length) return;
    ws.status.show("正在读取 " + files.length + " 张图片…");
    try {
      const images = await queue.add(files, {
        maxBytes, remaining,
        failed: (file, err) => ws.toast(file.name + "：" + err.message, { type: "error" }),
      });
      if (images?.length) append(images.map(({ source, width, height, file }) =>
        ({ source, width, height, name: file.name, owns: true, doc: null })));
    } finally {
      ws.status.done();
    }
  };
  return queue.cancel;
}
