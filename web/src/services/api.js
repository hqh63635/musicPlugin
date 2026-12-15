// 音乐API服务
// 导入插件包装器
import plugin from '../utils/plugin-wrapper.js';
import changqing from './changqing.js';
import cihedai from './cihedai.js';
import zq from './zq.js';
import { getAllSheets, sameSong, updateSongUrl } from '../composables/useMusicSheetsDB.js';

export async function getMediaSource(song, quality = 'standard', apiSource = 'plugin', force = false, persist = true, cacheOnly = false) {
  const matches = item => item?.url;
  if (!force) {
    if (matches(song)) return { url: song.url };
    try {
      const sheets = await getAllSheets();
      const cached = sheets.flatMap(sheet => sheet.musicList || []).find(item => sameSong(item, song) && matches(item));
      if (cached) {
        Object.assign(song, { url: cached.url, urlSource: cached.urlSource, urlQuality: cached.urlQuality });
        return { url: cached.url };
      }
    } catch (error) { console.warn('读取播放缓存失败:', error); }
  }
  if (cacheOnly) return null;
  const result = await requestMediaSource(song, quality, apiSource);
  if (persist && result?.url && /^https?:\/\//.test(result.url)) {
    const cache = { url: result.url, urlSource: apiSource, urlQuality: quality };
    Object.assign(song, cache);
    try { await updateSongUrl(song, cache); }
    catch (error) { console.warn('保存播放缓存失败:', error); }
  }
  return result;
}

// ============ 搜索侧缓存 / 并发合并 / 退避重试 ============
// QQ 搜索接口带软限流：超阈值时不报错、只把 list 返回空数组。
// 所以"空结果"不能当成"没结果"，必须重试；同时用缓存把重复请求吃掉。
const SEARCH_CACHE_TTL = 5 * 60 * 1000;
const searchCache = new Map();
const searchInflight = new Map();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const readCache = (key, ttl = SEARCH_CACHE_TTL) => {
  const hit = searchCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.time > ttl) {
    searchCache.delete(key);
    return null;
  }
  return hit.value;
};

const writeCache = (key, value) => {
  searchCache.set(key, { time: Date.now(), value });
  if (searchCache.size > 200) {
    const oldest = [...searchCache.entries()].sort((a, b) => a[1].time - b[1].time)[0];
    if (oldest) searchCache.delete(oldest[0]);
  }
  return value;
};

// 同一个 key 的并发请求合并成一次，避免一进页面就打满配额
const dedupe = async (key, task) => {
  if (searchInflight.has(key)) return searchInflight.get(key);
  const running = task();
  searchInflight.set(key, running);
  try {
    return await running;
  } finally {
    searchInflight.delete(key);
  }
};

/**
 * 搜索音乐相关内容
 * @param {string} keyword - 搜索关键词
 * @param {number} page - 页码
 * @param {string} type - 搜索类型：music(歌曲), album(专辑), artist(艺术家), sheet(歌单), lyric(歌词)
 * @param {Object} options - force: 跳过缓存
 * @returns {Promise<Object>} 搜索结果
 */
export async function search(keyword, page = 1, type = 'music', options = {}) {
  if (!keyword || typeof keyword !== 'string') {
    throw new Error('搜索关键词不能为空');
  }
  const normalized = keyword.trim();
  const key = `search:${type}:${page}:${normalized}`;

  if (!options.force) {
    const cached = readCache(key);
    if (cached) return cached;
  }

  return dedupe(key, async () => {
    // 限流冷却实测在 20 秒左右，重试间隔要能覆盖它
    const delays = [0, 2500, 6000];
    let lastError = null;

    for (let attempt = 0; attempt < delays.length; attempt++) {
      if (delays[attempt]) await sleep(delays[attempt]);
      try {
        const result = await plugin.search(normalized, page, type);
        const data = Array.isArray(result?.data) ? result.data : [];
        // 结构异常说明插件内部报错被吞了，重试
        if (!result || !Array.isArray(result.data)) {
          lastError = new Error('搜索接口返回结构异常');
          continue;
        }
        // 第一页空结果大概率是限流，给一次重试机会
        if (!data.length && page === 1 && attempt < delays.length - 1) {
          lastError = new Error('搜索返回空结果，可能被限流');
          continue;
        }
        return writeCache(key, {
          total: typeof result.total === 'number' ? result.total : data.length,
          data,
          isEnd: !!result.isEnd,
        });
      } catch (error) {
        lastError = error;
        console.warn(`搜索第 ${attempt + 1} 次失败:`, error?.message);
      }
    }
    throw lastError || new Error('搜索接口暂无响应，请稍后重试');
  });
}

/**
 * 获取媒体源（播放链接）
 * @param {Object} song - 歌曲对象，包含id和songmid
 * @param {string} quality - 音质
 * @returns {Promise<Object>} 媒体源信息
 */
async function requestMediaSource(song, quality = 'standard', apiSource = 'plugin') {
  try {
    if (!song || typeof song !== 'object') {
      console.error('获取媒体源失败: 歌曲对象必须是有效的对象');
      return null;
    }

    // 验证音质参数，确保是有效的字符串
    if (typeof quality !== 'string' || quality.trim() === '') {
      quality = 'standard';
      console.warn('音质参数无效，使用默认值: standard');
    } else {
      quality = quality.trim();
    }

    // Handle property name differences (songId vs id, songmid vs songMid/singerMid)
    const songId = song.songId || song.id;
    const songmid = song.songmid || song.songMid || song.singerMid;

    // 更严格的参数验证：确保songId和songmid是有效的非空值
    if (
      songId === undefined ||
      songId === null ||
      (typeof songId === 'string' && songId.trim() === '') ||
      songmid === undefined ||
      songmid === null ||
      (typeof songmid === 'string' && songmid.trim() === '')
    ) {
      console.error('获取媒体源失败: 歌曲对象缺少必要的ID属性');
      console.error('可用属性:', Object.keys(song));
      console.error('songId:', songId, 'songmid:', songmid);
      return null;
    }

    // 将songId和songmid转换为字符串，确保格式一致
    const normalizedSong = {
      ...song,
      id: String(songId).trim(),
      songmid: String(songmid).trim(),
    };
    const normalizedQuality = quality.toLowerCase();

    console.log('获取媒体源参数:', { song: normalizedSong, quality: normalizedQuality, apiSource });

    // 根据API源选择调用方式
    if (apiSource === 'changqing') {
      return changqing.getMediaSource(normalizedSong, normalizedQuality);
    }
    if (apiSource === 'cihedai') return cihedai.getMediaSource(normalizedSong, normalizedQuality);
    if (apiSource === 'zq') return zq.getMediaSource(normalizedSong, normalizedQuality);

    if (apiSource === 'luoxue') {
      try {
        console.log('使用luoxue API获取媒体源');
        const result = await luoxue.getMediaSource(normalizedSong, normalizedQuality);
        console.log('luoxue.getMediaSource返回结果:', result);

        if (!result || !result.url) {
          throw new Error('NOT RETRY');
        }

        return {
          url: result.url,
          headers: result.headers || {},
          userAgent: result.headers?.['user-agent'] || '',
        };
      } catch (luoxueError) {
        console.error('调用luoxue.getMediaSource时发生错误:', luoxueError);
        console.log('luoxue API失败，尝试回退到plugin API');
        // 回退到plugin API
      }
    }

    if (apiSource === 'hyw') {
      try {
        console.log('使用 HYWmusic API 获取媒体源');
        const result = await hyw.getMediaSource(normalizedSong, normalizedQuality);
        if (!result?.url) throw new Error('NOT RETRY');
        return {
          url: result.url,
          headers: result.headers || {},
          userAgent: result.headers?.['user-agent'] || '',
        };
      } catch (hywError) {
        console.error('调用 HYWmusic API 时发生错误:', hywError);
        console.log('HYWmusic API 失败，尝试回退到 plugin API');
      }
    }

    if (apiSource === 'zddyr') {
      try {
        console.log('使用 ZDDYR API 获取媒体源');
        const result = await zddyr.getMediaSource(normalizedSong, normalizedQuality);
        if (!result || !result.url) throw new Error('NOT RETRY');
        return {
          url: result.url,
          headers: result.headers || {},
          userAgent: result.headers?.['user-agent'] || '',
        };
      } catch (zddyrError) {
        console.error('调用 ZDDYR API 时发生错误:', zddyrError);
        console.log('ZDDYR API 失败，尝试回退到 plugin API');
      }
    }

    // 使用plugin API（默认或回退方案）
    console.log('使用plugin API获取媒体源');

    // 验证plugin实例和getMediaSource方法的有效性
    if (!plugin || typeof plugin !== 'object') {
      console.error('获取媒体源失败: plugin实例无效');
      // 尝试返回原始URL作为后备
      if (song.url || song.qualities?.[normalizedQuality]?.url) {
        return {
          url: song.url || song.qualities?.[normalizedQuality]?.url,
          headers: {},
          userAgent: '',
        };
      }
      return null;
    }

    if (typeof plugin.getMediaSource !== 'function') {
      console.error('获取媒体源失败: plugin.getMediaSource不是有效的函数');
      console.error(
        'plugin的可用方法:',
        Object.keys(plugin).filter(key => typeof plugin[key] === 'function')
      );
      // 尝试返回原始URL作为后备
      if (song.url || song.qualities?.[normalizedQuality]?.url) {
        return {
          url: song.url || song.qualities?.[normalizedQuality]?.url,
          headers: {},
          userAgent: '',
        };
      }
      return null;
    }

    try {
      // 根据TypeScript参考，应该传递整个歌曲对象和音质字符串
      const result = await plugin.getMediaSource(normalizedSong, normalizedQuality);
      console.log('plugin.getMediaSource返回结果:', result);

      if (!result || !result.url) {
        throw new Error('NOT RETRY');
      }

      // 格式化返回结果以匹配预期格式
      return {
        url: result.url,
        headers: result.headers || {},
        userAgent: result.headers?.['user-agent'] || '',
      };
    } catch (pluginError) {
      console.error('调用plugin.getMediaSource时发生错误:', pluginError);
      return null;
    }
  } catch (error) {
    console.error('获取媒体源失败:', error);
    return null;
  }
}

/**
 * 获取歌词
 * @param {Object} song - 歌曲对象，包含id和songmid
 * @returns {Promise<Object>} 歌词信息
 */
export async function getLyric(song) {
  try {
    if (!song || typeof song !== 'object') {
      console.error('获取歌词失败: 歌曲对象必须是有效的对象');
      return null;
    }

    // Handle property name differences and normalize properties
    const normalizedSong = {
      ...song,
      // 确保id和songmid属性存在且有效
      id: song.songId || song.id,
      songmid: song.songmid || song.songMid || song.singerMid,
    };

    // 更严格的参数验证：确保id和songmid是有效的非空值
    if (
      normalizedSong.id === undefined ||
      normalizedSong.id === null ||
      (typeof normalizedSong.id === 'string' && normalizedSong.id.trim() === '') ||
      normalizedSong.songmid === undefined ||
      normalizedSong.songmid === null ||
      (typeof normalizedSong.songmid === 'string' && normalizedSong.songmid.trim() === '')
    ) {
      console.error('获取歌词失败: 歌曲对象缺少必要的ID属性');
      console.error('可用属性:', Object.keys(song));
      console.error('id:', normalizedSong.id, 'songmid:', normalizedSong.songmid);
      return null;
    }

    // 将id和songmid转换为字符串，确保格式一致
    normalizedSong.id = String(normalizedSong.id).trim();
    normalizedSong.songmid = String(normalizedSong.songmid).trim();

    // 新增songmid有效性校验
    if (!normalizedSong.songmid) {
      console.error('获取歌词失败: songmid不能为空');
      return { lyric: '', translation: '' };
    }

    console.log('获取歌词参数:', { song: normalizedSong });

    // 验证plugin实例和getLyric方法的有效性
    if (!plugin || typeof plugin !== 'object') {
      console.error('获取歌词失败: plugin实例无效');
      return null;
    }

    if (typeof plugin.getLyric !== 'function') {
      console.error('获取歌词失败: plugin.getLyric不是有效的函数');
      console.error(
        'plugin的可用方法:',
        Object.keys(plugin).filter(key => typeof plugin[key] === 'function')
      );
      return null;
    }

    // 根据getMediaSource的模式，传递整个歌曲对象
    try {
      const result = await plugin.getLyric(normalizedSong);
      console.log('plugin.getLyric返回结果:', result);

      // 验证返回结果的格式是否正确
      if (typeof result === 'string') {
        // 处理字符串格式的歌词（兼容example.js的返回格式）
        return { lyric: result, translation: '' };
      } else if (result && typeof result === 'object') {
        // 映射rawLrc到lyric并验证
        const lyric = typeof result.rawLrc === 'string' ? result.rawLrc : '';
        return { lyric, translation: result.translation || '' };
      }

      console.warn('plugin.getLyric返回的结果不是有效的对象或字符串:', result);
      return { lyric: '', translation: '' };
      return null;
    } catch (pluginError) {
      console.error('调用plugin.getLyric时发生错误:', pluginError);

      // 详细记录错误信息，帮助调试
      console.error('错误堆栈:', pluginError.stack);

      // 返回空歌词对象避免下游错误
      return { lyric: '', translation: '' };
      return null;
    }
  } catch (error) {
    console.error('获取歌词失败:', error);
    return null;
  }
}

/**
 * 获取专辑信息
 * @param {Object} album - 专辑对象，包含albumid和albummid
 * @returns {Promise<Object>} 专辑信息
 */
export async function getAlbumInfo(album) {
  try {
    if (!album || typeof album !== 'object') {
      console.error('获取专辑信息失败: 专辑对象必须是有效的对象');
      return null;
    }

    // Handle property name differences and normalize properties
    const normalizedAlbum = {
      ...album,
      // 确保albumid和albummid属性存在且有效
      albumid: album.albumId || album.albumid,
      albummid: album.albumMid || album.albummid,
    };

    // 更严格的参数验证：确保albumid和albummid是有效的非空值
    if (
      normalizedAlbum.albumid === undefined ||
      normalizedAlbum.albumid === null ||
      (typeof normalizedAlbum.albumid === 'string' && normalizedAlbum.albumid.trim() === '') ||
      normalizedAlbum.albummid === undefined ||
      normalizedAlbum.albummid === null ||
      (typeof normalizedAlbum.albummid === 'string' && normalizedAlbum.albummid.trim() === '')
    ) {
      console.error('获取专辑信息失败: 专辑对象缺少必要的ID属性');
      console.error('可用属性:', Object.keys(album));
      console.error('albumid:', normalizedAlbum.albumid, 'albummid:', normalizedAlbum.albummid);
      return null;
    }

    // 将albumid和albummid转换为字符串，确保格式一致
    normalizedAlbum.albumid = String(normalizedAlbum.albumid).trim();
    normalizedAlbum.albummid = String(normalizedAlbum.albummid).trim();

    console.log('获取专辑信息参数:', { album: normalizedAlbum });

    // 验证plugin实例和getAlbumInfo方法的有效性
    if (!plugin || typeof plugin !== 'object') {
      console.error('获取专辑信息失败: plugin实例无效');
      return null;
    }

    if (typeof plugin.getAlbumInfo !== 'function') {
      console.error('获取专辑信息失败: plugin.getAlbumInfo不是有效的函数');
      console.error(
        'plugin的可用方法:',
        Object.keys(plugin).filter(key => typeof plugin[key] === 'function')
      );
      return null;
    }

    // 根据getMediaSource的模式，传递整个专辑对象
    try {
      const result = await plugin.getAlbumInfo(normalizedAlbum);
      console.log('plugin.getAlbumInfo返回结果:', result);
      return result;
    } catch (pluginError) {
      console.error('调用plugin.getAlbumInfo时发生错误:', pluginError);
      return null;
    }
  } catch (error) {
    console.error('获取专辑信息失败:', error);
    return null;
  }
}

/**
 * 获取排行榜列表
 * @returns {Promise<Array>} 排行榜列表
 */
export async function getTopLists() {
  try {
    return await plugin.getTopLists();
  } catch (error) {
    console.error('获取排行榜失败:', error);
    return [];
  }
}

/**
 * 获取排行榜详情
 * @param {Object} topList - 排行榜对象，包含id
 * @returns {Promise<Object>} 排行榜详情
 */
export async function getTopListDetail(topList) {
  try {
    if (!topList || !topList.id) {
      console.error('获取排行榜详情失败: 排行榜对象无效或缺少id属性');
      return null;
    }
    return await plugin.getTopListDetail(topList);
  } catch (error) {
    console.error('获取排行榜详情失败:', error);
    return null;
  }
}

/**
 * 获取艺术家作品
 * @param {Object} artist - 艺术家对象
 * @param {number} page - 页码
 * @param {string} type - 作品类型：music(歌曲), album(专辑)
 * @returns {Promise<Object>} 艺术家作品
 */
export async function getArtistWorks(artist, page = 1, type = 'music') {
  if (!artist) {
    console.error('获取艺术家作品失败: 艺术家对象不能为空');
    return { isEnd: true, data: [] };
  }

  // 插件内部直接取 data.xxx，被限流时会抛异常，这里做几次重试
  const delays = [0, 2000, 5000];
  let lastError = null;
  for (let i = 0; i < delays.length; i++) {
    if (delays[i]) await sleep(delays[i]);
    try {
      const result = await plugin.getArtistWorks(artist, page, type);
      if (result && Array.isArray(result.data)) return result;
      lastError = new Error('歌手作品返回结构异常');
    } catch (error) {
      lastError = error;
    }
  }

  console.error('获取艺术家作品失败:', lastError);
  throw lastError || new Error('获取艺术家作品失败');
}

/**
 * 导入歌单
 * @param {string} url - 歌单链接或ID
 * @returns {Promise<Array>} 歌单歌曲列表
 */
export async function importMusicSheet(url) {
  try {
    if (!url || typeof url !== 'string') {
      console.error('导入歌单失败: 歌单链接或ID不能为空且必须是字符串');
      return [];
    }
    return await plugin.importMusicSheet(url);
  } catch (error) {
    console.error('导入歌单失败:', error);
    return [];
  }
}

/**
 * 获取歌单详情
 * @param {string} platform - 平台名称
 * @param {string} id - 歌单ID
 * @param {number} page - 页码
 * @returns {Promise<Object>} 歌单详情和歌曲列表
 */
export async function getMusicSheetInfo(platform, id, page = 1) {
  try {
    if (!platform || !id) {
      console.error('获取歌单详情失败: 平台和ID不能为空');
      return { sheetItem: null, musicList: [], isEnd: true };
    }
    return await plugin.getMusicSheetInfo({ platform, id }, page);
  } catch (error) {
    console.error('获取歌单详情失败:', error);
    return { sheetItem: null, musicList: [], isEnd: true };
  }
}

/**
 * 获取推荐歌单标签
 * @returns {Promise<Object>} 推荐歌单标签
 */
export async function getRecommendSheetTags() {
  try {
    return await plugin.getRecommendSheetTags();
  } catch (error) {
    console.error('获取推荐歌单标签失败:', error);
    return { pinned: [], data: [] };
  }
}

/**
 * 根据标签获取推荐歌单
 * @param {Object} tag - 标签对象
 * @param {number} page - 页码
 * @returns {Promise<Object>} 推荐歌单
 */
export async function getRecommendSheetsByTag(tag, page = 1) {
  try {
    if (!tag) {
      console.error('获取推荐歌单失败: 标签对象不能为空');
      return { isEnd: true, data: [] };
    }
    return await plugin.getRecommendSheetsByTag(tag, page);
  } catch (error) {
    console.error('获取推荐歌单失败:', error);
    return { isEnd: true, data: [] };
  }
}

/**
 * 获取QQ音乐歌手详细信息
 * @param {string} singerMid - 歌手ID
 * @returns {Promise<Object>} 歌手详细信息
 */
export async function getQQArtistInfo(singerMid) {
  try {
    const timestamp = new Date().getTime();
    const url = `/qqmusic/cgi-bin/musics.fcg?_=${timestamp}&encoding=ag-1&sign=zzc04a5944br39mj1iilqnmcylsfnrwsd5jiu94a149ee`;
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`HTTP错误: ${response.status}`);
    }
    const data = await response.json();
    // 解析歌手信息响应数据
    return {
      id: data.singerId || singerMid,
      name: data.singerName,
      avatar: data.singerAvatar,
      desc: data.singerDesc,
      musicSize: data.songCount,
      albumSize: data.albumCount,
    };
  } catch (error) {
    console.error('获取QQ音乐歌手信息失败:', error);
    return null;
  }
}

/**
 * 获取歌手分类列表
 */
export const getSingerCategories = async () => {
  try {
    const timestamp = new Date().getTime();
    const url = `/qqapi/cgi-bin/musicu.fcg?_=${timestamp}&encoding=ag-1&sign=zzc04a5944br39mj1iilqnmcylsfnrwsd5jiu94a149ee`;
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        data: JSON.stringify({
          comm: { ct: 24, cv: 0 },
          singerList: {
            module: 'Music.SingerListServer',
            method: 'get_singer_list',
            param: { area: 0, sex: 0, genre: 0, index: 1, sin: 0, cur_page: 1 },
          },
        }),
      }),
    });

    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }

    const data = await response.json();
    return data.singerList?.data?.tags || [];
  } catch (error) {
    console.error('获取歌手分类失败:', error);
    return [];
  }
};

/**
 * 根据分类获取歌手列表
 * @param {Object} params - 查询参数
 * @param {number} params.area - 地区分类(-100:全部)
 * @param {number} params.sex - 性别分类(-100:全部)
 * @param {number} params.genre - 流派分类(-100:全部)
 * @param {number} params.index - 索引分类(-100:全部)
 * @param {number} params.pageNo - 页码
 */
export const getSingerList = async (params = {}) => {
  const { area = -100, sex = -100, genre = -100, index = -100, pageNo = 1 } = params;
  // 热门歌手用 index=-100，该组合才返回数据；index=0 会返回空
  const key = `singer:${area}:${sex}:${genre}:${index}:${pageNo}`;
  const cached = readCache(key);
  if (cached) return cached;

  return dedupe(key, async () => {
    const delays = [0, 2000, 5000];
    let lastError = null;
    for (let attempt = 0; attempt < delays.length; attempt++) {
      if (delays[attempt]) await sleep(delays[attempt]);
      try {
        const response = await fetch('/musicu', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(15000),
          body: JSON.stringify({
            comm: { ct: 24, cv: 0 },
            singerList: {
              module: 'Music.SingerListServer',
              method: 'get_singer_list',
              param: {
                area: Number(area),
                sex: Number(sex),
                genre: Number(genre),
                index: Number(index),
                sin: (pageNo - 1) * 80,
                cur_page: Number(pageNo),
              },
            },
          }),
        });
        if (!response.ok) throw new Error(`歌手列表请求失败 (${response.status})`);
        const data = await response.json();
        const payload = data?.singerList?.data;
        if (!payload) throw new Error('歌手列表接口返回结构异常');
        const list = (payload.singerlist || []).map(item => {
          // 接口返回的是 singer_mid（下划线），兼容几种写法
          const mid = item.singer_mid || item.singerMID || item.mid || '';
          return {
            id: mid || item.singer_id,
            singerMID: mid,
            singer_id: item.singer_id,
            name: item.singer_name,
            avatar: (item.singer_pic || '').replace(/^http:/, 'https:'),
          };
        });
        if (!list.length && attempt < delays.length - 1) {
          lastError = new Error('歌手列表返回空结果，可能被限流');
          continue;
        }
        return writeCache(key, {
          list,
          total: payload.total || 0,
          curPage: payload.cur_page || pageNo,
        });
      } catch (error) {
        lastError = error;
        console.warn(`获取歌手列表第 ${attempt + 1} 次失败:`, error?.message);
      }
    }
    throw lastError || new Error('歌手列表暂无响应，请稍后重试');
  });
};

/**
 * 获取指定歌手的专辑列表
 * @param {string} singerMid - 歌手 MID
 * @param {Object} options - page/size
 */
export async function getArtistAlbums(singerMid, { page = 1, size = 12 } = {}) {
  if (!singerMid) throw new Error('缺少歌手 singerMID');
  const key = `album:${singerMid}:${page}:${size}`;
  const cached = readCache(key);
  if (cached) return cached;

  return dedupe(key, async () => {
    const response = await fetch('/musicu', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({
        comm: { ct: 24, cv: 0 },
        albumList: {
          module: 'music.musichallAlbum.AlbumListServer',
          method: 'GetAlbumList',
          param: { singerMid, page: Number(page), size: Number(size), sort: 1 },
        },
      }),
    });
    if (!response.ok) throw new Error(`专辑列表请求失败 (${response.status})`);
    const data = await response.json();
    const payload = data?.albumList?.data;
    if (!payload) throw new Error('专辑列表接口返回结构异常');
    const list = (payload.albumList || []).map(item => ({
      id: item.albumMid,
      albumMID: item.albumMid,
      title: item.albumName,
      artist: item.singerName || '',
      publishDate: item.publishDate || '',
      albumType: item.albumType || '',
      artwork: item.albumMid
        ? `https://y.gtimg.cn/music/photo_new/T002R300x300M000${item.albumMid}.jpg`
        : '',
    }));
    return writeCache(key, { list, total: payload.total || 0 });
  });
}

/**
 * 专辑墙：QQ 没有全站专辑分类接口（GetAlbumList 必须带 singerMid），
 * 所以按"歌手分类 -> 该批歌手的专辑"聚合，一种分类一个列表。
 */
export async function getAlbumWall({ index = -100, offset = 0, batchSinger = 6, perSinger = 6 } = {}) {
  const key = `albumwall:${index}:${offset}:${batchSinger}:${perSinger}`;
  const cached = readCache(key);
  if (cached) return cached;

  return dedupe(key, async () => {
    const pageNo = Math.floor(offset / 80) + 1;
    const start = offset % 80;
    const singerRes = await getSingerList({ index, pageNo });
    const singers = (singerRes.list || []).slice(start, start + batchSinger);
    if (!singers.length) {
      return writeCache(key, { data: [], isEnd: true });
    }

    const albums = [];
    const seen = new Set();
    for (const singer of singers) {
      if (!singer.singerMID) continue;
      try {
        const { list } = await getArtistAlbums(singer.singerMID, { page: 1, size: perSinger });
        list.forEach(album => {
          if (!album.albumMID || seen.has(album.albumMID)) return;
          seen.add(album.albumMID);
          albums.push({ ...album, artist: album.artist || singer.name });
        });
      } catch (error) {
        console.warn(`获取歌手 ${singer.name} 的专辑失败:`, error?.message);
      }
      await sleep(150); // 逐个取，别把接口一次打满
    }

    return writeCache(key, {
      data: albums,
      isEnd: offset + batchSinger >= (singerRes.total || 0),
    });
  });
}

/**
 * 获取专辑详情与歌曲列表
 * 新版 musicu 的 GetAlbumSongList 已下线（500003），这里走仍可用的旧版 fcg 接口。
 * @param {string} albumMid - 专辑 MID
 */
export async function getAlbumDetail(albumMid) {
  if (!albumMid) return { info: null, songs: [] };
  const key = `albumdetail:${albumMid}`;
  const cached = readCache(key);
  if (cached) return cached;

  return dedupe(key, async () => {
    const url =
      `/api/v8/fcg-bin/fcg_v8_album_info_cp.fcg?albummid=${encodeURIComponent(albumMid)}` +
      '&g_tk=5381&format=json&inCharset=utf8&outCharset=utf-8';
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP错误: ${response.status}`);
    const payload = await response.json();
    if (payload.code !== 0 || !payload.data) throw new Error('专辑数据为空');

    const data = payload.data;
    const cover = `https://y.gtimg.cn/music/photo_new/T002R300x300M000${data.mid || albumMid}.jpg`;
    const songs = (data.list || []).map(item => ({
      id: item.songmid,
      songId: item.songid,
      songmid: item.songmid,
      title: item.songname,
      artist: (item.singer || []).map(s => s.name).join('/'),
      album: item.albumname,
      duration: (item.interval || 0) * 1000,
      artwork: cover,
      platform: 'qq',
    }));

    return writeCache(key, {
      info: {
        albumMid: data.mid || albumMid,
        title: data.name,
        artist: data.singername,
        publishDate: data.aDate,
        company: data.company,
        desc: data.desc,
        artwork: cover,
        total: data.total_song_num,
      },
      songs,
    });
  });
}

// 导出所有API方法
export default {
  search,
  getMediaSource,
  getLyric,
  getAlbumInfo,
  getTopLists,
  getTopListDetail,
  getArtistWorks,
  importMusicSheet,
  getRecommendSheetTags,
  getRecommendSheetsByTag,
  getQQArtistInfo,
  getSingerCategories,
  getSingerList,
  getArtistAlbums,
  getAlbumWall,
  getAlbumDetail,
  getMusicSheetInfo,
};
