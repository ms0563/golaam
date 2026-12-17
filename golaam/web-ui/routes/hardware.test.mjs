import { describe, expect, test } from 'bun:test';
import { parseNvidiaSmi, readHardware, shortCardName, unifiedShare } from './hardware.mjs';

// Every reading is handed in: nothing here runs nvidia-smi, PowerShell or sysctl, or reads this computer.
const GB = 1024 ** 3;
const programs = answers => async (file, args) => {
  const key = file === 'sysctl' ? `sysctl ${args.at(-1)}` : file;
  return key in answers ? answers[key] : null;
};

describe("what this computer can hold (for choosing a local model)", () => {
  test('nvidia-smi: the card with the most memory; nothing usable is nothing', () => {
    expect(parseNvidiaSmi('6144, 6047\r\n')).toEqual({ name: null, totalMb: 6144, freeMb: 6047 });
    expect(parseNvidiaSmi('NVIDIA GeForce GTX 1060, 6144, 6047\r\n')).toEqual({ name: 'NVIDIA GeForce GTX 1060', totalMb: 6144, freeMb: 6047 });
    expect(parseNvidiaSmi('A, 8192, 100\nB, 24576, 20000\n')).toEqual({ name: 'B', totalMb: 24576, freeMb: 20000 });
    expect(parseNvidiaSmi('NVIDIA-SMI has failed because you are not running as an administrator')).toBeNull();
    expect(parseNvidiaSmi('[N/A], [N/A]')).toBeNull();
    expect(parseNvidiaSmi(null)).toBeNull();
  });

  // The user's laptop, measured 2026-12-16: a GTX 1060 with 6 GB, 16 GB of memory.
  test('Windows with an NVIDIA card: nvidia-smi first', async () => {
    const hw = await readHardware({ platform: 'win32', arch: 'x64', totalBytes: 16 * GB, env: {}, run: programs({ 'nvidia-smi': 'NVIDIA GeForce GTX 1060, 6144, 6047\n' }) });
    expect(hw).toEqual({ platform: 'win32', totalMb: 16384, gpu: { kind: 'card', name: 'GeForce GTX 1060', totalMb: 6144, freeMb: 6047 }, from: 'nvidia-smi' });
  });

  // The old Golaam (2aed424): nvidia-smi fails on many consumer cards, which silently left the 6 GB card unseen.
  // The driver's own qwMemorySize is right; Win32_VideoController.AdapterRAM said 4 GB for it (measured here).
  test('Windows when nvidia-smi fails: the driver\'s own figure; a chip that borrows the computer\'s memory is no card', async () => {
    const win = answers => readHardware({ platform: 'win32', arch: 'x64', totalBytes: 16 * GB, env: {}, run: programs(answers) });
    expect((await win({ 'powershell.exe': `${6 * GB}|NVIDIA GeForce GTX 1060\r\n` })).gpu).toEqual({ kind: 'card', name: 'GeForce GTX 1060', totalMb: 6144, freeMb: null });
    expect((await win({ 'powershell.exe': `${6 * GB}\r\n` })).from).toBe('registry');
    expect((await win({ 'powershell.exe': `${1 * GB}|Intel(R) UHD Graphics 620\r\n` })).gpu).toBeNull();
    expect((await win({ 'powershell.exe': '0' })).gpu).toBeNull();
    expect((await win({})).gpu).toBeNull();
  });

  test("a Mac with Apple Silicon: its chip's share of the computer's memory, or what it was raised to", async () => {
    const mac = (gb, answers = {}) => readHardware({ platform: 'darwin', arch: 'arm64', totalBytes: gb * GB, env: {}, run: programs(answers) });
    expect((await mac(8)).gpu).toEqual({ kind: 'shared', name: null, totalMb: Math.round(8192 * 0.67), freeMb: null });
    expect((await mac(8, { 'sysctl machdep.cpu.brand_string': 'Apple M1\n' })).gpu.name).toBe('Apple M1');
    expect((await mac(16)).gpu.totalMb).toBe(Math.round(16384 * 0.67));
    expect((await mac(36)).gpu.totalMb).toBe(Math.round(36864 * 0.75));
    expect((await mac(128)).gpu.totalMb).toBe(Math.round(131072 * 0.8));
    const raised = await mac(64, { 'sysctl iogpu.wired_limit_mb': '57344\n' });
    expect(raised.gpu.totalMb).toBe(57344);
    expect(raised.from).toBe('iogpu.wired_limit_mb');
    // A Mac never asks nvidia-smi or PowerShell.
    expect((await mac(16, { 'nvidia-smi': '6144, 6000' })).gpu.kind).toBe('shared');
  });

  test('an Intel Mac: the processor alone', async () => {
    expect((await readHardware({ platform: 'darwin', arch: 'x64', totalBytes: 16 * GB, env: {}, run: programs({}) })).gpu).toBeNull();
  });

  test('Linux: an NVIDIA card by nvidia-smi, an AMD card by its driver files, else the processor', async () => {
    const files = { '/sys/class/drm/card0/device/vendor': '0x8086\n', '/sys/class/drm/card1/device/vendor': '0x1002\n', '/sys/class/drm/card1/device/mem_info_vram_total': `${16 * GB}\n` };
    const linux = (answers, read = () => null, list = () => []) => readHardware({ platform: 'linux', arch: 'x64', totalBytes: 32 * GB, env: {}, run: programs(answers), read, list });
    expect((await linux({ 'nvidia-smi': '24576, 23000' })).gpu.totalMb).toBe(24576);
    const amd = await linux({}, f => files[f] ?? null, () => ['card0', 'card1', 'card1-DP-1', 'renderD128']);
    expect(amd.gpu).toEqual({ kind: 'card', name: 'AMD card', totalMb: 16384, freeMb: null });
    expect(amd.from).toBe('amd sysfs');
    expect((await linux({})).gpu).toBeNull();
  });

  test("OLLAMA_GPU_TOTAL_MIB (the old Golaam's name) says the card's memory when nothing can read it", async () => {
    const hw = await readHardware({ platform: 'win32', arch: 'x64', totalBytes: 16 * GB, env: { OLLAMA_GPU_TOTAL_MIB: '8192' }, run: programs({ 'nvidia-smi': '6144, 6000' }) });
    expect(hw.gpu).toEqual({ kind: 'card', name: null, totalMb: 8192, freeMb: null });
  });

  // Models for this computer's "Not right? Set it yourself": wins over every reading, but the old env name.
  test('what the person set wins: a card of their size, none, or a Mac\'s share', async () => {
    const win = (own, env = {}) => readHardware({ platform: 'win32', arch: 'x64', totalBytes: 16 * GB, env, own, run: programs({ 'nvidia-smi': 'NVIDIA GeForce GTX 1060, 6144, 6047' }) });
    expect((await win({ gpuMb: 8192 })).gpu).toEqual({ kind: 'card', name: null, totalMb: 8192, freeMb: null });
    expect((await win({ gpuMb: 8192 })).from).toBe('set by you');
    expect((await win({ gpuMb: 0 })).gpu).toBeNull();
    expect((await win(null)).from).toBe('nvidia-smi');
    expect((await win({ gpuMb: 8192 }, { OLLAMA_GPU_TOTAL_MIB: '4096' })).gpu.totalMb).toBe(4096);
    const mac = await readHardware({ platform: 'darwin', arch: 'arm64', totalBytes: 16 * GB, env: {}, own: { gpuMb: 12000 }, run: programs({}) });
    expect(mac.gpu).toEqual({ kind: 'shared', name: null, totalMb: 12000, freeMb: null });
  });

  test('a card\'s name, shorter', () => {
    expect(shortCardName('NVIDIA GeForce RTX 4090')).toBe('GeForce RTX 4090');
    expect(shortCardName('AMD Radeon(TM) RX 7900 XT')).toBe('Radeon RX 7900 XT');
    expect(shortCardName('')).toBeNull();
  });

  test("a Mac's share, by its memory", () => {
    expect(unifiedShare(8192)).toBe(0.67);
    expect(unifiedShare(16384)).toBe(0.67);
    expect(unifiedShare(32768)).toBe(0.75);
    expect(unifiedShare(65536)).toBe(0.75);
    expect(unifiedShare(98304)).toBe(0.8);
  });
});
