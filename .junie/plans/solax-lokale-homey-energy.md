---
sessionId: session-261224-110949-ivsi
---

# Vereisten

### Resultaat
- Breid de bestaande lokale Homey SDK 3-app en `solax`-driver uit; maak geen nieuwe app of driver-ID aan.
- Koppel een dongle via een IP-invoerscherm. Maak het IP-adres en het uitleesinterval daarna wijzigbaar; standaardinterval: 30 seconden.
- Publiceer actuele productie uit `Data[6]` in watt als `measure_power` en de levenslange cumulatieve productie uit `Data[9]` in kWh als `meter_power` op een `solarpanel`; houd de Homey-teller monotonic als de omvormer wordt gereset.
- Publiceer `Data[8]` niet als eigen capability; gebruik `Data[9]` uitsluitend voor de cumulatieve Energy-teller.
- Toon een duidelijke beschikbaarheidsfout bij mislukte uitlezing; behoud de laatste waarde zonder die opnieuw als meting te publiceren. Herstel automatisch na een succesvolle uitlezing.
- Communiceer uitsluitend lokaal, zonder cloudaccount of externe dienst; log geen volledige serienummers of ruwe antwoorden.

### Voorwaardelijke uitbreiding
- Publiceer aanvullende sensoren uitsluitend na vergelijkbare verificatie van index, eenheid en schaal. `Data[10–12]` en hogere indices blijven onbevestigd totdat bewijs beschikbaar is.
- Beschrijf de gecontroleerde X1-/`AL_SI`-combinatie met firmware `Solax_SI_CH_2nd_20160912_DE02` en waarschuw dat andere uitvoeringen een afwijkende indeling kunnen hebben.

# Technisch ontwerp

### Bestaande basis
`drivers/solax/driver.compose.json` declareert al `solarpanel`, `measure_power`, `meter_power`, `host` en `poll_interval`; het bevat nog een voorbeeld-IP en een interval van vijf seconden. `driver.ts` retourneert een lege apparatenlijst en `device.ts` bevat uitsluitend lifecycle-skeletten. `app.json` is gegenereerd: wijzig Homey Compose-bronnen en laat de Homey-tooling het manifest opbouwen.

### Werking
- Een gedeelde client voert `GET http://<ip>/api/realTimeData.htm` uit via Node HTTP met een begrensde timeout en zonder redirects. Accepteer uitsluitend een geldig lokaal IPv4-adres, geen URL, poort of DNS-naam; valideer het adres bij pairing én wijziging van instellingen.
- Controleer HTTP-status, JSON-object en `Data`-array. Indexeer vanaf nul; accepteer uitsluitend eindige numerieke waarden of expliciet geldige numerieke strings. `null`, lege strings, ontbrekende waarden en negatieve productie zijn ongeldig; behandel `0` wel als geldige productie. Verwerp ongeldige productie zonder bestaande waarden te overschrijven.
- Een eigen pairing-view vraagt het IP-adres; `onPair` gebruikt de client voor een proefuitlezing en toont een bruikbare fout bij mislukking. Maak een apparaat met opgeslagen `host` en interval. Gebruik een stabiele identiteit op basis van het niet-gelogde dongleserienummer wanneer beschikbaar; gebruik anders het initiële IP-adres als fallback en documenteer de beperking bij adreswijziging.
- Het apparaat leest direct bij starten en plant pas na afloop de volgende uitlezing. Valideer een positief, begrensd interval; herplan bij gewijzigde instellingen, voorkom overlappende of verouderde resultaten en ruim timers/verzoeken op bij verwijderen. Gebruik `setUnavailable` bij fouten en `setAvailable` na herstel.
- Parseer `Data[9]` als een optionele, eindige, niet-negatieve kWh-meting. Gebruik die als bron voor `meter_power` en pas na een omvormerreset een persistente offset toe zodat de Homey-teller niet daalt; verwerk `Data[8]` niet.
- Publiceer aanvullende sensoren uitsluitend na daadwerkelijke bevestiging van index, eenheid en schaal; publiceer nooit ontbrekende waarden.

### Bestanden
- Wijzig `drivers/solax/driver.compose.json`, `drivers/solax/driver.ts` en `drivers/solax/device.ts` voor configuratie, pairing en lifecycle.
- Voeg `drivers/solax/solax-client.ts` en `drivers/solax/pair/host.html` toe voor de gedeelde client en het invoerscherm.
- Voeg Nederlandse en Engelse meldingsteksten toe in `locales/nl.json` en `locales/en.json`; werk `README.txt` bij.
- Voeg gerichte geautomatiseerde tests en eventueel een testscript in `package.json` toe; gebruik bestaande TypeScript- en Node-tooling waar mogelijk.

### Datastroom
```mermaid
graph LR
Pairing --> Client
Device --> Client
Client --> Dongle
Device --> HomeyEnergy
```

# Testen

### Geautomatiseerde controle
- Test met een lokale nep-HTTP-server of mocks: geslaagde JSON, index `6`, geldige nul en numerieke strings; ook HTTP-fouten, timeout, ongeldige JSON, ontbrekende `Data`, korte arrays, lege waarden, niet-eindige en negatieve getallen.
- Test pairing, ongeldige adressen en intervallen, wijziging van instellingen, timeropruiming, geen overlappende requests, geen verouderde resultaten na herconfiguratie, en onbeschikbaar/herstel zonder publicatie op fouten.
- Controleer dat niet-geverifieerde indices nooit als sensorwaarde worden gepubliceerd en dat logs geen volledige serienummers bevatten. Draai build/typecontrole, lint en Homey-manifestvalidatie voor zover de tooling beschikbaar is.

### Installatieverificatie, uitsluitend bij beschikbare toegang
- Vergelijk gelijktijdige Homey-, ruwe dongle- en HA-metingen bij zon en weinig/geen productie; controleer de Energy-weergave en simuleer een onbereikbare dongle gevolgd door herstel.
- Vergelijk `Data[9]` op meerdere momenten met de juiste HA-totaalopbrengstsensor en controleer kWh en oplopend gedrag vóór publicatie; doe hetzelfde voor elke aanvullende sensor.
- Ontbreekt toegang tot hardware, Home Assistant of Energy, rapporteer die controle expliciet als openstaand en claim geen bevestiging.

# Delivery Steps

### ✓ Step 1: Implementeer en test de gedeelde dongleclient
De lokale endpoint kan veilig worden uitgelezen en gevalideerd zonder onbevestigde meetwaarden te verzinnen.

- Voeg `drivers/solax/solax-client.ts` toe met IPv4-validatie, GET, timeout en gecontroleerde JSON-parsing.
- Valideer `Data[6]` en behoud nulwaarden; verwerp ontbrekende, lege, niet-eindige en negatieve productie.
- Voeg clienttests toe voor geslaagde metingen, transportfouten en ongeldige antwoorden; log geen serienummers.

### ✓ Step 2: Maak IP-pairing en apparaatinstellingen
Een gebruiker kan een lokaal SolaX-apparaat met een geldig IP-adres toevoegen en configureren.

- Voeg `drivers/solax/pair/host.html` en de bijbehorende `onPair`-afhandeling in `driver.ts` toe; controleer de verbinding via de gedeelde client.
- Pas `driver.compose.json` aan voor pairing, een leeg voorbeeldadres en een standaardinterval van 30 seconden; behoud de bestaande driver-ID en zonnepaneelklasse.
- Voeg Nederlandse en Engelse foutmeldingen toe en test invoervalidatie, identiteit en pairingfouten.

### ✓ Step 3: Publiceer actuele productie met herstel bij fouten
Homey ontvangt geldige productie als positieve wattwaarde en toont fouten zonder een oude waarde opnieuw te publiceren.

- Implementeer in `device.ts` direct starten, niet-overlappend pollen, veilige herplanning bij instellingenwijzigingen en opruiming bij verwijderen.
- Publiceer `Data[6]` als `measure_power`; markeer mislukte uitlezingen onbeschikbaar en herstel de beschikbaarheid bij succes.
- Laat `meter_power` en aanvullende meetwaarden ongezet zolang hun mapping onbevestigd is; test fouten, herstel en lifecycle-races.

### ✓ Step 4: Verifieer mappings en documenteer de installatie
De app documenteert haar installatie en beperkingen; alleen daadwerkelijk bevestigde extra metingen worden gepubliceerd.

- Vergelijk bij beschikbare toegang `Data[6]` en `Data[9]` op meerdere momenten met de juiste HA-sensoren en controleer Homey Energy en netwerkuitval.
- Activeer en test `meter_power` of aanvullende sensoren alleen na bevestiging van index, schaal, eenheid en waar relevant cumulatief gedrag; noteer ontbrekende verificatie expliciet als openstaand.
- Werk `README.txt` bij met installatie, IP-adres, interval, model/firmware, bevestigde en onbevestigde mappings en identiteitsbeperking; voer beschikbare build-, lint- en Homey-validatie uit.

## Uitbreiding: dagopbrengst voor Homey Energy

De hieronder beschreven daggebaseerde Energy-teller en losse dagcapability zijn
vervangen. `Data[8]` wordt niet gepubliceerd; de huidige `meter_power`-bron is
`Data[9]`, met monotoniciteitsbehoud na een omvormerreset zoals verderop beschreven.

### Doel
- Lees de dagopbrengst uit de negende entry (`Data[8]`) als kWh en toon die als afzonderlijke dagwaarde.
- Voer Homey's `meter_power` op met de geldige incrementele verschillen van die dagwaarde, zodat Homey Energy een cumulatieve teller krijgt zonder seconde-per-seconde integratie.
- Houd rekening met dagreset, herstarts en tijdelijk ontbrekende of ongeldige waarden; de opgebouwde teller is een ondergrens als een daggrens of meetperiode gemist is.

### ✓ Step 5: Parseer en declareer de dagopbrengst
- Voeg veilige parsing van `Data[8]` toe aan `solax-client.ts`; accepteer nul en geldige numerieke strings, maar geen ontbrekende, lege, niet-eindige of negatieve waarden.
- Declareer een afzonderlijke capability voor de dagopbrengst in Homey Compose en behoud `meter_power` voor Energy.

### ✓ Step 6: Bouw de persistente Energy-teller
- Voeg een testbare tellercomponent toe die dagwaarden omzet naar een niet-dalende cumulatieve waarde; behandel dagwisseling met de Homey-tijdzone.
- Integreer telleropslag/publicatie met apparaatpolling, voorkom dubbele optelling na herstart en migreer bestaande apparaten veilig.
- Sla onverwachte dalingen op dezelfde dag over voor `meter_power`; publiceer alleen geldige dagwaarden en voorkom verouderde pollresultaten.

### ✓ Step 7: Test, documenteer en valideer
- Voeg gerichte client-, teller- en pollertests toe voor nul, strings, ongeldige waarden, dagwisseling, herstart, tijdelijke daling en opslag-/publicatiefouten.
- Werk `README.txt` bij met de `Data[8]`-mapping en de beperkingen van op dagwaarden opgebouwde Energy-teller.
- Voer `npm test`, `npm run lint` en beschikbare Homey CLI-validatie uit; vermeld hardware-/Homey-verificatie als openstaand indien niet beschikbaar.

## Rechtstreekse cumulatieve Energy-waarde uit Data[9]

### Doel
- Gebruik de omvormerteller in `Data[9]` als bron voor Homey's `meter_power`, met monotoniciteitsbehoud na een omvormerreset.
- Behoud `Data[8]` alleen als afzonderlijke dagopbrengstcapability; verwijder de lokaal opgebouwde cumulatieve teller.

### ✓ Step 8: Parseer Data[9] onafhankelijk
- Breid `SolaxReading` en de dongleparser uit met een optionele `totalEnergyKwh` uit `Data[9]`.
- Test nul, numerieke strings, ongeldige en ontbrekende waarden voor `Data[9]` onafhankelijk van geldige `Data[6]` en `Data[8]`.

### ✓ Step 9: Publiceer de omvormerteller rechtstreeks
- Publiceer geldige `totalEnergyKwh` naar `meter_power`, onafhankelijk van de dagwaarde; behoud pollgeneratiecontroles en foutafhandeling.
- Verwijder de overbodige tellercomponent en haar tests; laat eventuele oude opgeslagen state ongebruikt en ongewijzigd.
- Test pollerpublicatie, onafhankelijke dagwaarde, ongeldige/ontbrekende teller en stale resultaten.

### ✓ Step 10: Behoud Energy-monotonie na omvormerreset
- Voeg een testbare tellercomponent toe die `Data[9]` volgt en een persistente offset gebruikt wanneer de ruwe teller daalt.
- Sla de nieuwe tellerstatus vóór publicatie op onder een aparte sleutel; lees of wijzig de legacy dagtellerstatus niet.
- Test eerste meting, toenames, reset, verdere productie na reset, herstart en opslag-/publicatiefouten.

### ✓ Step 11: Documenteer en valideer de gewijzigde mapping
- Werk `README.txt` bij met de mappings `Data[6]`, `Data[8]` en `Data[9]`, plus de beperkingen bij omvormerreset en bestaande apparaten.
- Voer `npm test`, `npm run lint`, `git diff --check` en beschikbare Homey CLI-debugvalidatie uit.

### ✓ Step 12: Verwijder de niet-ondersteunde dagopbrengstsensor
- Verwijder `measure_energy_today` uit Homey Compose en de eigen capabilitydefinitie; verwijder ook de publicatie en parsing van `Data[8]`.
- Verwijder de oude capability van bestaande apparaten tijdens initialisatie; behoud `Data[6]`, `Data[9]` en de resetcompensatie.
- Werk tests en `README.txt` bij, inclusief de compatibiliteitswaarschuwing voor bestaande Flows.
- Voer `npm test`, `npm run lint`, `git diff --check` en Homey CLI-debugvalidatie uit.