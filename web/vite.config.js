import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { resolve } from 'path';
import svgLoader from 'vite-svg-loader';

export default defineConfig({
  plugins: [vue(), svgLoader(), {
    name: 'dl-proxy',
    configureServer(server) {
      // 与 nginx 的 /dl-proxy 行为保持一致：目标地址放在 X-Target 头里
      server.middlewares.use('/dl-proxy', async (req, res) => {
        const target = req.headers['x-target'];
        if (!target || !/^https?:\/\//i.test(String(target))) {
          res.statusCode = 400;
          res.end('Missing X-Target');
          return;
        }
        try {
          const upstream = await fetch(target, {
            headers: { 'User-Agent': 'Mozilla/5.0', Referer: '' },
            signal: AbortSignal.timeout(180000),
          });
          if (!upstream.ok || !upstream.body) {
            res.statusCode = upstream.status || 502;
            res.end('Upstream error');
            return;
          }
          res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/octet-stream');
          const length = upstream.headers.get('content-length');
          if (length) res.setHeader('Content-Length', length);
          const reader = upstream.body.getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            res.write(Buffer.from(value));
          }
          res.end();
        } catch {
          res.statusCode = 502;
          res.end('Proxy failed');
        }
      });
    },
  }, {
    name: 'changqing-resolve',
    configureServer(server) {
      server.middlewares.use('/changqing-resolve', async (req, res) => {
        try {
          const params = new URL(req.url, 'http://localhost').searchParams;
          const query = new URLSearchParams({ type: 'mp3', id: params.get('id') || '', level: params.get('level') || 'exhigh' });
          const upstream = await fetch(`http://175.27.166.236/kgqq1/qq.php?${query}`, {
            redirect: 'manual', signal: AbortSignal.timeout(15000),
          });
          const location = upstream.headers.get('location');
          await upstream.body?.cancel();
          if (!location || ![301, 302, 303, 307, 308].includes(upstream.status)) throw new Error('No audio redirect');
          const url = new URL(location, 'http://175.27.166.236').href;
          if (!/^https?:\/\//.test(url)) throw new Error('Invalid audio URL');
          res.setHeader('Content-Type', 'application/json');
          res.setHeader('Cache-Control', 'no-store');
          res.end(JSON.stringify({ url }));
        } catch {
          res.statusCode = 502;
          res.end('Failed to resolve audio URL');
        }
      });
    },
  }],
  resolve: {
    alias: {
      '@': resolve(__dirname, './src'),
    },
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      '/zq-api': {
        target: 'https://api.qz.shiqianjiang.cn',
        changeOrigin: true,
        rewrite: path => path.replace(/^\/zq-api/, '/music/url'),
        timeout: 20000,
        proxyTimeout: 20000,
      },
      '/cihedai-api': {
        target: 'https://tang.api.s01s.cn',
        changeOrigin: true,
        rewrite: path => path.replace(/^\/cihedai-api/, '/music_open_api.php'),
        timeout: 30000,
        proxyTimeout: 30000,
      },
      '/changqing': {
        target: 'http://175.27.166.236',
        changeOrigin: true,
        rewrite: path => path.replace(/^\/changqing/, ''),
        timeout: 60000,
        proxyTimeout: 60000,
      },
      '/api/music': {
        target: 'http://103.79.184.97',
        changeOrigin: true,
        timeout: 60000,
        proxyTimeout: 60000,
      },
      '/zddyr': {
        target: 'https://yy.zddyr.top',
        changeOrigin: true,
        rewrite: path => path.replace(/^\/zddyr/, ''),
        timeout: 60000,
        proxyTimeout: 60000,
      },
      '/api': {
        target: 'https://c.y.qq.com',
        changeOrigin: true,
        rewrite: path => path.replace(/^\/api/, ''),
        headers: {
          Referer: 'https://y.qq.com/',
          Host: 'c.y.qq.com',
        },
      },
      '/musicu': {
        target: 'https://u.y.qq.com',
        changeOrigin: true,
        rewrite: path => path.replace(/^\/musicu/, '/cgi-bin/musicu.fcg'),
      },
      '/qqapi': {
        target: 'https://u.y.qq.com',
        changeOrigin: true,
        rewrite: path => path.replace(/^\/qqapi/, ''),
      },
      '/haitang': {
        target: 'https://musicapi.haitangw.net',
        changeOrigin: true,
        rewrite: path => path.replace(/^\/haitang/, ''),
        headers: {
          Referer: 'https://musicapi.haitangw.net',
          Host: 'musicapi.haitangw.net',
        },
      },
      '/qqmusic': {
        target: 'https://u6.y.qq.com',
        changeOrigin: true,
        rewrite: path => path.replace(/^\/qqmusic/, ''),
      },
      '/qzone': {
        target: 'http://i.y.qq.com',
        changeOrigin: true,
        rewrite: path => path.replace(/^\/qzone/, ''),
        headers: {
          Referer: 'http://i.y.qq.com/',
          Host: 'i.y.qq.com',
        },
      },
      '/luoxue': {
        target: 'https://lxmusicapi.onrender.com',
        changeOrigin: true,
        rewrite: path => path.replace(/^\/luoxue/, ''),
        headers: {
          Referer: 'https://lxmusicapi.onrender.com',
          Host: 'lxmusicapi.onrender.com',
        },
      },
    },
  },
  build: {
    assetsInclude: ['**/*.json'],
  },
});
