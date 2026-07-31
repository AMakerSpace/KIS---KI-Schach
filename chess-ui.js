// Spiellogik: chess.js als Single Source of Truth, chessboard.js fürs Brett,
// Steuerung von Zügen, Zugliste, Statusanzeige und Spielende-Erkennung.

(function () {
  let game = new Chess();
  let board = null;
  let humanColor = "w";
  let aiThinking = false;

  const boardEl = document.getElementById("board");
  const statusBar = document.getElementById("statusBar");
  const toastEl = document.getElementById("toast");
  const moveListEl = document.getElementById("moveList");
  const colorSelect = document.getElementById("colorSelect");
  const newGameBtn = document.getElementById("newGameBtn");
  const undoBtn = document.getElementById("undoBtn");

  const apiKeyInput = document.getElementById("apiKeyInput");
  const toggleKeyVisibility = document.getElementById("toggleKeyVisibility");
  const saveKeyBtn = document.getElementById("saveKeyBtn");
  const clearKeyBtn = document.getElementById("clearKeyBtn");

  const difficultySlider = document.getElementById("difficultySlider");
  const difficultyLabel = document.getElementById("difficultyLabel");
  const difficultyHint = document.getElementById("difficultyHint");

  const promotionOverlay = document.getElementById("promotionOverlay");
  let pendingPromotion = null;

  const DIFFICULTY_HINTS = {
    1: "Antwortet sofort, spielt sprunghaft. Gut zum lockeren Üben.",
    2: "Antwortet sofort, etwas fokussierter.",
    3: "Denkt kurz nach, bevor sie zieht.",
    4: "Denkt ausführlich nach — braucht spürbar länger.",
    5: "Rechnet drei Analysen und nimmt den häufigsten Zug. Am langsamsten.",
  };

  const PIECE_THEME = "img/chesspieces/wikipedia/{piece}.png";

  function showToast(message, type) {
    toastEl.textContent = message;
    toastEl.className = "toast " + (type || "info");
  }

  function hideToast() {
    toastEl.className = "toast hidden";
  }

  function setControlsEnabled(enabled) {
    newGameBtn.disabled = !enabled;
    undoBtn.disabled = !enabled;
    colorSelect.disabled = !enabled;
    difficultySlider.disabled = !enabled;
    board.draggable = enabled;
  }

  function renderMoveList() {
    const history = game.history();
    moveListEl.innerHTML = "";
    for (let i = 0; i < history.length; i += 2) {
      const li = document.createElement("li");
      const moveNo = i / 2 + 1;
      const white = history[i] || "";
      const black = history[i + 1] || "";
      li.textContent = `${moveNo}. ${white}${black ? "  " + black : ""}`;
      moveListEl.appendChild(li);
    }
    moveListEl.scrollTop = moveListEl.scrollHeight;
  }

  function updateStatus(extra) {
    if (extra) {
      statusBar.textContent = extra;
      return;
    }
    if (game.in_checkmate()) {
      const winner = game.turn() === "w" ? "Schwarz" : "Weiß";
      statusBar.textContent = `Schachmatt — ${winner} gewinnt.`;
      return;
    }
    if (game.in_stalemate()) {
      statusBar.textContent = "Patt — Remis.";
      return;
    }
    if (game.in_draw()) {
      statusBar.textContent = "Remis.";
      return;
    }
    const turnName = game.turn() === "w" ? "Weiß" : "Schwarz";
    const check = game.in_check() ? " (Schach)" : "";
    statusBar.textContent = `${turnName} ist am Zug${check}`;
  }

  function isGameOver() {
    return game.in_checkmate() || game.in_stalemate() || game.in_draw();
  }

  function onDragStart(source, piece) {
    if (aiThinking || isGameOver() || pendingPromotion) return false;
    if (game.turn() !== humanColor) return false;
    if (piece.startsWith(humanColor === "w" ? "b" : "w")) return false;
  }

  function isPromotionMove(source, target) {
    const candidates = game.moves({ square: source, verbose: true });
    return candidates.some((m) => m.to === target && m.flags.includes("p"));
  }

  function onDrop(source, target) {
    if (isPromotionMove(source, target)) {
      pendingPromotion = { source, target };
      showPromotionOverlay();
      return;
    }

    const move = game.move({ from: source, to: target, promotion: "q" });
    if (move === null) return "snapback";

    afterHumanMoveApplied();
  }

  function onSnapEnd() {
    if (pendingPromotion) return;
    board.position(game.fen());
  }

  function showPromotionOverlay() {
    promotionOverlay.classList.remove("hidden");
  }

  function hidePromotionOverlay() {
    promotionOverlay.classList.add("hidden");
  }

  function resolvePromotion(piece) {
    if (!pendingPromotion) return;
    const { source, target } = pendingPromotion;
    pendingPromotion = null;
    hidePromotionOverlay();

    if (!piece) {
      board.position(game.fen());
      return;
    }

    const move = game.move({ from: source, to: target, promotion: piece });
    if (move === null) {
      board.position(game.fen());
      return;
    }

    board.position(game.fen());
    afterHumanMoveApplied();
  }

  function afterHumanMoveApplied() {
    hideToast();
    renderMoveList();
    updateStatus();

    if (isGameOver()) {
      return;
    }

    requestAiMove();
  }

  async function requestAiMove() {
    if (!AiOpponent.getApiKey()) {
      showToast("Bitte zuerst deinen Groq API-Key eintragen und speichern.", "error");
      return;
    }

    aiThinking = true;
    setControlsEnabled(false);
    updateStatus("KI denkt…");

    try {
      const legalMoves = game.moves();
      const fen = game.fen();
      const colorToMove = game.turn();
      const level = parseInt(difficultySlider.value, 10);
      const levelName = AiOpponent.getLevelConfig(level).name;

      const move = await AiOpponent.getMove(fen, legalMoves, colorToMove, {
        level,
        history: game.history().join(" "),
        onProgress: (info) => {
          if (info.phase === "retry") {
            updateStatus(`KI denkt… (${levelName}, Korrektur ${info.attempt})`);
          } else if (info.total > 1) {
            updateStatus(`KI denkt… (${levelName}, Analyse ${info.sample}/${info.total})`);
          } else {
            updateStatus(`KI denkt… (${levelName})`);
          }
        },
        onFallback: (fallback, badReply) => {
          showToast(
            `Die Antwort der KI ("${badReply}") war kein gültiger Zug. Es wurde stattdessen "${fallback}" gespielt.`,
            "error"
          );
        },
      });

      const result = game.move(move);
      if (!result) {
        showToast(`Unerwarteter Fehler: Zug "${move}" konnte nicht ausgeführt werden.`, "error");
      } else {
        board.position(game.fen());
        renderMoveList();
      }
    } catch (err) {
      handleAiError(err);
    } finally {
      aiThinking = false;
      setControlsEnabled(true);
      updateStatus();
    }
  }

  function handleAiError(err) {
    if (err.code === "NO_KEY") {
      showToast("Bitte zuerst deinen Groq API-Key eintragen und speichern.", "error");
      return;
    }
    if (err.status === 401) {
      showToast("Ungültiger API-Key. Bitte überprüfen und erneut speichern.", "error");
      return;
    }
    if (err.status === 429) {
      showToast("Rate-Limit erreicht. Bitte kurz warten und den Zug erneut anfordern.", "error");
      return;
    }
    if (err.status && err.status >= 500) {
      showToast("Die Groq API ist gerade nicht erreichbar. Bitte später erneut versuchen.", "error");
      return;
    }
    showToast(`Fehler: ${err.message || "Unbekannter Fehler bei der Anfrage an die KI."}`, "error");
  }

  function startNewGame() {
    game = new Chess();
    pendingPromotion = null;
    hidePromotionOverlay();
    hideToast();

    let chosen = colorSelect.value;
    if (chosen === "random") {
      chosen = Math.random() < 0.5 ? "w" : "b";
    }
    humanColor = chosen;

    board.orientation(humanColor === "w" ? "white" : "black");
    board.position(game.fen());
    renderMoveList();
    updateStatus();

    if (humanColor !== game.turn()) {
      requestAiMove();
    }
  }

  function undoMove() {
    if (aiThinking) return;
    pendingPromotion = null;
    hidePromotionOverlay();
    // Einen menschlichen Zug + den folgenden KI-Zug zurücknehmen.
    game.undo();
    game.undo();
    hideToast();
    board.position(game.fen());
    renderMoveList();
    updateStatus();
  }

  function initApiKeyUi() {
    const stored = AiOpponent.getApiKey();
    if (stored) apiKeyInput.value = stored;

    toggleKeyVisibility.addEventListener("click", () => {
      apiKeyInput.type = apiKeyInput.type === "password" ? "text" : "password";
    });

    saveKeyBtn.addEventListener("click", () => {
      AiOpponent.saveApiKey(apiKeyInput.value);
      showToast("API-Key gespeichert.", "success");
    });

    clearKeyBtn.addEventListener("click", () => {
      AiOpponent.clearApiKey();
      apiKeyInput.value = "";
      showToast("API-Key gelöscht.", "info");
    });
  }

  function renderDifficulty() {
    const level = parseInt(difficultySlider.value, 10);
    difficultyLabel.textContent = AiOpponent.getLevelConfig(level).name;
    difficultyHint.textContent = DIFFICULTY_HINTS[level] || "";
  }

  function initDifficultyUi() {
    difficultySlider.value = String(AiOpponent.getDifficulty());
    renderDifficulty();

    difficultySlider.addEventListener("input", renderDifficulty);
    difficultySlider.addEventListener("change", () => {
      AiOpponent.saveDifficulty(parseInt(difficultySlider.value, 10));
    });
  }

  function init() {
    board = Chessboard("board", {
      draggable: true,
      position: "start",
      pieceTheme: PIECE_THEME,
      onDragStart,
      onDrop,
      onSnapEnd,
    });

    initApiKeyUi();
    initDifficultyUi();
    renderMoveList();
    updateStatus();

    newGameBtn.addEventListener("click", startNewGame);
    undoBtn.addEventListener("click", undoMove);

    promotionOverlay.querySelectorAll(".promotion-choice").forEach((btn) => {
      btn.addEventListener("click", () => resolvePromotion(btn.dataset.piece));
    });
  }

  document.addEventListener("DOMContentLoaded", init);
})();
