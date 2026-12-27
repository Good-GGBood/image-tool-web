import { test } from "node:test";
import assert from "node:assert/strict";

import { createAutosave } from "../src/core/autosave.js";

/** 手动推进的定时器：不用真等 900ms */
function fakeTimer() {
  let seq = 0;
  const jobs = new Map();
  return {
    set(fn, ms) {
      const id = ++seq;
      jobs.set(id, { fn, ms });
      return id;
    },
    clear(id) {
      jobs.delete(id);
    },
    /** 跑掉所有到点的任务 */
    runAll() {
      const list = [...jobs.values()];
      jobs.clear();
      for (const j of list) j.fn();
    },
    get size() {
      return jobs.size;
    },
  };
}

function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}

function memStore() {
  const mem = { value: null, puts: 0, dels: 0 };
  return {
    mem,
    put: async (v) => { mem.puts += 1; mem.value = v; },
    get: async () => mem.value,
    del: async () => { mem.dels += 1; mem.value = null; },
  };
}

test("停手之后才写，连着 touch 只写最后一份", async () => {
  const timer = fakeTimer();
  const store = memStore();
  const auto = createAutosave({ ...store, delay: 900, timer });

  auto.touch({ n: 1 });
  auto.touch({ n: 2 });
  auto.touch({ n: 3 });
  assert.equal(store.mem.puts, 0);
  assert.equal(timer.size, 1, "三次 touch 只留一个待触发的定时器");

  timer.runAll();
  await new Promise((r) => setImmediate(r));
  assert.equal(store.mem.puts, 1);
  assert.deepEqual(store.mem.value, { n: 3 });
});

test("flush 立刻写，不用等定时器", async () => {
  const timer = fakeTimer();
  const store = memStore();
  const auto = createAutosave({ ...store, timer });
  auto.touch({ n: 1 });
  await auto.flush();
  assert.equal(store.mem.puts, 1);
  assert.equal(timer.size, 0);
});

test("写的时候又来新的：写完接着写最新那份，不丢", async () => {
  const timer = fakeTimer();
  const store = memStore();
  let release;
  const gate = new Promise((r) => { release = r; });
  let calls = 0;
  const auto = createAutosave({
    timer,
    put: async (v) => {
      calls += 1;
      if (calls === 1) await gate;
      store.mem.puts += 1;
      store.mem.value = v;
    },
    get: store.get,
    del: store.del,
  });

  auto.touch({ n: 1 });
  timer.runAll();
  // 第一次写还卡在 gate 上，这时又来一份
  auto.touch({ n: 2 });
  timer.runAll();
  assert.equal(store.mem.puts, 0);
  release();
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.equal(store.mem.puts, 2);
  assert.deepEqual(store.mem.value, { n: 2 });
});

test("写失败只报错，不影响下一次", async () => {
  const timer = fakeTimer();
  const store = memStore();
  const errors = [];
  let fail = true;
  const auto = createAutosave({
    timer,
    put: async (v) => {
      if (fail) throw new Error("QuotaExceededError");
      store.mem.value = v;
    },
    get: store.get,
    del: store.del,
    onError: (e) => errors.push(String(e.message)),
  });
  auto.touch({ n: 1 });
  timer.runAll();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(errors, ["QuotaExceededError"]);

  fail = false;
  auto.touch({ n: 2 });
  timer.runAll();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(store.mem.value, { n: 2 });
});

test("restore 读不到或读崩都返回 null", async () => {
  const timer = fakeTimer();
  const store = memStore();
  const ok = createAutosave({ ...store, timer });
  assert.equal(await ok.restore(), null);
  store.mem.value = { kept: true };
  assert.deepEqual(await ok.restore(), { kept: true });

  const bad = createAutosave({
    timer,
    put: async () => {},
    del: async () => {},
    get: async () => { throw new Error("爆了"); },
    onError: () => {},
  });
  assert.equal(await bad.restore(), null);
});

test("discard 之后不再写，但 resume 能重新打开", async () => {
  const timer = fakeTimer();
  const store = memStore();
  const auto = createAutosave({ ...store, timer });
  auto.touch({ a: 1 });
  await auto.discard();
  assert.equal(store.mem.dels, 1);
  assert.equal(store.mem.value, null);
  assert.equal(auto.isStopped(), true);

  auto.touch({ a: 2 });
  timer.runAll();
  await new Promise((r) => setImmediate(r));
  assert.equal(store.mem.puts, 0, "丢掉之后不该再自动写");

  auto.resume();
  auto.touch({ a: 3 });
  timer.runAll();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(store.mem.value, { a: 3 });
});

test("flush 等到正在写的和最后一次编辑都落盘", async () => {
  const store = memStore();
  const timer = fakeTimer();
  const gate = deferred();
  const auto = createAutosave({ ...store, timer, put: async v => {
    await gate.promise;
    await store.put(v);
  } });
  auto.touch(1);
  timer.runAll();
  auto.touch(2);
  let finished = false;
  const saved = auto.flush().then(() => { finished = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(finished, false);
  gate.resolve();
  await saved;
  assert.equal(store.mem.value, 2);
  assert.equal(store.mem.puts, 2);
  assert.equal(timer.size, 0);
});

test("删除排在旧写入之后，快速恢复编辑时新写入排在删除之后", async () => {
  const timer = fakeTimer();
  const gate = deferred();
  const events = [];
  const auto = createAutosave({
    timer,
    put: async v => { await gate.promise; events.push(v); },
    del: async () => { events.push("删除"); },
  });
  auto.touch("旧");
  timer.runAll();
  auto.touch("未提交");
  const cleared = auto.discard();
  auto.resume();
  auto.touch("新");
  const saved = auto.flush();
  gate.resolve();
  await Promise.all([cleared, saved]);
  assert.deepEqual(events, ["旧", "删除", "新"]);
  assert.equal(await cleared, true);
});

test("删除失败明确返回 false，报告操作类型", async () => {
  const errors = [];
  const auto = createAutosave({
    del: async () => { throw new Error("blocked"); },
    onError: (err, op) => errors.push([err.message, op]),
  });
  assert.equal(await auto.discard(), false);
  assert.deepEqual(errors, [["blocked", "delete"]]);
});

test("暂停撤回待写入的内容，已有存档保留", async () => {
  const store = memStore();
  const timer = fakeTimer();
  const auto = createAutosave({ ...store, timer });
  store.mem.value = "之前的存档";
  auto.touch("待写");
  auto.pause();
  assert.equal(timer.size, 0);
  auto.touch("暂停时的编辑");
  await auto.flush();
  assert.equal(await auto.restore(), "之前的存档");
  auto.resume();
  auto.touch("重新开之后");
  await auto.flush();
  assert.equal(await auto.restore(), "重新开之后");
});
