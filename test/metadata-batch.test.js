import test from "node:test";
import assert from "node:assert/strict";
import { cleanMetadata, metadataFiles } from "../src/studio/metadata-batch.js";
import { DEFAULT } from "../src/core/metastrip.js";

const jpeg = Uint8Array.of(255, 216, 255, 254, 0, 5, 65, 66, 67, 255, 217);
function input(name = "photo.jpg") {
  return { file: Object.assign(new Blob([jpeg]), { name }) };
}

test("批量隐私检查会隔离当前图和其他图的遮挡，也跳过缺失编辑记录的图", async () => {
  const first = { ...input(), snap: { regions: [{ mode: "solid" }] } };
  const second = { ...input(), edited: true, snap: { regions: [] } };
  const missing = { ...input(), edited: true };
  const untouched = input("照片.png");
  const files = metadataFiles({ doc: second, regions: [{}] }, [first, second, missing, untouched]);
  const { entries, rows } = await cleanMetadata(files, DEFAULT);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].name, "image-004.jpg");
  assert.deepEqual(new Uint8Array(await entries[0].blob.arrayBuffer()), Uint8Array.of(255, 216, 255, 217));
  assert.match(rows[0].reason, /打码/);
  assert.match(rows[1].reason, /打码/);
  assert.match(rows[2].reason, /缺少/);
});

test("不支持的文件只读文件头，跳过读取失败的项，后续按起始选项继续", async () => {
  const options = { ...DEFAULT };
  const unsupported = { name: "fake.jpg", slice: () => new Blob(["not an image"]) };
  let fullReads = 0;
  unsupported.arrayBuffer = () => { fullReads++; throw Error("不应读取"); };
  const broken = input();
  broken.file.arrayBuffer = async () => { throw Error("读取失败"); };
  const { entries, rows } = await cleanMetadata([{ file: unsupported }, broken, input()], options, {
    update() { options.removeCom = false; },
  });
  assert.equal(fullReads, 0);
  assert.match(rows[0].reason, /不支持/);
  assert.match(rows[1].reason, /失败/);
  assert.equal(entries[0].name, "image-003.jpg");
  const unchanged = await cleanMetadata([input()], options);
  assert.equal(unchanged.entries.length, 0);
  assert.match(unchanged.rows[0].reason, /没有匹配/);
});

test("清理期间取消，迟到的读取结果不能产生文件或启动下一张", async () => {
  const first = input();
  const ctl = new AbortController();
  const progress = [];
  first.file.arrayBuffer = async () => {
    ctl.abort();
    return jpeg.buffer;
  };
  await assert.rejects(cleanMetadata([first, input()], DEFAULT, {
    signal: ctl.signal, update: i => progress.push(i),
  }), { name: "AbortError" });
  assert.deepEqual(progress, [1]);
});
