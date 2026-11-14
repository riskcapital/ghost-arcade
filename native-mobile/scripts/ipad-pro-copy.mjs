// Copies the Ghost Arcade Pro for iPad web bundle into its Xcode target, the way `cap copy ios`
// does for the phone app (which only knows the App target).
//
//   npm run native-ipad-pro:copy     (from the repo root: builds the Pro bundle, then runs this)
//
// Writes, in native-mobile/ios/App/GhostArcadePro/ (all ignored by git):
//   public/                 dist-native-ipad-pro, the bundle built with VITE_GA_EDITION=ipad-pro
//   capacitor.config.json   capacitor.config.ts with the Pro app id and name, and the same plugin
//                           list `cap copy` writes for the phone app (read with Capacitor's own code)
//   config.xml              the Cordova stub Capacitor writes
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const native = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(native, '..');
const web = join(root, 'dist-native-ipad-pro');
const target = join(native, 'ios/App/GhostArcadePro');

if (!existsSync(join(web, 'index.html'))) {
  console.error('dist-native-ipad-pro is missing. Run `npm run build:native-ipad-pro` first.');
  process.exit(1);
}

const require = createRequire(join(native, 'package.json'));
const { loadConfig } = require('@capacitor/cli/dist/config');
const { getPlugins } = require('@capacitor/cli/dist/plugin');
const { getIOSPlugins } = require('@capacitor/cli/dist/ios/common');
const { getPluginFiles, findPluginClasses } = require('@capacitor/cli/dist/util/iosplugin');

process.chdir(native);
const config = await loadConfig();
const plugins = await getIOSPlugins(await getPlugins(config, 'ios'));
const packageClassList = await findPluginClasses(await getPluginFiles(plugins));
if (plugins.length && !packageClassList.length) {
  console.error('No native plugin classes found: the Pro app would start without its plugins.');
  process.exit(1);
}

const capacitor = {
  ...config.app.extConfig,
  appId: 'com.ghostarcade.ipadpro',
  appName: 'Ghost Arcade Pro',
  webDir: '../dist-native-ipad-pro',
  packageClassList,
};

mkdirSync(target, { recursive: true });
rmSync(join(target, 'public'), { recursive: true, force: true });
cpSync(web, join(target, 'public'), { recursive: true });
writeFileSync(join(target, 'capacitor.config.json'), JSON.stringify(capacitor, null, '\t') + '\n');
writeFileSync(
  join(target, 'config.xml'),
  `<?xml version='1.0' encoding='utf-8'?>\n<widget version="1.0.0" xmlns="http://www.w3.org/ns/widgets" xmlns:cdv="http://cordova.apache.org/ns/1.0">\n  <access origin="*" />\n  \n  \n</widget>`,
);
console.log(`Ghost Arcade Pro web bundle copied (${packageClassList.length} plugins: ${packageClassList.join(', ')}).`);
