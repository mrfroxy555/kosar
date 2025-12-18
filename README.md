# Kosárlabda dobó játék (HTML + CSS + JS)
Ez egy modern, reszponzív, canvas-alapú kosárlabdás dobójáték.

## Fájlok
- `index.html` – alap oldal + HUD + modálok
- `style.css` – modern UI (glassmorphism), reszponzív stílusok
- `game.js` – játéklogika (fizika, input, rajzolás, pontszám, idő)
- `basketball-png-1.png` – a labda textúrája (kép)
- `kosar.png` – a kosár/gyűrű/háló képe (kép)

## Futtatás
### Ajánlott: helyi szerverrel
Bizonyos böngészők `file:///` módban korlátozhatják a képek/hangok betöltését. Ezért érdemes kis helyi szervert használni.

1) Nyiss terminált a projekt mappájában.
2) Indíts szervert:

```powershell
python -m http.server 8000
```

3) Nyisd meg böngészőben:
- `http://localhost:8000`

### Alternatíva: egyszerű megnyitás
Az `index.html` duplaklikkel is működhet, de ha a képek nem töltődnek be, használj szervert.

## Irányítás
- **Dobás**: fogd meg a labdát (egérrel/ujjal), húzd hátra, majd engedd el.
- **R**: új játék
- **Esc**: súgó bezárása
- HUD gombok:
  - **Új játék**: újraindítja a kört
  - **Hang: be/ki**: egyszerű WebAudio effektek
  - **Súgó**

## Játékmenet
- A játék alapból **60 másodpercig** tart.
- Minden sikeres kosár **+1 pont**.
- A rekord (best) `localStorage`-ba mentődik.

## Képek (asset-ek)
### Labda
A labda képe: `basketball-png-1.png`
- A játék kör alakra vágja (clip), és a labda méretéhez skálázza.

### Kosár/gyűrű/háló
A kosár képe: `kosar.png`
- A játék a képet két rétegben rajzolja:
  - **hátra** (a labda mögé)
  - **előre** (csak a gyűrű alatti rész), hogy a háló „rá tudjon takarni” a labdára.

## Testreszabás / finomhangolás
### 1) Kosár-kép illesztése (nagyon fontos)
A `game.js` elején találod:

```js
const HOOP_IMG = {
  rimX: 0.43,
  rimY: 0.33,
  rimW: 0.52,
};
```

Mit jelent:
- `rimX`: a gyűrű közepe a képen balról (0..1)
- `rimY`: a gyűrű közepe a képen fentről (0..1)
- `rimW`: a gyűrű szélessége a kép szélességéhez képest (0..1)

Ha azt látod, hogy a labda vizuálisan a gyűrűn megy át, de mégsem számol pontot (vagy fordítva), akkor ezeket az értékeket kell finomhangolni.

### 2) Nehézség / fizika
A `game.js`-ben a fizika fő értékei:

- `G.gravity` – mennyire “húz lefelé” (kisebb = könnyebb kosarat dobni)
- `G.air` – légellenállás (nagyobb = kevésbé lassul)

Dobóerő:
- A dobóerő a `pointerUp()` (kilövés) részben van, és egy `lerp(min,max,...)`-ból jön.

### 3) Kosár magassága
A kosár magasságát a `hoop.setup()` számolja. A fontos sor:
- `this.rimY = state.h * ...`

Nagyobb szorzó → lejjebb kerül a kosár.

### 4) Talaj (pálya) magassága
A talaj (ahol a labda pattog és megáll) itt van:
- `getFloorY()` → alapból `state.h * 0.88`

## Hibakeresés
### A képek nem látszanak
- Indítsd szerverrel (lásd: Futtatás).
- Ellenőrizd, hogy a képek neve pontosan:
  - `basketball-png-1.png`
  - `kosar.png`
  és ugyanabban a mappában vannak, mint az `index.html`.

### A “Vége!” azonnal megjelenik
- Ez akkor fordul elő, ha a `hidden` attribútum CSS-ben felülíródik.
- A projektben már van egy védelem: `[hidden]{display:none !important;}`

## Fejlesztői dokumentáció
Ez a rész a kód felépítését és a fontosabb pontokat írja le, hogy könnyen tudj rajta továbbfejleszteni.

### Fő modulok
- `index.html`: HUD (pont/idő/stb), gombok, modálok.
- `style.css`: reszponzív, “glass” UI, `[hidden]` védelem.
- `game.js`: minden játéklogika egy IIFE-ben (nem szennyezi a globális névteret).

### Fontos state-ek és entitások (`game.js`)
- `state`: méretek (`w/h/dpr`), játék állapot (`running`, `timeLeft`, `score`, `shots`), input (`dragging`, `dragStart`, `dragNow`).
- `ball`: labda pozíció/sebesség (`x/y/vx/vy`), előző pozíció (`prevX/prevY`), `held` (kézben van-e).
- `hoop`: a fizikai gyűrű/palánk adatai (rim pozíció, backboard téglalap), valamint a mozgás (amp/speed/phase).

### Játékciklus (render + update)
A fő loop a `step(t)` függvény, `requestAnimationFrame(step)`-pel fut.

Fő lépések:
1. Időzítő frissítése (`timeLeft`), 0-nál `endGame()`.
2. Fizika frissítés (ha a labda “repül”):
   - gravitáció (`G.gravity`), légellenállás (`G.air`)
   - pozíció integrálás (x/y)
   - ütközések: palánk (`resolveBackboard()`), gyűrű “postok” (`resolveRimPosts()`), pálya szélek/talaj (`resolveWorldBounds()`)
   - pontellenőrzés (`checkScore()`)
3. Rajzolás, fix sorrenddel:
   - háttér (`drawBackground()`)
   - állvány + palánk (`drawStandAndBackboard()` a `drawHoopBack()`-ből)
   - kosár kép “hátra” (`drawHoopBack()`)
   - célzás/preview (`drawAim()`)
   - labda (`drawBall()`)
   - kosár kép “előre, háló takarás” (`drawHoopFront()`)

### Input (egér + touch)
Pointer események:
- `pointerdown`: ha a labda `held`, akkor megfogás (drag kezdés)
- `pointermove`: húzás frissítése
- `pointerup`: kilövés (slingshot)

A dobás:
- a húzás vektora (`dragStart - dragNow`) adja a kilövés irányát
- a húzás hossza adja az erőt (`maxPull` + `lerp(min,max, pull/maxPull)`)

### Pontszámítás (kosár érzékelés)
A `checkScore()` akkor ad pontot, ha:
- a labda lefelé **átmetszi** a gyűrű “vonalát” (`prevY < rimY && y >= rimY`)
- a labda X pozíciója a két gyűrűpont között van (kis toleranciával)
- elég gyors lefelé (`vy` küszöb), hogy ne “csaljon” oldalról

Megjegyzés: a kosár képe és a fizikai gyűrű illesztése a `HOOP_IMG` konstanssal történik.

### Kép illesztés (kosár)
A `HOOP_IMG` megmondja, hogy a kosár képen belül hol van a fizikai gyűrű:
- `rimX`, `rimY`: a gyűrű közepe a képen (0..1)
- `rimW`: a gyűrű szélessége a kép szélességéhez képest

A `getHoopImageRect()` a képet úgy skálázza és pozicionálja, hogy a fizikai gyűrű szélességhez igazodjon.

### Hang
A `Audio` modul egyszerű WebAudio “beep” effektekkel dolgozik:
- `swish()` kosárnál
- `rim()` ütközéseknél
- `click()` gomb/dobás

### Tipikus bővítések
- Nehézségi szintek: `G.gravity`, dobóerő, kosár mozgása (`hoop.amp/speed`).
- Több dobópozíció: `ball.reset()` kezdő pozíció randomizálása.
- Combo / bónusz: `checkScore()`-ban sorozat számolás.
- "Magnet" / aim assist: pont számolás előtt enyhe X-korrekció a gyűrű közép felé, ha közel van.

## Licenc / megjegyzés
A képek (PNG-k) licencét te kezeled (amit beletettél). A kód szabadon módosítható a projektedben.
