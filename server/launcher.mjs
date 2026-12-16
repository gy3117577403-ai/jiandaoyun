import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const port = 4862;
const url = 'http://127.0.0.1:' + port;

async function running() {
  let response;
  try {
    response = await fetch(url + '/healthz', { signal: AbortSignal.timeout(1500) });
  } catch (error) {
    if (error.cause?.code === 'ECONNREFUSED') return false;
    throw new Error('本机端口 4862 未响应，请检查现有服务。');
  }
  const info = await response.json().catch(() => null);
  if (info?.app !== 'form-studio-local') throw new Error('本机端口 4862 已有其他应用在用。');
  if (!info.ready) throw new Error('网页构建缺失，请在项目目录运行 npm run build。');
  return true;
}

async function detach(command, args, env = process.env) {
  const child = spawn(command, args, {
    cwd: root,
    env,
    detached: true,
    windowsHide: true,
    stdio: 'ignore',
  });
  await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('spawn', resolve);
  });
  child.unref();
}

try {
  if (!(await running())) {
    if (
      !existsSync(resolve(root, 'node_modules/express/package.json')) ||
      !existsSync(resolve(root, 'dist/index.html'))
    ) {
      throw new Error('缺少运行文件，请在项目目录依次运行 npm ci 和 npm run build。');
    }
    await detach(process.execPath, [resolve(root, 'server/main.mjs')], {
      ...process.env,
      STUDIO_PORT: String(port),
      STUDIO_DB: resolve(root, 'data/studio.sqlite'),
    });
    let ready = false;
    for (let i = 0; i < 60 && !ready; i++) {
      await delay(100);
      ready = await running();
    }
    if (!ready) throw new Error('服务启动超时，请在项目目录运行 npm start 查看原因。');
  }
  console.log('表单工作室已就绪  ' + url);
  if (!process.argv.includes('--no-open') && process.platform === 'win32') {
    await detach('rundll32.exe', ['url.dll,FileProtocolHandler', url]);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
