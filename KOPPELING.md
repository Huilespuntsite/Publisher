# Koppeling scripts-app ↔ opnames-website

## Hoe het werkt
Beide apps gebruiken **dezelfde privé GitHub-repository** als opslag. In de scripts-app is dat de repository
die al bij Instellingen → Synchroniseren staat (met dezelfde sleutel). In de opnames-website vul je die
repository in bij "Opslag-repository". Er hoeft dus niets nieuws ingevuld te worden.

In die repository staat:

| Bestand | Van wie | Inhoud |
|---|---|---|
| `scripts-data.json` | scripts-app | series en scripts (de opnames-website leest dit alleen) |
| `library.json` | opnames-website en `koppeling.js` | mappen en opnames |
| `files/<id>/media.<ext>` of `part-N.bin` | opnames-website en `koppeling.js` | de bestanden zelf |

Een opname in `library.json` heeft naast de gewone velden (`id, name, folder, type, ext, size, added, parts`)
de optionele velden `scriptId` (id uit `scripts-data.json`), `marks` (`[{at, snip}]`, dezelfde markeringen als
bij de opnames in de scripts-app), `duration`, `thumb` en `source`.

De opnames-website laat nu series in de zijbalk zien, de scriptnaam bij elke gekoppelde opname,
de markeringen (tik om naar dat punt te springen) en een keuzelijst "Bij script" om een opname te koppelen.

## Voor de scripts-app: `koppeling.js`
Los bestand zonder afhankelijkheden. Zet het naast `index.html`, neem het op in `ASSETS` van `sw.js`
en laad het met `<script src="koppeling.js"></script>`.

```js
const k = Koppeling.open(data.settings.syncRepo, data.settings.syncToken);
await k.check();                                   // controleert toegang en dat de repo privé is
await k.upload(blob, { name, scriptId, marks, duration, folder: 'Serie 1' }, (n, van) => {});
const { items, folders } = await k.list();
const blob = await k.download(items[0]);           // voor afspelen of openPublish({ blob, ... })
await k.link(itemId, scriptId);                    // koppelen, of '' om los te maken
await k.remove(itemId);
```

Voorgestelde haken in de scripts-app (alleen die plekken aanpassen):
1. Bij elke opname bij Present scripts een knop **Naar bibliotheek** → `k.upload(blob, { name: scriptName(x), scriptId: x.id, marks: m.marks, duration: m.duration, folder: seriesOf(x.seriesId).name })`.
2. Een weergave **Opnames** die `k.list()` toont, met afspelen via `k.download()` en **Publiceren** via de bestaande `openPublish({ blob, name, scriptId })`.

## Voor de koppel-app (hub)
De hub hoeft alleen dezelfde repository te lezen: `scripts-data.json` en `library.json` zijn gewone JSON-bestanden.
Schrijf naar `library.json` alleen via `koppeling.js` (of dezelfde commit-methode met `base_tree`), zodat
andere bestanden in de repository bewaard blijven en gelijktijdige wijzigingen netjes opnieuw worden geprobeerd.

## Let op
- Maximaal 300 MB per bestand; grote bestanden worden in stukken van 20 MB opgeslagen.
- De repository moet **privé** zijn. De sleutel heeft alleen "Contents: Read and write" op die repository nodig.
- De scripts-app schrijft `scripts-data.json` met de gewone GitHub-API en de opnames-website met commits;
  een botsing wordt door beide kanten automatisch opnieuw geprobeerd.
