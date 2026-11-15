// Small, targeted patches so SillyTavern runs well inside the Android app.
import fs from 'node:fs';
import path from 'node:path';

const root = process.argv[2];
if (!root) throw new Error('usage: patch_st.mjs <st-dir>');

function patch(file, from, to) {
    const p = path.join(root, file);
    const src = fs.readFileSync(p, 'utf8');
    if (!src.includes(from)) throw new Error(`patch target not found in ${file}: ${from}`);
    fs.writeFileSync(p, src.replace(from, to));
    console.log(`patched ${file}`);
}

// 1. Use the frontend library bundle pre-built at APK build time (in ./dist).
patch('webpack.config.js',
    'if (forceDist || isDocker()) {',
    "if (forceDist || isDocker() || process.env.ST_PREBUILT_LIB === '1') {");

// 2. Skip the (slow on phones) webpack compile at startup when the bundle is pre-built.
patch('src/server-main.js',
    'await webpackMiddleware.runWebpackCompiler({ pruneCache: true });',
    "if (process.env.ST_PREBUILT_LIB !== '1') await webpackMiddleware.runWebpackCompiler({ pruneCache: true });");

// 3. Give the full UI a way back to the mobile view inside the app.
patch('public/index.html',
    '</body>',
    '<script src="/mobile/full-ui-return.js"></script>\n</body>');
