# Schach gegen KI

Ein Schachspiel im Browser, bei dem der Gegner ein Sprachmodell über die
[Groq API](https://console.groq.com/) ist. Kein Server, kein Build-Step —
einfach `index.html` im Browser öffnen.

## Nutzung

1. `index.html` im Browser öffnen (Doppelklick genügt).
2. Kostenlosen API-Key von [console.groq.com/keys](https://console.groq.com/keys)
   holen, oben eintragen und auf „Speichern" klicken.
3. Farbe und Schwierigkeit wählen, „Neues Spiel" klicken und losspielen.

Der API-Key wird ausschließlich im `localStorage` des Browsers gespeichert und
direkt von dort an Groq gesendet — er landet nie in diesem Repository.

## Schwierigkeitsstufen

Der Regler steuert, wie viel „Nachdenkzeit" das Modell bekommt:

| Stufe | Verhalten |
|-------|-----------|
| 1 Anfänger | Antwortet sofort, spielt sprunghaft |
| 2 Leicht | Antwortet sofort, etwas fokussierter |
| 3 Mittel | Denkt kurz nach, bevor sie zieht |
| 4 Schwer | Denkt ausführlich nach |
| 5 Sehr schwer | Drei Analysen, der häufigste Zug gewinnt |

## Aufbau

| Datei | Zweck |
|-------|-------|
| `index.html` | Seitenstruktur und CDN-Einbindungen |
| `styles.css` | Layout und Design |
| `ai-opponent.js` | Groq-Anbindung, Prompts, Zug-Auswertung |
| `chess-ui.js` | Spiellogik, Brett, Zugliste, Bedienung |
| `img/chesspieces/` | Figuren-Grafiken |

Regelwerk über [chess.js](https://github.com/jhlywa/chess.js), Brettdarstellung
über [chessboard.js](https://chessboardjs.com/).

## Hinweis

Sprachmodelle spielen kein starkes Schach — sie berechnen keine Varianten,
sondern wählen aus einer Liste legaler Züge. Für einen wirklich starken Gegner
wäre eine echte Engine wie Stockfish nötig.
