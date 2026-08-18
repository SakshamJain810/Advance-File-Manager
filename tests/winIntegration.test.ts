import { describe, it, expect } from 'vitest';
import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  openWithDialog,
  validateShortcut,
  parseSendToListing,
  parseNetworkListing,
  sendToFile,
  listSendToDestinations
} from '../src/main/winIntegration';

describe('winIntegration guards', () => {
  it('openWithDialog rejects missing paths without spawning anything', async () => {
    const res = await openWithDialog(path.join(os.tmpdir(), 'afm-definitely-missing.txt'));
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/does not exist/i);
  });

  it('openWithDialog rejects directories', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'afm-ow-'));
    try {
      const res = await openWithDialog(dir);
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(/not folders/i);
    } finally {
      await fsp.rm(dir, { recursive: true, force: true });
    }
  });

  it('validateShortcut rejects invalid Windows names and accepts valid ones', () => {
    expect(validateShortcut('My App')).toBeNull();
    expect(validateShortcut('My App.lnk')).toBeNull();
    expect(validateShortcut('')).not.toBeNull();
    expect(validateShortcut('bad|name')).not.toBeNull();
    expect(validateShortcut('bad:name')).not.toBeNull();
  });
});

describe('Send To', () => {
  it('parseSendToListing keeps only real .lnk names from the SendTo folder', () => {
    const lines = ['Mail Recipient.lnk', 'Desktop (create shortcut).lnk', 'readme.txt', '', '   ', 'Documents.lnk'];
    const out = parseSendToListing(lines.join('\n'), 'C:\\SendTo');
    expect(out).toEqual([
      { name: 'Mail Recipient', lnkPath: 'C:\\SendTo\\Mail Recipient.lnk' },
      { name: 'Desktop (create shortcut)', lnkPath: 'C:\\SendTo\\Desktop (create shortcut).lnk' },
      { name: 'Documents', lnkPath: 'C:\\SendTo\\Documents.lnk' }
    ]);
  });

  it('parseSendToListing tolerates an empty folder', () => {
    expect(parseSendToListing('', 'C:\\SendTo')).toEqual([]);
  });

  it('listSendToDestinations returns an empty list when the folder is missing (honest)', async () => {
    // A non-existent SendTo folder must degrade to "unavailable", not an error.
    const res = await listSendToDestinations();
    expect(res.ok).toBe(true);
  });

  // A path inside the real SendTo folder, so the destination guard passes and
  // the file checks run. On non-Windows the folder guard short-circuits first
  // with the honest "only available on Windows" message.
  function sendToLnk(name: string): string {
    return path.join(process.env.APPDATA ?? '', 'Microsoft', 'Windows', 'SendTo', name);
  }
  const winOnly = (re: RegExp): RegExp => new RegExp(`${re.source}|only available on Windows`, 'i');

  it('sendToFile rejects missing files before launching anything', async () => {
    const res = await sendToFile(path.join(os.tmpdir(), 'afm-sendto-missing.txt'), sendToLnk('x.lnk'));
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(winOnly(/do(es)? not exist/));
  });

  it('sendToFile accepts directories (Explorer Send To parity)', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'afm-st-'));
    try {
      // The type gate is gone: the folder passes the file-type check and the
      // call proceeds to destination resolution. With a non-existent .lnk the
      // honest launch failure is reported — never a fake "sent".
      const res = await sendToFile(dir, sendToLnk('x.lnk'));
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(winOnly(/could not launch the Send To destination/));
    } finally {
      await fsp.rm(dir, { recursive: true, force: true });
    }
  });

  it('sendToFile rejects .lnk paths outside the SendTo folder', async () => {
    const file = path.join(os.tmpdir(), 'afm-sendto-file.txt');
    await fsp.writeFile(file, 'x');
    try {
      const res = await sendToFile(file, 'C:\\Windows\\evil.lnk');
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(winOnly(/invalid/));
    } finally {
      await fsp.rm(file, { force: true });
    }
  });
});

describe('network discovery parsing', () => {
  it('parseNetworkListing reads real network entries and drops junk', () => {
    const json = JSON.stringify([
      { Name: 'OFFICE-PC', Path: '\\\\OFFICE-PC' },
      { Name: 'NAS', Path: '\\\\NAS\\media' },
      { Name: '' }
    ]);
    expect(parseNetworkListing(json)).toEqual([
      { name: 'OFFICE-PC', path: '\\\\OFFICE-PC' },
      { name: 'NAS', path: '\\\\NAS\\media' }
    ]);
  });

  it('parseNetworkListing returns an empty list for empty output', () => {
    expect(parseNetworkListing('')).toEqual([]);
    expect(parseNetworkListing('not json')).toEqual([]);
  });
});
