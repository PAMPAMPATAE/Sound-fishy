import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getFirestore, doc, setDoc, getDoc, updateDoc, onSnapshot, arrayUnion
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { CARD_DATABASE, buildShuffledDeck } from "./cards.js";

const FIREBASE_CONFIG = {
  apiKey: "AIzaSyB2KdoQjylHJnFLo6lHsxGiXXljC3eJPOI",
  authDomain: "muffin-time-38f76.firebaseapp.com",
  projectId: "muffin-time-38f76",
  storageBucket: "muffin-time-38f76.firebasestorage.app",
  messagingSenderId: "287896975103",
  appId: "1:287896975103:web:44849b70b002e7e6927eca"
};

const app = initializeApp(FIREBASE_CONFIG);
const db = getFirestore(app);

let myPlayerId = localStorage.getItem("muffin_uid") || ("p_" + Math.random().toString(36).slice(2, 9));
localStorage.setItem("muffin_uid", myPlayerId);

let currentRoomId = null;
let roomData = null;
let unsubscribeRoom = null;
let pendingCardIndex = null;
let pendingActionType = null;
let winCountdownInterval = null;
let lastSeenPlayEventId = null;

const TARGETED_EFFECTS = new Set([
  "target_discard_1", "target_discard_2", "target_discard_3", "target_discard_4", "target_discard_5",
  "target_discard_half", "target_discard_1_draw_2", "target_discard_2_draw_1",
  "target_draw_1", "target_draw_2", "target_draw_3", "target_draw_1_me_1",
  "me_draw_1_target_2", "me_draw_2_target_1", "me_draw_2_target_discard_1", "me_discard_2_target_3",
  "steal_1", "steal_2", "steal_4", "steal_1_draw_1", "steal_1_destroy_1_trap",
  "steal_2_if_has_trap", "discard_3_steal_3", "trade_1_for_2",
  "swap_hand", "split_hand_even", "swap_1_random", "swap_2_random", "match_target_count", "draw_up_to_target_max4",
  "destroy_traps", "steal_trap", "target_destroy_1_trap", "bounce_target_traps", "defuse_and_draw",
  "give_1", "give_2", "give_3", "give_all_hand",
  "banana_slip", "target_reroll_1", "target_gives_everyone_1",
  "me_and_target_draw_1", "me_and_target_draw_2", "me_and_target_discard_3",
  "me_discard_2_destroy_traps", "shuffle_target_hand_to_deck"
]);

function drawFromDeck(deck, discard, count) {
  const drawn = [];
  let currentDeck = [...deck];
  let currentDiscard = [...discard];

  for (let i = 0; i < count; i++) {
    if (currentDeck.length === 0) {
      if (currentDiscard.length === 0) break;
      currentDeck = [...currentDiscard];
      currentDiscard = [];
      for (let k = currentDeck.length - 1; k > 0; k--) {
        const j = Math.floor(Math.random() * (k + 1));
        [currentDeck[k], currentDeck[j]] = [currentDeck[j], currentDeck[k]];
      }
    }
    drawn.push(currentDeck.pop());
  }
  return { drawn, deck: currentDeck, discard: currentDiscard };
}

function addLogEntry(logs, text) {
  const time = new Date().toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  return [...(logs || []), `[${time}] ${text}`].slice(-30);
}

function showView(viewId) {
  ["homeView", "lobbyView", "gameView"].forEach(id => {
    document.getElementById(id).classList.add("hidden");
  });
  document.getElementById(viewId).classList.remove("hidden");
}

function toggleRulesModal() {
  document.getElementById("rulesModal").classList.toggle("hidden");
}

function openInspectCardModal(card) {
  if (!card) return;
  const styleMap = {
    action:  { bg: "bg-sky-100", badge: "bg-sky-400", label: "🔵 การ์ดแอคชั่น (Action)" },
    trap:    { bg: "bg-emerald-100", badge: "bg-emerald-400", label: "🟢 การ์ดกับดัก (Trap)" },
    counter: { bg: "bg-rose-100", badge: "bg-rose-400", label: "🔴 การ์ดแก้ทาง (Counter)" }
  };
  const st = styleMap[card.type] || styleMap.action;

  const typeEl = document.getElementById("inspectCardType");
  typeEl.className = `px-3 py-0.5 rounded-full border-2 border-zinc-900 text-xs font-extrabold text-zinc-900 ${st.badge}`;
  typeEl.textContent = st.label;

  document.getElementById("inspectCardBody").className = `rounded-xl comic-border-sm p-4 space-y-2 text-zinc-900 ${st.bg}`;
  document.getElementById("inspectCardEmoji").textContent = card.emoji;
  document.getElementById("inspectCardTitle").textContent = card.title;
  document.getElementById("inspectCardDesc").textContent = card.desc;
  document.getElementById("inspectCardModal").classList.remove("hidden");
}

function showGlobalPlayedEvent(ev) {
  if (!ev || !ev.id || ev.id === lastSeenPlayEventId) return;
  lastSeenPlayEventId = ev.id;

  const styleMap = {
    action:  { bg: "bg-sky-100", badge: "bg-sky-400", label: "🔵 การ์ดแอคชั่น" },
    trap:    { bg: "bg-emerald-100", badge: "bg-emerald-400", label: "💥 เปิดกับดัก!" },
    counter: { bg: "bg-rose-100", badge: "bg-rose-400", label: "🔴 การ์ดแก้ทาง" }
  };
  const st = styleMap[ev.cardType] || styleMap.action;

  const badgeEl = document.getElementById("globalPlayedBadge");
  badgeEl.className = `px-3 py-1 rounded-full border-2 border-zinc-900 text-xs font-extrabold uppercase text-zinc-900 ${st.badge}`;
  badgeEl.textContent = ev.isTrapSpring ? "💥 กับดักทำงาน!" : st.label;

  document.getElementById("globalPlayedActor").textContent = ev.isTrapSpring
    ? `🪤 ${ev.actorName} เปิดกับดัก!`
    : `🃏 ${ev.actorName} เล่นการ์ด`;
  document.getElementById("globalPlayedTarget").textContent = ev.targetName
    ? `🎯 เป้าหมาย: ${ev.targetName}`
    : "🌐 เป้าหมาย: ทุกคน / ตัวเอง";

  document.getElementById("globalPlayedCardVisual").className = `rounded-xl comic-border-sm p-4 space-y-2 text-zinc-900 ${st.bg}`;
  document.getElementById("globalPlayedEmoji").textContent = ev.emoji;
  document.getElementById("globalPlayedTitle").textContent = ev.title;
  document.getElementById("globalPlayedDesc").textContent = ev.desc;
  document.getElementById("globalPlayedModal").classList.remove("hidden");
}

async function createRoom() {
  const name = document.getElementById("playerNameInput").value.trim();
  if (!name) return alert("กรุณาใส่ชื่อเล่นก่อนสร้างห้อง!");

  const btn = document.getElementById("createRoomBtn");
  btn.disabled = true;
  try {
    const code = Math.random().toString(36).slice(2, 7).toUpperCase();
    await setDoc(doc(db, "muffin_rooms", code), {
      roomId: code,
      hostId: myPlayerId,
      status: "lobby",
      players: [{ id: myPlayerId, name, hand: [], traps: [] }],
      turnIndex: 0,
      hasPlayedActionThisTurn: false,
      deck: [],
      discard: [],
      lastPlayedEvent: null,
      winClaim: null,
      winnerName: null,
      logs: [`สร้างห้อง ${code} เรียบร้อยแล้ว`]
    });
    subscribeToRoom(code);
  } catch (err) {
    alert("สร้างห้องไม่สำเร็จ: " + (err.message || err));
  } finally {
    btn.disabled = false;
  }
}

async function joinRoom() {
  const name = document.getElementById("playerNameInput").value.trim();
  const code = document.getElementById("roomCodeInput").value.trim().toUpperCase();
  if (!name) return alert("กรุณาใส่ชื่อเล่นก่อนเข้าห้อง!");
  if (code.length < 4) return alert("กรุณากรอกรหัสห้องให้ถูกต้อง!");

  const btn = document.getElementById("joinRoomBtn");
  btn.disabled = true;
  try {
    const roomRef = doc(db, "muffin_rooms", code);
    const snap = await getDoc(roomRef);
    if (!snap.exists()) return alert("ไม่พบห้องหมายเลขนี้!");

    const data = snap.data();
    if (!data.players.some(p => p.id === myPlayerId)) {
      if (data.status !== "lobby") return alert("เกมในห้องนี้เริ่มไปแล้ว!");
      if (data.players.length >= 8) return alert("ห้องเต็มแล้ว (สูงสุด 8 คน)!");
      await updateDoc(roomRef, {
        players: arrayUnion({ id: myPlayerId, name, hand: [], traps: [] }),
        logs: addLogEntry(data.logs, `${name} เข้าร่วมห้อง!`)
      });
    }
    subscribeToRoom(code);
  } catch (err) {
    alert("เข้าห้องไม่สำเร็จ: " + (err.message || err));
  } finally {
    btn.disabled = false;
  }
}

function leaveRoom() {
  if (unsubscribeRoom) unsubscribeRoom();
  currentRoomId = null;
  roomData = null;
  lastSeenPlayEventId = null;
  document.getElementById("roomHeaderInfo").classList.add("hidden");
  document.getElementById("globalPlayedModal").classList.add("hidden");
  showView("homeView");
}

function subscribeToRoom(code) {
  currentRoomId = code;
  lastSeenPlayEventId = null;
  document.getElementById("roomHeaderInfo").classList.remove("hidden");
  document.getElementById("displayRoomCode").textContent = code;

  if (unsubscribeRoom) unsubscribeRoom();
  let isInitialSnapshot = true;

  unsubscribeRoom = onSnapshot(doc(db, "muffin_rooms", code), (snapshot) => {
    if (!snapshot.exists()) return;
    roomData = snapshot.data();

    if (isInitialSnapshot) {
      isInitialSnapshot = false;
      if (roomData.lastPlayedEvent?.id) lastSeenPlayEventId = roomData.lastPlayedEvent.id;
    } else if (roomData.lastPlayedEvent) {
      showGlobalPlayedEvent(roomData.lastPlayedEvent);
    }
    renderGameState();
  }, (err) => {
    alert("เชื่อมต่อห้องแบบเรียลไทม์ขัดข้อง: " + (err.message || err));
  });
}

async function startGame() {
  if (!roomData || roomData.hostId !== myPlayerId || roomData.players.length < 2) return;

  let deck = buildShuffledDeck();
  const updatedPlayers = roomData.players.map(p => {
    const res = drawFromDeck(deck, [], 5);
    deck = res.deck;
    return { ...p, hand: res.drawn, traps: [] };
  });

  await updateDoc(doc(db, "muffin_rooms", currentRoomId), {
    status: "playing",
    players: updatedPlayers,
    deck,
    discard: [],
    turnIndex: 0,
    hasPlayedActionThisTurn: false,
    lastPlayedEvent: null,
    winClaim: null,
    winnerName: null,
    logs: addLogEntry([], `🎮 เริ่มเกมด้วยสำรับ ${CARD_DATABASE.length} ใบ! เทิร์นแรกเป็นของ ${updatedPlayers[0].name}`)
  });
}

function renderGameState() {
  if (!roomData) return;

  if (roomData.status === "lobby") {
    showView("lobbyView");
    document.getElementById("lobbyRoomCode").textContent = roomData.roomId;
    document.getElementById("lobbyPlayerCount").textContent = roomData.players.length;
    document.getElementById("lobbyPlayersList").innerHTML = roomData.players.map(p => `
      <div class="bg-white text-zinc-900 px-3 py-2 rounded-lg border-2 border-zinc-900 font-bold flex items-center justify-between text-sm">
        <span>👤 ${p.name} ${p.id === myPlayerId ? "(คุณ)" : ""}</span>
        ${p.id === roomData.hostId ? '<span class="text-xs bg-amber-300 px-1.5 py-0.5 rounded border border-zinc-900">👑 โฮสต์</span>' : ""}
      </div>
    `).join("");

    const isHost = roomData.hostId === myPlayerId;
    document.getElementById("hostControls").classList.toggle("hidden", !isHost);
    document.getElementById("guestWaitingMsg").classList.toggle("hidden", isHost);
    document.getElementById("startGameBtn").disabled = roomData.players.length < 2;
    return;
  }

  showView("gameView");
  const me = roomData.players.find(p => p.id === myPlayerId);
  const currentTurnPlayer = roomData.players[roomData.turnIndex];
  const isMyTurn = currentTurnPlayer?.id === myPlayerId && roomData.status === "playing";
  const canDrawThisTurn = isMyTurn && !roomData.hasPlayedActionThisTurn;

  const isFinished = roomData.status === "finished";
  document.getElementById("gameOverBanner").classList.toggle("hidden", !isFinished);
  document.getElementById("winnerNameDisplay").textContent = roomData.winnerName || "---";
  document.getElementById("restartGameBtn").classList.toggle("hidden", !(isFinished && roomData.hostId === myPlayerId));

  handleWinClaimUI(me);

  const badge = document.getElementById("turnIndicatorBadge");
  badge.textContent = isMyTurn ? "🔥 เทิร์นของคุณแล้ว!" : `⏳ เทิร์นของ: ${currentTurnPlayer?.name || "-"}`;
  badge.className = isMyTurn
    ? "bg-pink-400 text-zinc-900 px-3 py-0.5 rounded-full comic-border-sm text-xs font-extrabold animate-pulse"
    : "bg-amber-200 text-zinc-900 px-3 py-0.5 rounded-full comic-border-sm text-xs font-extrabold";

  document.getElementById("deckCount").textContent = roomData.deck.length;

  const discardBox = document.getElementById("discardPileBox");
  if (roomData.discard?.length > 0) {
    const topCard = roomData.discard[roomData.discard.length - 1];
    const bgMap = { action: "bg-sky-200", trap: "bg-emerald-200", counter: "bg-rose-200" };
    discardBox.className = `cursor-pointer hover:scale-105 transition-transform w-32 h-36 rounded-xl comic-border-sm ${bgMap[topCard.type]} text-zinc-900 flex flex-col items-center justify-center p-2 text-center`;
    discardBox.innerHTML = `<span class="text-[10px] font-bold">ทิ้งล่าสุด</span><span class="text-2xl my-0.5">${topCard.emoji}</span><span class="font-extrabold text-xs line-clamp-2">${topCard.title}</span>`;
  } else {
    discardBox.className = "w-32 h-36 rounded-xl border-2 border-dashed border-zinc-400 bg-zinc-100 flex flex-col items-center justify-center p-2 text-center";
    discardBox.innerHTML = `<span class="text-xs text-zinc-400 font-bold">กองทิ้งว่างเปล่า</span>`;
  }

  const logBox = document.getElementById("gameLogBox");
  logBox.innerHTML = (roomData.logs || []).map(l => `<div>${l}</div>`).join("");
  logBox.scrollTop = logBox.scrollHeight;

  document.getElementById("opponentsContainer").innerHTML = roomData.players
    .filter(p => p.id !== myPlayerId)
    .map(p => {
      const isTheirTurn = currentTurnPlayer?.id === p.id;
      const danger10 = p.hand.length === 10;
      return `
        <div class="rounded-xl p-2.5 border-2 ${isTheirTurn ? "border-pink-500 bg-pink-50 ring-2 ring-pink-300 text-zinc-900" : "border-zinc-900 bg-zinc-50"} flex flex-col justify-between gap-1.5">
          <div class="flex items-center justify-between">
            <span class="font-extrabold text-sm truncate">👤 ${p.name}</span>
            <span class="px-2 py-0.5 rounded-full text-xs font-extrabold ${danger10 ? "bg-red-600 text-white animate-bounce" : "bg-zinc-900 text-white"}">🃏 ${p.hand.length} ใบ</span>
          </div>
          <div class="text-xs">กับดัก: ${p.traps.length ? p.traps.map(() => `<span class="bg-emerald-400 text-zinc-900 border border-zinc-900 px-1.5 rounded font-bold text-[10px]">🪤 ลับ</span>`).join(" ") : '<span class="text-zinc-400">ไม่มี</span>'}</div>
        </div>
      `;
    }).join("");

  const myTrapsEl = document.getElementById("myTrapsContainer");
  document.getElementById("myTrapCount").textContent = me.traps.length;
  myTrapsEl.innerHTML = me.traps.length === 0
    ? `<span class="text-xs text-zinc-500 italic">ยังไม่ได้วางกับดัก</span>`
    : me.traps.map((t, idx) => `
      <div class="bg-white text-zinc-900 border-2 border-zinc-900 rounded-xl px-2.5 py-1.5 flex items-center gap-2">
        <div data-inspect-trap="${idx}" class="inspect-trap-area cursor-pointer flex items-center gap-2">
          <span class="text-lg">${t.emoji}</span>
          <div class="text-xs max-w-[160px]"><div class="font-extrabold truncate">${t.title}</div></div>
        </div>
        ${roomData.status === "playing" ? `<button type="button" data-trap-idx="${idx}" class="spring-trap-btn bg-emerald-400 hover:bg-emerald-500 text-zinc-900 font-extrabold text-xs px-2 py-1 rounded-lg border border-zinc-900">💥 เปิด!</button>` : ""}
      </div>
    `).join("");

  document.getElementById("drawDeckBtn").disabled = !canDrawThisTurn;
  document.getElementById("endTurnDrawBtn").classList.toggle("hidden", !(isMyTurn && !roomData.hasPlayedActionThisTurn));
  document.getElementById("passTurnBtn").classList.toggle("hidden", !(isMyTurn && roomData.hasPlayedActionThisTurn));
  document.getElementById("muffinWinBtn").classList.toggle("hidden", !(roomData.status === "playing" && me.hand.length === 10 && !roomData.winClaim));

  const handBadge = document.getElementById("myHandBadge");
  handBadge.textContent = `${me.hand.length} / 10 ใบ`;
  handBadge.className = me.hand.length === 10
    ? "bg-pink-600 text-white px-2.5 py-0.5 rounded-full text-xs font-extrabold animate-bounce"
    : "bg-zinc-900 text-white px-2.5 py-0.5 rounded-full text-xs font-extrabold";

  document.getElementById("myHandContainer").innerHTML = me.hand.length === 0
    ? `<div class="w-full text-center text-zinc-400 font-bold py-10">ไม่มีการ์ดบนมือเลย!</div>`
    : me.hand.map((card, idx) => {
      const styleMap = {
        action:  { bg: "bg-sky-100", header: "bg-sky-400", label: "แอคชั่น" },
        trap:    { bg: "bg-emerald-100", header: "bg-emerald-400", label: "กับดัก" },
        counter: { bg: "bg-rose-100", header: "bg-rose-400", label: "แก้ทาง" }
      };
      const st = styleMap[card.type];
      let canPlay = false;
      let btnLabel = "รอเทิร์นคุณ";

      if (roomData.status === "playing") {
        if (card.type === "counter") { canPlay = true; btnLabel = "⚡ ใช้ขัดขวาง"; }
        else if (card.type === "trap" && isMyTurn && me.traps.length < 3) { canPlay = true; btnLabel = "🪤 วางหมอบ"; }
        else if (card.type === "action" && isMyTurn && !roomData.hasPlayedActionThisTurn) { canPlay = true; btnLabel = "▶️ ใช้การ์ด"; }
      }

      return `
        <div class="card-hover flex-shrink-0 w-44 rounded-xl comic-border-sm ${st.bg} flex flex-col justify-between overflow-hidden">
          <div data-inspect-hand="${idx}" class="inspect-hand-area cursor-pointer flex-1">
            <div class="${st.header} text-zinc-900 border-b-2 border-zinc-900 px-2.5 py-1 flex justify-between items-center">
              <span class="text-[11px] font-extrabold">${st.label}</span>
              <span>${card.emoji}</span>
            </div>
            <div class="p-2.5">
              <h4 class="font-extrabold text-sm leading-snug mb-1">${card.title}</h4>
              <p class="text-xs opacity-90 leading-relaxed">${card.desc}</p>
            </div>
          </div>
          <div class="p-2 pt-0">
            <button type="button" data-card-idx="${idx}" ${canPlay ? "" : "disabled"} class="play-hand-btn w-full bg-white text-zinc-900 font-extrabold text-xs py-1.5 rounded-lg border-2 border-zinc-900">${btnLabel}</button>
          </div>
        </div>
      `;
    }).join("");
}

function handleWinClaimUI(me) {
  const banner = document.getElementById("winClaimBanner");
  const confirmArea = document.getElementById("confirmWinArea");
  if (winCountdownInterval) { clearInterval(winCountdownInterval); winCountdownInterval = null; }

  if (!roomData.winClaim || roomData.status !== "playing") {
    banner.classList.add("hidden");
    return;
  }
  const claimant = roomData.players.find(p => p.id === roomData.winClaim.playerId);
  if (!claimant || claimant.hand.length !== 10) {
    banner.classList.add("hidden");
    return;
  }

  banner.classList.remove("hidden");
  document.getElementById("winClaimantName").textContent = roomData.winClaim.playerName;
  const tick = () => {
    const rem = Math.max(0, Math.ceil((roomData.winClaim.expiresAt - Date.now()) / 1000));
    document.getElementById("winTimerText").textContent = rem;
    confirmArea.classList.toggle("hidden", !(rem <= 0 && roomData.winClaim.playerId === myPlayerId));
    if (rem <= 0) clearInterval(winCountdownInterval);
  };
  tick();
  winCountdownInterval = setInterval(tick, 300);
}

async function claimMuffinTimeWin() {
  const me = roomData.players.find(p => p.id === myPlayerId);
  if (!me || me.hand.length !== 10) return;
  await updateDoc(doc(db, "muffin_rooms", currentRoomId), {
    winClaim: { playerId: myPlayerId, playerName: me.name, expiresAt: Date.now() + 10000 },
    logs: addLogEntry(roomData.logs, `🧁🚨 ${me.name} ตะโกนว่า "ได้เวลาคัพเค้ก!"`)
  });
}

async function confirmWinVictory() {
  const claimant = roomData.players.find(p => p.id === roomData.winClaim?.playerId);
  if (!claimant || claimant.hand.length !== 10) return;
  await updateDoc(doc(db, "muffin_rooms", currentRoomId), {
    status: "finished",
    winnerName: claimant.name,
    winClaim: null,
    logs: addLogEntry(roomData.logs, `👑🎉 ${claimant.name} ชนะเกม!`)
  });
}

async function handleDrawCardTurn() {
  if (!roomData || roomData.status !== "playing" || roomData.hasPlayedActionThisTurn) return;
  const meIdx = roomData.players.findIndex(p => p.id === myPlayerId);
  if (meIdx !== roomData.turnIndex) return;

  const players = structuredClone(roomData.players);
  const res = drawFromDeck(roomData.deck, roomData.discard, 1);
  if (res.drawn[0]) players[meIdx].hand.push(res.drawn[0]);
  const nextTurn = (roomData.turnIndex + 1) % players.length;

  await updateDoc(doc(db, "muffin_rooms", currentRoomId), {
    players, deck: res.deck, discard: res.discard, turnIndex: nextTurn, hasPlayedActionThisTurn: false,
    logs: addLogEntry(roomData.logs, `📥 ${players[meIdx].name} จั่ว 1 ใบ -> เทิร์นของ ${players[nextTurn].name}`)
  });
}

async function handlePassTurn() {
  const meIdx = roomData.players.findIndex(p => p.id === myPlayerId);
  if (meIdx !== roomData.turnIndex) return;
  const nextTurn = (roomData.turnIndex + 1) % roomData.players.length;
  await updateDoc(doc(db, "muffin_rooms", currentRoomId), {
    turnIndex: nextTurn, hasPlayedActionThisTurn: false,
    logs: addLogEntry(roomData.logs, `⏭️ ${roomData.players[meIdx].name} จบเทิร์น -> เทิร์นของ ${roomData.players[nextTurn].name}`)
  });
}

function openTargetModal(card) {
  document.getElementById("targetModalTitle").textContent = `${card.emoji} ${card.title}`;
  document.getElementById("targetModalDesc").textContent = card.desc;
  document.getElementById("targetPlayersList").innerHTML = roomData.players
    .filter(p => p.id !== myPlayerId)
    .map(p => `<button type="button" data-target-id="${p.id}" class="confirm-target-btn w-full bg-amber-100 hover:bg-amber-300 text-zinc-900 border-2 border-zinc-900 rounded-xl px-4 py-2.5 font-extrabold flex justify-between"><span>👤 ${p.name}</span><span>🃏 ${p.hand.length} | 🪤 ${p.traps.length}</span></button>`)
    .join("");
  document.getElementById("targetModal").classList.remove("hidden");
}

function closeTargetModal() {
  document.getElementById("targetModal").classList.add("hidden");
  pendingCardIndex = null;
  pendingActionType = null;
}

async function onSelectHandCard(cardIdx) {
  const me = roomData.players.find(p => p.id === myPlayerId);
  const card = me?.hand?.[cardIdx];
  if (!card) return;

  if (card.type === "trap") {
    const players = structuredClone(roomData.players);
    const meIdx = players.findIndex(p => p.id === myPlayerId);
    const [placed] = players[meIdx].hand.splice(cardIdx, 1);
    players[meIdx].traps.push(placed);
    await updateDoc(doc(db, "muffin_rooms", currentRoomId), {
      players, logs: addLogEntry(roomData.logs, `🪤 ${me.name} วางกับดักหมอบ 1 ใบ!`)
    });
    return;
  }

  if (TARGETED_EFFECTS.has(card.effect)) {
    pendingCardIndex = cardIdx;
    pendingActionType = "play_hand";
    openTargetModal(card);
  } else {
    await executeCardEffect(cardIdx, "play_hand", null);
  }
}

async function triggerTrap(trapIdx) {
  const me = roomData.players.find(p => p.id === myPlayerId);
  const trap = me?.traps?.[trapIdx];
  if (!trap) return;
  if (TARGETED_EFFECTS.has(trap.effect)) {
    pendingCardIndex = trapIdx;
    pendingActionType = "spring_trap";
    openTargetModal(trap);
  } else {
    await executeCardEffect(trapIdx, "spring_trap", null);
  }
}

async function executeCardEffect(cardIdx, mode, targetId) {
  const players = structuredClone(roomData.players);
  let deck = [...roomData.deck];
  let discard = [...roomData.discard];
  const n = players.length;
  const meIdx = players.findIndex(p => p.id === myPlayerId);
  const targetIdx = targetId ? players.findIndex(p => p.id === targetId) : -1;
  const me = players[meIdx];
  const target = targetIdx >= 0 ? players[targetIdx] : null;
  const nextIdx = (meIdx + 1) % n;
  const prevIdx = (meIdx - 1 + n) % n;

  const [card] = mode === "play_hand" ? me.hand.splice(cardIdx, 1) : me.traps.splice(cardIdx, 1);
  discard.push(card);

  const giveDraw = (p, c) => { if (p && c > 0) { const r = drawFromDeck(deck, discard, c); deck = r.deck; discard = r.discard; p.hand.push(...r.drawn); } };
  const randDiscard = (p, c) => { for (let i = 0; i < c && p?.hand.length; i++) discard.push(p.hand.splice(Math.floor(Math.random() * p.hand.length), 1)[0]); };
  const randTransfer = (a, b, c) => { for (let i = 0; i < c && a?.hand.length && b; i++) b.hand.push(a.hand.splice(Math.floor(Math.random() * a.hand.length), 1)[0]); };
  const destroyTraps = (p, c) => { for (let i = 0; i < c && p?.traps.length; i++) discard.push(p.traps.splice(Math.floor(Math.random() * p.traps.length), 1)[0]); };

  switch (card.effect) {
    case "draw_1": giveDraw(me, 1); break;
    case "draw_2": giveDraw(me, 2); break;
    case "draw_3": giveDraw(me, 3); break;
    case "draw_4": giveDraw(me, 4); break;
    case "target_draw_1": giveDraw(target, 1); break;
    case "target_draw_2": giveDraw(target, 2); break;
    case "target_draw_3": giveDraw(target, 3); break;
    case "target_discard_1": randDiscard(target, 1); break;
    case "target_discard_2": randDiscard(target, 2); break;
    case "target_discard_3": randDiscard(target, 3); break;
    case "target_discard_4": randDiscard(target, 4); break;
    case "target_discard_5": randDiscard(target, 5); break;
    case "target_discard_half": if (target) randDiscard(target, Math.floor(target.hand.length / 2)); break;
    case "steal_1": randTransfer(target, me, 1); break;
    case "steal_2": randTransfer(target, me, 2); break;
    case "steal_4": randTransfer(target, me, 4); break;
    case "give_1": randTransfer(me, target, 1); break;
    case "give_2": randTransfer(me, target, 2); break;
    case "give_3": randTransfer(me, target, 3); break;
    case "swap_hand": if (target) [me.hand, target.hand] = [target.hand, me.hand]; break;
    case "destroy_traps": if (target) { discard.push(...target.traps); target.traps = []; } break;
    case "destroy_all_traps": players.forEach(p => { discard.push(...p.traps); p.traps = []; }); break;
    case "everyone_draw_1": players.forEach(p => giveDraw(p, 1)); break;
    case "everyone_discard_1": players.forEach(p => randDiscard(p, 1)); break;
    case "everyone_discard_2": players.forEach(p => randDiscard(p, 2)); break;
    case "others_discard_1": players.forEach((p, i) => { if (i !== meIdx) randDiscard(p, 1); }); break;
    case "banana_slip": randDiscard(target, 1); giveDraw(me, 1); break;
    case "target_reroll_1": randDiscard(target, 1); giveDraw(target, 1); break;
    case "defuse_and_draw": if (target) { discard.push(...target.traps); target.traps = []; } giveDraw(me, 1); break;
    case "target_destroy_1_trap": destroyTraps(target, 1); break;
    case "target_draw_1_me_1":
    case "me_and_target_draw_1": giveDraw(target, 1); giveDraw(me, 1); break;
    case "me_draw_2_target_1": giveDraw(me, 2); giveDraw(target, 1); break;
    case "swap_1_random":
      if (target && me.hand.length && target.hand.length) {
        const i = Math.floor(Math.random() * me.hand.length);
        const j = Math.floor(Math.random() * target.hand.length);
        [me.hand[i], target.hand[j]] = [target.hand[j], me.hand[i]];
      }
      break;
    case "retrieve_discard_1":
      if (discard.length > 1) me.hand.push(discard.splice(discard.length - 2, 1)[0]);
      break;
    case "steal_trap":
      if (target?.traps.length) me.hand.push(target.traps.splice(Math.floor(Math.random() * target.traps.length), 1)[0]);
      break;
    case "target_discard_2_me_draw_1": randDiscard(target, 2); giveDraw(me, 1); break;
    case "pass_hand_next": [me.hand, players[nextIdx].hand] = [players[nextIdx].hand, me.hand]; break;
    case "pass_hand_prev": [me.hand, players[prevIdx].hand] = [players[prevIdx].hand, me.hand]; break;
    default: giveDraw(me, 1); break;
  }

  let updatedWinClaim = roomData.winClaim;
  if (updatedWinClaim && players.find(p => p.id === updatedWinClaim.playerId)?.hand.length !== 10) {
    updatedWinClaim = null;
  }

  await updateDoc(doc(db, "muffin_rooms", currentRoomId), {
    players,
    deck,
    discard,
    winClaim: updatedWinClaim,
    hasPlayedActionThisTurn: (mode === "play_hand" && card.type === "action") ? true : roomData.hasPlayedActionThisTurn,
    lastPlayedEvent: {
      id: "ev_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
      actorId: myPlayerId,
      actorName: me.name,
      targetName: target?.name || null,
      isTrapSpring: mode === "spring_trap",
      cardType: card.type,
      emoji: card.emoji,
      title: card.title,
      desc: card.desc
    },
    logs: addLogEntry(roomData.logs, `${mode === "spring_trap" ? "💥 เปิดกับดัก" : "🃏 เล่นการ์ด"}: ${me.name} ใช้ [${card.title}]${target ? ` ใส่ ${target.name}` : ""}`)
  });
}

// Theme toggle (per-player localStorage)
const themeBtn = document.getElementById("themeToggleBtn");
function applyTheme(isDark) {
  document.body.classList.toggle("dark-theme", isDark);
  themeBtn.textContent = isDark ? "☀️ โหมดสว่าง" : "🌙 โหมดมืด";
  localStorage.setItem("muffin_theme", isDark ? "dark" : "light");
}
applyTheme(localStorage.getItem("muffin_theme") === "dark");
themeBtn.addEventListener("click", () => applyTheme(!document.body.classList.contains("dark-theme")));

// Bind UI events
document.getElementById("createRoomBtn").addEventListener("click", createRoom);
document.getElementById("joinRoomBtn").addEventListener("click", joinRoom);
document.getElementById("leaveRoomBtn").addEventListener("click", leaveRoom);
document.getElementById("startGameBtn").addEventListener("click", startGame);
document.getElementById("restartGameBtn").addEventListener("click", startGame);
document.getElementById("drawDeckBtn").addEventListener("click", handleDrawCardTurn);
document.getElementById("endTurnDrawBtn").addEventListener("click", handleDrawCardTurn);
document.getElementById("passTurnBtn").addEventListener("click", handlePassTurn);
document.getElementById("muffinWinBtn").addEventListener("click", claimMuffinTimeWin);
document.getElementById("confirmWinBtn").addEventListener("click", confirmWinVictory);
document.getElementById("cancelTargetBtn").addEventListener("click", closeTargetModal);
document.getElementById("openRulesBtn").addEventListener("click", toggleRulesModal);
document.getElementById("closeRulesTopBtn").addEventListener("click", toggleRulesModal);
document.getElementById("closeRulesBottomBtn").addEventListener("click", toggleRulesModal);
document.getElementById("closeInspectTopBtn").addEventListener("click", () => document.getElementById("inspectCardModal").classList.add("hidden"));
document.getElementById("closeInspectBottomBtn").addEventListener("click", () => document.getElementById("inspectCardModal").classList.add("hidden"));
document.getElementById("closeGlobalPlayedBtn").addEventListener("click", () => document.getElementById("globalPlayedModal").classList.add("hidden"));
document.getElementById("discardPileBox").addEventListener("click", () => {
  if (roomData?.discard?.length) openInspectCardModal(roomData.discard[roomData.discard.length - 1]);
});
document.getElementById("copyRoomBtn").addEventListener("click", () => {
  if (currentRoomId) { navigator.clipboard?.writeText(currentRoomId); alert("คัดลอกรหัสห้อง " + currentRoomId + " แล้ว!"); }
});

document.addEventListener("click", async (e) => {
  const handBtn = e.target.closest(".play-hand-btn");
  if (handBtn && !handBtn.disabled) return onSelectHandCard(Number(handBtn.dataset.cardIdx));
  const trapBtn = e.target.closest(".spring-trap-btn");
  if (trapBtn) return triggerTrap(Number(trapBtn.dataset.trapIdx));
  const inspectTrap = e.target.closest(".inspect-trap-area");
  if (inspectTrap && roomData) {
    const me = roomData.players.find(p => p.id === myPlayerId);
    return openInspectCardModal(me?.traps?.[Number(inspectTrap.dataset.inspectTrap)]);
  }
  const inspectHand = e.target.closest(".inspect-hand-area");
  if (inspectHand && roomData) {
    const me = roomData.players.find(p => p.id === myPlayerId);
    return openInspectCardModal(me?.hand?.[Number(inspectHand.dataset.inspectHand)]);
  }
  const targetBtn = e.target.closest(".confirm-target-btn");
  if (targetBtn) {
    const idx = pendingCardIndex;
    const mode = pendingActionType;
    const targetId = targetBtn.dataset.targetId;
    closeTargetModal();
    await executeCardEffect(idx, mode, targetId);
  }
});