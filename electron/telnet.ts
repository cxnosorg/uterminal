const IAC = 255;
export class TelnetCodec {
  state: 'data' | 'command' | 'option' | 'sub' | 'subcommand';
  command: number;
  sub: number[];
  local: Set<number>;
  remote: Set<number>;
  remoteEcho: boolean;
  pendingCR: boolean;
  columns: number;
  rows: number;
  constructor() {
    this.state = 'data';
    this.command = 0;
    this.sub = [];
    this.local = new Set();
    this.remote = new Set();
    this.remoteEcho = false;
    this.pendingCR = false;
    this.columns = 80;
    this.rows = 24;
  }
  receive(bytes: Buffer) {
    const display = [],
      reply = [];
    for (const byte of bytes) {
      if (this.state === 'data') {
        if (byte === IAC) this.state = 'command';
        else {
          if (this.pendingCR && byte === 0) {
            this.pendingCR = false;
            continue;
          }
          display.push(byte);
          this.pendingCR = byte === 13 && !this.remote.has(0);
        }
      } else if (this.state === 'command') {
        if (byte === IAC) {
          display.push(IAC);
          this.state = 'data';
        } else if ([251, 252, 253, 254].includes(byte)) {
          this.command = byte;
          this.state = 'option';
        } else if (byte === 250) {
          this.sub = [];
          this.state = 'sub';
        } else this.state = 'data';
      } else if (this.state === 'option') {
        if (this.command === 251) {
          if ([0, 1, 3].includes(byte)) {
            if (!this.remote.has(byte)) {
              this.remote.add(byte);
              reply.push(IAC, 253, byte);
            }
            if (byte === 1) this.remoteEcho = true;
          } else reply.push(IAC, 254, byte);
        } else if (this.command === 252) {
          if (this.remote.delete(byte)) reply.push(IAC, 254, byte);
          if (byte === 1) this.remoteEcho = false;
        } else if (this.command === 253) {
          if ([0, 3, 24, 31].includes(byte)) {
            if (!this.local.has(byte)) {
              this.local.add(byte);
              reply.push(IAC, 251, byte);
              if (byte === 31) reply.push(...this.windowSize());
            }
          } else reply.push(IAC, 252, byte);
        } else if (this.command === 254 && this.local.delete(byte)) reply.push(IAC, 252, byte);
        this.state = 'data';
      } else if (this.state === 'sub') {
        if (byte === IAC) this.state = 'subcommand';
        else if (this.sub.length < 4096) this.sub.push(byte);
      } else if (this.state === 'subcommand') {
        if (byte === 240) {
          if (this.sub.length === 2 && this.sub[0] === 24 && this.sub[1] === 1 && this.local.has(24))
            reply.push(IAC, 250, 24, 0, ...Buffer.from('xterm-256color'), IAC, 240);
          this.sub = [];
          this.state = 'data';
        } else {
          if (byte === IAC && this.sub.length < 4096) this.sub.push(IAC);
          this.state = 'sub';
        }
      }
    }
    return { display: Buffer.from(display), reply: Buffer.from(reply) };
  }
  encode(bytes: Buffer) {
    const result = [];
    for (const byte of bytes) {
      result.push(byte);
      if (byte === IAC) result.push(IAC);
      if (byte === 13 && !this.local.has(0)) result.push(0);
    }
    return Buffer.from(result);
  }
  windowSize() {
    if (!this.local.has(31)) return Buffer.alloc(0);
    const payload = [(this.columns >> 8) & 255, this.columns & 255, (this.rows >> 8) & 255, this.rows & 255];
    return Buffer.from([IAC, 250, 31, ...payload.flatMap((byte) => (byte === IAC ? [IAC, IAC] : [byte])), IAC, 240]);
  }
}
