// Playback API used by zq_tx_v3-fix1.js; search stays with the existing QQ plugin.
const qualityLevels = {
  low: '128k',
  standard: '320k',
  high: '320k',
  exhigh: 'flac',
  super: 'hires',
};

export async function getMediaSource(song, quality = 'standard') {
  if (!song.songmid) throw new Error('ZQ QQ 缺少歌曲 songmid');
  const params = new URLSearchParams({
    source: 'tx',
    songId: song.songmid,
    quality: qualityLevels[quality] || qualityLevels.standard,
    key: 'testkey',
  });
  const response = await fetch(`/zq-api?${params}`, {
    // 上游 2026-12 起持续 500，超时压短，让它快点让位给兜底源
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`ZQ QQ 请求失败 (${response.status})`);
  if (!(response.headers.get('content-type') || '').includes('application/json')) {
    throw new Error('ZQ QQ 代理未配置，请检查站点的 /zq-api 配置');
  }
  const data = await response.json();
  if (data.success === false || !/^https?:\/\/\S+$/i.test(data.url || '')) {
    throw new Error(data.message || 'ZQ QQ 未返回播放地址');
  }
  // QQ CDN supports HTTPS, avoiding mixed content on deployed HTTPS sites.
  return { url: data.url.replace(/^http:\/\//i, 'https://') };
}

export default { getMediaSource };
