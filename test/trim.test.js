import test from "node:test";
import assert from "node:assert/strict";
import { cornerColor, detectTrim, padRect, scaleRect } from "../src/core/trim.js";

/** 造一张 W×H 的图，先铺满 bg，再用 paint(x,y) 返回的颜色画内容块。 */
function makeImage(width, height, bg, blocks = []) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = bg[0];
    data[i * 4 + 1] = bg[1];
    data[i * 4 + 2] = bg[2];
    data[i * 4 + 3] = bg[3];
  }
  for (const b of blocks) {
    for (let y = b.y; y < b.y + b.h; y++) {
      for (let x = b.x; x < b.x + b.w; x++) {
        const at = (y * width + x) * 4;
        data[at] = b.color[0];
        data[at + 1] = b.color[1];
        data[at + 2] = b.color[2];
        data[at + 3] = b.color[3];
      }
    }
  }
  return data;
}

const WHITE = [255, 255, 255, 255];
const RED = [220, 20, 20, 255];

test("白底中间一块红：裁出红块", () => {
  const data = makeImage(100, 80, WHITE, [{ x: 20, y: 10, w: 40, h: 50, color: RED }]);
  assert.deepEqual(detectTrim(data, 100, 80), { x: 20, y: 10, w: 40, h: 50 });
});

test("四边白边宽度不等也能裁准", () => {
  const data = makeImage(60, 60, WHITE, [{ x: 5, y: 20, w: 30, h: 12, color: RED }]);
  assert.deepEqual(detectTrim(data, 60, 60), { x: 5, y: 20, w: 30, h: 12 });
});

test("整张纯背景：返回整图，不裁成 0×0", () => {
  const data = makeImage(40, 30, WHITE);
  assert.deepEqual(detectTrim(data, 40, 30), { x: 0, y: 0, w: 40, h: 30 });
});

test("内容顶到边界时对应边不内缩", () => {
  const data = makeImage(50, 50, WHITE, [{ x: 0, y: 0, w: 50, h: 50, color: RED }]);
  assert.deepEqual(detectTrim(data, 50, 50), { x: 0, y: 0, w: 50, h: 50 });
});

test("容差决定浅色噪点算不算内容", () => {
  // 白底，右侧贴着一块 250 的浅灰（和白色差 5）
  const near = makeImage(30, 30, WHITE, [
    { x: 10, y: 10, w: 10, h: 10, color: RED },
    { x: 0, y: 0, w: 8, h: 30, color: [250, 250, 250, 255] },
  ]);
  // 容差 8：浅灰被当成背景，只留红块
  assert.deepEqual(detectTrim(near, 30, 30, { tolerance: 8 }), { x: 10, y: 10, w: 10, h: 10 });
  // 容差 2：浅灰算内容，框从灰条的右边开始、上下顶满（灰条是满高的）
  assert.deepEqual(detectTrim(near, 30, 30, { tolerance: 2 }), { x: 8, y: 0, w: 22, h: 30 });
});

test("一个角脏了，仍然用另外三个角的颜色", () => {
  const data = makeImage(40, 40, WHITE, [
    { x: 12, y: 12, w: 16, h: 16, color: RED },
    { x: 39, y: 0, w: 1, h: 1, color: [0, 0, 0, 255] }, // 右上角黑点
  ]);
  // 脏点只在角上，投票后背景色仍是白 —— 这正是"不取四角平均"的理由
  assert.deepEqual(cornerColor(data, 40, 40), WHITE);
});

test("四条边各不同时用左上角", () => {
  const data = makeImage(10, 10, WHITE);
  const put = (x, y, c) => {
    const at = (y * 10 + x) * 4;
    data[at] = c[0];
    data[at + 1] = c[1];
    data[at + 2] = c[2];
  };
  put(0, 0, [1, 1, 1]);
  put(9, 0, [2, 2, 2]);
  put(0, 9, [3, 3, 3]);
  put(9, 9, [4, 4, 4]);
  assert.deepEqual(cornerColor(data, 10, 10), [1, 1, 1, 255]);
});

test("全透明底也能裁", () => {
  const data = makeImage(30, 30, [0, 0, 0, 0], [{ x: 8, y: 8, w: 6, h: 6, color: RED }]);
  assert.deepEqual(detectTrim(data, 30, 30), { x: 8, y: 8, w: 6, h: 6 });
});

test("数据不足时原样返回", () => {
  assert.deepEqual(detectTrim(new Uint8ClampedArray(8), 10, 10), { x: 0, y: 0, w: 10, h: 10 });
});

test("padRect 按两边各加比例，且不出界", () => {
  assert.deepEqual(padRect({ x: 20, y: 20, w: 40, h: 20 }, 100, 100, 0.1), {
    x: 16,
    y: 18,
    w: 48,
    h: 24,
  });
  const edge = padRect({ x: 0, y: 0, w: 20, h: 20 }, 100, 100, 0.5);
  assert.equal(edge.x, 0);
  assert.equal(edge.y, 0);
  assert.equal(edge.w, 30);
  assert.equal(edge.h, 30);
  assert.deepEqual(padRect({ x: 20, y: 20, w: 40, h: 20 }, 100, 100, 0), {
    x: 20,
    y: 20,
    w: 40,
    h: 20,
  });
});

test("scaleRect 换算回原图", () => {
  assert.deepEqual(scaleRect({ x: 10, y: 5, w: 20, h: 10 }, 3), { x: 30, y: 15, w: 60, h: 30 });
  const same = scaleRect({ x: 1, y: 2, w: 3, h: 4 }, 1);
  assert.deepEqual(same, { x: 1, y: 2, w: 3, h: 4 });
});
