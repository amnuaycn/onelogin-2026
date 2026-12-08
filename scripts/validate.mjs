import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
for (const project of ['shared/backend', 'onelogin/web', 'onelogin/mobile']) {
  const result = spawnSync('npm', ['--prefix', root + project, 'run', 'validate'], {stdio: 'inherit'});
  if (result.status !== 0) process.exit(result.status || 1);
}
