import { isImageFile } from "../core/decode.js";

function blocked() {
  return document.body.classList.contains("is-searching") || !!document.querySelector("dialog[open]");
}

function isTyping(target) {
  if (target?.isContentEditable || target?.tagName === "TEXTAREA") return true;
  if (target?.tagName !== "INPUT") return false;
  return !["file", "button", "submit", "reset", "range", "checkbox", "radio", "color"].includes(target.type);
}

function hasFiles(data) {
  return !!data?.files?.length || Array.from(data?.types || []).includes("Files");
}

/** 整页接收本地文件，保留原生文字拖动、工具自己的文件控件和缩略图排序。 */
export function bindFileTransfer(stage, load) {
  let depth = 0;
  const reset = () => {
    depth = 0;
    stage.classList.remove("is-drag");
  };
  const ownPicker = e => e.target?.matches?.('input[type="file"]') && !blocked();
  document.addEventListener("dragenter", e => {
    if (e.defaultPrevented || !hasFiles(e.dataTransfer) || ownPicker(e)) return;
    e.preventDefault();
    depth++;
    if (!blocked()) stage.classList.add("is-drag");
  });
  document.addEventListener("dragover", e => {
    if (e.defaultPrevented || !hasFiles(e.dataTransfer) || ownPicker(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = blocked() ? "none" : "copy";
  });
  document.addEventListener("dragleave", () => {
    if (depth && --depth === 0) reset();
  });
  document.addEventListener("dragend", reset);
  window.addEventListener("blur", reset);
  document.addEventListener("drop", e => {
    reset();
    if (e.defaultPrevented || !hasFiles(e.dataTransfer) || ownPicker(e)) return;
    e.preventDefault();
    if (!blocked()) load(Array.from(e.dataTransfer.files));
  });
  document.addEventListener("paste", e => {
    if (e.defaultPrevented || isTyping(e.target) || blocked()) return;
    const data = e.clipboardData;
    let files = Array.from(data?.files ?? []);
    if (!files.length) {
      files = Array.from(data?.items ?? []).filter(i => i.kind === "file")
        .map(i => i.getAsFile()).filter(Boolean);
    }
    const images = files.filter(isImageFile);
    if (!images.length) return;
    e.preventDefault();
    load(images);
  });
}
