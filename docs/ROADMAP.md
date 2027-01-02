# LeakSök – roadmap för daglig utveckling

En schemalagd session bygger en punkt om dagen härifrån: den översta som inte
är klar och som inte behöver ett beslut. Varje punkt ska gå att bygga, testa och
släppa på en dag. När en punkt är klar markeras den med datum och PR i samma PR.
Dokumentet publiceras inte (docs/ ligger i .vercelignore).

## Ramar för varje dag

- Inga ändringar av analysreglerna (trösklar, poäng, `RULES` i `src/engine.js`
  m.fl.) utan ägarens godkännande. Förslag går bra, som förslag i appen.
- Ingen ökad AI-kostnad: inga nya anrop till Claude, inga större underlag, samma
  gräns om en plan per dag och arbetsyta.
- Inga nya beroenden, miljövariabler, tjänster eller värdar. Allt körs lokalt i
  webbläsaren som i dag.
- IndexedDB, säkerhetskopior och `localStorage` förblir bakåtkompatibla: en äldre
  profil och en äldre säkerhetskopia ska alltid gå att öppna.
- Inga riktiga serienummer, adresser eller utfall i publik kod eller tester.
- Kontakta aldrig någon utanför, publicera ingenting och spendera inga pengar.
- Alla skript och stilmallar i `index.html` byter `?v=` tillsammans.
- Test först. Hela sviten ska vara grön lokalt och i CI. Inga tester hoppas över
  eller tas bort för att få grönt.

## Klart

- 2027-01-02 · **Visningsläge och LeakSök × Kamstrup.** `?visning` startar en
  påhittad stad utan profil, AI eller sparande (visa appen på kontoret eller för
  Kamstrup). Mer → LeakSök × Kamstrup: Bara LeakSök, Båda ser, Bara Kamstrup
  och försprång i kurvan. Högre karta på telefon. `src/demo-data.js`,
  `src/kamstrup-compare.js`. PR #PR.
- 2026-12-30 · **Besöksutfall med ett tryck.** Läcka hittad, Ingen läcka hörd
  och Ej åtkomst med datum, på Idag och i mätarens detaljer. Eget fält `visits`
  på beslutet, ändrar ingen bedömning; syns i grafen och i Din träffsäkerhet.
  Läcka hittad öppnar Läcka…. `src/visits.js`. PR #68.
- 2026-12-29 · **Veckorapport för ledningen.** Mer → Veckorapport: veckans
  exportdagar, nya signaler, beslut, konstaterade läckor och lagningar,
  reaktionstid och Din träffsäkerhet. Utskrift/PDF på A4 och Excel. Förvald är
  förra arbetsveckan. `src/week-report.js`, `src/week-ui.js`. PR #67.
- 2026-12-28 · **Installera och offline.** Egen app på hemskärmen, startar och
  importerar Excel utan nät, Offline i sidhuvudet, Dela → LeakSök (Android),
  Öppna med → LeakSök (dator), notis om ny version. `sw.js`, `src/offline.js`. PR #65.

## Nästa

1. **Dela dagens läge.** Webbläsarens egen Dela (telefon) eller Kopiera (dator)
   med en kort sammanfattning: antal Åk ut, nya signaler och områdessignaler, och
   de första stoppen i Dagens runda. Adresser tas med bara om man väljer det.
2. **Kalibreringsförslag.** Utifrån registrerade läckor och Din träffsäkerhet:
   visa vilka missade fall en annan tröskel hade fångat, och vad den hade kostat i
   fler falsklarm. Bara som förslag i Om analysen. Ändrar ingenting själv.
3. **Påminnelse på Bevaka.** Ett datum för ny kontroll när en mätare läggs i
   Bevaka. När datumet passerat syns den på Idag och i Nytt i dag. Kontrollera
   först vad gömning med tid redan gör.
4. **Tangentbord på datorn.** J/K för nästa och föregående mätare i listan, Enter
   för graf, A för arbetslistan, och ? för en lista över genvägar. Inga genvägar
   när ett textfält har fokus. Kontrollera de befintliga keydown-lyssnarna först.
5. **Startsida för nya användare.** Utan importerade exporter: tre steg med
   exempel (ladda ner från Kamstrup, importera, läs Idag). Påhittad exempeldata
   finns redan (Visningsläge); stegen saknas.
6. **Säljblad (internt).** `docs/SALJBLAD.md`: vad LeakSök gör, för vem, vad
   som körs lokalt och vad som skickas till AI, offline, och vad en pilot kräver.
   Bara ett utkast i repot; ingenting skickas eller publiceras.

## Behöver beslut av ägaren

- **Fler kommuner.** Adressunderlaget kommer från Botkyrkas webbkarta. Andra
  kommuner behöver en egen källa per kommun, eller Lantmäteriets belagda
  adresser, som kostar och kräver avtal.
- **Röstanteckningar.** Webbläsarens taligenkänning skickar ljud till
  webbläsarleverantören (Google eller Apple). Det kräver ett uttryckligt ja.
- **Foton till mätare.** Bilder tar mycket plats i IndexedDB och i
  säkerhetskopior. Det kräver ett beslut om storleksgräns och om bilderna ska ingå
  i säkerhetskopian.
- **Avbryt AI-granskning.** Ett svar som redan är betalt kastas. Ska knappen
  finnas?
- **Git-historiken.** Äldre commits innehåller riktiga serienummer. Att skriva
  om historiken kräver force-push till main.
