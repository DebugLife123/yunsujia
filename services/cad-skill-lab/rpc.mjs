import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { EventEmitter } from 'node:events';

export class CodexRpc extends EventEmitter {
  constructor(config, cwd) { super(); this.config = config; this.cwd = cwd; this.pending = new Map(); this.sequence = 0; this.closed = false; }
  async start() {
    const c = this.config;
    this.child = spawn(c.cliCommand, [...c.cliArgs, 'app-server', '--listen', 'stdio://'], { cwd: this.cwd, env: c.childEnv, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    this.child.stderr.on('data', () => {}); // Never forward stderr: it can include secrets / private tool payloads.
    this.child.on('error', e => this.fail(e));
    this.child.on('exit', code => this.fail(new Error(`Codex 进程已退出 (${code})`)));
    this.child.stdin.on('error', e => this.fail(e));
    this.lines = createInterface({ input: this.child.stdout });
    this.lines.on('line', line => {
      let m; try { m = JSON.parse(line); } catch { return; }
      if (m.method) { this.emit(m.id !== undefined ? 'request' : 'notification', m); return; }
      const p = this.pending.get(m.id);
      if (!p) return;
      clearTimeout(p.timer); this.pending.delete(m.id);
      if (m.error) p.reject(new Error(m.error.message || 'Codex RPC 失败')); else p.resolve(m.result);
    });
    await this.call('initialize', { clientInfo: { name: 'jyz_cad_skill_lab', title: 'CAD Skill 本地验证', version: '0.1.0' }, capabilities: { experimentalApi: true } });
    this.send({ method: 'initialized' });
  }
  send(message) { if (this.closed) throw new Error('Codex 连接已关闭'); this.child.stdin.write(JSON.stringify(message) + '\n'); }
  call(method, params, timeout = 60000) {
    return new Promise((resolve, reject) => {
      const id = ++this.sequence;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`Codex ${method} 响应超时；不会自动重复请求`)); }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      try { this.send({ id, method, params }); } catch (e) { clearTimeout(timer); this.pending.delete(id); reject(e); }
    });
  }
  respond(id, result) { this.send({ id, result }); }
  reject(id, message) { this.send({ id, error: { code: -32601, message } }); }
  fail(error) {
    if (this.closed) return;
    this.closed = true;
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(error); }
    this.pending.clear(); this.emit('closed', error);
  }
  close() { this.fail(new Error('Codex 会话已停止')); this.lines?.close(); this.child?.kill(); }
}
