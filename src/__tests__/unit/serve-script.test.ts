// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const script = readFileSync(new URL('../../../scripts/serve.sh', import.meta.url), 'utf8');
const freePort = script.slice(script.indexOf('free_port() {'), script.indexOf('\ndo_stop()'));

// 运行真实端口清理函数；替换进程查询和 kill，避免操作本机服务。
function runFreePort(stubs: string): string {
    return execFileSync('bash', ['-c', `
set -euo pipefail
PORT=3999
fuser() { return 1; }
lsof() { return 1; }
sleep() { :; }
kill() { echo "kill:$*"; }
${stubs}
${freePort}
free_port
echo completed
`], { encoding: 'utf8' });
}

describe('serve.sh 端口清理', () => {
    it('空闲端口正常返回', () => {
        expect(runFreePort('ss() { return 0; }')).toBe('completed\n');
    });

    it('ss 不可用时正常返回', () => {
        expect(runFreePort('ss() { return 127; }')).toBe('completed\n');
    });

    it('残留进程退出后正常返回，不执行强制终止', () => {
        const result = runFreePort(`
fuser() { echo 12345; }
ss() { return 0; }
`);
        expect(result).toContain('kill:12345\n');
        expect(result).not.toContain('kill:-9');
        expect(result).toContain('completed\n');
    });
});
