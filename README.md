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

## Role

- **Gracz** – widzi planszę i hasło, klika słowa w turze swojej drużyny.
- **Lektor** – widzi mapę kolorów (swoje słowa ze złotą ramką ★) i podaje hasła. Jeden na drużynę.
- **Wspólny ekran** – np. laptop dla wszystkich: plansza i hasło bez mapy.
