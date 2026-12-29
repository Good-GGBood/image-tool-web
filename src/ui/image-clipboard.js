const PNG = "image/png";

export function canCopyPng() {
  return typeof ClipboardItem === "function" && typeof navigator.clipboard?.write === "function" &&
    (typeof ClipboardItem.supports !== "function" || ClipboardItem.supports(PNG));
}

/** 在按钮点击事件内发起写入，等 PNG 编码成功后才交付像素。不读取已有的剪贴板。 */
export async function copyPng(encode, signal) {
  const result = Promise.resolve().then(() => {
    signal.throwIfAborted();
    return encode();
  });
  const data = result.then(({ blob }) => {
    signal.throwIfAborted();
    if (!blob?.size || blob.type !== PNG) throw new Error("没有生成有效的 PNG");
    return blob;
  });
  // 浏览器可能先拒绝权限，甚至在创建 ClipboardItem 时直接抛错。
  // 这时它不会再读取 data，但后续的取消或编码失败仍需有人处理。
  data.catch(() => {});
  const item = new ClipboardItem({ [PNG]: data });
  await Promise.all([navigator.clipboard.write([item]), data]);
  signal.throwIfAborted();
  return result;
}
