// Break-it M12 (2026-10-30): a 400 MB attachment showed nothing for two minutes, and a message sent
// meanwhile went without it. The user's choices (2026-11-05): 1 GB at most; "Uploading 37%" in the tray;
// Send waits and says so; a file that fails or is removed meanwhile sends nothing, the text stays.
import { describe, expect, test } from 'bun:test';
import { ATTACH_MAX_BYTES, createUploads, tooBigWords, uploadingWords, waitingWords } from './uploads.mjs';

/** A stand-in transfer the test finishes by hand. */
function fakeTransfer() {
  const runs = [];
  const transfer = (file, sessionId, onProgress) => {
    let resolve, reject;
    const done = new Promise((res, rej) => { resolve = res; reject = rej; });
    const run = { file, sessionId, onProgress, aborted: false, arrive: files => resolve({ files }), fail: msg => reject(new Error(msg)) };
    runs.push(run);
    return { done, abort: () => { run.aborted = true; reject(Object.assign(new Error('removed'), { aborted: true })); } };
  };
  return { runs, transfer };
}
const tick = () => new Promise(r => setTimeout(r, 0));

describe('files on their way into a chat', () => {
  test('a file over 1 GB is refused before anything is sent, in words', () => {
    const { runs, transfer } = fakeTransfer();
    const up = createUploads({ transfer });
    expect(up.add({ name: 'big.zip', size: ATTACH_MAX_BYTES + 1 }, 's1')).toEqual({ error: '"big.zip" is over 1 GB, too big to attach. Tell Golaam where it is on your computer, and it reads it there.' });
    expect(tooBigWords('big.zip')).toContain('over 1 GB');
    expect(runs).toHaveLength(0);
    expect(up.busy()).toBe(false);
    expect(up.add({ name: 'ok.bin', size: ATTACH_MAX_BYTES }, 's1').id).toBeTruthy();
  });

  test('it shows in the tray at once, with how much went', async () => {
    const { runs, transfer } = fakeTransfer();
    let changes = 0;
    const arrived = [];
    const up = createUploads({ transfer, onChange: () => { changes++; }, onArrived: f => arrived.push(...f) });
    up.add({ name: 'big.csv', size: 400 }, 's1');
    expect(up.uploading()).toMatchObject([{ name: 'big.csv', size: 400, loaded: 0 }]);
    expect(changes).toBe(1);
    runs[0].onProgress(148, 400);
    expect(uploadingWords(up.uploading()[0].loaded, up.uploading()[0].size)).toBe('Uploading 37%');
    runs[0].arrive([{ name: 'big.csv', path: '/a/big.csv', size: 400 }]);
    await tick();
    expect(up.uploading()).toEqual([]);
    expect(arrived).toEqual([{ name: 'big.csv', path: '/a/big.csv', size: 400 }]);
  });

  test('Send waits until every file arrived, and says which', async () => {
    const { runs, transfer } = fakeTransfer();
    const up = createUploads({ transfer });
    up.add({ name: 'big.zip', size: 10 }, 's1');
    up.add({ name: 'notes.pdf', size: 10 }, 's1');
    expect(waitingWords(up.uploading().map(u => u.name))).toBe('Sends when big.zip and notes.pdf have uploaded');
    expect(waitingWords(['big.zip'])).toBe('Sends when big.zip has uploaded');
    let ok = null;
    up.wait().then(v => { ok = v; });
    runs[0].arrive([]);
    await tick();
    expect(ok).toBeNull();
    runs[1].arrive([]);
    await tick();
    expect(ok).toBe(true);
    // Nothing on its way: no wait at all.
    expect(await up.wait()).toBe(true);
  });

  test('a file removed with × stops, and a waiting Send sends nothing', async () => {
    const { runs, transfer } = fakeTransfer();
    const failed = [];
    const up = createUploads({ transfer, onFailed: (n, m) => failed.push([n, m]) });
    const { id } = up.add({ name: 'big.zip', size: 10 }, 's1');
    const waiting = up.wait();
    up.remove(id);
    expect(runs[0].aborted).toBe(true);
    expect(await waiting).toBe(false);
    await tick();
    expect(failed).toEqual([]);
    expect(up.busy()).toBe(false);
  });

  test('a file that fails says so, and a waiting Send sends nothing', async () => {
    const { runs, transfer } = fakeTransfer();
    const failed = [];
    const up = createUploads({ transfer, onFailed: (n, m) => failed.push([n, m]) });
    up.add({ name: 'a.txt', size: 10 }, 's1');
    up.add({ name: 'b.txt', size: 10 }, 's1');
    const waiting = up.wait();
    runs[0].fail('the connection to Golaam was lost');
    runs[1].arrive([]);
    expect(await waiting).toBe(false);
    expect(failed).toEqual([['a.txt', 'the connection to Golaam was lost']]);
    // A later wait starts fresh.
    up.add({ name: 'c.txt', size: 10 }, 's1');
    const later = up.wait();
    runs[2].arrive([]);
    expect(await later).toBe(true);
  });

  test('another chat stops whatever was on its way', async () => {
    const { runs, transfer } = fakeTransfer();
    const up = createUploads({ transfer });
    up.add({ name: 'a', size: 1 }, 's1');
    up.add({ name: 'b', size: 1 }, 's1');
    const waiting = up.wait();
    up.clear();
    expect(runs.map(r => r.aborted)).toEqual([true, true]);
    expect(await waiting).toBe(false);
  });
});
