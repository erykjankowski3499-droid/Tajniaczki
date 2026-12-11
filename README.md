# Tajniaczki

Sieciowa gra słowna dla dwóch drużyn. Każda drużyna ma lektora, który jednym słowem
opisuje jak najwięcej słów swojej drużyny z planszy.

## Uruchomienie lokalne

```bash
npm install
npm start
```

Gra działa pod `http://localhost:3000`.

## Railway

Podłącz repozytorium jako nowy projekt w Railway – start (`npm start`) i port (`PORT`)
wykrywane są automatycznie. W ustawieniach usługi wygeneruj domenę (Settings → Networking → Generate Domain).
Endpoint zdrowia: `/zdrowie`.

## Jak to działa

- Gracze wpisują nick i kod pokoju. Gdy w poczekalni są co najmniej 4 osoby, gra losuje drużyny
  i po jednym **lektorze** w każdej. Każda nowa gra to nowe losowanie.
- Lektor widzi mapę kolorów (swoje słowa ze złotą ramką ★) i podaje hasła; gracze widzą hasło i klikają słowa.
- **Wspólny ekran** (np. laptop) pokazuje planszę i hasło bez mapy, kod pokoju z kodem QR do dołączenia
  oraz listę graczy z możliwością wyrzucenia kogoś.
- Na telefonie przycisk **✏️ Pseudonim** w nagłówku pozwala zmienić swój nick (punkty zostają).

## Punkty (liczone osobno dla każdego gracza)

- +1 dla gracza, który odkrył słowo swojej drużyny,
- +1 dla lektora tej drużyny za każde takie słowo,
- +2 dla każdego członka drużyny, która wygrała.
