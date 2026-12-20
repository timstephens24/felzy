// Test-only entry point in a disposable, isolated copy of an extracted app.
const {app} = require('electron');
const {execFileSync} = require('node:child_process');
const {setTimeout: sleep} = require('node:timers/promises');
const assert = require('node:assert/strict');
const native = require('./native.cjs');
const controller = native.controller;
let player;
native.controller = (...args) => player = controller(...args);

async function waitFor(label, check) {
  for (let i = 0; i < 50; i++) {
    const result = await check();
    if (result) return result;
    await sleep(100);
  }
  throw Error('Timed out waiting for ' + label);
}

async function exercise(win) {
  const id = win.getNativeWindowHandle().readUInt32LE();
  const tree = () => JSON.parse(execFileSync('python3', [__dirname + '/test-linux-x11.py', String(id)]));
  const before = tree();
  async function picture(label) {
    // Allow the compositor to replace its surface, then check for testsrc2 colors.
    await sleep(500);
    const visible = tree().pattern;
    console.log(label, 'visible color fraction', visible);
    assert(visible > 0.4, 'Video obscured after ' + label);
  }
  const matches = (size, dimensions) => size.join() === dimensions.join();
  const command = (op, value, item) => player.command({op, value, item, id:1}, null, null, null,
    {displayDefaults:true, matchRate:false, matchResolution:false, playbackFullscreen:false});
  await command('start', 0, {art:player.authorizeFile(process.env.FELZY_EMBED_CLIP)});
  const state = await waitFor('playing', async () => {
    const s = await command('state');
    if (s.status === 'failed') throw Error('mpv startup failed');
    return s.position > 0 && s;
  });
  const initial = tree();
  const child = Object.keys(initial.children).find(k => !before.children[k] && matches(initial.children[k], initial.size));
  assert.ok(child, 'Expected a new full-size X11 child ' + JSON.stringify(initial));
  console.log('Embedded', state.vo, state.hw, initial.size);
  await command('pause', 1);
  await waitFor('pause', async () => (await command('state')).paused);
  await command('jump', 6);
  await waitFor('seek', async () => (await command('state')).position >= 5.9);
  assert.ok(await win.webContents.executeJavaScript(`(() => {
    const overlay = window.open('about:blank', 'felzy-controls');
    if (!overlay) return false;
    overlay.document.title = 'Felzy Playback';
    overlay.document.body.style = 'margin:0;overflow:hidden;background:transparent;color:white';
    overlay.document.body.textContent = 'Playback controls test';
    overlay.focus();
    return true;
  })()`, true), 'Overlay denied');
  const overlay = await waitFor('controls window', () => win.getChildWindows().find(w => w.isVisible()));
  win.setContentSize(912, 540);
  await waitFor('resize', () => {
    const next = tree();
    return !matches(initial.size, next.size) && matches(next.size, next.children[child]) &&
      overlay.getBounds().width === win.getContentBounds().width;
  });
  await picture('paused resize');
  await command('fullscreen');
  await waitFor('parent fullscreen', () => win.isFullScreen());
  await picture('fullscreen');
  await command('fullscreen');
  await waitFor('parent restore', () => !win.isFullScreen());
  await picture('fullscreen exit');
  await command('pause', 0);
  await waitFor('resume', async () => (await command('state')).position > 6.3);
  win.setContentSize(1150, 660);
  await waitFor('playing resize', () => win.getContentBounds().width === 1150);
  await picture('playing resize');
  await command('stop');
  await waitFor('child removal', () => !tree().children[child]);
  overlay.close();
  console.log('PASS pause, seek, overlay, resize, fullscreen, resume and stop');
}

app.once('browser-window-created', (_, win) => {
  win.webContents.once('did-finish-load', async () => {
    try {
      await exercise(win);
      app.exit(0);
    } catch (error) {
      console.error(error);
      await player?.close();
      app.exit(1);
    }
  });
});
require('./desktop.cjs');
