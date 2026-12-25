import { defineStore } from 'pinia';
import { ref, computed, watch } from 'vue';
import api from '@/services/api.js';
import { sameSong, updateSongUrl } from '@/composables/useMusicSheetsDB.js';
import { message } from 'ant-design-vue';

export const useMusicStore = defineStore(
  'music',
  () => {
    // 当前播放歌曲信息
    const currentSong = ref(null);
    // 播放状态
    const isPlaying = ref(false);
    // 当前播放进度（秒）
    const currentTime = ref(0);
    // 总时长（秒）
    const totalTime = ref(0);
    // 播放进度百分比
    const progressPercentage = computed(() => {
      if (totalTime.value === 0) return 0;
      return (currentTime.value / totalTime.value) * 100;
    });
    // 音量
    const volume = ref(80);
    // 是否静音
    const isMuted = ref(false);
    // 播放模式：0-顺序播放，1-单曲循环，2-随机播放
    const playMode = ref(0);
    // 播放列表
    const playlist = ref([]);
    // 当前播放索引
    const currentIndex = ref(-1);
    // 音频元素
    const audioElement = ref(new Audio());
    // 音质设置
    const quality = ref('exhigh'); // low, standard, high, super
    // 当前播放歌曲
    const parsedLrc = ref(null);
    // 完整歌词数组
    const fullLyric = ref([]);
    // 当前歌词行索引
    const currentLyricIndex = ref(-1);
    // API源设置
    // 安妮 QQ 能直接拿到 320k/无损真地址，作为主力；
    // 网易云（Meting）按「歌名 + 歌手」找同款兜底；长青与 ZQ 上游已失效，保留供手动排查。
    const DEFAULT_API_SOURCE = 'anney';
    const apiSource = ref(DEFAULT_API_SOURCE);
    const supportedApiSources = new Set(['anney', 'meting', 'changqing', 'zq']);
    const apiSourceOptions = [
      { value: 'anney', label: '安妮 QQ' },
      { value: 'meting', label: '网易云' },
      { value: 'changqing', label: '长青' },
      { value: 'zq', label: 'ZQ QQ' },
    ];
    // 默认启用主力 + 兜底两条，避免每次播放都先去等一遍死掉的上游
    const enabledApiSources = ref(['anney', 'meting']);
    const availableApiSources = computed(() => apiSourceOptions.filter(source => enabledApiSources.value.includes(source.value)));
    const setEnabledApiSources = sources => {
      const valid = apiSourceOptions.map(source => source.value).filter(source => Array.isArray(sources) && sources.includes(source));
      enabledApiSources.value = valid.length ? valid : [DEFAULT_API_SOURCE];
      if (!enabledApiSources.value.includes(apiSource.value)) apiSource.value = enabledApiSources.value[0];
    };
    if (!supportedApiSources.has(apiSource.value)) {
      apiSource.value = DEFAULT_API_SOURCE;
    }

    // 歌词抽屉状态
    const showLyricDrawer = ref(true);

    // 收藏歌单
    const favoriteSheets = ref([]);

    // 歌单列表
    const musicSheets = ref([]);

    // 当前查看的歌单
    const currentSheet = ref(null);

    // 格式化时间
    const formatTime = seconds => {
      if (isNaN(seconds)) return '00:00';
      const minutes = Math.floor(seconds / 60);
      const remainingSeconds = Math.floor(seconds % 60);
      return `${minutes}:${remainingSeconds.toString().padStart(2, '0')}`;
    };

    // 设置音频元素
    const setAudioElement = element => {
      const previous = audioElement.value;
      if (previous && previous !== element) {
        previous.removeEventListener('error', handleAudioError);
        // 旧的 audio 元素已被卸载，必须显式停掉，否则可能和新元素同时出声
        try { previous.pause(); previous.removeAttribute('src'); previous.load(); }
        catch (error) { console.warn('释放旧音频元素失败:', error); }
      }
      audioElement.value = element;
      element.addEventListener('error', handleAudioError);
    };

    // 设置音量
    const setVolume = newVolume => {
      volume.value = newVolume;
      if (audioElement.value) {
        audioElement.value.volume = newVolume / 100;
        if (newVolume > 0) {
          isMuted.value = false;
          audioElement.value.muted = false;
        }
      }
    };

    // 切换静音
    const toggleMute = () => {
      isMuted.value = !isMuted.value;
      if (audioElement.value) {
        audioElement.value.muted = isMuted.value;
      }
    };

    // 设置播放模式
    const setPlayMode = mode => {
      playMode.value = mode;
    };

    // 添加到播放列表
    const addToPlaylist = song => {
      const existingIndex = playlist.value.findIndex(item => item.id === song.id);
      if (existingIndex === -1) {
        playlist.value.push({
          ...song,
          playTime: new Date().toISOString(),
          isFavorite: false,
        });
      } else {
        // 更新已存在歌曲的播放时间
        playlist.value[existingIndex].playTime = new Date().toISOString();
      }
    };

    // 批量添加歌曲到播放列表并通过id去重
    const addSongsToPlaylist = songs => {
      if (!Array.isArray(songs)) return;

      // 先过滤输入数组中的重复歌曲
      const uniqueSongs = Array.from(
        new Map(
          songs.map(song => [
            song.id,
            {
              ...song,
              playTime: new Date().toISOString(),
              isFavorite: false,
            },
          ])
        ).values()
      );

      // 再检查播放列表中是否已存在，不存在则添加
      uniqueSongs.forEach(song => {
        const existingIndex = playlist.value.findIndex(item => item.id === song.id);
        if (existingIndex === -1) {
          playlist.value.push(song);
        } else {
          // 更新已存在歌曲的播放时间
          playlist.value[existingIndex].playTime = new Date().toISOString();
        }
      });
    };

    // 设置播放列表
    const setPlaylist = (songs, playIndex = 0) => {
      // 为每个歌曲添加playTime和isFavorite属性
      const songsWithMeta = songs.map(song => ({
        ...song,
        playTime: new Date().toISOString(),
        isFavorite: false,
      }));
      playlist.value = songsWithMeta;
      currentIndex.value = playIndex;
      if (playIndex >= 0 && playIndex < songsWithMeta.length) {
        currentSong.value = songsWithMeta[playIndex];
        playSong(songsWithMeta[playIndex]);
      }
    };

    let playbackGeneration = 0;
    let retryPending = false;

    const clearSongUrl = async song => {
      const empty = { url: '', urlSource: '', urlQuality: '' };
      Object.assign(song, empty);
      for (const item of playlist.value) if (sameSong(item, song)) Object.assign(item, empty);
      for (const sheet of musicSheets.value) {
        for (const item of sheet.musicList || []) if (sameSong(item, song)) Object.assign(item, empty);
      }
      if (currentSheet.value) {
        for (const item of currentSheet.value.musicList || []) if (sameSong(item, song)) Object.assign(item, empty);
      }
      if (currentSong.value && sameSong(currentSong.value, song)) Object.assign(currentSong.value, empty);
      await updateSongUrl(song, empty);
    };

    const resetSongUrl = async song => {
      if (!song) return;
      if (currentSong.value && sameSong(currentSong.value, song)) {
        ++playbackGeneration;
        cancelMediaAttempt?.();
        retryPending = false;
        audioElement.value.pause();
        audioElement.value.removeAttribute('src');
        audioElement.value.load();
        isPlaying.value = false;
      }
      const generation = playbackGeneration;
      try {
        await clearSongUrl(song);
      } catch (error) {
        console.warn('清除播放缓存失败:', error);
      }
      // 清除缓存期间若用户切歌，不抢占新的播放任务。
      if (generation !== playbackGeneration) return;
      if (currentSong.value && sameSong(currentSong.value, song)) {
        await loadMedia(currentSong.value, true);
      } else {
        await playSong(song);
      }
    };

    let cancelMediaAttempt;
    let attemptedSources = new Set();

    const tryMediaUrl = (url, shouldPlay, resumeAt = 0) => new Promise((resolve, reject) => {
      const audio = audioElement.value;
      let settled = false;
      const finish = error => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        audio.removeEventListener('canplay', ready);
        audio.removeEventListener('error', failed);
        if (cancelMediaAttempt === cancel) cancelMediaAttempt = undefined;
        error ? reject(error) : resolve();
      };
      const cancel = () => finish(new DOMException('播放已取消', 'AbortError'));
      const failed = () => finish(new Error('播放地址无法加载'));
      const ready = () => {
        // 断流重连后回到原来的位置，避免从头开始
        if (resumeAt > 0.5 && Number.isFinite(audio.duration) && resumeAt < audio.duration - 1.5) {
          try {
            audio.currentTime = resumeAt;
          } catch (error) {
            console.warn('恢复播放位置失败:', error);
          }
        }
        if (!shouldPlay) return finish();
        audio.play().then(() => finish()).catch(error => {
          finish(error.name === 'NotAllowedError' ? undefined : error);
        });
      };
      const timer = setTimeout(() => finish(new Error('播放地址加载超时')), 20000);
      cancelMediaAttempt = cancel;
      audio.addEventListener('canplay', ready, { once: true });
      audio.addEventListener('error', failed, { once: true });
      audio.src = url;
      audio.load();
    });

    const loadMedia = async (song, force = false, shouldPlay = true, continueFallback = false, resumeAt = 0) => {
      const generation = ++playbackGeneration;
      cancelMediaAttempt?.();
      retryPending = true;
      if (!continueFallback) attemptedSources = new Set();
      const requestedQuality = quality.value;
      const sources = [...new Set([apiSource.value, ...enabledApiSources.value])];
      const active = () => generation === playbackGeneration && currentSong.value === song;
      try {
        const cachedSong = { ...song };
        const cached = force ? null : await api.getMediaSource(cachedSong, requestedQuality, apiSource.value, false, false, true);
        for (const source of [null, ...sources]) {
          if (!active()) return;
          if (source === null && !cached) continue;
          if (source !== null && !enabledApiSources.value.includes(source)) continue;
          if (source !== null && attemptedSources.has(source)) continue;
          try {
            let candidate = { ...cachedSong, url: cached?.url };
            if (source !== null) {
              attemptedSources.add(source);
              const result = await api.getMediaSource({ ...song, url: '' }, requestedQuality, source, true, false);
              candidate = { url: result?.url, urlSource: source, urlQuality: requestedQuality };
            }
            if (!active()) return;
            if (!candidate.url || /\.(?:mgg|mgg\d*|qmc\w*|mflac\w*)(?:[?#]|$)/i.test(candidate.url)) throw new Error('未获取到可播放的音频地址');
            await tryMediaUrl(candidate.url, shouldPlay, resumeAt);
            if (!active()) return;
            const cache = { url: candidate.url, urlSource: candidate.urlSource || '', urlQuality: candidate.urlQuality || '' };
            Object.assign(song, cache);
            for (const item of playlist.value) if (sameSong(item, song)) Object.assign(item, cache);
            for (const sheet of [...musicSheets.value, currentSheet.value].filter(Boolean)) {
              for (const item of sheet.musicList || []) if (sameSong(item, song)) Object.assign(item, cache);
            }
            isPlaying.value = !audioElement.value.paused;
            try { await updateSongUrl(song, cache); }
            catch (error) { console.warn('保存播放缓存失败:', error); }
            return;
          } catch (error) {
            if (!active() || error.name === 'AbortError') return;
            console.warn('播放地址失效，尝试下一个音源:', source || '缓存', error);
            if (source === null) {
              try { await clearSongUrl(song); }
              catch (error) { console.warn('清除播放缓存失败:', error); }
            }
          }
        }
        if (active()) {
          isPlaying.value = false;
          try { await clearSongUrl(song); }
          catch (error) { console.warn('清除播放缓存失败:', error); }
          message.error('所有音源均无法播放，请稍后重试');
        }
      } finally {
        if (active()) retryPending = false;
      }
    };

    // 播放中途断流（CDN 掉链、vkey 过期）会触发 error 事件，重连时必须回到原来的位置，
    // 否则表现为"播到一半突然从头开始"。同时限制重试次数，避免死循环。
    let autoRetryCount = 0;
    let autoRetryResetTimer = null;

    const handleAudioError = async () => {
      if (!currentSong.value || retryPending || !audioElement.value.error) return;

      const audio = audioElement.value;
      const resumeAt = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
      const wasPlaying = !audio.paused || isPlaying.value;

      if (autoRetryCount >= 3) {
        isPlaying.value = false;
        message.error('音频加载失败，请手动重新播放');
        return;
      }
      autoRetryCount += 1;
      clearTimeout(autoRetryResetTimer);
      autoRetryResetTimer = setTimeout(() => { autoRetryCount = 0; }, 60000);

      console.warn(`播放中断，第 ${autoRetryCount} 次自动重连，续播位置 ${resumeAt.toFixed(1)}s`);
      isPlaying.value = false;
      // continueFallback 传 false：允许重新尝试当前音源，而不是一上来就跳到下一个
      await loadMedia(currentSong.value, true, wasPlaying, false, resumeAt);
    };
    audioElement.value.addEventListener('error', handleAudioError);

    // 播放条被重新挂载（路由切换、主题/歌词抽屉切换、热更新等）时调用：
    // 复用已缓存的播放地址并回到原来的位置，避免"播到一半突然从头开始"
    const restorePlayback = async song => {
      const target = song || currentSong.value;
      if (!target) return;
      const pos = Number.isFinite(currentTime.value) ? currentTime.value : 0;
      const shouldPlay = isPlaying.value;
      if (!target.url) return loadMedia(target, true, shouldPlay, true, pos);
      try {
        await tryMediaUrl(target.url, shouldPlay, pos);
        if (target === currentSong.value) isPlaying.value = !audioElement.value.paused;
      } catch (error) {
        if (error.name === 'AbortError') return;
        console.warn('恢复播放位置失败，重新获取地址:', error);
        await loadMedia(target, true, shouldPlay, true, pos);
      }
    };

    const playSong = async song => {
      if (!song) return;
      ++playbackGeneration;
      cancelMediaAttempt?.();
      // 先拦住自动重连：清空 src 期间派发的 error 不应该触发"续播上一首"
      retryPending = true;
      audioElement.value.pause();
      audioElement.value.removeAttribute('src');
      audioElement.value.load();
      isPlaying.value = false;
      setLyric('');
      currentLyricIndex.value = -1;
      const cached = playlist.value.find(item => sameSong(item, song)
        && item.url);
      if (cached) Object.assign(song, {
        url: cached.url, urlSource: cached.urlSource, urlQuality: cached.urlQuality,
      });
      currentSong.value = song;
      song = currentSong.value;
      song.playTime = new Date().toISOString();
      document.title = song.title + ' - ' + song.artist;
      addToPlaylist(song);
      currentIndex.value = playlist.value.findIndex(item => item.id === song.id);
      api.getLyric(song).then(result => {
        if (currentSong.value === song) setLyric(result?.lyric || '');
      }).catch(error => console.error('获取歌词失败:', error));
      try { await loadMedia(song); }
      catch (error) { console.error('播放失败:', error); }
    };

    // 切换播放状态
    const togglePlay = () => {
      if (!audioElement.value) return;

      if (isPlaying.value) {
        audioElement.value.pause();
      } else {
        audioElement.value.play();
      }
      isPlaying.value = !isPlaying.value;
    };

    // 上一首
    const previousSong = () => {
      if (playlist.value.length === 0) return;

      if (playMode.value === 2) {
        // 随机播放
        currentIndex.value = Math.floor(Math.random() * playlist.value.length);
      } else {
        currentIndex.value =
          (currentIndex.value - 1 + playlist.value.length) % playlist.value.length;
      }

      playSong(playlist.value[currentIndex.value]);
    };

    // 下一首
    const nextSong = () => {
      if (playlist.value.length === 0) return;

      if (playMode.value === 2) {
        // 随机播放
        currentIndex.value = Math.floor(Math.random() * playlist.value.length);
      } else {
        currentIndex.value = (currentIndex.value + 1) % playlist.value.length;
      }

      playSong(playlist.value[currentIndex.value]);
    };

    // 设置播放进度
    const setProgress = percentage => {
      if (!audioElement.value || totalTime.value === 0) return;

      const newTime = (percentage / 100) * totalTime.value;
      audioElement.value.currentTime = newTime;
      currentTime.value = newTime;
    };

    // 更新当前播放时间
    const updateCurrentTime = time => {
      currentTime.value = time;
    };

    // 监听currentTime变化以更新歌词索引
    watch(
      () => currentTime.value,
      newTime => {
        updateCurrentLyric(newTime);
      }
    );

    watch([quality, apiSource], async ([newQuality, newSource], [oldQuality, oldSource]) => {
      if (!enabledApiSources.value.includes(newSource)) { apiSource.value = enabledApiSources.value[0]; return; }
      if (!currentSong.value || (newQuality === oldQuality && newSource === oldSource)) return;
      // 切换源只改变失效时的首选源，保留当前可用地址。
      if (newQuality === oldQuality) return;
      const song = currentSong.value;
      const position = audioElement.value.currentTime;
      const wasPlaying = isPlaying.value;
      retryPending = false;
      try {
        await loadMedia(song, true, wasPlaying);
        if (currentSong.value === song) {
          audioElement.value.currentTime = position;
          if (!wasPlaying) { audioElement.value.pause(); isPlaying.value = false; }
        }
      } catch (error) { console.error('切换音源或音质失败:', error); }
    });

    // 更新总时长
    const updateTotalTime = time => {
      totalTime.value = time;
    };

    // 播放完成
    const onEnded = () => {
      if (playMode.value === 1) {
        // 单曲循环
        audioElement.value.currentTime = 0;
        audioElement.value.play();
      } else {
        nextSong();
      }
    };

    const removeSong = (song, index) => {
      if (index === currentIndex.value) {
        // 如果是当前播放歌曲，切换到下一首
        nextSong();
      }
      playlist.value.splice(index, 1);
    };

    // 解析歌词
    const parseLyric = lrcText => {
      if (!lrcText) {
        fullLyric.value = [];
        parsedLrc.value = null;
        currentLyricIndex.value = -1;
        return;
      }

      const lines = lrcText.split('\n');
      const lyricArray = [];

      const timeRegex = /\[(\d{2}):(\d{2})\.(\d{2,3})\]/g;

      lines.forEach(line => {
        let match;
        const times = [];

        // 提取所有时间戳
        while ((match = timeRegex.exec(line)) !== null) {
          const minutes = parseInt(match[1]);
          const seconds = parseInt(match[2]);
          const milliseconds = parseInt(match[3].padEnd(3, '0'));
          const totalSeconds = minutes * 60 + seconds + milliseconds / 1000;
          times.push(totalSeconds);
        }

        // 提取歌词文本
        const text = line.replace(timeRegex, '').trim();

        // 如果有时间戳和歌词文本，添加到数组
        if (times.length > 0 && text) {
          times.forEach(time => {
            lyricArray.push({ time, lrc: text });
          });
        }
      });

      // 按时间排序
      lyricArray.sort((a, b) => a.time - b.time);
      fullLyric.value = lyricArray;
      currentLyricIndex.value = -1;
    };

    // 更新当前歌词
    const updateCurrentLyric = currentTime => {
      if (!fullLyric.value.length) {
        parsedLrc.value = null;
        currentLyricIndex.value = -1;
        return;
      }

      let index = 0;
      while (index < fullLyric.value.length && fullLyric.value[index].time <= currentTime) {
        index++;
      }

      // 当前歌词是最后一个满足条件的索引
      const newIndex = Math.max(0, index - 1);
      if (newIndex !== currentLyricIndex.value) {
        currentLyricIndex.value = newIndex;
        parsedLrc.value = fullLyric.value[newIndex];
      }
    };

    // 设置歌词
    const setLyric = lyric => {
      parseLyric(lyric);
    };

    // 切换歌词抽屉状态
    const toggleLyricDrawer = () => {
      showLyricDrawer.value = !showLyricDrawer.value;
    };

    // 切换歌单收藏状态
    const toggleFavoriteSheet = sheet => {
      if (!sheet) return;

      const index = favoriteSheets.value.findIndex(
        item => item.platform === sheet.platform && item.id === sheet.id
      );

      if (index === -1) {
        // 收藏歌单
        favoriteSheets.value.push(sheet);
      } else {
        // 取消收藏
        favoriteSheets.value.splice(index, 1);
      }
    };

    // 检查歌单是否已收藏
    const isSheetFavorite = (platform, id) => {
      return favoriteSheets.value.some(item => item.platform === platform && item.id === id);
    };

    // 设置歌单列表
    const setMusicSheets = sheets => {
      musicSheets.value = sheets;
    };

    // 添加歌单
    const addMusicSheet = sheet => {
      musicSheets.value.push(sheet);
    };

    // 更新歌单
    const updateMusicSheet = updatedSheet => {
      const index = musicSheets.value.findIndex(sheet => sheet.id === updatedSheet.id);
      if (index !== -1) {
        musicSheets.value[index] = updatedSheet;
      }
    };

    // 删除歌单
    const deleteMusicSheet = sheetId => {
      musicSheets.value = musicSheets.value.filter(sheet => sheet.id !== sheetId);
      // 如果删除的是当前歌单，清除当前歌单
      if (currentSheet.value && currentSheet.value.id === sheetId) {
        currentSheet.value = null;
      }
    };

    // 设置当前歌单
    const setCurrentSheet = sheet => {
      currentSheet.value = sheet;
    };

    // 清空歌单歌曲
    const clearSheetSongs = sheetId => {
      const sheet = musicSheets.value.find(sheet => sheet.id === sheetId);
      if (sheet) {
        sheet.musicList = [];
        sheet.trackCount = 0;
        updateMusicSheet(sheet);
        // 如果是当前歌单，同步更新当前歌单
        if (currentSheet.value && currentSheet.value.id === sheetId) {
          currentSheet.value = { ...sheet };
        }
      }
    };

    // 设置音质
    const setQuality = newQuality => {
      quality.value = newQuality;
    };

    // 设置API源
    const setApiSource = newSource => {
      apiSource.value = newSource;
    };

    // 清空播放列表
    const removeAll = () => {
      playlist.value = [];
      currentIndex.value = -1;
    };

    return {
      // 状态
      currentSong,
      isPlaying,
      currentTime,
      totalTime,
      progressPercentage,
      volume,
      isMuted,
      playMode,
      playlist,
      currentIndex,
      audioElement,
      parsedLrc,
      fullLyric,
      currentLyricIndex,
      showLyricDrawer,
      favoriteSheets,
      musicSheets,
      currentSheet,
      quality,
      apiSource,
      apiSourceOptions,
      enabledApiSources,
      availableApiSources,
      setEnabledApiSources,
      addSongsToPlaylist,
      // 计算属性
      formatTime,

      // 方法
      setAudioElement,
      setVolume,
      toggleMute,
      setPlayMode,
      addToPlaylist,
      setPlaylist,
      playSong,
      restorePlayback,
      resetSongUrl,
      togglePlay,
      previousSong,
      nextSong,
      setProgress,
      updateCurrentTime,
      updateTotalTime,
      onEnded,
      removeSong,
      parseLyric,
      updateCurrentLyric,
      setLyric,
      toggleLyricDrawer,
      toggleFavoriteSheet,
      isSheetFavorite,
      setMusicSheets,
      addMusicSheet,
      updateMusicSheet,
      deleteMusicSheet,
      setCurrentSheet,
      clearSheetSongs,
      setQuality,
      setApiSource,
      removeAll,
    };
  },
  {
    persist: {
      storage: localStorage,
      // 老版本的本地存储里只有 QQ 的死源或只开过网易云兜底。
    // 恢复时补上安妮 QQ 并切过去，免得用户每次播放都先等一遍超时、或一直停在 128k 兜底上。
    afterHydrate: ({ store }) => {
      const deadSources = ['changqing', 'zq'];
      const stored = Array.isArray(store.enabledApiSources) ? store.enabledApiSources : [];
      const hadAnney = stored.includes('anney');
      const alive = stored.filter(source => !deadSources.includes(source));
      if (!alive.includes('anney')) alive.unshift('anney');
      store.setEnabledApiSources(alive);
      if (!hadAnney && (deadSources.includes(store.apiSource) || store.apiSource === 'meting')) {
        store.setApiSource('anney');
      }
    },
      pick: [
        'currentSong',
        'isPlaying',
        'progressPercentage',
        'volume',
        'isMuted',
        'playMode',
        'playlist',
        'currentIndex',
        'parsedLrc',
        'fullLyric',
        'currentLyricIndex',
        'showLyricDrawer',
        'favoriteSheets',
        'musicSheets',
        'currentSheet',
        'quality',
        'apiSource',
        'enabledApiSources',
      ],
    },
  }
);
