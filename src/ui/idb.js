// IndexedDB 的最小封装：只放一条记录（键名固定），够自动存档用。
// 不用 localStorage：图片是 Blob，localStorage 只能存字符串，转 base64 会大三成还会卡主线程。

const DB_NAME = "imgtool";
const STORE = "workspace";
const KEY = "last";

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("存储被另一个标签页占着"));
  });
}

async function tx(mode, run) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const store = t.objectStore(STORE);
      const req = run(store);
      t.oncomplete = () => resolve(req?.result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error ?? new Error("事务被中止"));
    });
  } finally {
    db.close();
  }
}

export const idbStore = {
  put: (payload) => tx("readwrite", (s) => s.put(payload, KEY)),
  get: () => tx("readonly", (s) => s.get(KEY)),
  del: () => tx("readwrite", (s) => s.delete(KEY)),
};
