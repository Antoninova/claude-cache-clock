# Cache Clock: timer della cache per Claude Code

Una mod per Claude Code (terminale e scheda Code dell'app desktop) che mostra sopra la casella di testo quanto manca alla scadenza della cache del prompt, e con un tasto la tiene attiva mentre sei via, così al ritorno non paghi la riscrittura di tutta la chat.

```
⏱ Cache 42 min · 186k token   [Mantieni attiva 4 h]
```

## Come funziona

- **Il timer non consuma token.** Ogni risposta riporta quanti token sono stati scritti nella cache e per quanto (5 minuti o 1 ora). La mod segna l'ora di ogni richiesta e somma quella durata.
- **Mantieni attiva** manda, circa 6 minuti prima della scadenza, un piccolo ping su una copia della conversazione: la cache si rinnova e la chat non si allunga. Si ferma da solo quando scrivi di nuovo, quando finisce il tempo o se la cache era già scaduta.
- Il computer deve restare acceso con Claude aperto, altrimenti i ping non partono.

## Quanto si risparmia

Con C = token della chat (rapporti di prezzo ufficiali rispetto a un token normale):

| Situazione | Costo |
|---|---|
| Ritorno a cache scaduta (riscrittura, cache da 1 ora) | 2 × C |
| Ritorno a cache attiva (lettura) | 0,1 × C |
| Ogni ping di mantenimento | 0,1 × C |

Risparmio = 1,9 × C − ping × 0,1 × C: conviene fino a circa 18 ping, cioè circa 18 ore. Con la cache da 5 minuti il mantenimento non conviene e la mod lo dice.

## Comandi

- `/cache`: stato e calcoli per la chat aperta
- `/cache warm 8`: tiene attiva la cache per 8 ore (massimo 24)
- `/cache stop`: ferma il mantenimento

## Installazione

Al prompt di una sessione Claude Code nel terminale:

```
/plugin install cache-clock --marketplace Antoninova/claude-cache-clock
```

Rispondi `y` ad `Add marketplace?`, poi scegli lo scope (user per averla in ogni sessione).

Da una shell:

```
claude plugin install cache-clock --marketplace Antoninova/claude-cache-clock
```

Nell'app desktop, dove `/plugin` non funziona: clicca + accanto alla casella di testo, poi Plugins, Add marketplace con `Antoninova/claude-cache-clock`, poi Add plugin.

## Licenza

MIT
