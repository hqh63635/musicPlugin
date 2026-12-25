// 网易云兜底音源（Meting 公共实例）
//
// 背景：QQ 方向的取址必须靠第三方带 cookie 换 vkey，公共实例随时会挂。
// 这里不碰 QQ，改成"拿歌名 + 歌手去网易云找同款"，只要网易云有这首就还能响。
// 搜索和取址都走站内代理：/meting（主，大陆 deno）、/meting2（备，大陆 node）。
const ENDPOINTS = ['/meting', '/meting2'];

// Meting 对收费/版权曲会返回 music.163.com/song/media/outer/url 这种假地址，
// 跟随后是 404 HTML。真实可播的地址一定落在 *.music.126.net 上。
const REAL_HOST = /^https?:\/\/[^/?#]+\.music\.126\.net\//i;

// 括号里的这些词说明是另一个版本（翻唱 / 现场 / 降速 / 伴奏…），不是用户点的那首
const VERSION_HINT =
  /live|demo|伴奏|纯音乐|instrumental|karaoke|remix|cover|翻唱|原唱|dj|降速|加速|慢速|倍速|\d\.\d+x|铃声|片段|剪辑|纯享|治愈|童声|女声|男声|合唱|版/i;

const stripBrackets = value => String(value || '').replace(/[（(【\[][^)）】\]]*[)）】\]]/g, '');

const bracketContent = value =>
  (String(value || '').match(/[（(【\[][^)）】\]]*[)）】\]]/g) || []).join('|');

// 归一化：小写、去括号补充说明、去标点空格，方便比对
const normalize = value =>
  stripBrackets(value)
    .toLowerCase()
    .replace(/[\s\-_·・,，.。:：;；'"“”‘’/\\&+!！?？]/g, '');

const splitArtists = value =>
  String(value || '')
    .split(/[,，/&、;；]/)
    .map(normalize)
    .filter(Boolean);

// Meting 搜索结果把 id 只塞在 url 参数里（id 字段是空的），得自己抠出来
const parseId = item => {
  const direct = String(item?.id || '').trim();
  if (/^\d+$/.test(direct)) return direct;
  const match = /[?&]id=(\d+)/.exec(String(item?.url || ''));
  return match ? match[1] : '';
};

async function requestJson(path) {
  const response = await fetch(path, { signal: AbortSignal.timeout(9000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  if (!(response.headers.get('content-type') || '').includes('json')) {
    throw new Error('未返回 JSON，请检查站点的 /meting 代理配置');
  }
  return response.json();
}

// 主站挂了自动换备站；return 空壳地址这类偶发问题靠 retry 再试一轮
async function withFallback(build, label, retry = 0) {
  let lastError = null;
  for (let round = 0; round <= retry; round++) {
    if (round) await new Promise(resolve => setTimeout(resolve, 400));
    for (const endpoint of ENDPOINTS) {
      try {
        return await build(endpoint);
      } catch (error) {
        lastError = error;
        console.warn(`网易云${label}失败（${endpoint}）:`, error?.message);
      }
    }
  }
  throw lastError || new Error(`网易云${label}失败`);
}

const searchNetease = query =>
  withFallback(async endpoint => {
    const params = new URLSearchParams({ server: 'netease', type: 'search', id: query });
    const list = await requestJson(`${endpoint}/api?${params}`);
    if (!Array.isArray(list)) throw new Error('搜索结果结构异常');
    return list;
  }, '搜索');

const resolveNetease = id =>
  withFallback(async endpoint => {
    const data = await requestJson(`${endpoint}-url?server=netease&id=${id}`);
    const url = String(data?.url || '').trim();
    if (!REAL_HOST.test(url)) throw new Error('返回的不是网易云真实音频地址');
    return url;
  }, '取址', 1);

// 用 HEAD 探一下，避免"接口说成功、点开是 404 网页"。
// HEAD 是简单请求，不触发 CORS 预检；网易云的 Access-Control-Allow-Headers 里没有 Range，
// 所以这里不能带 Range 头发 GET。
async function playable(url) {
  try {
    const response = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(8000) });
    if (!response.ok) return false;
    const type = response.headers.get('content-type') || '';
    const length = Number(response.headers.get('content-length') || 0);
    // 几百字节的"音频"基本都是错误页
    if (length && length < 20 * 1024) return false;
    return !type || type.includes('audio') || type.includes('octet-stream');
  } catch {
    // 探针自己失败（跨域限制、网络抖动）时不否决地址，交给播放器做最终判断
    return true;
  }
}

// 打分排序：同名同歌手优先，Live/demo/翻唱往后放
function rankByMatch(list, title, artist) {
  const target = normalize(title);
  const artists = splitArtists(artist);
  return list
    .map(item => {
      const itemTitle = normalize(item.title);
      const itemAuthor = normalize(item.author);
      let score;
      if (itemTitle === target) {
        // 标题去括号后一致，还要看括号里是不是"另一个版本"
        const hint = bracketContent(item.title);
        if (!hint) score = 100;
        else if (VERSION_HINT.test(hint)) score = 45;
        else score = 70;
      } else if (itemTitle.includes(target) || target.includes(itemTitle)) {
        score = 30;
      } else {
        score = -60;
      }
      if (artists.some(name => itemAuthor.includes(name))) score += 40;
      return { item, score };
    })
    .filter(entry => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .map(entry => entry.item);
}

export async function getMediaSource(musicItem) {
  const title = musicItem?.title || musicItem?.name || '';
  const artist = musicItem?.artist || musicItem?.singer || '';
  if (!title) throw new Error('网易云兜底缺少歌名');

  const firstArtist = String(artist).split(/[,，/&、;；]/)[0].trim();
  // 先用"歌名 + 主歌手"精确搜，搜不到再退回纯歌名
  const queries = [...new Set([`${title} ${firstArtist}`.trim(), String(title).trim()])].filter(Boolean);

  for (const query of queries) {
    let list = [];
    try {
      list = await searchNetease(query);
    } catch (error) {
      console.warn('网易云搜索失败，换下一个关键词:', error?.message);
      continue;
    }
    const candidates = rankByMatch(list, title, artist).slice(0, 3);
    for (const item of candidates) {
      const id = parseId(item);
      if (!id) continue;
      try {
        const url = await resolveNetease(id);
        if (!(await playable(url))) continue;
        return { url, headers: {} };
      } catch (error) {
        console.warn(`网易云候选 ${id} 不可播:`, error?.message);
      }
    }
  }
  throw new Error('网易云没有找到可播放的同款歌曲');
}

export default { getMediaSource };