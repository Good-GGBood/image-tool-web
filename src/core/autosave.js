// 自动存档：改完停手 N 毫秒就把"这张图 + 当前参数"写进本机存储，刷新之后能接着编辑。
// 零 DOM 依赖：存储实现由调用方注入（浏览器里是 IndexedDB，测试里是一个 Map）。
//
// 三条硬规则：
//   1. **同时只有一个写**。写入是异步的，拖滑杆时 touch 会被叫很多次，
//      不能每个都开一次写 —— 排队等前一个写完再写最新的那一份。
//   2. **只存最新一份**。这是"接着上次编辑"，不是版本库，旧存档没有价值。
//   3. **写失败不打断编辑**。配额满、隐私模式禁存储，都只是"这次没存上"，
//      要报错给人看，但绝不能把编辑流程卡住。

/**
 * @param {{
 *   put: (payload:any) => Promise<void>,
 *   get: () => Promise<any>,
 *   del: () => Promise<void>,
 *   delay?: number,
 *   onError?: (err:unknown, operation:"put"|"get"|"delete") => void,
 *   timer?: {set:(fn:()=>void, ms:number)=>any, clear:(h:any)=>void},
 * }} cfg
 */
export function createAutosave({ put, get, del, delay = 900, onError, timer } = {}) {
  const t = timer ?? { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h) };
  let handle = null;
  /** 待写的最新一份；写入进行中时新来的 touch 覆盖它 */
  let latest = null;
  let pending = null;
  let generation = 0;
  let stopped = false;

  function fail(err, operation) {
    try { onError?.(err, operation); } catch { /* 报错本身出错就算了，别连锁 */ }
  }

  // 删除也必须排队，否则旧 put 可能在 del 之后完成，导致存档再次出现。
  function enqueue(job) {
    const next = pending ? pending.then(job) : job();
    pending = next;
    next.then(() => { if (pending === next) pending = null; });
    return next;
  }

  function cancelTimer() {
    if (handle !== null) t.clear(handle);
    handle = null;
  }

  function pause() {
    stopped = true;
    generation++;
    latest = null;
    cancelTimer();
  }

  function drain() {
    if (latest === null) return pending ?? Promise.resolve();
    const session = generation;
    return enqueue(async () => {
      // 写入期间允许合并新的编辑，但不能越过暂停或删除去取下一轮的数据。
      while (session === generation && latest !== null) {
        const payload = latest;
        latest = null;
        cancelTimer();
        try {
          await put(payload);
        } catch (err) {
          fail(err, "put");
        }
      }
    });
  }

  return {
    /** 有改动：攒到停手再写。重复调用只保留最后一份。 */
    touch(payload) {
      if (stopped) return;
      latest = payload;
      cancelTimer();
      handle = t.set(() => {
        handle = null;
        drain();
      }, delay);
    },
    /** 立刻写（导出前、切图前这类"现在就该落盘"的时刻） */
    async flush() {
      cancelTimer();
      await drain();
    },
    /** 读回来；读不到或坏掉都返回 null */
    async restore() {
      try {
        return (await get()) ?? null;
      } catch (err) {
        fail(err, "get");
        return null;
      }
    },
    pause,
    /** 暂停后删除，返回是否删除成功。 */
    discard() {
      pause();
      return enqueue(async () => {
        try {
          await del();
          return true;
        } catch (err) {
          fail(err, "delete");
          return false;
        }
      });
    },
    /** 恢复编辑之后重新允许自动写 */
    resume() {
      stopped = false;
    },
    isStopped: () => stopped,
  };
}
