/**
 * Envio de bytes ESC/POS para a impressora: TCP (porta 9100, só IP privado), USB/serial por
 * caminho de dispositivo (/dev/usb/lp0, /dev/ttyUSB0, COM3) e fila RAW do Windows (spooler).
 * A confirmação do spooler ou do socket não prova que o papel saiu: a fila marca "incerto"
 * em erro e exige conferência física antes de reenviar.
 * Portado de POSPDV server/peripherals/{queue,windows-raw-printer,nexus-retail}.js.
 */
import { spawn } from 'node:child_process';
import { open } from 'node:fs/promises';
import { createConnection, isIP } from 'node:net';
import { check } from '../../../src/features/shared/rules.ts';

export type Transport = 'tcp' | 'device' | 'windows';

export interface PrinterProfile {
  id: string;
  name: string;
  transport: Transport;
  host?: string;
  port?: number;
  /** Caminho do dispositivo USB/serial. */
  path?: string;
  /** Nome da fila de impressão do Windows. */
  queue?: string;
  paper: '58mm' | '80mm';
  /** Impressora do caixa com gaveta ligada (RJ11). */
  drawer: boolean;
  active: boolean;
}

export function privateHost(host: string): boolean {
  if (isIP(host) !== 4) return false;
  const [a, b] = host.split('.').map(Number);
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || a === 127;
}

export const validDevicePath = (p: string) =>
  /^COM(?:[1-9]|[1-9]\d|1\d\d|2[0-4]\d|25[0-6])$/i.test(p) ||
  /^\/dev\/(?:usb\/lp\d{1,2}|ttyUSB\d{1,3}|ttyACM\d{1,3}|ttyS\d{1,3})$/.test(p);

export const validQueueName = (n: string) => typeof n === 'string' && n.trim() === n && /^[^\\/:*?"<>|\x00-\x1f]{1,90}$/.test(n);

export function validatePrinter(p: PrinterProfile): PrinterProfile {
  check(typeof p.name === 'string' && p.name.trim() && p.name.length <= 80, 'Nome da impressora obrigatório');
  check(['tcp', 'device', 'windows'].includes(p.transport) && ['58mm', '80mm'].includes(p.paper), 'Perfil de impressora inválido');
  if (p.transport === 'tcp') check(privateHost(p.host ?? '') && Number.isInteger(p.port) && p.port! > 0 && p.port! <= 65535, 'Use IP da rede local e porta válida (geralmente 9100)');
  if (p.transport === 'device') check(validDevicePath(p.path ?? ''), 'Caminho USB/serial inválido (ex.: /dev/usb/lp0, /dev/ttyUSB0, COM3)');
  if (p.transport === 'windows') check(validQueueName(p.queue ?? ''), 'Nome da fila do Windows inválido');
  return p;
}

export function sendTcp(host: string, port: number, bytes: Uint8Array, timeoutMs = 4000): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!privateHost(host)) return reject(new Error('IP privado obrigatório'));
    const s = createConnection({ host, port });
    s.setTimeout(timeoutMs);
    s.once('error', reject);
    s.once('timeout', () => s.destroy(new Error('Tempo excedido ao falar com a impressora')));
    s.once('connect', () => s.end(Buffer.from(bytes)));
    s.once('close', (hadError) => { if (!hadError) resolve(); });
  });
}

/** USB (classe impressora) e serial: grava direto no dispositivo. A velocidade da serial é a configurada no sistema. */
export async function sendDevice(path: string, bytes: Uint8Array): Promise<void> {
  check(validDevicePath(path), 'Caminho USB/serial inválido');
  const target = /^COM/i.test(path) ? `\\\\.\\${path.toUpperCase()}` : path;
  const fh = await open(target, 'w');
  try {
    await fh.write(Buffer.from(bytes));
  } finally {
    await fh.close();
  }
}

const RAW_SOURCE = String.raw`
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class MarketPdvRawSpool {
 [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
 public class DOC_INFO_1 {
  [MarshalAs(UnmanagedType.LPWStr)] public string pDocName="MarketPDV - Cupom nao fiscal";
  [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile=null;
  [MarshalAs(UnmanagedType.LPWStr)] public string pDataType="RAW";
 }
 [DllImport("winspool.drv", CharSet=CharSet.Unicode, SetLastError=true)] public static extern bool OpenPrinter(string name, out IntPtr handle, IntPtr defaults);
 [DllImport("winspool.drv", CharSet=CharSet.Unicode, SetLastError=true)] public static extern bool ClosePrinter(IntPtr handle);
 [DllImport("winspool.drv", EntryPoint="StartDocPrinterW", CharSet=CharSet.Unicode, SetLastError=true)] public static extern int StartDocPrinter(IntPtr handle, int level, [In] DOC_INFO_1 info);
 [DllImport("winspool.drv", SetLastError=true)] public static extern bool EndDocPrinter(IntPtr handle);
 [DllImport("winspool.drv", SetLastError=true)] public static extern bool StartPagePrinter(IntPtr handle);
 [DllImport("winspool.drv", SetLastError=true)] public static extern bool EndPagePrinter(IntPtr handle);
 [DllImport("winspool.drv", SetLastError=true)] public static extern bool WritePrinter(IntPtr handle, byte[] bytes, int length, out int written);
 public static void Print(string name, byte[] data) {
  IntPtr handle=IntPtr.Zero;
  if(!OpenPrinter(name,out handle,IntPtr.Zero))throw new Win32Exception(Marshal.GetLastWin32Error());
  bool started=false, page=false;
  try {
   if(StartDocPrinter(handle,1,new DOC_INFO_1())==0)throw new Win32Exception(Marshal.GetLastWin32Error());
   started=true;
   if(!StartPagePrinter(handle))throw new Win32Exception(Marshal.GetLastWin32Error());
   page=true;
   int written;
   if(!WritePrinter(handle,data,data.Length,out written)||written!=data.Length) throw new Win32Exception(Marshal.GetLastWin32Error(),"RAW printer write incomplete");
  } finally { if(page)EndPagePrinter(handle); if(started)EndDocPrinter(handle); ClosePrinter(handle); }
 }
}`;
const RAW_SCRIPT = String.raw`
$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @'
${RAW_SOURCE}
'@
$json=[Console]::In.ReadToEnd() | ConvertFrom-Json
[MarketPdvRawSpool]::Print([string]$json.printer,[Convert]::FromBase64String([string]$json.bytes))
`;

/** Fila RAW do Windows via PowerShell + winspool (impressora USB instalada com driver genérico). */
export function sendWindowsRaw(queue: string, bytes: Uint8Array): Promise<void> {
  check(validQueueName(queue), 'Nome da fila do Windows inválido');
  check(process.platform === 'win32', 'Fila RAW disponível apenas no Windows');
  check(bytes.length > 0 && bytes.length <= 65_536, 'Cupom inválido');
  const encoded = Buffer.from(RAW_SCRIPT, 'utf16le').toString('base64');
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
    let stderr = '';
    let done = false;
    const settle = (e: Error | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (e) reject(e); else resolve();
    };
    const timer = setTimeout(() => { child.kill(); settle(new Error('Tempo de impressão excedido')); }, 12_000);
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (c: string) => (stderr = (stderr + c).slice(-1000)));
    child.on('error', settle);
    child.on('close', (code) => settle(code === 0 ? null : new Error('Fila do Windows recusou o cupom: ' + stderr.slice(0, 300))));
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify({ printer: queue, bytes: Buffer.from(bytes).toString('base64') }));
  });
}

export async function transmit(p: PrinterProfile, bytes: Uint8Array): Promise<void> {
  validatePrinter(p);
  if (p.transport === 'tcp') return sendTcp(p.host!, p.port!, bytes);
  if (p.transport === 'device') return sendDevice(p.path!, bytes);
  return sendWindowsRaw(p.queue!, bytes);
}
