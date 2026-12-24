import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import type { ClientToServerEvents, GameMode, MatchEmoji, MatchView, RoomSummary, ServerToClientEvents, TileStatus } from '../../shared/types';

type GameSocket = Socket<ServerToClientEvents, ClientToServerEvents>;
const LETTER_ROWS = ['QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM'];
const KEY_RANK: Record<TileStatus, number> = { absent: 1, present: 2, correct: 3 };
const EMOJI_POSITION_KEY = 'termo-emoji-button-position';
const EMOJI_USAGE_KEY = 'termo-emoji-usage';
const REACTION_EMOJIS = [
  { emoji: '😀', label: 'Feliz' }, { emoji: '😂', label: 'Rindo' }, { emoji: '😍', label: 'Adorei' },
  { emoji: '🎉', label: 'Comemoração' }, { emoji: '👏', label: 'Palmas' }, { emoji: '🔥', label: 'Fogo' },
  { emoji: '💯', label: 'Perfeito' }, { emoji: '😮', label: 'Surpreso' }, { emoji: '😢', label: 'Triste' },
  { emoji: '🤔', label: 'Pensando' }, { emoji: '😎', label: 'Confiante' }, { emoji: '🙌', label: 'Uhuu' },
  { emoji: '💀', label: 'Morri' },
];
const SESSION_KEY = 'termo-room-session';
interface RoomSession { playerId: string; resumeToken: string; code: string }
interface EmojiButtonPosition { left: number; top: number }

function readRoomSession(): RoomSession | null {
  try {
    const saved = localStorage.getItem(SESSION_KEY);
    const legacy = saved ? null : sessionStorage.getItem(SESSION_KEY);
    const value = saved ?? legacy;
    if (!value) return null;
    const session = JSON.parse(value) as RoomSession;
    if (!session.playerId || !session.resumeToken || !session.code) return null;
    if (legacy) localStorage.setItem(SESSION_KEY, legacy);
    return session;
  } catch { return null; }
}

export function App() {
  const socket = useMemo<GameSocket>(() => io({ autoConnect: false }), []);
  const [theme, setTheme] = useState<'dark' | 'light'>(() =>
    localStorage.getItem('termo-theme') === 'light' ? 'light' : 'dark',
  );
  const [match, setMatch] = useState<MatchView | null>(null);
  const matchRef = useRef<MatchView | null>(match);
  const scrollToTop = useCallback(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  }, []);
  const [name, setName] = useState(() => localStorage.getItem('termo-name') ?? '');
  const [roomCode, setRoomCode] = useState(() => new URLSearchParams(window.location.search).get('room')?.toUpperCase().slice(0, 5) ?? '');
  const [draft, setDraft] = useState('');
  const [activeTile, setActiveTile] = useState(0);
  const [invalidGuessAt, setInvalidGuessAt] = useState(0);
  const invalidGuessAtRef = useRef(0);
  const [notice, setNotice] = useState('');
  const noticeTimerRef = useRef<number | null>(null);
  const showNotice = useCallback((message: string) => {
    setNotice(message);
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => { setNotice(''); noticeTimerRef.current = null; }, 2800);
  }, []);
  const clearNotice = useCallback(() => {
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = null;
    setNotice('');
  }, []);
  const [remaining, setRemaining] = useState(180);
  const [battleCountdown, setBattleCountdown] = useState(0);
  const [roomEmojis, setRoomEmojis] = useState<MatchEmoji[]>([]);
  const [emojiTrayOpen, setEmojiTrayOpen] = useState(false);
  const [emojiButtonPosition, setEmojiButtonPosition] = useState<EmojiButtonPosition | null>(() => {
    try {
      const saved = localStorage.getItem(EMOJI_POSITION_KEY);
      const position = saved ? JSON.parse(saved) as Partial<EmojiButtonPosition> : null;
      return position && Number.isFinite(position.left) && Number.isFinite(position.top) ? { left: position.left!, top: position.top! } : null;
    } catch { return null; }
  });
  const [emojiUsage, setEmojiUsage] = useState<Record<string, number>>(() => {
    try {
      const saved = localStorage.getItem(EMOJI_USAGE_KEY);
      const stored = saved ? JSON.parse(saved) as Record<string, unknown> : {};
      const allowed = new Set(REACTION_EMOJIS.map(({ emoji }) => emoji));
      return Object.fromEntries(Object.entries(stored).filter(([emoji, count]) => allowed.has(emoji) && typeof count === 'number' && Number.isFinite(count) && count > 0));
    } catch { return {}; }
  });
  const emojiDragRef = useRef<{ pointerId: number; startX: number; startY: number; left: number; top: number; moved: boolean } | null>(null);
  const emojiDidDragRef = useRef(false);
  const reactionTimersRef = useRef<Map<string, number>>(new Map());
  const [, setWatchingBattle] = useState(false);
  const [spectatorPlayerId, setSpectatorPlayerId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [connected, setConnected] = useState(socket.connected);
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [gameMode, setGameMode] = useState<GameMode>('BATTLE_ROYALE');
  const [durationMinutes, setDurationMinutes] = useState(1);
  const [dueloTurnSeconds, setDueloTurnSeconds] = useState(30);
  const [sequenceLength, setSequenceLength] = useState(3);
  const [raceTimeSeconds, setRaceTimeSeconds] = useState(60);
  const [raceTarget, setRaceTarget] = useState(5);
  const modeDefaultDuration: Record<string, number> = { TERMO: 3, DUETO: 4, QUARTETO: 5, QUARTETO_SEQUENCIAL: 5, SEQUENCIA: 5, DUELO: 3, BATTLE_ROYALE: 1, BATTLE_ROYALE_RACE: 1, MARATONA: 3 };
  const turnTimeOptions = [10, 20, 30, 40, 50, 60];
  const [roomSettingsOpen, setRoomSettingsOpen] = useState(false);
  const [resuming, setResuming] = useState(Boolean(readRoomSession()));
  const sessionRef = useRef<RoomSession | null>(readRoomSession());
  const resumeInFlight = useRef(false);
  const draftRef = useRef(draft);
  const nameRef = useRef(name);
  draftRef.current = draft; nameRef.current = name;

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('termo-theme', theme);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#151a17' : '#f5f4ef');
  }, [theme]);

  const themeToggle = <button
    type="button"
    className="theme-toggle"
    onClick={() => setTheme((current) => current === 'dark' ? 'light' : 'dark')}
    aria-label={theme === 'dark' ? 'Ativar tema claro' : 'Ativar tema escuro'}
    title={theme === 'dark' ? 'Ativar tema claro' : 'Ativar tema escuro'}
  ><span aria-hidden="true">{theme === 'dark' ? '☼' : '☾'}</span><span>{theme === 'dark' ? 'Claro' : 'Escuro'}</span></button>;

  useEffect(() => {
    const onState = (state: MatchView) => {
      const previousState = matchRef.current;
      const previousPhase = previousState?.phase;
      if ((previousPhase === 'finished' || previousPhase === 'lobby') && state.phase === 'playing') {
        setWatchingBattle(false);
      }
      const battleRoundChanged = (previousState?.gameMode === 'BATTLE_ROYALE' || previousState?.gameMode === 'BATTLE_ROYALE_RACE') && state.gameMode === previousState.gameMode && previousState.battleRound !== state.battleRound;
      if (battleRoundChanged) {
        setDraft(''); draftRef.current = ''; setActiveTile(0);
        setSpectatorPlayerId(null);
      }
      if (previousPhase === 'lobby' && state.phase === 'playing') {
        requestAnimationFrame(() => requestAnimationFrame(scrollToTop));
      }
      if (previousPhase === 'lobby' && state.phase === 'playing' && 'vibrate' in navigator) navigator.vibrate([80, 40, 120]);
      const previousMe = previousState?.players.find((player) => player.id === state.me);
      const currentMe = state.players.find((player) => player.id === state.me);
      const previousGuessCount = previousState?.guesses.length ?? 0;
      const currentGuessCount = state.guesses.length;
      const acceptedGuess = state.phase === 'playing' && currentGuessCount > previousGuessCount;
      const battleBoardReset = state.phase === 'playing' && (state.gameMode === 'BATTLE_ROYALE' || state.gameMode === 'BATTLE_ROYALE_RACE') && previousState?.gameMode === state.gameMode && previousGuessCount > 0 && currentGuessCount === 0 && state.battleRound === previousState.battleRound;
      if (battleBoardReset) {
        setDraft(''); draftRef.current = ''; setActiveTile(0);
      }
      if (acceptedGuess) {
        setDraft(''); draftRef.current = ''; setActiveTile(0);
      }
      if (state.phase === 'playing' && state.gameMode === 'DUELO' && previousMe?.id === previousState?.dueloTurnPlayerId && state.dueloTurnPlayerId !== previousState?.dueloTurnPlayerId) {
        setDraft(''); draftRef.current = ''; setActiveTile(0);
      }
      const previousWordIndex = previousMe?.wordIndex ?? 0;
      const previousWord = previousState?.sequenceProgress?.[previousWordIndex];
      const currentWord = state.sequenceProgress?.[previousWordIndex];
      const justFinishedWord = state.phase === 'playing' && state.gameMode === 'SEQUENCIA' && previousMe?.status === 'playing' && (currentWord?.solved || (currentWord?.attempts ?? 0) >= state.guessLimit) && (currentWord?.attempts ?? 0) > (previousWord?.attempts ?? 0);
      if ((previousPhase === 'playing' && state.phase === 'finished') || (previousPhase === 'playing' && state.phase === 'playing' && state.me === previousState?.me && ((state.gameMode === 'SEQUENCIA' && (currentMe?.wordIndex !== previousMe?.wordIndex || state.guesses.length === 0 && (previousState?.guesses.length ?? 0) > 0)) || (state.gameMode === 'MARATONA' && currentMe?.wordIndex !== previousMe?.wordIndex)))) {
        setDraft(''); draftRef.current = ''; setActiveTile(0);
      }
      if (justFinishedWord && currentMe) {
        const nextAvailable = Array.from({ length: state.sequenceLength }, (_, offset) => previousWordIndex + 1 + offset)
          .find((index) => index < state.sequenceLength && !state.sequenceProgress?.[index]?.solved && (state.sequenceProgress?.[index]?.attempts ?? 0) < state.guessLimit);
        const previousAvailable = Array.from({ length: previousWordIndex }, (_, offset) => previousWordIndex - 1 - offset)
          .find((index) => !state.sequenceProgress?.[index]?.solved && (state.sequenceProgress?.[index]?.attempts ?? 0) < state.guessLimit);
        const availableWord = nextAvailable ?? previousAvailable;
        if (availableWord !== undefined) socket.emit('match:select-word', { wordIndex: availableWord });
      }
      matchRef.current = state;
      setMatch(state); setResuming(false); setRemaining(Math.ceil(state.remainingMs / 1000));
    };
    const onRoomsState = (availableRooms: RoomSummary[]) => setRooms(availableRooms);
    const onError = (message: string) => showNotice(message);
    const onEmoji = (reaction: MatchEmoji) => {
      setRoomEmojis((current) => [...current.filter((entry) => entry.id !== reaction.id), reaction].slice(-6));
      const timeout = window.setTimeout(() => {
        setRoomEmojis((current) => current.filter((entry) => entry.id !== reaction.id));
        reactionTimersRef.current.delete(reaction.id);
      }, 2600);
      reactionTimersRef.current.set(reaction.id, timeout);
    };
    const resumeRoom = () => {
      const session = sessionRef.current;
      if (!session || !socket.connected || resumeInFlight.current) return;
      resumeInFlight.current = true;
      setResuming(true);
      socket.timeout(5000).emit('room:resume', { playerId: session.playerId, resumeToken: session.resumeToken }, (timeoutError, result) => {
        resumeInFlight.current = false;
        if (timeoutError) {
          showNotice('Reconectando à sala…');
          if (socket.connected) window.setTimeout(resumeRoom, 1000);
          return;
        }
        if (result.error) {
          resumeInFlight.current = false;
          sessionRef.current = null;
          localStorage.removeItem(SESSION_KEY);
          sessionStorage.removeItem(SESSION_KEY);
          matchRef.current = null;
          setMatch(null);
          setRoomCode(session.code);
          setResuming(false);
          showNotice(result.error);
          return;
        }
        if (result.state) {
          const previousPhase = matchRef.current?.phase;
          if ((previousPhase === 'finished' || previousPhase === 'lobby') && result.state.phase === 'playing') {
            setWatchingBattle(false);
          }
          if (previousPhase === 'lobby' && result.state.phase === 'playing') {
            requestAnimationFrame(() => requestAnimationFrame(scrollToTop));
          }
          if ((previousPhase === 'playing' && result.state.phase === 'finished') || (previousPhase === 'finished' && result.state.phase === 'lobby')) {
            setDraft(''); draftRef.current = ''; setActiveTile(0);
          }
          matchRef.current = result.state;
          setMatch(result.state);
          setRemaining(Math.ceil(result.state.remainingMs / 1000));
          setResuming(false);
          clearNotice();
        }
      });
    };
    const onGuessRejected = (message: string) => {
      showNotice(message);
      if (message === 'Você já tentou essa palavra. Escolha outra.' || message === 'Essa palavra não está no nosso dicionário.') {
        const timestamp = Date.now();
        invalidGuessAtRef.current = timestamp;
        setInvalidGuessAt(timestamp);
        if ('vibrate' in navigator) navigator.vibrate([45, 35, 45]);
      }
    };
    const onConnect = () => { setConnected(true); if (sessionRef.current) resumeRoom(); else clearNotice(); };
    const onDisconnect = (reason: string) => {
      setConnected(false);
      if (sessionRef.current) showNotice('Conexão perdida. Tentando voltar à sala…');
      else if (reason === 'io server disconnect') showNotice('Conexão encerrada pelo servidor.');
    };
    const onConnectError = () => { setConnected(false); };
    const requestRooms = () => { if (socket.connected) socket.emit('rooms:list', setRooms); };
    socket.on('match:state', onState); socket.on('match:error', onGuessRejected); socket.on('match:notice', onError); socket.on('match:emoji', onEmoji); socket.on('rooms:state', onRoomsState);
    socket.on('connect', requestRooms);
    const onVisibility = () => { if (document.visibilityState === 'visible' && !socket.connected) socket.connect(); else if (document.visibilityState === 'visible') resumeRoom(); };
    socket.on('connect', onConnect); socket.on('disconnect', onDisconnect); socket.on('connect_error', onConnectError);
    document.addEventListener('visibilitychange', onVisibility);
    setConnected(socket.connected);
    if (socket.connected) { resumeRoom(); requestRooms(); }
    else socket.connect();
    return () => { document.removeEventListener('visibilitychange', onVisibility); if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current); socket.off('rooms:state', onRoomsState); socket.off('connect', requestRooms); socket.off('match:state', onState); socket.off('match:error', onGuessRejected); socket.off('match:notice', onError); socket.off('match:emoji', onEmoji); for (const timeout of reactionTimersRef.current.values()) window.clearTimeout(timeout); reactionTimersRef.current.clear(); socket.off('connect', onConnect); socket.off('disconnect', onDisconnect); socket.off('connect_error', onConnectError); socket.disconnect(); };
  }, [clearNotice, showNotice, socket]);

  useEffect(() => {
    if (!match || match.phase !== 'playing' || match.countdownEndsAt == null) { setBattleCountdown(0); return; }
    const receivedAt = performance.now();
    const remainingAtReceipt = match.countdownRemainingMs ?? Math.max(0, match.countdownEndsAt - Date.now());
    const updateCountdown = () => { const seconds = Math.max(0, Math.ceil((remainingAtReceipt - (performance.now() - receivedAt)) / 1000)); setBattleCountdown(seconds); };
    updateCountdown(); const timer = window.setInterval(updateCountdown, 100); return () => window.clearInterval(timer);
  }, [match?.phase, match?.countdownEndsAt]);
  useEffect(() => {
    if (!match || !match.endsAt || match.phase !== 'playing') return;
    const update = () => setRemaining(Math.max(0, Math.ceil((match.endsAt! - Date.now()) / 1000)));
    update(); const id = window.setInterval(update, 250); return () => window.clearInterval(id);
  }, [match?.phase, match?.endsAt]);

  useEffect(() => {
    if (!match || match.phase !== 'lobby') return;
    setDueloTurnSeconds(match.dueloTurnSeconds);
  }, [match?.phase, match?.dueloTurnSeconds]);

  useEffect(() => {
    if (!match) return;

    let active = true;
    let wakeLock: WakeLockSentinel | null = null;

    const requestWakeLock = async () => {
      if (!active || document.visibilityState !== 'visible' || wakeLock) return;
      try {
        const lock = await navigator.wakeLock?.request('screen');
        if (!lock) return;
        if (!active) {
          await lock.release();
          return;
        }
        wakeLock = lock;
        lock.addEventListener('release', () => { wakeLock = null; }, { once: true });
      } catch {
        // Wake Lock is optional and may be denied by the browser or device.
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void requestWakeLock();
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    void requestWakeLock();

    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (wakeLock && !wakeLock.released) void wakeLock.release();
      wakeLock = null;
    };
  }, [match !== null]);

  const persistName = () => { const value = name.trim() || 'Jogador'; setName(value); localStorage.setItem('termo-name', value); return value; };
  const createRoom = () => {
    if (!socket.connected) { showNotice('Conectando ao servidor… tente novamente em alguns segundos.'); socket.connect(); return; }
    socket.timeout(5000).emit('room:create', { name: persistName(), gameMode, durationMinutes, sequenceLength, dueloTurnSeconds, raceTimeSeconds, raceTarget }, (timeoutError, result) => {
      if (timeoutError) showNotice('O servidor não respondeu. Confira se npm run dev está rodando.');
      else if (result.error) showNotice(result.error);
    else if (result.code && result.playerId && result.resumeToken) {
      const session = { code: result.code, playerId: result.playerId, resumeToken: result.resumeToken };
      sessionRef.current = session; localStorage.setItem(SESSION_KEY, JSON.stringify(session)); setRoomCode(result.code);
    }
    });
  };
  const joinRoom = () => {
    if (!socket.connected) { showNotice('Sem conexão com o servidor. Confira se npm run dev está rodando.'); socket.connect(); return; }
    socket.timeout(5000).emit('room:join', { code: roomCode, name: persistName() }, (timeoutError, result) => {
      if (timeoutError) showNotice('O servidor não respondeu. Tente novamente.');
      else if (result.error) showNotice(result.error);
      else if (result.playerId && result.resumeToken) {
        const session = { code: roomCode, playerId: result.playerId, resumeToken: result.resumeToken };
        sessionRef.current = session; localStorage.setItem(SESSION_KEY, JSON.stringify(session));
      }
    });
  };

  const setLetter = useCallback((letter: string) => {
    if (!match || match.phase !== 'playing' || match.players.find((p) => p.id === match.me)?.status !== 'playing' || (match.gameMode === 'DUELO' && match.dueloTurnPlayerId !== match.me) || (match.gameMode === 'SEQUENCIA' && (match.sequenceProgress?.[match.players.find((p) => p.id === match.me)?.wordIndex ?? 0]?.solved || (match.sequenceProgress?.[match.players.find((p) => p.id === match.me)?.wordIndex ?? 0]?.attempts ?? 0) >= match.guessLimit))) return;
    const next = [...draftRef.current.padEnd(5, ' ')];
    const index = Math.min(activeTile, 4);
    next[index] = letter.toLocaleUpperCase('pt-BR');
    const value = next.join('').trimEnd(); setDraft(value); draftRef.current = value;
    let nextIndex = index + 1;
    while (nextIndex < 5 && next[nextIndex] !== ' ') nextIndex++;
    setActiveTile(Math.min(nextIndex, 4));
  }, [activeTile, match]);

  const backspace = useCallback(() => {
    if (!match || match.phase !== 'playing' || match.players.find((p) => p.id === match.me)?.status !== 'playing' || (match.gameMode === 'DUELO' && match.dueloTurnPlayerId !== match.me) || (match.gameMode === 'SEQUENCIA' && (match.sequenceProgress?.[match.players.find((p) => p.id === match.me)?.wordIndex ?? 0]?.solved || (match.sequenceProgress?.[match.players.find((p) => p.id === match.me)?.wordIndex ?? 0]?.attempts ?? 0) >= match.guessLimit))) return;
    const next = [...draftRef.current.padEnd(5, ' ')];
    const selected = Math.min(activeTile, 4);
    let index = selected;
    while (index >= 0 && next[index] === ' ') index--;
    if (index < 0) {
      setActiveTile(Math.max(0, selected - 1));
      return;
    }
    next[index] = ' ';
    const value = next.join('').trimEnd();
    setDraft(value); draftRef.current = value; setActiveTile(index);
  }, [activeTile, match]);

  const submitGuess = useCallback(() => {
    if (!match || match.phase !== 'playing' || match.players.find((p) => p.id === match.me)?.status !== 'playing' || (match.gameMode === 'DUELO' && match.dueloTurnPlayerId !== match.me) || (match.gameMode === 'SEQUENCIA' && (match.sequenceProgress?.[match.players.find((p) => p.id === match.me)?.wordIndex ?? 0]?.solved || (match.sequenceProgress?.[match.players.find((p) => p.id === match.me)?.wordIndex ?? 0]?.attempts ?? 0) >= match.guessLimit))) return;
    if ([...draftRef.current].length !== 5) { showNotice('Preencha as cinco letras.'); return; }
    socket.emit('guess:submit', { word: draftRef.current });
  }, [match, socket]);

  const submitGuessRef = useRef(submitGuess);
  submitGuessRef.current = submitGuess;

  const startEmojiButtonDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    emojiDragRef.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, left: rect.left, top: rect.top, moved: false };
    setEmojiButtonPosition({ left: rect.left, top: rect.top });
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const moveEmojiButton = (event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = emojiDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - drag.startX; const deltaY = event.clientY - drag.startY;
    if (!drag.moved && Math.hypot(deltaX, deltaY) < 5) return;
    drag.moved = true; emojiDidDragRef.current = true;
    const left = Math.max(4, Math.min(window.innerWidth - 44, drag.left + deltaX));
    const top = Math.max(4, Math.min(window.innerHeight - 44, drag.top + deltaY));
    setEmojiButtonPosition({ left, top });
  };
  const finishEmojiButtonDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = emojiDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.moved) { const rect = event.currentTarget.getBoundingClientRect(); const position = { left: rect.left, top: rect.top }; setEmojiButtonPosition(position); try { localStorage.setItem(EMOJI_POSITION_KEY, JSON.stringify(position)); } catch { /* Storage may be unavailable in private browsing. */ } }
    emojiDragRef.current = null;
  };
  const sendEmoji = (emoji: string) => { socket.emit('match:emoji', { emoji }); const updated = { ...emojiUsage, [emoji]: (emojiUsage[emoji] ?? 0) + 1 }; setEmojiUsage(updated); try { localStorage.setItem(EMOJI_USAGE_KEY, JSON.stringify(updated)); } catch { /* Storage may be unavailable in private browsing. */ } setEmojiTrayOpen(false); };

  const selectSequenceWord = (wordIndex: number) => {
    if (!match || !me || wordIndex < 0 || wordIndex >= match.sequenceLength) return;
    setDraft(''); draftRef.current = ''; setActiveTile(0);
    socket.emit('match:select-word', { wordIndex });
  };

  const vibrateForVirtualKey = () => {
    if ('vibrate' in navigator) navigator.vibrate(10);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || !match || match.phase !== 'playing' || match.players.find((player) => player.id === match.me)?.status !== 'playing') return;
      if (/^[a-zA-ZÀ-ÖØ-öø-ÿ]$/u.test(event.key)) { event.preventDefault(); setLetter(event.key); }
      else if (event.key === 'Backspace') { event.preventDefault(); backspace(); }
      else if (event.key === 'Enter') { event.preventDefault(); submitGuessRef.current(); }
    };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, [backspace, match, setLetter]);

  const leave = () => { socket.emit('room:leave'); sessionRef.current = null; localStorage.removeItem(SESSION_KEY); sessionStorage.removeItem(SESSION_KEY); setResuming(false); setMatch(null); setDraft(''); setRoomCode(''); window.history.replaceState(null, '', '/'); };
  const returnToLobby = () => { setDraft(''); setActiveTile(0); socket.emit('room:return-lobby'); };
  const updateRoomSettings = (nextMode: GameMode, nextDuration = match?.durationMinutes ?? 3, nextSequenceLength = match?.sequenceLength ?? 3, nextDueloTurnSeconds = match?.dueloTurnSeconds ?? dueloTurnSeconds, nextRaceTimeSeconds = match?.raceTimeSeconds ?? raceTimeSeconds, nextRaceTarget = match?.raceTarget ?? raceTarget) => {
    socket.emit('room:update-settings', { gameMode: nextMode, durationMinutes: nextDuration, sequenceLength: nextSequenceLength, dueloTurnSeconds: nextDueloTurnSeconds, raceTimeSeconds: nextRaceTimeSeconds, raceTarget: nextRaceTarget });
  };
  const copyInvite = async () => {
    if (!match) return;
    const link = `${location.origin}/?room=${match.code}`;
    try { await navigator.clipboard.writeText(link); setCopied(true); window.setTimeout(() => setCopied(false), 1800); }
    catch { showNotice(`Compartilhe o código ${match.code}`); }
  };

  const boardCount = match?.gameMode === 'QUARTETO' || match?.gameMode === 'QUARTETO_SEQUENCIAL' ? 4 : match?.gameMode === 'DUETO' ? 2 : 1;
  const sequentialQuarteto = match?.gameMode === 'QUARTETO_SEQUENCIAL';
  const quartetoRevealedBoards = sequentialQuarteto ? (match?.quartetoRevealedBoards ?? 1) : boardCount;
  const quartetoActiveBoard = Math.min(quartetoRevealedBoards - 1, match?.players.find((player) => player.id === match.me)?.wordIndex ?? 0);
  const solvedBoards = Array.from({ length: boardCount }, (_, boardIndex) => boardCount > 1 && (match?.guesses ?? []).some((guess) => guess.results?.[boardIndex]?.every((tile) => tile === 'correct')));
  const activeBoardSolved = sequentialQuarteto && solvedBoards[quartetoActiveBoard];
  const guessLimit = match?.guessLimit ?? (match?.gameMode === 'QUARTETO_SEQUENCIAL' ? 12 : match?.gameMode === 'QUARTETO' ? 9 : match?.gameMode === 'DUETO' ? 7 : 6);
  const keyStatuses = useMemo(() => {
    if (match?.gameMode === 'QUARTETO_SEQUENCIAL') {
      const map = new Map<string, TileStatus>();
      for (const guess of match.guesses) for (const [index, letter] of [...guess.word].entries()) {
        const status = guess.results?.[quartetoActiveBoard]?.[index];
        const current = map.get(letter);
        if (status && (!current || KEY_RANK[status] > KEY_RANK[current])) map.set(letter, status);
      }
      return map;
    }
    if (match?.gameMode === 'DUETO' || match?.gameMode === 'QUARTETO') {
      const maps = Array.from({ length: boardCount }, () => new Map<string, TileStatus>());
      for (const guess of match.guesses) {
        const resultSets = guess.results ?? [guess.result];
        for (let boardIndex = 0; boardIndex < boardCount; boardIndex++) {
          const map = maps[boardIndex];
          if (solvedBoards[boardIndex]) {
            for (const letter of guess.word) map.set(letter, 'absent');
            continue;
          }
          for (const [index, letter] of [...guess.word].entries()) {
            const status = resultSets[boardIndex]?.[index];
            const current = map.get(letter);
            if (status && (!current || KEY_RANK[status] > KEY_RANK[current])) map.set(letter, status);
          }
        }
      }
      return maps;
    }
    const map = new Map<string, TileStatus>();
    for (const guess of match?.guesses ?? []) {
      const resultSets = guess.results ?? [guess.result];
      for (const result of resultSets) [...guess.word].forEach((letter, i) => {
        const status = result?.[i];
        const current = map.get(letter);
        if (status && (!current || KEY_RANK[status] > KEY_RANK[current])) map.set(letter, status);
      });
    }
    return map;
  }, [boardCount, match?.gameMode, match?.guesses, quartetoActiveBoard, solvedBoards.join(',')]);

  const formattedTime = match?.gameMode === 'MARATONA' && match.overtime ? 'PRORROGAÇÃO' : match?.gameMode === 'DUELO' ? `0:${String(remaining).padStart(2, '0')}` : `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`;
  const orderedReactionEmojis = [...REACTION_EMOJIS].sort((a, b) => (emojiUsage[b.emoji] ?? 0) - (emojiUsage[a.emoji] ?? 0));
  const playerNameColor = (name?: string, playerId?: string) => { const roster = match?.winsRanking.length ? match.winsRanking : match?.players ?? []; const index = roster.findIndex((player) => playerId ? player.id === playerId : player.name === name); const hue = ((Math.max(0, index) * 137.508 + 17) % 360).toFixed(1); return `hsl(${hue} 66% ${theme === 'dark' ? '72%' : '36%'})`; };
  const finished = match?.phase === 'finished';

  if (!match && resuming) return <main className="landing"><div className="landing-card"><div className="brand"><span className="brand-mark">T</span><span>TERMO<span className="brand-dot">.</span></span></div><p className="intro">Reconectando à sua sala…</p>{notice && <div className="toast" role="status">{notice}</div>}</div></main>;
  if (!match) return <main className="landing"><div className="landing-card landing-card-home">
    <div className="landing-brand-row"><div className="brand"><span className="brand-mark">T</span><span>TERMO<span className="brand-dot">.</span></span><span className={`connection-status ${connected ? 'is-connected' : ''}`}><i/>{connected ? 'CONECTADO' : 'CONECTANDO'}</span></div>{themeToggle}</div>
    <p className="eyebrow">PALAVRAS EM BOA COMPANHIA</p><h1>Uma palavra.<br/><span>Todo mundo junto.</span></h1>
    <p className="intro">{gameMode === 'BATTLE_ROYALE_RACE' ? `Seja o primeiro a resolver ${raceTarget} palavras` : gameMode === 'MARATONA' ? 'Resolva o maior número de palavras antes do tempo acabar' : gameMode === 'SEQUENCIA' ? `Resolva ${sequenceLength} palavras diferentes em sequência` : gameMode === 'QUARTETO_SEQUENCIAL' ? 'Descubra quatro palavras reveladas uma por vez com até doze tentativas' : gameMode === 'QUARTETO' ? 'Descubra quatro palavras com até nove tentativas compartilhadas' : gameMode === 'DUETO' ? 'Descubra duas palavras com até sete tentativas compartilhadas' : 'Descubra a palavra secreta em até seis tentativas'} antes do tempo acabar.</p>
    <label className="field-label" htmlFor="player-name">COMO PODEMOS TE CHAMAR?</label>
    <input id="player-name" className="text-input" maxLength={18} placeholder="Seu nome" value={name} onChange={(e) => setName(e.target.value)} />
    <div className="landing-create-controls">
      <button className="primary-button landing-create-button" onClick={createRoom}>Criar sala <span>↗</span></button>
      <button type="button" className="room-settings-toggle" aria-label="Configurar sala" aria-expanded={roomSettingsOpen} aria-controls="room-settings" onClick={() => setRoomSettingsOpen((open) => !open)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z"/><path d="M19 13.5a7 7 0 0 0 0-3l2-1.2-2-3.4-2.2 1a7 7 0 0 0-2.6-1.5L14 3h-4l-.3 2.4A7 7 0 0 0 7 7L4.8 6l-2 3.4 2 1.2a7 7 0 0 0 0 3l-2 1.2 2 3.4L7 17a7 7 0 0 0 2.7 1.5L10 21h4l.3-2.5a7 7 0 0 0 2.5-1.5l2.2 1 2-3.4-2-1.1Z"/></svg>
      </button>
    </div>
    {roomSettingsOpen && <section className="room-settings" id="room-settings" aria-label="Configurações da sala">
      <label className="room-setting"><span>Modo de jogo</span><select value={gameMode} onChange={(event) => { const mode = event.target.value as GameMode; setGameMode(mode); setDurationMinutes(modeDefaultDuration[mode]); }}><option value="BATTLE_ROYALE">BATTLE ROYALE (2+ jogadores)</option><option value="BATTLE_ROYALE_RACE">CORRIDA DE PALAVRAS (2+ jogadores)</option><option value="MARATONA">MARATONA</option><option value="DUELO">DUELO (2 jogadores)</option><option value="TERMO">TERMO</option><option value="DUETO">DUETO</option><option value="QUARTETO">QUARTETO</option><option value="QUARTETO_SEQUENCIAL">QUARTETO SEQUENCIAL</option><option value="SEQUENCIA">SEQUÊNCIA</option></select></label>
      {gameMode === 'BATTLE_ROYALE_RACE' && <><label className="room-setting"><span>Tempo por palavra</span><select value={raceTimeSeconds} onChange={(event) => setRaceTimeSeconds(Number(event.target.value))}>{[30, 45, 60, 90, 120, 180].map((seconds) => <option key={seconds} value={seconds}>{seconds} segundos</option>)}</select></label><label className="room-setting"><span>Palavras para vencer</span><select value={raceTarget} onChange={(event) => setRaceTarget(Number(event.target.value))}>{Array.from({ length: 19 }, (_, index) => index + 2).map((count) => <option key={count} value={count}>{count} palavras</option>)}</select></label></>}
      {gameMode === 'DUELO' && <label className="room-setting"><span>Tempo por jogada</span><select value={dueloTurnSeconds} onChange={(event) => setDueloTurnSeconds(Number(event.target.value))}>{turnTimeOptions.map((seconds) => <option key={seconds} value={seconds}>{seconds} segundos</option>)}</select></label>}
      {gameMode !== 'DUELO' && gameMode !== 'BATTLE_ROYALE_RACE' && <label className="room-setting"><span>{gameMode === 'MARATONA' ? 'Tempo total da partida' : 'Tempo da rodada'}</span><select value={durationMinutes} onChange={(event) => setDurationMinutes(Number(event.target.value))}>{Array.from({ length: 10 }, (_, index) => index + 1).map((minutes) => <option key={minutes} value={minutes}>{minutes} {minutes === 1 ? 'minuto' : 'minutos'}</option>)}</select></label>}
      {gameMode === 'SEQUENCIA' && <label className="room-setting sequence-setting"><span>Palavras na sequência</span><select value={sequenceLength} onChange={(event) => setSequenceLength(Number(event.target.value))}>{Array.from({ length: 9 }, (_, index) => index + 2).map((count) => <option key={count} value={count}>{count} palavras</option>)}</select></label>}
    </section>}
    <div className="divider"><span>ou entre com um código</span></div>
    <div className="join-row"><input className="text-input code-input" aria-label="Código da sala" maxLength={5} placeholder="CÓDIGO" value={roomCode} onChange={(e) => setRoomCode(e.target.value.toUpperCase())} onKeyDown={(e) => { if (e.key === 'Enter') joinRoom(); }} /><button className="secondary-button" onClick={joinRoom} disabled={roomCode.length !== 5}>Entrar</button></div>
    <section className="available-rooms" aria-label="Salas disponíveis">
      <div className="available-rooms-heading"><h2>Salas abertas</h2><span>{rooms.length}</span></div>
      {rooms.length === 0 ? <p className="rooms-empty">Nenhuma sala por aqui ainda. Crie a primeira!</p> : <div className="available-room-list">{rooms.map((room) => {
        const full = room.playerCount >= room.capacity;
        const status = room.phase === 'lobby' ? 'No lobby' : room.phase === 'playing' ? 'Em partida' : 'Rodada encerrada';
        return <button type="button" className="available-room" key={room.code} onClick={() => { setRoomCode(room.code); if (socket.connected) socket.timeout(5000).emit('room:join', { code: room.code, name: persistName() }, (timeoutError, result) => { if (timeoutError) showNotice('O servidor não respondeu. Tente novamente.'); else if (result.error) showNotice(result.error); else if (result.playerId && result.resumeToken) { const session = { code: room.code, playerId: result.playerId, resumeToken: result.resumeToken }; sessionRef.current = session; localStorage.setItem(SESSION_KEY, JSON.stringify(session)); } }); else socket.connect(); }}>
          <span className="available-room-code">{room.code}</span><span className="available-room-meta"><span>{room.gameMode === 'QUARTETO_SEQUENCIAL' ? 'QUARTETO SEQUENCIAL' : room.gameMode === 'BATTLE_ROYALE_RACE' ? 'CORRIDA DE PALAVRAS' : room.gameMode} · {room.gameMode === 'BATTLE_ROYALE_RACE' ? 'corrida por palavras' : `${room.durationMinutes} ${room.durationMinutes === 1 ? 'minuto' : 'minutos'}`}</span><span>{status} · {room.playerCount}/{room.capacity} jogadores</span></span><span className="available-room-action">{full ? 'Cheia' : 'Entrar ↗'}</span>
        </button>;
      })}</div>}
    </section>
    <p className="landing-foot"><span>◷</span> {gameMode === 'BATTLE_ROYALE_RACE' ? `${raceTimeSeconds} segundos por palavra` : `${durationMinutes} ${durationMinutes === 1 ? 'minuto' : 'minutos'}`} <i/> <span>⌁</span> Até {gameMode === 'QUARTETO_SEQUENCIAL' ? 12 : gameMode === 'QUARTETO' ? 9 : gameMode === 'DUETO' ? 7 : 6} tentativas</p>
    {notice && <div className="toast" role="status">{notice}</div>}
  </div><div className="landing-stamp">FEITO PARA<br/>JOGAR JUNTO <span>✳</span></div></main>;

  const winsLeaderboard = <div className="wins-leaderboard"><h2>Vitórias da sala</h2>{match.winsRanking.map((player, index) => <div className="wins-row" key={player.id}><strong>{index + 1}</strong><span>{player.name}{player.id === match.me && <small> (você)</small>}</span><b>{player.wins} {player.wins === 1 ? 'vitória' : 'vitórias'}</b></div>)}</div>;

  if (match.phase === 'lobby') {
    const isHost = match.players.find((p) => p.id === match.me)?.isHost;
    return <main className="lobby-page">
      <header className="topbar"><div className="brand"><span className="brand-mark">T</span><span>TERMO<span className="brand-dot">.</span></span></div><div className="topbar-actions">{themeToggle}<button className="quiet-button" onClick={leave}>Sair da sala</button></div></header>
      <section className="lobby-card">
        <div className="lobby-icon">✳</div><p className="eyebrow">SALA DE JOGO</p><h1>Chame a turma.</h1>
        <p className="intro">{isHost ? 'Quando todo mundo estiver pronto, comece a próxima rodada.' : 'Aguardando o anfitrião começar a próxima rodada.'}</p>
        <button className="room-code" onClick={copyInvite} aria-label="Copiar convite"><span>{match.code}</span><small>{copied ? 'COPIADO ✓' : 'TOQUE PARA COPIAR ↗'}</small></button>
        <div className="lobby-settings">
          {isHost ? <>
            <label className="room-setting"><span>Modo de jogo</span><select value={match.gameMode} onChange={(event) => { const mode = event.target.value as GameMode; updateRoomSettings(mode, modeDefaultDuration[mode]); }}>
              <option value="BATTLE_ROYALE">BATTLE ROYALE (2+ jogadores)</option><option value="BATTLE_ROYALE_RACE">CORRIDA DE PALAVRAS (2+ jogadores)</option><option value="MARATONA">MARATONA</option><option value="DUELO">DUELO (2 jogadores)</option><option value="TERMO">TERMO</option><option value="DUETO">DUETO</option><option value="QUARTETO">QUARTETO</option><option value="QUARTETO_SEQUENCIAL">QUARTETO SEQUENCIAL</option><option value="SEQUENCIA">SEQUÊNCIA</option>
            </select></label>
            {match.gameMode === 'BATTLE_ROYALE_RACE' && <><label className="room-setting"><span>Tempo por palavra</span><select value={match.raceTimeSeconds ?? 60} onChange={(event) => updateRoomSettings(match.gameMode, match.durationMinutes, match.sequenceLength, match.dueloTurnSeconds, Number(event.target.value))}>{[30, 45, 60, 90, 120, 180].map((seconds) => <option key={seconds} value={seconds}>{seconds} segundos</option>)}</select></label><label className="room-setting"><span>Palavras para vencer</span><select value={match.raceTarget ?? 5} onChange={(event) => updateRoomSettings(match.gameMode, match.durationMinutes, match.sequenceLength, match.dueloTurnSeconds, match.raceTimeSeconds, Number(event.target.value))}>{Array.from({ length: 19 }, (_, index) => index + 2).map((count) => <option key={count} value={count}>{count} palavras</option>)}</select></label></>}
            {match.gameMode === 'DUELO' && <label className="room-setting"><span>Tempo por jogada</span><select value={match.dueloTurnSeconds} onChange={(event) => updateRoomSettings(match.gameMode, match.durationMinutes, match.sequenceLength, Number(event.target.value))}>{turnTimeOptions.map((seconds) => <option key={seconds} value={seconds}>{seconds} segundos</option>)}</select></label>}
            {match.gameMode !== 'DUELO' && match.gameMode !== 'BATTLE_ROYALE_RACE' && <label className="room-setting"><span>{match.gameMode === 'MARATONA' ? 'Tempo total da partida' : 'Tempo da rodada'}</span><select value={match.durationMinutes} onChange={(event) => updateRoomSettings(match.gameMode, Number(event.target.value))}>{Array.from({ length: 10 }, (_, index) => { const minutes = index + 1; return <option key={minutes} value={minutes}>{minutes} {minutes === 1 ? 'minuto' : 'minutos'}</option>; })}</select></label>}
            {match.gameMode === 'SEQUENCIA' && <label className="room-setting sequence-setting"><span>Tamanho da sequência</span><select value={match.sequenceLength} onChange={(event) => updateRoomSettings(match.gameMode, match.durationMinutes, Number(event.target.value))}>{Array.from({ length: 9 }, (_, index) => index + 2).map((count) => <option key={count} value={count}>{count} palavras</option>)}</select></label>}
          </> : <p><b>{match.gameMode === 'QUARTETO_SEQUENCIAL' ? 'QUARTETO SEQUENCIAL' : match.gameMode === 'MARATONA' ? 'MARATONA' : match.gameMode === 'BATTLE_ROYALE_RACE' ? `CORRIDA DE PALAVRAS · ${match.raceTimeSeconds ?? 60}s por palavra · meta ${match.raceTarget ?? 5}` : match.gameMode} · {match.gameMode === 'BATTLE_ROYALE_RACE' ? '' : `${match.durationMinutes} ${match.durationMinutes === 1 ? 'minuto' : 'minutos'}`}</b><br/>Configurações definidas pelo anfitrião</p>}
        </div>
        <h2>Na sala <span>{match.players.length}</span></h2>
        <div className="player-list">{match.players.map((player, index) => <div className="player-row" key={player.id}><span className={`avatar avatar-${index % 5}`}>{player.name.slice(0, 1).toUpperCase()}</span><span>{player.name}{player.id === match.me && <small> · você</small>}</span>{player.isHost && <span className="host-tag">ANFITRIÃO</span>}</div>)}</div>
        {(match.gameMode === 'BATTLE_ROYALE' || match.gameMode === 'BATTLE_ROYALE_RACE') && match.players.length < 2 && <p className="intro">Este modo precisa de pelo menos 2 jogadores para começar.</p>}
        {winsLeaderboard}{isHost && <button className="primary-button start-button" onClick={() => socket.emit('match:start')}>Começar rodada <span>↗</span></button>}
      </section>
      {notice && <div className="toast" role="status">{notice}</div>}
    </main>;
  }

  const me = match.players.find((p) => p.id === match.me);
  const waitingNextRound = (match.phase === 'playing' && me?.status === 'waiting') || (finished && me?.returnedToLobby === true);
  const canPlay = !finished && !waitingNextRound && me?.status === 'playing';
  const dueloMyTurn = match.gameMode !== 'DUELO' || match.dueloTurnPlayerId === match.me;
  const winnerIds = match.roundWinnerIds ?? (match.roundWinnerId ? [match.roundWinnerId] : []);
  const roundWinners = (match.ranking ?? []).filter((player) => winnerIds.includes(player.id));
  const winner = roundWinners[0];
  if (waitingNextRound) return <main className="lobby-page"><header className="topbar"><div className="brand"><span className="brand-mark">T</span><span>TERMO<span className="brand-dot">.</span></span></div><div className="topbar-actions">{themeToggle}<button className="quiet-button" onClick={leave}>Sair da sala</button></div></header><section className="lobby-card waiting-card"><div className="lobby-icon">◷</div><p className="eyebrow">AGUARDANDO O ANFITRIÃO</p><h1>Você voltou!</h1><p className="intro">A rodada terminou. Você está no lobby; a próxima partida começará quando o anfitrião retornar.</p><div className="waiting-room-code">SALA <b>{match.code}</b></div><div className="waiting-note"><span className="live-dot"/> Aguardando o anfitrião…</div>{winsLeaderboard}</section>{notice && <div className="toast" role="status">{notice}</div>}</main>;
    const selectedWord = me?.wordIndex ?? 0;
  const selectedWordState = match.sequenceProgress?.[selectedWord];
  const canNavigateSequence = match.gameMode === 'SEQUENCIA' && match.phase === 'playing' && !waitingNextRound && (canPlay || me?.status === 'won' || me?.status === 'lost');
  const canGuess = canPlay && dueloMyTurn && (match.gameMode !== 'SEQUENCIA' || (!selectedWordState?.solved && (selectedWordState?.attempts ?? 0) < guessLimit));
    return <main className="game-page"><header className="topbar game-topbar"><div className="brand brand-button" aria-label="TERMO"><span className="brand-mark">T</span><span>TERMO<span className="brand-dot">.</span></span></div><div className={`timer ${remaining <= 30 ? 'timer-urgent' : ''}`}><span>◷</span>{formattedTime}</div><div className="topbar-actions">{themeToggle}{canPlay && <button type="button" className="quiet-button give-up-button" onClick={() => { if (window.confirm('Tem certeza de que deseja desistir desta partida?')) { setDraft(''); socket.emit('match:give-up'); } }}>Desistir</button>}</div></header>
    <div className={`game-layout ${finished ? 'game-layout-finished' : ''}`}><section className="board-column game-board-column"><div className="match-heading"><span className="live-dot"/> SALA <b>{match.code}</b><span className="heading-sep">·</span> <span>{match.players.length} jogadores</span></div>
      {match.phase === 'playing' && <div className={`emoji-reaction-control ${emojiButtonPosition ? 'is-floating' : ''} ${emojiButtonPosition && emojiButtonPosition.left > window.innerWidth - 290 ? 'tray-opens-left' : ''} ${emojiButtonPosition && emojiButtonPosition.top > window.innerHeight - 210 ? 'tray-opens-up' : ''}`} style={emojiButtonPosition ? { left: emojiButtonPosition.left, top: emojiButtonPosition.top } : undefined}><button type="button" className="emoji-reaction-toggle" aria-label="Abrir reações; arraste para mover" aria-expanded={emojiTrayOpen} aria-controls="emoji-reaction-tray" onPointerDown={startEmojiButtonDrag} onPointerMove={moveEmojiButton} onPointerUp={finishEmojiButtonDrag} onPointerCancel={finishEmojiButtonDrag} onClick={() => { if (emojiDidDragRef.current) { emojiDidDragRef.current = false; return; } setEmojiTrayOpen((open) => !open); }}>☺<span>＋</span></button>{emojiTrayOpen && <div className="emoji-reaction-tray" id="emoji-reaction-tray" role="group" aria-label="Escolha uma reação"><button type="button" className="emoji-tray-close" aria-label="Fechar reações" onClick={() => setEmojiTrayOpen(false)}>×</button><div className="emoji-tray-grid">{orderedReactionEmojis.map(({ emoji, label }) => <button type="button" key={emoji} aria-label={label} title={label} onClick={() => sendEmoji(emoji)}>{emoji}</button>)}</div></div>}</div>}
      {roomEmojis.length > 0 && <div className="room-emoji-feed" aria-live="polite" aria-label="Reações da sala">{roomEmojis.map((reaction) => <div className="room-emoji-bubble" key={reaction.id}><span className="room-emoji-icon" aria-hidden="true">{reaction.emoji}</span><span>{reaction.playerName}</span></div>)}</div>}
      <div className={`boards ${boardCount === 2 ? 'boards-dueto' : boardCount === 4 ? 'boards-quarteto' : ''} ${sequentialQuarteto ? 'boards-quarteto-sequential' : ''}`}>{Array.from({ length: boardCount }, (_, boardIndex) => {
        const boardRevealed = !sequentialQuarteto || boardIndex < quartetoRevealedBoards || finished;
        return <section className={`board-column ${solvedBoards[boardIndex] ? 'board-solved' : ''} ${!boardRevealed ? 'board-concealed' : ''}`} key={boardIndex}>
        {boardCount > 1 && <h2 className="dueto-board-label">PALAVRA {boardIndex + 1}{solvedBoards[boardIndex] && <span> ✓</span>}</h2>}
        {match.gameMode === 'SEQUENCIA' && <h2 className="dueto-board-label sequence-word-label">PALAVRA {selectedWord + 1} DE {match.sequenceLength}{selectedWordState?.solved ? ' ✓' : selectedWordState && selectedWordState.attempts >= guessLimit ? ' · ESGOTADA' : ''}</h2>}
        {sequentialQuarteto && !boardRevealed && <div className="board board-hidden" aria-label={`Palavra ${boardIndex + 1} ainda não revelada`}>{Array.from({ length: guessLimit }, (_, row) => <div className="board-row" key={row}>{Array.from({ length: 5 }, (_, col) => <span className="tile tile-concealed" key={col}/>)}</div>)}</div>}
        {boardRevealed && <div className={`board-stage ${match.gameMode === 'SEQUENCIA' ? 'board-stage-sequence' : ''}`}>
        {canNavigateSequence && <button type="button" className="key sequence-arrow sequence-arrow-previous" aria-label="Palavra anterior" disabled={selectedWord === 0} onClick={() => selectSequenceWord(selectedWord - 1)}><span aria-hidden="true">→</span></button>}
        <div className="board" role="group" aria-label={`Tabuleiro ${boardIndex + 1}, até ${guessLimit} tentativas`}>{Array.from({ length: guessLimit }, (_, row) => {
          const visibleGuesses = match.gameMode === 'SEQUENCIA' ? (match.sequenceProgress?.[selectedWord]?.guesses ?? []) : match.guesses;
          const guess = visibleGuesses[row];
          const results = guess ? (guess.results ?? [guess.result]) : undefined;
          const result = sequentialQuarteto && boardRevealed ? guess?.results?.[boardIndex] : results?.[boardIndex];
          const boardSolvedAtRow = !!result?.every((tile) => tile === 'correct');
          const activeRow = !guess && canGuess && (sequentialQuarteto ? boardIndex === quartetoActiveBoard && !activeBoardSolved : !solvedBoards[boardIndex]) && boardRevealed && row === visibleGuesses.length;
          const revealedGuess = guess?.revealedWord ?? guess?.word;
          const letters = guess && result ? [...(revealedGuess ?? guess.word)] : activeRow ? [...draft.padEnd(5, ' ')] : [];
          return <div className={`board-row ${activeRow ? 'active-row' : ''} ${activeRow && invalidGuessAt > 0 && invalidGuessAt === invalidGuessAtRef.current ? 'board-row-shake' : ''} ${boardSolvedAtRow ? 'board-row-solved' : ''}`} onAnimationEnd={(event) => {
            if (event.target === event.currentTarget && invalidGuessAt > 0) {
              invalidGuessAtRef.current = 0;
              setInvalidGuessAt(0);
            }
          }} key={row}>{Array.from({ length: 5 }, (_, col) => {
            const letter = letters[col] === ' ' ? '' : letters[col] ?? '';
            const status = result?.[col]; const isActive = activeRow && col === activeTile;
            return <button type="button" aria-label={`Palavra ${boardIndex + 1}, tentativa ${row + 1}, letra ${col + 1}${letter ? `: ${letter}` : ', vazia'}`} aria-pressed={!!isActive} className={`tile ${status ? `tile-${status}` : ''} ${letter && !status ? 'tile-filled' : ''} ${isActive ? 'tile-selected' : ''}`} key={col} onClick={() => { if (activeRow) setActiveTile(col); }}>{letter}</button>;
          })}</div>;
        })}</div>
        {canNavigateSequence && <button type="button" className="key sequence-arrow sequence-arrow-next" aria-label="Próxima palavra" disabled={selectedWord >= match.sequenceLength - 1} onClick={() => selectSequenceWord(selectedWord + 1)}><span aria-hidden="true">→</span></button>}
        </div>}
      </section>;
      })}</div>
      {(canGuess || match.gameMode === 'DUELO' && canPlay) ? <section className={`keyboard ${match.gameMode === 'DUETO' ? 'keyboard-dueto' : boardCount === 4 ? 'keyboard-quarteto' : ''} ${!canGuess ? 'keyboard-disabled' : ''}`} aria-label="Teclado virtual" aria-disabled={!canGuess}>{LETTER_ROWS.map((row, ri) => <div className="key-row" key={row}>{[...row].map((letter) => {
        if (sequentialQuarteto) {
          const status = (keyStatuses as Map<string, TileStatus>).get(letter);
          return <button key={letter} disabled={!canGuess} className={`key ${status ? `key-${status}` : ''}`} onClick={() => { vibrateForVirtualKey(); setLetter(letter); }}>{letter}</button>;
        }
        if (match.gameMode === 'DUETO' || match.gameMode === 'QUARTETO' || sequentialQuarteto) {
          const statuses = keyStatuses as Map<string, TileStatus>[];
          const segmentClasses = statuses.map((map, boardIndex) => {
            const status = map.get(letter);
            return solvedBoards[boardIndex] ? (status ? 'absent' : 'neutral') : status ?? 'neutral';
          });
          const segmentNames = boardCount === 4 ? ['top-left', 'top-right', 'bottom-left', 'bottom-right'] : ['left', 'right'];
          const segmentClassNames = segmentClasses.map((status, index) => `key-${segmentNames[index]}-${status}`).join(' ');
          return <button key={letter} disabled={!canGuess} className={`key key-split key-split-${boardCount} ${segmentClassNames}`} onClick={() => { vibrateForVirtualKey(); setLetter(letter); }}>{letter}</button>;
        }
        const status = (keyStatuses as Map<string, TileStatus>).get(letter);
        return <button key={letter} disabled={!canGuess} className={`key ${status ? `key-${status}` : ''}`} onClick={() => { vibrateForVirtualKey(); setLetter(letter); }}>{letter}</button>;
      })}{ri === 1 && <button disabled={!canGuess} className="key key-action key-delete" aria-label="Apagar" onClick={() => { vibrateForVirtualKey(); backspace(); }}>⌫</button>}{ri === 2 && <button disabled={!canGuess} className="key key-action" onClick={() => { vibrateForVirtualKey(); submitGuess(); }}>↵</button>}</div>)}</section> : <div className="board-spacer"/>}
      <div className="board-caption">{match.gameMode === 'DUELO' && !finished ? dueloMyTurn ? 'SUA VEZ — FAÇA UMA TENTATIVA' : `VEZ DE ${match.players.find((player) => player.id === match.dueloTurnPlayerId)?.name ?? 'OUTRO JOGADOR'}` : match.gameMode === 'BATTLE_ROYALE' && !finished ? me?.status === 'won' ? 'VOCÊ RESOLVEU — AGUARDE A RODADA TERMINAR' : 'RESOLVA ANTES DOS OUTROS PARA SOBREVIVER' : match.gameMode === 'BATTLE_ROYALE_RACE' && !finished ? `${me?.wordsSolved ?? 0} DE ${match.raceTarget ?? 5} PALAVRAS · SEJA O PRIMEIRO A RESOLVER` : match.gameMode === 'MARATONA' && !finished ? match.overtime && me?.overtimeFinalist && me.status === 'lost' ? 'AGUARDANDO OS OUTROS FINALISTAS' : match.overtime ? 'TEMPO EXTRA · SEJA O PRIMEIRO A RESOLVER A PRÓXIMA PALAVRA' : `${me?.wordsSolved ?? 0} PALAVRAS RESOLVIDAS · CONTINUE` : sequentialQuarteto && !finished ? `${quartetoRevealedBoards} DE 4 PALAVRAS REVELADAS${solvedBoards[quartetoActiveBoard] ? ' · ESTA PALAVRA JÁ FOI RESOLVIDA' : ''}` : match.gameMode === 'SEQUENCIA' && !finished ? `${me?.wordsSolved ?? 0} DE ${match.sequenceLength} PALAVRAS RESOLVIDAS${selectedWordState?.solved ? ' · ESTA PALAVRA JÁ FOI RESOLVIDA' : (selectedWordState?.attempts ?? 0) >= guessLimit ? ' · LIMITE DE TENTATIVAS ATINGIDO' : ''}` : finished ? `A palavra era ${match.solutions?.join(' · ') ?? match.solution}` : canPlay ? boardCount > 1 && solvedBoards.some(Boolean) ? 'PALAVRAS RESOLVIDAS FICAM BLOQUEADAS — CONTINUE NAS OUTRAS' : 'TOQUE EM UMA CASA PARA ESCOLHER ONDE DIGITAR' : 'SUA PARTIDA FOI CONCLUÍDA'}</div>
      </section>
      <aside className={`players-panel ${finished ? 'results-panel' : ''}`}>
      {finished ? <>
        {winner ? <div className="winner-celebration"><span className="fireworks" aria-hidden="true"><i/><i/><i/><i/><i/><i/><i/></span><span className="winner-trophy" aria-hidden="true">🏆</span><p className="eyebrow">{roundWinners.length > 1 ? 'EMPATE — CAMPEÕES DA RODADA' : winner.status === 'won' ? 'CAMPEÃO DA RODADA' : 'MELHOR RESULTADO DA RODADA'}</p>{roundWinners.map((roundWinner) => <div className="round-winner-result" key={roundWinner.id}><h1>{roundWinner.name}</h1><p className="winner-score">{match.gameMode === 'BATTLE_ROYALE_RACE' ? `${roundWinner.wordsSolved ?? 0}/${match.raceTarget ?? 5} palavras resolvidas` : match.gameMode === 'MARATONA' ? `${roundWinner.wordsSolved ?? 0} palavras resolvidas` : match.gameMode === 'SEQUENCIA' ? `${roundWinner.wordsSolved ?? 0}/${match.sequenceLength} palavras · ${roundWinner.sequenceGuessesUsed ?? 0} ${(roundWinner.sequenceGuessesUsed ?? 0) === 1 ? 'tentativa' : 'tentativas'}${roundWinner.status === 'won' ? ` · ${((roundWinner.elapsedMs ?? 0) / 1000).toFixed(1)}s` : ''}` : match.gameMode === 'DUETO' || match.gameMode === 'QUARTETO' || match.gameMode === 'QUARTETO_SEQUENCIAL' ? `${roundWinner.wordsSolved ?? 0}/${match.gameMode === 'DUETO' ? 2 : 4} palavras · ${roundWinner.status === 'won' ? `${roundWinner.guessesUsed ?? roundWinner.attempts} ${(roundWinner.guessesUsed ?? roundWinner.attempts) === 1 ? 'tentativa' : 'tentativas'} · ${((roundWinner.elapsedMs ?? 0) / 1000).toFixed(1)}s` : `Não terminou · ${roundWinner.attempts}/${guessLimit}`}` : roundWinner.status === 'won' ? `${roundWinner.guessesUsed ?? roundWinner.attempts} ${(roundWinner.guessesUsed ?? roundWinner.attempts) === 1 ? 'tentativa' : 'tentativas'} · ${((roundWinner.elapsedMs ?? 0) / 1000).toFixed(1)}s` : `Não terminou · ${roundWinner.attempts}/${guessLimit}`}</p></div>)}</div> : <div className="winner-celebration no-winner"><p className="eyebrow">FIM DE JOGO</p><h1>Rodada encerrada</h1></div>}
        <div className="ranking"><p className="eyebrow">RESULTADO FINAL</p><h2>{match.gameMode === 'BATTLE_ROYALE' || match.gameMode === 'BATTLE_ROYALE_RACE' || match.gameMode === 'MARATONA' ? 'Classificação final' : 'Placar da rodada'}</h2><div className="final-ranking">{(match.ranking ?? []).map((player) => <div className={`final-rank-row ${player.status === 'won' ? 'final-rank-finished' : 'final-rank-unfinished'} ${player.rank === 1 ? 'final-rank-winner' : ''}`} key={player.id}><strong>{player.rank ? String(player.rank).padStart(2, '0') : '—'}</strong><span>{player.name}{player.id === match.me && <small> (você)</small>}</span><small>{match.gameMode === 'BATTLE_ROYALE_RACE' ? `${player.wordsSolved ?? 0}/${match.raceTarget ?? 5} palavras` : match.gameMode === 'MARATONA' ? `${player.wordsSolved ?? 0} palavras resolvidas` : match.gameMode === 'BATTLE_ROYALE' ? (player.rank === 1 ? 'Vencedor' : `Eliminado no round ${player.eliminationRound ?? '—'}`) : match.gameMode === 'SEQUENCIA' ? `${player.wordsSolved ?? 0}/${match.sequenceLength} palavras · ${player.sequenceGuessesUsed ?? 0} ${player.sequenceGuessesUsed === 1 ? 'tentativa' : 'tentativas'}${player.status === 'won' ? ` · ${((player.elapsedMs ?? 0) / 1000).toFixed(1)}s` : ''}` : player.status === 'won' ? `${player.guessesUsed ?? player.attempts} ${(player.guessesUsed ?? player.attempts) === 1 ? 'tentativa' : 'tentativas'} · ${((player.elapsedMs ?? 0) / 1000).toFixed(1)}s` : `Não terminou · ${player.attempts}/${guessLimit}`}</small>{player.rank === 1 && <span className="winner-row-trophy" aria-label="Vencedor">🏆</span>}</div>)}</div></div>
        {match.gameMode === 'BATTLE_ROYALE' || match.gameMode === 'BATTLE_ROYALE_RACE' ? <div className="battle-word-history"><p className="eyebrow">PALAVRAS DA PARTIDA</p><ol>{(match.battleWords ?? []).map((entry, index) => <li key={`${entry.round}-${entry.word}-${index}`}><span>Round {entry.round}: <b>{entry.word}</b></span>{entry.solvedBy ? <small style={{ color: playerNameColor(entry.solvedBy, entry.solvedById) }}>Resolvida por {entry.solvedBy}</small> : entry.skipped && <small>Sem acertos · pulada</small>}</li>)}</ol></div> : <p className="revealed-solutions">{match.gameMode === 'SEQUENCIA' || match.gameMode === 'MARATONA' ? `Palavras da partida: ${(match.solutions ?? []).map((word, index) => `${index + 1}. ${word}`).join(' · ')}` : `${boardCount > 1 ? 'Palavras: ' : 'A palavra era: '}${match.solutions?.join(' · ') ?? match.solution}`}</p>}
        <button className="primary-button play-again" onClick={returnToLobby}>Voltar ao lobby <span>↗</span></button>
      </> : <><div className="panel-heading"><div><p className="eyebrow">{match.gameMode === 'BATTLE_ROYALE' ? `BATTLE ROYALE · RODADA ${match.battleRound ?? 1}` : match.gameMode === 'BATTLE_ROYALE_RACE' ? `CORRIDA DE PALAVRAS · ${me?.wordsSolved ?? 0}/${match.raceTarget ?? 5} PALAVRAS` : 'AO VIVO'}</p><h2>Na disputa <span>{match.players.filter((player) => player.status !== 'lost').length}</span></h2></div><span className="signal">●</span></div>
        <div className="opponent-list">{match.players.map((p, i) => <div className={`opponent-row ${p.id === match.me ? 'is-me' : ''}`} key={p.id}><span className={`avatar avatar-${i % 5}`}>{p.name.slice(0, 1).toUpperCase()}</span><div className="opponent-info"><b>{p.name}{p.id === match.me && <small> (você)</small>}</b><span>{match.gameMode === 'MARATONA' ? match.overtime && p.overtimeFinalist && p.status === 'lost' ? `Aguardando · ${p.wordsSolved ?? 0} palavras` : match.overtime && p.status === 'lost' ? `Espectador · ${p.wordsSolved ?? 0} palavras` : `${p.wordsSolved ?? 0} palavras resolvidas` : match.gameMode === 'BATTLE_ROYALE_RACE' ? `${p.wordsSolved ?? 0}/${match.raceTarget ?? 5} palavras resolvidas` : match.gameMode === 'BATTLE_ROYALE' && p.status === 'lost' ? `Eliminado no round ${p.eliminationRound ?? '—'}` : match.gameMode === 'BATTLE_ROYALE' && p.status === 'won' ? 'Palavra resolvida · salvo nesta rodada' : match.gameMode === 'SEQUENCIA' ? `${p.wordsSolved ?? 0}/${match.sequenceLength} palavras · ${p.status === 'playing' ? `Palavra ${Math.min((p.wordIndex ?? 0) + 1, match.sequenceLength)}` : p.status === 'won' ? 'Concluiu!' : 'Rodada encerrada'}` : p.status === 'won' ? `${p.guessesUsed ?? p.attempts} ${((p.guessesUsed ?? p.attempts) === 1) ? 'tentativa' : 'tentativas'} · ${((p.elapsedMs ?? 0) / 1000).toFixed(1)}s` : p.status === 'lost' ? 'Não terminou' : p.attempts === 0 ? 'Pensando...' : `${p.attempts} de ${guessLimit} tentativas`}</span></div><div className={`attempt-count ${p.status === 'won' ? 'count-won' : ''}`}>{match.gameMode === 'BATTLE_ROYALE_RACE' || match.gameMode === 'MARATONA' ? `${p.wordsSolved ?? 0}` : p.rank ? `${p.rank}º` : p.status === 'won' ? '✓' : `${p.attempts}/${guessLimit}`}</div></div>)}</div>
      </>}
    </aside></div>
    {match.phase === 'playing' && match.countdownEndsAt == null && ((match.gameMode === 'BATTLE_ROYALE' && (me?.status === 'lost' || me?.status === 'won')) || (match.gameMode === 'MARATONA' && match.overtime && me?.status === 'lost' && !me.overtimeFinalist)) && <div className={`battle-elimination-backdrop battle-spectator-backdrop ${spectatorPlayerId ? 'battle-spectator-watch-backdrop' : ''} ${me.status === 'won' ? 'battle-safe-backdrop' : ''}`} role="region" aria-labelledby="battle-spectator-title"><section className={`battle-spectator-panel ${spectatorPlayerId ? 'battle-spectator-watch' : ''}`}><header className="battle-spectator-header"><div><p className="eyebrow"><span className="live-dot"/> {match.gameMode === 'MARATONA' ? 'MARATONA · TEMPO EXTRA' : me.status === 'won' ? 'A SALVO POR ENQUANTO' : 'ASSISTINDO AO VIVO · RODADA ' + (match.battleRound ?? 1)}</p><h1 id="battle-spectator-title">{spectatorPlayerId ? `Assistindo ${match.players.find((p) => p.id === spectatorPlayerId)?.name ?? 'jogador'}` : 'A partida continua'}</h1></div><div className={`timer ${remaining <= 30 ? 'timer-urgent' : ''}`}><span>◷</span>{formattedTime}</div></header>{spectatorPlayerId ? (() => { const watched = match.battleSpectatorPlayers?.find((p) => p.playerId === spectatorPlayerId) ?? (spectatorPlayerId === match.me ? { playerId: match.me, guesses: match.guesses.map(({ word, result }) => ({ word, result })) } : undefined); const statuses = new Map<string, TileStatus>(); for (const guess of watched?.guesses ?? []) [...guess.word].forEach((letter, index) => { const status = guess.result[index]; const previous = statuses.get(letter); if (!previous || KEY_RANK[status] > KEY_RANK[previous]) statuses.set(letter, status); }); const watchedPlayer = match.players.find((p) => p.id === spectatorPlayerId); const remainingPlayers = match.players.filter((player) => player.status === 'playing' || player.status === 'won' || match.gameMode === 'MARATONA' && player.overtimeFinalist); const currentIndex = remainingPlayers.findIndex((player) => player.id === spectatorPlayerId); const nextPlayer = remainingPlayers[(currentIndex + 1) % remainingPlayers.length]; const previousPlayer = remainingPlayers[(currentIndex - 1 + remainingPlayers.length) % remainingPlayers.length]; const canNavigatePlayers = remainingPlayers.length > 1 && currentIndex >= 0; return <><div className="spectator-controls"><button type="button" className="secondary-button" aria-label="Jogador anterior" disabled={!canNavigatePlayers} onClick={() => previousPlayer && setSpectatorPlayerId(previousPlayer.id)}>← Anterior</button><button type="button" className="secondary-button" onClick={() => setSpectatorPlayerId(null)}>Voltar ao resumo</button><button type="button" className="secondary-button" aria-label="Próximo jogador" disabled={!canNavigatePlayers} onClick={() => nextPlayer && setSpectatorPlayerId(nextPlayer.id)}>Próximo →</button></div>{!watchedPlayer || watchedPlayer.status === 'lost' && !(match.gameMode === 'MARATONA' && watchedPlayer.overtimeFinalist) ? <p className="spectator-empty">Este jogador foi eliminado.</p> : <><p className="spectator-empty">Visualização somente leitura · atualizado ao vivo</p><div className="spectator-board" aria-label={`Tentativas de ${watchedPlayer.name}`}>{Array.from({ length: match.guessLimit }, (_, row) => { const guess = watched?.guesses[row]; const letters = guess ? [...guess.word] : []; return <div className="board-row" key={row}>{Array.from({ length: 5 }, (_, col) => <span key={col} className={`tile ${guess ? `tile-${guess.result[col]}` : ''}`}>{letters[col] ?? ''}</span>)}</div>; })}</div><section className="keyboard spectator-keyboard" aria-label={`Teclado de ${watchedPlayer.name}`}>{LETTER_ROWS.map((row) => <div className="key-row" key={row}>{[...row].map((letter) => <span key={letter} className={`key ${statuses.has(letter) ? `key-${statuses.get(letter)}` : ''}`}>{letter}</span>)}</div>)}</section></>}</>; })() : <><div className={`spectator-elimination-recap ${me.status === 'won' ? 'spectator-safe-recap' : ''}`}><span className="battle-elimination-icon" aria-hidden="true">{me.status === 'won' ? '✓' : '×'}</span><div><b>{match.gameMode === 'MARATONA' ? 'Você está assistindo ao tempo extra' : me.status === 'won' ? 'Você está a salvo por enquanto!' : `Você foi eliminado no round ${me.eliminationRound ?? '—'}`}</b>{me.status === 'lost' && match.gameMode === 'BATTLE_ROYALE' && <span>Palavra: <strong>{me.eliminationWord ?? '—'}</strong></span>}</div></div><section className="spectator-section"><div className="spectator-section-heading"><h2>{match.gameMode === 'MARATONA' ? 'Finalistas' : 'Jogadores restantes'}</h2><span>{match.players.filter((player) => player.status === 'playing' || player.status === 'won' || match.gameMode === 'MARATONA' && player.overtimeFinalist).length}</span></div><div className="spectator-players">{match.players.filter((player) => player.status === 'playing' || player.status === 'won' || match.gameMode === 'MARATONA' && player.overtimeFinalist).map((player, index) => <button type="button" className="spectator-player spectator-player-button" key={player.id} onClick={() => setSpectatorPlayerId(player.id)}><span className={`avatar avatar-${index % 5}`}>{player.name.slice(0, 1).toUpperCase()}</span><b>{player.name}</b><span className={player.status === 'won' ? 'spectator-safe' : 'spectator-active'}>{match.gameMode === 'MARATONA' ? `${player.wordsSolved ?? 0} palavras · assistir →` : player.status === 'won' ? 'A salvo nesta rodada' : 'Assistir →'}</span></button>)}</div></section><section className="spectator-section"><h2>{match.gameMode === 'MARATONA' ? 'Outros espectadores' : 'Eliminações'}</h2>{match.gameMode === 'MARATONA' ? match.players.filter((player) => player.status === 'lost' && !player.overtimeFinalist).length ? <ol className="spectator-elimination-list">{match.players.filter((player) => player.status === 'lost' && !player.overtimeFinalist).map((player) => <li key={player.id}><b>{player.name}</b><span>{player.wordsSolved ?? 0} palavras resolvidas</span></li>)}</ol> : <p className="spectator-empty">Todos os outros jogadores estão na disputa.</p> : match.players.filter((player) => player.status === 'lost').length ? <ol className="spectator-elimination-list">{match.players.filter((player) => player.status === 'lost').sort((a, b) => (a.eliminationRound ?? 0) - (b.eliminationRound ?? 0)).map((player) => <li key={player.id}><b>{player.name}</b><span>Round {player.eliminationRound ?? '—'} · “{player.eliminationWord ?? '—'}”</span></li>)}</ol> : <p className="spectator-empty">Ainda não houve eliminações.</p>}</section><section className="spectator-section"><h2>{match.gameMode === 'MARATONA' ? 'Placar da maratona' : 'Palavras puladas'}</h2>{match.gameMode === 'MARATONA' ? <ol className="spectator-elimination-list">{match.players.filter((player) => player.overtimeFinalist).map((player) => <li key={player.id}><b>{player.name}</b><span>{player.wordsSolved ?? 0} palavras resolvidas</span></li>)}</ol> : match.battleWords?.some((entry) => entry.skipped) ? <ol className="spectator-elimination-list">{match.battleWords.filter((entry) => entry.skipped).map((entry) => <li key={`${entry.round}-${entry.word}`}><b>Round {entry.round}</b><span>Palavra: “{entry.word}”</span></li>)}</ol> : <p className="spectator-empty">Ainda não houve palavras puladas.</p>}</section>{match.countdownEndsAt != null && <div className="spectator-countdown"><span>Próxima rodada começa em</span><b>{battleCountdown}s</b></div>}</>}</section></div>}
    {match.phase === 'playing' && match.countdownEndsAt != null && (me?.status === 'playing' || (match.gameMode === 'BATTLE_ROYALE' || match.gameMode === 'BATTLE_ROYALE_RACE') && (me?.status === 'lost' || me?.status === 'won')) && <div className="battle-elimination-backdrop battle-countdown-backdrop" role="status" aria-live="assertive"><section className="battle-elimination-popup battle-countdown-popup"><p className="eyebrow">{match.gameMode === 'BATTLE_ROYALE' ? match.players.filter((player) => player.status === 'playing' || player.status === 'won').length === 2 ? 'BATTLE ROYALE · GRANDE FINAL' : `BATTLE ROYALE · RODADA ${match.battleRound ?? 1}` : match.gameMode === 'BATTLE_ROYALE_RACE' ? `CORRIDA DE PALAVRAS · PALAVRA ${match.battleRound ?? 1}` : `${match.gameMode.replaceAll('_', ' ')} · NOVA PARTIDA`}</p><h1>Prepare-se!</h1><p>A partida começa em</p><strong>{battleCountdown}</strong>{(match.gameMode === 'BATTLE_ROYALE' || match.gameMode === 'BATTLE_ROYALE_RACE') && (() => { const previousWord = match.battleWords?.at(-1); const eliminatedThisRound = match.players.filter((player) => player.status === 'lost' && player.eliminationRound === match.battleRound); return <>{previousWord && <><p className="missed-battle-word">{previousWord.skipped ? 'Palavra que ninguém acertou:' : 'Palavra anterior:'} <b>{previousWord.word}</b></p>{match.gameMode === 'BATTLE_ROYALE_RACE' && previousWord.solvedBy && <p className="missed-battle-word">Quem venceu a rodada: <b><span style={{ color: playerNameColor(previousWord.solvedBy, previousWord.solvedById) }}>{previousWord.solvedBy}</span></b></p>}</>}{match.gameMode === 'BATTLE_ROYALE' && eliminatedThisRound.length > 0 && <div className="countdown-eliminations"><p>Eliminados nesta rodada</p><ul>{eliminatedThisRound.map((player) => <li key={player.id}><b>{player.name}</b><span>Eliminado pela palavra “{player.eliminationWord ?? '—'}”</span></li>)}</ul></div>}</>; })()}</section></div>}
    {notice && <div className="toast" role="status">{notice}</div>}
  </main>;
}
