<template>
  <div class="artist-detail-container main-detail-container">
    <div class="artist-detail-content main-detail-content">
      <a-spin :spinning="loading" :indicator="indicator" class="loading-spin">
        <div class="artist-info">
          <img :src="cover" :alt="displayName" class="artist-avatar" />
          <div class="artist-details">
            <p>
              <strong>{{ isAlbum ? $t('albumDetail.name') : $t('artistDetail.biography') }}:</strong>
              {{ displayName }}
            </p>
            <p>
              <strong>{{ isAlbum ? $t('albumDetail.artist') : $t('artistDetail.region') }}:</strong>
              {{ displayArtist }}
            </p>
            <p v-if="isAlbum">
              <strong>{{ $t('albumDetail.publishDate') }}:</strong>
              {{ albumInfo?.publishDate || $t('common.unknown') }}
            </p>
            <p v-else>
              <strong>{{ $t('artistDetail.genre') }}:</strong>
              {{ $t('common.unknown') }}
            </p>
          </div>
          <div class="play-active">
            <a-button class="mr-12" type="primary" @click="playAllSongs">{{
              $t('artistDetail.playAll')
            }}</a-button>
            <a-button type="primary" @click="addToPlaylist()">{{
              $t('artistDetail.addToPlaylist')
            }}</a-button>
          </div>
        </div>
        <div class="songs-list">
          <SongList
            :listSongs="songList || []"
            :isEnd="isEnd"
            :currentPage="currentPage"
            @pageChange="handlePageChange"
            :isShowAdd="true"
            :isShowDelete="false"
          >
          </SongList>
          <div v-if="errorMessage" class="list-status">
            <span class="status-text">{{ t('common.loadFailed') }}</span>
            <button class="retry-btn" @click="reload">{{ t('common.retry') }}</button>
          </div>
        </div>
      </a-spin>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, watch, h } from 'vue';
import { useRoute } from 'vue-router';
import api from '../services/api';
import SongList from '@/components/SongList.vue';
import { useMusicStore } from '../store/music.js';
import { LoadingOutlined } from '@ant-design/icons-vue';
import { message } from 'ant-design-vue';
import { useI18n } from 'vue-i18n';

const indicator = h(LoadingOutlined, { style: { fontSize: '24px' }, spin: true });

const musicStore = useMusicStore();
const route = useRoute();
const { t } = useI18n();

const currentPage = ref(1);
const isEnd = ref(false);
const loading = ref(false);
const errorMessage = ref('');
const songList = ref([]);
const albumInfo = ref(null);
const singer = ref(null);

// 路由是 /album/:id 时走专辑逻辑，/artist/:id 时走歌手逻辑
const isAlbum = computed(() => route.name === 'AlbumDetail');
const displayName = computed(() =>
  isAlbum.value ? albumInfo.value?.title || singer.value?.title : singer.value?.name
);
const displayArtist = computed(() =>
  isAlbum.value ? albumInfo.value?.artist || singer.value?.artist : singer.value?.area
);
const cover = computed(() =>
  isAlbum.value ? albumInfo.value?.artwork || singer.value?.artwork : singer.value?.avatar
);

const parseSingerParam = () => {
  try {
    const raw = route.query.singer;
    if (!raw) return null;
    return JSON.parse(decodeURIComponent(raw));
  } catch {
    return null;
  }
};

const playAllSongs = () => {
  if (!songList.value.length) return;
  musicStore.playSong(songList.value[0]);
  musicStore.addSongsToPlaylist(songList.value, 0);
};

const addToPlaylist = item => {
  if (item) {
    musicStore.addToPlaylist(item, 0);
    message.success(`${item.title}${t('artistDetail.addSuccessSingle')}`);
  } else {
    musicStore.addSongsToPlaylist(songList.value, 0);
    message.success(t('artistDetail.addSuccessBulk', { count: songList.value.length }));
  }
};

const loadAlbum = async () => {
  loading.value = true;
  errorMessage.value = '';
  try {
    const { info, songs } = await api.getAlbumDetail(route.params.id);
    albumInfo.value = info;
    songList.value = songs;
    isEnd.value = true; // 旧版接口一次返回整张专辑
  } catch (error) {
    console.error('获取专辑详情失败:', error);
    errorMessage.value = error?.message || 'loadFailed';
    songList.value = [];
  } finally {
    loading.value = false;
  }
};

const loadArtist = async () => {
  if (!singer.value?.singerMID) {
    isEnd.value = true;
    return;
  }
  loading.value = true;
  errorMessage.value = '';
  try {
    const response = await api.getArtistWorks(singer.value, currentPage.value, 'music');
    isEnd.value = response.isEnd;
    if (currentPage.value === 1) {
      songList.value = response.data || [];
    } else {
      songList.value.push(...(response.data || []));
    }
  } catch (error) {
    console.error('获取艺术家详情失败:', error);
    errorMessage.value = error?.message || 'loadFailed';
  } finally {
    loading.value = false;
  }
};

const load = async () => {
  singer.value = parseSingerParam();
  currentPage.value = 1;
  songList.value = [];
  albumInfo.value = null;
  isEnd.value = false;
  if (isAlbum.value) {
    await loadAlbum();
  } else {
    await loadArtist();
  }
};

const reload = () => load();

const handlePageChange = page => {
  currentPage.value = page;
  if (!isAlbum.value) loadArtist();
};

onMounted(load);
watch(() => route.params.id, () => load());
</script>

<style scoped>
.loading-spin {
  display: flex;
  justify-content: center;
  align-items: center;
  height: 200px;
}

.artist-detail-container {
  height: calc(100vh - 120px);
  overflow: auto;
}

.artist-detail-content {
  height: 100%;
}

.artist-info {
  display: flex;
  gap: 12px;
  margin-top: 8px;
}

.artist-avatar {
  width: 80px;
  height: 80px;
  border-radius: 4px;
  object-fit: cover;
  background: #eee;
}

.artist-details {
  flex: 1;
}

.artist-details p {
  margin-bottom: 8px;
  font-size: 14px;
  color: var(--theme-text-secondary);
  transition: color 0.3s;
}

.songs-list {
  height: calc(100% - 120px);
  overflow: auto;
}

.list-status {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 16px 4px;
  color: var(--theme-text-tertiary);
  font-size: 14px;
}

.retry-btn {
  padding: 4px 12px;
  border: 1px solid var(--theme-border-primary);
  border-radius: 4px;
  background: transparent;
  color: var(--theme-text-secondary);
  cursor: pointer;
}

.retry-btn:hover {
  color: var(--theme-accent-primary);
  border-color: var(--theme-accent-primary);
}

.mr-12 {
  margin-right: 12px;
}
</style>