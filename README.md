# Tajniaczki

Imprezowa gra słowna dla dwóch drużyn, w którą gra się na telefonach i jednym wspólnym ekranie.
Każda drużyna ma lektora, który jednym słowem naprowadza swoją drużynę na jak najwięcej jej słów z planszy.

## Jak zagrać

1. Na laptopie / TV otwórz stronę i kliknij **„To jest wspólny ekran”** – pojawi się kod pokoju i kod QR.
2. Znajomi skanują QR telefonem, wpisują pseudonim i trafiają do poczekalni.
3. Gdy są co najmniej 4 osoby, klikacie **„Losuj drużyny i zacznij”** – gra losuje drużyny i lektorów.
4. Lektor drużyny, która ma turę, wpisuje jedno słowo i liczbę pasujących kart. Hasło widzą wszyscy.
5. Gracze dotykają słów, żeby je zaproponować drużynie (widać, kto co wskazał), i odkrywają je przyciskiem „Odkryj”.
   - słowo własnej drużyny – zgadujecie dalej (maks. liczba + 1),
   - słowo neutralne lub przeciwników – koniec tury,
   - zabójca ☠ – natychmiastowa przegrana.
6. Wygrywa drużyna, która pierwsza odkryje wszystkie swoje słowa. Kolejna gra = nowe losowanie drużyn.

Hasło nie może być słowem z planszy ani jego częścią (np. „KOTEK” przy „KOT”). Liczba 0 oznacza „bez limitu prób”.

## Punkty (osobno dla każdego gracza)

- +1 dla gracza, który odkrył słowo swojej drużyny,
- +1 dla lektora tej drużyny za każde takie słowo,
- +2 dla każdego członka drużyny, która wygrała.

## Wspólny ekran

Kod pokoju i QR, lista graczy z punktami, wyrzucanie graczy, czas na turę (bez limitu / 1–3 min),
przerwanie gry z nowym losowaniem i zerowanie punktów.

## Uruchomienie lokalne

```bash
npm install
npm start
```

Gra działa pod `http://localhost:3000`.

## Railway

Podłącz repozytorium jako nowy projekt w Railway – start (`npm start`) i port (`PORT`)
wykrywane są automatycznie. W ustawieniach usługi wygeneruj domenę (Settings → Networking → Generate Domain).
Endpoint zdrowia: `/zdrowie`. Stan gier trzymany jest w pamięci – restart serwera kończy trwające partie.
