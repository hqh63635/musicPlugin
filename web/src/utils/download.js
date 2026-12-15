import api from '@/services/api';

// content-type → 扩展名
const EXT_BY_TYPE = {
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/flac': 'flac',
  'audio/x-flac': 'flac',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'm4a',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
};

const sanitize = value =>
  String(value || '')
    .replace(/[\\/:*?"<>|\r\n\t]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);

const guessExt = url => {
  const match = /\.(mp3|flac|m4a|aac|ogg|wav)(?:[?#]|$)/i.exec(url || '');
  return match ? match[1].toLowerCase() : 'mp3';
};

// 用 XHR 拿 blob，顺便回报下载进度
const fetchBlob = (url, onProgress, headers) =>
  new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', url, true);
    xhr.responseType = 'blob';
    xhr.timeout = 180000;
    if (headers) Object.entries(headers).forEach(([k, v]) => xhr.setRequestHeader(k, v));
    xhr.onprogress = event => {
      if (!onProgress) return;
      if (event.lengthComputable) {
        onProgress(Math.min(99, Math.round((event.loaded / event.total) * 100)));
      } else {
        onProgress(0);
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300 && xhr.response?.size > 0) {
        resolve(xhr.response);
      } else {
        reject(new Error(`下载失败（HTTP ${xhr.status}）`));
      }
    };
    xhr.onerror = () => reject(new Error('下载失败：网络错误或被跨域限制'));
    xhr.ontimeout = () => reject(new Error('下载超时，请重试'));
    xhr.send();
  });

const saveBlob = (blob, filename) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // 给浏览器一点时间开始保存再释放
  setTimeout(() => URL.revokeObjectURL(url), 10000);
};

/**
 * 取音频二进制：直连失败（多为 CDN 不允许跨域）时走同源 /dl-proxy 兜底
 */
const downloadBlob = async (url, onProgress) => {
  let error = null;
  try {
    return await fetchBlob(url, onProgress);
  } catch (e) {
    error = e;
  }
  try {
    return await fetchBlob('/dl-proxy', onProgress, { 'X-Target': url });
  } catch (proxyError) {
    throw error || proxyError;
  }
};

/**
 * 下载单曲到本地
 * @param {Object} song 歌曲对象
 * @param {Object} options { quality, sources, onProgress }
 *   sources：按顺序尝试的音源（'zq' | 'changqing' | 'cihedai' | 'hyw' 等），空字符串表示插件默认音源
 */
export async function downloadSong(song, { quality = 'standard', sources = [], onProgress } = {}) {
  if (!song) throw new Error('歌曲信息为空');

  // 已经有可用地址时优先直接下，省一次接口请求
  if (/^https?:\/\//.test(song.url || '') && !/\.(?:mgg|mgg\d*|qmc\w*|mflac\w*)(?:[?#]|$)/i.test(song.url)) {
    try {
      const blob = await downloadBlob(song.url, onProgress);
      const ext = EXT_BY_TYPE[(blob.type || '').split(';')[0]] || guessExt(song.url);
      saveBlob(blob, `${sanitize(song.title) || '未知歌曲'} - ${sanitize(song.artist) || '未知歌手'}.${ext}`);
      return { size: blob.size, fromCache: true };
    } catch (error) {
      console.warn('缓存地址下载失败，改用接口重新取地址:', error?.message);
    }
  }

  // QQ 原生直链最容易通过跨域校验，优先尝试
  const tryList = [...new Set(['zq', ...sources.filter(Boolean), 'changqing', 'cihedai'])];
  let lastError = null;
  for (const source of tryList) {
    try {
      const result = await api.getMediaSource({ ...song, url: '' }, quality, source, true, false);
      const url = result?.url;
      if (!url || !/^https?:\/\//.test(url)) throw new Error('未获取到音频地址');
      if (/\.(?:mgg|mgg\d*|qmc\w*|mflac\w*)(?:[?#]|$)/i.test(url)) throw new Error('获取到的是加密格式，无法下载');
      const blob = await downloadBlob(url, onProgress);
      const ext = EXT_BY_TYPE[(blob.type || '').split(';')[0]] || guessExt(url);
      saveBlob(blob, `${sanitize(song.title) || '未知歌曲'} - ${sanitize(song.artist) || '未知歌手'}.${ext}`);
      return { size: blob.size, source };
    } catch (error) {
      lastError = error;
      console.warn(`音源 ${source} 下载失败:`, error?.message);
    }
  }
  throw lastError || new Error('下载失败，请稍后重试');
}

export default { downloadSong };