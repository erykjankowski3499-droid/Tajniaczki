const http = require("http");
const fs = require("fs");
const path = require("path");
const { WebSocketServer } = require("ws");
const QRCode = require("qrcode");
const SLOWA = require("./slowa");

const PORT = process.env.PORT || 3000;
const KATALOG_PUBLICZNY = path.join(__dirname, "public");
const SCIEZKA_JSQR = require.resolve("jsqr/dist/jsQR.js");
const CZAS_ZYCIA_PUSTEGO_POKOJU_MS = 30 * 60 * 1000;
const INTERWAL_PING_MS = 25 * 1000;
const MIN_GRACZY = 4;
const DOZWOLONE_CZASY_TURY = [0, 60, 90, 120, 180];

const PUNKTY_ZA_TRAFIENIE = 1;
const PUNKTY_LEKTORA_ZA_TRAFIENIE = 1;
const PUNKTY_ZA_WYGRANA = 2;

const PRZECIWNIK = { czerwoni: "niebiescy", niebiescy: "czerwoni" };
const NAZWA = { czerwoni: "Czerwoni", niebiescy: "Niebiescy" };

const TYPY_PLIKOW = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".ico": "image/x-icon"
};

/** @type {Map<string, object>} */
const pokoje = new Map();

function przetasuj(tablica) {
  const kopia = [...tablica];
  for (let i = kopia.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [kopia[i], kopia[j]] = [kopia[j], kopia[i]];
  }
  return kopia;
}

function pobierzPokoj(kod) {
  let pokoj = pokoje.get(kod);
  if (!pokoj) {
    pokoj = {
      kod,
      klienci: new Set(),
      // Uczestnicy po nicku – punkty, drużyna i rola przetrwają odświeżenie strony.
      uczestnicy: new Map(),
      faza: "lobby",
      karty: [],
      tura: null,
      haslo: null,
      proby: 0,
      zwyciezca: null,
      powodKonca: "",
      // Hasła podane w bieżącej partii – gracze widzą je pod planszą.
      hasla: [],
      // Wskazania graczy zgadującej drużyny: indeks karty -> nicki.
      wskazania: {},
      ustawienia: { czasTury: 0 },
      // Gospodarz (założyciel pokoju) może wyrzucać graczy, zmieniać ustawienia i restartować grę.
      gospodarz: null,
      koniecCzasu: null,
      timerTury: null,
      timerUsuniecia: null
    };
    pokoje.set(kod, pokoj);
  }
  clearTimeout(pokoj.timerUsuniecia);
  return pokoj;
}

function aktywniUczestnicy(pokoj) {
  return [...pokoj.uczestnicy.values()].filter((u) => u.polaczony);
}

function czlonkowie(pokoj, druzyna) {
  return aktywniUczestnicy(pokoj).filter((u) => u.druzyna === druzyna);
}

function lektorDruzyny(pokoj, druzyna) {
  return czlonkowie(pokoj, druzyna).find((u) => u.rola === "lektor");
}

/** Losuje drużyny i po jednym lektorze w każdej spośród połączonych uczestników. */
function losujSklady(pokoj) {
  for (const u of pokoj.uczestnicy.values()) {
    u.druzyna = null;
    u.rola = "gracz";
  }
  const kolejnosc = przetasuj(aktywniUczestnicy(pokoj));
  const pierwsza = Math.random() < 0.5 ? "czerwoni" : "niebiescy";
  kolejnosc.forEach((u, i) => (u.druzyna = i % 2 === 0 ? pierwsza : PRZECIWNIK[pierwsza]));
  for (const druzyna of ["czerwoni", "niebiescy"]) {
    const sklad = czlonkowie(pokoj, druzyna);
    if (sklad.length) sklad[0].rola = "lektor";
  }
}

/** Dołączający w trakcie gry trafia do mniej licznej drużyny. */
function przydzielDoDruzyny(pokoj, uczestnik) {
  const cz = czlonkowie(pokoj, "czerwoni").length;
  const ni = czlonkowie(pokoj, "niebiescy").length;
  uczestnik.druzyna = cz === ni ? (Math.random() < 0.5 ? "czerwoni" : "niebiescy") : cz < ni ? "czerwoni" : "niebiescy";
  uczestnik.rola = lektorDruzyny(pokoj, uczestnik.druzyna) ? "gracz" : "lektor";
}

/** Gdy lektor wyjdzie, jego rolę przejmuje losowy gracz z drużyny. */
function uzupelnijLektorow(pokoj) {
  if (pokoj.faza !== "gra") return;
  for (const druzyna of ["czerwoni", "niebiescy"]) {
    if (lektorDruzyny(pokoj, druzyna)) continue;
    const kandydaci = czlonkowie(pokoj, druzyna);
    if (kandydaci.length) przetasuj(kandydaci)[0].rola = "lektor";
  }
}

function nowaPartia(pokoj) {
  losujSklady(pokoj);
  const zaczyna = Math.random() < 0.5 ? "czerwoni" : "niebiescy";
  const role = przetasuj([
    ...Array(9).fill(zaczyna),
    ...Array(8).fill(PRZECIWNIK[zaczyna]),
    ...Array(7).fill("neutral"),
    "zabojca"
  ]);
  pokoj.karty = przetasuj(SLOWA).slice(0, 25).map((slowo, i) => ({ slowo, rola: role[i], odkryta: false }));
  pokoj.faza = "gra";
  pokoj.tura = zaczyna;
  pokoj.haslo = null;
  pokoj.proby = 0;
  pokoj.zwyciezca = null;
  pokoj.powodKonca = "";
  pokoj.hasla = [];
  pokoj.wskazania = {};
  uruchomZegar(pokoj);
}

/** Odlicza czas fazy (hasło lektora albo zgadywanie). Po upływie czasu tura przechodzi na przeciwników. */
function uruchomZegar(pokoj) {
  clearTimeout(pokoj.timerTury);
  pokoj.koniecCzasu = null;
  const sekundy = pokoj.ustawienia.czasTury;
  if (!sekundy || pokoj.faza !== "gra" || pokoj.zwyciezca) return;

  pokoj.koniecCzasu = Date.now() + sekundy * 1000;
  pokoj.timerTury = setTimeout(() => {
    if (pokoj.faza !== "gra" || pokoj.zwyciezca) return;
    zmienTure(pokoj);
    rozeslij(pokoj);
  }, sekundy * 1000);
}

/** Hasło nie może być słowem z planszy ani jego częścią (np. „KOTEK” przy „KOT”). */
function kolidujeZPlansza(pokoj, haslo) {
  const h = haslo.toLowerCase();
  return pokoj.karty.find((k) => {
    if (k.odkryta) return false;
    const s = k.slowo.toLowerCase();
    if (s === h) return true;
    const krotsze = s.length < h.length ? s : h;
    return krotsze.length >= 3 && (h.startsWith(s) || s.startsWith(h));
  });
}

function pozostale(pokoj, druzyna) {
  return pokoj.karty.filter((k) => k.rola === druzyna && !k.odkryta).length;
}

/** Stan widziany przez konkretnego klienta – mapę kart dostają tylko lektorzy (lub wszyscy po końcu gry). */
/** Gdy gospodarz wyjdzie lub się rozłączy, jego uprawnienia przejmuje inny połączony gracz. */
function uzupelnijGospodarza(pokoj) {
  const g = pokoj.gospodarz;
  if (g && g.polaczony && pokoj.uczestnicy.has(g.nick.toLowerCase())) return;
  pokoj.gospodarz = aktywniUczestnicy(pokoj)[0] || null;
}

function czyGospodarz(pokoj, klient) {
  return !!klient.uczestnik && pokoj.gospodarz === klient.uczestnik;
}

function stanDla(pokoj, klient) {
  const ja = klient.uczestnik;
  const widziMape = ja.rola === "lektor" || pokoj.zwyciezca !== null;

  return {
    typ: "stan",
    ja: { nick: ja.nick, rola: ja.rola, druzyna: ja.druzyna, punkty: ja.punkty, gospodarz: pokoj.gospodarz === ja },
    kod: pokoj.kod,
    faza: pokoj.faza,
    minGraczy: MIN_GRACZY,
    karty: pokoj.karty.map((k) => ({
      slowo: k.slowo,
      odkryta: k.odkryta,
      rola: k.odkryta || widziMape ? k.rola : null
    })),
    tura: pokoj.tura,
    haslo: pokoj.haslo,
    proby: pokoj.proby,
    zwyciezca: pokoj.zwyciezca,
    powodKonca: pokoj.powodKonca,
    hasla: pokoj.hasla,
    wskazania: pokoj.wskazania,
    ustawienia: pokoj.ustawienia,
    pozostaloMs: pokoj.koniecCzasu ? Math.max(0, pokoj.koniecCzasu - Date.now()) : null,
    pozostale: { czerwoni: pozostale(pokoj, "czerwoni"), niebiescy: pozostale(pokoj, "niebiescy") },
    ranking: [...pokoj.uczestnicy.values()]
      .sort((a, b) => b.punkty - a.punkty)
      .map((u) => ({
        nick: u.nick,
        punkty: u.punkty,
        druzyna: u.druzyna,
        rola: u.rola,
        polaczony: u.polaczony,
        gospodarz: pokoj.gospodarz === u
      }))
  };
}

function wyslij(klient, wiadomosc) {
  if (klient.readyState === klient.OPEN) klient.send(JSON.stringify(wiadomosc));
}

const BLAD = Symbol("blad");

/** Wysyła błąd do klienta; zwraca BLAD, żeby po nieudanej akcji nie rozsyłać stanu (nadpisałby komunikat). */
function blad(klient, tekst) {
  wyslij(klient, { typ: "blad", tekst });
  return BLAD;
}

function rozeslij(pokoj) {
  for (const klient of pokoj.klienci) {
    if (klient.uczestnik) wyslij(klient, stanDla(pokoj, klient));
  }
}

function zmienTure(pokoj) {
  pokoj.tura = PRZECIWNIK[pokoj.tura];
  pokoj.haslo = null;
  pokoj.proby = 0;
  pokoj.wskazania = {};
  uruchomZegar(pokoj);
}

function zakonczGre(pokoj, zwyciezca, powod) {
  pokoj.zwyciezca = zwyciezca;
  pokoj.powodKonca = powod;
  pokoj.haslo = null;
  pokoj.wskazania = {};
  clearTimeout(pokoj.timerTury);
  pokoj.koniecCzasu = null;
  for (const u of czlonkowie(pokoj, zwyciezca)) u.punkty += PUNKTY_ZA_WYGRANA;
}

function czyMozeZgadywac(pokoj, klient) {
  if (!klient.uczestnik) return false;
  return klient.uczestnik.rola === "gracz" && klient.uczestnik.druzyna === pokoj.tura;
}

const akcje = {
  start(pokoj, klient) {
    if (pokoj.faza !== "lobby") return;
    if (aktywniUczestnicy(pokoj).length < MIN_GRACZY) return blad(klient, `Potrzeba co najmniej ${MIN_GRACZY} graczy.`);
    nowaPartia(pokoj);
  },

  haslo(pokoj, klient, { slowo, liczba }) {
    const u = klient.uczestnik;
    if (pokoj.faza !== "gra" || pokoj.zwyciezca) return;
    if (!u || u.rola !== "lektor" || u.druzyna !== pokoj.tura) return blad(klient, "Hasło podaje lektor drużyny, która ma turę.");
    if (pokoj.haslo) return blad(klient, "Hasło w tej turze zostało już podane.");

    slowo = String(slowo || "").trim();
    liczba = Number.parseInt(liczba, 10);
    if (!slowo) return blad(klient, "Wpisz hasło.");
    if (/\s/.test(slowo) || slowo.length > 30) return blad(klient, "Hasło musi być jednym słowem.");
    const kolizja = kolidujeZPlansza(pokoj, slowo);
    if (kolizja) return blad(klient, `Hasło jest zbyt podobne do słowa z planszy („${kolizja.slowo}”).`);
    if (Number.isNaN(liczba) || liczba < 0 || liczba > 9) return blad(klient, "Podaj liczbę od 0 do 9.");

    pokoj.haslo = { slowo: slowo.toUpperCase(), liczba };
    // Liczba 0 oznacza „bez ograniczeń” – drużyna zgaduje, dopóki trafia.
    pokoj.proby = liczba === 0 ? 25 : liczba + 1;
    pokoj.hasla.push({ druzyna: u.druzyna, slowo: pokoj.haslo.slowo, liczba });
    uruchomZegar(pokoj);
  },

  /** Gracz zaznacza kartę, którą proponuje drużynie – widzą to wszyscy. */
  wskaz(pokoj, klient, { indeks }) {
    if (pokoj.faza !== "gra" || pokoj.zwyciezca || !pokoj.haslo) return;
    if (!czyMozeZgadywac(pokoj, klient)) return;
    const karta = pokoj.karty[indeks];
    if (!karta || karta.odkryta) return;

    const nick = klient.uczestnik.nick;
    const lista = pokoj.wskazania[indeks] || [];
    pokoj.wskazania[indeks] = lista.includes(nick) ? lista.filter((n) => n !== nick) : [...lista, nick];
    if (!pokoj.wskazania[indeks].length) delete pokoj.wskazania[indeks];
  },

  odkryj(pokoj, klient, { indeks }) {
    if (pokoj.faza !== "gra" || pokoj.zwyciezca) return;
    if (!czyMozeZgadywac(pokoj, klient)) return blad(klient, "Teraz zgaduje druga drużyna.");
    if (!pokoj.haslo) return blad(klient, "Poczekaj, aż lektor poda hasło.");
    const karta = pokoj.karty[indeks];
    if (!karta || karta.odkryta) return;

    karta.odkryta = true;
    delete pokoj.wskazania[indeks];
    const druzyna = pokoj.tura;

    if (karta.rola === "zabojca") {
      return zakonczGre(pokoj, PRZECIWNIK[druzyna], `${NAZWA[druzyna]} trafili na zabójcę („${karta.slowo}”).`);
    }

    if (karta.rola === druzyna) {
      klient.uczestnik.punkty += PUNKTY_ZA_TRAFIENIE;
      const lektor = lektorDruzyny(pokoj, druzyna);
      if (lektor) lektor.punkty += PUNKTY_LEKTORA_ZA_TRAFIENIE;
    }

    for (const d of ["czerwoni", "niebiescy"]) {
      if (pozostale(pokoj, d) === 0) return zakonczGre(pokoj, d, `${NAZWA[d]} odkryli wszystkie swoje słowa.`);
    }

    if (karta.rola !== druzyna) return zmienTure(pokoj);
    pokoj.proby--;
    if (pokoj.proby <= 0) zmienTure(pokoj);
  },

  koniecTury(pokoj, klient) {
    if (pokoj.faza !== "gra" || pokoj.zwyciezca || !pokoj.haslo) return;
    if (!czyMozeZgadywac(pokoj, klient)) return;
    zmienTure(pokoj);
  },

  /** Gospodarz może wyrzucić gracza z pokoju. */
  wyrzuc(pokoj, klient, { nick }) {
    if (!czyGospodarz(pokoj, klient)) return blad(klient, "Wyrzucać graczy może tylko gospodarz pokoju.");
    const uczestnik = pokoj.uczestnicy.get(String(nick || "").toLowerCase());
    if (!uczestnik || uczestnik === klient.uczestnik) return;
    usunUczestnika(pokoj, uczestnik, "wyrzucony");
  },

  /** Gracz sam opuszcza pokój – może potem dołączyć do innego. */
  wyjdz(pokoj, klient) {
    if (!klient.uczestnik) return;
    usunUczestnika(pokoj, klient.uczestnik, "wyszedl");
  },

  zmienNick(pokoj, klient, { nick }) {
    const u = klient.uczestnik;
    if (!u) return;
    nick = String(nick || "").trim().slice(0, 20);
    if (!nick) return blad(klient, "Pseudonim nie może być pusty.");
    const klucz = nick.toLowerCase();
    const zajety = pokoj.uczestnicy.get(klucz);
    if (zajety && zajety !== u) return blad(klient, "Ten pseudonim jest już zajęty.");

    pokoj.uczestnicy.delete(u.nick.toLowerCase());
    u.nick = nick;
    pokoj.uczestnicy.set(klucz, u);
  },

  /** Czas na turę – zmienia gospodarz. */
  ustawienia(pokoj, klient, { czasTury }) {
    if (!czyGospodarz(pokoj, klient)) return blad(klient, "Ustawienia zmienia gospodarz pokoju.");
    czasTury = Number(czasTury);
    if (!DOZWOLONE_CZASY_TURY.includes(czasTury)) return;
    pokoj.ustawienia.czasTury = czasTury;
    if (pokoj.faza === "gra") uruchomZegar(pokoj);
  },

  zerujPunkty(pokoj, klient) {
    if (!czyGospodarz(pokoj, klient)) return blad(klient, "Punkty zeruje gospodarz pokoju.");
    for (const u of pokoj.uczestnicy.values()) u.punkty = 0;
  },

  nowaGra(pokoj, klient) {
    // Przerwać trwającą partię może tylko gospodarz; po zakończeniu – każdy.
    if (!pokoj.zwyciezca && !czyGospodarz(pokoj, klient)) return blad(klient, "Grę przerywa gospodarz pokoju.");
    if (aktywniUczestnicy(pokoj).length < MIN_GRACZY) return blad(klient, `Potrzeba co najmniej ${MIN_GRACZY} graczy.`);
    nowaPartia(pokoj);
  }
};

/** Usuwa gracza z pokoju (wyrzucenie lub wyjście) i zamyka jego połączenia z tym pokojem. */
function usunUczestnika(pokoj, uczestnik, powod) {
  pokoj.uczestnicy.delete(uczestnik.nick.toLowerCase());
  for (const inny of [...pokoj.klienci]) {
    if (inny.uczestnik !== uczestnik) continue;
    wyslij(inny, { typ: powod });
    pokoj.klienci.delete(inny);
    inny.pokoj = null;
    inny.uczestnik = null;
  }
  for (const wskazujacy of Object.keys(pokoj.wskazania)) {
    pokoj.wskazania[wskazujacy] = pokoj.wskazania[wskazujacy].filter((n) => n !== uczestnik.nick);
    if (!pokoj.wskazania[wskazujacy].length) delete pokoj.wskazania[wskazujacy];
  }
  uzupelnijLektorow(pokoj);
  uzupelnijGospodarza(pokoj);
  if (pokoj.klienci.size === 0) usunPokojPozniej(pokoj);
}

function obsluzDolaczenie(klient, { pokoj: kod, nick }) {
  kod = String(kod || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);
  nick = String(nick || "").trim().slice(0, 20);
  if (!kod) return blad(klient, "Podaj kod pokoju.");
  if (!nick) return blad(klient, "Podaj swój pseudonim.");

  const pokoj = pobierzPokoj(kod);
  klient.pokoj = pokoj;
  pokoj.klienci.add(klient);

  const klucz = nick.toLowerCase();
  let uczestnik = pokoj.uczestnicy.get(klucz);
  if (uczestnik) {
    // Ten sam nick = ten sam gracz po odświeżeniu strony – zastępujemy stare połączenie.
    for (const inny of pokoj.klienci) {
      if (inny !== klient && inny.uczestnik === uczestnik) {
        pokoj.klienci.delete(inny);
        inny.pokoj = null;
        inny.terminate();
      }
    }
  } else {
    uczestnik = { nick, druzyna: null, rola: "gracz", punkty: 0, polaczony: false };
    pokoj.uczestnicy.set(klucz, uczestnik);
  }

  uczestnik.polaczony = true;
  klient.uczestnik = uczestnik;
  // Lektor, który wrócił po tym, jak jego rolę przejął ktoś inny, zostaje graczem.
  const innyLektor = czlonkowie(pokoj, uczestnik.druzyna).some((u) => u !== uczestnik && u.rola === "lektor");
  if (uczestnik.rola === "lektor" && innyLektor) uczestnik.rola = "gracz";
  if (pokoj.faza === "gra" && !uczestnik.druzyna) przydzielDoDruzyny(pokoj, uczestnik);
  uzupelnijLektorow(pokoj);
  uzupelnijGospodarza(pokoj);
  rozeslij(pokoj);
}

function usunPokojPozniej(pokoj) {
  clearTimeout(pokoj.timerUsuniecia);
  pokoj.timerUsuniecia = setTimeout(() => {
    if (pokoj.klienci.size > 0) return;
    clearTimeout(pokoj.timerTury);
    pokoje.delete(pokoj.kod);
  }, CZAS_ZYCIA_PUSTEGO_POKOJU_MS);
}

function obsluzRozlaczenie(klient) {
  const pokoj = klient.pokoj;
  if (!pokoj) return;
  pokoj.klienci.delete(klient);
  klient.pokoj = null;

  const u = klient.uczestnik;
  if (u && ![...pokoj.klienci].some((k) => k.uczestnik === u)) {
    u.polaczony = false;
    uzupelnijLektorow(pokoj);
    uzupelnijGospodarza(pokoj);
    // W lobby osoby, które wyszły, nie zajmują miejsca na liście.
    if (pokoj.faza === "lobby") pokoj.uczestnicy.delete(u.nick.toLowerCase());
  }

  if (pokoj.klienci.size === 0) usunPokojPozniej(pokoj);
  else rozeslij(pokoj);
}

const serwer = http.createServer((req, res) => {
  const sciezkaUrl = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (sciezkaUrl === "/zdrowie") {
    res.writeHead(200, { "Content-Type": "text/plain" });
    return res.end("ok");
  }

  // Biblioteka do odczytu kodów QR z aparatu (skaner w aplikacji).
  if (sciezkaUrl === "/jsqr.js") {
    return fs.readFile(SCIEZKA_JSQR, (err, dane) => {
      if (err) {
        res.writeHead(404);
        return res.end();
      }
      res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "public, max-age=86400" });
      res.end(dane);
    });
  }

  if (sciezkaUrl === "/qr.svg") {
    const tekst = String(new URL(req.url, "http://x").searchParams.get("tekst") || "").slice(0, 300);
    return QRCode.toString(tekst, { type: "svg", margin: 1, errorCorrectionLevel: "M" }).then(
      (svg) => {
        res.writeHead(200, { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=3600" });
        res.end(svg);
      },
      () => {
        res.writeHead(400);
        res.end();
      }
    );
  }

  const plik = path.normalize(path.join(KATALOG_PUBLICZNY, sciezkaUrl === "/" ? "index.html" : sciezkaUrl));
  if (!plik.startsWith(KATALOG_PUBLICZNY)) {
    res.writeHead(403);
    return res.end();
  }

  fs.readFile(plik, (err, dane) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("Nie znaleziono");
    }
    res.writeHead(200, { "Content-Type": TYPY_PLIKOW[path.extname(plik)] || "application/octet-stream" });
    res.end(dane);
  });
});

const wss = new WebSocketServer({ server: serwer });

wss.on("connection", (klient) => {
  klient.zywy = true;
  klient.on("pong", () => (klient.zywy = true));

  klient.on("message", (surowe) => {
    let wiadomosc;
    try {
      wiadomosc = JSON.parse(surowe);
    } catch {
      return;
    }

    if (wiadomosc.typ === "dolacz") {
      obsluzRozlaczenie(klient);
      klient.uczestnik = null;
      return obsluzDolaczenie(klient, wiadomosc);
    }

    const pokoj = klient.pokoj;
    const akcja = akcje[wiadomosc.typ];
    if (!pokoj || !akcja) return;
    if (akcja(pokoj, klient, wiadomosc) !== BLAD) rozeslij(pokoj);
  });

  klient.on("close", () => obsluzRozlaczenie(klient));
});

// Railway i inne proxy zamykają bezczynne połączenia – pingujemy, żeby je utrzymać i wykryć martwe.
setInterval(() => {
  for (const klient of wss.clients) {
    if (!klient.zywy) {
      klient.terminate();
      continue;
    }
    klient.zywy = false;
    klient.ping();
  }
}, INTERWAL_PING_MS);

serwer.listen(PORT, () => console.log(`Tajniaczki działają na porcie ${PORT}`));
