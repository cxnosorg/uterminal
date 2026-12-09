import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, randomUUID, scrypt, createCipheriv, createDecipheriv } from 'node:crypto';
export interface Envelope {
  version: 1;
  iv: string;
  data: string;
  tag: string;
}
interface VaultMetadata {
  version: 1;
  salt: string;
  check: Envelope;
}
const derive = (password: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 32, KDF, (error, key) => (error ? reject(error) : resolve(key)));
  });
const CHECK = 'UTerminal password vault v1';
const KDF = Object.freeze({ N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });

function bytes(value: unknown, length?: number): Buffer {
  if (typeof value !== 'string' || (value.length && !/^[A-Za-z0-9+/]+={0,2}$/.test(value)))
    throw new Error('Vault data is corrupted');
  const decoded = Buffer.from(value, 'base64');
  if (length !== undefined && decoded.length !== length) throw new Error('Vault data is corrupted');
  return decoded;
}
function writeVault(file: string, value: VaultMetadata) {
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(value, null, 2), { mode: 0o600 });
    fs.renameSync(temporary, file);
    fs.chmodSync(file, 0o600);
  } finally {
    try {
      fs.unlinkSync(temporary);
    } catch {}
  }
}
function seal(key: Buffer, plainText: string, context: string): Envelope {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  cipher.setAAD(Buffer.from(context));
  const data = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  return {
    version: 1,
    iv: iv.toString('base64'),
    data: data.toString('base64'),
    tag: cipher.getAuthTag().toString('base64')
  };
}
function open(key: Buffer, envelope: Envelope, context: string): string {
  if (!envelope || envelope.version !== 1 || typeof envelope.data !== 'string')
    throw new Error('Vault data is corrupted');
  const decipher = createDecipheriv('aes-256-gcm', key, bytes(envelope.iv, 12), { authTagLength: 16 });
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(bytes(envelope.tag, 16));
  try {
    return Buffer.concat([decipher.update(bytes(envelope.data)), decipher.final()]).toString('utf8');
  } catch {
    throw new Error('Vault data is corrupted or the master password is incorrect');
  }
}

export class Vault {
  file: string;
  metadata: VaultMetadata | null;
  key: Buffer | null;
  constructor(baseDir: string) {
    this.file = path.join(baseDir, 'vault.json');
    this.metadata = null;
    this.key = null;
    if (fs.existsSync(this.file)) {
      try {
        this.metadata = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        if (this.metadata.version !== 1 || bytes(this.metadata.salt, 32).length !== 32 || !this.metadata.check)
          throw new Error();
      } catch {
        throw new Error('Vault configuration is corrupted; unable to unlock');
      }
    }
  }
  get configured() {
    return Boolean(this.metadata);
  }
  get unlocked() {
    return Boolean(this.key);
  }
  async setup(password) {
    if (this.configured) throw new Error('Master password is already set');
    if (typeof password !== 'string' || password.length < 8 || password.length > 1024)
      throw new Error('Master password must contain 8-1024 characters');
    const salt = randomBytes(32);
    const key = await derive(password, salt);
    const metadata: VaultMetadata = {
      version: 1,
      salt: salt.toString('base64'),
      check: seal(key, CHECK, 'vault-check')
    };
    try {
      writeVault(this.file, metadata);
      this.metadata = metadata;
      this.key = key;
    } catch (error) {
      key.fill(0);
      throw error;
    }
  }
  async unlock(password) {
    if (!this.configured) throw new Error('Set a master password first');
    if (typeof password !== 'string' || password.length > 1024) throw new Error('Invalid master password');
    const key = await derive(password, bytes(this.metadata.salt, 32));
    try {
      if (open(key, this.metadata.check, 'vault-check') !== CHECK) throw new Error('Incorrect master password');
      this.lock();
      this.key = key;
    } catch {
      key.fill(0);
      throw new Error('Incorrect master password');
    }
  }
  encrypt(password, id) {
    if (!this.key) throw new Error('Vault is locked');
    return seal(this.key, password, `ssh-password:${id}`);
  }
  decrypt(envelope, id) {
    if (!this.key) throw new Error('Vault is locked');
    return open(this.key, envelope, `ssh-password:${id}`);
  }
  lock() {
    if (this.key) this.key.fill(0);
    this.key = null;
  }
}
