// Anbindung an die Groq API (OpenAI-kompatibel, kostenloser Free-Tier):
// speichert den API-Key lokal und lässt das Modell anhand von FEN + Liste
// legaler Züge einen Zug wählen.
//
// Die Schwierigkeitsstufe steuert, wie viel "Nachdenkzeit" das Modell bekommt:
// mehr Token zum Analysieren, niedrigere Temperatur (fokussierter statt zufällig)
// und auf den höchsten Stufen mehrere unabhängige Analysen, aus denen der am
// häufigsten gewählte Zug gewinnt (Mehrheitsentscheid).

const GROQ_MODEL = "llama-3.3-70b-versatile";
const GROQ_API_URL = "https://api.groq.com/openai/v1/chat/completions";
const API_KEY_STORAGE_KEY = "groqApiKey";
const DIFFICULTY_STORAGE_KEY = "chessDifficulty";
const MAX_MOVE_RETRIES = 3;

// Stufe 1-5. think=false lässt das Modell sofort antworten (schnell, schwach),
// think=true erlaubt eine schriftliche Analyse vor dem Zug (langsam, stärker).
const DIFFICULTY_LEVELS = {
  1: { name: "Anfänger",   think: false, maxTokens: 20,   temperature: 1.2, samples: 1 },
  2: { name: "Leicht",     think: false, maxTokens: 20,   temperature: 0.9, samples: 1 },
  3: { name: "Mittel",     think: true,  maxTokens: 450,  temperature: 0.7, samples: 1 },
  4: { name: "Schwer",     think: true,  maxTokens: 900,  temperature: 0.5, samples: 1 },
  5: { name: "Sehr schwer",think: true,  maxTokens: 900,  temperature: 0.6, samples: 3 },
};

const AiOpponent = (function () {
  function getApiKey() {
    return localStorage.getItem(API_KEY_STORAGE_KEY) || "";
  }

  function saveApiKey(key) {
    localStorage.setItem(API_KEY_STORAGE_KEY, key.trim());
  }

  function clearApiKey() {
    localStorage.removeItem(API_KEY_STORAGE_KEY);
  }

  function getDifficulty() {
    const stored = parseInt(localStorage.getItem(DIFFICULTY_STORAGE_KEY), 10);
    return DIFFICULTY_LEVELS[stored] ? stored : 3;
  }

  function saveDifficulty(level) {
    localStorage.setItem(DIFFICULTY_STORAGE_KEY, String(level));
  }

  function getLevelConfig(level) {
    return DIFFICULTY_LEVELS[level] || DIFFICULTY_LEVELS[3];
  }

  function normalizeMove(text) {
    return text
      .trim()
      .replace(/^[\s"'`*.]+|[\s"'`*.]+$/g, "")
      .replace(/[+#!?]+$/g, "");
  }

  function matchSingle(candidate, legalMoves) {
    const cleaned = normalizeMove(candidate);
    if (!cleaned) return null;
    if (legalMoves.includes(cleaned)) return cleaned;

    const lower = cleaned.toLowerCase();
    return legalMoves.find((m) => m.toLowerCase() === lower) || null;
  }

  // Zieht den Zug aus einer Antwort, die auch längere Analysetexte enthalten kann.
  // Reihenfolge: markierte "ZUG:"-Zeile, dann ganze Antwort, dann letzte Zeile,
  // zuletzt der letzte im Text vorkommende legale Zug (das Fazit steht am Ende).
  function extractMove(rawText, legalMoves) {
    if (!rawText) return null;

    const tagged = [...rawText.matchAll(/ZUG:\s*([^\s\n]+)/gi)];
    if (tagged.length) {
      const hit = matchSingle(tagged[tagged.length - 1][1], legalMoves);
      if (hit) return hit;
    }

    const whole = matchSingle(rawText, legalMoves);
    if (whole) return whole;

    const lines = rawText.split("\n").map((l) => l.trim()).filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i--) {
      const hit = matchSingle(lines[i], legalMoves);
      if (hit) return hit;
    }

    const tokens = rawText.split(/[\s,;:()\[\]"'`*]+/).filter(Boolean);
    for (let i = tokens.length - 1; i >= 0; i--) {
      const hit = matchSingle(tokens[i], legalMoves);
      if (hit) return hit;
    }

    return null;
  }

  function buildSystemPrompt(think) {
    if (!think) {
      return (
        "You are a chess engine opponent. You will be given a FEN position and a " +
        "list of legal moves in SAN notation. Choose the single best move from " +
        "that exact list. Respond with ONLY the chosen move exactly as it appears " +
        "in the list - no explanation, no punctuation, no move number."
      );
    }
    return (
      "You are a strong chess engine opponent. You will be given a FEN position " +
      "and a list of legal moves in SAN notation.\n\n" +
      "Think before you answer. Briefly consider:\n" +
      "- Are you or your opponent in check, or is a piece hanging?\n" +
      "- Any tactics available: captures, forks, pins, checks, mate threats?\n" +
      "- What does your opponent threaten in reply?\n" +
      "- If you are far ahead in material, prefer forcing lines that lead to " +
      "checkmate; avoid repeating the same position over and over.\n\n" +
      "Keep the analysis short. Then end your reply with a final line in exactly " +
      "this format:\nZUG: <move>\n" +
      "The move after 'ZUG:' MUST be copied character-for-character from the list " +
      "of legal moves."
    );
  }

  async function callModel(userPrompt, config) {
    const apiKey = getApiKey();
    if (!apiKey) {
      const err = new Error("Kein API-Key gesetzt.");
      err.code = "NO_KEY";
      throw err;
    }

    const response = await fetch(GROQ_API_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: GROQ_MODEL,
        max_tokens: config.maxTokens,
        temperature: config.temperature,
        messages: [
          { role: "system", content: buildSystemPrompt(config.think) },
          { role: "user", content: userPrompt },
        ],
      }),
    });

    if (!response.ok) {
      let detail = "";
      try {
        const body = await response.json();
        detail = body?.error?.message || "";
      } catch (_) {
        // ignore body parse failure
      }
      const err = new Error(detail || `Groq API Fehler (${response.status})`);
      err.status = response.status;
      throw err;
    }

    const data = await response.json();
    return (data.choices?.[0]?.message?.content || "").trim();
  }

  function buildPrompt(fen, legalMoves, colorToMove, history, think) {
    const colorName = colorToMove === "w" ? "White" : "Black";
    let prompt = `Position (FEN): ${fen}\n`;
    if (history) prompt += `Moves so far: ${history}\n`;
    prompt += `It is ${colorName}'s turn.\n`;
    prompt += `Legal moves: ${legalMoves.join(", ")}\n`;
    prompt += think
      ? "Analyse briefly, then give your final answer as 'ZUG: <move>'."
      : "Choose one move from this list and respond with only that move.";
    return prompt;
  }

  // Eine einzelne Analyse inkl. Korrektur-Retries. Gibt einen legalen Zug
  // zurück oder null, wenn das Modell durchgehend Unbrauchbares liefert.
  async function requestOneMove(fen, legalMoves, colorToMove, history, config, onProgress) {
    let lastBadReply = null;

    for (let attempt = 0; attempt <= MAX_MOVE_RETRIES; attempt++) {
      if (attempt > 0 && typeof onProgress === "function") {
        onProgress({ phase: "retry", attempt });
      }

      const prompt =
        attempt === 0
          ? buildPrompt(fen, legalMoves, colorToMove, history, config.think)
          : `Your previous answer "${lastBadReply}" did not contain a move from the ` +
            `legal moves list. Reply with exactly one move from this list and ` +
            `nothing else: ${legalMoves.join(", ")}`;

      // Korrekturversuche brauchen keine lange Analyse mehr.
      const attemptConfig =
        attempt === 0 ? config : { ...config, think: false, maxTokens: 20 };

      const reply = await callModel(prompt, attemptConfig);
      const matched = extractMove(reply, legalMoves);
      if (matched) return { move: matched, lastBadReply };

      lastBadReply = reply;
    }

    return { move: null, lastBadReply };
  }

  // Fragt das Modell nach einem Zug. Gibt einen SAN-String aus legalMoves zurück.
  // Auf hohen Stufen werden mehrere Analysen durchgeführt und der am häufigsten
  // gewählte Zug genommen. Liefert das Modell durchgehend Unbrauchbares, wird ein
  // zufälliger legaler Zug als Fallback gewählt (das Spiel darf nie hängen bleiben).
  async function getMove(fen, legalMoves, colorToMove, options) {
    const opts = options || {};
    const config = getLevelConfig(opts.level ?? getDifficulty());
    const onProgress = opts.onProgress;
    const onFallback = opts.onFallback;
    const history = opts.history || "";

    const votes = new Map();
    let lastBadReply = null;

    for (let sample = 0; sample < config.samples; sample++) {
      if (typeof onProgress === "function") {
        onProgress({ phase: "analysing", sample: sample + 1, total: config.samples });
      }

      const result = await requestOneMove(
        fen,
        legalMoves,
        colorToMove,
        history,
        config,
        onProgress
      );
      if (result.lastBadReply) lastBadReply = result.lastBadReply;
      if (result.move) votes.set(result.move, (votes.get(result.move) || 0) + 1);
    }

    if (votes.size) {
      let best = null;
      let bestCount = -1;
      votes.forEach((count, move) => {
        if (count > bestCount) {
          best = move;
          bestCount = count;
        }
      });
      return best;
    }

    const fallback = legalMoves[Math.floor(Math.random() * legalMoves.length)];
    if (typeof onFallback === "function") onFallback(fallback, lastBadReply);
    return fallback;
  }

  return {
    getApiKey,
    saveApiKey,
    clearApiKey,
    getDifficulty,
    saveDifficulty,
    getLevelConfig,
    getMove,
    LEVELS: DIFFICULTY_LEVELS,
  };
})();
