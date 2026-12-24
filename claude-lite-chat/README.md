# Claude Lite Chat

Lichtgewicht AI-chat in de zijbalk van VS Code. Geen dependencies en geen buildstap: de extensie praat rechtstreeks met de Claude API en toont het antwoord live (streaming).

## Starten (ontwikkelmodus)

1. Open deze map in VS Code.
2. Druk op F5. Er opent een nieuw VS Code-venster met de extensie geladen.
3. Klik in de activiteitenbalk op het Claude Lite-icoon.
4. Klik bovenaan op "API-sleutel" en plak je Anthropic API-sleutel. Die wordt opgeslagen in de geheimenopslag van VS Code, niet in je instellingen.

## Gebruik

- Enter verstuurt, Shift+Enter geeft een nieuwe regel.
- Vink "Actief bestand/selectie meesturen" aan om je code als context mee te geven (maximaal 20.000 tekens).
- Sneltoets Ctrl+Alt+C (Cmd+Alt+C op Mac) stelt een vraag over je selectie of het actieve bestand.
- Codeblokken in antwoorden hebben een Kopieer-knop.

## Instellingen

| Instelling | Standaard |
| --- | --- |
| `claudeLite.model` | `claude-sonnet-5-5` |
| `claudeLite.maxTokens` | `2048` |
| `claudeLite.maxHistoryMessages` | `20` |
| `claudeLite.includeContextByDefault` | `false` |
| `claudeLite.systemPrompt` | korte codeerassistent, antwoordt in jouw taal |

## Installeren als .vsix

```
npx @vscode/vsce package
code --install-extension claude-lite-chat-0.1.0.vsix
```
