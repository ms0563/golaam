// ─────────────────────────────────────────────────────────────────────────────
// What this computer can hold: its memory and its graphics chip's memory
// ─────────────────────────────────────────────────────────────────────────────
// For choosing a local model that runs well here (routes/ollama.mjs localFit).
// The old Golaam's src/services/api/ollamaGpuFit.ts probeVram (8d5923d,
// 2aed424), never ported until now, widened to the Mac and Linux with the
// readings Odysseus's hardware check uses (services/hwfit/hardware.py, adapted
// from llmfit; both MIT):
//   - an NVIDIA card (Windows, Linux): nvidia-smi's total and free;
//   - Windows when nvidia-smi fails (it does on many consumer cards): the
//     driver's own HardwareInformation.qwMemorySize, a 64-bit byte count read
//     without admin. Never Win32_VideoController.AdapterRAM, a 32-bit field:
//     measured 2026-12-16 it says 4 GB for this PC's 6 GB GTX 1060 (Odysseus
//     reads it, and is wrong here);
//   - an AMD card on Linux: /sys/class/drm/card*/device/mem_info_vram_total;
//   - a Mac with Apple Silicon: no card of its own, the chip shares the
//     computer's memory; macOS lets it use about 2/3 of it up to 16 GB, 3/4 up
//     to 64 GB, 4/5 above (Apple's default working-set limit, as Odysseus
//     reads it), or what `sysctl iogpu.wired_limit_mb` was raised to;
//   - an Intel Mac, or a computer with no card found: the processor alone.
// OLLAMA_GPU_TOTAL_MIB (the old Golaam's name) says the card's memory when
// nothing can read it. Asked once per process: nvidia-smi alone took 1.6 s on
// this PC, and a computer's parts do not change while Golaam runs.
// ─────────────────────────────────────────────────────────────────────────────
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MIB = 1024 ** 2;

/** A program's output, or null when it is missing, fails or takes over 5 s. */
export function runProgram(file, args) {
  return new Promise(resolve => {
    try {
      execFile(file, args, { timeout: 5_000, windowsHide: true, encoding: 'utf8' }, (error, stdout) => resolve(error ? null : String(stdout ?? '')));
    } catch {
      resolve(null);
    }
  });
}

const readText = file => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const listDir = dir => { try { return fs.readdirSync(dir); } catch { return []; } };

/** NVIDIA cards by nvidia-smi ("name, total, free" a line; the name may be left out): the one with the most memory, {name, totalMb, freeMb}, or null. */
export function parseNvidiaSmi(text) {
  const cards = String(text ?? '').split(/\r?\n/)
    .map(line => line.split(',').map(part => part.trim()))
    .map(parts => ({ name: parts.length > 2 ? parts.slice(0, -2).join(', ') : null, totalMb: Number(parts.at(-2)), freeMb: Number(parts.at(-1)) }))
    .filter(c => Number.isFinite(c.totalMb) && c.totalMb > 0 && Number.isFinite(c.freeMb));
  return cards.length ? cards.reduce((a, b) => (b.totalMb > a.totalMb ? b : a)) : null;
}

/** A card's name, shorter: "NVIDIA GeForce GTX 1060 6GB" → "GeForce GTX 1060 6GB" (as Odysseus shortens it). */
export function shortCardName(name) {
  const short = String(name ?? '').replace(/\(R\)|\(TM\)/gi, '').replace(/^NVIDIA\s+/i, '').replace(/^AMD\s+/i, '').replace(/\s+/g, ' ').trim();
  return short || null;
}

// The display adapters' registry key; the largest qwMemorySize is the card (an Intel chip built into the
// processor has none, measured here, or a small one).
const REGISTRY_SCRIPT =
  "$b='HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}';$m=0;" +
  "Get-ChildItem $b -ErrorAction SilentlyContinue | ForEach-Object { $p=Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue;" +
  " $q=$p.'HardwareInformation.qwMemorySize'; if($q -and [int64]$q -gt $m){$m=[int64]$q;$n=$p.DriverDesc} }; Write-Output \"$m|$n\"";

/** Below this a "card" is a chip that borrows the computer's memory (Ollama sets those aside), never a card. */
const SMALLEST_CARD_MB = 2048;

/** A Mac's share of its memory the chip may use (Apple's default working-set limit). */
export function unifiedShare(totalMb) {
  const gb = totalMb / 1024;
  return gb <= 16 ? 0.67 : gb <= 64 ? 0.75 : 0.8;
}

/**
 * This computer: {platform, totalMb (its memory), gpu: {kind: 'card'|'shared', name, totalMb, freeMb} or null, from}.
 * `from` says what was read (for the log and the tests). Every reading is handed in by the tests.
 * `own`: what the person set on Models for this computer ("Not right? Set it yourself"): {gpuMb} (0: no
 * card), which wins over every reading but OLLAMA_GPU_TOTAL_MIB.
 */
export async function readHardware({ platform = process.platform, arch = process.arch, totalBytes = os.totalmem(), env = process.env, run = runProgram, read = readText, list = listDir, own = null } = {}) {
  const totalMb = Math.round(totalBytes / MIB);
  const card = (gpuMb, freeMb, from, name = null) => ({ platform, totalMb, gpu: { kind: 'card', name, totalMb: gpuMb, freeMb }, from });
  const asked = Math.floor(Number(env.OLLAMA_GPU_TOTAL_MIB));
  if (asked > 0) return card(asked, null, 'OLLAMA_GPU_TOTAL_MIB');
  if (own && Number.isFinite(own.gpuMb) && own.gpuMb >= 0) {
    if (own.gpuMb === 0) return { platform, totalMb, gpu: null, from: 'set by you' };
    return platform === 'darwin' && arch === 'arm64'
      ? { platform, totalMb, gpu: { kind: 'shared', name: null, totalMb: own.gpuMb, freeMb: null }, from: 'set by you' }
      : card(own.gpuMb, null, 'set by you');
  }
  if (platform === 'darwin') {
    if (arch !== 'arm64') return { platform, totalMb, gpu: null, from: 'Intel Mac' };
    const [limit, brand] = await Promise.all([run('sysctl', ['-n', 'iogpu.wired_limit_mb']), run('sysctl', ['-n', 'machdep.cpu.brand_string'])]);
    const raised = Math.floor(Number(limit?.trim()));
    const share = raised > 0 ? raised : Math.round(totalMb * unifiedShare(totalMb));
    return { platform, totalMb, gpu: { kind: 'shared', name: brand?.trim() || null, totalMb: share, freeMb: null }, from: raised > 0 ? 'iogpu.wired_limit_mb' : 'Apple Silicon' };
  }
  const smi = parseNvidiaSmi(await run('nvidia-smi', ['--query-gpu=name,memory.total,memory.free', '--format=csv,noheader,nounits']));
  if (smi) return card(smi.totalMb, smi.freeMb, 'nvidia-smi', shortCardName(smi.name));
  if (platform === 'win32') {
    const [rawBytes, ...rawName] = String((await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', REGISTRY_SCRIPT])) ?? '').trim().split('|');
    const bytes = Number(rawBytes);
    const mb = Number.isFinite(bytes) ? Math.floor(bytes / MIB) : 0;
    if (mb >= SMALLEST_CARD_MB) return card(mb, null, 'registry', shortCardName(rawName.join('|')));
  }
  if (platform === 'linux') {
    let best = 0;
    for (const entry of list('/sys/class/drm').filter(e => /^card\d+$/.test(e))) {
      const base = `/sys/class/drm/${entry}/device`;
      if (read(`${base}/vendor`)?.trim() !== '0x1002') continue;
      const bytes = Number(read(`${base}/mem_info_vram_total`)?.trim());
      if (Number.isFinite(bytes)) best = Math.max(best, Math.floor(bytes / MIB));
    }
    if (best >= SMALLEST_CARD_MB) return card(best, null, 'amd sysfs', 'AMD card');
  }
  return { platform, totalMb, gpu: null, from: 'no card found' };
}

// What the person set ("Set it yourself"), kept in Golaam's home: <home>/computer.json {gpuMb}.
let ownFile = null;
/** Where the person's own setting is kept; the server says so once as it starts. */
export function keepComputerIn(home) {
  ownFile = home ? path.join(home, 'computer.json') : null;
  once = null;
}
export function readOwnComputer() {
  try {
    const own = ownFile ? JSON.parse(fs.readFileSync(ownFile, 'utf8')) : null;
    return own && Number.isFinite(own.gpuMb) && own.gpuMb >= 0 ? { gpuMb: Math.floor(own.gpuMb) } : null;
  } catch {
    return null;
  }
}
/** Keeps the person's own setting ({gpuMb}), or forgets it (null), and reads the computer again. */
export function setOwnComputer(own) {
  if (!ownFile) return;
  if (own) {
    fs.mkdirSync(path.dirname(ownFile), { recursive: true });
    fs.writeFileSync(ownFile, JSON.stringify({ gpuMb: Math.max(0, Math.floor(own.gpuMb)) }));
  } else {
    try { fs.rmSync(ownFile, { force: true }); } catch { /* already gone */ }
  }
  once = null;
}

let once = null;
/** This computer, read once per process (again after forgetHardware: Scan again); never fails (a failed reading is "no card found"). */
export function hardware() {
  once ??= readHardware({ own: readOwnComputer() }).catch(() => ({ platform: process.platform, totalMb: Math.round(os.totalmem() / MIB), gpu: null, from: 'no card found' }));
  return once;
}
/** Scan again: the next hardware() reads the computer afresh. */
export function forgetHardware() {
  once = null;
}
