import {test} from 'node:test';
import assert from 'node:assert/strict';
import {changedFiles, chunkArgs, remoteConfig, renderCommand} from './remote.js';

test('remoteConfig: off without BLENDER_REMOTE, defaults for dir and the Windows Blender path', () => {
  assert.equal(remoteConfig({}), null);
  const r = remoteConfig({BLENDER_REMOTE: 'pc'})!;
  assert.deepEqual([r.host, r.dir], ['pc', 'mascot']);
  assert.match(r.bin, /Blender 5\.3\\blender\.exe$/);
});

test('changedFiles sends only new or changed files', () => {
  assert.deepEqual(changedFiles({a: '1:1', b: '2:2', c: '3:3'}, {a: '1:1', b: '2:9'}), ['b', 'c']);
  assert.deepEqual(changedFiles({a: '1:1'}, {a: '1:1'}), []);
});

test('renderCommand quotes the binary and uses Windows paths', () => {
  const c = renderCommand({host: 'pc', dir: 'mascot', bin: 'C:\\Program Files\\B\\blender.exe'}, 'abc', true);
  assert.equal(c, '"C:\\Program Files\\B\\blender.exe" -b -P mascot\\scripts\\blender\\build.py -- mascot\\jobs\\abc\\spec.json mascot\\jobs\\abc\\out.mp4 --preview');
});

test('chunkArgs passes only frame ranges and --no-encode through to the remote shell', () => {
  assert.deepEqual(chunkArgs(['--frames', '1-120', '--no-encode']), ['--frames', '1-120', '--no-encode']);
  assert.throws(() => chunkArgs(['--frames', '1-2 & del x']), /unsupported/);
  assert.throws(() => chunkArgs(['--still', '3']), /unsupported/);
});
