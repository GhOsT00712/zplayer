import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { relay } from './server.mjs';

const sdk = process.env.ANDROID_HOME || (process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Android', 'Sdk'));
const adb = process.env.ADB || (sdk ? join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb') : 'adb');
const serials = [...new Set(process.argv.slice(2))];
const port = 'tcp:17654';
const attached = [];
const reverse = (id, ...args) => spawnSync(adb, ['-s', id, 'reverse', ...args], { encoding: 'utf8', windowsHide: true });

function detach() {
  for (const id of attached.splice(0)) reverse(id, '--remove', port);
}

if (!serials.length) {
  console.error('Run npm run relay:tv -- TV_SERIAL PHONE_SERIAL, using the device names from adb devices.');
  process.exitCode = 1;
} else {
  const app = relay();
  const server = createServer(app.handler);
  server.on('error', error => {
    console.error(error.code === 'EADDRINUSE' ? 'Port 17654 is already in use. Stop the existing relay or finish desktop sign-in.' : error.message);
    process.exitCode = 1;
  });
  server.on('close', app.close);
  process.on('exit', detach);
  process.on('SIGINT', () => process.exit(0));
  process.on('SIGTERM', () => process.exit(0));
  server.listen(17654, '127.0.0.1', () => {
    for (const id of serials) {
      const result = reverse(id, '--no-rebind', port, port);
      if (result.status !== 0) {
        console.error('Could not attach ' + id + '. ' + (result.error?.message || result.stderr));
        server.close();
        process.exitCode = 1;
        return;
      }
      attached.push(id);
    }
    console.log('Local pairing ready. Select phone camera on the TV. Keep both devices connected until sign-in completes. Press Ctrl+C to stop.');
  });
}
