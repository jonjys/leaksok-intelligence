# LeakSök Intelligence

Morgonverktyg för Kamstrup Leak Detector-exporter: importera senaste 24-timmarsexporten, se vad som förändrats, varför det är relevant och vilka mätare som ska kontrolleras, och ta med en arbetslista i Excel ut i fält.

Import och analys körs lokalt i webbläsaren. Historik, beslut och kommentarer sparas i IndexedDB på denna enhet. Namn och kod öppnar arbetsytan; det är inte kryptering eller ett serverkonto. Den vanliga analysen skickar inga mätardata till en språkmodell eller adressökning. AI-granskning skickar ett begränsat underlag när du kör en plan eller aktiverat automatisk dagsgranskning; se nedan. Kartan hämtar hela det publika adressunderlaget från Botkyrkas webbkarta genom `/api/addresses` och matchar mätarnas adresser lokalt. Pluppen visar adressen. Gatunamn och fullständigt husnummer måste matcha, inklusive 9C. Nummer 9, 9B eller enbart gatan får aldrig ersätta 9C. Gamla ungefärliga reservträffar ignoreras. Tidigare sparade exakta adressträffar behålls om kommunens register saknar adressen.

Kartan använder bara adressen för placering. Gatunamn, hela husnumret och eventuell bokstav måste matcha; Excel-GPS och exportens visningsinställningar behövs inte. Markerade mätare ligger kvar över kategoriflikar, sökningar, områdesfilter och sidbyten. Svart ring betyder markerad; större ring med adressetikett betyder vald. Statusfärgen är samma i listan och kartans färgförklaring; normal är neutralgrå. **Visa markerade** anpassar kartan till markeringen, medan **Visa alla** även tar med listans träffar. En saknad adress visas som saknad, aldrig på en annan husadress. Kartans meny **⋯** innehåller ventil, läckpunkt, min position och rättning av kartadress.

**Sök i karta eller lista:** gatunamn och hela adresser prioriteras före delträffar. Klistra in flera adresser på var sin rad. Om listan eller gruppfiltret begränsar sökningen visar **Visa alla N** resten i valt område. Manuellt gömda mätare förblir dolda. **Tillbaka** återgår till listan. Markeringar följer med.

Vid nya importer uppdateras plupparnas nivå, datum, max och status. Sorteringsmenyn har sju val: **Mest misstänkt** (standard), **Mot snitt (P)**, **Förändring %**, **Brusvärde**, **Flera adresser** (antal separata adresser i samma områdessignal), **Kamstrups rang** (1 först) och **Adress**. P = E/F − 1 från samma exportrad; saknat eller noll F ger ingen procent. Analyspoäng 0–100 rangordnar underlaget. Pilknappen vänder ordningen och saknade värden ligger sist.


Adressunderlaget är begränsat till Botkyrka och hämtas gemensamt, utan mätaradresser i anropet. Ingen extern sökning görs per mätare. Om adressen saknas i registret eller inte kan matchas säkert visas den i listan över saknade adresser.

Mätarpanelen visar senaste brusvärde, förändring sedan föregående avläsning, analyspoäng, underlag och nästa steg. **Visa graf & underlag** öppnar hela grafen och utfällbara jämförelser, bedömningar och poäng. Datakvalitet visas direkt vid tunt underlag, gammal/saknad avläsning, värdekonflikt eller DRY. Grafens korta datatäckning kan utvecklas med **Så läser du grafen**; importspårningen finns kvar separat.

## Utseende

Hela appen har fältlägets identitet: djupt bläck för ram och sidofält, varmt papper som yta, signalrött för Åk ut, gult för det som är nytt eller valt och blått för AI. Morgonöversiktens nyckeltal är solida färgblock med tunga siffror, som Idag på telefonen. Identiteten ligger i `src/brand.css`, som bara sätter färg, vikt, kant och skugga; storlekar och avstånd är oförändrade. Webbläsarens egna felmeddelanden, till exempel full lagring eller en fil som inte går att läsa, visas på svenska.

## Fältläge på telefon

På skärmar under 761 px startar LeakSök i fältläge. **Idag** visar hur många som är värda att lyssna på, tre block (Åk ut, Nytt 14 dagar och mätare i arbetslistan) och kort för Åk ut, områdessignaler och nya ökningar, med stort värde, ökning, minigraf och knapparna Kör hit, + Lista, Graf och Karta. Bottenmenyn har Idag, Karta, Lista och Mer. Under Mer finns import, arbetslista, arbetslistan på karta, AI-granskning, Veckorapport, Installera appen (när det går), säkerhetskopia och lås. Listan **Nytt 14 dagar** visar Misstänk och Åk ut vars ökning började de senaste 14 dagarna: ett nivåskifte räknas från skiftdagen, en ny signal från den förhöjda avläsningen och en gradvis ökning från där trenden börjar. En stabil nivå, en tillfällig topp eller en mätare som bara lyfts av Kamstrups rang är inte ny. Datorvyn är oförändrad.

Importstatus, importlogg och lagringsfel syns överst på alla flikar, så en import på telefonen alltid svarar. Fliken följer appen: **Visa på karta** i arbetslistan, **Visa mätare** i AI-planen och en mätare vald i listan öppnar fliken Karta. Ett listval under fliken Lista behåller listan; på datorn öppnar ett listval kartan som förut. En bockruta eller **Markera sidan** under fliken Lista markerar bara: fliken och platsen i listan behålls. På Karta ritas **Välj ruta** med fingret; tryck på Välj ruta igen för att avbryta. Radernas ⋯ och i, bockrutornas kolumn, menyvalen och kartans knappar är minst 44 px höga i fältläget. Knapparna **Visa alla** under korten öppnar den lista de räknar (Åk ut eller Nytt 14 dagar).

**AI på Idag.** När AI finns på servern visar Idag en AI-panel. Utan aktivering erbjuder den **Aktivera AI**; automatisk granskning är förvald i aktiveringen. Efter dagens import går regelmotorn igenom alla mätare lokalt och Claude räknar fram kontrollordningen för kortlistan. Korten på Idag visas då i Claudes ordning med märket **AI #n** och Claudes första kontroll (**Börja här**). Ett fall utan spårbara belägg står som **Verifiera först**. **Lägg N första i listan** lägger bara fall med belägg i arbetslistan. Planen sparas lokalt och visas igen vid nästa öppning utan nytt anrop, även när AI-sessionen har gått ut eller du har loggat ut från AI. **Aktivera AI igen** visas bara där en ny granskning behövs. Samma kostnadsgränser gäller som i dialogen: högst en plan per dag och arbetsyta, och automatiken körs bara när den är vald.

## Installera och offline (sw.js, src/offline.js)

LeakSök går att installera som en egen app. På Android och i Chrome/Edge på dator finns **Mer → Installera appen**, och på telefon föreslås det en gång efter upplåsning. På iPhone visar samma knapp hur man gör: **Dela → Lägg till på hemskärmen** i Safari. Installerad startar LeakSök från hemskärmen utan webbläsarram.

**Utan nät.** All data ligger redan på enheten. `sw.js` sparar också själva appen och de två biblioteken från CDN (Excel-läsaren och kartan), så appen startar, låses upp, visar historik, beslut och arbetslista och importerar Excel och CSV även i en källare utan täckning. Kartbilder, adressök, rutt och AI behöver nät och säger till när det saknas. Sidhuvudet visar **Offline** när servern inte svarar. Appen frågar servern själv (en HEAD-förfrågan mot manifestet), eftersom webbläsaren gärna säger "uppkopplad" vid svag täckning eller på ett wifi utan internet. Uppkopplad beter sig appen som förut: nätet går alltid först, och cachen används bara när nätet inte svarar inom 3,5 sekunder eller inte alls. En fil som ändrats utan ny `?v=` kan därför aldrig fastna. `/api/*` och alla andra värdar går förbi service workern. Cachen hålls till två versioner av appen.

**Dela till LeakSök.** Den installerade appen syns i Androids **Dela**-meny för `.xlsx/.xls/.csv`. Dela dagens export från mejlen eller Filer så öppnas LeakSök och importerar den när arbetsytan är upplåst, på samma sätt som **＋ Importera**. På dator kan en export öppnas med **Öppna med → LeakSök** (Chrome och Edge, installerad app). Saknar en delad fil ändelse läggs den till utifrån filtypen.

**Ny version.** När en ny version har publicerats säger appen till (**Uppdatera** eller **Senare**) i stället för att ladda om mitt i arbetet. Kontrollen görs när appen kommer tillbaka i förgrunden, högst var 20:e minut, och jämför sidans `?v=` med den publicerade sidans. Under en import eller AI-granskning väntar uppdateringen tills den är klar. Alla skript och stilmallar i `index.html` måste därför ha samma `?v=` (testet `tests/offline.test.js` kontrollerar det). För att ta bort service workern helt: ersätt `sw.js` med en fil som anropar `self.registration.unregister()`.

## Veckorapport (src/week-report.js, src/week-ui.js)

**Mer → Veckorapport** visar veckans läge för ledningen, räknat på enheten ur importerade exporter och beslut. Inget skickas och inget ändras. Förvald är förra arbetsveckan. Veckoväljaren listar alla veckor med exporter eller beslut, och en vecka som pågår är märkt **(pågår)**. En vecka räknas måndag–söndag i enhetens tid (ISO-veckonummer), och exportdagar räknas mot veckans vardagar.

- **Nya signaler**: Misstänk och Åk ut vars ökning började under veckan enligt dagens analys, med samma startdatum som **Nytt 14 dagar**.
- **Beslut**: alla manuella beslut med tid under veckan, även ett som sedan har ersatts av ett nytt. Det inbyggda facit räknas inte.
- **Konstaterade läckor och lagningar**: registrerat datum under veckan, även tidigare fall på samma mätare. Kolumnen **Flaggad i förväg** kommer från Din träffsäkerhet.
- **Reaktionstid**: median av dagarna från ökningens start till Åk ut, Konstaterad läcka, Lagad eller Kontakta FÄ.
- **Läget vid senaste export** visas när veckan innehåller den senaste exporten.

**Skriv ut / PDF** skriver bara ut rapporten på A4 (spara som PDF i utskriftsdialogen). PDF-filen får namnet `LeakSök veckorapport 2026-V52`. **Excel** sparar `Leaksok-Veckorapport-<år>-V<vecka>.xlsx` med lägesbladet **Vecka** och tabellerna **Nya signaler**, **Beslut** och **Läckor och lagningar**. Adresserna i rapporten öppnar mätarens graf.

## Besöksutfall (src/visits.js)

Efter ett besök registreras utfallet med ett tryck: **Läcka hittad**, **Ingen läcka hörd** eller **Ej åtkomst**, med datum (förvalt i dag, framtida datum avvisas). Knapparna finns på korten under **Idag** i fältläget och i mätarens detaljer (utfälld rad, kartans panel och Stor graf). Samma dag och samma utfall registreras bara en gång; **Ångra** i toasten och **Ta bort senaste** tar bort ett besök.

- Ett besök sparas som `{ date, outcome, at }` i listan `visits` på mätarens beslut. Fältet är nytt: äldre profiler och säkerhetskopior saknar det och öppnas som förut. Vid sammanslagning av säkerhetskopior behålls besök från båda.
- **Ingen läcka hörd** och **Ej åtkomst** ändrar varken beslut, kategori eller poäng. **Läcka hittad** sparar besöket och öppnar sedan **Läcka…** med besöksdatumet som datum konstaterad; själva beslutet fattas där som förut.
- Grafen visar besöken som markeringar vid besöksdagen. **Om analysen → Din träffsäkerhet** visar antal besök per utfall och vilka **Ingen läcka hörd** som följdes av en registrerad läcka senare.
- Besöken skickas inte till AI.

## Visningsläge (src/demo-data.js)

För att visa appen på kontoret eller för en leverantör utan riktiga data: **Mer → Visningsläge (exempeldata)**, länken **Visa med påhittade exempeldata** i inloggningen, eller `index.html?visning`. Appen startar då utan profil i en påhittad stad med cirka 270 mätare och 16 veckors vardagsexporter (senaste i dag). Gatunamnen är uppdiktade (Visningsvägen, Provstigen …), postnumren 999 xx och serienumren 77… finns inte.

- Exporterna importeras med samma parser och analys som riktiga filer. Här finns nya läckor som både LeakSök och Kamstrup ser, fall som bara LeakSök eller bara Kamstrup ser, en möjlig huvudledning på Exempelgränd, tre lagade läckor (Din träffsäkerhet), en konstaterad läcka, LEAK-kod efter mätaren och ett flerbostadshus med ständigt flöde.
- Kartan använder ett påhittat adressregister; kommunens adressregister frågas inte.
- AI är avstängd och inga AI-anrop görs. Ingenting sparas: inga beslut, ingen arbetslista och inga kartpositioner skrivs till IndexedDB eller localStorage, och den riktiga profilens beslut läses inte in. Säkerhetskopia, återställning, lås och rensning är avstängda.
- Ett gult band överst säger att allt är påhittat. **Avsluta** går tillbaka till den vanliga inloggningen.

## LeakSök × Kamstrup (src/kamstrup-compare.js, src/kamstrup-ui.js)

**Mer → LeakSök × Kamstrup** jämför Kamstrups egna flaggor (rang i Mätare av intresse och ljudhändelse Läckage) med LeakSöks bedömning i senaste exporten och valt område:

- **Bara LeakSök**: kurvan stiger, Kamstrup har ingen rang eller ljudhändelse (Smart koll *Före Kamstrup*).
- **Båda ser**: LeakSök flaggar och Kamstrup har rang eller ljudhändelse (*Kamstrup håller med*).
- **Bara Kamstrup**: Kamstrup flaggar men nivån står still (*Bara Kamstrup*, *Bara ljudhändelse*).
- **Försprång i kurvan**: för Båda ser jämförs dagen då ökningen började i kurvan (samma startdag som Nytt 14 dagar) med första exporten i Kamstrups pågående flaggning. Median av fallen där kurvan steg först, och en tabell per adress.

Varje grupp öppnar sin lista (finns också under Fler filter). Siffrorna är ett mått på kurvan och flaggorna, inte på när någon agerade. Inget ändras och inget skickas.

## Lokal lagring

Varje importerad export sparas som en egen post i webbläsarens IndexedDB, och profilens huvudpost innehåller bara beslut, arbetslista och en lista över exporterna. Ett års dagliga exporter (cirka 180 filer, 500 000 rader) blir runt 155 MB och får inte plats i en enda post: Chrome tar högst cirka 133 MB per värde. Vid ny import skrivs bara nya exporter. Äldre profiler med alla exporter i en post läses som förut och delas upp vid nästa sparning.

En exports nyckel är namn, datum, antal rader och revision. Om två exporter delar alla fyra, till exempel samma dags fil som exporterats igen med nya avläsningar, skiljs de åt med ett avtryck av raderna så att ingen skriver över den andra. Varje sparning läser föregående huvudpost och skriver i samma transaktion, så två flikar kan inte lämna en hänvisning till en export som den andra fliken just tagit bort. Saknas ändå en sparad export öppnas profilen med beslut och arbetslista, och appen säger hur många exporter som behöver importeras igen.

## Automatisk mappimport

Välj **Mer → Anslut mapp → Välj exportmapp** i Chrome eller Edge på dator. Spara Kamstrups exporter direkt i den mappen. LeakSök läser nya och ändrade `.xlsx/.xls/.csv` varje minut medan appen är synlig, öppen och upplåst, samt när du återvänder till appen. Undermappar, tomma filer, Excels tillfälliga `~$`-filer och LeakSöks egna nedladdningar (`Leaksok-…`) läses inte. Appen hämtar inte exporter från Kamstrup och kör inte när sidan är stängd.

Anslutningen och behandlade filers namn, storlek och ändringstid sparas med den lokala profilen. Oförändrade filer läses inte om. Dubbletter räknas inte dubbelt; ändrade metadata som infokoder, referensvärden och rang uppdateras även om själva avläsningen är oförändrad. En fil kvitteras först efter lyckad import och lagring. En fil som inte kan läsas visas en gång i importloggen och läses igen först när den ändras eller sidan laddas om. Misslyckad lagring försöks igen vid nästa kontroll. Kommer inget nytt in görs ingen ny analys och importraden ändras inte.

Om webbläsaren behöver läsbehörighet igen visas **Tillåt läsning**. Mappen läses bara; inget skrivs till den. **Koppla från** behåller historiken. Rensning av importer stoppar även mappimporten. På mobil och i webbläsare utan mappstöd fungerar vanlig flerfilsimport och dra-och-släpp.

**Mer → Säkerhetskopiera hela arbetsytan** sparar historik, beslut, kommentarer och arbetslista i en versionerad JSON-fil. **Återställ säkerhetskopia** validerar filen och visar innehållets antal innan den läggs till. Befintliga exporter behålls, dubbletter undviks och nyare beslut, kommentarer och synlighetsändringar jämförs separat. En export känns igen som vid import, på exportdatum, antal rader och avläsningar. Har den kompletterats efter säkerhetskopian, till exempel med en infokod, behålls den nyare versionen. **Ta bort manuellt beslut** sparas med tid, så ett äldre beslut i en säkerhetskopia eller i webbläsarens kopia tar inte tillbaka platsen. Äldre beslutskopior stöds också. Profilkod och mappbehörigheter ingår inte. Återställningen lagras i en transaktion innan arbetsytan byts.

## Morgonflöde

**Adress och markeringar på kartan:** varje plupp kommer från mätarens adress, inte GPS-fält eller vattenmätarens fysiska placering. Markerade mätare ligger kvar på kartan när flik, sökning, område eller sida ändras. Ett klick på en adress, även i arbetslistan, fokuserar den adressen. Om flera adresser är markerade zoomas utsnittet ut så att deras pluppar ryms samtidigt som den valda adressen ligger i centrum. **Visa alla träffar** omfattar både nuvarande träffar och kvarvarande markeringar. **Avmarkera** släpper de kvarvarande markeringarna.

1. **Anslut mapp** för återkommande import, eller **＋ Importera Excel** – en eller flera `.xlsx/.xls/.csv`. Tidigare historik behålls; samma fil två gånger räknas som dubblett. Importera dagens senast nedladdade export varje dag: den läggs till historiken och jämförs med mätarnas tidigare avläsningar. Filen kan heta likadant varje dag; utan datum i filnamnet används nedladdningstiden som exportdatum. CSV kan vara UTF-8 eller Windows-1252, som när Excel på svensk Windows sparar CSV. En enstaka trasig byte i en UTF-8-fil blir � utan att resten av filen läses om. LeakSöks egen arbetslista är ingen export och avvisas med ett besked i importloggen.
2. **Morgonöversikten** visar senaste exportens tid, hur många som lästs av senaste dygnet och dagens nya signaler.
3. **Nytt i dag**, **Åk ut**, **Misstänk** och **Alla mätare** ligger överst. Övriga listor, till exempel **Efter mätare**, **Bevaka**, **Aktiva läckor** och **Lagade**, finns under **Fler listor**.
4. I **Karta** ligger en egen rullande mätarlista till vänster om kartan. Vänstermenyn fälls ut ovanpå arbetsytan vid hovring eller tangentbordsfokus. Klicka på en adress för att zooma till den valda pluppen och visa en kompakt graf: bredvid kartan på stora skärmar, under den på mindre skärmar. Mellan 761 och 1199 px behåller kartan minst 200 px höjd och grafen nås genom att rulla den högra delen. X stänger grafpanelen. Övriga pluppar finns kvar och **Visa alla träffar** visar hela sökurvalet. **Lista** visar en tabell; klick öppnar grafen i en separat dialog. På telefon staplas panelerna och listan visas som kort. **i** fäller ut underlaget. Klick på **Nivå** växlar mellan högst och lägst först.
5. **Flytta till…** finns på ett ställe: markeringsraden, ⋯ på raden, högerklick eller långtryck. Konstaterad läcka (datum, osäkert datum) och Lagad (datum, AV/SV, ungefärligt avstånd, kommentar) öppnar formulär. Allt kan ångras direkt.
6. Markera mätare (kryssrutor gäller över sidor och filter) → **Excel (N)** eller **Lägg i arbetslista**. **Markera sidan** och **Markera alla N träffar** gäller uttryckligen aktuell sida respektive hela det filtrerade urvalet. Exporten visar antal innan nedladdning och tar aldrig med alla mätare automatiskt.

## Analysregler (src/engine.js)

- **Värden** är exportens brusvärde (Kamstrup: dagens lägsta filtrerade värde; ingen enhet anges). Procent är procent av exportvärdet – inte förändring av ljudintensitet.
- **Avläsningar, inte exporter**: kurvan byggs på avläsningsdatum. Samma avläsning i flera exporter räknas en gång. Importordning och överlappande filer påverkar inte resultatet.
- **Sedan föregående avläsning**: `(nytt / tidigare) − 1` och `nytt − tidigare`. **Mot jämförelsenivå**: mätarens egen median före fyndet, alltid med period och antal avläsningar. **P = E/F − 1** från samma rad i senaste exporten (E = Senaste värde, F = Genomsnittsvärde, G = Maxvärde); används bara som stöd när egen historik saknas. Tidigare värde 0 ger ingen procent; saknat värde är inte 0.
- **Normal variation** per mätare = robust spridning av dag-till-dag-skillnader. Med färre än 8 jämförbara avläsningspar används en schablon på 8 % av nivån (medianen av dag-till-dag-förändringar i de verkliga exporterna), så att ett enda stort hopp inte blåser upp variationen. En nivåförändring måste överstiga `max(2, 3 × variationen, 25 % av nivån)`.
- **Ny signal**: en enda avläsning som överstiger `max(3, 3 × variationen, 50 % av nivån)` – ännu oklart; kontrollera nästa. Det striktare kravet för en ensam avläsning bygger på de verkliga exporterna: vid nivå 4–7 är 99:e percentilen av uppgångar mellan avläsningar 3, vid 10–14 är den 8. Mindre förändringar visas som förändring men lyfts inte som signal. **Ny nivå**: minst två avläsningar på samma sida; återgång inom fyra avläsningar gör den till **tillfällig topp** (bara när återgången faktiskt observerats). Bestående först efter ≥ 5 avläsningar under ≥ 5 dagar. **Gradvis ökning**: Theil–Sen-trend över 60 dagar.
- En höjd nivå ligger kvar som jämförelse och absorberas inte i baslinjen; **Nollställ** anger tidpunkten från vilken nya avläsningar bedöms.
- **Luckor** i importerad historik är saknat underlag, inte bevis på att Kamstrup saknar avläsningar. Graf och medianlinje bryts när en mellanliggande dag saknas; motorns tolerans för analys av beständighet är fortfarande högst 3 dagar mellan punkter. Avläsning ≥ 2 dagar gammal märks; ≥ 14 dagar → *Utan färsk avläsning* (orsak okänd – saknad export bevisar inte förlorad kontakt).
- **Kamstrups snitt F vid kort egen historik** (< 30 dagar): en ökning som stannar under F dämpas bara om mätarens egen historik före ökningen aldrig nått F – då speglar F en längre period som appen inte sett. En mätare vars median av de senaste avläsningarna ligger på minst dubbla F (och minst F + 5) lyfts till Misstänk med texten *Över Kamstrups snitt – kort egen historik*; när nivån ändrades går inte att se.
- **Stabilt hög** (≥ 50 utan förändring) skiljs från ny ökning. Mätare med återkommande kortvariga toppar bedöms mot sitt eget toppmönster.
- **Säsong**: verifierat först efter minst två växlingar vinter/sommar; en vinter + en sommar = möjligt mönster. Känd störning (fjärrvärme/undercentral, manuella Säsong/Störning) dämpar men tystar inte en tydlig ny avvikelse.
- **Grannar**: samtidig ökning på samma adress/gata visas som möjlig gemensam påverkan – inte som läckans plats. Avstånd bara när båda har exakt kartposition.
- **Infokoder (flowIQ, verifierat mot Kamstrups datablad)**: LEAK = vattnet har inte stått still en sammanhängande timme senaste dygnet → Efter mätare; BURST = högt flöde i 30 min; DRY = mätaren inte vattenfylld (inte kommunikationsfel); REVERSE/TAMPER är datakvalitet, inte läcksignal. Leak Detector-händelsen *Läckage* anger inte om läckan är före eller efter mätaren; *Ej fastställt* och *Annat brus* visas som händelser, inte som läcka. Stängda händelser och Kamstrups *Följ*-markering visas som information.
- **Prioritet 0–100** är en regelbaserad rangordning (storlek, belägg/varaktighet, aktualitet, nivå, infokoder, störning, säsong, grannar). Samma händelse räknas en gång. Det är inte en sannolikhet för läcka.
- **Manuella beslut**: Konstaterad läcka och Lagad sätts bara manuellt; automatiken markerar aldrig lagat för att värdet sjunker. En ny ökning efter lagning visas i Misstänk. Gömda försvinner från listorna men kan återställas.

## Signal Studio: arbetsytan

Det sammanhållna översiktskortet visar senaste export, tre statuskort och dagens granskning. Kompakt navigation, tätare mätarrader, lugna varannan-rad-skiftningar och separata scrollområden ger kartan mer plats. Klicksortering har en kort positionsövergång; listans scrollkanter tonas mjukt utan att kartan flyttas. Systemets inställning för minskad rörelse respekteras, även om den ändras medan appen är öppen. Presentationen finns i `src/studio.css` och `src/studio-motion.js`; analys, importer och sparade beslut påverkas inte.

## Områdessignaler (src/area-signals.js)

**Gatukoll** i Smart koll: välj *Visa grupp på karta* för gemensamma ökningar. Prioriterad hypotes ”Huvudledning?” kräver minst tre separata adresser med minst +50 % från egen referens på minst 2, minst +50 % i median per adress, två gemensamma förhöjda dagar och normal referenslängd. 7 → 14 är +100 % av exportvärdet. Samlokaliserade mätare räknas ihop före medianen. En isolerad äldre avvikelse tillåts vid minst sju referensdagar, fyra stabila observationer efter avvikelsen och en stark upprepad ökning. Den får inte ensam ge Åk ut.

Andra gator i samma ort jämförs utanför närområdet, med start inom tre dagar. Om minst 3 av minst 6 jämförbara adresser och minst 25 % också stiger flaggas möjlig drift. Utan tillräcklig jämförelse används den breda importkontrollen. Vid utbredd störmiljö avstår gatukollen från huvudledningsprioritet. Inom samma fältberedskap viktas relativ förändring (tak +200 %), antal adresser, gemensamma dagar och samma gata. Upp till tre grupper får plats i AI-urvalet; dagens runda samlar upprepade signaler till en kontroll. Vikterna är prioriteringsregler, inte validerade sannolikheter.

**Direktsortering:** tryck **Brus**, **%** eller **Mot snitt (P)** i kolumnrubriken. Tryck samma val igen för att vända riktning. På mobilen och i kartans smala mätarlista ligger samma tre knappar ovanför mätarna. `%` jämför senaste och föregående avläsning; `Mot snitt (P)` använder E/F − 1 från samma exportrad.

**Säsongsvyn** visar både återkommande/manuellt markerade och **Möjlig säsong**. Under de första kalla veckorna kan ett tydligt värdekontrast mot tidigare varma månader ge en möjlig säsongshypotes: minst sju aktuella observationer över minst sju kalenderdagar, tio referensobservationer över minst 15 dagar, minst +5 och +50 % mellan kall/varm median och de senaste två observationerna nära den aktuella medianen. Motstridigt underlag från samma tid föregående år blockerar den nya hypotesen. En sådan första kontrast sänker inte analyspoängen, blir inte verifierad säsong och döljer inte en ny ökning. Återkommande säsong kräver fortfarande flera observerade växlingar.

Ett separat analyslager söker samtidiga ökningar på minst tre olika adresser. Även +5–10 i exportens nivåvärde kan vara relevant när flera mätare stiger tillsammans från låga egna referenser. Exempel: 5 → 10, 8 → 14 och 10 → 20 ger medianökningen +6 i nivå och +100 % mot respektive egen referens. Det bevisar varken huvudledningsläcka eller en viss läckplats; ledningsnätets topologi finns inte i appen.

- Normalt behövs minst tre tidigare avläsningsdagar. Ökningen ska vara minst 2 värdeenheter, 25 % och två gånger uppskattad variation. Med endast två tidigare dagar kan en stabil referens och starkare ökning ändå ge en **Preliminär områdessignal**: minst 3 värdeenheter, 50 % och tre gånger uppskattad variation. En sådan grupp förblir preliminär även efter flera förhöjda avläsningar. En enda tidigare dag räcker aldrig. Baslinjen är medianen av upp till 14 föregående avläsningsdagar. Om det går mer än tre kalenderdagar mellan två avläsningar byggs referensen för områdessignalen om från avläsningarna efter uppehållet. Procent avser exportvärdet, inte akustisk energi eller läckflöde.
- Variationen beräknas bara före förändringen. Minst 75 % av observationerna efter starten och de två senaste avläsningarna ska vara förhöjda. En tillfällig dipp i mitten döljer alltså inte hela mönstret; en återgång i slutet gör att signalen avvaktas. Upprepad områdessignal kräver minst två faktiskt gemensamma förhöjda avläsningsdagar.
- Mindre relativ ökning kan ge **Liten gemensam ökning** när varje berörd mätare har minst sju referensdagar, tre nya observationer och en ökning på minst 5 nivåenheter, 10 % och tre gånger referensvariationen. En sådan grupp måste vara upprepad. Individuella normalvärden blir inte automatiskt läckor eller Åk ut.
- **Områdeskollen** visar medianökning, medianprocent mot egna referenser, gemensamma förhöjda dagar och antal stigande jämfört med jämförbara närliggande adresser runt startpunkten. Samma adress och samlokaliserade mätare räknas inte som oberoende byggnader. Nollreferens ger ingen procent.
- Små områdessignaler inkluderas i **Kontrollera först** och dagens AI-kortlista även när en mätare fortfarande har individuell status Normal. AI-underlaget innehåller anonyma tal för förändring, samtidighet och lokal jämförelse; adresser, koordinater och kommentarer skickas inte.
- Ökningarna ska börja inom tre dagar från varandra och under de senaste 14 dagarna. Luckor över tre dagar och avläsningar äldre än en dag mot senaste exporten utesluts. Samma dags upprepade exporter räknas en gång.
- Alla par av kartpunkter ska ligga högst 250 meter från varandra. Utan fullständiga kartpositioner används samma gata/ort och högst 20 husnummer i spann; då anges uttryckligen att fysisk närhet inte är verifierad. Kartpunkter är adresspositioner, inte ledningsdata. Flera mätare i samma byggnad eller vid samma kartpunkt räknas inte som flera oberoende adresser.
- En enda förhöjd avläsningsdag ger **Preliminär**; minst två per mätare ger **Upprepad ökning**. Återgång efter en topp, kundsidans LEAK/BURST, DRY, gömda, ignorerade och lagade mätare bildar inte en grupp. Nollställningens historikgräns respekteras.
- Känd störmiljö och omfattande samtidiga förändringar i importurvalet ger extra reservation om drift/säsong. Trösklarna är transparenta hypoteser, ännu inte kalibrerade mot kommunens fältfacit.
- Vid bred ökning i importurvalet rekommenderas drift- och säsongskontroll först. En bred områdessignal får inte ensam ge automatisk fältberedskap.

Öppna den kompakta raden **områdessignaler** i morgonanalysen och välj **Markera och visa området**. Befintliga markeringar behålls. Mätarens utvecklade rad visar gruppens baslinjer, ökningar och referensdatum. Gruppen följer med i arbetslistans motivering och kontrollförslag, men exporten innehåller fortfarande endast det valda urvalet. Individuell prioritet, kategori, manuella beslut och grafer ändras inte av det nya analyslagret. Kartpositioner som tillkommer kan förfina eller avfärda en adressbaserad grupp.

## Arbetsveckan: måndag–fredag (src/rhythm.js)

Helger är inte arbetsdagar. "Sedan igår" blir **Sedan fredag** när föregående export var fredagens, och importraden nämner bara saknade **vardagar** ("Ingen export för vardagen ons 6 maj"), aldrig lördag eller söndag. Röda dagar känns inte igen och kan därför nämnas som saknade. Kontrollerat mot fyra riktiga Kamstrup-exporter (maj och juli 2026, 2 791–2 920 mätare).

**Släpp var som helst:** dra exportfilerna till valfri plats i fönstret så importeras de. Linjen i grafen ritas upp när du byter mätare eller period (inte vid storleksändring), grafen har ett färgfält under kurvan och senaste avläsningen markeras med en lugn ring. Listan glider in när du byter lista eller en import blivit klar. All rörelse stängs av när webbläsaren ber om minskad rörelse. Stilen i `src/polish.css` ändrar aldrig mått eller placering.

## Lagningsminne (src/repairs.js)

Appen läser kurvorna och markerar var läckor sannolikt har lagats: en förhöjd nivå som hållit i minst en vecka och sedan gått tillbaka till nära nivån före ökningen (minst 65 % av ökningen). Fynden visas som **Trolig lagning** i grafen (grön streckad linje), i mätarens detaljvy, i listan **Fler listor → Lagade enligt kurvan** och som kolumn i Excel-underlaget. De ändrar inga kategorier eller prioriteringar, och kurvan visar aldrig orsaken: lagning, avstängning och ändrad förbrukning ser lika ut.

- **Lär sig av registrerade lagningar:** registrerade lagdatum jämförs med kurvan (träffsäkerhet visas i detaljvyn). Efter minst fem träffar anpassas kravet på hur länge en förhöjning ska ha hållit, inom 5–10 dagar.
- **Gemensam lagning:** nivåfall på flera adresser på samma gata inom tre dagar visas som gemensam lagning. Fall på sex eller fler adresser på tre gator eller fler samma dag räknas som driftändring och inte som lagning.
- **Ny ökning efter lagning:** stiger nivån igen efter ett trolig lagning visas det som **Ny ökning efter lagning** under Smygande & återkommande.
- Allt körs lokalt i webbläsaren. Inget skickas någonstans.

## Nya mätare på en gata (src/new-meters.js)

Nya mätare saknar egen historik, så de jämförs med de andra nya mätarna på samma gata: **gatans median** (median av varje mätares senaste sju avläsningsdagar) är den gemensamma referensen. En mätare som ligger minst fyra och tre normala spridningar över medianen pekas ut som **Högre än nya mätare på gatan** och hamnar i listan **Fler listor → Nya mätare som avviker**. Grafen visar medianen per dag som en streckad linje, och Excel-underlaget har en egen kolumn. Inget ändrar kategori eller beslut.

- **Markera en hel gata:** välj en mätare (eller några), **Markera → Markera hela gatan** markerar alla mätare på samma gata, även de som inte syns i listan.
- **Välj bara de som är nya:** markera just de mätarna och välj **Beslut → Nya mätare (jämför med gatan)**. Finns manuellt markerade mätare på en gata används bara de, och de behöver minst tre. De hålls också utanför områdeskollen.
- **Automatiskt:** tre eller fler mätare på samma gata vars historik börjar inom en vecka från varandra, minst en vecka efter att appen började se exporterna och inom 60 dagar. Det kräver minst två veckors historik i appen, annars går det inte att veta vad som är nytt. Appen kan inte se skillnad på en ny mätare och en mätare som bara saknats i exporterna, så kontrollera förslaget.
- DRY-mätare och mätare utan avläsning de senaste tre dagarna räknas inte med.

## Rutt, bästa passet och gömning med tid (src/route.js, src/route-ui.js)

- **Bara markerade:** sök bland alla mätare, markera några och välj *Bara markerade* – listan visar bara dem. *Visa alla* återställer.
- **Rutt:** välj *Dagens runda → Planera rutt* eller markera mätare och välj *Rutt*. Numren på gatukartan och i listan hör ihop. Listans nummer zoomar in; *Visa hela rutten* återställer vyn. Mätare utan position listas separat. Kartplattorna kommer från OpenStreetMap.
- **Visa körväg:** lokalt planerad ordning (närmaste granne + 2-opt) visas först med streckad linje och avstånd uppskattat som fågelvägen × 1,3. Efter ett aktivt klick skickar webbläsaren enbart de ordnade koordinaterna (inklusive eventuell GPS-start) till [OSRM/FOSSGIS](https://routing.openstreetmap.de/about.html), där begäran loggas. För 2–50 punkter visas beräknad väg i blått, vägavstånd och beräknad restid plus fyra minuter per stopp. Ingen trafikdata. Byt startpunkt innan du beräknar vägen. Vid nätfel, om vägen ligger mer än 300 m från en punkt eller om svaret är ofullständigt behålls översikten. Navigera via Google Maps.
- **Excel och PNG:** exporterar en översiktsbild utan gatubakgrund, med körvägens geometri och avstånd om de hämtats. Arbetsboken innehåller även bladen Ruttkarta och Rutt med navigeringslänkar.
- **Nära första:** kortare pass bland dagens prioriterade stopp. Befintliga markeringar behålls.
- **Högerklicksmeny:** *Spara i* (Arbetslista, Rutt, Kopiera adress), *Flytta till* (Åk ut, Bevaka, Läcka…, Lagad…, fler beslut) och *Göm* – 1 vecka, 1 månad, tills nivån ändras eller tills du tar tillbaka. Tidsgömda mätare kommer tillbaka av sig själva (`hiddenUntil`, `hiddenUntilChange` i beslutet).
- **Läcka/Lagad:** datum och SV/AV (servis/huvudledning) först, material valfritt; resten (osäkert datum, provstängning, mätartyp, avstånd) under *Fler detaljer*.
- **Graf:** helger räknas inte som luckor (mån–fre), korta luckor (≤ 3 veckor) får en streckad *förmodad* linje, längre förblir grå.

## Din träffsäkerhet (src/self-check.js)

Hade appen sett läckorna du registrerat i förväg? Varje registrerad läcka (Konstaterad läcka eller Lagad, även tidigare fall på samma mätare) spelas upp dag för dag fram till läckdatumet med samma regler som i dag, utan Kamstrups koder och rang. **Sedd** = Misstänk eller Åk ut någon gång de 60 dagarna före datumet. Resultatet visas i **Om analysen → Din träffsäkerhet** (med missade fall) och som en rad i översikten när minst tre läckor är registrerade. Fall med färre än fem exportdagar före datumet går inte att pröva och räknas inte. Det räknas i bakgrunden på enheten, ett fall i taget, och ändrar ingenting. Siffran gäller dina registrerade fall, inte hur det går framöver.

## Smart koll som helsida (dator)

Panelen med Smart koll, gemensamma ökningar, enskilda källor (SV?) och Områdeskollen täcker hela fönstret när den öppnas på dator: en rullning, fast rubrikrad med **Stäng**, hoppmeny mellan avsnitten, och sidan bakom står still. Esc, rubrikraden eller ett val (lista, mätare, karta) stänger den. Alla gemensamma grupper visas, och enskilda källor är egna kort. På telefon är panelen kvar som utfällbar ruta.

## Lär appen dina läckor (src/learned-cases.js)

**Beslut → Läcka** och **Lagad** har ett avsnitt **Facit för appen och AI**: provstängd (datum), vad som hände efter provstängningen (värdena föll, oförändrat, inte mätt än), mätartyp (ny, gammal med eller utan läcksökarfunktion) och en kryssruta för att låta AI läsa kommentaren.

- **Appen räknar själv** nivån sju dagar före och efter provstängningen eller lagningen, hur mycket läckan låg över mätarens vanliga nivå och om provstängningen bekräftade läckan (enligt dig, eller om kurvan föll minst 35 %). Står provstängningen som igår väntar den på nästa export och räknar då.
- **Liknar registrerad läcka:** med minst två registrerade fall med känd ökning märks andra mätare vars pågående ökning är ungefär lika stor (hälften till dubbelt). Egen lista under **Fler listor**. Det är likhet i storlek, inte bevis.
- **Om analysen → Lärda läckfall** summerar fallen.
- **AI-granskningen** får facit för varje registrerat fall (provstängningsdatum, resultat, mätartyp, nivå före och efter provstängningen), utan adress och serienummer. **Kommentaren stannar på enheten** om du inte kryssat i att AI får läsa den; då skickas den (högst 300 tecken) efter att adressen, gatunamnet, serienumret, e-postadresser och telefonnummer tagits bort, och märks som overifierad användartext. Skriv ändå inga namn.
- Fungerar bara för mätare som finns i exporterna: en adress utan mätare med läcksökarfunktion har ingen kurva att lära av.

## Helsida för stora vyer

AI-granskningen, Om analysen och arbetslistan öppnas som helsidor med en rullning och en fast rubrikrad med Stäng (dator och telefon). Tidigare låg de i en smal ruta med egna rullningslister.

## Excel-arbetslista (src/field-export.js, src/xlsx-writer.js)

**Arbetslista** finns också som egen lista i vänstermenyn (i mobilen i listväljaren), och **Visa på karta** i arbetslistans dialog öppnar den direkt. Listan och kartan visar då bara mätarna du lagt i arbetslistan, även sådana i dolda grupper som Efter mätare eller Säsong. Tar du bort en mätare ur arbetslistan försvinner den från kartan direkt, även om den var markerad: markeringen släpps. En kommentar visas direkt i de andra öppna kommentarsfälten för samma mätare (utfälld rad, Stor graf och arbetslistan), så en senare ändring där skriver inte över den.

- **Arbetslista**: Adress, Serienummer (text), Status, Senast avläst, Senaste värde, Förändring sedan föregående (värde och %), Huvudorsak, Rekommenderad kontroll, Kommentar, Utförd (Ej utförd/Klar, raden blir grön). Excel-tabell med filter, fryst rubrik, liggande utskrift en sida bred.
- **Analysunderlag**: samma mätare med jämförelsedatum, referensvärden, absoluta och procentuella förändringar, jämförelseperiod och definition, antal avläsningar, varaktighet, E/F/G/P, infokoder, datakvalitet och full motivering.
- **Definitioner**: förklaring av alla mått.
- All text skrivs som text (formelliknande värden skyddas), datum som riktiga datum och procent som tal.

## Verifiering mot verkliga exporter (lokalt, september 2026)

Fem exporter (22, 23, 24, 25 och 28 sep) granskades lokalt; filerna finns inte i repot. Varje export innehåller bara senaste avläsningen per mätare: 3 012 mätare, 16 utan värde och datum, 1 972 återexporterade rader (räknas en gång), 0 konflikter. Mätare med 5/4/3/2/1/0 unika avläsningsdagar: 1 960/420/214/120/282/16. 26–27 sep saknas helt eftersom ingen export gjordes. Import i olika ordning, i omgångar och omimport ger identiskt resultat. Mönstren finns anonymiserade i `tests/real-patterns.test.js`.

Materialet räcker inte för gradvis trend (kräver ≥ 8 avläsningar över 14 dagar), säsong eller *Åk ut* (≥ 5 avläsningar under ≥ 5 dagar efter en förändring). De fallen täcks av syntetiska tester. Inga läckor är bekräftade av fältfacit i materialet. Den publika koden innehåller inga verkliga mätare, adresser eller utfall; fältfacit registreras som beslut i den egna arbetsytan.

## Begränsningar

- **Minimiflöde** läses tillsammans med Minimum flödesdatum när kolumnerna finns. Tomma värden är okända, aldrig noll. Ett färskt daterat positivt minimiflöde ger förslag om kontroll efter mätaren, inte en bekräftad läcka; legitim kontinuerlig förbrukning är också möjlig. Saknat/gammalt/framtida datum, DRY eller saknad aktuell brusavläsning styr inte om en akustisk varning. Uppgifterna visas i analysunderlaget och Excel-exporten. Det är ett observerat flöde, inte mätarens tekniska Q1/minimiflödesgräns.
- Filerna kan inte avslöja mätarmodell, Q3/storlek, rörmaterial, tryck, nätets kopplingar eller andra READy-data om dessa uppgifter inte exporteras. Appen jämför mätaren med dess egen brusnivå och räknar inte fram ett läckflöde ur brusvärdet.

Tillverkarkällor: [flowIQ 2200, svensk produktinformation](https://www.kamstrup.com/se-se/product-centre/flowiq-2200), [datablad KWM2230/KWM2231/KWM3230, augusti 2026](https://kamstrup-delivery.sitecorecontenthub.cloud/api/public/content/59081-downloadOriginal?v=c3c00f17), [bedömning av bruskurvor](https://kamstrup-delivery.sitecorecontenthub.cloud/api/public/content/61955-downloadOriginal?v=21d57698) och [Leak Detector 1.5.3: minimiflöde i export](https://kamstrup-delivery.sitecorecontenthub.cloud/api/public/content/121718-downloadOriginal?v=1b05f0ff). Appens numeriska detektionströsklar är egna hypoteser, inte Kamstrups interna algoritm.

- Originalexporter från kommunen finns inte i repot. Tester använder syntetiska och anonymiserade data. Kör egna filer lokalt: `node tests/exports-regression.js exports/*.csv`.
- Tröskelvärdena (25 %, 50 % för enskild avläsning, 50 för stabilt hög, 5 avläsningar/5 dagar för Åk ut) är hypoteser. De kan bara kalibreras mot fältfacit: registrera Konstaterad läcka och Lagad för att bygga det underlaget.
- Återkommande säsong kräver tillräcklig historik för flera växlingar. **Möjlig säsong** kan visas tidigare vid tydlig kontrast mellan varma och kalla månader, utan att sänka en ny varning. Historiklängd i appen är inte mätarens installationsålder.
- Lagring är lokal per webbläsare; använd *Mer → Säkerhetskopiera hela arbetsytan* regelbundet.

## Dagens granskning och fältberedskap

**Åk ut** visar manuellt beslutade och väl underbyggda fältförslag. Motorn kräver en färsk, upprepad förändring, jämförbar historik och kontroll av störfaktorer. En tydlig ökning som hållit i sig med tillräcklig täckning, eller har oberoende stöd, kan passera även med färre än 70 rangordningspoäng. Saknade avläsningar, DRY och en ensam topp räcker inte för ett automatiskt fältförslag. En återkommande normal säsongssignal bedöms separat. LEAK/BURST och färskt daterat kontinuerligt minimiflöde ligger fortsatt under **Efter mätare**. Manuella beslut överordnas.

Om **Åk ut** är tomt visas **Kontrollera först** automatiskt när färska kontrollförslag finns. Högst fem prioriterade fall visas med en förklaring, till exempel bekräfta ökningen med nästa avläsning eller jämför hela kurvan i Kamstrup. De räknas inte som beslut att åka ut.

De fem första kontrollerna sprids över olika områdessignaler och adresser innan fler mätare från samma plats tas med. Sortering ändrar visningsordningen inom dessa förslag; ingen mätare byter kategori. Den dagliga AI-kortlistan respekterar även rena döljbeslut utan annan manuell status.

Upp till åtta platser i den dagliga kortlistan reserveras för aktuella Kamstrup-rekommendationer i **Misstänk**, efter leverantörens rang. Föråldrade avläsningar, DRY och manuellt dolda mätare tas inte med på den grunden. Egen analys och kundsidans kontroller behåller plats i kortlistan; leverantörsrang skapar varken konstaterad läcka eller automatisk Åk ut. Antalet Kamstrup-rekommendationer i AI-underlaget visas i dialogen.

1. Välj **Granska idag** och **Aktivera AI** en gång på den här webbläsaren. Ange värdet i serverns `LEAKSOK_AI_ACCESS_CODE`. Det är appens åtkomstkod, separat från både din lokala kod och Anthropic-nyckeln. En signerad HttpOnly-session gäller i 30 dagar. Logga ut från AI i dialogen; rotera serverkoden för att ogiltigförklara tidigare sessioner.
2. Välj **Kör dagens granskning** eller slå på **Granska automatiskt efter import**. Det automatiska läget kräver att sidan är öppen och upplåst och att dagens export finns, enligt svensk kalenderdag. Arbetsytan körs inte när webbläsaren är stängd; Excel-historiken finns här på enheten.
3. Regelmotorn går igenom hela beståndet lokalt. Claude får komprimerade belägg för högst 24 prioriterade mätare. Antal bedömda lokalt och antal i AI-underlaget visas separat. Om inga aktuella fall finns behövs inget AI-anrop. En färdig plan återanvänds efter omladdning och för samma export. En lokal IndexedDB-reservation skyddar mot dubbletter mellan flikar. Medan dagens granskning pågår väntar **Lås** och **Rensa importerade filer** tills svaret är sparat, så att ett betalt svar inte kastas. Ett anrop som inte har svarat efter 160 sekunder avbryts, eftersom servern ger upp efter 150. Efter fel, även utan nät, kan du försöka igen manuellt; ingen automatisk omkörning. En lokal arbetsyta har högst en färdig AI-plan per dag. **Rensa importerade filer** tar bort den sparade planen, men dagens plan räknas fortfarande som gjord: samma dag startar ingen ny betald granskning, och ett misslyckat försök körs inte om automatiskt.
4. För särskilda fall finns **AI-granska** på mätaren och **AI-plan** för markeringen. Du kan markera fler än åtta; vid större urval får Claude den prioriterade kortlistan. En enskild mätare får fördjupad analys. Markering och analys ändrar inte beslut eller arbetslista.

En sparad plan jämförs med det faktiska underlaget, inte bara exportens tidsstämpel. Rättade värden, tillagd historik, relevanta beslut, områdessignaler och kartpositioner kan göra planen inaktuell. Då visas **Underlaget har ändrats**. Samma oförändrade underlag behåller sin plan efter omladdning och sortering. En redan betald dagsgranskning startas inte om automatiskt; nästa dags granskning använder det nya underlaget, och enskilda mätare kan fortfarande granskas separat. En plan från en tidigare dag visas med sitt datum tills dagens granskning är körd. Den hindrar inte dagens granskning, och det anonymiserade underlaget går att se före körningen.

AI visar prioritering, kontroller och spårbara belägg. Källhopp kan gå mellan fall i kortlistan; okända belägg-ID:n avvisas. Adresser, serienummer, koordinater, kommentarer och hela filer skickas inte. Servern tar upp till 1 460 avläsningsdagar per valt fall och skickar sammanfattade belägg, exempelvis egen nivå, årstidsjämförelse, koder, historiktäckning och närhet, till Claude. Närliggande adresser visar inte ledningstopologi. Kontrollplanen kan sparas lokalt som HTML eller skrivas till PDF. Dagens sparade plan är separat från säkerhetskopian av historiken.

Servern behöver `ANTHROPIC_API_KEY` och en separat stark `LEAKSOK_AI_ACCESS_CODE` på minst 24 tecken som hemliga miljövariabler i Vercel. Inga nya variabler krävs för en redan konfigurerad installation. Funktionen avvisar främmande ursprung och anrop utan giltig session eller äldre behörighet. Version 3 har 24 fall, högst 1,9 MB underlag, kompakta belägg och ett begränsat Sonnet-anrop. Version 2 finns kvar för fördjupad analys och äldre klienter. Serverns anropsgränser och cache är per instans; den lokala dagsgränsen ersätter inte ett kontoövergripande utgiftstak hos Anthropic.

Tillverkar-/pilotunderlag: [Kamstrup-pilot](docs/KAMSTRUP-PILOT.md). Se [Anthropics dokumentation för strukturerade svar](https://platform.claude.com/docs/en/build-with-claude/structured-outputs).

## Utveckling och verifiering

### Kamstrups mätare av intresse

Importen läser `Mätare av intresse` (även `Meters of interest`) som positiv heltalsrang, separat från infokoder och Följ. En aktuell rekommendation visas i **Misstänk** även om den egna exporthistoriken börjar efter en möjlig ökning. Den skapar varken konstaterad läcka, automatisk Åk ut, påhittad referensnivå eller områdessignal. LeakSöks egen jämförelse och prioritet behålls; källa och rang visas i listan, analysen och Excel-exporten.

Både avläsningen och exporten måste vara färska (högst en kalenderdag gamla jämfört med senaste exportdatum), senaste rad måste ha giltigt värde/datum, och DRY får inte förekomma. Äldre eller uteblivna avläsningar prioriteras inte upp av rangen. LEAK/BURST ligger fortsatt i Efter mätare. Manuella beslut går före. Nollställning använder endast nya avläsningar efter nollställningstidpunkten.

Filer som importerades innan kolumnen stöddes behöver importeras igen, normalt räcker den senaste exporten. Samma avläsningar uppdateras då på plats med ranginformationen, utan dubbla filer eller historikpunkter. En tom rang i senaste exporten tar bort rekommendationen. En dubblett utan rangkolumn raderar inte redan inläst metadata.

Kamstrups beskrivning: [Meters of interest ranking, release 1.5.1](https://kamstrup-delivery.sitecorecontenthub.cloud/api/public/content/59293-downloadOriginal?v=e110f267). Rangen är leverantörens rekommendation, inte en riskprocent eller en uppgift om var läckan sitter.

Frontend utan byggsteg och Vercel Node-funktioner för det offentliga adressregistret och den valfria Claude-bedömningen. En statisk server (`python3 -m http.server 4173`) räcker för import/analys och redan cachade kartpunkter. För nya adresspunkter behövs `/api/addresses`, exempelvis genom `vercel dev` eller Vercel-deployen. Ingen Anthropic-nyckel behövs för analys, kartadresser eller sortering.

```bash
node --test tests/*.test.js          # motor, import, Excel, grafer, lagring (kör i flera tidszoner i CI)
node tests/ai-review-browser.cjs     # Chromium: explicit AI-sändning, fel kod, anonymiserat underlag, cache och låsning
node tests/ai-daily-browser.cjs      # Chromium: dagens AI-plan vid lås, rensning, ny dag, tidsgräns och utan nät
node tests/browser-smoke.cjs         # Chromium: 3 000 mätare × 30 exporter, beslut, omladdning, desktop/mobil
node tests/download-browser.cjs      # Chromium: exakt exporturval över sidor, arbetslista, XLSX-granskning
node tests/legacy-browser.cjs        # Chromium: gammal profil, XLSX-datum, ett års historik
node tests/layout-browser.cjs        # Chromium: 1024–3440 px, mobil, storleksbyte, kompakt grafpanel
node tests/import-source-browser.cjs # Chromium: mappimport, ändrade infokoder, omladdning och full återställning
node tests/data-integrity-browser.cjs # Chromium: säkerhetskopia, egen arbetslista, Windows-1252-CSV och oläsbara filer i mappen
```

Webbläsartesterna kräver Playwright. `LEAKSOK_VENDOR=<mapp>` kan peka på lokala kopior av CDN-filerna vid körning utan nät.

Moduler: `parse.js` (import) → `history.js` (avläsningar) → `engine.js` (analys) → `app.js` (lista, urval, beslut), `chart.js`, `meter-view.js` (gemensamma statusfärger och sortering), `address-index.js` (lokal adressmatchning), `api/addresses.js` (offentligt adressunderlag), `map.js`, `worklist.js`, `field-export.js` + `xlsx-writer.js` (Excel), `storage.js` (IndexedDB), `styles.css`.


## Dolda grupper och registrerade läckfall

Efter mätare, Störning/tillfällig, Säsong och Ignorerade är dolda i arbetslistorna som standard. **Visa dolda grupper** visar valda grupper igen. **Fler listor → Dolda** samlar dessa och manuellt gömda mätare; grupperna har inga egna menyflikar. Högerklick visar Åk ut, Bevaka, Läcka och Lagad direkt; mindre vanliga beslut ligger under **Övriga beslut**. Markeringsrutan visar antal, Flytta till och Excel; Markera sidan/alla, arbetslista, göm och avmarkera ligger under **Mer**.

**Läcka** har datum konstaterad, AV (huvudledning), SV (servis) eller Vet ej, samt valfritt lagdatum. Lagdatum flyttar fallet till Lagade. När ett aktivt fall markeras Lagad bevaras läckdatum och ledningstyp. Vid ett nytt läckfall bevaras tidigare avslutade fall.

Lokal jämförelse använder mätares dagliga exportvärden före läckdatum, under läckan och efter lagdatum. Före/efter använder högst 14 dagar; lagdagen undantas eftersom den kan innehålla båda nivåerna. Minst tre avläsningsdagar utan luckor över tre dagar behövs i varje period, tillsammans med en tydlig ökning och återgång efter lagning. Exakta kartpunkter inom 250 m används för närliggande mätare. När jämförelseperioderna har tillräckligt med data matchas grannarna mot samma lokala adressregister. Adressnärhet på samma gata visas preliminärt, utan att påstå ett uppmätt avstånd eller lära ett grannmönster. Okänd ledningstyp, osäkert läckdatum, efter-mätare-/DRY-infokoder och tunt underlag ger ingen inlärning.

**Visa underlag** visar median, antal dagar och bedömning per mätare. En senare förhöjning under minst tre avläsningsdagar efter jämförelseperioden kan matchas mot samma mätares tidigare verifierade respons. En sådan match ger högst sex extra prioritetspoäng inom befintlig automatisk Misstänk/Åk ut; den ändrar inga manuella beslut och konstaterar aldrig en ny läcka. Närhet bevisar inte ledningskoppling; nivåerna har exportens enhet, inte dB. Underlaget sparas lokalt med profilen och räknas om när nya exporter eller kartpositioner tillkommer.




## Glest underlag och jämförelse med Kamstrup

En dagsexport med Senaste värde innehåller en aktuell ögonblicksbild, inte hela råkurvan i Kamstrup. Många dagsexporter av samma tidsstämpel skapar därför inte nya mätpunkter. Historiska värden som aldrig funnits i de importerade raderna kan inte återskapas genom interpolation eller flytt till exportdatum.

Glest utspridda liknande värden får inte beskrivas som kontinuerligt stabil nivå. Om en annars oförändrad jämförelseperiod har mindre än 60 % representerade avläsningsdagar eller ett intervall över 3 dagar mellan punkterna används **Glest underlag**, med tunt analysunderlag och rekommendation att kontrollera råkurvan i Kamstrup. De reglerna är egna försiktighetsregler för underlag, inte tillverkarens läckalgoritm. En säker uppgång behålls som signal; ett glest baslinjeunderlag ger inte automatisk Åk ut. Manuella beslut och Kamstrups aktuella rang behåller företräde.

Grafen anger antal importerade avläsningsdagar och antal kalenderdagar i den valda perioden. Grå områden heter ”saknas i importen”. Medianen är tydligt märkt som en beräkning och löper inte genom dataluckor. Detsamma gäller minigrafen. **Visa importspårning** i detaljvyn redovisar exportrader, återexporter, saknade/odaterade rader, konflikter samt de högst 30 senaste avläsningsdagarnas värden och första/senaste export. Excel-underlaget använder samma osäkra bedömning.

Ett anonymiserat regressionsexempel återskapar 306 dagsexporter med endast 9 olika avläsningsdagar och median 384. Det ger Glest underlag, behåller senaste värdet 394 och de faktiska datumen, och skapar inga mätpunkter för luckorna. Ett separat webbläsartest kontrollerar status, graf, importspårning och mobilvisning (`node tests/sparse-history-browser.cjs`). Detta bevisar inte att användarens nuvarande fullständiga Excel-arkiv har granskats; bara en äldre exempelfil fanns tillgänglig vid felsökningen.


### Signal desk och nivåjämförelser

Arbetsytan har en mörk instrumentrad, grön navigation och en gemensam läsyta för lista, karta och mätarhistorik. Detaljvyn visar senaste tre kalenderdagarnas median mot skilda referensfönster på 7, 30 och 90 dagar före dessa tre dagar. Dagar utan avläsning fylls inte ut. Jämförelsen märks preliminär om de senaste tre dagarna inte är kompletta, referensen har färre än hälften av dagarna (minst tre krävs), eller senaste avläsningen är minst två dagar äldre än senaste exporten. Procent saknas vid nollreferens. Dessa beskrivande jämförelser ändrar inte läckklassning eller manuella beslut.

Återimport av samma avläsningar känns igen även när raderna sorterats om i Kamstrup. Kompletterad metadata kopplas via mätar-ID, avläsningstid och värde. Dubbletten ger inte fler avläsningsdagar. `tests/comparison-browser.cjs` verifierar även detta via en XLSX-fil och kontrollerar dator- och mobilvyn.


### Signal Studio 2026-11-05

P beräknas automatiskt som E/F−1 från samma senaste exportrad och visas per mätare, i vald mätare och i underlaget. E=20 och F=10 ger +100 %. F=0 eller saknat E/F visar ingen procent. P och appens historiska förändringsmått är separata mått. Välj Mot snitt (P) för högst P först; Mest misstänkt är standard. En hög P på en gammal avläsning är inte en ny läcka; datum och status följer mätaren.

Utgåvan har en synlig sidomeny, blå datavy och en tydlig P-yta. Lokala script och stilmallar har ett gemensamt versionssuffix; HTML återvalideras så att nya releaser hämtar rätt resurser efter omladdning.

