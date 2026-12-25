import { Capacitor } from '@capacitor/core';

export const isNativeApp = Capacitor.isNativePlatform();

const requestRules = [
  {
    proxyPrefix: '/musicu',
    upstreamOrigins: ['https://u.y.qq.com/cgi-bin/musicu.fcg'],
    nativeTarget: 'https://u.y.qq.com/cgi-bin/musicu.fcg',
    headers: {
      Referer: 'https://y.qq.com/',
      'X-Requested-With': 'XMLHttpRequest',
    },
  },
  {
    proxyPrefix: '/qqapi',
    upstreamOrigins: ['https://u.y.qq.com'],
    nativeTarget: 'https://u.y.qq.com',
    headers: {
      Referer: 'https://y.qq.com/',
      'X-Requested-With': 'XMLHttpRequest',
    },
  },
  {
    proxyPrefix: '/api',
    upstreamOrigins: ['https://c.y.qq.com', 'http://c.y.qq.com'],
    nativeTarget: 'https://c.y.qq.com',
    headers: {
      Referer: 'https://y.qq.com/',
      'X-Requested-With': 'XMLHttpRequest',
    },
  },
  {
    proxyPrefix: '/qqmusic',
    upstreamOrigins: ['https://u6.y.qq.com'],
    nativeTarget: 'https://u6.y.qq.com',
    headers: {
      Referer: 'https://y.qq.com/',
      'X-Requested-With': 'XMLHttpRequest',
    },
  },
  {
    proxyPrefix: '/qzone',
    upstreamOrigins: ['https://i.y.qq.com', 'http://i.y.qq.com'],
    nativeTarget: 'https://i.y.qq.com',
    headers: {
      Referer: 'https://i.y.qq.com/',
      'X-Requested-With': 'XMLHttpRequest',
    },
  },
  {
    proxyPrefix: '/haitang',
    upstreamOrigins: ['https://musicapi.haitangw.net', 'http://musicapi.haitangw.net'],
    nativeTarget: 'https://musicapi.haitangw.net',
    headers: {
      Referer: 'https://musicapi.haitangw.net/',
    },
  },
  // Meting 公共实例（主）：大陆 deno 部署，http 会 301，upstream 必须写 https
  {
    proxyPrefix: '/meting',
    upstreamOrigins: ['https://meting.noome.cn'],
    nativeTarget: 'https://meting.noome.cn',
    headers: {
      Referer: 'https://meting.noome.cn/',
    },
  },
  // Meting 公共实例（备）：大陆 node 部署，支持 netease/tencent 的 search、lrc、pic
  {
    proxyPrefix: '/meting2',
    upstreamOrigins: ['https://meting.api.redcha.cn'],
    nativeTarget: 'https://meting.api.redcha.cn',
    headers: {
      Referer: 'https://meting.api.redcha.cn/',
    },
  },
  // 安妮 QQ 源的海棠网关：签名按上游真实路径计算，前缀要原样换成 /v1
  {
    proxyPrefix: '/haitang-gw',
    upstreamOrigins: ['https://musicserver.haitangw.cc/v1'],
    nativeTarget: 'https://musicserver.haitangw.cc/v1',
  },
];

const isProxyRequest = (url, proxyPrefix) =>
  url === proxyPrefix || url.startsWith(`${proxyPrefix}/`) || url.startsWith(`${proxyPrefix}?`);

const normalizeHeaders = headers => {
  if (!headers) {
    return {};
  }

  if (headers instanceof Headers) {
    return Object.fromEntries(headers.entries());
  }

  if (Array.isArray(headers)) {
    return Object.fromEntries(headers);
  }

  return { ...headers };
};

const findRuleByProxyUrl = url => requestRules.find(rule => isProxyRequest(url, rule.proxyPrefix));

const findRuleByUpstreamUrl = url =>
  requestRules.find(rule => rule.upstreamOrigins.some(origin => url.startsWith(origin)));

export function normalizeRequest(url, headers) {
  if (typeof url !== 'string') {
    return { url, headers: normalizeHeaders(headers) };
  }

  const normalizedHeaders = normalizeHeaders(headers);

  if (isNativeApp) {
    const proxyRule = findRuleByProxyUrl(url);

    if (proxyRule) {
      return {
        url: `${proxyRule.nativeTarget}${url.slice(proxyRule.proxyPrefix.length)}`,
        headers: {
          ...proxyRule.headers,
          ...normalizedHeaders,
        },
      };
    }

    const upstreamRule = findRuleByUpstreamUrl(url);

    if (upstreamRule) {
      const matchedOrigin = upstreamRule.upstreamOrigins.find(origin => url.startsWith(origin));

      return {
        url: `${upstreamRule.nativeTarget}${url.slice(matchedOrigin.length)}`,
        headers: {
          ...upstreamRule.headers,
          ...normalizedHeaders,
        },
      };
    }

    return { url, headers: normalizedHeaders };
  }

  const upstreamRule = findRuleByUpstreamUrl(url);

  if (upstreamRule) {
    const matchedOrigin = upstreamRule.upstreamOrigins.find(origin => url.startsWith(origin));

    return {
      url: `${upstreamRule.proxyPrefix}${url.slice(matchedOrigin.length)}`,
      headers: normalizedHeaders,
    };
  }

  return { url, headers: normalizedHeaders };
}

export function normalizeFetchArgs(url, init = {}) {
  const { url: normalizedUrl, headers } = normalizeRequest(url, init.headers);

  return [
    normalizedUrl,
    {
      ...init,
      headers,
    },
  ];
}
