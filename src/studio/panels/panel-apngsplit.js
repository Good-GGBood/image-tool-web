import { framePngs, MAX_FRAMES } from "../../core/apngsplit.js";
import { apngFrames } from "../apng-frames.js";
import { frameSplitPanel } from "../frame-split.js";

export function apngSplitPanel(ws) {
  return frameSplitPanel(ws, {
    name: "APNG",
    accepts: f => /^image\/a?png$/i.test(f.type) || /\.a?png$/i.test(f.name),
    read: framePngs,
    maxFrames: MAX_FRAMES,
    frames: apngFrames,
    seconds: info => info.frames.reduce((sum, f) => sum + f.delay, 0) / 1000,
  });
}
