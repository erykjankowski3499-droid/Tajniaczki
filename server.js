const http = require("http");
const fs = require("fs");
const path = require("path");
const { WebSocketServer } = require("ws");
const SLOWA = require("./slowa");

const PORT = process.env.PORT || 3000;
const KATALOG_PUBLICZNY = path.join(__dirname, "public");
const CZAS_ZYCIA_PUSTEGO_POKOJU_MS = 30 * 60 * 1000;
const INTERWAL_PING_MS = 25 * 1000;

const PRZECIWNIK = { czerwoni: "niebiescy", niebiescy: "czerwoni" };
const NAZWA = { czerwoni: "Czerwoni", niebiescy: "Niebiescy" };
const ROLE_GRACZA = ["gracz", "lektor", "plansza"];

const TYPY_PLIKOW = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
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

function nowaPartia(pokoj) {
  const zaczyna = Math.random() < 0.5 ? "czerwoni" : "niebiescy";
  const role = przetasuj([
    ...Array(9).fill(zaczyna),
    ...Array(8).fill(PRZECIWNIK[zaczyna]),
    ...Array(7).fill("neutral"),
    "zabojca"
  ]);
  const slowa = przetasuj(SLOWA).slice(0, 25);

  pokoj.karty = slowa.map((slowo, i) => ({ slowo, rola: role[i], odkryta: false }));
  pokoj.tura = zaczyna;
  pokoj.haslo = null;
  pokoj.proby = 0;
  pokoj.zwyciezca = null;
  pokoj.powodKonca = "";
  pokoj.historia = [`Nowa gra. Zaczynają ${NAZWA[zaczyna]}.`];
}

function pobierzPokoj(kod) {
  let pokoj = pokoje.get(kod);
  if (!pokoj) {
    pokoj = { kod, gracze: new Set(), timerUsuniecia: null };
    nowaPartia(pokoj);
    pokoje.set(kod, pokoj);
  }
  clearTimeout(pokoj.timerUsuniecia);
  return pokoj;
}

function pozostale(pokoj, druzyna) {
  return pokoj.karty.filter((k) => k.rola === druzyna && !k.odkryta).length;
}

function lektorDruzyny(pokoj, druzyna) {
  return [...pokoj.gracze].find((g) => g.dane.rola === "lektor" && g.dane.druzyna === druzyna);
}

/** Stan widziany przez konkretnego gracza – mapę kart dostają tylko lektorzy (lub wszyscy po końcu gry). */
function stanDla(pokoj, klient) {
  const { rola, druzyna } = klient.dane;
  const widziMape = rola === "lektor" || pokoj.zwyciezca !== null;

  return {
    typ: "stan",
    ja: klient.dane,
    kod: pokoj.kod,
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
    pozostale: { czerwoni: pozostale(pokoj, "czerwoni"), niebiescy: pozostale(pokoj, "niebiescy") },
    historia: pokoj.historia.slice(-30),
    gracze: [...pokoj.gracze].map((g) => g.dane),
    mojaDruzynaGra: druzyna === pokoj.tura
  };
}

function rozeslij(pokoj) {
  for (const klient of pokoj.gracze) wyslij(klient, stanDla(pokoj, klient));
}

function wyslij(klient, wiadomosc) {
  if (klient.readyState === klient.OPEN) klient.send(JSON.stringify(wiadomosc));
}

function blad(klient, tekst) {
  wyslij(klient, { typ: "blad", tekst });
}

function zmienTure(pokoj) {
  pokoj.tura = PRZECIWNIK[pokoj.tura];
  pokoj.haslo = null;
  pokoj.proby = 0;
}

function zakonczGre(pokoj, zwyciezca, powod) {
  pokoj.zwyciezca = zwyciezca;
  pokoj.powodKonca = powod;
  pokoj.haslo = null;
  pokoj.historia.push(`Koniec gry – wygrywają ${NAZWA[zwyciezca]}. ${powod}`);
}

function czyMozeZgadywac(pokoj, klient) {
  const { rola, druzyna } = klient.dane;
  if (rola === "plansza") return true;
  return rola === "gracz" && druzyna === pokoj.tura;
}

const akcje = {
  haslo(pokoj, klient, { slowo, liczba }) {
    const { rola, druzyna } = klient.dane;
    if (pokoj.zwyciezca) return blad(klient, "Gra się zakończyła.");
    if (rola !== "lektor" || druzyna !== pokoj.tura) return blad(klient, "Hasło podaje lektor drużyny, która ma turę.");
    if (pokoj.haslo) return blad(klient, "Hasło w tej turze zostało już podane.");

    slowo = String(slowo || "").trim();
    liczba = Number.parseInt(liczba, 10);
    if (!slowo) return blad(klient, "Wpisz hasło.");
    if (/\s/.test(slowo) || slowo.length > 30) return blad(klient, "Hasło musi być jednym słowem.");
    const naPlanszy = pokoj.karty.some((k) => !k.odkryta && k.slowo.toLowerCase() === slowo.toLowerCase());
    if (naPlanszy) return blad(klient, "Nie można podać słowa, które leży na planszy.");
    if (Number.isNaN(liczba) || liczba < 0 || liczba > 9) return blad(klient, "Podaj liczbę od 0 do 9.");

    pokoj.haslo = { slowo: slowo.toUpperCase(), liczba };
    // Liczba 0 oznacza „bez ograniczeń” – drużyna zgaduje, dopóki trafia.
    pokoj.proby = liczba === 0 ? 25 : liczba + 1;
    pokoj.historia.push(`${NAZWA[druzyna]} (${klient.dane.nick}): hasło „${pokoj.haslo.slowo}” – ${liczba}`);
  },

  odkryj(pokoj, klient, { indeks }) {
    if (pokoj.zwyciezca) return blad(klient, "Gra się zakończyła.");
    if (!czyMozeZgadywac(pokoj, klient)) return blad(klient, "Teraz zgaduje druga drużyna.");
    if (!pokoj.haslo) return blad(klient, "Poczekaj, aż lektor poda hasło.");
    const karta = pokoj.karty[indeks];
    if (!karta || karta.odkryta) return;

    karta.odkryta = true;
    const druzyna = pokoj.tura;
    const kto = `${NAZWA[druzyna]} (${klient.dane.nick})`;

    if (karta.rola === "zabojca") {
      pokoj.historia.push(`${kto}: ${karta.slowo} – ZABÓJCA ☠`);
      return zakonczGre(pokoj, PRZECIWNIK[druzyna], `${NAZWA[druzyna]} trafili na zabójcę („${karta.slowo}”).`);
    }

    const opis = { [druzyna]: "✔", [PRZECIWNIK[druzyna]]: "słowo przeciwników", neutral: "neutralne" }[karta.rola];
    pokoj.historia.push(`${kto}: ${karta.slowo} – ${opis}`);

    for (const d of ["czerwoni", "niebiescy"]) {
      if (pozostale(pokoj, d) === 0) return zakonczGre(pokoj, d, `${NAZWA[d]} odkryli wszystkie swoje słowa.`);
    }

    if (karta.rola !== druzyna) return zmienTure(pokoj);
    pokoj.proby--;
    if (pokoj.proby <= 0) zmienTure(pokoj);
  },

  koniecTury(pokoj, klient) {
    if (pokoj.zwyciezca || !pokoj.haslo) return;
    if (!czyMozeZgadywac(pokoj, klient)) return blad(klient, "Turę kończy drużyna, która zgaduje.");
    pokoj.historia.push(`${NAZWA[pokoj.tura]} kończą turę.`);
    zmienTure(pokoj);
  },

  nowaGra(pokoj) {
    nowaPartia(pokoj);
  },

  zmienRole(pokoj, klient, dane) {
    const wynik = ustawRole(pokoj, klient, dane);
    if (wynik) return blad(klient, wynik);
  }
};

/** Zwraca komunikat błędu albo null, gdy rola została ustawiona. */
function ustawRole(pokoj, klient, { druzyna, rola }) {
  if (!ROLE_GRACZA.includes(rola)) return "Nieznana rola.";
  if (rola !== "plansza" && !PRZECIWNIK[druzyna]) return "Wybierz drużynę.";
  if (rola === "lektor") {
    const obecny = lektorDruzyny(pokoj, druzyna);
    if (obecny && obecny !== klient) return `Drużyna ${NAZWA[druzyna]} ma już lektora (${obecny.dane.nick}).`;
  }
  klient.dane.rola = rola;
  klient.dane.druzyna = rola === "plansza" ? null : druzyna;
  return null;
}

function obsluzDolaczenie(klient, { pokoj: kod, nick, druzyna, rola }) {
  kod = String(kod || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);
  nick = String(nick || "").trim().slice(0, 20);
  if (!kod) return blad(klient, "Podaj kod pokoju.");
  if (!nick) return blad(klient, "Podaj swój nick.");

  const pokoj = pobierzPokoj(kod);

  // Ten sam nick w pokoju = ten sam gracz po odświeżeniu strony – zastępujemy stare połączenie.
  for (const inny of pokoj.gracze) {
    if (inny !== klient && inny.dane.nick.toLowerCase() === nick.toLowerCase()) {
      pokoj.gracze.delete(inny);
      inny.pokoj = null;
      inny.terminate();
    }
  }

  klient.dane = { nick, druzyna: null, rola: "gracz" };
  const problem = ustawRole(pokoj, klient, { druzyna, rola });
  if (problem) {
    if (pokoj.gracze.size === 0) usunPokojPozniej(pokoj);
    return blad(klient, problem);
  }

  klient.pokoj = pokoj;
  pokoj.gracze.add(klient);
  rozeslij(pokoj);
}

function usunPokojPozniej(pokoj) {
  clearTimeout(pokoj.timerUsuniecia);
  pokoj.timerUsuniecia = setTimeout(() => {
    if (pokoj.gracze.size === 0) pokoje.delete(pokoj.kod);
  }, CZAS_ZYCIA_PUSTEGO_POKOJU_MS);
}

function obsluzRozlaczenie(klient) {
  const pokoj = klient.pokoj;
  if (!pokoj) return;
  pokoj.gracze.delete(klient);
  if (pokoj.gracze.size === 0) usunPokojPozniej(pokoj);
  else rozeslij(pokoj);
}

const serwer = http.createServer((req, res) => {
  const sciezkaUrl = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (sciezkaUrl === "/zdrowie") {
    res.writeHead(200, { "Content-Type": "text/plain" });
    return res.end("ok");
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
      if (klient.pokoj) obsluzRozlaczenie(klient);
      klient.pokoj = null;
      return obsluzDolaczenie(klient, wiadomosc);
    }

    const pokoj = klient.pokoj;
    const akcja = akcje[wiadomosc.typ];
    if (!pokoj || !akcja) return;
    akcja(pokoj, klient, wiadomosc);
    rozeslij(pokoj);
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
