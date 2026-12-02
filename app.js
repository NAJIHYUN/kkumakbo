/*
 * Copyright (c) 2026 꿈꾸는교회 중고등부 찬양팀.
 * All rights reserved.
 */
const $ = (s) => document.querySelector(s);

const state = {
  songs: [],
  filtered: [],
  selectMode: false,
  selectedIds: [], // 순서대로 저장
  favoriteIds: new Set(),
  favoritesOnly: false,
  myRole: "all",
  myNickname: "",
  myUserId: "",
};

const SB_SONGS_TABLE = "songs";
const SB_FILES_BUCKET = "score-files";
const FAVORITES_STORAGE_KEY = "scorebox_favorite_song_ids";
const LOGIN_REQUIRED_MESSAGE = "이 기능은 로그인 후 사용할 수 있습니다.";

let previewSession = 0;
let previewDoc = null;
let previewPage = 1;
let previewTotalPages = 1;
let previewMobileSlideMode = false;
let previewSong = null;
let previewPartialSelectMode = false;
let previewSelectedPages = new Set();
let previewEditMode = false;
let previewEditDeletePages = new Set();
let previewEditPageOrder = [];
let previewEditThumbDragState = null;
let previewEditSuppressClickUntil = 0;
let chipDragState = null;
let mobileRowDragState = null;
let mobileTwoFingerScrollY = null;
let scrollIndexDragState = null;
let addUploadInProgress = false;

const KOR_INITIALS = [
  "ㄱ","ㄲ","ㄴ","ㄷ","ㄸ","ㄹ","ㅁ","ㅂ","ㅃ","ㅅ","ㅆ","ㅇ","ㅈ","ㅉ","ㅊ","ㅋ","ㅌ","ㅍ","ㅎ"
];
const SIMPLE_KOR_INITIALS = ["ㄱ","ㄴ","ㄷ","ㄹ","ㅁ","ㅂ","ㅅ","ㅇ","ㅈ","ㅊ","ㅋ","ㅌ","ㅍ","ㅎ"];
const ENG_INDEX = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
const SCROLL_INDEX_TOKENS = [...SIMPLE_KOR_INITIALS, ...ENG_INDEX];

function getChosung(str = "") {
  // 한글 음절(가-힣)의 초성 추출
  const text = String(str).normalize("NFC");
  let out = "";
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    if (code >= 0xac00 && code <= 0xd7a3) {
      const idx = Math.floor((code - 0xac00) / (21 * 28));
      out += KOR_INITIALS[idx] || "";
    } else if (/[a-zA-Z0-9]/.test(ch)) {
      out += ch.toLowerCase();
    }
  }
  return out;
}

function normalize(str="") {
  return String(str).normalize("NFC").trim().toLowerCase();
}

function loadFavoriteIds() {
  try {
    const raw = JSON.parse(localStorage.getItem(FAVORITES_STORAGE_KEY) || "[]");
    if (!Array.isArray(raw)) return new Set();
    return new Set(raw.map((id) => String(id)).filter(Boolean));
  } catch {
    return new Set();
  }
}

function buildAuthRedirectUrl() {
  const next = `${location.pathname}${location.search}`;
  return `./my-info.html?next=${encodeURIComponent(next)}`;
}

async function getSessionUser() {
  if (!window.SB?.isConfigured()) return null;
  try {
    const client = window.SB.getClient();
    if (!client) return null;
    const { data } = await client.auth.getSession();
    return data?.session?.user || null;
  } catch {
    return null;
  }
}

async function requireLoggedInAction(message = LOGIN_REQUIRED_MESSAGE) {
  const user = await getSessionUser();
  if (user) return user;
  alert(message);
  location.href = buildAuthRedirectUrl();
  return null;
}

function saveFavoriteIds() {
  try {
    localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(Array.from(state.favoriteIds)));
  } catch (err) {
    console.warn("favorite 저장 실패:", err);
  }
}

function isFavoriteSong(songId) {
  return state.favoriteIds.has(String(songId || ""));
}

function toggleFavoriteSong(songId) {
  const id = String(songId || "");
  if (!id) return;
  if (state.favoriteIds.has(id)) {
    state.favoriteIds.delete(id);
  } else {
    state.favoriteIds.add(id);
  }
  saveFavoriteIds();
  render();
}

function matchesQuery(song, q) {
  if (!q) return true;
  const nq = normalize(q);

  const title = normalize(song.title);
  const artist = normalize(song.artist);
  const key = normalize(song.key);

  const cTitle = getChosung(song.title);
  const cArtist = getChosung(song.artist);

  // 초성 검색: 입력에 한글 자모가 섞여있으면 초성 우선
  const hasJamo = /[ㄱ-ㅎ]/.test(nq);

  if (hasJamo) {
    const cAll = (cTitle + " " + cArtist).replace(/\s+/g, " ");
    return cAll.includes(nq.replace(/\s+/g, ""));
  }

  // 일반 검색: 제목/아티스트/키 — 띄어쓰기는 무시 ("나같은죄인" → "나 같은 죄인 살리신")
  const compactQ = nq.replace(/\s+/g, "");
  if (!compactQ) return true;
  const compact = (t) => t.replace(/\s+/g, "");
  return (
    compact(title).includes(compactQ) ||
    compact(artist).includes(compactQ) ||
    key === nq
  );
}

function sortSongs(list, sortMode) {
  const arr = [...list];
  if (sortMode === "latest") {
    arr.sort((a,b) => new Date(b.createdAt) - new Date(a.createdAt));
  } else if (sortMode === "g2a") {
    arr.sort((a, b) => compareTitleByOrder(a.title, b.title, ["num", "kor", "eng"]));
  } else if (sortMode === "a2g") {
    arr.sort((a, b) => compareTitleByOrder(a.title, b.title, ["eng", "kor", "num"]));
  } else {
    // 가나다순: 제목 기준
    arr.sort((a,b) => (a.title || "").localeCompare(b.title || "", "ko"));
  }
  return arr;
}

function getTitleGroup(title = "") {
  const text = String(title).normalize("NFC").trim();
  const ch = text[0] || "";
  if (/[0-9]/.test(ch)) return "num";
  if (/[가-힣ㄱ-ㅎㅏ-ㅣ]/.test(ch)) return "kor";
  if (/[A-Za-z]/.test(ch)) return "eng";
  return "etc";
}

function compareTitleByOrder(aTitle = "", bTitle = "", groupOrder = ["num", "kor", "eng"]) {
  const rank = new Map(groupOrder.map((g, i) => [g, i]));
  const aGroup = getTitleGroup(aTitle);
  const bGroup = getTitleGroup(bTitle);
  const aRank = rank.has(aGroup) ? rank.get(aGroup) : 99;
  const bRank = rank.has(bGroup) ? rank.get(bGroup) : 99;
  if (aRank !== bRank) return aRank - bRank;
  return String(aTitle || "").localeCompare(String(bTitle || ""), "ko");
}

function isMobileViewport() {
  const small = window.matchMedia("(max-width: 768px)").matches;
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  const mobileUA = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "");
  return small && (coarse || mobileUA);
}

function isTouchMobileDevice() {
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  const mobileUA = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "");
  return coarse || mobileUA;
}

function getKnownArtists() {
  const seen = new Set();
  const artists = [];
  state.songs.forEach((song) => {
    const value = String(song?.artist || "").trim();
    if (!value) return;
    const key = normalizeForMeta(value).toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    artists.push(value);
  });
  return artists.sort((a, b) => a.localeCompare(b, "ko"));
}

function bindArtistAutocomplete(inputSelector, panelSelector) {
  const input = $(inputSelector);
  const panel = $(panelSelector);
  if (!input || !panel) return;

  const hidePanel = () => {
    panel.classList.add("hidden");
    panel.innerHTML = "";
  };

  const renderPanel = () => {
    const keyword = normalizeForMeta(input.value).toLowerCase();
    if (!keyword) {
      hidePanel();
      return;
    }
    const matches = getKnownArtists()
      .filter((name) => normalizeForMeta(name).toLowerCase().startsWith(keyword))
      .slice(0, 8);
    if (!matches.length) {
      hidePanel();
      return;
    }

    panel.innerHTML = "";
    matches.forEach((name) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "artist-suggest-item";
      btn.setAttribute("role", "option");
      btn.textContent = name;
      btn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        input.value = name;
        hidePanel();
      });
      panel.appendChild(btn);
    });
    panel.classList.remove("hidden");
  };

  input.addEventListener("input", renderPanel);
  input.addEventListener("focus", renderPanel);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") hidePanel();
  });
  input.addEventListener("blur", () => {
    setTimeout(hidePanel, 120);
  });
}

function syncSortOptionsByViewport() {
  const sort = $("#sort");
  if (!sort) return;
  const current = sort.value;
  sort.innerHTML = `
    <option value="korean">가나다순</option>
    <option value="latest">최신순</option>
  `;
  sort.value = ["korean", "latest"].includes(current) ? current : "latest";
}

function renderSortDropdownFromSelect() {
  const sort = $("#sort");
  const menu = $("#sortMenu");
  const trigger = $("#sortTrigger");
  if (!sort || !menu || !trigger) return;

  const options = Array.from(sort.options);
  const selected = options.find((o) => o.value === sort.value) || options[0];
  trigger.textContent = selected?.textContent || "";

  menu.innerHTML = "";
  options.forEach((opt) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `sort-option${opt.value === sort.value ? " active" : ""}`;
    btn.setAttribute("role", "option");
    btn.setAttribute("aria-selected", opt.value === sort.value ? "true" : "false");
    btn.textContent = opt.textContent;
    btn.addEventListener("click", () => {
      sort.value = opt.value;
      closeSortMenu();
      renderSortDropdownFromSelect();
      render();
    });
    menu.appendChild(btn);
  });
}

function closeSortMenu() {
  const menu = $("#sortMenu");
  const trigger = $("#sortTrigger");
  if (!menu || !trigger) return;
  menu.classList.add("hidden");
  trigger.setAttribute("aria-expanded", "false");
}

function toggleSortMenu() {
  const menu = $("#sortMenu");
  const trigger = $("#sortTrigger");
  if (!menu || !trigger) return;
  const willOpen = menu.classList.contains("hidden");
  if (willOpen) {
    window.KkumNav?.close(); // 햄버거 메뉴와 동시에 열리지 않게
    menu.classList.remove("hidden");
    trigger.setAttribute("aria-expanded", "true");
  } else {
    closeSortMenu();
  }
}

// 제목 옆 곡 수: 목록 페이지는 전체 곡 수, 즐겨찾기 페이지는 즐겨찾기한 곡 수
function updateSongCount() {
  const el = $("#songCount");
  if (!el) return;
  const count = state.favoritesOnly
    ? state.songs.filter((song) => isFavoriteSong(song.id)).length
    : state.songs.length;
  el.textContent = `${count.toLocaleString("ko-KR")}곡`;
}

function render() {
  if (!$("#tbody")) return; // 곡 페이지 등 목록이 없는 페이지
  const q = $("#q").value;
  const sortMode = $("#sort").value;
  document.querySelectorAll(".table").forEach((el) => {
    el.classList.toggle("select-mode", state.selectMode);
  });

  const filtered = state.songs.filter((song) => {
    if (state.favoritesOnly && !isFavoriteSong(song.id)) return false;
    return matchesQuery(song, q);
  });
  const sorted = sortSongs(filtered, sortMode);
  if (state.selectMode && state.selectedIds.length > 0) {
    const selectedMap = new Map(sorted.map((song) => [song.id, song]));
    const selectedTop = state.selectedIds
      .map((id) => selectedMap.get(id))
      .filter(Boolean);
    const selectedSet = new Set(selectedTop.map((song) => song.id));
    const rest = sorted.filter((song) => !selectedSet.has(song.id));
    state.filtered = [...selectedTop, ...rest];
  } else {
    state.filtered = sorted;
  }

  const tbody = $("#tbody");
  tbody.innerHTML = "";
  const rowActionDisabled = isMobileViewport() && state.selectMode;
  const disableMobileTitlePreview = isMobileViewport() && state.selectMode;
  const showMobileMoveHandle = isMobileViewport() && state.selectMode;

  for (const song of state.filtered) {
    const tr = document.createElement("tr");
    tr.dataset.songId = song.id;
    tr.dataset.scrollToken = getScrollToken(song.title);
    const selectedOrder = state.selectedIds.indexOf(song.id);
    if (selectedOrder >= 0) {
      tr.classList.add("selected-row");
      tr.dataset.selectedOrder = String(selectedOrder);
      if (isMobileViewport() && state.selectMode) {
        tr.classList.add("mobile-reorder-row");
        tr.addEventListener("pointermove", (e) => {
          moveMobileRowDrag(e);
        });
        tr.addEventListener("pointerup", (e) => {
          endMobileRowDrag(e);
        });
        tr.addEventListener("pointercancel", (e) => {
          endMobileRowDrag(e);
        });
      }
    }

    // selection cell
    const tdCheck = document.createElement("td");
    tdCheck.className = "col-check";
    if (state.selectMode) {
      const order = state.selectedIds.indexOf(song.id);
      const badge = document.createElement("span");
      badge.className = "badge";
      badge.textContent = order >= 0 ? String(order + 1) : "";
      badge.style.cursor = "pointer";
      badge.title = order >= 0 ? "선택 해제" : "선택";
      badge.addEventListener("click", (e) => {
        e.stopPropagation();
        toggleSelect(song.id);
      });
      tdCheck.appendChild(badge);
    } else {
      tdCheck.textContent = "";
    }

    const tdTitle = document.createElement("td");
    tdTitle.className = "col-title";
    const titleBtn = document.createElement("a");
    titleBtn.className = "titlebtn";
    titleBtn.href = getSongPageUrl(song);
    titleBtn.textContent = song.title;
    const statusLabel = getSongStatusLabel(song);
    if (statusLabel) {
      const tag = document.createElement("span");
      tag.className = `song-status-tag is-${song.status}`;
      tag.textContent = statusLabel;
      titleBtn.appendChild(tag);
    }
    if (disableMobileTitlePreview) {
      titleBtn.setAttribute("aria-disabled", "true");
      titleBtn.style.pointerEvents = "none";
      titleBtn.addEventListener("click", (e) => e.preventDefault());
    }
    const artistSub = document.createElement("div");
    artistSub.className = "artist-sub";
    artistSub.textContent = song.artist;
    tdTitle.append(titleBtn, artistSub);

    const tdArtist = document.createElement("td");
    tdArtist.className = "col-artist";
    const artistText = document.createElement("span");
    artistText.className = "artist-text";
    artistText.textContent = song.artist;
    tdArtist.appendChild(artistText);

    const tdKey = document.createElement("td");
    tdKey.className = "col-key";
    tdKey.textContent = song.key;

    const tdFav = document.createElement("td");
    tdFav.className = "col-fav";
    const favBtn = document.createElement("button");
    const isFavorite = isFavoriteSong(song.id);
    favBtn.type = "button";
    favBtn.className = `smallbtn favorite-btn${isFavorite ? " is-favorite" : ""}`;
    favBtn.title = isFavorite ? "즐겨찾기 해제" : "즐겨찾기";
    favBtn.setAttribute("aria-label", isFavorite ? "즐겨찾기 해제" : "즐겨찾기");
    favBtn.innerHTML = `
      <svg class="icon-action" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 21s-6.7-4.35-9.3-8.3C.4 9.27 1.62 5.2 5.42 4.22A5.4 5.4 0 0 1 12 6.36a5.4 5.4 0 0 1 6.58-2.14c3.8.98 5.02 5.05 2.72 8.48C18.7 16.65 12 21 12 21Z"></path>
      </svg>
    `;
    favBtn.disabled = rowActionDisabled;
    favBtn.addEventListener("click", async () => {
      const user = await requireLoggedInAction("즐겨찾기는 로그인 후 사용할 수 있어요.");
      if (!user) return;
      toggleFavoriteSong(song.id);
    });
    tdFav.appendChild(favBtn);

    const tdMove = document.createElement("td");
    tdMove.className = "col-move";
    if (showMobileMoveHandle && selectedOrder >= 0) {
      const moveBtn = document.createElement("button");
      moveBtn.type = "button";
      moveBtn.className = "mobile-move-handle";
      moveBtn.title = "순서 이동";
      moveBtn.setAttribute("aria-label", "순서 이동");
      moveBtn.innerHTML = `
        <svg class="icon-action" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 7h12"></path>
          <path d="M6 12h12"></path>
          <path d="M6 17h12"></path>
        </svg>
      `;
      moveBtn.addEventListener("pointerdown", (e) => {
        e.stopPropagation();
        e.preventDefault();
        startMobileRowDrag(e, tr, song.id);
      });
      tdMove.appendChild(moveBtn);
    }

    const tdDown = document.createElement("td");
    tdDown.className = "col-act";
    const downA = document.createElement("a");
    downA.className = "smallbtn";
    downA.innerHTML = `
      <svg class="icon-action" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 4v11"></path>
        <path d="M8 11l4 4 4-4"></path>
        <path d="M6 19h12"></path>
      </svg>
    `;
    downA.title = "다운로드";
    downA.setAttribute("aria-label", "다운로드");
    downA.href = song.pdfUrl;
    downA.setAttribute("download", "");
    downA.addEventListener("click", async (e) => {
      if (!isMobileViewport()) return;
      e.preventDefault();
      const filename = `${sanitizeFilename(song.title || "score")}.pdf`;
      await downloadOrSharePdfUrl(song.pdfUrl, filename);
    });
    if (rowActionDisabled) {
      downA.classList.add("is-disabled");
      downA.setAttribute("aria-disabled", "true");
      downA.addEventListener("click", (e) => e.preventDefault());
    }
    tdDown.appendChild(downA);

    const tdShare = document.createElement("td");
    tdShare.className = "col-act";
    const shareBtn = document.createElement("button");
    shareBtn.className = "smallbtn";
    shareBtn.innerHTML = `
      <svg class="icon-action" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 3v11"></path>
        <path d="M8 7l4-4 4 4"></path>
        <path d="M7 10H6a2 2 0 0 0-2 2v6a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3v-6a2 2 0 0 0-2-2h-1"></path>
      </svg>
    `;
    shareBtn.title = "공유";
    shareBtn.setAttribute("aria-label", "공유");
    shareBtn.disabled = rowActionDisabled;
    shareBtn.addEventListener("click", () => shareSingle(song));
    tdShare.appendChild(shareBtn);

    tr.append(tdCheck, tdTitle, tdArtist, tdKey, tdFav, tdMove, tdDown, tdShare);
    tbody.appendChild(tr);
  }

  updateSelectedBar();
  updateSongCount();
  const canUseSelectionActions = state.selectMode && state.selectedIds.length > 0;
  const selectModeBtn = $("#btnSelectMode");
  const clearSelectedBtn = $("#btnClearSelected");
  const shareSelectedBtn = $("#btnShareSelected");
  const mergeBtn = $("#btnMergeSelected");
  if (selectModeBtn) {
    selectModeBtn.classList.toggle("is-active", state.selectMode);
  }
  clearSelectedBtn.disabled = !canUseSelectionActions;
  shareSelectedBtn.disabled = !canUseSelectionActions;
  clearSelectedBtn.classList.toggle("has-selection", canUseSelectionActions);
  shareSelectedBtn.classList.toggle("has-selection", canUseSelectionActions);
  if (mergeBtn) {
    if (isMobileViewport()) {
      mergeBtn.disabled = false;
      mergeBtn.textContent = "악보 추가";
      mergeBtn.setAttribute("aria-label", "악보 추가");
    } else {
      mergeBtn.disabled = !canUseSelectionActions;
      mergeBtn.textContent = "악보 병합";
      mergeBtn.setAttribute("aria-label", "악보 병합");
    }
  }
  renderScrollIndex();
  syncScrollIndexOffset();
  updateScrollIndexThumb();
  applyMobileSelectedSticky();
}

function applyMobileSelectedSticky() {
  const rows = Array.from($("#tbody")?.querySelectorAll("tr") || []);
  rows.forEach((row) => {
    row.classList.remove("mobile-sticky-row");
    row.classList.remove("mobile-sticky-last");
    row.style.removeProperty("--sticky-top");
    row.style.removeProperty("--sticky-z");
  });

  if (!isMobileViewport() || !state.selectMode || state.selectedIds.length === 0) return;

  const selectedRows = rows
    .filter((row) => row.classList.contains("selected-row"))
    .sort((a, b) => Number(a.dataset.selectedOrder || "0") - Number(b.dataset.selectedOrder || "0"));

  let topOffset = 0;
  selectedRows.forEach((row, idx) => {
    const rowHeight = row.getBoundingClientRect().height;
    row.classList.add("mobile-sticky-row");
    row.style.setProperty("--sticky-top", `${topOffset}px`);
    row.style.setProperty("--sticky-z", String(30 + (selectedRows.length - idx)));
    topOffset += rowHeight;
  });

  const lastRow = selectedRows[selectedRows.length - 1];
  if (lastRow) lastRow.classList.add("mobile-sticky-last");
}

function getScrollToken(title = "") {
  const text = String(title).normalize("NFC").trim();
  if (!text) return ".";
  const ch = text[0];
  const code = ch.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) {
    const idx = Math.floor((code - 0xac00) / (21 * 28));
    return toSimpleInitial(KOR_INITIALS[idx] || ".");
  }
  if (/[ㄱ-ㅎ]/.test(ch)) return toSimpleInitial(ch);
  if (/[A-Za-z]/.test(ch)) return ch.toUpperCase();
  if (/[0-9]/.test(ch)) return "#";
  return ".";
}

function toSimpleInitial(ch = "") {
  const map = {
    "ㄲ": "ㄱ",
    "ㄸ": "ㄷ",
    "ㅃ": "ㅂ",
    "ㅆ": "ㅅ",
    "ㅉ": "ㅈ",
  };
  return map[ch] || ch;
}

function isLatestSort() {
  return String($("#sort")?.value || "") === "latest";
}

function renderScrollIndex() {
  const rail = $("#scrollIndex");
  const scroller = $("#tableScroll");
  const thumb = $("#scrollIndexThumb");
  const rows = Array.from($("#tbody")?.querySelectorAll("tr") || []);
  const sortMode = String($("#sort")?.value || "");
  if (!rail || !scroller || rows.length === 0) {
    if (rail) {
      rail.innerHTML = "";
      if (thumb) rail.appendChild(thumb);
    }
    return;
  }
  rail.classList.toggle("hide-index-labels", sortMode === "latest");

  const counts = new Map(SCROLL_INDEX_TOKENS.map((t) => [t, 0]));
  const firstOffsets = new Map();
  for (const row of rows) {
    const token = row.dataset.scrollToken || ".";
    if (counts.has(token)) counts.set(token, counts.get(token) + 1);
    if (!firstOffsets.has(token)) firstOffsets.set(token, row.offsetTop);
  }

  const maxScrollTop = Math.max(1, scroller.scrollHeight - scroller.clientHeight);

  rail.innerHTML = "";
  if (thumb) rail.appendChild(thumb);
  // 최신순은 날짜 순서라 ㄱ~ㅎ / A~Z 색인이 의미 없음 → 스크롤 막대만 남김
  if (isLatestSort()) return;
  SCROLL_INDEX_TOKENS.forEach((token) => {
    const count = counts.get(token) || 0;
    if (count <= 0 || !firstOffsets.has(token)) return;
    const item = document.createElement("span");
    const label = token;
    item.className = "scroll-index-item";
    item.dataset.token = token;
    item.dataset.visible = "1";
    item.textContent = label;
    const ratio = Math.min(1, Math.max(0, firstOffsets.get(token) / maxScrollTop));
    item.style.top = `${(ratio * 100).toFixed(2)}%`;
    item.classList.add("clickable");
    item.addEventListener("click", () => {
      const targetTop = Math.max(0, (firstOffsets.get(token) || 0) + 1);
      scroller.scrollTo({ top: targetTop, behavior: "auto" });
    });
    rail.appendChild(item);
  });
}

function syncScrollIndexOffset() {
  const wrap = document.querySelector(".table-wrap");
  const head = document.querySelector(".table-head");
  if (!wrap || !head) return;
  wrap.style.setProperty("--table-head-h", `${head.offsetHeight}px`);
}

function setScrollByIndexClientY(clientY) {
  const rail = $("#scrollIndex");
  const scroller = $("#tableScroll");
  if (!rail || !scroller) return;

  const rect = rail.getBoundingClientRect();
  const clampedY = Math.max(rect.top, Math.min(rect.bottom, clientY));
  const ratio = rect.height > 0 ? (clampedY - rect.top) / rect.height : 0;
  const maxScrollTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
  scroller.scrollTop = ratio * maxScrollTop;
  updateScrollIndexThumb();
}

function ensureScrollIndexHint() {
  let hint = document.querySelector(".scroll-index-hint");
  if (hint) return hint;
  const wrap = document.querySelector(".table-wrap");
  if (!wrap) return null;
  hint = document.createElement("div");
  hint.className = "scroll-index-hint hidden";
  wrap.appendChild(hint);
  return hint;
}

function getNearestScrollToken(clientY) {
  const rail = $("#scrollIndex");
  if (!rail) return "";
  const items = Array.from(rail.querySelectorAll(".scroll-index-item"));
  if (!items.length) return "";
  let nearest = items[0];
  let nearestDist = Infinity;
  for (const item of items) {
    const rect = item.getBoundingClientRect();
    const centerY = rect.top + rect.height / 2;
    const dist = Math.abs(centerY - clientY);
    if (dist < nearestDist) {
      nearestDist = dist;
      nearest = item;
    }
  }
  return nearest.dataset.token || nearest.textContent || "";
}

function updateScrollIndexHint(clientY) {
  const rail = $("#scrollIndex");
  const wrap = document.querySelector(".table-wrap");
  const hint = ensureScrollIndexHint();
  if (!rail || !wrap || !hint) return;
  const railRect = rail.getBoundingClientRect();
  const wrapRect = wrap.getBoundingClientRect();
  const clampedY = Math.max(railRect.top, Math.min(railRect.bottom, clientY));
  const yInWrap = clampedY - wrapRect.top;
  if (isLatestSort()) {
    hint.classList.add("hidden");
    return;
  }
  const token = getNearestScrollToken(clampedY);
  hint.textContent = token;
  hint.style.top = `${yInWrap}px`;
}

function startScrollIndexDrag(e) {
  if (isModalOpen()) return;
  const rail = $("#scrollIndex");
  if (!rail) return;
  if (!isMobileViewport()) {
    setScrollByIndexClientY(e.clientY);
    e.preventDefault();
    return;
  }
  scrollIndexDragState = { pointerId: e.pointerId };
  rail.classList.add("dragging");
  const hint = ensureScrollIndexHint();
  if (!isLatestSort()) hint?.classList.remove("hidden");
  try {
    rail.setPointerCapture(e.pointerId);
  } catch {}
  updateScrollIndexHint(e.clientY);
  setScrollByIndexClientY(e.clientY);
  e.preventDefault();
}

function moveScrollIndexDrag(e) {
  if (!scrollIndexDragState) return;
  if (scrollIndexDragState.pointerId !== e.pointerId) return;
  updateScrollIndexHint(e.clientY);
  setScrollByIndexClientY(e.clientY);
  e.preventDefault();
}

function endScrollIndexDrag(e) {
  if (!scrollIndexDragState) return;
  if (scrollIndexDragState.pointerId !== e.pointerId) return;
  const rail = $("#scrollIndex");
  if (rail) {
    rail.classList.remove("dragging");
    try {
      rail.releasePointerCapture(e.pointerId);
    } catch {}
  }
  const hint = document.querySelector(".scroll-index-hint");
  hint?.classList.add("hidden");
  scrollIndexDragState = null;
}

function routeMobileWheelToTableScroll(e) {
  if (!isMobileViewport()) return;
  const modal = $("#modal");
  if (modal && !modal.classList.contains("hidden")) return;

  const scroller = $("#tableScroll");
  if (!scroller) return;

  const maxScrollTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
  if (maxScrollTop <= 0) return;

  const prevTop = scroller.scrollTop;
  const nextTop = Math.max(0, Math.min(maxScrollTop, prevTop + e.deltaY));
  if (nextTop === prevTop) return;
  scroller.scrollTop = nextTop;
  e.preventDefault();
}

function isModalOpen() {
  const modal = $("#modal");
  return !!(modal && !modal.classList.contains("hidden"));
}

function onMobileTouchStartForScroll(e) {
  if (!isMobileViewport() || isModalOpen()) return;
  if (!e.touches || e.touches.length < 2) {
    mobileTwoFingerScrollY = null;
    return;
  }
  const ySum = Array.from(e.touches).reduce((sum, t) => sum + t.clientY, 0);
  mobileTwoFingerScrollY = ySum / e.touches.length;
}

function onMobileTouchMoveForScroll(e) {
  if (!isMobileViewport() || isModalOpen()) return;
  if (!e.touches || e.touches.length < 2) {
    mobileTwoFingerScrollY = null;
    return;
  }
  const scroller = $("#tableScroll");
  if (!scroller) return;

  const ySum = Array.from(e.touches).reduce((sum, t) => sum + t.clientY, 0);
  const avgY = ySum / e.touches.length;
  if (mobileTwoFingerScrollY == null) {
    mobileTwoFingerScrollY = avgY;
    return;
  }
  const dy = mobileTwoFingerScrollY - avgY;
  mobileTwoFingerScrollY = avgY;
  if (Math.abs(dy) < 0.5) return;

  const maxScrollTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
  if (maxScrollTop <= 0) return;
  const prevTop = scroller.scrollTop;
  const nextTop = Math.max(0, Math.min(maxScrollTop, prevTop + dy));
  if (nextTop === prevTop) return;
  scroller.scrollTop = nextTop;
  e.preventDefault();
}

function onMobileTouchEndForScroll() {
  mobileTwoFingerScrollY = null;
}

function updateScrollIndexThumb() {
  const scroller = $("#tableScroll");
  const rail = $("#scrollIndex");
  const thumb = $("#scrollIndexThumb");
  if (!scroller || !thumb || !rail) return;
  const maxScrollTop = Math.max(1, scroller.scrollHeight - scroller.clientHeight);
  const ratio = Math.min(1, Math.max(0, scroller.scrollTop / maxScrollTop));
  const radius = thumb.offsetHeight / 2 || 4;
  const usable = Math.max(0, rail.clientHeight - radius * 2);
  const y = radius + usable * ratio;
  thumb.style.top = `${y.toFixed(2)}px`;
  updateScrollIndexCurrentByTop(scroller, rail);
}

function updateScrollIndexCurrentByTop(scroller, rail) {
  const items = Array.from(rail.querySelectorAll(".scroll-index-item"));
  for (const item of items) {
    item.classList.remove("current");
  }
  const rows = Array.from($("#tbody")?.querySelectorAll("tr") || []);
  if (rows.length === 0) return;
  const top = scroller.scrollTop;

  // 기준: 현재 scrollTop 이하에서 가장 마지막으로 시작한 행
  // (경계값에서 이전 행이 잘못 잡히는 문제 방지)
  let currentRow = rows[0];
  for (const row of rows) {
    if (row.offsetTop <= top + 0.5) currentRow = row;
    else break;
  }
  const token = currentRow?.dataset?.scrollToken || "";
  if (!token) return;
  const current = items.find((item) => item.dataset.token === token);
  if (current) current.classList.add("current");
}

function toggleSelect(id) {
  const idx = state.selectedIds.indexOf(id);
  if (idx >= 0) state.selectedIds.splice(idx, 1);
  else state.selectedIds.push(id);
  persistSelectionToShareLink();
  render();
}

function clearMobileRowDropTarget() {
  document.querySelectorAll(".mobile-row-drop-before, .mobile-row-drop-after").forEach((el) => {
    el.classList.remove("mobile-row-drop-before", "mobile-row-drop-after");
  });
}

function cancelMobileRowDrag() {
  if (!mobileRowDragState) return;
  const row = mobileRowDragState.row;
  if (row) {
    row.classList.remove("mobile-row-dragging");
    row.style.removeProperty("--drag-dy");
  }
  clearMobileRowDropTarget();
  mobileRowDragState = null;
}

function getMobileRowDropTarget(e, dragId) {
  const hit = document.elementFromPoint(e.clientX, e.clientY);
  const target = hit?.closest("tr.mobile-reorder-row.selected-row[data-song-id]");
  if (!target) return null;
  const targetId = target.dataset.songId;
  if (!targetId || targetId === dragId) return null;
  const rect = target.getBoundingClientRect();
  const insertAfter = e.clientY > rect.top + rect.height * 0.72;
  return { target, targetId, insertAfter };
}

function startMobileRowDrag(e, row, id) {
  if (!isMobileViewport() || !state.selectMode) return;
  if (!state.selectedIds.includes(id)) return;
  if (e.pointerType === "mouse" && e.button !== 0) return;
  if (e.pointerType === "touch" && !e.isPrimary) {
    cancelMobileRowDrag();
    return;
  }
  if (!e.target.closest(".mobile-move-handle")) return;

  if (mobileRowDragState && mobileRowDragState.pointerId !== e.pointerId) {
    cancelMobileRowDrag();
  }

  mobileRowDragState = {
    id,
    row,
    pointerId: e.pointerId,
    startX: e.clientX,
    startY: e.clientY,
    dragging: false,
  };
  try {
    mobileRowDragState.row.setPointerCapture(e.pointerId);
  } catch {}
}

function moveMobileRowDrag(e) {
  if (!mobileRowDragState) return;
  if (mobileRowDragState.pointerId !== e.pointerId) return;
  if (e.pointerType === "touch" && !e.isPrimary) return;

  const dx = e.clientX - mobileRowDragState.startX;
  const dy = e.clientY - mobileRowDragState.startY;
  const absDx = Math.abs(dx);
  const absDy = Math.abs(dy);

  if (!mobileRowDragState.dragging && absDy > 14 && absDy > absDx + 4) {
    mobileRowDragState.dragging = true;
    mobileRowDragState.row.classList.add("mobile-row-dragging");
    mobileRowDragState.row.style.setProperty("--drag-dy", "0px");
  }
  if (!mobileRowDragState.dragging) return;

  mobileRowDragState.row.style.setProperty("--drag-dy", `${dy}px`);
  const drop = getMobileRowDropTarget(e, mobileRowDragState.id);
  clearMobileRowDropTarget();
  if (drop) {
    drop.target.classList.add(drop.insertAfter ? "mobile-row-drop-after" : "mobile-row-drop-before");
  }
  e.preventDefault();
}

function endMobileRowDrag(e) {
  if (!mobileRowDragState) return;
  if (mobileRowDragState.pointerId !== e.pointerId) {
    if (e.pointerType === "touch" && !e.isPrimary) cancelMobileRowDrag();
    return;
  }

  const dragId = mobileRowDragState.id;
  const dragRow = mobileRowDragState.row;
  const wasDragging = mobileRowDragState.dragging;
  const drop = wasDragging ? getMobileRowDropTarget(e, dragId) : null;

  if (wasDragging) {
    dragRow.classList.remove("mobile-row-dragging");
    dragRow.style.removeProperty("--drag-dy");
  }
  clearMobileRowDropTarget();
  try {
    dragRow.releasePointerCapture(e.pointerId);
  } catch {}
  mobileRowDragState = null;

  if (!drop) return;
  reorderSelectedByDrop(dragId, drop.targetId, drop.insertAfter);
  persistSelectionToShareLink();
  render();
}

function reorderSelectedByDrop(dragId, targetId, insertAfter) {
  const from = state.selectedIds.indexOf(dragId);
  const target = state.selectedIds.indexOf(targetId);
  if (from < 0 || target < 0 || from === target) return;
  const [picked] = state.selectedIds.splice(from, 1);
  let to = target;
  if (from < target) to -= 1;
  if (insertAfter) to += 1;
  state.selectedIds.splice(to, 0, picked);
}

function clearChipDropClasses(chips) {
  for (const el of chips.querySelectorAll(".chip")) {
    el.classList.remove("drop-before", "drop-after");
  }
}

function getChipDropTarget(e, draggingId) {
  const hit = document.elementFromPoint(e.clientX, e.clientY);
  const target = hit?.closest(".chip[data-id]");
  if (!target) return null;
  if (target.dataset.id === draggingId) return null;
  const rect = target.getBoundingClientRect();
  const insertAfter = e.clientX > rect.left + rect.width / 2;
  return { target, targetId: target.dataset.id, insertAfter };
}

function updateSelectedBar() {
  const bar = $("#selectedBar");
  const chips = $("#selectedChips");
  const clearBtn = $("#btnClearSelected");
  clearBtn.classList.remove("hidden");

  if (!state.selectMode || state.selectedIds.length === 0) {
    bar.classList.add("selected-bar-collapsed");
    chips.innerHTML = "";
    return;
  }

  bar.classList.remove("selected-bar-collapsed");
  chips.innerHTML = "";

  state.selectedIds.forEach((id, i) => {
    const song = state.songs.find(s => s.id === id);
    if (!song) return;

    const chip = document.createElement("div");
    chip.className = "chip";
    chip.dataset.id = id;
    const num = document.createElement("strong");
    num.className = "chip-num";
    num.textContent = String(i + 1);

    const title = document.createElement("span");
    title.className = "chip-text";
    title.textContent = song.title;

    chip.append(num, title);
    chip.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      if (e.target.closest("button")) return;
      chipDragState = {
        id,
        pointerId: e.pointerId,
        chip,
        startX: e.clientX,
        startY: e.clientY,
      };
      chip.classList.add("dragging");
      chip.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    chip.addEventListener("pointermove", (e) => {
      if (!chipDragState) return;
      if (chipDragState.pointerId !== e.pointerId) return;
      const dx = e.clientX - chipDragState.startX;
      const dy = e.clientY - chipDragState.startY;
      chip.style.transform = `translate(${dx}px, ${dy}px) scale(1.04)`;
      const drop = getChipDropTarget(e, chipDragState.id);
      clearChipDropClasses(chips);
      if (!drop) return;
      drop.target.classList.add(drop.insertAfter ? "drop-after" : "drop-before");
    });
    chip.addEventListener("pointerup", (e) => {
      if (!chipDragState) return;
      if (chipDragState.pointerId !== e.pointerId) return;
      const dragId = chipDragState.id;
      const drop = getChipDropTarget(e, dragId);
      chip.classList.remove("dragging");
      chip.style.transform = "";
      clearChipDropClasses(chips);
      chipDragState = null;
      if (!drop) return;
      reorderSelectedByDrop(dragId, drop.targetId, drop.insertAfter);
      persistSelectionToShareLink();
      render();
    });
    chip.addEventListener("pointercancel", () => {
      if (!chipDragState) return;
      chip.classList.remove("dragging");
      chip.style.transform = "";
      clearChipDropClasses(chips);
      chipDragState = null;
    });

    const x = document.createElement("button");
    x.textContent = "×";
    x.title = "제거";
    x.dataset.action = "remove";
    x.addEventListener("click", () => toggleSelect(id));

    chip.appendChild(x);
    chips.appendChild(chip);
  });
}

function openPreview(song) {
  previewSong = song;
  previewPartialSelectMode = false;
  previewSelectedPages = new Set();
  previewEditMode = false;
  previewEditDeletePages = new Set();
  previewEditPageOrder = [];
  $("#mTitle").textContent = song.title;
  $("#mMeta").textContent = buildPreviewMeta(song);
  $("#mEditPanel").classList.add("hidden");
  $("#modal").classList.remove("preview-edit-mode");
  $("#mEditTitle").value = song.title || "";
  $("#mEditArtist").value = song.artist || "";
  $("#mEditKey").value = song.key || "";
  $("#mEditAddPages").value = "";
  $("#mEditSong")?.classList.toggle("hidden", !canEditSong(song));
  $("#mDeleteSong")?.classList.toggle("hidden", !(state.myRole === "admin" && isRemoteSongId(song.id)));

  const img = $("#mImg");
  const pdfWrap = $("#mPdfMainWrap");
  const strip = $("#mPageStrip");
  const modal = $("#modal");
  modal.classList.remove("preview-partial-mode");
  const currentSession = ++previewSession;

  // PDF가 있으면 우선 렌더링, 없을 때만 jpg 표시
  if (song.pdfUrl) {
    previewMobileSlideMode = usePagesStackLayout();
    modal.classList.toggle("mobile-slide-mode", previewMobileSlideMode);
    previewPage = 1;
    previewTotalPages = 1;
    updatePreviewNavButtons();
    img.classList.add("hidden");
    img.src = "";
    pdfWrap.classList.toggle("hidden", previewMobileSlideMode);
    strip.classList.remove("hidden");
    strip.innerHTML = "";
    renderPdfPreview(song.pdfUrl, currentSession).catch((err) => {
      console.error(err);
      if (currentSession !== previewSession) return;
      alert("PDF 미리보기를 불러오지 못했어요.");
    });
  } else if (song.jpgUrl) {
    previewMobileSlideMode = false;
    modal.classList.remove("mobile-slide-mode");
    previewPage = 1;
    previewTotalPages = 1;
    img.src = song.jpgUrl;
    img.classList.remove("hidden");
    pdfWrap.classList.add("hidden");
    strip.classList.add("hidden");
    strip.innerHTML = "";
    updatePreviewNavButtons();
  } else {
    previewMobileSlideMode = false;
    modal.classList.remove("mobile-slide-mode");
    previewPage = 1;
    previewTotalPages = 1;
    img.classList.add("hidden");
    img.src = "";
    pdfWrap.classList.add("hidden");
    strip.classList.add("hidden");
    strip.innerHTML = "";
    updatePreviewNavButtons();
  }

  const dl = $("#mDownload");
  dl.href = song.pdfUrl;
  const safeTitle = sanitizeFilename(song.title || "score");
  dl.setAttribute("download", `${safeTitle}.pdf`);
  syncPartialDownloadButton();

  $("#modal").classList.remove("hidden");
}

function closeModal() {
  previewSession += 1;
  $("#modal").classList.add("hidden");
  $("#modal").classList.remove("mobile-slide-mode");
  $("#modal").classList.remove("preview-partial-mode");
  $("#mImg").src = "";
  const canvas = $("#mPdfMain");
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width || 0, canvas.height || 0);
  canvas.width = 0;
  canvas.height = 0;
  $("#mPdfMainWrap").classList.add("hidden");
  $("#mPageStrip").innerHTML = "";
  $("#mPageStrip").classList.add("hidden");
  previewDoc = null;
  previewPage = 1;
  previewTotalPages = 1;
  previewMobileSlideMode = false;
  previewPartialSelectMode = false;
  previewSelectedPages = new Set();
  previewEditMode = false;
  previewEditDeletePages = new Set();
  previewEditPageOrder = [];
  previewEditThumbDragState = null;
  previewEditSuppressClickUntil = 0;
  $("#mEditPanel").classList.add("hidden");
  $("#modal").classList.remove("preview-edit-mode");
  $("#mEditAddPages").value = "";
  previewSong = null;
  syncPartialDownloadButton();
  updatePreviewNavButtons();
}

// 악보 추가는 별도 페이지(add.html)
function openAddModal() {
  location.href = "./add.html";
}

function closeAddModal() {
  if (addUploadInProgress) return;
  resetAddUploadProgress();
  $("#addModal")?.classList.add("hidden");
}

function getAddSubmitButton() {
  return $("#btnSubmitAddFile");
}

function setupAddModalEnterNavigation() {
  const form = $("#addFileForm");
  if (!form) return;

  const focusOrder = ["addTitle", "addArtist", "addKey", "addFileInput"];
  const nextField = (id = "") => {
    const idx = focusOrder.indexOf(String(id || ""));
    if (idx < 0 || idx >= focusOrder.length - 1) return null;
    return document.getElementById(focusOrder[idx + 1]);
  };

  form.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
    const target = e.target;
    if (!(target instanceof HTMLElement)) return;

    const id = target.id;
    if (!focusOrder.includes(id)) return;
    if (id === "addFileInput") return;

    const next = nextField(id);
    if (!next) return;

    e.preventDefault();
    next.focus();
  });
}

function resetAddUploadProgress() {
  const wrap = $("#addUploadProgressWrap");
  const text = $("#addUploadProgressText");
  const percent = $("#addUploadProgressPercent");
  const bar = $("#addUploadProgressBar");
  wrap?.classList.add("hidden");
  if (text) text.textContent = "업로드 준비 중...";
  if (percent) percent.textContent = "0%";
  if (bar) bar.style.width = "0%";
}

function setAddUploadProgress(doneBytes, totalBytes, doneFiles, totalFiles) {
  const wrap = $("#addUploadProgressWrap");
  const text = $("#addUploadProgressText");
  const percent = $("#addUploadProgressPercent");
  const bar = $("#addUploadProgressBar");
  if (!wrap || !text || !percent || !bar) return;
  wrap.classList.remove("hidden");
  const safeTotal = Math.max(1, Number(totalBytes) || 1);
  const ratio = Math.max(0, Math.min(1, doneBytes / safeTotal));
  const pct = Math.round(ratio * 100);
  text.textContent = `업로드 중... (${doneFiles}/${totalFiles})`;
  percent.textContent = `${pct}%`;
  bar.style.width = `${pct}%`;
}

function sanitizeFilename(text) {
  return (text || "score")
    .replace(/[\\/:*?"<>|]/g, "")
    .trim() || "score";
}

const SONG_SELECT_FULL = "id, owner_id, title, artist, key, pdf_url, jpg_url, created_at, uploader_nickname, slug, status";

// Supabase(PostgREST)는 한 번에 최대 1000행만 돌려주므로 1000개씩 나눠서 모두 가져옴
const SONG_PAGE_SIZE = 1000;
async function selectAllPages(client, columns) {
  const rows = [];
  for (let from = 0; ; from += SONG_PAGE_SIZE) {
    const res = await client
      .from(SB_SONGS_TABLE)
      .select(columns)
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, from + SONG_PAGE_SIZE - 1);
    if (res.error) return res;
    rows.push(...(res.data || []));
    if (!res.data || res.data.length < SONG_PAGE_SIZE) return { data: rows, error: null };
  }
}

async function selectSongsRows(client) {
  const full = await selectAllPages(client, SONG_SELECT_FULL);
  if (!full.error) return full;
  console.warn("songs select with slug/status failed (migration 미적용?); falling back:", full.error);
  const withNickname = await selectAllPages(client, "id, owner_id, title, artist, key, pdf_url, jpg_url, created_at, uploader_nickname");
  if (!withNickname.error) return withNickname;
  console.warn("songs select with uploader_nickname failed; falling back:", withNickname.error);
  return selectAllPages(client, "id, owner_id, title, artist, key, pdf_url, jpg_url, created_at");
}

function buildPreviewMeta(song = {}) {
  const artist = String(song?.artist || "").trim();
  const key = String(song?.key || "").trim();
  const artistPart = artist || "-";
  const keyPart = key ? `${key}키` : "-";
  const status = getSongStatusLabel(song);
  return `${artistPart}ㆍ${keyPart}${status ? ` · ${status}` : ""}`;
}

async function sharePdfBlobMobile(blob, filename) {
  if (!isMobileViewport() || !navigator.share) return false;
  try {
    const file = new File([blob], filename, { type: "application/pdf" });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file] });
      return true;
    }
  } catch (err) {
    if (err?.name === "AbortError") return true;
  }
  return false;
}

async function fetchBlobSafe(url = "") {
  const target = String(url || "").trim();
  if (!target) return null;
  const res = await fetch(target, { cache: "no-store" });
  if (!res.ok) return null;
  return res.blob();
}

async function addSongToMergedPdf(pdfDoc, song) {
  const pdfBlob = await fetchBlobSafe(song?.pdfUrl);
  if (pdfBlob) {
    const bytes = await pdfBlob.arrayBuffer();
    const src = await PDFLib.PDFDocument.load(bytes);
    const pages = await pdfDoc.copyPages(src, src.getPageIndices());
    pages.forEach((p) => pdfDoc.addPage(p));
    return true;
  }

  const imageBlob = await fetchBlobSafe(song?.jpgUrl);
  if (!imageBlob) return false;

  const bytes = new Uint8Array(await imageBlob.arrayBuffer());
  const type = String(imageBlob.type || "").toLowerCase();
  const isPng = type.includes("png");
  const embedded = isPng
    ? await pdfDoc.embedPng(bytes)
    : await pdfDoc.embedJpg(bytes);
  const page = pdfDoc.addPage([embedded.width, embedded.height]);
  page.drawImage(embedded, { x: 0, y: 0, width: embedded.width, height: embedded.height });
  return true;
}

async function buildSelectedSongsMergedPdfBlob() {
  if (!window.PDFLib) throw new Error("PDFLib not loaded");
  const mergedPdf = await PDFLib.PDFDocument.create();

  for (const id of state.selectedIds) {
    const song = state.songs.find((s) => s.id === id);
    if (!song) continue;
    await addSongToMergedPdf(mergedPdf, song);
  }

  if (mergedPdf.getPageCount() === 0) return null;
  const mergedBytes = await mergedPdf.save();
  return new Blob([mergedBytes], { type: "application/pdf" });
}

function getMergedSelectedFilename() {
  const firstSong = state.selectedIds
    .map((id) => state.songs.find((s) => s.id === id))
    .find(Boolean);
  const base = firstSong?.title
    ? `${firstSong.title} 외 ${Math.max(0, state.selectedIds.length - 1)}곡`
    : "merged-sheets";
  return `${sanitizeFilename(base)}.pdf`;
}

function forceDownloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function loadImageElementFromBlob(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("failed to load image"));
    };
    img.src = url;
  });
}

async function buildSingleImagePdfBlob(imageUrl) {
  if (!imageUrl) throw new Error("no image url");
  if (!window.PDFLib) throw new Error("PDFLib not loaded");

  const res = await fetch(imageUrl, { cache: "no-store" });
  if (!res.ok) throw new Error("failed to fetch image");
  const imageBlob = await res.blob();
  const pdfDoc = await PDFLib.PDFDocument.create();
  const type = String(imageBlob.type || "").toLowerCase();

  let embeddedImage;
  let width = 0;
  let height = 0;

  if (type === "image/png") {
    const bytes = await imageBlob.arrayBuffer();
    embeddedImage = await pdfDoc.embedPng(bytes);
    width = embeddedImage.width;
    height = embeddedImage.height;
  } else if (type === "image/jpeg" || type === "image/jpg") {
    const bytes = await imageBlob.arrayBuffer();
    embeddedImage = await pdfDoc.embedJpg(bytes);
    width = embeddedImage.width;
    height = embeddedImage.height;
  } else {
    const img = await loadImageElementFromBlob(imageBlob);
    width = img.naturalWidth || img.width;
    height = img.naturalHeight || img.height;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas context not available");
    ctx.drawImage(img, 0, 0, width, height);
    const pngBlob = await canvasToBlobAsync(canvas, "image/png");
    const pngBytes = await pngBlob.arrayBuffer();
    embeddedImage = await pdfDoc.embedPng(pngBytes);
  }

  const page = pdfDoc.addPage([width, height]);
  page.drawImage(embeddedImage, { x: 0, y: 0, width, height });
  const pdfBytes = await pdfDoc.save();
  return { blob: new Blob([pdfBytes], { type: "application/pdf" }), selectedPages: [1] };
}

async function downloadZipFromEntries(entries, zipName) {
  if (!window.JSZip) throw new Error("JSZip not loaded");
  const zip = new JSZip();
  for (const entry of entries) {
    if (!entry?.name || !entry?.blob) continue;
    zip.file(entry.name, entry.blob);
  }
  const out = await zip.generateAsync({ type: "blob" });
  forceDownloadBlob(out, zipName);
}

function canvasToBlobAsync(canvas, type = "image/png", quality) {
  return new Promise((resolve, reject) => {
    if (!canvas || typeof canvas.toBlob !== "function") {
      reject(new Error("canvas toBlob not supported"));
      return;
    }
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error("failed to create blob from canvas"));
        return;
      }
      resolve(blob);
    }, type, quality);
  });
}

async function savePreviewAsImage() {
  if (!previewSong) return;
  const base = sanitizeFilename(previewSong.title || "score");
  const isWeb = !isMobileViewport();

  // 1) JPG 미리보기일 때는 원본 이미지를 저장
  if (previewSong.jpgUrl && !previewSong.pdfUrl) {
    try {
      const res = await fetch(previewSong.jpgUrl, { cache: "no-store" });
      if (!res.ok) throw new Error("failed to fetch image");
      const blob = await res.blob();
      const ext = /^image\/png$/i.test(blob.type) ? "png" : "jpg";
      if (isWeb) {
        forceDownloadBlob(blob, `${base}_1.${ext}`);
        return;
      }
      forceDownloadBlob(blob, `${base}.${ext}`);
      return;
    } catch (err) {
      console.error(err);
      alert("이미지 저장 중 오류가 발생했어요.");
      return;
    }
  }

  // 2) PDF 미리보기면 전체 페이지 또는 선택 페이지를 PNG로 저장
  try {
    if (previewDoc) {
      const selectedPages = getSelectedPdfPagesOrAll();
      const pages = selectedPages.length
        ? selectedPages
        : [Math.min(Math.max(1, previewPage || 1), previewDoc.numPages || 1)];
      const zipEntries = [];
      for (const pageNum of pages) {
        const page = await previewDoc.getPage(pageNum);
        const viewport = page.getViewport({ scale: 2 });
        const canvas = document.createElement("canvas");
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        const ctx = canvas.getContext("2d");
        await page.render({ canvasContext: ctx, viewport }).promise;
        const png = await canvasToBlobAsync(canvas, "image/png");
        if (isWeb) {
          const nextNum = zipEntries.length + 1;
          zipEntries.push({ name: `${base}_${nextNum}.png`, blob: png });
        } else {
          forceDownloadBlob(png, `${base}_p${pageNum}.png`);
        }
      }
      if (isWeb) {
        if (zipEntries.length >= 2) {
          await downloadZipFromEntries(zipEntries, `${base}.zip`);
        } else if (zipEntries.length === 1) {
          const first = zipEntries[0];
          forceDownloadBlob(first.blob, first.name);
        }
      }
      return;
    }

    const mainCanvas = $("#mPdfMain");
    if (mainCanvas && mainCanvas.width > 0 && mainCanvas.height > 0) {
      const png = await canvasToBlobAsync(mainCanvas, "image/png");
      forceDownloadBlob(png, `${base}.png`);
      return;
    }

    alert("저장할 미리보기가 없습니다.");
  } catch (err) {
    console.error(err);
    alert("이미지 저장 중 오류가 발생했어요.");
  }
}

async function buildPreviewImageFiles() {
  if (!previewSong) return [];
  const base = sanitizeFilename(previewSong.title || "score");
  const files = [];

  // JPG 미리보기: 원본 1장
  if (previewSong.jpgUrl && !previewSong.pdfUrl) {
    const res = await fetch(previewSong.jpgUrl, { cache: "no-store" });
    if (!res.ok) throw new Error("failed to fetch image");
    const blob = await res.blob();
    const ext = /^image\/png$/i.test(blob.type) ? "png" : "jpg";
    files.push(new File([blob], `${base}_1.${ext}`, { type: blob.type || `image/${ext}` }));
    return files;
  }

  // PDF 미리보기: 선택 페이지(없으면 전체)를 PNG 파일들로
  if (previewDoc) {
    const selectedPages = getSelectedPdfPagesOrAll();
    const pages = selectedPages.length
      ? selectedPages
      : [Math.min(Math.max(1, previewPage || 1), previewDoc.numPages || 1)];
    for (let i = 0; i < pages.length; i += 1) {
      const pageNum = pages[i];
      const page = await previewDoc.getPage(pageNum);
      const viewport = page.getViewport({ scale: 2 });
      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      const ctx = canvas.getContext("2d");
      await page.render({ canvasContext: ctx, viewport }).promise;
      const blob = await canvasToBlobAsync(canvas, "image/png");
      files.push(new File([blob], `${base}_${i + 1}.png`, { type: "image/png" }));
    }
    return files;
  }

  const mainCanvas = $("#mPdfMain");
  if (mainCanvas && mainCanvas.width > 0 && mainCanvas.height > 0) {
    const blob = await canvasToBlobAsync(mainCanvas, "image/png");
    files.push(new File([blob], `${base}_1.png`, { type: "image/png" }));
  }
  return files;
}

async function sharePreviewAsImage() {
  if (!previewSong) return;
  try {
    const files = await buildPreviewImageFiles();
    if (!files.length) {
      alert("공유할 이미지가 없습니다.");
      return;
    }
    if (!navigator.share) {
      const secureHint = window.isSecureContext ? "" : "\n(https 주소에서 다시 시도해 주세요.)";
      alert(`이 브라우저는 이미지 파일 공유를 지원하지 않습니다.${secureHint}`);
      return;
    }

    // 1) 우선 여러 파일 공유를 직접 시도 (Safari는 canShare가 보수적으로 false를 반환하는 경우가 있음)
    try {
      await navigator.share({
        files,
      });
      return;
    } catch (err) {
      if (err?.name === "AbortError") return;
    }

    // 2) 여러 파일이 안 되면 한 장씩 공유 시도
    if (files.length > 1) {
      alert("기기 제한으로 여러 장 동시 공유가 안 되어, 한 장씩 공유합니다.");
      for (let i = 0; i < files.length; i += 1) {
        await navigator.share({
          files: [files[i]],
        });
      }
      return;
    }

    // 3) 파일 공유 자체 미지원
    const secureHint = window.isSecureContext ? "" : "\n(https 주소에서 다시 시도해 주세요.)";
    alert(`이 브라우저는 이미지 파일 공유를 지원하지 않습니다.${secureHint}`);
  } catch (err) {
    if (err?.name === "AbortError") return;
    console.error(err);
    alert("이미지 공유 중 오류가 발생했어요.");
  }
}

async function downloadOrSharePdfUrl(pdfUrl, filename) {
  if (!pdfUrl) return;
  if (!isMobileViewport()) return;
  try {
    const res = await fetch(pdfUrl, { cache: "no-store" });
    if (!res.ok) throw new Error("failed to fetch pdf");
    const blob = await res.blob();
    const shared = await sharePdfBlobMobile(blob, filename);
    if (!shared) {
      const fallbackUrl = URL.createObjectURL(blob);
      window.open(fallbackUrl, "_blank");
      setTimeout(() => URL.revokeObjectURL(fallbackUrl), 60_000);
    }
  } catch (err) {
    console.error(err);
    window.open(pdfUrl, "_blank");
  }
}

function canShareFiles() {
  try {
    const probe = new File([new Blob(["x"])], "probe.pdf", { type: "application/pdf" });
    return !!navigator.canShare?.({ files: [probe] });
  } catch {
    return false;
  }
}

// 곡 페이지 툴바: 공유(링크/이미지/PDF) · 저장(이미지/PDF) 메뉴 항목 표시 여부
function syncPartialDownloadButton() {
  const hasSource = !!previewSong?.pdfUrl || !!previewSong?.jpgUrl;
  const usable = hasSource && !previewEditMode;
  const fileShare = usable && canShareFiles();
  const items = [
    ["#mCopyLink", !!previewSong],
    ["#mShareImage", fileShare],
    ["#mSharePdf", fileShare],
    ["#mSaveImage", usable],
    ["#mDownload", usable],
  ];
  items.forEach(([sel, on]) => {
    const el = $(sel);
    if (!el) return;
    el.classList.toggle("hidden", !on);
    if ("disabled" in el) el.disabled = !on;
  });
  // 항목이 하나도 없는 메뉴는 버튼째 숨김
  document.querySelectorAll(".action-menu").forEach((menu) => {
    const pop = getMenuPopover(menu);
    const any = !!pop && Array.from(pop.querySelectorAll(".action-item")).some((el) => !el.classList.contains("hidden"));
    menu.classList.toggle("hidden", !any);
  });
}

function syncPreviewEditSelectionUI() {
  const strip = $("#mPageStrip");
  if (!strip) return;
  const thumbs = Array.from(strip.querySelectorAll(".page-thumb[data-page]"));
  thumbs.forEach((btn) => {
    btn.classList.remove("page-thumb-edit-picked");
    if (previewEditMode) btn.setAttribute("aria-pressed", "false");
  });
}

function enterPreviewEditMode() {
  if (!previewSong) return;
  const modal = $("#modal");
  const pdfWrap = $("#mPdfMainWrap");
  previewEditMode = true;
  previewEditDeletePages = new Set();
  previewEditThumbDragState = null;
  if (previewDoc && previewDoc.numPages > 0 && (!previewEditPageOrder.length || previewEditPageOrder.length !== previewDoc.numPages)) {
    previewEditPageOrder = Array.from({ length: previewDoc.numPages }, (_, i) => i + 1);
  }
  previewPartialSelectMode = false;
  previewSelectedPages = new Set();
  $("#mEditPanel").classList.remove("hidden");
  modal?.classList.add("preview-edit-mode");
  // 편집 모드에서는 본문 1페이지 캔버스를 숨기고 썸네일 편집에 집중
  pdfWrap?.classList.add("hidden");
  previewMobileSlideMode = false;
  modal?.classList.remove("mobile-slide-mode");
  if (previewDoc) {
    renderThumbStrip(previewDoc, previewSession, false);
  }
  $("#mEditTitle").value = previewSong.title || "";
  $("#mEditArtist").value = previewSong.artist || "";
  $("#mEditKey").value = previewSong.key || "";
  $("#mEditAddPages").value = "";
  syncPartialDownloadButton();
  syncPreviewPartialSelectionUI();
  syncPreviewEditSelectionUI();
}

function exitPreviewEditMode() {
  const modal = $("#modal");
  const pdfWrap = $("#mPdfMainWrap");
  previewEditMode = false;
  previewEditDeletePages = new Set();
  previewEditPageOrder = [];
  previewEditThumbDragState = null;
  $("#mEditPanel").classList.add("hidden");
  modal?.classList.remove("preview-edit-mode");
  $("#mEditAddPages").value = "";
  if (previewDoc) {
    previewMobileSlideMode = usePagesStackLayout();
    modal?.classList.toggle("mobile-slide-mode", previewMobileSlideMode);
    if (previewMobileSlideMode) {
      pdfWrap?.classList.add("hidden");
    } else {
      pdfWrap?.classList.remove("hidden");
      renderMainPage(previewPage, previewSession).catch(() => {});
    }
    renderThumbStrip(previewDoc, previewSession, previewMobileSlideMode);
  }
  syncPartialDownloadButton();
  syncPreviewEditSelectionUI();
}

function canEditSong(song = {}) {
  if (!state.myUserId) return false;
  return state.myRole === "admin" || (!!song.ownerId && song.ownerId === state.myUserId);
}

function isRemoteSongId(id = "") {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(id));
}

async function saveSongMetaToSupabase(song, patch = {}) {
  if (!window.SB?.isConfigured()) return false;
  if (!isRemoteSongId(song?.id)) return false;
  try {
    const client = window.SB.getClient();
    const { data } = await client.auth.getSession();
    const userId = data?.session?.user?.id;
    if (!userId) return false;
    // 본인 또는 관리자만 수정 가능 (RLS: songs_update_own_or_admin)
    const { data: updated, error } = await client
      .from(SB_SONGS_TABLE)
      .update(patch)
      .eq("id", song.id)
      .select("id");
    if (!error && (!Array.isArray(updated) || !updated.length)) {
      alert("이 악보를 수정할 권한이 없어요.");
      return false;
    }
    if (error) {
      console.error("songs update 실패:", error);
      return false;
    }
    return true;
  } catch (err) {
    console.error("songs update 오류:", err);
    return false;
  }
}

async function uploadEditedPdfBlob(blob, song) {
  if (!window.SB?.isConfigured() || !isRemoteSongId(song?.id)) return null;
  try {
    const client = window.SB.getClient();
    const { data } = await client.auth.getSession();
    const userId = data?.session?.user?.id;
    if (!userId) return null;
    const file = new File([blob], `${sanitizeFilename(song.title || "score")}.pdf`, { type: "application/pdf" });
    return await uploadSongFileToSupabase(file, userId);
  } catch (err) {
    console.error("수정 PDF 업로드 실패:", err);
    return null;
  }
}

function hasPreviewEditOrderChanges() {
  if (!previewDoc || !previewEditPageOrder.length) return false;
  if (previewEditPageOrder.length !== previewDoc.numPages) return false;
  for (let i = 0; i < previewEditPageOrder.length; i += 1) {
    if (previewEditPageOrder[i] !== i + 1) return true;
  }
  return false;
}

async function buildEditedPdfFromPreview(song, addFiles) {
  if (!window.PDFLib) throw new Error("PDFLib not loaded");
  const out = await PDFLib.PDFDocument.create();

  if (song.pdfUrl) {
    const res = await fetch(song.pdfUrl, { cache: "no-store" });
    if (!res.ok) throw new Error("failed to fetch source pdf");
    const bytes = await res.arrayBuffer();
    const src = await PDFLib.PDFDocument.load(bytes);
    const defaultOrder = src.getPageIndices().map((idx) => idx + 1);
    const sourceOrder = (previewEditPageOrder.length === src.getPageCount())
      ? previewEditPageOrder
      : defaultOrder;
    const keepIndices = sourceOrder
      .map((pageNo) => pageNo - 1)
      .filter((idx) => idx >= 0 && idx < src.getPageCount());
    if (keepIndices.length) {
      const copied = await out.copyPages(src, keepIndices);
      copied.forEach((p) => out.addPage(p));
    }
  } else if (song.jpgUrl) {
    const res = await fetch(song.jpgUrl, { cache: "no-store" });
    if (res.ok) {
      const bytes = await res.arrayBuffer();
      const isPng = /\.png$/i.test(song.jpgUrl);
      const img = isPng ? await out.embedPng(bytes) : await out.embedJpg(bytes);
      const page = out.addPage([img.width, img.height]);
      page.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
    }
  }

  for (const file of addFiles) {
    const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name || "");
    const isImage = /^image\//.test(file.type) || /\.(jpg|jpeg|png|webp)$/i.test(file.name || "");
    if (!isPdf && !isImage) continue;
    const bytes = await file.arrayBuffer();
    if (isPdf) {
      const src = await PDFLib.PDFDocument.load(bytes);
      const copied = await out.copyPages(src, src.getPageIndices());
      copied.forEach((p) => out.addPage(p));
    } else {
      const isPng = /^image\/png$/i.test(file.type) || /\.png$/i.test(file.name || "");
      const img = isPng ? await out.embedPng(bytes) : await out.embedJpg(bytes);
      const page = out.addPage([img.width, img.height]);
      page.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
    }
  }

  if (out.getPageCount() === 0) throw new Error("no pages left");
  return await out.save();
}

async function applyPreviewEdit() {
  if (!previewSong) return;
  const title = $("#mEditTitle").value.trim();
  const artist = $("#mEditArtist").value.trim();
  const key = $("#mEditKey").value.trim();
  const addFiles = Array.from($("#mEditAddPages").files || []);
  if (!title) {
    alert("악보명을 입력해 주세요.");
    $("#mEditTitle").focus();
    return;
  }

  const hasPageEdit = hasPreviewEditOrderChanges() || addFiles.length > 0;
  const prevTitle = previewSong.title;
  previewSong.title = title;
  previewSong.artist = artist;
  previewSong.key = key;

  try {
    if (hasPageEdit) {
      const editedBytes = await buildEditedPdfFromPreview(previewSong, addFiles);
      const editedBlob = new Blob([editedBytes], { type: "application/pdf" });
      const remoteUrl = await uploadEditedPdfBlob(editedBlob, previewSong);
      const localUrl = remoteUrl || URL.createObjectURL(editedBlob);
      previewSong.pdfUrl = localUrl;
      previewSong.jpgUrl = "";
      $("#mDownload").href = previewSong.pdfUrl;
      $("#mDownload").setAttribute("download", `${sanitizeFilename(previewSong.title || "score")}.pdf`);
      const patch = {
        title: previewSong.title,
        artist: previewSong.artist,
        key: previewSong.key,
        pdf_url: previewSong.pdfUrl,
        jpg_url: "",
      };
      await saveSongMetaToSupabase(previewSong, patch);
    } else {
      await saveSongMetaToSupabase(previewSong, {
        title: previewSong.title,
        artist: previewSong.artist,
        key: previewSong.key,
      });
    }

    $("#mTitle").textContent = previewSong.title;
    $("#mMeta").textContent = buildPreviewMeta(previewSong);
    render();
    exitPreviewEditMode();
    openPreview(previewSong);
  } catch (err) {
    console.error(err);
    previewSong.title = prevTitle;
    alert("악보 수정 적용 중 오류가 발생했어요.");
  }
}

function syncPreviewPartialSelectionUI() {
  const strip = $("#mPageStrip");
  if (!strip) return;
  const thumbs = Array.from(strip.querySelectorAll(".page-thumb[data-page]"));
  thumbs.forEach((btn) => {
    const page = Number(btn.dataset.page);
    const picked = previewSelectedPages.has(page);
    btn.classList.toggle("page-thumb-picked", picked);
    btn.setAttribute("aria-pressed", picked ? "true" : "false");
  });
  syncPartialDownloadButton();
}

function getSelectedPdfPagesOrAll() {
  if (!previewDoc) return [];
  const total = previewDoc.numPages;
  if (!previewPartialSelectMode || previewSelectedPages.size === 0) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  return Array.from(previewSelectedPages)
    .filter((p) => Number.isInteger(p) && p >= 1 && p <= total)
    .sort((a, b) => a - b);
}

function getPdfPageSuffix(selectedPages = []) {
  if (!previewDoc || !selectedPages.length) return "";
  const total = previewDoc.numPages;
  if (selectedPages.length === total) return "";
  if (selectedPages.length === 1) return `_p${selectedPages[0]}`;
  return "_selected";
}

async function buildPdfBlobFromPreviewSelection() {
  if (!window.PDFLib) throw new Error("PDFLib not loaded");
  if (previewSong?.pdfUrl) {
    const res = await fetch(previewSong.pdfUrl, { cache: "no-store" });
    if (!res.ok) throw new Error("failed to fetch pdf");
    const bytes = await res.arrayBuffer();
    const src = await PDFLib.PDFDocument.load(bytes);
    const total = src.getPageCount();
    const selectedPages = getSelectedPdfPagesOrAll();
    const effective = selectedPages.length
      ? selectedPages
      : Array.from({ length: total }, (_, i) => i + 1);
    const indices = effective.map((p) => p - 1).filter((idx) => idx >= 0 && idx < total);
    const isFull = indices.length === total && indices.every((idx, i) => idx === i);
    if (isFull) {
      return { blob: new Blob([bytes], { type: "application/pdf" }), selectedPages: effective };
    }
    const out = await PDFLib.PDFDocument.create();
    const pages = await out.copyPages(src, indices);
    pages.forEach((p) => out.addPage(p));
    const outBytes = await out.save();
    return { blob: new Blob([outBytes], { type: "application/pdf" }), selectedPages: effective };
  }
  if (previewSong?.jpgUrl) {
    return await buildSingleImagePdfBlob(previewSong.jpgUrl);
  }
  throw new Error("no preview source");
}

async function downloadPreviewPdfBySelection() {
  if (!previewSong?.pdfUrl && !previewSong?.jpgUrl) return;
  if (!window.PDFLib) {
    alert("PDF 병합 라이브러리를 불러오지 못했어요.");
    return;
  }
  try {
    const { blob, selectedPages } = await buildPdfBlobFromPreviewSelection();
    const suffix = getPdfPageSuffix(selectedPages);
    const filename = `${sanitizeFilename(previewSong.title || "score")}${suffix}.pdf`;
    if (isMobileViewport()) {
      const shared = await sharePdfBlobMobile(blob, filename);
      if (shared) return;
    }
    forceDownloadBlob(blob, filename);
  } catch (err) {
    console.error(err);
    alert("PDF 저장 중 오류가 발생했어요.");
  }
}

async function sharePreviewPdfBySelection() {
  if (!previewSong?.pdfUrl && !previewSong?.jpgUrl) return;
  if (!window.PDFLib) {
    alert("PDF 병합 라이브러리를 불러오지 못했어요.");
    return;
  }
  try {
    const { blob, selectedPages } = await buildPdfBlobFromPreviewSelection();
    const suffix = getPdfPageSuffix(selectedPages);
    const filename = `${sanitizeFilename(previewSong.title || "score")}${suffix}.pdf`;
    const shared = await sharePdfBlobMobile(blob, filename);
    if (!shared) {
      forceDownloadBlob(blob, filename);
      alert("공유를 지원하지 않아 PDF를 파일로 저장했어요.");
    }
  } catch (err) {
    console.error(err);
    alert("PDF 공유 중 오류가 발생했어요.");
  }
}

function syncMobilePreviewActionLayout() {
  // 예전 모달용 버튼 재배치. 곡 페이지 툴바는 공유/저장 메뉴 구조라 옮길 것이 없음.
}

function toLocalSong(file, title, artist, key) {
  const url = URL.createObjectURL(file);
  const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name || "");
  const isImage = /^image\//.test(file.type) || /\.(jpg|jpeg|png|webp)$/i.test(file.name || "");
  return {
    id: `song-local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    title,
    artist,
    key,
    pdfUrl: isPdf ? url : "",
    jpgUrl: isImage ? url : "",
    uploaderNickname: String(state.myNickname || "").trim(),
    createdAt: new Date().toISOString(),
  };
}

function getBaseName(filename = "") {
  return normalizeForMeta(String(filename).replace(/\.[^.]+$/, ""));
}

function parseFilenameMeta(filename = "") {
  // expected: 곡명_아티스트_키.ext
  const base = getBaseName(filename);
  if (!base.includes("_")) {
    return { title: base, artist: "", key: "" };
  }
  const parts = base.split("_").map((x) => normalizeForMeta(x)).filter(Boolean);
  if (parts.length < 3) {
    return { title: base, artist: "", key: "" };
  }
  const key = parts[parts.length - 1] || "";
  const artist = parts[parts.length - 2] || "";
  const title = normalizeForMeta(parts.slice(0, -2).join("_"));
  return { title, artist, key };
}

function normalizeForMeta(text = "") {
  return String(text || "")
    .normalize("NFC")
    .replace(/[\\/:*?"<>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isImageFile(file) {
  if (!file) return false;
  return /^image\//.test(file.type || "") || /\.(jpg|jpeg|png|webp)$/i.test(file.name || "");
}

function convertImageFileToJpegBytes(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth || img.width || 1;
        canvas.height = img.naturalHeight || img.height || 1;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("canvas context unavailable");
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(async (blob) => {
          URL.revokeObjectURL(url);
          if (!blob) {
            reject(new Error("blob 변환 실패"));
            return;
          }
          resolve(new Uint8Array(await blob.arrayBuffer()));
        }, "image/jpeg", 0.95);
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("이미지 로드 실패"));
    };
    img.src = url;
  });
}

async function buildMergedPdfFileFromImages(files = [], nameBase = "merged-images") {
  if (!window.PDFLib) throw new Error("PDFLib not loaded");
  const pdfDoc = await PDFLib.PDFDocument.create();
  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const lower = String(file.name || "").toLowerCase();
    const isPng = (file.type || "").includes("png") || lower.endsWith(".png");
    const isJpg = (file.type || "").includes("jpeg") || lower.endsWith(".jpg") || lower.endsWith(".jpeg");

    let embedded;
    if (isPng) {
      embedded = await pdfDoc.embedPng(bytes);
    } else if (isJpg) {
      embedded = await pdfDoc.embedJpg(bytes);
    } else {
      const jpgBytes = await convertImageFileToJpegBytes(file);
      embedded = await pdfDoc.embedJpg(jpgBytes);
    }

    const page = pdfDoc.addPage([embedded.width, embedded.height]);
    page.drawImage(embedded, { x: 0, y: 0, width: embedded.width, height: embedded.height });
  }
  const pdfBytes = await pdfDoc.save();
  const safeBase = sanitizeFilename(nameBase || "merged-images");
  return new File([pdfBytes], `${safeBase}.pdf`, { type: "application/pdf" });
}

function songFromRow(row = {}) {
  return {
    id: row.id,
    slug: String(row.slug || "").trim(),
    status: String(row.status || "approved").trim(),
    ownerId: row.owner_id || "",
    title: row.title || "",
    artist: row.artist || "",
    key: row.key || "",
    pdfUrl: row.pdf_url || "",
    jpgUrl: row.jpg_url || "",
    uploaderNickname: String(row.uploader_nickname || "").trim(),
    createdAt: row.created_at || new Date().toISOString(),
  };
}

// 곡별 개별 링크: song.html?s=<slug> (slug 없으면 id)
function getSongPageUrl(song = {}) {
  const code = String(song.slug || song.id || "").trim();
  const base = new URL("./song.html", location.href);
  base.search = "";
  base.hash = "";
  base.searchParams.set("s", code);
  return base.toString();
}

function findSongByCode(code = "") {
  const c = String(code || "").trim();
  if (!c) return null;
  return state.songs.find((s) => s.slug === c) || state.songs.find((s) => s.id === c) || null;
}

function getSongStatusLabel(song = {}) {
  if (song.status === "pending") return "승인 대기";
  if (song.status === "rejected") return "반려됨";
  return "";
}

async function loadSongsFromSupabase() {
  if (!window.SB?.isConfigured()) return [];
  try {
    const client = window.SB.getClient();
    if (!client) return [];

    const { data: rows, error } = await selectSongsRows(client);

    if (error || !Array.isArray(rows)) return [];
    return rows.map(songFromRow);
  } catch (err) {
    console.error("Supabase songs 로드 오류:", err);
    return [];
  }
}

async function uploadSongFileToSupabase(file, userId) {
  const client = window.SB?.getClient?.();
  if (!client || !userId) throw new Error("Supabase session not ready");

  let ext = String(file.name || "").split(".").pop()?.toLowerCase() || "bin";
  if (!/^[a-z0-9]+$/.test(ext)) ext = "bin";
  if (!["pdf", "jpg", "jpeg", "png", "webp", "bin"].includes(ext)) ext = "bin";
  const random = Math.random().toString(36).slice(2, 8);
  // Supabase 경로 유효성 이슈를 피하기 위해 업로드 파일명은 안전한 ASCII로 고정
  const path = `${userId}/${Date.now()}_${random}.${ext}`;
  const bytes = await file.arrayBuffer();
  const blob = new Blob([bytes], { type: file.type || "application/octet-stream" });

  const { error: upErr } = await client.storage
    .from(SB_FILES_BUCKET)
    .upload(path, blob, {
      contentType: file.type || "application/octet-stream",
      upsert: false,
    });
  if (upErr) throw upErr;

  const { data: pub } = client.storage.from(SB_FILES_BUCKET).getPublicUrl(path);
  if (!pub?.publicUrl) throw new Error("public url 생성 실패");
  return pub.publicUrl;
}

function toSongRecordPayload(title, artist, key, fileUrl, file) {
  const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name || "");
  const isImage = /^image\//.test(file.type) || /\.(jpg|jpeg|png|webp)$/i.test(file.name || "");
  return {
    title,
    artist,
    key,
    pdf_url: isPdf ? fileUrl : "",
    jpg_url: isImage ? fileUrl : "",
  };
}

function normalizeMetaKey(text = "") {
  return normalizeForMeta(text).toLowerCase();
}

function buildSongDupKey(title = "", artist = "", key = "") {
  return `${normalizeMetaKey(title)}|${normalizeMetaKey(artist)}|${normalizeMetaKey(key)}`;
}

async function handleAddFileSubmit(e) {
  e.preventDefault();
  if (addUploadInProgress) return;
  const fileInput = $("#addFileInput");
  const title = normalizeForMeta($("#addTitle").value);
  const artist = normalizeForMeta($("#addArtist").value);
  const key = normalizeForMeta($("#addKey").value);
  const files = Array.from(fileInput?.files || []);

  if (!files.length) {
    alert("파일을 선택해 주세요.");
    return;
  }

  let addableFiles = [];
  for (const file of files) {
    const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name || "");
    const isImage = isImageFile(file);
    if (!isPdf && !isImage) continue;
    addableFiles.push(file);
  }

  if (!addableFiles.length) {
    alert("PDF 또는 이미지 파일만 추가할 수 있어요.");
    return;
  }

  // 여러 이미지를 한 번에 선택한 경우: 1개의 다중 페이지 PDF로 병합해서 업로드
  if (addableFiles.length > 1 && addableFiles.every((file) => isImageFile(file))) {
    if (!window.PDFLib) {
      alert("이미지 여러 장 업로드를 위해 PDF 라이브러리가 필요합니다.");
      return;
    }
    try {
      const first = addableFiles[0];
      const parsed = parseFilenameMeta(first.name);
      const mergedTitle = title || parsed.title || getBaseName(first.name) || "merged-images";
      const mergedPdfFile = await buildMergedPdfFileFromImages(addableFiles, mergedTitle);
      addableFiles = [mergedPdfFile];
    } catch (err) {
      console.error(err);
      alert("이미지 병합 중 오류가 발생했습니다.");
      return;
    }
  }

  const multiple = addableFiles.length > 1;

  // 중복 체크(제목/아티스트/키 기준)
  const existingKeySet = new Set(
    state.songs.map((song) => buildSongDupKey(song.title || "", song.artist || "", song.key || ""))
  );
  const candidateDupNames = [];
  for (const file of addableFiles) {
    const parsed = parseFilenameMeta(file.name);
    const autoTitle = parsed.title || getBaseName(file.name);
    const songTitle = multiple ? autoTitle : (title || autoTitle);
    const songArtist = multiple ? (parsed.artist || artist) : (artist || parsed.artist || "");
    const songKey = multiple ? (parsed.key || key) : (key || parsed.key || "");
    const dupKey = buildSongDupKey(songTitle, songArtist, songKey);
    if (existingKeySet.has(dupKey)) {
      candidateDupNames.push(songTitle || file.name);
    }
  }
  if (candidateDupNames.length > 0) {
    const uniqueNames = Array.from(new Set(candidateDupNames));
    const previewNames = uniqueNames.slice(0, 10);
    const extraCount = Math.max(0, uniqueNames.length - previewNames.length);
    const details = previewNames.map((name) => `- ${name}`).join("\n");
    const extraText = extraCount > 0 ? `\n외 ${extraCount}개` : "";
    const ok = window.confirm(
      `같은 파일이 이미 존재합니다. 업로드 하시겠습니까?\n\n중복 악보:\n${details}${extraText}`
    );
    if (!ok) return;
  }

  const submitBtn = getAddSubmitButton();
  const originalSubmitText = submitBtn?.textContent || "추가";
  const totalBytes = addableFiles.reduce((sum, file) => sum + (file.size || 0), 0);
  let doneBytes = 0;
  let doneFiles = 0;
  addUploadInProgress = true;
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = "업로드 중...";
  }
  setAddUploadProgress(0, totalBytes, 0, addableFiles.length);

  // Supabase 우선 저장 (팀 공용 반영)
  if (window.SB?.isConfigured()) {
    let guestSession = false;
    const client = window.SB.getClient();
    try {
      const { data } = await client.auth.getSession();
      let userId = data?.session?.user?.id;
      if (!userId) {
        // 비로그인 업로드: 이 업로드 동안만 Supabase 익명 세션을 만들고 끝나면 로그아웃.
        // 익명 사용자도 기존 RLS(본인 폴더/본인 행)로 올리고, DB 트리거가 status='pending'으로 고정.
        const { data: anon, error: anonErr } = await client.auth.signInAnonymously();
        userId = anon?.user?.id;
        if (anonErr || !userId) {
          console.error("익명 업로드 세션 실패:", anonErr);
          alert("지금은 로그인 없이 악보를 올릴 수 없어요. 로그인 후 다시 시도해 주세요.");
          addUploadInProgress = false;
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = originalSubmitText;
          }
          return;
        }
        guestSession = true;
      }

      const uploadedSongs = [];
      for (const file of addableFiles) {
        const parsed = parseFilenameMeta(file.name);
        const autoTitle = parsed.title || getBaseName(file.name);
        const songTitle = multiple ? autoTitle : (title || autoTitle);
        const songArtist = multiple ? (parsed.artist || artist) : (artist || parsed.artist || "");
        const songKey = multiple ? (parsed.key || key) : (key || parsed.key || "");
        const fileUrl = await uploadSongFileToSupabase(file, userId);
        const payload = {
          owner_id: userId,
          ...toSongRecordPayload(songTitle, songArtist, songKey, fileUrl, file),
        };
        if (!payload.pdf_url && !payload.jpg_url) continue;

        const { data: row, error } = await client
          .from(SB_SONGS_TABLE)
          .insert(payload)
          .select("*")
          .single();
        if (error) throw error;
        const uploaded = songFromRow(row);
        uploadedSongs.push(uploaded);
        doneBytes += file.size || 0;
        doneFiles += 1;
        setAddUploadProgress(doneBytes, totalBytes, doneFiles, addableFiles.length);
      }

      if (!uploadedSongs.length) {
        alert("업로드 가능한 파일이 없습니다.");
        addUploadInProgress = false;
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = originalSubmitText;
        }
        return;
      }
      state.songs = [...uploadedSongs, ...state.songs];
      addUploadInProgress = false;
      closeAddModal();
      $("#addFileForm").reset();
      render();
      if (uploadedSongs.some((song) => song.status === "pending")) {
        showToast("업로드 완료! 관리자 승인 후 모두에게 공개돼요.");
      } else {
        showToast("악보를 추가했어요.");
      }
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = originalSubmitText;
      }
      return;
    } catch (err) {
      console.error(err);
      alert("업로드에 실패했습니다. 네트워크/권한 설정을 확인해 주세요.");
      addUploadInProgress = false;
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = originalSubmitText;
      }
      return;
    } finally {
      if (guestSession) {
        try { await client.auth.signOut({ scope: "local" }); } catch {}
      }
    }
  }

  // Fallback: 기존 로컬 추가
  const addedSongs = [];
  for (const file of addableFiles) {
    const parsed = parseFilenameMeta(file.name);
    const autoTitle = parsed.title || getBaseName(file.name);
    const songTitle = multiple ? autoTitle : (title || autoTitle);
    const songArtist = multiple ? (parsed.artist || artist) : (artist || parsed.artist || "");
    const songKey = multiple ? (parsed.key || key) : (key || parsed.key || "");
    const localSong = toLocalSong(file, songTitle, songArtist, songKey);
    if (!localSong.pdfUrl && !localSong.jpgUrl) continue;
    addedSongs.push(localSong);
    doneBytes += file.size || 0;
    doneFiles += 1;
    setAddUploadProgress(doneBytes, totalBytes, doneFiles, addableFiles.length);
  }
  state.songs = [...addedSongs, ...state.songs];
  addUploadInProgress = false;
  closeAddModal();
  $("#addFileForm").reset();
  render();
  if (submitBtn) {
    submitBtn.disabled = false;
    submitBtn.textContent = originalSubmitText;
  }
}

function renderPageThumb(container, pageNumber, active, onClick, options = {}) {
  const { slideMode = false } = options;
  const item = document.createElement(slideMode ? "div" : "button");
  if (!slideMode) item.type = "button";
  item.className = `page-thumb${active ? " active" : ""}`;
  item.dataset.page = String(pageNumber);

  const canvas = document.createElement("canvas");
  canvas.className = "page-thumb-canvas";
  canvas.width = 128;
  canvas.height = 180;

  const image = document.createElement("img");
  image.className = "page-thumb-image hidden";
  image.alt = `${pageNumber}페이지 미리보기`;
  image.loading = "lazy";
  image.decoding = "async";

  const num = document.createElement("span");
  num.className = "page-thumb-num";
  num.textContent = `${pageNumber}p`;

  item.append(canvas, image, num);
  if (typeof onClick === "function") item.addEventListener("click", onClick);

  container.appendChild(item);
  return { item, canvas, image };
}

async function renderPdfPreview(pdfUrl, session) {
  if (!window.pdfjsLib) {
    alert("PDF 미리보기 라이브러리를 불러오지 못했어요.");
    return;
  }
  pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
  const loadingTask = pdfjsLib.getDocument(pdfUrl);
  const doc = await loadingTask.promise;
  if (session !== previewSession) return;

  previewDoc = doc;
  previewPage = 1;
  previewTotalPages = doc.numPages;
  previewEditPageOrder = Array.from({ length: doc.numPages }, (_, i) => i + 1);
  syncPartialDownloadButton();
  updatePreviewNavButtons();

  if (!previewMobileSlideMode) {
    await renderMainPage(1, session);
  }
  renderThumbStrip(doc, session, previewMobileSlideMode);
}

async function renderMainPage(pageNumber, session) {
  if (!previewDoc || session !== previewSession) return;
  const page = await previewDoc.getPage(pageNumber);
  if (session !== previewSession) return;

  const canvas = $("#mPdfMain");
  const containerWidth = $("#mPdfMainWrap").clientWidth - 16;
  const baseViewport = page.getViewport({ scale: 1 });
  const scale = Math.max(containerWidth / baseViewport.width, 0.1);
  const viewport = page.getViewport({ scale });
  const dpr = window.devicePixelRatio || 1;

  canvas.width = Math.floor(viewport.width * dpr);
  canvas.height = Math.floor(viewport.height * dpr);
  canvas.style.width = `${Math.floor(viewport.width)}px`;
  canvas.style.height = `${Math.floor(viewport.height)}px`;

  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  await page.render({ canvasContext: ctx, viewport }).promise;
  previewPage = pageNumber;
  syncPreviewThumbActive();
  updatePreviewNavButtons();
}

function renderThumbStrip(doc, session, slideMode = false) {
  const strip = $("#mPageStrip");
  strip.innerHTML = "";
  const sourcePageOrder = (!slideMode && previewEditMode && previewEditPageOrder.length === doc.numPages)
    ? previewEditPageOrder
    : Array.from({ length: doc.numPages }, (_, i) => i + 1);

  for (let idx = 0; idx < sourcePageOrder.length; idx += 1) {
    const pageNumber = sourcePageOrder[idx];
    const thumb = renderPageThumb(
      strip,
      pageNumber,
      !slideMode && pageNumber === previewPage,
      async () => {
        if (previewEditMode) {
          // 편집 모드에서는 탭 삭제를 사용하지 않음 (드래그 정렬 전용)
          return;
        }
        if (slideMode) return;
        if (session !== previewSession) return;
        await renderMainPage(pageNumber, session);
      },
      { slideMode }
    );
    if (!slideMode && previewEditMode) {
      thumb.item.addEventListener("pointerdown", (e) => {
        startPreviewEditThumbDrag(e, pageNumber, thumb.item);
      });
      thumb.item.addEventListener("pointermove", (e) => {
        movePreviewEditThumbDrag(e);
      });
      thumb.item.addEventListener("pointerup", (e) => {
        endPreviewEditThumbDrag(e);
      });
      thumb.item.addEventListener("pointercancel", (e) => {
        endPreviewEditThumbDrag(e);
      });
    }
    if (slideMode) thumb.item.classList.add("page-slide");
    if (slideMode) {
      thumb.canvas.classList.add("hidden");
      thumb.image.classList.remove("hidden");
      const num = thumb.item.querySelector(".page-thumb-num");
      if (num) num.classList.add("hidden");
      const badge = document.createElement("span");
      badge.className = "page-slide-badge";
      badge.textContent = `${pageNumber}/${doc.numPages}`;
      thumb.item.appendChild(badge);
    }

    const targetWidth = slideMode
      ? Math.min(Math.max(900, Math.floor(window.innerWidth * (window.devicePixelRatio || 1))), 1400)
      : 128;
    renderThumbCanvas(doc, pageNumber, thumb.canvas, session, targetWidth, thumb.image);
  }
  syncPreviewPartialSelectionUI();
  syncPreviewEditSelectionUI();
}

function reorderPreviewEditPages(dragPage, targetPage, insertAfter) {
  if (!previewDoc || !previewEditPageOrder.length) return;
  const from = previewEditPageOrder.indexOf(dragPage);
  const target = previewEditPageOrder.indexOf(targetPage);
  if (from < 0 || target < 0 || from === target) return;
  const [picked] = previewEditPageOrder.splice(from, 1);
  let to = target;
  if (from < target) to -= 1;
  if (insertAfter) to += 1;
  previewEditPageOrder.splice(to, 0, picked);
  renderThumbStrip(previewDoc, previewSession, false);
}

function clearPreviewEditThumbDropClasses() {
  const strip = $("#mPageStrip");
  if (!strip) return;
  strip.querySelectorAll(".page-thumb-drop-before, .page-thumb-drop-after").forEach((el) => {
    el.classList.remove("page-thumb-drop-before", "page-thumb-drop-after");
  });
}

function getPreviewEditThumbDropTarget(clientX, clientY, dragPage) {
  const strip = $("#mPageStrip");
  if (!strip) return null;
  const hit = document.elementFromPoint(clientX, clientY);
  const targetEl = hit?.closest(".page-thumb[data-page]");
  if (!targetEl) return null;
  const targetPage = Number(targetEl.dataset.page || "0");
  if (!targetPage || targetPage === dragPage) return null;
  const rect = targetEl.getBoundingClientRect();
  const centerX = rect.left + rect.width / 2;
  const centerY = rect.top + rect.height / 2;
  const dy = clientY - centerY;
  const dx = clientX - centerX;
  const insertAfter = Math.abs(dy) > Math.abs(dx) ? (dy > 0) : (dx > 0);
  return { targetEl, targetPage, insertAfter };
}

function startPreviewEditThumbDrag(e, pageNumber, itemEl) {
  if (!previewEditMode) return;
  if (!previewDoc || !previewEditPageOrder.length) return;
  if (e.pointerType === "mouse" && e.button !== 0) return;
  if (e.pointerType === "touch" && !e.isPrimary) return;

  previewEditThumbDragState = {
    pointerId: e.pointerId,
    pageNumber,
    itemEl,
    startX: e.clientX,
    startY: e.clientY,
    dragging: false,
  };
  try {
    itemEl.setPointerCapture(e.pointerId);
  } catch {}
}

function movePreviewEditThumbDrag(e) {
  if (!previewEditThumbDragState) return;
  if (previewEditThumbDragState.pointerId !== e.pointerId) return;
  const state = previewEditThumbDragState;
  const dx = e.clientX - state.startX;
  const dy = e.clientY - state.startY;
  const distance = Math.hypot(dx, dy);

  if (!state.dragging && distance > 8) {
    state.dragging = true;
    state.itemEl.classList.add("dragging");
  }
  if (!state.dragging) return;

  state.itemEl.style.transform = `translate(${dx}px, ${dy}px) scale(1.03)`;
  clearPreviewEditThumbDropClasses();
  const drop = getPreviewEditThumbDropTarget(e.clientX, e.clientY, state.pageNumber);
  if (drop) {
    drop.targetEl.classList.add(drop.insertAfter ? "page-thumb-drop-after" : "page-thumb-drop-before");
  }
  e.preventDefault();
}

function endPreviewEditThumbDrag(e) {
  if (!previewEditThumbDragState) return;
  if (previewEditThumbDragState.pointerId !== e.pointerId) return;
  const state = previewEditThumbDragState;
  const wasDragging = state.dragging;
  const drop = wasDragging
    ? getPreviewEditThumbDropTarget(e.clientX, e.clientY, state.pageNumber)
    : null;

  state.itemEl.classList.remove("dragging");
  state.itemEl.style.transform = "";
  clearPreviewEditThumbDropClasses();
  try {
    state.itemEl.releasePointerCapture(e.pointerId);
  } catch {}
  previewEditThumbDragState = null;

  if (!wasDragging || !drop) return;
  previewEditSuppressClickUntil = Date.now() + 280;
  reorderPreviewEditPages(state.pageNumber, drop.targetPage, drop.insertAfter);
}

async function renderThumbCanvas(doc, pageNumber, canvas, session, targetWidth = 128, imageEl = null) {
  const page = await doc.getPage(pageNumber);
  if (session !== previewSession) return;
  const baseViewport = page.getViewport({ scale: 1 });
  const scale = targetWidth / baseViewport.width;
  const viewport = page.getViewport({ scale });

  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  const ctx = canvas.getContext("2d");
  await page.render({ canvasContext: ctx, viewport }).promise;
  if (imageEl) {
    if (previewMobileSlideMode) {
      imageEl.src = canvas.toDataURL("image/png");
      imageEl.classList.remove("hidden");
      canvas.classList.add("hidden");
    } else {
      imageEl.src = "";
      imageEl.classList.add("hidden");
      canvas.classList.remove("hidden");
    }
  }
}

function syncPreviewThumbActive() {
  if (previewMobileSlideMode) return;
  const strip = $("#mPageStrip");
  if (!strip) return;
  const thumbs = Array.from(strip.querySelectorAll(".page-thumb"));
  for (const btn of thumbs) {
    const active = Number(btn.dataset.page) === previewPage;
    btn.classList.toggle("active", active);
    if (active) {
      btn.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
    }
  }
}

function updatePreviewNavButtons() {
  const prevBtn = $("#mPrevPage");
  const nextBtn = $("#mNextPage");
  if (!prevBtn || !nextBtn) return;

  const canShow = isMobileViewport() && previewTotalPages > 1 && !previewMobileSlideMode;
  prevBtn.classList.toggle("hidden", !canShow || previewPage <= 1);
  nextBtn.classList.toggle("hidden", !canShow || previewPage >= previewTotalPages);
  if (!canShow) return;
}

async function shareSingle(song) {
  // 곡별 개별 링크(song.html?s=...)를 공유. PDF 파일 자체 공유는 곡 페이지의 "PDF 공유"에서.
  const url = getSongPageUrl(song);
  const text = `${song.title}${song.artist ? ` - ${song.artist}` : ""}${song.key ? ` (${song.key})` : ""}`;
  if (navigator.share && isTouchMobileDevice()) {
    try {
      await navigator.share({ title: song.title, text, url });
      return;
    } catch (err) {
      if (err?.name === "AbortError") return;
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    showToast("링크를 복사했어요.");
  } catch {
    prompt("복사해서 공유하세요:", url);
  }
}

function showToast(message = "") {
  let toast = document.querySelector("#appToast");
  if (!toast) {
    toast = document.createElement("div");
    toast.id = "appToast";
    toast.className = "app-toast";
    toast.setAttribute("role", "status");
    toast.setAttribute("aria-live", "polite");
    document.body.appendChild(toast);
  }
  toast.textContent = message;
  toast.classList.remove("is-visible");
  void toast.offsetWidth;
  toast.classList.add("is-visible");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => toast.classList.remove("is-visible"), 2400);
}

function buildShareLinkFromSelected(pkgMeta = {}) {
  // share.html?ids=... 형태로 링크 구성
  const params = new URLSearchParams();
  params.set("ids", state.selectedIds.join(","));
  const pickedSongs = state.selectedIds
    .map((id) => state.songs.find((s) => s.id === id))
    .filter(Boolean)
    .map((s) => ({
      id: s.id,
      title: s.title || "",
      artist: s.artist || "",
      key: s.key || "",
      pdfUrl: s.pdfUrl || "",
    }))
    .filter((s) => s.id && s.pdfUrl);
  if (pickedSongs.length) {
    try {
      const json = JSON.stringify(pickedSongs);
      let binary = "";
      if (typeof TextEncoder !== "undefined") {
        const bytes = new TextEncoder().encode(json);
        bytes.forEach((b) => { binary += String.fromCharCode(b); });
      } else {
        // iOS 구버전 호환: UTF-8 바이트 문자열 변환
        binary = unescape(encodeURIComponent(json));
      }
      const payload = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
      params.set("data", payload);
    } catch (err) {
      console.warn("share payload encode 실패:", err);
    }
  }
  const pkg = String(pkgMeta.pkgName || "").trim();
  const memo = String(pkgMeta.memo || "").trim();
  const by = String(state.myNickname || "").trim();
  if (pkg) params.set("pkg", pkg);
  if (memo) params.set("memo", memo);
  if (by) params.set("by", by);
  return `${location.origin}${location.pathname.replace(/index\.html?$/,"").replace(/\/$/,"/")}share.html?${params.toString()}`;
}

async function getCurrentUserNickname() {
  if (!window.SB?.isConfigured()) return "";
  try {
    const client = window.SB.getClient();
    if (!client) return "";
    const { data } = await client.auth.getSession();
    const session = data?.session;
    if (!session) return "";
    const nickname = String(
      session.user?.user_metadata?.nickname ||
      ""
    ).trim();
    return nickname;
  } catch {
    return "";
  }
}

async function initMyInfoModal() {
  const btnMyInfo = $("#btnMyInfo");
  if (!btnMyInfo) return;
  if (!window.SB?.isConfigured()) return;
  const client = window.SB.getClient();
  if (!client) return;

  const { data } = await client.auth.getSession();
  const session = data?.session || null;
  if (!session) return;

  const nickname = String(
    session.user?.user_metadata?.nickname ||
    "-"
  );
  state.myNickname = nickname;
  btnMyInfo.href = "./my-info.html";
  btnMyInfo.classList.remove("hidden");
}

async function savePackageToVault(pkgMeta, link) {
  const safeName = String(pkgMeta?.pkgName || "").trim() || "이름 없는 콘티";

  if (window.SB?.isConfigured()) {
    try {
      const client = window.SB.getClient();
      if (client) {
        const { data } = await client.auth.getSession();
        const userId = data?.session?.user?.id;
        if (userId) {
          const { error } = await client.from("packages").insert({
            owner_id: userId,
            vault: "all",
            name: safeName,
            url: link,
          });
          if (!error) return true;
          console.error("Supabase 콘티 저장 실패:", error);
          alert("콘티 저장에 실패했습니다.");
          return false;
        }
      }
    } catch (err) {
      console.error("Supabase 콘티 저장 오류:", err);
      alert("콘티 저장 중 오류가 발생했습니다.");
      return false;
    }
  }
  return false;
}

function openPackageCreateDialog() {
  const modal = $("#packageModal");
  const form = $("#packageForm");
  const input = $("#packageNameInput");
  const memoInput = $("#packageMemoInput");
  const closeBtn = $("#btnClosePackageModal");
  const submitBtn = $("#btnSubmitPackage");
  if (!modal || !form || !input) return Promise.resolve({ pkgName: "" });

  return new Promise((resolve) => {
    const updateSubmitState = () => {
      const hasPkgName = input.value.trim().length > 0;
      if (submitBtn) submitBtn.disabled = !hasPkgName;
    };

    const closeWith = (value) => {
      modal.classList.add("hidden");
      form.removeEventListener("submit", onSubmit);
      closeBtn?.removeEventListener("click", onCancel);
      modal.removeEventListener("click", onBackdrop);
      input.removeEventListener("input", onChange);
      memoInput?.removeEventListener("input", onChange);
      resolve(value);
    };

    const onSubmit = (e) => {
      e.preventDefault();
      const pkgName = input.value.trim();
      if (!pkgName) {
        input.setCustomValidity("콘티 이름은 필수입니다.");
        input.reportValidity();
        input.focus();
        return;
      }
      input.setCustomValidity("");
      closeWith({
        pkgName,
        memo: memoInput?.value.trim() || "",
      });
    };
    const onCancel = () => closeWith(null);
    const onBackdrop = (e) => {
      const target = e.target;
      if (target instanceof HTMLElement && target.hasAttribute("data-close-package")) {
        onCancel();
      }
    };
    const onChange = () => {
      input.setCustomValidity("");
      updateSubmitState();
    };

    input.value = "";
    input.setCustomValidity("");
    if (memoInput) memoInput.value = "";
    updateSubmitState();
    modal.classList.remove("hidden");
    input.focus();

    form.addEventListener("submit", onSubmit);
    input.addEventListener("input", onChange);
    memoInput?.addEventListener("input", onChange);
    closeBtn?.addEventListener("click", onCancel);
    modal.addEventListener("click", onBackdrop);
  });
}

function persistSelectionToShareLink() {
  // 선택된 ids를 URL에도 반영(새로고침해도 유지)
  const url = new URL(location.href);
  if (state.selectedIds.length) url.searchParams.set("ids", state.selectedIds.join(","));
  else url.searchParams.delete("ids");
  history.replaceState({}, "", url.toString());
}

function hydrateSelectionFromUrl() {
  const url = new URL(location.href);
  const ids = (url.searchParams.get("ids") || "").split(",").map(s => s.trim()).filter(Boolean);
  // 존재하는 것만
  state.selectedIds = ids.filter(id => state.songs.some(s => s.id === id));
}

// 공유/저장 메뉴: 누르면 버튼 위로 떠오르는 작은 메뉴. 바깥 클릭·Esc·스크롤·항목 선택 시 닫힘
// 메뉴 요소는 <body>로 옮겨 둔다 (툴바의 backdrop-filter 아래에 있으면 악보 캔버스에 가려짐)
function getMenuPopover(menu) {
  const id = menu.querySelector(".action-trigger")?.getAttribute("aria-controls");
  return id ? document.getElementById(id) : null;
}

function bindActionMenus() {
  const menus = Array.from(document.querySelectorAll(".action-menu"));
  menus.forEach((menu) => {
    const pop = getMenuPopover(menu);
    if (pop && pop.parentElement !== document.body) document.body.appendChild(pop);
  });
  const closeAll = (except = null) => {
    menus.forEach((menu) => {
      if (menu === except) return;
      getMenuPopover(menu)?.classList.add("hidden");
      menu.querySelector(".action-trigger")?.setAttribute("aria-expanded", "false");
      menu.classList.remove("is-open");
    });
  };
  const place = (trigger, pop) => {
    const r = trigger.getBoundingClientRect();
    const half = Math.max(pop.offsetWidth, 168) / 2;
    const center = Math.min(Math.max(r.left + r.width / 2, half + 8), window.innerWidth - half - 8);
    pop.style.left = `${center}px`;
    pop.style.bottom = `${window.innerHeight - r.top + 12}px`;
  };
  menus.forEach((menu) => {
    const trigger = menu.querySelector(".action-trigger");
    const pop = getMenuPopover(menu);
    if (!trigger || !pop) return;
    trigger.addEventListener("click", (e) => {
      e.stopPropagation();
      const willOpen = pop.classList.contains("hidden");
      closeAll(menu);
      pop.classList.toggle("hidden", !willOpen);
      menu.classList.toggle("is-open", willOpen);
      trigger.setAttribute("aria-expanded", willOpen ? "true" : "false");
      if (willOpen) {
        place(trigger, pop);
        pop.querySelector(".action-item:not(.hidden)")?.focus({ preventScroll: true });
      }
    });
    pop.addEventListener("click", (e) => {
      e.stopPropagation();
      if (e.target.closest(".action-item")) closeAll();
    });
  });
  document.addEventListener("click", () => closeAll());
  window.addEventListener("resize", () => closeAll());
  window.addEventListener("scroll", () => closeAll(), { passive: true });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && menus.some((m) => m.classList.contains("is-open"))) {
      e.stopImmediatePropagation();
      closeAll();
    }
  }, true);
}

// 곡 페이지는 화면 크기와 상관없이 모든 페이지를 세로로 이어서 보여줌 (가로 넘기기 X)
function usePagesStackLayout() {
  return isSongPage() || isMobileViewport();
}

// 악보 추가 페이지 (로그인 없이도 가능, 모든 업로드는 관리자 승인 후 공개)
function initAddPage() {
  resetAddUploadProgress();
  bindArtistAutocomplete("#addArtist", "#addArtistSuggest");
  setupAddModalEnterNavigation();
  $("#addFileForm")?.addEventListener("submit", handleAddFileSubmit);
  $("#btnAddBack")?.addEventListener("click", () => {
    if (addUploadInProgress) return;
    let fromSite = false;
    try {
      fromSite = !!document.referrer && new URL(document.referrer).origin === location.origin && history.length > 1;
    } catch {}
    if (fromSite) history.back();
    else location.href = "./index.html";
  });
  $("#addTitle")?.focus();
}

function isSongPage() {
  return document.body?.dataset?.page === "song";
}

function leaveSongPage() {
  // 목록에서 들어왔으면 뒤로가기(스크롤 위치 유지), 링크로 바로 들어왔으면 목록으로
  let fromList = false;
  try {
    fromList = !!document.referrer && new URL(document.referrer).origin === location.origin && history.length > 1;
  } catch {}
  if (fromList) history.back();
  else location.href = "./index.html";
}

function renderSongNotFound() {
  document.title = "악보를 찾을 수 없어요";
  const empty = $("#songEmpty");
  $("#modal")?.classList.add("hidden");
  empty?.classList.remove("hidden");
}

async function initSongPage() {
  bindPreviewControls();
  bindArtistAutocomplete("#mEditArtist", "#mEditArtistSuggest");
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !previewEditMode) leaveSongPage();
  });
  window.addEventListener("resize", () => {
    syncMobilePreviewActionLayout();
    updatePreviewNavButtons();
    if (!previewDoc || previewMobileSlideMode) return;
    renderMainPage(previewPage, previewSession).catch(() => {});
  });
  $("#mCopyLink")?.addEventListener("click", () => {
    if (previewSong) shareSingle(previewSong);
  });
  bindActionMenus();

  const code = new URL(location.href).searchParams.get("s") || "";
  const song = findSongByCode(code);
  if (!song) {
    renderSongNotFound();
    return;
  }
  document.title = `${song.title}${song.key ? ` (${song.key})` : ""} · 꿈꾸는교회 악보함`;
  // 옛 id 링크로 들어왔으면 주소창을 slug 링크로 정리
  if (song.slug && code !== song.slug) {
    history.replaceState({}, "", getSongPageUrl(song));
  }
  syncMobilePreviewActionLayout();
  openPreview(song);
}

function bindPreviewControls() {
  if (!$("#modal")) return;
  $("#modal").addEventListener("click", (e) => {
    if (e.target?.closest?.("[data-close]")) leaveSongPage();
  });
  $("#mPrevPage").addEventListener("click", async () => {
    if (!previewDoc) return;
    if (previewPage <= 1) return;
    const session = previewSession;
    await renderMainPage(previewPage - 1, session);
  });
  $("#mNextPage").addEventListener("click", async () => {
    if (!previewDoc) return;
    if (previewPage >= previewTotalPages) return;
    const session = previewSession;
    await renderMainPage(previewPage + 1, session);
  });
  $("#mEditSong").addEventListener("click", async () => {
    if (!previewSong) return;
    if (previewEditMode) {
      exitPreviewEditMode();
    } else {
      const user = await requireLoggedInAction("악보 수정은 로그인 후 사용할 수 있습니다.");
      if (!user) return;
      enterPreviewEditMode();
    }
  });
  $("#mDeleteSong")?.addEventListener("click", async () => {
    const song = previewSong;
    if (!song || state.myRole !== "admin" || !isRemoteSongId(song.id)) return;
    if (!confirm(`'${song.title}' 악보를 삭제할까요? 되돌릴 수 없어요.`)) return;
    const btn = $("#mDeleteSong");
    btn.disabled = true;
    try {
      const client = window.SB.getClient();
      const { data, error } = await client.from(SB_SONGS_TABLE).delete().eq("id", song.id).select("id");
      if (error || !data?.length) throw error || new Error("삭제된 행 없음");
      location.replace("./index.html");
    } catch (err) {
      console.error(err);
      alert("삭제하지 못했어요. 관리자 권한을 확인해 주세요.");
      btn.disabled = false;
    }
  });
  $("#mEditCancel").addEventListener("click", () => {
    exitPreviewEditMode();
  });
  $("#mEditApply").addEventListener("click", () => {
    applyPreviewEdit().catch((err) => {
      console.error(err);
      alert("악보 수정 적용 중 오류가 발생했어요.");
    });
  });
  $("#mDownload").addEventListener("click", async (e) => {
    e.preventDefault();
    await downloadPreviewPdfBySelection();
  });
  $("#mSharePdf").addEventListener("click", () => {
    sharePreviewPdfBySelection().catch((err) => {
      console.error(err);
      alert("PDF 공유 중 오류가 발생했어요.");
    });
  });
  $("#mSaveImage").addEventListener("click", () => {
    savePreviewAsImage().catch((err) => {
      console.error(err);
      alert("이미지 저장 중 오류가 발생했어요.");
    });
  });
  $("#mShareImage").addEventListener("click", () => {
    sharePreviewAsImage().catch((err) => {
      console.error(err);
      alert("이미지 공유 중 오류가 발생했어요.");
    });
  });
}

async function init() {
  let songs = [];
  try {
    const res = await fetch("./songs.json", { cache: "no-store" });
    if (res.ok) songs = await res.json();
  } catch (err) {
    console.warn("songs.json 로드 실패:", err);
  }
  const remoteSongs = await loadSongsFromSupabase();
  if (window.SB?.isConfigured()) {
    try {
      const client = window.SB.getClient();
      const { data } = await client.auth.getSession();
      const userId = data?.session?.user?.id;
      if (userId) {
        state.myUserId = userId;
        const nicknameFromSession = String(
          data?.session?.user?.user_metadata?.nickname ||
          ""
        ).trim();
        if (nicknameFromSession) state.myNickname = nicknameFromSession;
        const { data: profile } = await client
          .from("profiles")
          .select("role")
          .eq("id", userId)
          .maybeSingle();
        state.myRole = String(profile?.role || "all").toLowerCase();
      }
    } catch (err) {
      console.error("profile role 로드 실패:", err);
    }
  }

  // id 없으면 생성(안전)
  const baseSongs = songs.map((s, i) => ({
    id: s.id || `song-${String(i+1).padStart(3,"0")}`,
    title: s.title || "",
    artist: s.artist || "",
    key: s.key || "",
    pdfUrl: s.pdfUrl || s.file || "",
    jpgUrl: s.jpgUrl || "",
    uploaderNickname: s.uploaderNickname || "",
    createdAt: s.createdAt || new Date().toISOString(),
  }));
  const merged = [...remoteSongs, ...baseSongs];
  const dedup = [];
  const seen = new Set();
  for (const song of merged) {
    if (!song?.id || seen.has(song.id)) continue;
    seen.add(song.id);
    dedup.push(song);
  }
  state.songs = dedup;
  state.favoriteIds = loadFavoriteIds();
  state.favoriteIds = new Set(
    Array.from(state.favoriteIds).filter((id) => state.songs.some((song) => song.id === id))
  );
  saveFavoriteIds();
  state.favoritesOnly = document.body?.dataset?.page === "favorite";

  if (isSongPage()) {
    await initSongPage();
    return;
  }
  if (document.body?.dataset?.page === "add") {
    initAddPage();
    return;
  }

  hydrateSelectionFromUrl();
  syncSortOptionsByViewport();
  renderSortDropdownFromSelect();

  // controls
  const qInput = $("#q");
  const clearSearchBtn = $("#btnClearSearch");
  const syncSearchClearButton = () => {
    const hasText = (qInput.value || "").trim().length > 0;
    clearSearchBtn.classList.toggle("hidden", !hasText);
  };
  qInput.addEventListener("input", () => {
    syncSearchClearButton();
    render();
  });
  clearSearchBtn.addEventListener("click", () => {
    qInput.value = "";
    syncSearchClearButton();
    qInput.focus();
    render();
  });
  syncSearchClearButton();
  $("#sort").addEventListener("change", () => {
    renderSortDropdownFromSelect();
    render();
  });
  $("#sortTrigger").addEventListener("click", (e) => {
    e.stopPropagation();
    toggleSortMenu();
  });
  $("#sortMenu").addEventListener("click", (e) => e.stopPropagation());
  document.addEventListener("click", closeSortMenu);
  $("#tableScroll").addEventListener("scroll", updateScrollIndexThumb);
  const rail = $("#scrollIndex");
  rail?.addEventListener("pointerdown", startScrollIndexDrag);
  rail?.addEventListener("pointermove", moveScrollIndexDrag);
  rail?.addEventListener("pointerup", endScrollIndexDrag);
  rail?.addEventListener("pointercancel", endScrollIndexDrag);
  document.addEventListener("wheel", routeMobileWheelToTableScroll, { passive: false, capture: true });
  document.addEventListener("touchstart", onMobileTouchStartForScroll, { passive: true, capture: true });
  document.addEventListener("touchmove", onMobileTouchMoveForScroll, { passive: false, capture: true });
  document.addEventListener("touchend", onMobileTouchEndForScroll, { passive: true, capture: true });
  document.addEventListener("touchcancel", onMobileTouchEndForScroll, { passive: true, capture: true });

  $("#btnSelectMode").addEventListener("click", () => {
    state.selectMode = !state.selectMode;
    $("#btnSelectMode").textContent = state.selectMode ? "선택 취소" : "선택";
    render();
  });

  $("#btnClearSelected").addEventListener("click", () => {
    state.selectedIds = [];
    persistSelectionToShareLink();
    render();
  });

  $("#btnShareSelected").addEventListener("click", async () => {
    if (!state.selectMode || state.selectedIds.length === 0) return;
    if (!window.PDFLib) {
      alert("PDF 병합 라이브러리를 불러오지 못했어요.");
      return;
    }

    const btn = $("#btnShareSelected");
    const prevText = btn.textContent;
    btn.disabled = true;
    btn.textContent = "병합 중...";

    try {
      const blob = await buildSelectedSongsMergedPdfBlob();
      if (!blob) {
        alert("병합할 악보가 없습니다.");
        return;
      }

      const filename = getMergedSelectedFilename();
      const shared = await sharePdfBlobMobile(blob, filename);
      if (!shared) {
        forceDownloadBlob(blob, filename);
      }
    } catch (err) {
      console.error(err);
      alert("악보 병합/공유 중 오류가 발생했어요.");
    } finally {
      btn.textContent = prevText;
      render();
    }
  });

  $("#btnMergeSelected").addEventListener("click", async () => {
    if (isMobileViewport()) {
      openAddModal();
      return;
    }
    if (!state.selectMode || state.selectedIds.length === 0) return;
    if (!window.PDFLib) {
      alert("PDF 병합 라이브러리를 불러오지 못했어요.");
      return;
    }

    const popup = window.open("", "_blank");
    const btn = $("#btnMergeSelected");
    const prevText = btn.textContent;
    btn.disabled = true;
    btn.textContent = "병합 중...";

    try {
      const blob = await buildSelectedSongsMergedPdfBlob();
      if (!blob) {
        if (popup) popup.close();
        alert("병합할 PDF가 없습니다.");
        return;
      }
      
      const blobUrl = URL.createObjectURL(blob);

      if (popup) {
        popup.location.href = blobUrl;
      } else {
        window.open(blobUrl, "_blank");
      }
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
    } catch (err) {
      if (popup) popup.close();
      console.error(err);
      alert("PDF 병합 중 오류가 발생했어요.");
    } finally {
      btn.textContent = prevText;
      render();
    }
  });

  $("#btnAddFile")?.addEventListener("click", openAddModal);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      $("#myInfoModal")?.classList.add("hidden");
    }
  });
  window.addEventListener("resize", () => {
    const prev = $("#sort").value;
    syncSortOptionsByViewport();
    renderSortDropdownFromSelect();
    if (prev !== $("#sort").value) render();
    syncMobilePreviewActionLayout();
    updatePreviewNavButtons();
    syncScrollIndexOffset();
    renderScrollIndex();
    updateScrollIndexThumb();
  });

  // 예전 링크(index.html?add=1)는 악보 추가 페이지로
  if (new URL(location.href).searchParams.get("add") === "1") {
    location.replace("./add.html");
    return;
  }

  render();
  initMyInfoModal().catch((err) => {
    console.error("my info 초기화 실패:", err);
  });
}

function buildShareMessage(ids, link) {
  const items = ids.map((id, idx) => {
    const s = state.songs.find(x => x.id === id);
    if (!s) return null;
    return `${idx+1}. ${s.title} (${s.key}) - ${s.artist}`;
  }).filter(Boolean);

  return `이번 주 악보 공유합니다 🙌
${items.join("\n")}

링크(선택 목록): ${link}
`;
}

init().catch(err => {
  console.error(err);
  alert("초기화 중 오류가 발생했습니다. 콘솔 로그를 확인해 주세요.");
});

// 1. 이벤트 저장 함수 정의
async function trackEvent(eventType, eventData = {}) {
  const client = window.SB?.getClient?.();
  if (!client) {
    console.warn("Supabase client가 없어 통계 전송을 건너뜁니다.");
    return;
  }

  try {
    const { error } = await client
      .from("site_events")
      .insert([
        {
          session_id: `session-${Date.now()}`,
          event_type: eventType,
          metadata: eventData,
        },
      ]);

    if (error) {
      console.warn("통계 전송 실패:", error);
    }
  } catch (err) {
    console.warn("통계 전송 오류:", err);
  }
}

// 2. 실행: 페이지 접속 시 자동으로 기록
// (HTML이 다 로드된 후 실행되도록 약간의 지연을 주거나 바로 실행)
window.addEventListener('DOMContentLoaded', () => {
  trackEvent("page_view", {
    path: window.location.pathname,
    title: document.title,
  });
});
