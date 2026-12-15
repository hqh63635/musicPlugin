<script setup>
import { ref, onMounted, onUnmounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import api from '../services/api.js';
import { useMusicStore } from '../store/music.js';
import { useI18n } from 'vue-i18n';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const musicStore = useMusicStore();

// 默认封面：内联 SVG，避免依赖不存在的静态资源
const defaultCover = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="140" height="140"><rect width="140" height="140" fill="#e8e8e8"/><circle cx="70" cy="70" r="26" fill="#bfbfbf"/><circle cx="70" cy="70" r="6" fill="#e8e8e8"/></svg>'
)}`;

// 艺术家信息
const artist = ref({});
// 艺术家歌曲数据
const songs = ref([]);
// 艺术家专辑数据
const albums = ref([]);

// 新增：歌手分类相关数据
const categories = ref([
  {
    id: '热门',
    name: t('common.hot'),
  },
  { id: 'A', name: 'A' },
  { id: 'B', name: 'B' },
  { id: 'C', name: 'C' },
  { id: 'D', name: 'D' },
  { id: 'E', name: 'E' },
  { id: 'F', name: 'F' },
  { id: 'G', name: 'G' },
  { id: 'H', name: 'H' },
  { id: 'I', name: 'I' },
  { id: 'J', name: 'J' },
  { id: 'K', name: 'K' },
  { id: 'L', name: 'L' },
  { id: 'M', name: 'M' },
  { id: 'N', name: 'N' },
  { id: 'O', name: 'O' },
  { id: 'P', name: 'P' },
  { id: 'Q', name: 'Q' },
  { id: 'R', name: 'R' },
  { id: 'S', name: 'S' },
  { id: 'T', name: 'T' },
  { id: 'U', name: 'U' },
  { id: 'V', name: 'V' },
  { id: 'W', name: 'W' },
  { id: 'X', name: 'X' },
  { id: 'Y', name: 'Y' },
  { id: 'Z', name: 'Z' },
]);
const selectedCategory = ref('热门');
const singerList = ref([]);
const isCategoryView = ref(false);
const searchTerm = ref('');
const isEnd = ref(false);
const isLoading = ref(false);
const errorMessage = ref('');
const offset = ref(0);
const sentinel = ref(null);
let observer = null;
let requestTicket = 0;

// 分类 id -> 歌手列表 index 参数：热门用 -100，A=1 … Z=26
const CATEGORY_INDEX = { 热门: -100 };
'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').forEach((letter, i) => {
  CATEGORY_INDEX[letter] = i + 1;
});

// 每批取 4 位歌手（接口会返回约 30 张/人，size 参数不生效），一批约 120 张
const BATCH_SINGER = 4;
const PER_SINGER = 30;
// 批次之间至少间隔 1.5 秒，避免 sentinel 一直可见时把接口连着打
const LOAD_INTERVAL = 1500;
let lastLoadAt = 0;

const resetList = () => {
  singerList.value = [];
  offset.value = 0;
  isEnd.value = false;
  errorMessage.value = '';
};

// QQ 没有全站专辑分类接口，这里按"歌手分类 -> 歌手专辑"聚合出专辑墙
const fetchAlbumList = async (reset = false) => {
  if (isLoading.value) return;
  if (!reset && isEnd.value) return;
  if (!reset && Date.now() - lastLoadAt < LOAD_INTERVAL) return;
  if (reset) resetList();

  const ticket = ++requestTicket;
  const index = CATEGORY_INDEX[selectedCategory.value] ?? -100;
  isLoading.value = true;
  errorMessage.value = '';

  try {
    const res = await api.getAlbumWall({
      index,
      offset: offset.value,
      batchSinger: BATCH_SINGER,
      perSinger: PER_SINGER,
    });
    if (ticket !== requestTicket) return; // 已切换分类，丢弃过期结果
    const batch = res.data || [];
    const exist = new Set(singerList.value.map(item => item.albumMID));
    const merged = [...singerList.value, ...batch.filter(item => !exist.has(item.albumMID))];
    singerList.value = merged;
    offset.value += BATCH_SINGER;
    isEnd.value = !!res.isEnd || batch.length === 0;
    if (!merged.length) {
      errorMessage.value = t('common.loadFailed');
    }
  } catch (error) {
    if (ticket !== requestTicket) return;
    console.error('获取专辑列表失败:', error);
    errorMessage.value = error?.message || t('common.loadFailed');
    isEnd.value = true;
  } finally {
    if (ticket === requestTicket) {
      isLoading.value = false;
      lastLoadAt = Date.now();
    }
  }
};

const retry = () => {
  isEnd.value = false;
  errorMessage.value = '';
  fetchAlbumList(singerList.value.length === 0);
};

onMounted(() => {
  fetchAlbumList(true);
  observer = new IntersectionObserver(entries => {
    if (entries[0].isIntersecting && !isLoading.value && !isEnd.value && !errorMessage.value) {
      fetchAlbumList();
    }
  });
  if (sentinel.value) observer.observe(sentinel.value);
});

onUnmounted(() => {
  observer?.disconnect();
  observer = null;
});

// 监听路由变化
watch(
  () => route.params.id,
  () => fetchAlbumList(true)
);

// 切换分类
watch(selectedCategory, () => {
  fetchAlbumList(true);
});
// 播放歌曲
const playSong = song => {
  musicStore.playSong(song);
};

// 添加到播放列表
const addToPlaylist = song => {
  musicStore.addToPlaylist(song);
};

// 播放全部歌曲
const playAllSongs = () => {
  if (songs.value.length > 0) {
    musicStore.setPlaylist(songs.value, 0);
  }
};

// 新增：跳转到专辑详情
const goToAlbumDetail = album => {
  router.push(`/album/${album?.albumMID}?singer=${encodeURIComponent(JSON.stringify(album))}`);
};
</script>

<template>
  <div class="artist-page main-detail-container">
    <div class="artist-page-container main-detail-content">
      <!-- A-Z分类导航 -->
      <a-radio-group
        v-model:value="selectedCategory"
        button-style="solid"
        class="category-nav radio-button"
      >
        <a-radio-button v-for="category in categories" :key="category.id" :value="category.id">
          {{ category.name }}
        </a-radio-button>
      </a-radio-group>

      <!-- 专辑列表 -->
      <div class="singer-grid">
        <div
          v-for="album in singerList"
          :key="album.albumMID"
          class="singer-card"
          @click="goToAlbumDetail(album)"
        >
          <div class="singer-avatar">
            <img :src="album.artwork || defaultCover" :alt="album.title" loading="lazy" />
          </div>
          <h3 class="singer-name">{{ album.title }}</h3>
          <p class="album-meta">
            {{ album.artist }}<template v-if="album.publishDate"> · {{ album.publishDate }}</template>
          </p>
        </div>
      </div>

      <!-- 加载 / 失败 / 空状态 -->
      <div v-if="errorMessage" class="list-status">
        <span class="status-text">{{ t('common.loadFailed') }}</span>
        <button class="retry-btn" @click.stop="retry">{{ t('common.retry') }}</button>
      </div>
      <div v-else-if="isLoading" class="list-status">
        <a-spin size="small" />
      </div>
      <div v-else-if="!singerList.length" class="list-status">
        <span class="status-text">{{ t('common.noData') }}</span>
      </div>
      <div ref="sentinel" class="sentinel"></div>
    </div>
  </div>
</template>

<style scoped>
.artist-page {
  height: 100%;
  position: relative;
}

/* 艺术家头部信息 */
.artist-header {
  display: flex;
  gap: 20px;
  margin-bottom: 40px;
  padding: 20px;
  background-color: #f8f8f8;
  border-radius: 12px;
}

.artist-avatar {
  width: 180px;
  height: 180px;
  border-radius: 50%;
  overflow: hidden;
  background-color: #e8e8e8;
}

.artist-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.artist-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 12px;
}

.artist-name {
  font-size: 28px;
  font-weight: bold;
  color: #333;
  margin: 0;
}

.artist-desc {
  font-size: 14px;
  color: #666;
  line-height: 1.5;
}

.artist-stats {
  display: flex;
  gap: 20px;
  font-size: 14px;
  color: #999;
}

.artist-actions {
  display: flex;
  gap: 12px;
}

.action-button {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 20px;
  border: none;
  border-radius: 20px;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.3s;
}

.action-button.play {
  background-color: #1890ff;
  color: #fff;
}

.action-button.play:hover {
  background-color: #40a9ff;
}

.action-button img {
  width: 16px;
  height: 16px;
}

/* 区块样式 */
.section {
  margin-bottom: 40px;
}

.section-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 20px;
}

.section-title {
  font-size: 20px;
  font-weight: 600;
  color: #333;
  margin: 0;
}

/* 歌曲列表 */
.song-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 0 12px;
}

.song-item {
  display: flex;
  align-items: center;
  padding: 12px 16px;
  border-radius: 8px;
  background-color: #f8f8f8;
  cursor: pointer;
  transition: background-color 0.3s;
}

.song-item:hover {
  background-color: #e8e8e8;
}

.song-index {
  width: 30px;
  font-size: 14px;
  color: #999;
  text-align: center;
}

.song-info {
  flex: 1;
  margin-left: 16px;
}

.song-name {
  font-size: 14px;
  font-weight: 500;
  color: #333;
  margin: 0 0 4px 0;
}

.song-meta {
  font-size: 12px;
  color: #999;
  margin: 0;
}

.song-actions {
  display: flex;
  gap: 16px;
}

.action-btn {
  width: 32px;
  height: 32px;
  border: none;
  background-color: transparent;
  display: flex;
  justify-content: center;
  align-items: center;
  cursor: pointer;
  border-radius: 50%;
  transition: background-color 0.3s;
}

.action-btn:hover {
  background-color: rgba(0, 0, 0, 0.1);
}

.action-btn img {
  width: 16px;
  height: 16px;
}

/* 专辑列表 */
.album-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 20px;
}

.album-card {
  cursor: pointer;
  transition:
    transform 0.3s,
    box-shadow 0.3s;
}

.album-card:hover {
  transform: translateY(-5px);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1);
}

.album-cover {
  position: relative;
  width: 100%;
  padding-top: 100%;
  border-radius: 8px;
  overflow: hidden;
  margin-bottom: 12px;
  background-color: #f5f5f5;
}

.album-cover img {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.album-overlay {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  background-color: rgba(0, 0, 0, 0.5);
  opacity: 0;
  display: flex;
  justify-content: center;
  align-items: center;
  transition: opacity 0.3s;
}

.album-card:hover .album-overlay {
  opacity: 1;
}

.overlay-button {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  background-color: #1890ff;
  display: flex;
  justify-content: center;
  align-items: center;
  cursor: pointer;
  transition:
    transform 0.3s,
    background-color 0.3s;
}

.overlay-button:hover {
  transform: scale(1.1);
  background-color: #40a9ff;
}

.overlay-button img {
  width: 20px;
  height: 20px;
}

.album-info {
  padding: 0 4px;
}

.album-name {
  font-size: 14px;
  font-weight: 500;
  color: #333;
  margin-bottom: 4px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.album-date {
  font-size: 12px;
  color: #999;
}

/* 新增：分类视图样式 */
.page-header {
  padding: 0;
}

.category-nav {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 12px 16px;
  background-color: var(--theme-bg-primary, #fff);
  border-radius: 8px;
  margin-bottom: 16px;
  transition: background-color 0.3s;
  /* 覆盖全局 .category-nav 的 position:absolute，改为在滚动容器内吸顶 */
  position: sticky;
  top: 0;
  right: auto;
  left: auto;
  z-index: 20;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.04);
}

.category-nav > div {
  padding: 6px 12px;
  background-color: var(--theme-bg-primary);
  border-radius: 16px;
  font-size: 14px;
  cursor: pointer;
  transition: all 0.2s;
}

.category-nav > div.active {
  background-color: var(--theme-accent-primary);
  color: var(--theme-bg-primary);
  transition:
    background-color 0.3s,
    color 0.3s;
}

.singer-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
  gap: 20px;
}

.singer-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  cursor: pointer;
}

.singer-avatar {
  width: 120px;
  height: 120px;
  border-radius: 50%;
  overflow: hidden;
  margin-bottom: 12px;
}

.singer-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.singer-name {
  font-size: 14px;
  font-weight: 500;
  color: var(--theme-text-primary);
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  width: 100%;
}
.artist-page-container {
  height: 100%;
  padding: 0 12px 12px;
  overflow: auto;
}

.empty-tip {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 32px 0;
  color: var(--theme-text-secondary, #999);
  font-size: 14px;
}

.album-meta {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--theme-text-secondary, #999);
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  width: 100%;
}

/* 加载 / 失败 / 空状态 */
.list-status {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 24px 0;
  color: var(--theme-text-secondary, #999);
  font-size: 14px;
}

.sentinel {
  width: 100%;
  height: 1px;
}

.retry-btn {
  padding: 4px 14px;
  border: 1px solid var(--theme-border, #d9d9d9);
  border-radius: 14px;
  background: transparent;
  color: inherit;
  font-size: 13px;
  cursor: pointer;
}

.retry-btn:hover {
  border-color: var(--theme-accent-primary, #1890ff);
  color: var(--theme-accent-primary, #1890ff);
}
</style>
